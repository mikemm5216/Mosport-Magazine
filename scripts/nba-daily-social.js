/* Post the daily social columns 「今日賽程」 / 「昨日賽果」 to Threads and Instagram (Meta). X is manual: this job
 * never posts to X; it reports the X draft (the same text, with its sha256).
 * Source: the public https://www.mosport.app/data/social/<leagueDay>.json (mosport-media/daily-social@1,
 * docs/contracts/DAILY_SOCIAL_V1.md). Every platform uses that column's `text` byte for byte, with the
 * column card (`image.url`) on Threads and Instagram. --dry-run reads no secret and no network (local files only). The daily JSON's English `copy` is never posted:
 * a missing or invalid social file skips with SOCIAL_COLUMN_MISSING / SOCIAL_COLUMN_INVALID (a failure
 * the workflow alert sees), never a fallback.
 * Never prints access tokens. Skips cleanly when secrets are absent.
 * Dedupe and corrections are per column, keyed by the column marker and the ET league day file.
 * Publishing failures are isolated after the account checks pass.
 */
'use strict';
const { parseArgs } = require('node:util');
const fs = require('node:fs');
const { createHash } = require('node:crypto');
const path = require('node:path');
const { authorizationHeader } = require('./x-oauth1.js');
const { weightedLength, fitsX } = require('./x-text.js');
const Social = require('./daily-social-columns.js');

const THREADS_BASE = 'https://graph.threads.net/v1.0';
// Instagram API with Facebook Login (Unified login): the Mosport Daily app issues a
// non-expiring System User token (EAA…), which is served by graph.facebook.com, not
// graph.instagram.com. IG_USER_ID is the Instagram professional account ID (1784…).
const IG_BASE = 'https://graph.facebook.com/v27.0';
/* Legacy English daily marker (posts made before the social columns). Kept for reading old timelines. */
const MARKER_RE = /MOSPORT daily report · (\d{4}-\d{2}-\d{2})/;
const SITE = 'https://www.mosport.app';
const LANDING_URL = SITE + '/';
const COLUMN_CHOICES = { all: ['schedule', 'results'], schedule: ['schedule'], results: ['results'] };
const THREADS_QUOTA = 250;
const IG_QUOTA = 50;
const DAY_MS = 24 * 60 * 60 * 1000;
const WARN_MS = 7 * DAY_MS;

function expiryOf(envName, env) {
  const raw = env[envName];
  if (!raw) return null;
  if (String(raw).trim().toUpperCase() === 'NEVER') return 'NEVER';
  const time = Date.parse(raw);
  return Number.isFinite(time) ? time : 'INVALID';
}

function expirySummary(env, now = Date.now()) {
  const rows = [
    '### Meta credential expiry',
    '',
    '| Platform | Status | Validity |',
    '| --- | --- | --- |'
  ];
  for (const [platform, name] of [
    ['Threads', 'THREADS_TOKEN_EXPIRES_AT'], ['Instagram', 'IG_TOKEN_EXPIRES_AT']
  ]) {
    const expires = expiryOf(name, env);
    const status = expires === null ? 'MISSING' : expires === 'INVALID' ? 'INVALID' :
      expires === 'NEVER' ? 'OK' :
      expires <= now ? 'EXPIRED' : expires - now < WARN_MS ? 'EXPIRING' : 'OK';
    const validity = expires === 'NEVER' ? 'Never (non-expiring token)' :
      typeof expires === 'number' ? new Date(expires).toISOString() : 'Unknown';
    rows.push('| ' + platform + ' | ' + status + ' | ' + validity + ' |');
  }
  return rows.join('\n');
}

function redact(s) {
  return String(s)
    .replace(/access_token=[^&"'\s]+/gi, 'access_token=REDACTED')
    .replace(/("access_token"\s*:\s*")[^"]+"/gi, '$1REDACTED"')
    .replace(/oauth_consumer_secret="[^"]*"/gi, 'oauth_consumer_secret="REDACTED"')
    .replace(/oauth_token="[^"]*"/gi, 'oauth_token="REDACTED"')
    .replace(/oauth_signature="[^"]*"/gi, 'oauth_signature="REDACTED"')
    .replace(/(Authorization:\s*OAuth)[^\n]*/gi, '$1 REDACTED');
}

const X_USER_ID = '2127338444485693441';
const X_TWEETS = 'https://api.x.com/2/tweets';

function handle(value, fallback) {
  return value ? value.trim().replace(/^@/, '') : fallback;
}

function matchesHandle(username, expected) {
  return /^[a-z0-9_.]+$/i.test(expected) &&
    typeof username === 'string' && username.toLowerCase() === expected.toLowerCase();
}

function xPermalink(creds, id) {
  return 'https://x.com/' + encodeURIComponent(creds.handle) + '/status/' + id;
}

function secretsFrom(env = process.env) {
  const threads = { userId: env.THREADS_USER_ID || '', token: env.THREADS_ACCESS_TOKEN || '', handle: handle(env.THREADS_HANDLE, 'mosport.app') };
  const ig = { userId: env.IG_USER_ID || '', token: env.IG_ACCESS_TOKEN || '', handle: handle(env.IG_HANDLE, 'mosport.app') };
  const x = {
    apiKey: env.X_API_KEY || '',
    apiSecret: env.X_API_SECRET || '',
    token: env.X_ACCESS_TOKEN || '',
    tokenSecret: env.X_ACCESS_TOKEN_SECRET || '',
    userId: env.X_USER_ID || X_USER_ID,
    handle: handle(env.X_HANDLE, 'Mosportapp')
  };
  return {
    threads,
    ig,
    x,
    threadsReady: !!(threads.userId && threads.token),
    igReady: !!(ig.userId && ig.token),
    xReady: !!(x.apiKey && x.apiSecret && x.token && x.tokenSecret)
  };
}

async function api(fetchImpl, method, url, token, body) {
  const u = new URL(url);
  const opts = { method, headers: { accept: 'application/json' }, redirect: 'manual' };
  if (method === 'GET') {
    u.searchParams.set('access_token', token);
  } else {
    const form = new URLSearchParams({ access_token: token, ...(body || {}) });
    opts.headers['content-type'] = 'application/x-www-form-urlencoded';
    opts.body = form.toString();
  }
  const res = await fetchImpl(u.toString(), opts);
  const text = await res.text();
  let json = null;
  try { json = JSON.parse(text); } catch { /* not json */ }
  if (res.status < 200 || res.status >= 300) {
    const err = new Error('META_HTTP_' + res.status + ': ' + redact(text).slice(0, 300));
    err.status = res.status;
    err.body = json;
    throw err;
  }
  return json;
}

function markerDay(text) {
  const m = MARKER_RE.exec(text || '');
  return m ? m[1] : null;
}

async function checkThreadsQuota(fetchImpl, creds) {
  const data = await api(fetchImpl, 'GET',
    THREADS_BASE + '/' + creds.userId + '/threads_publishing_limit?fields=quota_usage,config',
    creds.token);
  const row = Array.isArray(data.data) ? data.data[0] : data;
  const used = Number(row && row.quota_usage);
  const total = Number(row && row.config && row.config.quota_total) || THREADS_QUOTA;
  if (!Number.isFinite(used) || used >= total) throw new Error('THREADS_RATE_LIMIT:' + used + '/' + total);
}

async function checkIgQuota(fetchImpl, creds) {
  const data = await api(fetchImpl, 'GET',
    IG_BASE + '/' + creds.userId + '/content_publishing_limit?fields=quota_usage,config',
    creds.token);
  const row = Array.isArray(data.data) ? data.data[0] : data;
  const used = Number(row && (row.quota_usage ?? (row.config && row.config.quota_usage)));
  const total = Number(row && row.config && (row.config.quota_total || row.config.quota_duration && IG_QUOTA)) || IG_QUOTA;
  if (!Number.isFinite(used) || used >= total) throw new Error('IG_RATE_LIMIT:' + used + '/' + total);
}

async function waitContainer(fetchImpl, base, id, token, field) {
  for (let i = 0; i < 8; i++) {
    const st = await api(fetchImpl, 'GET', base + '/' + id + '?fields=' + field, token);
    const v = st[field] || st.status;
    if (v === 'FINISHED' || v === 'PUBLISHED') return st;
    if (v === 'ERROR' || v === 'EXPIRED') throw new Error('CONTAINER_' + v);
    await new Promise(r => setTimeout(r, 4000));
  }
  // Text / image containers are often immediately publishable.
  return { status: 'UNKNOWN' };
}

async function publishThreads(fetchImpl, creds, text, imageUrl) {
  await checkThreadsQuota(fetchImpl, creds);
  const container = await api(fetchImpl, 'POST', THREADS_BASE + '/' + creds.userId + '/threads', creds.token,
    imageUrl ? { media_type: 'IMAGE', image_url: imageUrl, text } : { media_type: 'TEXT', text });
  if (!container || !container.id) throw new Error('THREADS_CONTAINER_MISSING');
  await waitContainer(fetchImpl, THREADS_BASE, container.id, creds.token, 'status');
  const pub = await api(fetchImpl, 'POST', THREADS_BASE + '/' + creds.userId + '/threads_publish', creds.token, {
    creation_id: container.id
  });
  if (!pub || !pub.id) throw new Error('THREADS_PUBLISH_MISSING');
  return String(pub.id);
}

async function publishInstagram(fetchImpl, creds, caption, imageUrl) {
  await checkIgQuota(fetchImpl, creds);
  const container = await api(fetchImpl, 'POST', IG_BASE + '/' + creds.userId + '/media', creds.token, {
    image_url: imageUrl, caption
  });
  if (!container || !container.id) throw new Error('IG_CONTAINER_MISSING');
  await waitContainer(fetchImpl, IG_BASE, container.id, creds.token, 'status_code');
  const pub = await api(fetchImpl, 'POST', IG_BASE + '/' + creds.userId + '/media_publish', creds.token, {
    creation_id: container.id
  });
  if (!pub || !pub.id) throw new Error('IG_PUBLISH_MISSING');
  return String(pub.id);
}

function isRecord(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function readReceipts(file) {
  if (!file || !fs.existsSync(file)) return { days: {} };
  const data = JSON.parse(fs.readFileSync(file, 'utf8'));
  if (!isRecord(data?.days) || Object.values(data.days).some(day =>
    !isRecord(day) || ('accounts' in day &&
      (!isRecord(day.accounts) || Object.values(day.accounts).some(receipt =>
        !isRecord(receipt) || typeof receipt.id !== 'string' || !receipt.id
      )))
  )) {
    throw new Error('SOCIAL_RECEIPTS_INVALID');
  }
  return data;
}

function saveReceipt(file, cache, day, key, receipt) {
  const accounts = (cache.days[day] ??= {}).accounts ??= {};
  accounts[key] = receipt;
  if (!file) return;
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const temp = file + '.tmp';
  fs.writeFileSync(temp, JSON.stringify(cache, null, 2) + '\n');
  fs.renameSync(temp, file);
}

async function xApi(fetchImpl, creds, method, url, jsonBody) {
  const auth = authorizationHeader({
    method, url,
    consumerKey: creds.apiKey,
    consumerSecret: creds.apiSecret,
    token: creds.token,
    tokenSecret: creds.tokenSecret
  });
  const opts = {
    method,
    headers: {
      accept: 'application/json',
      authorization: auth.header
    },
    redirect: 'manual'
  };
  if (jsonBody) {
    opts.headers['content-type'] = 'application/json';
    opts.body = JSON.stringify(jsonBody);
  }
  const res = await fetchImpl(url, opts);
  const text = await res.text();
  let json = null;
  try { json = JSON.parse(text); } catch { /* not json */ }
  if (res.status < 200 || res.status >= 300) {
    const err = new Error('X_HTTP_' + res.status + ': ' + redact(text).slice(0, 300));
    err.status = res.status;
    err.body = json;
    throw err;
  }
  return json;
}

async function verifyAccounts(fetchImpl, sec, out) {
  const checks = [
    ['threads', sec.threadsReady, async () => {
      const me = await api(fetchImpl, 'GET', THREADS_BASE + '/me?fields=id,username', sec.threads.token);
      return me?.id === sec.threads.userId && matchesHandle(me.username, sec.threads.handle);
    }],
    ['instagram', sec.igReady, async () => {
      const url = IG_BASE + '/' + encodeURIComponent(sec.ig.userId) + '?fields=username';
      const account = await api(fetchImpl, 'GET', url, sec.ig.token);
      return matchesHandle(account?.username, sec.ig.handle);
    }],
    ['x', sec.xReady, async () => {
      const me = await xApi(fetchImpl, sec.x, 'GET', 'https://api.x.com/2/users/me');
      return me?.data?.id === sec.x.userId && matchesHandle(me.data.username, sec.x.handle);
    }]
  ];
  let failure;
  for (const [platform, ready, verify] of checks) {
    if (!ready) continue;
    let status;
    try {
      if (!(await verify())) status = 'CREDENTIAL_ACCOUNT_MISMATCH';
    } catch {
      status = 'CREDENTIAL_ACCOUNT_UNVERIFIED';
    }
    if (status) {
      out[platform] = { state: status };
      out.errors.push(platform + ':' + status);
      if (!failure || status === 'CREDENTIAL_ACCOUNT_MISMATCH') failure = status;
    }
  }
  if (failure) {
    out.reason = failure;
    throw Object.assign(new Error(failure), { result: out });
  }
}

async function recentPosts(fetchImpl, platform, creds) {
  const id = encodeURIComponent(creds.userId);
  if (platform === 'x') {
    const result = await xApi(fetchImpl, creds, 'GET',
      'https://api.x.com/2/users/' + id + '/tweets?max_results=20&tweet.fields=created_at');
    if (Array.isArray(result?.data)) return result.data;
    if (result?.meta?.result_count === 0 && !result.errors?.length) return [];
    throw new Error('X_TIMELINE_INCOMPLETE');
  }
  const url = platform === 'threads'
    ? THREADS_BASE + '/' + id + '/threads?fields=id,text,timestamp,permalink&limit=20'
    : IG_BASE + '/' + id + '/media?fields=id,caption,timestamp,permalink&limit=20';
  const result = await api(fetchImpl, 'GET', url, creds.token);
  if (!Array.isArray(result?.data)) throw new Error('META_TIMELINE_INCOMPLETE');
  return result.data;
}

async function publishX(fetchImpl, creds, text) {
  if (!fitsX(text)) throw new Error('X_COPY_TOO_LONG:' + weightedLength(text));
  const pub = await xApi(fetchImpl, creds, 'POST', X_TWEETS, { text });
  if (!pub?.data?.id) throw new Error('X_PUBLISH_MISSING');
  return String(pub.data.id);
}

function postFields(platform, creds, post) {
  const permalink = platform === 'x' ? xPermalink(creds, post.id) : post.permalink;
  return {
    permalink: typeof permalink === 'string' && permalink.startsWith('https://') ? permalink : null,
    publishedAt: post.created_at || post.timestamp || null
  };
}

async function readback(fetchImpl, platform, creds, id) {
  const encodedId = encodeURIComponent(id);
  let post;
  if (platform === 'x') {
    const result = await xApi(fetchImpl, creds, 'GET',
      X_TWEETS + '/' + encodedId + '?tweet.fields=author_id,created_at');
    post = result?.data;
    if (post?.author_id !== creds.userId) throw new Error('POST_READBACK_ACCOUNT_MISMATCH');
  } else {
    const base = platform === 'threads' ? THREADS_BASE : IG_BASE;
    post = await api(fetchImpl, 'GET', base + '/' + encodedId + '?fields=id,username,permalink,timestamp',
      creds.token);
    if (!matchesHandle(post?.username, creds.handle)) throw new Error('POST_READBACK_ACCOUNT_MISMATCH');
  }
  if (String(post?.id) !== id) throw new Error('POST_READBACK_ID_MISMATCH');
  const fields = postFields(platform, creds, post);
  if (!fields.permalink || !Number.isFinite(Date.parse(fields.publishedAt))) {
    throw new Error('POST_READBACK_INCOMPLETE');
  }
  return fields;
}

/** One correction text for every platform (X's limit is the strictest), so the platforms stay identical. */
function correctionText(text, marker, tag, link) {
  if (!text.startsWith(marker)) throw new Error('COPY_MARKER_MISSING');
  const corrected = tag + text;
  const fits = value => fitsX(value) && Social.xAutolinkLength(value) <= 280;
  return fits(corrected) ? corrected : tag + marker + '\n' + link;
}

async function publishOrSkip({ fetchImpl, platform, creds, col, live, correction, file, cache, publish }) {
  const day = live.report.leagueDay;
  const text = col.entry.text;
  if (!text) throw new Error(platform.toUpperCase() + '_COPY_MISSING');
  const key = platform + ':' + creds.userId + ':' + col.column;
  let prior = cache.days[day]?.accounts?.[key];
  const hash = col.contentHash;
  const tag = 'Correction [' + hash.slice(0, 16) + '] · ';
  const identity = {
    platform, column: col.column, marker: col.entry.marker, accountId: creds.userId, accountHandle: creds.handle,
    landingUrl: LANDING_URL
  };
  const save = receipt => saveReceipt(file, cache, day, key, receipt);

  async function confirm(receipt, confirmedState) {
    let fields;
    try {
      fields = await readback(fetchImpl, platform, creds, receipt.id);
    } catch (err) {
      const error = /^POST_READBACK_[A-Z_]+$/.test(err.message) ? err.message : 'POST_READBACK_UNAVAILABLE';
      return { ...receipt, state: 'PUBLISHED_READBACK_PENDING', error };
    }
    const confirmed = { ...receipt, ...fields, readbackPending: false };
    save(confirmed);
    return { ...confirmed, state: confirmedState };
  }

  if (prior?.readbackPending) {
    const checked = await confirm(prior, 'ALREADY_POSTED');
    if (checked.readbackPending) return checked;
    prior = checked;
  }
  if (prior?.id && (!prior.contentHash || prior.contentHash === hash) && (!correction || prior.correction)) {
    const permalink = platform === 'x' ? xPermalink(creds, prior.id) : prior.permalink;
    return { ...prior, ...identity, permalink, state: 'ALREADY_POSTED', via: 'receipt' };
  }

  // Consult the platform before any new write, including recovery after a cache miss.
  let posts;
  try {
    posts = await recentPosts(fetchImpl, platform, creds);
  } catch (err) {
    throw new Error(platform.toUpperCase() + '_DEDUPE_UNAVAILABLE: ' + redact(err.message));
  }
  // Same column and same day only: the other column's marker never counts as a duplicate.
  const sameDay = posts.filter(post => post.id && Social.parseMarker(post.text || post.caption)?.marker === col.entry.marker);
  const latest = sameDay[0];
  const matchingCorrection = (latest?.text || latest?.caption || '').startsWith(tag) ? latest : null;
  const existing = matchingCorrection || (!prior?.contentHash && !correction ? sameDay[0] : null);
  if (existing) {
    const receipt = {
      ...identity, id: String(existing.id), ...postFields(platform, creds, existing),
      contentHash: matchingCorrection ? hash : null, correction: Boolean(matchingCorrection), via: 'api'
    };
    save(receipt);
    return { ...receipt, state: 'ALREADY_POSTED' };
  }

  const isCorrection = Boolean(prior?.id || sameDay.length);
  const id = await publish(isCorrection ? correctionText(text, col.entry.marker, tag, col.entry.link) : text);
  const receipt = {
    ...identity, id, contentHash: hash, correction: isCorrection, via: 'publish',
    permalink: null, publishedAt: null, readbackPending: true
  };
  save(receipt);
  return confirm(receipt, isCorrection ? 'CORRECTION_PUBLISHED' : 'PUBLISHED');
}

async function fetchBytes(fetchImpl, url) {
  const res = await fetchImpl(url, { redirect: 'manual' });
  if (res.status !== 200) return { status: res.status, buf: null };
  return { status: 200, buf: Buffer.from(await res.arrayBuffer()) };
}
const shaOf = buf => createHash('sha256').update(buf).digest('hex');

/** Whether a column has source data at all (no finals → no 昨日賽果, no slate → no 今日賽程). */
function sourceHasColumn(report, column) {
  return column === 'results' ? (report.finals || []).length > 0 : (report.slate || []).length > 0;
}

/**
 * The daily JSON and the social file are both live on www.mosport.app, the daily JSON matches the
 * expected sha (the checked-out main), the social file names those exact bytes, and each requested
 * column card is a live JPEG with the recorded sha. Never falls back to the daily JSON's English copy.
 */
async function productionLive(fetchImpl, leagueDay, expectedSha, columns = COLUMN_CHOICES.all) {
  const jsonUrl = SITE + '/data/daily/' + leagueDay + '.json';
  const socialUrl = SITE + '/' + Social.socialRel(leagueDay);
  const base = { jsonUrl, socialUrl };
  const page = await fetchBytes(fetchImpl, jsonUrl);
  if (page.status !== 200) return { ...base, live: false, reason: 'PAGE_HTTP_' + page.status };
  const sha = shaOf(page.buf);
  if (expectedSha && sha !== expectedSha) return { ...base, live: false, reason: 'PAGE_SHA_MISMATCH' };
  const report = JSON.parse(page.buf.toString('utf8'));
  if (report.schema !== 'mosport-media/daily-report@1' || report.leagueDay !== leagueDay || report.skip)
    return { ...base, live: false, reason: 'PAGE_SCHEMA' };
  const socialRes = await fetchBytes(fetchImpl, socialUrl);
  if (socialRes.status !== 200)
    return { ...base, live: false, reason: 'SOCIAL_COLUMN_MISSING', detail: 'SOCIAL_HTTP_' + socialRes.status, report };
  let social;
  try { social = JSON.parse(socialRes.buf.toString('utf8')); } catch {
    return { ...base, live: false, reason: 'SOCIAL_COLUMN_INVALID', detail: 'NOT_JSON', report };
  }
  const errors = Social.validateDocument(social, { sourceSha256: sha });
  if (social.day !== leagueDay) errors.push('DAY_MISMATCH');
  if (errors.length) return { ...base, live: false, reason: 'SOCIAL_COLUMN_INVALID', detail: errors.join(','), report };
  const cols = {};
  const absent = [];
  for (const column of columns) {
    const entry = social.columns[column];
    if (!entry) {
      if (sourceHasColumn(report, column))
        return { ...base, live: false, reason: 'SOCIAL_COLUMN_MISSING', detail: column, report };
      absent.push(column);
      continue;
    }
    const img = await fetchBytes(fetchImpl, entry.image.url);
    if (img.status !== 200) return { ...base, live: false, reason: 'SOCIAL_IMAGE_HTTP_' + img.status, detail: column, report };
    if (img.buf[0] !== 0xFF || img.buf[1] !== 0xD8) return { ...base, live: false, reason: 'SOCIAL_IMAGE_NOT_JPEG', detail: column, report };
    if (shaOf(img.buf) !== entry.image.sha256) return { ...base, live: false, reason: 'SOCIAL_IMAGE_SHA_MISMATCH', detail: column, report };
    // Text and the facts it states; a re-rendered card with the same facts is not a correction.
    const contentHash = shaOf(JSON.stringify([column, entry.marker, entry.text, Social.columnFacts4Hash(column, report)]));
    cols[column] = { column, entry, contentHash, imageUrl: entry.image.url };
  }
  return { ...base, live: true, report, social, sha, columns: cols, absent, landingUrl: LANDING_URL };
}

/* X stays manual (Michael t154u 「X還是手動但是內容要跟其他兩個一樣」; Magazine #35). This job never posts to X,
 * even when X secrets exist; it reports the X draft (the same column text, byte for byte) instead. */
const X_AUTOMATION = false;
const textSha = t => createHash('sha256').update(String(t), 'utf8').digest('hex');

/** What each platform would send for one column: the one shared text, with per-platform sha256 as evidence. */
function platformTexts(entry) {
  const texts = { threads: entry.text, instagram: entry.text, x_draft: entry.text };
  const sha = Object.fromEntries(Object.entries(texts).map(([k, v]) => [k, textSha(v)]));
  return { texts, sha256: sha, identical: new Set(Object.values(sha)).size === 1 };
}

/**
 * Dry run: reads only the checked-out repository (site/data/daily + site/data/social). Reads no secret,
 * opens no network connection, posts nothing. Verifies the social file against the exact daily bytes
 * (checkAgainstSource), each card's local hash, and reports per-platform texts and their sha256.
 */
function dryRunLocal(opts, out) {
  const siteRoot = path.resolve(opts.siteRoot || path.join(__dirname, '..', 'site'));
  const day = opts.leagueDay;
  if (!/^\d{4}-\d{2}-\d{2}$/.test(day || '')) { out.reason = 'BAD_DATE'; throw Object.assign(new Error(out.reason), { result: out }); }
  const fail = (reason, detail) => {
    out.reason = reason;
    if (detail) out.detail = detail;
    throw Object.assign(new Error(reason), { result: out });
  };
  const dailyPath = path.join(siteRoot, 'data/daily', day + '.json');
  const socialPath = path.join(siteRoot, Social.socialRel(day));
  if (!fs.existsSync(dailyPath)) fail('DAILY_MISSING', 'data/daily/' + day + '.json');
  const dailyBytes = fs.readFileSync(dailyPath);
  const sha = shaOf(dailyBytes);
  if (opts.expectedSha && sha !== opts.expectedSha) fail('PAGE_SHA_MISMATCH');
  if (!fs.existsSync(socialPath)) fail('SOCIAL_COLUMN_MISSING', Social.socialRel(day));
  let doc;
  try { doc = JSON.parse(fs.readFileSync(socialPath, 'utf8')); } catch { fail('SOCIAL_COLUMN_INVALID', 'NOT_JSON'); }
  const errors = Social.checkAgainstSource(doc, dailyBytes);
  if (errors.length) fail('SOCIAL_COLUMN_INVALID', errors.join(','));
  const report = JSON.parse(dailyBytes.toString('utf8'));
  const now = Date.parse(opts.now || new Date().toISOString());
  out.dryRun = true;
  out.secretsRead = false;
  out.network = false;
  out.source = { daily: 'data/daily/' + day + '.json', dailySha256: sha, social: Social.socialRel(day), socialSha256: shaOf(fs.readFileSync(socialPath)) };
  out.wouldPost = {};
  for (const column of COLUMN_CHOICES[out.column]) {
    const entry = doc.columns[column];
    if (!entry) {
      if (sourceHasColumn(report, column)) fail('SOCIAL_COLUMN_MISSING', column);
      out.columns[column] = { state: 'SKIPPED_NO_DATA', reason: 'SOCIAL_COLUMN_ABSENT' };
      continue;
    }
    const imgPath = path.join(siteRoot, entry.image.file);
    if (!fs.existsSync(imgPath)) fail('SOCIAL_IMAGE_MISSING', column);
    const img = fs.readFileSync(imgPath);
    if (img[0] !== 0xFF || img[1] !== 0xD8) fail('SOCIAL_IMAGE_NOT_JPEG', column);
    if (shaOf(img) !== entry.image.sha256) fail('SOCIAL_IMAGE_SHA_MISMATCH', column);
    const p = platformTexts(entry);
    out.wouldPost[column] = {
      marker: entry.marker, taipeiDate: entry.taipeiDate, text: entry.text,
      imageUrl: entry.image.url, imageSha256: entry.image.sha256,
      threads: { attach: entry.image.url, chars: entry.text.length, sha256: p.sha256.threads },
      instagram: { attach: entry.image.url, chars: entry.text.length, sha256: p.sha256.instagram },
      x: { mode: 'MANUAL_DRAFT', weighted: weightedLength(entry.text), weightedAutolink: Social.xAutolinkLength(entry.text), sha256: p.sha256.x_draft },
      identicalAcrossPlatforms: p.identical,
      ...(column === 'schedule' && now >= Date.parse(entry.firstTipoff) ? { liveWouldSkip: 'SCHEDULE_ALREADY_STARTED' } : {})
    };
    if (!p.identical) fail('PLATFORM_TEXT_DIVERGED', column);
  }
  out.reason = 'DRY_RUN';
  return out;
}

async function run(opts) {
  const fetchImpl = opts.fetch || globalThis.fetch;
  const env = opts.env || process.env;
  const column = opts.column || 'all';
  const out = { schema: 'mosport-media/daily-social-run@2', skipped: false, column, columns: {}, errors: [] };
  if (!COLUMN_CHOICES[column]) {
    out.reason = 'BAD_COLUMN';
    throw Object.assign(new Error(out.reason), { result: out });
  }
  // Dry run never reads secrets or the network (checked before secretsFrom is called).
  if (opts.dryRun) return dryRunLocal(opts, out);
  const sec = secretsFrom(env);
  if (!X_AUTOMATION) sec.xReady = false;
  if (!sec.threadsReady && !sec.igReady) {
    out.skipped = true;
    out.reason = 'SECRETS_MISSING';
    return out;
  }
  const live = await productionLive(fetchImpl, opts.leagueDay, opts.expectedSha, COLUMN_CHOICES[column]);
  if (!live.live) {
    out.reason = live.reason;
    if (live.detail) out.detail = live.detail;
    throw Object.assign(new Error(live.reason), { result: out });
  }
  out.socialUrl = live.socialUrl;
  for (const name of live.absent) out.columns[name] = { state: 'SKIPPED_NO_DATA', reason: 'SOCIAL_COLUMN_ABSENT' };
  // 「今日賽程」 is a pregame post: never publish it once the first game has started.
  const now = Date.parse(opts.now || new Date().toISOString());
  const stale = Object.values(live.columns).filter(c => c.column === 'schedule' && now >= Date.parse(c.entry.firstTipoff));
  for (const c of stale) {
    delete live.columns[c.column];
    out.columns[c.column] = { state: 'SKIPPED_STALE', reason: 'SCHEDULE_ALREADY_STARTED' };
    out.errors.push(c.column + ':SCHEDULE_ALREADY_STARTED');
  }
  const file = env.SOCIAL_POST_RECEIPTS_FILE || env.X_POST_RECEIPTS_FILE;
  let cache;
  try {
    cache = readReceipts(file);
  } catch {
    out.reason = 'SOCIAL_RECEIPTS_INVALID';
    throw Object.assign(new Error(out.reason), { result: out });
  }
  out.receiptsValid = true;
  await verifyAccounts(fetchImpl, sec, out);
  for (const col of Object.values(live.columns)) {
    const result = out.columns[col.column] = {};
    // The same text on every platform; Threads and Instagram attach the column card.
    const platforms = [
      ['threads', sec.threadsReady, sec.threads, text => publishThreads(fetchImpl, sec.threads, text, col.imageUrl)],
      ['instagram', sec.igReady, sec.ig, text => publishInstagram(fetchImpl, sec.ig, text, col.imageUrl)]
    ];
    for (const [platform, ready, creds, publish] of platforms) {
      if (!ready) {
        result[platform] = { state: 'SKIPPED_NO_SECRETS' };
        continue;
      }
      try {
        result[platform] = await publishOrSkip({
          fetchImpl, platform, creds, col, live, correction: opts.correction, file, cache, publish
        });
        if (result[platform].error) out.errors.push(col.column + ':' + platform + ':' + result[platform].error);
      } catch (err) {
        const error = redact(err.message);
        out.errors.push(col.column + ':' + platform + ':' + error);
        result[platform] = { state: 'FAILED', error };
      }
    }
    // X: manual. The draft is the same text (sha256 shown) plus the column card URL.
    result.x = { state: 'MANUAL_DRAFT', text: col.entry.text, sha256: textSha(col.entry.text), attach: col.imageUrl };
  }
  if (out.errors.length) {
    const err = new Error('SOCIAL_PARTIAL_OR_FAILED');
    err.result = out;
    throw err;
  }
  out.reason = 'OK';
  return out;
}

async function main(argv = process.argv.slice(2)) {
  const { values } = parseArgs({
    args: argv,
    options: {
      date: { type: 'string' },
      'expiry-summary': { type: 'boolean' },
      correction: { type: 'boolean' },
      'dry-run': { type: 'boolean', default: false },
      sha: { type: 'string' },
      column: { type: 'string', default: 'all' }
    }
  });
  if (values['expiry-summary']) {
    console.log(expirySummary(process.env));
    return;
  }
  if (!values.date) throw new Error('DATE_REQUIRED');
  if (!COLUMN_CHOICES[values.column]) throw new Error('BAD_COLUMN: expected schedule, results or all');
  const result = await run({ leagueDay: values.date, column: values.column, dryRun: values['dry-run'], correction: values.correction, expectedSha: values.sha });
  console.log(JSON.stringify(result, null, 2));
  return result;
}

module.exports = {
  secretsFrom, redact, expiryOf, expirySummary, WARN_MS,
  productionLive, run, main, markerDay, MARKER_RE, THREADS_BASE, IG_BASE, X_TWEETS, X_USER_ID,
  COLUMN_CHOICES, LANDING_URL, correctionText, dryRunLocal, platformTexts, X_AUTOMATION
};

if (require.main === module) {
  main().catch(err => {
    if (err.result) console.log(JSON.stringify(err.result, null, 2));
    console.error(redact(err.message || String(err)));
    process.exitCode = err.result && err.result.reason && String(err.result.reason).startsWith('PAGE_') ? 3 : 2;
  });
}
