/* Post the daily report to Threads, Instagram (Meta) and X.
 * Never prints access tokens. Skips cleanly when secrets are absent.
 * Does not write repo secrets. Posts at most once per platform per league day.
 * One platform failing does not skip the others.
 */
'use strict';
const { parseArgs } = require('node:util');
const fs = require('node:fs');
const { authorizationHeader } = require('./x-oauth1.js');
const { weightedLength, fitsX } = require('./x-text.js');

const THREADS_BASE = 'https://graph.threads.net/v1.0';
const IG_BASE = 'https://graph.instagram.com/v27.0';
const MARKER_RE = /MOSPORT daily report · (\d{4}-\d{2}-\d{2})/;
const THREADS_QUOTA = 250;
const IG_QUOTA = 50;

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

async function alreadyPosted(fetchImpl, platform, creds, leagueDay) {
  if (platform === 'threads') {
    const data = await api(fetchImpl, 'GET',
      THREADS_BASE + '/' + creds.userId + '/threads?fields=id,text,timestamp,permalink&limit=20',
      creds.token);
    const hit = (data.data || []).find(p => markerDay(p.text) === leagueDay);
    return hit ? { id: hit.id, permalink: hit.permalink || null } : null;
  }
  const data = await api(fetchImpl, 'GET',
    IG_BASE + '/' + creds.userId + '/media?fields=id,caption,timestamp,permalink&limit=20',
    creds.token);
  const hit = (data.data || []).find(p => markerDay(p.caption) === leagueDay);
  return hit ? { id: hit.id, permalink: hit.permalink || null } : null;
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

async function publishThreads(fetchImpl, creds, text) {
  await checkThreadsQuota(fetchImpl, creds);
  const container = await api(fetchImpl, 'POST', THREADS_BASE + '/' + creds.userId + '/threads', creds.token, {
    media_type: 'TEXT', text
  });
  if (!container || !container.id) throw new Error('THREADS_CONTAINER_MISSING');
  await waitContainer(fetchImpl, THREADS_BASE, container.id, creds.token, 'status');
  const pub = await api(fetchImpl, 'POST', THREADS_BASE + '/' + creds.userId + '/threads_publish', creds.token, {
    creation_id: container.id
  });
  if (!pub || !pub.id) throw new Error('THREADS_PUBLISH_MISSING');
  return { id: pub.id, permalink: 'https://www.threads.net/@' + encodeURIComponent(creds.handle) + '/post/' + pub.id };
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
  return { id: pub.id, permalink: null };
}

function xReceiptPath(env = process.env) {
  return env.X_POST_RECEIPTS_FILE || '';
}

function readXReceipts(file) {
  if (!file || !fs.existsSync(file)) return { days: {} };
  try {
    const j = JSON.parse(fs.readFileSync(file, 'utf8'));
    return j && typeof j === 'object' && j.days && typeof j.days === 'object' ? j : { days: {} };
  } catch {
    return { days: {} };
  }
}

function writeXReceipt(file, leagueDay, rec) {
  if (!file) return;
  const cur = readXReceipts(file);
  cur.days[leagueDay] = rec;
  fs.mkdirSync(require('node:path').dirname(file), { recursive: true });
  fs.writeFileSync(file, JSON.stringify(cur, null, 2) + '\n');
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

async function alreadyPostedX(fetchImpl, creds, leagueDay, env) {
  const file = xReceiptPath(env);
  const rec = readXReceipts(file).days[leagueDay];
  if (rec?.id && rec.accountId === creds.userId) {
    return { id: rec.id, permalink: xPermalink(creds, rec.id), via: 'receipt' };
  }
  const url = 'https://api.x.com/2/users/' + encodeURIComponent(creds.userId) +
    '/tweets?max_results=20&tweet.fields=text,created_at,id';
  try {
    const data = await xApi(fetchImpl, creds, 'GET', url);
    const hit = (data.data || []).find(p => markerDay(p.text) === leagueDay);
    if (hit) {
      const permalink = xPermalink(creds, hit.id);
      writeXReceipt(file, leagueDay, { id: hit.id, permalink, accountId: creds.userId, via: 'api' });
      return { id: hit.id, permalink, via: 'api' };
    }
    return null;
  } catch (err) {
    return { readError: redact(err.message) };
  }
}

async function publishX(fetchImpl, creds, text, env, leagueDay) {
  if (!fitsX(text)) throw new Error('X_COPY_TOO_LONG:' + weightedLength(text));
  const pub = await xApi(fetchImpl, creds, 'POST', X_TWEETS, { text });
  if (!pub || !pub.data || !pub.data.id) throw new Error('X_PUBLISH_MISSING');
  const permalink = xPermalink(creds, pub.data.id);
  writeXReceipt(xReceiptPath(env), leagueDay, { id: pub.data.id, permalink, accountId: creds.userId, via: 'publish' });
  return { id: pub.data.id, permalink };
}

async function productionLive(fetchImpl, leagueDay, expectedSha) {
  const jsonUrl = 'https://www.mosport.app/data/daily/' + leagueDay + '.json';
  const imgUrl = 'https://www.mosport.app/data/daily/' + leagueDay + '-ig.jpg';
  const res = await fetchImpl(jsonUrl, { redirect: 'manual' });
  if (res.status !== 200) return { live: false, reason: 'PAGE_HTTP_' + res.status, jsonUrl, imgUrl };
  const buf = Buffer.from(await res.arrayBuffer());
  const crypto = require('node:crypto');
  const sha = crypto.createHash('sha256').update(buf).digest('hex');
  if (expectedSha && sha !== expectedSha) return { live: false, reason: 'PAGE_SHA_MISMATCH', jsonUrl, imgUrl };
  const report = JSON.parse(buf.toString('utf8'));
  if (report.schema !== 'mosport-media/daily-report@1' || report.leagueDay !== leagueDay || report.skip)
    return { live: false, reason: 'PAGE_SCHEMA', jsonUrl, imgUrl };
  const img = await fetchImpl(imgUrl, { redirect: 'manual' });
  if (img.status !== 200) return { live: false, reason: 'IMAGE_HTTP_' + img.status, jsonUrl, imgUrl, report };
  const imgBuf = Buffer.from(await img.arrayBuffer());
  if (imgBuf[0] !== 0xFF || imgBuf[1] !== 0xD8)
    return { live: false, reason: 'IMAGE_NOT_JPEG', jsonUrl, imgUrl, report };
  if (report.card && report.card.sha256) {
    const imgSha = crypto.createHash('sha256').update(imgBuf).digest('hex');
    if (imgSha !== report.card.sha256)
      return { live: false, reason: 'IMAGE_SHA_MISMATCH', jsonUrl, imgUrl, report };
  }
  return { live: true, report, jsonUrl, imgUrl, sha };
}

async function run(opts) {
  const fetchImpl = opts.fetch || globalThis.fetch;
  const sec = secretsFrom(opts.env || process.env);
  const env = opts.env || process.env;
  const out = { schema: 'mosport-media/daily-social-run@1', skipped: false, threads: null, instagram: null, x: null, errors: [] };
  if (!sec.threadsReady && !sec.igReady && !sec.xReady) {
    out.skipped = true;
    out.reason = 'SECRETS_MISSING';
    return out;
  }
  const live = await productionLive(fetchImpl, opts.leagueDay, opts.expectedSha);
  if (!live.live) {
    out.reason = live.reason;
    throw Object.assign(new Error(live.reason), { result: out });
  }
  out.imageUrl = live.imgUrl;
  const report = live.report;
  if (opts.dryRun) {
    out.dryRun = true;
    out.reason = 'DRY_RUN';
    out.wouldPost = {
      threads: sec.threadsReady, instagram: sec.igReady, x: sec.xReady,
      threadsChars: report.copy.threads.length,
      instagramChars: report.copy.instagram.length,
      xWeightedChars: report.copy.x ? weightedLength(report.copy.x) : 0
    };
    return out;
  }
  await verifyAccounts(fetchImpl, sec, out);
  if (sec.threadsReady) {
    try {
      const existing = await alreadyPosted(fetchImpl, 'threads', sec.threads, report.leagueDay);
      if (existing) out.threads = { state: 'ALREADY_POSTED', ...existing };
      else out.threads = { state: 'PUBLISHED', ...(await publishThreads(fetchImpl, sec.threads, report.copy.threads)) };
    } catch (err) {
      out.errors.push('threads:' + redact(err.message));
      out.threads = { state: 'FAILED', error: redact(err.message) };
    }
  } else {
    out.threads = { state: 'SKIPPED_NO_SECRETS' };
  }
  if (sec.igReady) {
    try {
      const existing = await alreadyPosted(fetchImpl, 'instagram', sec.ig, report.leagueDay);
      if (existing) out.instagram = { state: 'ALREADY_POSTED', ...existing };
      else out.instagram = { state: 'PUBLISHED', ...(await publishInstagram(fetchImpl, sec.ig, report.copy.instagram, live.imgUrl)) };
    } catch (err) {
      out.errors.push('instagram:' + redact(err.message));
      out.instagram = { state: 'FAILED', error: redact(err.message) };
    }
  } else {
    out.instagram = { state: 'SKIPPED_NO_SECRETS' };
  }
  if (sec.xReady) {
    try {
      const text = (report.copy && report.copy.x) || '';
      if (!text) throw new Error('X_COPY_MISSING');
      const existing = await alreadyPostedX(fetchImpl, sec.x, report.leagueDay, env);
      if (existing && existing.id) out.x = { state: 'ALREADY_POSTED', ...existing };
      else if (opts.scheduled && existing?.readError) throw new Error('X_DEDUPE_UNAVAILABLE: ' + existing.readError);
      else out.x = { state: 'PUBLISHED', ...(await publishX(fetchImpl, sec.x, text, env, report.leagueDay)) };
    } catch (err) {
      out.errors.push('x:' + redact(err.message));
      out.x = { state: 'FAILED', error: redact(err.message) };
    }
  } else {
    out.x = { state: 'SKIPPED_NO_SECRETS' };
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
      scheduled: { type: 'boolean' },
      'dry-run': { type: 'boolean', default: false },
      sha: { type: 'string' }
    }
  });
  if (!values.date) throw new Error('DATE_REQUIRED');
  const result = await run({ leagueDay: values.date, dryRun: values['dry-run'], scheduled: values.scheduled, expectedSha: values.sha });
  console.log(JSON.stringify(result, null, 2));
  return result;
}

module.exports = {
  secretsFrom, redact, alreadyPosted, alreadyPostedX,
  productionLive, run, main, markerDay, MARKER_RE, THREADS_BASE, IG_BASE, X_TWEETS, X_USER_ID
};

if (require.main === module) {
  main().catch(err => {
    if (err.result) console.log(JSON.stringify(err.result, null, 2));
    console.error(redact(err.message || String(err)));
    process.exitCode = err.result && err.result.reason && String(err.result.reason).startsWith('PAGE_') ? 3 : 2;
  });
}
