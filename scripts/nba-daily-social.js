/* Post the daily social columns 「今日賽程」 / 「昨日賽果」 to Threads and Instagram (Meta). X is manual: this job
 * never posts to X; it reports the X draft (the same text, with its sha256).
 * Source: the public https://www.mosport.app/data/social/<leagueDay>.json (mosport-media/daily-social@1,
 * docs/contracts/DAILY_SOCIAL_V1.md). Up to ET 2026-12-04 every platform uses that column's `text` byte for byte;
 * from ET 2026-12-05 each platform is sent its own copy built at posting time (resultsCutover), and the receipt
 * (textSha256, readbackTextSha256, readbackRewrite) is the record of what was sent. Either way the post carries the
 * column card (`image.url`) on Threads and Instagram. --dry-run reads no secret and no network (local files only). The daily JSON's English `copy` is never posted:
 * a missing or invalid social file skips with SOCIAL_COLUMN_MISSING / SOCIAL_COLUMN_INVALID (a failure
 * the workflow alert sees), never a fallback.
 * Never prints access tokens. Threads and Instagram are both required: a platform without credentials, a failed
 * post or an older post whose version cannot be confirmed fails the run (alert); the other platform still posts.
 * Dedupe and corrections are per column, keyed by the column marker and the ET league day file. A correction is
 * decided once per column per run, so every platform (and the X draft) uses one text.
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
  // Per platform: an account that cannot be verified is closed for this run (nothing is ever posted to it),
  // the other platform still posts and keeps its receipts, and the run fails so the alert opens.
  const blocked = {};
  for (const [platform, ready, verify] of checks) {
    if (!ready) continue;
    let status;
    try {
      if (!(await verify())) status = 'CREDENTIAL_ACCOUNT_MISMATCH';
    } catch {
      status = 'CREDENTIAL_ACCOUNT_UNVERIFIED';
    }
    if (status) {
      blocked[platform] = status;
      out[platform] = { state: status };
      out.errors.push(platform + ':' + status);
    }
  }
  return blocked;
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
    // The post's own text is read back too (Threads `text`, Instagram `caption`): delivery is judged on what
    // the platform actually carries, not on what was requested.
    const textField = platform === 'threads' ? 'text' : 'caption';
    post = await api(fetchImpl, 'GET', base + '/' + encodedId + '?fields=id,username,permalink,timestamp,' + textField,
      creds.token);
    if (!matchesHandle(post?.username, creds.handle)) throw new Error('POST_READBACK_ACCOUNT_MISMATCH');
  }
  if (String(post?.id) !== id) throw new Error('POST_READBACK_ID_MISMATCH');
  const fields = postFields(platform, creds, post);
  if (!fields.permalink || !Number.isFinite(Date.parse(fields.publishedAt))) {
    throw new Error('POST_READBACK_INCOMPLETE');
  }
  const body = platform === 'threads' ? post.text : platform === 'instagram' ? post.caption : post.text;
  return { ...fields, text: typeof body === 'string' ? body : null };
}

/** One correction text for every platform (X's limit is the strictest), so the platforms stay identical. */
function correctionText(text, marker, tag, link) {
  if (!text.startsWith(marker)) throw new Error('COPY_MARKER_MISSING');
  const corrected = tag + text;
  const fits = value => fitsX(value) && Social.xAutolinkLength(value) <= 280;
  return fits(corrected) ? corrected : tag + marker + '\n' + link;
}

/* X stays manual (Michael t154u 「X還是手動但是內容要跟其他兩個一樣」; Magazine #35). This job never posts to X,
 * even when X secrets exist; it reports the X draft (the same text this run uses, byte for byte) instead. */
const X_AUTOMATION = false;
/* Both Meta platforms must carry every column. A platform that is not configured, fails, or only has an
 * older post is reported as not delivered and fails the run (so the alert opens); the other platform still
 * posts and keeps its receipt, and a rerun only fills in what is missing. */
const REQUIRED_PLATFORMS = ['threads', 'instagram'];
const textSha = t => createHash('sha256').update(String(t), 'utf8').digest('hex');
const normText = t => String(t || '').normalize('NFC').replace(/\r\n/g, '\n').trim();
const correctionTag = hash => 'Correction [' + hash.slice(0, 16) + '] · ';

// The Founder-approved single-post results copy: every 「昨日賽果」 column from ET 2026-12-04 on. Keep the
// existing schedule, workflow and receipt shape, and never fall back to the legacy copy for these days: a day
// this copy cannot be built for is refused and alerted, not posted in the old wording.
// First ET league day whose columns use the new copy. Both columns of ET 12/4 (「昨日賽果」 on 12/5 evening,
// 「今日賽程」 on 12/6 morning) were already published in the legacy wording; a published post is never re-derived
// with another text, so the new copy starts with the columns of ET 12/5 and is never taken back.
const EMOJI_RESULTS_FROM = Social.NEW_COPY_FROM;

function resultsCutover(column, report, entry) {
  if (!['results', 'schedule'].includes(column) || !(report.leagueDay >= EMOJI_RESULTS_FROM)) return null;
  // The post covers exactly the games of its column in the verified source (the report's finals, or its slate),
  // the same games as the column's card.
  const results = column === 'results';
  const ids = ((results ? report.finals : report.slate) || []).map(game => String(game.nbaGameId)).sort();
  if (!ids.length || JSON.stringify([...entry.games].sort()) !== JSON.stringify(ids))
    throw new Error(results ? 'EMOJI_RESULTS_NEED_EVERY_CONFIRMED_FINAL' : 'EMOJI_SCHEDULE_NEED_EVERY_SLATE_GAME');
  const { buildCaptionEvidence } = require('./preview-daily-social-copy.js');
  const facts = results ? { ...report, slate: [] } : { ...report, finals: [] };
  const copy = Social.previewPlatformCopy(facts, buildCaptionEvidence())[column];
  if (!copy?.instagram || !copy.threadsSingle || !copy.x.length)
    throw new Error(results ? 'EMOJI_RESULTS_SINGLE_POST_LIMIT' : 'EMOJI_SCHEDULE_SINGLE_POST_LIMIT');
  return { instagram: copy.instagram, threads: copy.threadsSingle, x: copy.x };
}

/** The commit this checkout is at: the copy's picks, checks and notes are built from these files. */
function checkoutCommit() {
  return require('node:child_process').execFileSync('git', ['rev-parse', 'HEAD'], { cwd: path.join(__dirname, '..'), encoding: 'utf8' }).trim();
}

/**
 * The new copy quotes the public analysis as built from this checkout. It may only be posted when the live
 * site was built from the same commit, so nothing is quoted that readers cannot see on www.mosport.app.
 * A production build takes seconds, so a short bounded wait covers a merge that landed just before the slot;
 * after it the post is refused (the job fails and the existing alert opens). Nothing is posted meanwhile.
 */
async function assertCheckoutIsLive(fetchImpl, commit, wait = {}) {
  if (!/^[0-9a-f]{40}$/.test(commit || '')) throw new Error('EMOJI_RESULTS_CHECKOUT_COMMIT_UNKNOWN');
  const tries = wait.tries ?? 5, ms = wait.ms ?? 30000;
  let reason;
  for (let i = 0; i < tries; i++) {
    if (i) await new Promise(r => setTimeout(r, ms));
    const res = await fetchBytes(fetchImpl, SITE + '/public-release-manifest.json?commit=' + commit.slice(0, 12) + '-' + i);
    if (res.status !== 200) { reason = 'EMOJI_RESULTS_LIVE_MANIFEST_HTTP_' + res.status; continue; }
    let live;
    try { live = JSON.parse(res.buf.toString('utf8')).sourceCommit; } catch { live = null; }
    if (live === commit) return;
    reason = 'EMOJI_RESULTS_SOURCE_COMMIT_MISMATCH: live=' + String(live).slice(0, 12) + ' checkout=' + commit.slice(0, 12);
  }
  throw new Error(reason);
}

const publishedCopy = (col, platform) => col.platformCopy?.[platform] ?? col.entry.text;

function platformCorrection(col, platform) {
  const text = publishedCopy(col, platform);
  const tag = correctionTag(col.contentHash);
  return col.platformCopy ? tag + text : correctionText(text, col.entry.marker, tag, col.entry.link);
}

const cpHex = ch => (ch === undefined ? null : 'U+' + ch.codePointAt(0).toString(16).toUpperCase().padStart(4, '0'));

/**
 * Threads only (Founder decision 2026-12-03 18:42 Asia/Taipei). Threads turns a hashtag into a topic tag and
 * returns the post's text without that "#": on 2026-12-03 the text sent ending "#NBA #MOSPORT" was read back
 * ending "NBA #MOSPORT". This is the one platform rewrite the comparison accepts, and only for Threads:
 * the readback must equal the sent text code point for code point, except that the "#" opening a hashtag
 * (a "#" at the start or after whitespace, directly followed by a letter, digit or underscore) may be
 * absent. Every other difference, and any other "#", is still a mismatch.
 * Returns null when the texts differ in any other way, otherwise the code-point indexes (in the sent text)
 * of the "#" Threads removed ([] when the texts are identical).
 */
function threadsTagRewrite(expected, got) {
  return withoutOpeners(expected, got, '#', /[\p{L}\p{N}_]/u);
}
/**
 * The shared walk of both platform rewrites: `got` must be `expected` code point for code point, except that an
 * `opener` standing at the start or after whitespace and directly followed by a `follows` character may be
 * absent. Returns the code-point indexes (in `expected`) of the absent openers, [] when identical, null on any
 * other difference.
 */
function withoutOpeners(expected, got, opener, follows) {
  const a = Array.from(expected), b = Array.from(got), removed = [];
  let j = 0;
  for (let i = 0; i < a.length; i++) {
    if (a[i] === b[j]) { j++; continue; }
    const opens = a[i] === opener && (i === 0 || /\s/u.test(a[i - 1])) && a[i + 1] !== undefined && follows.test(a[i + 1]);
    if (!opens) return null;
    removed.push(i);
  }
  return j === b.length ? removed : null;
}
/**
 * Instagram only (Control dispatch 2026-12-06 18:15 Asia/Taipei). The Graph API returns a caption without the
 * "@" of its mentions, while the post itself shows them. On 2026-12-06 the caption sent with "@mosport.app",
 * "@memgrizz" and "@trailblazers" (229 code points, sha256 86f7f38f…) was read back with all three "@" absent
 * (226 code points, sha256 389ef862…): the sent caption minus exactly those three characters has that sha256.
 * The comparison accepts this and nothing more: the readback must equal the sent caption code point for code
 * point, except that the "@" opening a mention (at the start or after whitespace, directly followed by a letter,
 * digit, underscore or dot) may be absent. An "@" between spaces ("Celtics @ Pistons"), an "@" inside a word,
 * a changed account name, any "#", and every other difference are still a mismatch. Threads is not given this
 * rule: its readback of the same night kept its mentions.
 * Returns null on any other difference, otherwise the code-point indexes of the absent "@" ([] when identical).
 */
function instagramMentionRewrite(expected, got) {
  return withoutOpeners(expected, got, '@', /[A-Za-z0-9_.]/);
}
/** The one rewrite a platform's readback may carry: { rule, at } when present, null when none or not accepted. */
function platformRewrite(platform, expected, got) {
  if (platform === 'threads') { const at = threadsTagRewrite(expected, got); return at?.length ? { rule: 'THREADS_HASHTAG_TO_TOPIC_TAG', removedHashAt: at } : null; }
  if (platform === 'instagram') { const at = instagramMentionRewrite(expected, got); return at?.length ? { rule: 'INSTAGRAM_MENTION_WITHOUT_AT', removedAtAt: at } : null; }
  return null;
}
/** Whether a text read from `platform` is `expected`: exact everywhere, or exact but for that platform's own rewrite. */
const carriesText = (platform, expected, got) => expected === got || Boolean(platformRewrite(platform, expected, got));

/**
 * Where two texts first differ, by code point, and what kind of difference it is. Evidence for a readback
 * mismatch, so nobody has to guess from two hashes:
 *   TRUNCATED  the readback is a strict prefix of the expected text
 *   MISSING    the readback equals the expected text with one run of code points removed
 *   EXTRA      the readback equals the expected text with one run of code points inserted
 *   CHANGED    anything else (other characters, digits, names)
 * Every kind is a mismatch. This only describes; it never makes a text acceptable.
 */
function textDiff(expected, got) {
  const a = [...String(expected)], b = [...String(got)];
  let i = 0;
  while (i < a.length && i < b.length && a[i] === b[i]) i++;
  if (i === a.length && i === b.length) return null;
  let tail = 0;
  while (tail < a.length - i && tail < b.length - i && a[a.length - 1 - tail] === b[b.length - 1 - tail]) tail++;
  const removed = a.slice(i, a.length - tail), added = b.slice(i, b.length - tail);
  let kind = 'CHANGED';
  if (!added.length && removed.length) kind = tail === 0 ? 'TRUNCATED' : 'MISSING';
  else if (added.length && !removed.length) kind = 'EXTRA';
  const before = a.slice(0, i);
  const lastNl = before.lastIndexOf('\n');
  return {
    kind, index: i, line: before.filter(c => c === '\n').length + 1, column: i - lastNl,
    expectedLength: a.length, readbackLength: b.length,
    expectedCodePoint: cpHex(a[i]), readbackCodePoint: cpHex(b[i]),
    expectedRun: removed.slice(0, 24).map(cpHex), readbackRun: added.slice(0, 24).map(cpHex),
    expectedRunLength: removed.length, readbackRunLength: added.length
  };
}

/**
 * Look at one platform for one column without writing a post. Returns
 *   { done: result }                       nothing to send (this version is confirmed there, or it cannot be decided)
 *   { publish: true, isCorrection: bool }  this platform still needs this version
 * "Delivered" means this version: a receipt with this content hash, or a live post whose text equals this
 * version's whole text (plain or correction). An older post with the same marker, or a receipt for another
 * version, is NOT this version: without the explicit --correction flag it is reported as
 * OLD_POST_FOUND_VERSION_UNCONFIRMED and nothing is posted (no duplicate, no silent "already posted", no
 * automatic correction).
 */
async function inspectPlatform({ fetchImpl, platform, creds, col, correction, file, cache, day }) {
  const text = publishedCopy(col, platform);
  if (!text) throw new Error(platform.toUpperCase() + '_COPY_MISSING');
  const key = platform + ':' + creds.userId + ':' + col.column;
  let prior = cache.days[day]?.accounts?.[key];
  const hash = col.contentHash;
  const tag = correctionTag(hash);
  const identity = {
    platform, column: col.column, marker: col.entry.marker, accountId: creds.userId, accountHandle: creds.handle,
    landingUrl: LANDING_URL
  };
  const save = receipt => saveReceipt(file, cache, day, key, receipt);
  // Whole-text comparison only: a post is this version if it is exactly this version's plain text or exactly
  // this version's correction text. A matching marker or correction prefix alone proves nothing.
  const plainText = normText(text);
  const fixRaw = platformCorrection(col, platform);
  const fixText = normText(fixRaw);
  /**
   * Read the post back and compare its whole text with `expectedText`. Only a match makes it delivered and
   * records textSha256. A different text, or no text in the readback, keeps the post id for reconciliation
   * (receipt stays readbackPending, so a rerun reads again and never posts again) and is reported as an error.
   */
  const confirm = async (receipt, confirmedState, expectedText) => {
    let fields;
    try {
      fields = await readback(fetchImpl, platform, creds, receipt.id);
    } catch (err) {
      const error = /^POST_READBACK_[A-Z_]+$/.test(err.message) ? err.message : 'POST_READBACK_UNAVAILABLE';
      return { ...receipt, state: 'PUBLISHED_READBACK_PENDING', error };
    }
    const { text: got, ...meta } = fields;
    const expectedSha = textSha(expectedText);
    if (typeof got !== 'string' || !got.trim()) {
      save({ ...receipt, ...meta, readbackPending: true, expectedTextSha256: expectedSha });
      return { ...receipt, ...meta, state: 'PUBLISHED_TEXT_UNCONFIRMED', error: 'POST_READBACK_TEXT_MISSING', expectedTextSha256: expectedSha };
    }
    // rawReadbackSha256: the bytes the platform returned. canonicalReadbackSha256: after the only canonical
    // form this job applies (NFC, CRLF → LF, outer whitespace). readbackTextSha256 is the canonical one (kept
    // under its earlier name). No other normalisation exists: a removed, added or changed code point is a
    // mismatch whatever the platform's reason, and the post stays pending. The exceptions are one rewrite per
    // platform: Threads' hashtag rewrite (threadsTagRewrite) and Instagram's mention readback
    // (instagramMentionRewrite): the receipt then records which character the platform left out, keeps the
    // hashes of what was actually read back, and textSha256 stays the hash of the text that was sent.
    const readSha = textSha(normText(got));
    const hashes = { readbackTextSha256: readSha, rawReadbackSha256: textSha(got), canonicalReadbackSha256: readSha };
    const rewrite = platformRewrite(platform, normText(expectedText), normText(got));
    if (rewrite) hashes.readbackRewrite = rewrite;
    if (!carriesText(platform, normText(expectedText), normText(got))) {
      const diff = textDiff(normText(expectedText), normText(got));
      save({ ...receipt, ...meta, readbackPending: true, expectedTextSha256: expectedSha, ...hashes, readbackDiff: diff });
      return { ...receipt, ...meta, state: 'PUBLISHED_TEXT_MISMATCH', error: 'POST_READBACK_TEXT_MISMATCH',
        expectedTextSha256: expectedSha, ...hashes, readbackDiff: diff };
    }
    const confirmed = { ...receipt, ...meta, readbackPending: false, textSha256: expectedSha, ...hashes };
    delete confirmed.readbackDiff;
    delete confirmed.expectedTextSha256;
    if (!rewrite) delete confirmed.readbackRewrite;
    save(confirmed);
    return { ...confirmed, state: confirmedState };
  };
  const ctx = { identity, save, confirm, hash, tag };

  if (prior?.readbackPending && prior.contentHash !== hash) {
    // The unconfirmed post was sent as another version of this column (for example the zh-TW text, while the
    // file is now English). Its receipt is that version's evidence: the expected text hash and the readback
    // difference recorded there describe the text that was actually sent. Comparing the post with the current
    // file's text would overwrite them with a comparison that never applied. So: no readback against this
    // text, no write to the receipt, no post and no correction over it. The receipt is confirmed only by a
    // run whose file is the version that was sent.
    return { ...ctx, done: {
      ...identity, id: prior.id, permalink: prior.permalink || null, publishedAt: prior.publishedAt || null,
      contentHash: null, versionConfirmed: false, receiptVersion: prior.contentHash || null,
      detail: 'PENDING_RECEIPT_IS_ANOTHER_VERSION',
      state: 'OLD_POST_FOUND_VERSION_UNCONFIRMED', error: 'OLD_POST_FOUND_VERSION_UNCONFIRMED',
      hint: 'An earlier post for this column and day was sent as another version and its text is still unconfirmed. Nothing was posted and its receipt was left as it is. Resolve that post first.'
    } };
  }
  if (prior?.readbackPending) {
    // An acknowledged post whose text is not confirmed yet: read it again against the form it was sent in.
    const checked = await confirm(prior, 'ALREADY_POSTED', prior.correction ? fixRaw : text);
    if (checked.readbackPending) return { ...ctx, done: checked };
    prior = checked;
  }
  if (prior?.id && prior.contentHash === hash && (!correction || prior.correction)) {
    const permalink = platform === 'x' ? xPermalink(creds, prior.id) : prior.permalink;
    return { ...ctx, done: { ...prior, ...identity, permalink, state: 'ALREADY_POSTED', via: 'receipt' } };
  }

  // Consult the platform before any new write, including recovery after a cache miss.
  let posts;
  try {
    posts = await recentPosts(fetchImpl, platform, creds);
  } catch (err) {
    throw new Error(platform.toUpperCase() + '_DEDUPE_UNAVAILABLE: ' + redact(err.message));
  }
  // Same column and same day only: the other column's marker never counts as a duplicate. The match is by
  // column + marker day, not by the marker's wording, so a post made in the other language (the zh-TW posts
  // from before 2026-12-03, or an English one seen from a zh-TW file) is still this column's earlier post.
  // Whether it is this version is decided below by the whole text, which is language-specific and strict.
  const want = Social.parseMarker(col.entry.marker);
  if (!want || want.column !== col.column) throw new Error('COLUMN_MARKER_UNUSABLE: ' + col.column);
  const sameMarker = posts.filter(post => {
    if (!post.id) return false;
    const raw = post.text || post.caption || '';
    const m = Social.parseMarker(raw);
    if (m) return m.column === want.column && m.day === want.day;
    if (!col.platformCopy) return false;
    const newHeader = text.split('\n')[0];
    const actualHeader = raw.split('\n')[0].replace(/^Correction \[[a-f0-9]+\] · /, '');
    const at = Date.parse(post.timestamp);
    return actualHeader === newHeader && (!Number.isFinite(at) || Math.abs(at - Date.parse(want.day)) < 3 * 86400000);

  });
  const latest = sameMarker[0];
  const latestText = normText(latest && (latest.text || latest.caption));
  const isThisCorrection = Boolean(latest) && carriesText(platform, fixText, latestText);
  const isThisPlain = Boolean(latest) && carriesText(platform, plainText, latestText);
  if (isThisCorrection || (isThisPlain && !correction)) {
    // A live post recognised through its platform's rewrite (Threads without a hashtag's "#", Instagram without a
    // mention's "@") is recorded the way a confirmed readback is: the rebuilt receipt names the rule and which
    // characters the platform left out, so it does not look like an exact match.
    const rewrite = platformRewrite(platform, isThisCorrection ? fixText : plainText, latestText);
    const receipt = {
      ...identity, id: String(latest.id), ...postFields(platform, creds, latest),
      contentHash: hash, correction: isThisCorrection, textSha256: textSha(isThisCorrection ? fixRaw : text), readbackTextSha256: textSha(latestText), via: 'api',
      ...(rewrite ? { readbackRewrite: rewrite } : {})
    };
    save(receipt);
    return { ...ctx, done: { ...receipt, state: 'ALREADY_POSTED' } };
  }
  const hasPrior = Boolean(prior?.id || sameMarker.length);
  if (!hasPrior) return { ...ctx, publish: true, isCorrection: false };
  // Corrections are explicit: only the operator's correction=true publishes over an earlier post. A receipt
  // for another version (changed facts) is reported like any other old post; it never corrects by itself.
  if (correction) return { ...ctx, publish: true, isCorrection: true };
  const otherVersionReceipt = Boolean(prior?.contentHash && prior.contentHash !== hash);
  // An older post exists, but nothing shows it is this version. Do not post again and do not call it delivered.
  const found = latest
    ? { id: String(latest.id), ...postFields(platform, creds, latest) }
    : { id: prior.id, permalink: prior.permalink || null, publishedAt: prior.publishedAt || null };
  return { ...ctx, done: {
    ...identity, ...found, contentHash: null, versionConfirmed: false,
    ...(otherVersionReceipt ? { receiptVersion: prior.contentHash, detail: 'RECEIPT_IS_ANOTHER_VERSION' } : {}),
    state: 'OLD_POST_FOUND_VERSION_UNCONFIRMED', error: 'OLD_POST_FOUND_VERSION_UNCONFIRMED',
    hint: 'An earlier post for this column and day exists but its text is not this version. Nothing was posted. Check it, then dispatch step=social with correction=true to publish this version as a correction.'
  } };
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
/** What the publisher hashes for dedupe and corrections: the column text and the facts it states. */
function columnContentHash(column, entry) {
  return shaOf(JSON.stringify([column, entry.marker, entry.text, entry.facts_sha256]));
}

/**
 * The social file is live on www.mosport.app (matching `expected.social` when given) and each requested
 * column card is a live JPEG with the recorded sha. When the file was built from the daily report, that
 * daily JSON must be live too and be exactly the bytes the file names (and `expected.daily` when given).
 * A schedule-only file (source.kind official-schedule) needs no daily JSON: 「今日賽程」 does not depend on
 * last night's results. Never falls back to the daily JSON's English copy.
 */
async function productionLive(fetchImpl, leagueDay, expected, columns = COLUMN_CHOICES.all) {
  const want = typeof expected === 'string' ? { daily: expected } : (expected || {});
  const jsonUrl = SITE + '/data/daily/' + leagueDay + '.json';
  const socialUrl = SITE + '/' + Social.socialRel(leagueDay);
  const base = { jsonUrl, socialUrl };
  const socialRes = await fetchBytes(fetchImpl, socialUrl);
  if (socialRes.status !== 200)
    return { ...base, live: false, reason: 'SOCIAL_COLUMN_MISSING', detail: 'SOCIAL_HTTP_' + socialRes.status };
  if (want.social && shaOf(socialRes.buf) !== want.social) return { ...base, live: false, reason: 'PAGE_SHA_MISMATCH', detail: 'social' };
  let social;
  try { social = JSON.parse(socialRes.buf.toString('utf8')); } catch {
    return { ...base, live: false, reason: 'SOCIAL_COLUMN_INVALID', detail: 'NOT_JSON' };
  }
  const scheduleOnly = social && social.source && social.source.kind === Social.KIND_SCHEDULE;
  let report, sha = null, errors;
  if (scheduleOnly) {
    errors = Social.validateDocument(social);
    report = { leagueDay, finals: [], slate: (social.columns?.schedule?.games || []).map(id => ({ nbaGameId: id })) };
  } else {
    const page = await fetchBytes(fetchImpl, jsonUrl);
    if (page.status !== 200) return { ...base, live: false, reason: 'PAGE_HTTP_' + page.status };
    sha = shaOf(page.buf);
    if (want.daily && sha !== want.daily) return { ...base, live: false, reason: 'PAGE_SHA_MISMATCH' };
    report = JSON.parse(page.buf.toString('utf8'));
    if (report.schema !== 'mosport-media/daily-report@1' || report.leagueDay !== leagueDay || report.skip)
      return { ...base, live: false, reason: 'PAGE_SCHEMA' };
    errors = Social.validateDocument(social, { sourceSha256: sha });
  }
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
    cols[column] = { column, entry, contentHash: columnContentHash(column, entry), imageUrl: entry.image.url };
  }
  return { ...base, live: true, report, social, sha, scheduleOnly, columns: cols, absent, landingUrl: LANDING_URL };
}

/** What each platform would send for one column: the one shared text, with per-platform sha256 as evidence. */
function platformTexts(text) {
  const texts = { threads: text, instagram: text, x_draft: text };
  const sha = Object.fromEntries(Object.entries(texts).map(([k, v]) => [k, textSha(v)]));
  return { texts, sha256: sha, identical: new Set(Object.values(sha)).size === 1 };
}

/**
 * Dry run: reads only the checked-out repository (site/data/social, and site/data/daily when the social file
 * was built from a daily report). Reads no secret, opens no network connection, posts nothing. Verifies the
 * social file against its source (checkAgainstSource / checkAgainstSchedule), each card's local hash, and
 * reports per-platform texts and their sha256, for the normal version and for a correction of it.
 */
function dryRunLocal(opts, out) {
  const siteRoot = path.resolve(opts.siteRoot || path.join(__dirname, '..', 'site'));
  const day = opts.leagueDay;
  const fail = (reason, detail) => {
    out.reason = reason;
    if (detail) out.detail = detail;
    throw Object.assign(new Error(reason), { result: out });
  };
  if (!/^\d{4}-\d{2}-\d{2}$/.test(day || '')) fail('BAD_DATE');
  const socialPath = path.join(siteRoot, Social.socialRel(day));
  if (!fs.existsSync(socialPath)) fail('SOCIAL_COLUMN_MISSING', Social.socialRel(day));
  const socialBytes = fs.readFileSync(socialPath);
  if (opts.expectedSocialSha && shaOf(socialBytes) !== opts.expectedSocialSha) fail('PAGE_SHA_MISMATCH', 'social');
  let doc;
  try { doc = JSON.parse(socialBytes.toString('utf8')); } catch { fail('SOCIAL_COLUMN_INVALID', 'NOT_JSON'); }
  const scheduleOnly = doc && doc.source && doc.source.kind === Social.KIND_SCHEDULE;
  let report, sha = null, errors;
  if (scheduleOnly) {
    const slate = (opts.slateFor || require('./nba-daily-report.js').tonightSlate)(doc.source.slateDay);
    errors = Social.checkAgainstSchedule(doc, slate);
    report = { finals: [], slate };
  } else {
    const dailyPath = path.join(siteRoot, 'data/daily', day + '.json');
    if (!fs.existsSync(dailyPath)) fail('DAILY_MISSING', 'data/daily/' + day + '.json');
    const dailyBytes = fs.readFileSync(dailyPath);
    sha = shaOf(dailyBytes);
    if (opts.expectedSha && sha !== opts.expectedSha) fail('PAGE_SHA_MISMATCH');
    errors = Social.checkAgainstSource(doc, dailyBytes);
    report = JSON.parse(dailyBytes.toString('utf8'));
  }
  if (errors.length) fail('SOCIAL_COLUMN_INVALID', errors.join(','));
  const now = Date.parse(opts.now || new Date().toISOString());
  out.dryRun = true;
  out.secretsRead = false;
  out.network = false;
  out.requiredPlatforms = REQUIRED_PLATFORMS;
  out.source = scheduleOnly
    ? { kind: doc.source.kind, slateDay: doc.source.slateDay, scheduleSha256: doc.source.sha256, social: Social.socialRel(day), socialSha256: shaOf(socialBytes) }
    : { kind: doc.source.kind, daily: 'data/daily/' + day + '.json', dailySha256: sha, social: Social.socialRel(day), socialSha256: shaOf(socialBytes) };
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
    const copy = resultsCutover(column, report, entry);
    if (copy) {
      const item = text => ({ text, chars: text.length, sha256: textSha(text), attach: entry.image.url });
      const draft = copy.x.join('\n\n');
      out.wouldPost[column] = { marker: entry.marker, taipeiDate: entry.taipeiDate, imageUrl: entry.image.url,
        imageSha256: entry.image.sha256, threads: item(copy.threads), instagram: item(copy.instagram),
        x: { ...item(draft), parts: copy.x, mode: 'MANUAL_DRAFT' }, identicalAcrossPlatforms: false,
        ifCorrection: { threads: null, instagram: null, x: null, identicalAcrossPlatforms: false } };
      continue;
    }
    const p = platformTexts(entry.text);
    const corrected = correctionText(entry.text, entry.marker, correctionTag(columnContentHash(column, entry)), entry.link);
    const pc = platformTexts(corrected);
    out.wouldPost[column] = {
      marker: entry.marker, taipeiDate: entry.taipeiDate, text: entry.text,
      imageUrl: entry.image.url, imageSha256: entry.image.sha256,
      threads: { attach: entry.image.url, chars: entry.text.length, sha256: p.sha256.threads },
      instagram: { attach: entry.image.url, chars: entry.text.length, sha256: p.sha256.instagram },
      x: { mode: 'MANUAL_DRAFT', weighted: weightedLength(entry.text), weightedAutolink: Social.xAutolinkLength(entry.text), sha256: p.sha256.x_draft },
      identicalAcrossPlatforms: p.identical,
      ifCorrection: { text: corrected, threads: pc.sha256.threads, instagram: pc.sha256.instagram, x: pc.sha256.x_draft,
        xWeighted: weightedLength(corrected), identicalAcrossPlatforms: pc.identical },
      ...(column === 'schedule' && now >= Date.parse(entry.firstTipoff) ? { liveWouldSkip: 'SCHEDULE_ALREADY_STARTED' } : {})
    };
    if (!p.identical || !pc.identical) fail('PLATFORM_TEXT_DIVERGED', column);
  }
  out.reason = 'DRY_RUN';
  return out;
}

async function run(opts) {
  const fetchImpl = opts.fetch || globalThis.fetch;
  const env = opts.env || process.env;
  const column = opts.column || 'all';
  const out = { schema: 'mosport-media/daily-social-run@3', skipped: false, column, columns: {}, errors: [] };
  if (!COLUMN_CHOICES[column]) {
    out.reason = 'BAD_COLUMN';
    throw Object.assign(new Error(out.reason), { result: out });
  }
  // Dry run never reads secrets or the network (checked before secretsFrom is called).
  if (opts.dryRun) return dryRunLocal(opts, out);
  const sec = secretsFrom(env);
  if (!X_AUTOMATION) sec.xReady = false;
  const ready = { threads: sec.threadsReady, instagram: sec.igReady };
  // opts.requiredPlatforms exists for unit tests of one platform's logic; the CLI and workflow always use the default.
  const required = opts.requiredPlatforms || REQUIRED_PLATFORMS;
  const missing = required.filter(p => !ready[p]);
  out.requiredPlatforms = required;
  if (missing.length === required.length) {
    // Nothing can be posted. This is a missed post, not a clean skip: fail so the alert opens.
    out.reason = 'SECRETS_MISSING';
    out.errors = missing.map(p => p + ':REQUIRED_PLATFORM_NOT_CONFIGURED');
    throw Object.assign(new Error(out.reason), { result: out });
  }
  const live = await productionLive(fetchImpl, opts.leagueDay, { daily: opts.expectedSha, social: opts.expectedSocialSha }, COLUMN_CHOICES[column]);
  if (!live.live) {
    out.reason = live.reason;
    if (live.detail) out.detail = live.detail;
    throw Object.assign(new Error(live.reason), { result: out });
  }
  try {
    for (const col of Object.values(live.columns)) {
      const copy = resultsCutover(col.column, live.report, col.entry);
      if (!copy) continue;
      if (opts.correction) throw new Error('EMOJI_RESULTS_CORRECTION_REQUIRES_REVIEW');
      await assertCheckoutIsLive(fetchImpl, opts.checkoutCommit || checkoutCommit(), opts.liveWait);
      col.platformCopy = copy;
      col.contentHash = shaOf(JSON.stringify([col.contentHash, copy.instagram, copy.threads]));
    }
  } catch (error) {
    out.reason = redact(error.message);
    throw Object.assign(new Error(out.reason), { result: out });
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
  const blocked = await verifyAccounts(fetchImpl, sec, out);
  if (Object.keys(blocked).length) out.accounts = blocked;
  const day = live.social.day;
  const platforms = [
    ['threads', sec.threads, (text, col) => publishThreads(fetchImpl, sec.threads, text, col.imageUrl)],
    ['instagram', sec.ig, (text, col) => publishInstagram(fetchImpl, sec.ig, text, col.imageUrl)]
  ];
  for (const col of Object.values(live.columns)) {
    const result = out.columns[col.column] = {};
    const fail = (platform, error, extra) => {
      out.errors.push(col.column + ':' + platform + ':' + error);
      result[platform] = { state: 'FAILED', error, ...extra };
    };
    // 1) Look at every platform first; nothing is posted in this pass.
    const plans = [];
    for (const [platform, creds, publish] of platforms) {
      if (!ready[platform] && !required.includes(platform)) {
        result[platform] = { state: 'SKIPPED_NOT_REQUIRED' };
        continue;
      }
      if (!ready[platform]) {
        // A required platform without credentials is a missing post, never a quiet skip.
        fail(platform, 'REQUIRED_PLATFORM_NOT_CONFIGURED', { state: 'NOT_DELIVERED' });
        continue;
      }
      if (blocked[platform]) {
        // The credentials did not prove to be the expected account: never post there, not even to dedupe.
        fail(platform, blocked[platform], { state: 'NOT_DELIVERED' });
        continue;
      }
      try {
        const plan = await inspectPlatform({ fetchImpl, platform, creds, col, correction: opts.correction, file, cache, day });
        if (plan.done) {
          result[platform] = plan.done;
          if (plan.done.error) out.errors.push(col.column + ':' + platform + ':' + plan.done.error);
        }
        plans.push({ ...plan, platform, send: publish });
      } catch (err) {
        fail(platform, redact(err.message));
      }
    }
    // 2) One text for this column, across runs too. A platform that already carries this version fixes the
    //    form (plain or correction): a later run that fills a gap sends that very text, never the other form.
    //    With nothing delivered yet, the form is a correction only if a platform must correct now.
    const plain = col.entry.text;
    const fix = correctionText(col.entry.text, col.entry.marker, correctionTag(col.contentHash), col.entry.link);
    const formSha = { plain: textSha(plain), correction: textSha(fix) };
    const deliveredForm = p => (p.done.textSha256 === textSha(platformCorrection(col, p.platform)) || (!p.done.textSha256 && p.done.correction === true) ? 'correction' : 'plain');
    const have = plans.filter(p => p.done && p.done.state === 'ALREADY_POSTED' && !p.done.error && p.done.contentHash === col.contentHash);
    const haveForms = [...new Set(have.map(deliveredForm))];
    let toSend = plans.filter(p => p.publish);
    const wantCorrection = toSend.some(p => p.isCorrection);
    let conflict = null;
    if (haveForms.length > 1) conflict = 'PLATFORM_TEXT_DIVERGED';
    else if (haveForms.length === 1 && toSend.length && wantCorrection && haveForms[0] !== 'correction') conflict = 'VERSION_TEXT_CONFLICT';
    const isCorrection = haveForms.length ? haveForms.includes('correction') && haveForms.length === 1 : wantCorrection;
    const text = isCorrection ? fix : plain;
    const sha256 = isCorrection ? formSha.correction : formSha.plain;
    if (conflict) {
      // The platforms already disagree about this version's text. Posting more would add a third state: stop and report.
      for (const plan of toSend) fail(plan.platform, conflict, { state: 'NOT_DELIVERED' });
      if (!toSend.length) out.errors.push(col.column + ':' + conflict);
      toSend = [];
    }
    // 3) Post where this version is missing. A failure on one platform never holds back the other.
    for (const plan of toSend) {
      try {
        const platformText = isCorrection ? platformCorrection(col, plan.platform) : publishedCopy(col, plan.platform);
        const id = await plan.send(platformText, col);
        // textSha256 is only written once the readback shows this exact text on the platform.
        const receipt = {
          ...plan.identity, id, contentHash: plan.hash, correction: isCorrection, expectedTextSha256: textSha(platformText), via: 'publish',
          permalink: null, publishedAt: null, readbackPending: true
        };
        plan.save(receipt);
        result[plan.platform] = await plan.confirm(receipt, isCorrection ? 'CORRECTION_PUBLISHED' : 'PUBLISHED', platformText);
        if (result[plan.platform].error) out.errors.push(col.column + ':' + plan.platform + ':' + result[plan.platform].error);
      } catch (err) {
        fail(plan.platform, redact(err.message));
      }
    }
    // 4) Evidence: the sha256 of the text each platform actually carries for this version must be one value.
    const sentSha = {};
    for (const [platform] of platforms) {
      const r = result[platform];
      if (!r || r.error || !['PUBLISHED', 'CORRECTION_PUBLISHED', 'ALREADY_POSTED'].includes(r.state)) continue;
      sentSha[platform] = r.textSha256 || textSha(r.correction ? platformCorrection(col, platform) : publishedCopy(col, platform));
    }
    const distinct = [...new Set(Object.values(sentSha))];
    const mismatch = Object.entries(sentSha).some(([platform, hash]) =>
      hash !== textSha(isCorrection ? platformCorrection(col, platform) : publishedCopy(col, platform)));
    if (mismatch && !conflict) out.errors.push(col.column + ':PLATFORM_TEXT_DIVERGED');
    result.version = { correction: isCorrection, text, sha256, contentHash: col.contentHash, sentSha256: sentSha,
      identicalOnPlatforms: distinct.length <= 1 && (!distinct.length || distinct[0] === sha256), ...(conflict ? { conflict } : {}) };
    // X: manual. The draft is the very text of this run (plain or correction) plus the column card URL.
    if (col.platformCopy) {
      result.version.text = col.platformCopy.instagram;
      result.version.sha256 = textSha(col.platformCopy.instagram);
      result.version.texts = { instagram: col.platformCopy.instagram, threads: col.platformCopy.threads };
    }
    const xText = col.platformCopy ? col.platformCopy.x.join('\n\n') : text;
    result.x = { state: 'MANUAL_DRAFT', text: xText, sha256: textSha(xText), attach: col.imageUrl,
      ...(col.platformCopy ? { parts: col.platformCopy.x } : {}) };
    const delivered = new Set(['PUBLISHED', 'CORRECTION_PUBLISHED', 'ALREADY_POSTED']);
    result.delivered = required.filter(p => result[p] && delivered.has(result[p].state) && !result[p].error);
    result.notDelivered = required.filter(p => !result.delivered.includes(p));
  }
  if (out.errors.length) {
    out.reason = 'SOCIAL_PARTIAL_OR_FAILED';
    out.partial = Object.values(out.columns).some(c => c.delivered && c.delivered.length && c.notDelivered.length);
    const err = new Error('SOCIAL_PARTIAL_OR_FAILED');
    err.result = out;
    throw err;
  }
  out.reason = 'OK';
  return out;
}

/**
 * Alert dedupe key: the task's own target Taipei date + column. Never the clock of whoever asks.
 * The task is named by `day` (the ET day file it posts from) or, for a scheduled slot that has not chosen its
 * file yet, by `runCreatedAt`: the workflow run's original creation time, which stays the same when that run
 * is re-run on a later day. With neither, this throws ALERT_TARGET_UNKNOWN instead of guessing from "now".
 * The target date is the column's `taipeiDate` in the checked-out social file; without the file it is derived
 * from the day (昨日賽果: day + 1; 今日賽程: day + 2, the Taipei morning of the ET slate).
 * Two columns never share a key; a rerun of the same task keeps its key.
 */
function alertKey(column, opts = {}) {
  const Report = require('./nba-daily-report.js');
  const c = COLUMN_CHOICES[column] ? column : 'unknown';
  const DAY = /^\d{4}-\d{2}-\d{2}$/;
  let day = DAY.test(opts.day || '') ? opts.day : null;
  if (!day && opts.runCreatedAt) {
    if (!Number.isFinite(Date.parse(opts.runCreatedAt))) throw new Error('ALERT_TARGET_UNKNOWN: bad run time');
    day = Report.addEtDays(Report.etDate(new Date(opts.runCreatedAt).toISOString()), -1);
  }
  if (!day) throw new Error('ALERT_TARGET_UNKNOWN: no task day and no run creation time');
  let target = null;
  if (c === 'results' || c === 'schedule') {
    try {
      const siteRoot = path.resolve(opts.siteRoot || path.join(__dirname, '..', 'site'));
      const doc = JSON.parse(fs.readFileSync(path.join(siteRoot, Social.socialRel(day)), 'utf8'));
      const t = doc.columns && doc.columns[c] && doc.columns[c].taipeiDate;
      if (DAY.test(t || '')) target = t;
    } catch { /* derived below */ }
  }
  if (!target) target = Report.addEtDays(day, c === 'schedule' ? 2 : 1);
  return 'mosport-daily-social-failure:' + target + ':' + c;
}

/**
 * Which ET day file a scheduled slot posts. The answer depends only on the task's own time: the workflow run's
 * original creation time (`taskTime`), which is the same when that run is re-run on a later day. The current
 * clock is not an input, so a late rerun selects the same file as the original run (and the publisher's
 * first-tipoff check, which does use the real time, then refuses a 今日賽程 whose games have started).
 * Returns { day } ('' = nothing to post for this task); throws TASK_TIME_UNKNOWN without a usable task time.
 */
function scheduledTaskDay(column, taskTime, opts = {}) {
  if (column !== 'schedule' && column !== 'results') throw new Error('BAD_COLUMN');
  if (typeof taskTime !== 'string' || !/^\d{4}-\d{2}-\d{2}T/.test(taskTime) || !Number.isFinite(Date.parse(taskTime)))
    throw new Error('TASK_TIME_UNKNOWN: a scheduled slot needs its workflow run creation time; the clock is never used');
  const at = new Date(taskTime).toISOString();
  if (column === 'schedule') return { day: Social.scheduledScheduleDay(at, opts).day, taskTime: at };
  return { day: require('./nba-daily-report.js').scheduledSocialDay(at), taskTime: at };
}

/* Scheduled 今日賽程 slots (UTC cron → Taipei): the primary slot, a backup slot in case GitHub drops the
 * primary (it did on 2026-12-03), and the monitor that checks afterwards that the column went out. */
const SCHEDULE_CRONS = { primary: '15 22 * * *', backup: '40 22 * * *', monitor: '0 23 * * *' };

/* How long after a column's publish target (TARGET_TAIPEI in daily-social-columns.js: 今日賽程 07:00, 昨日賽果
 * 17:30 Asia/Taipei) a scheduled slot may still post. 今日賽程 is a pregame column: one hour, to 08:00 Taipei.
 * 昨日賽果 stays true for the rest of its Taipei evening: six hours, to 23:30 Taipei. */
const SLOT_GRACE_MIN = { schedule: 60, results: 360 };
const TOO_LATE_SLOT = 'TOO_LATE_SLOT';
const COLUMN_ZH = { schedule: '今日賽程', results: '昨日賽果' };

function taipeiIso(ms) {
  return new Date(ms + 8 * 3600e3).toISOString().slice(0, 19) + '+08:00';
}

/**
 * Is it too late for this scheduled slot to do its task? GitHub can start a scheduled run hours after its cron
 * time (on 2026-12-04 the 06:15 and 06:40 Taipei 今日賽程 slots started at 19:01 and 19:15 Taipei), and a run
 * created on time can still reach its posting step late (waiting in the concurrency group, waiting for Vercel).
 * By then the slot's own task is over, and a run created late selects the NEXT Taipei day's column, which does
 * not exist yet: a false SCHEDULE_FILE_MISSING alert.
 * Identity comes from the run's creation time only, exactly as for file selection and the alert key: the slot is
 * its cron's nominal occurrence (nominalSlot: the latest one at or before the creation time) and its task is the
 * column of the Taipei date that occurrence belongs to. The time that is judged is the later of the creation time
 * and `opts.now`, the moment the caller is about to act (the posting step passes the runner's clock; like the
 * publisher's first-tipoff check, lateness is about the real time). `tooLate` when
 *   PAST_PUBLISH_WINDOW  that time is after the column's publish target + SLOT_GRACE_MIN (posting slots), or
 *   NEXT_TAIPEI_DAY      that time is no longer on the task's Taipei date, or the run (by its creation time)
 *                        would select another date's column.
 * The monitor slot only checks NEXT_TAIPEI_DAY by creation time (it runs after the target by design, and a
 * monitor that executes late still checks the receipts of its own slot).
 * No file is read. The publish target is derived from TARGET_TAIPEI, the same constant the column's
 * `publishTargetTaipei` is written from, so a missing social file cannot hide a late slot.
 */
function slotLateness(column, cron, taskTime, opts = {}) {
  if (column !== 'schedule' && column !== 'results') throw new Error('BAD_COLUMN');
  if (typeof taskTime !== 'string' || !/^\d{4}-\d{2}-\d{2}T/.test(taskTime) || !Number.isFinite(Date.parse(taskTime)))
    throw new Error('TASK_TIME_UNKNOWN: a scheduled slot needs its workflow run creation time; the clock never names the task');
  const hasNow = opts.now !== undefined;
  if (hasNow && (typeof opts.now !== 'string' || !/^\d{4}-\d{2}-\d{2}T/.test(opts.now) || !Number.isFinite(Date.parse(opts.now))))
    throw new Error('EXECUTION_TIME_UNKNOWN: the time of the check is not a usable timestamp');
  const Report = require('./nba-daily-report.js');
  const Slots = require('./nba-daily-slots.js');
  const step = Slots.scheduledStep('report', cron);
  if (step !== 'social' && step !== 'monitor') throw new Error('NOT_A_SOCIAL_SLOT: ' + cron);
  if (step === 'monitor' && column !== 'schedule') throw new Error('BAD_COLUMN: the monitor checks 今日賽程');
  const posting = step === 'social';
  const created = Date.parse(taskTime);
  // The judged time: never earlier than the creation time, and for the monitor the creation time only.
  const at = posting && hasNow ? Math.max(created, Date.parse(opts.now)) : created;
  const nominal = Slots.nominalSlot('report', cron, new Date(created).toISOString());
  // Target Taipei date of the task selected at a given time; the same derivation alertKey uses without a file:
  // 今日賽程 = the Taipei morning after the ET slate day, 昨日賽果 = the day after the ET league day.
  const targetDate = iso => column === 'schedule' ? Report.addEtDays(Report.etDate(iso), 1) : Report.etDate(iso);
  const target = targetDate(nominal);
  const selects = targetDate(new Date(created).toISOString());
  const checkedTaipeiDate = taipeiIso(at).slice(0, 10);
  const publishTargetTaipei = target + 'T' + Social.TARGET_TAIPEI[column] + ':00+08:00';
  const graceMinutes = SLOT_GRACE_MIN[column];
  const deadline = Date.parse(publishTargetTaipei) + graceMinutes * 60e3;
  const reasons = [];
  if (posting && at > deadline) reasons.push('PAST_PUBLISH_WINDOW');
  if (selects !== target || checkedTaipeiDate !== target) reasons.push('NEXT_TAIPEI_DAY');
  const out = {
    column, cron, step, taskTime: new Date(created).toISOString(), nominalSlot: nominal,
    lateMinutes: Math.floor((created - Date.parse(nominal)) / 60e3),
    targetTaipeiDate: target, publishTargetTaipei, graceMinutes, deadlineTaipei: taipeiIso(deadline),
    runTaipei: taipeiIso(created), checkedAt: new Date(at).toISOString(), checkedTaipei: taipeiIso(at),
    selectsTaipeiDate: selects, tooLate: reasons.length > 0
  };
  if (!out.tooLate) return out;
  const hm = iso => iso.slice(0, 10) + ' ' + iso.slice(11, 16);
  const due = taipeiIso(Date.parse(nominal));
  const drift = selects !== target
    ? 'it would now select the Taipei ' + selects + ' column instead of ' + target
    : 'it is no longer on Taipei ' + target;
  // Created on time (or late but inside the window) and only now past it: say when the step actually ran.
  const executedLater = at > created;
  out.code = TOO_LATE_SLOT;
  out.reasons = reasons;
  out.message = TOO_LATE_SLOT + ': ' + column + ' slot "' + cron + '" was due ' + hm(due) + ' Taipei; this run was created ' + hm(out.runTaipei) +
    ' Taipei (' + out.lateMinutes + ' min late)' + (executedLater ? ' and reached this check at ' + hm(out.checkedTaipei) + ' Taipei' : '') + '. ' +
    (posting ? 'Publish target ' + hm(publishTargetTaipei) + ' + ' + graceMinutes + ' min = deadline ' + hm(out.deadlineTaipei) + ' Taipei. ' : '') +
    'Reasons: ' + reasons.join(', ') + (reasons.includes('NEXT_TAIPEI_DAY') ? ' (' + drift + ')' : '') + '. ' +
    (posting ? 'Nothing is posted and no alert is opened for this slot.' : 'The monitor checks the Taipei ' + target + ' column, the task of its own slot.');
  out.summary = [
    posting ? '### SKIP — ' + TOO_LATE_SLOT + '（未發布，不開警示）' : '### 07:00 監控時段過晚啟動（' + TOO_LATE_SLOT + '）',
    '',
    '- 欄目：`' + column + '`（' + COLUMN_ZH[column] + '），排程 `' + cron + '`',
    '- 這個時段應在台北 ' + hm(due) + ' 啟動；GitHub 實際建立這次 run 於台北 ' + hm(out.runTaipei) + '，晚了 ' + out.lateMinutes + ' 分鐘',
    ...(executedLater ? ['- 實際執行到發文檢查的時間：台北 ' + hm(out.checkedTaipei) + '（排隊或等待上線之後）'] : []),
    ...(posting ? ['- 發布目標台北 ' + hm(publishTargetTaipei) + ' ＋ 寬限 ' + graceMinutes + ' 分鐘 ＝ 截止台北 ' + hm(out.deadlineTaipei)] : []),
    '- 原因：' + reasons.map(r => '`' + r + '`').join('、') +
      (selects !== target ? '（現在選檔會改抓台北 ' + selects + ' 的欄目，不是這個時段的 ' + target + '）' : ''),
    posting
      ? '- 本次沒有發任何貼文，也沒有為這個時段開警示。要補發請手動 Run workflow（step=social，取消勾選 dry_run）。'
      : '- 監控改查這個時段自己的台北 ' + target + ' 欄目，不查隔天的欄目。'
  ];
  return out;
}

/**
 * 07:00 Taipei check for 今日賽程: did this task's column reach every required platform?
 * Reads only checked-out files, the receipts file and the scheduled-run history; posts nothing.
 *   { status: 'SKIP_NO_GAMES' }  no game on the official schedule for the task's ET slate: normal
 *   { status: 'OK' }             a receipt confirms this version on every required platform
 *   { status: 'MISSING', missing: [...] }  anything else; `missing` says what, per platform
 * A receipt counts only if it is for this version (contentHash) and its text was confirmed by readback
 * (not readbackPending). An unreadable receipts file counts as missing: the monitor never assumes delivery.
 * `slotsInProgress` names a posting slot that had not finished when the monitor looked.
 */
function socialMonitor({ taskTime, receiptsFile, runs = [], siteRoot, slateFor, cron } = {}) {
  if (typeof taskTime !== 'string' || !Number.isFinite(Date.parse(taskTime))) throw new Error('TASK_TIME_UNKNOWN');
  const createdAt = new Date(taskTime).toISOString();
  // A monitor run that GitHub started so late that it would look at the next Taipei day's column (which does
  // not exist yet: a false SCHEDULE_FILE_MISSING) checks the task of its own slot instead. Only with `cron`.
  const late = cron ? slotLateness('schedule', cron, createdAt) : null;
  const at = late && late.tooLate ? new Date(late.nominalSlot).toISOString() : createdAt;
  const root = path.resolve(siteRoot || path.join(__dirname, '..', 'site'));
  const out = { schema: 'mosport-media/daily-social-monitor@1', column: 'schedule', taskTime: at, requiredPlatforms: REQUIRED_PLATFORMS, missing: [] };
  if (late && late.tooLate) out.lateSlot = late;
  // Scheduled runs of this task's two slots, created since the primary slot time on the task's UTC day.
  const since = Date.parse(at.slice(0, 10) + 'T22:15:00Z') - (Date.parse(at) < Date.parse(at.slice(0, 10) + 'T22:15:00Z') ? 24 * 3600e3 : 0);
  out.runs = {};
  for (const [slot, cron] of [['primary', SCHEDULE_CRONS.primary], ['backup', SCHEDULE_CRONS.backup]]) {
    const run = runs.find(r => r.displayTitle === 'NBA schedule: ' + cron && Date.parse(r.createdAt) >= since && Date.parse(r.createdAt) <= Date.parse(createdAt));
    out.runs[slot] = run ? { id: run.databaseId, createdAt: run.createdAt, ...(run.status ? { status: run.status } : {}), ...(run.conclusion ? { conclusion: run.conclusion } : {}) } : null;
  }
  // The monitor runs in its own concurrency group, so a posting slot may still be running or queued when it
  // looks. That is reported next to the missing receipts (the column is still not out by 07:00).
  out.slotsInProgress = Object.entries(out.runs).filter(([, r]) => r && r.status && r.status !== 'completed').map(([slot]) => slot);
  let day;
  try {
    day = Social.scheduledScheduleDay(at, { siteRoot: root, slateFor }).day;
  } catch (err) {
    out.status = 'MISSING';
    out.alertKey = alertKey('schedule', { runCreatedAt: at, siteRoot: root });
    out.missing.push({ platform: 'all', reason: err.code || 'SCHEDULE_FILE_MISSING', detail: err.message });
    return out;
  }
  if (!day) return { ...out, status: 'SKIP_NO_GAMES' };
  out.day = day;
  out.alertKey = alertKey('schedule', { day, siteRoot: root });
  const entry = JSON.parse(fs.readFileSync(path.join(root, Social.socialRel(day)), 'utf8')).columns.schedule;
  const hash = columnContentHash('schedule', entry);
  out.marker = entry.marker;
  out.contentHash = hash;
  let accounts = null;
  try {
    if (receiptsFile && fs.existsSync(receiptsFile)) accounts = readReceipts(receiptsFile).days[day]?.accounts || {};
  } catch { accounts = null; }
  out.receipts = {};
  for (const platform of REQUIRED_PLATFORMS) {
    if (accounts === null) {
      out.missing.push({ platform, reason: 'RECEIPTS_UNAVAILABLE' });
      continue;
    }
    const found = Object.entries(accounts).filter(([k]) => k.startsWith(platform + ':') && k.endsWith(':schedule')).map(([, r]) => r);
    const ok = found.find(r => r.id && r.contentHash === hash && !r.readbackPending);
    if (ok) {
      out.receipts[platform] = { id: ok.id, permalink: ok.permalink || null, textSha256: ok.textSha256 || null };
      continue;
    }
    const pending = found.find(r => r.id && r.readbackPending);
    const other = found.find(r => r.id);
    out.missing.push(pending
      ? { platform, reason: 'RECEIPT_TEXT_UNCONFIRMED', id: pending.id, permalink: pending.permalink || null }
      : other ? { platform, reason: 'RECEIPT_IS_ANOTHER_VERSION', id: other.id } : { platform, reason: 'NO_RECEIPT' });
  }
  out.status = out.missing.length ? 'MISSING' : 'OK';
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
      'social-sha': { type: 'string' },
      'alert-key': { type: 'boolean' },
      now: { type: 'string' },
      'run-created-at': { type: 'string' },
      'scheduled-day': { type: 'boolean' },
      'slot-check': { type: 'boolean' },
      cron: { type: 'string' },
      monitor: { type: 'boolean' },
      receipts: { type: 'string' },
      history: { type: 'string' },
      column: { type: 'string', default: 'all' }
    }
  });
  if (values.monitor) {
    let runs = [];
    try { if (values.history) runs = JSON.parse(fs.readFileSync(values.history, 'utf8')); } catch { runs = []; }
    console.log(JSON.stringify(socialMonitor({ taskTime: values['run-created-at'], receiptsFile: values.receipts, runs, cron: values.cron }), null, 2));
    return;
  }
  if (values['slot-check']) {
    // Prints the lateness decision of a scheduled slot as JSON (tooLate true/false). Posts and reads nothing.
    // --now is required here: the caller is about to act, so the real time of the check is part of the decision.
    if (typeof values.now !== 'string') throw new Error('EXECUTION_TIME_UNKNOWN: --slot-check needs --now');
    console.log(JSON.stringify(slotLateness(values.column, values.cron, values['run-created-at'], { now: values.now }), null, 2));
    return;
  }
  if (values['scheduled-day']) {
    console.log(scheduledTaskDay(values.column, values['run-created-at']).day);
    return;
  }
  if (values['alert-key']) {
    console.log(alertKey(values.column, { day: values.date, runCreatedAt: values['run-created-at'] }));
    return;
  }
  if (values['expiry-summary']) {
    console.log(expirySummary(process.env));
    return;
  }
  if (!values.date) throw new Error('DATE_REQUIRED');
  if (!COLUMN_CHOICES[values.column]) throw new Error('BAD_COLUMN: expected schedule, results or all');
  const result = await run({ leagueDay: values.date, column: values.column, dryRun: values['dry-run'], correction: values.correction, expectedSha: values.sha, expectedSocialSha: values['social-sha'] });
  console.log(JSON.stringify(result, null, 2));
  return result;
}

module.exports = {
  secretsFrom, redact, expiryOf, expirySummary, WARN_MS,
  productionLive, run, main, markerDay, MARKER_RE, THREADS_BASE, IG_BASE, X_TWEETS, X_USER_ID,
  COLUMN_CHOICES, LANDING_URL, correctionText, correctionTag, columnContentHash, dryRunLocal, platformTexts, X_AUTOMATION, REQUIRED_PLATFORMS, alertKey, scheduledTaskDay, inspectPlatform, textDiff, threadsTagRewrite, instagramMentionRewrite, socialMonitor, SCHEDULE_CRONS, normText,
  slotLateness, SLOT_GRACE_MIN, TOO_LATE_SLOT,
  resultsCutover, EMOJI_RESULTS_FROM   // exported for tests only; no caller outside this file
};

if (require.main === module) {
  main().catch(err => {
    if (err.result) console.log(JSON.stringify(err.result, null, 2));
    console.error(redact(err.message || String(err)));
    process.exitCode = err.result && err.result.reason && String(err.result.reason).startsWith('PAGE_') ? 3 : 2;
  });
}
