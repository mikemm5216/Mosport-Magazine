'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const S = require('../../scripts/nba-daily-social.js');
const T = require('../../scripts/nba-daily-token-check.js');
const R = require('../../scripts/nba-daily-report.js');

const Social = require('../../scripts/daily-social-columns.js');

const publishedAt = '2026-11-30T09:30:00Z';
const landingUrl = 'https://www.mosport.app/';
// Before the 「今日賽程」 first tipoff (2026-11-30T00:00:00Z), so that column is not stale.
const NOW = '2026-11-29T23:00:00Z';
const jpegBuf = Buffer.from([0xFF, 0xD8, 0xFF, 0xD9, 0x00, 0x01, 0x02, 0x03]);
const schedJpeg = Buffer.from([0xFF, 0xD8, 0xFF, 0xD9, 0x09, 0x08]);
const sha = b => crypto.createHash('sha256').update(b).digest('hex');
const jpegSha = sha(jpegBuf);
const copy = R.buildCopy('2026-11-29',
  [{ away: 'MIA', home: 'CLE', awayScore: 112, homeScore: 108, tipoff: '2026-11-29T20:30:00Z' }],
  [{ away: 'WAS', home: 'CHA', tipoff: '2026-11-30T00:00:00Z' }]
);
const report = {
  schema: 'mosport-media/daily-report@1',
  leagueDay: '2026-11-29',
  slateDay: '2026-11-30',
  skip: false,
  finals: [{ nbaGameId: '0022600305', away: 'MIA', home: 'CLE', awayScore: 112, homeScore: 108, tipoff: '2026-11-29T20:30:00Z' }],
  slate: [{ nbaGameId: '0022600309', away: 'WAS', home: 'CHA', tipoff: '2026-11-30T00:00:00Z' }],
  copy,
  card: { file: 'data/daily/2026-11-29-ig.jpg', sha256: jpegSha, width: 1080, height: 1350, format: 'jpeg' }
};

/** The public social file built from exact daily bytes (as the daily report writes it). */
function socialFor(daily, images = { results: jpegBuf, schedule: schedJpeg }) {
  const bytes = Buffer.from(JSON.stringify(daily));
  const imgs = {};
  for (const [k, b] of Object.entries(images)) imgs[k] = { bytes: b, width: 1080, height: 1350 };
  return Social.buildDocument(daily, bytes, imgs, '2026-11-30T08:31:00Z');
}
const social = socialFor(report);
const resultsText = social.columns.results.text;
const scheduleText = social.columns.schedule.text;

/** Serves www.mosport.app: daily JSON, social JSON and both column cards. Returns null for anything else. */
function liveSite(state = {}) {
  return url => {
    const u = String(url);
    const daily = state.report || report;
    if (u === 'https://www.mosport.app/data/daily/2026-11-29.json') return bufRes(Buffer.from(JSON.stringify(daily)));
    if (u === 'https://www.mosport.app/data/social/2026-11-29.json') {
      if (state.socialStatus) return bufRes(Buffer.from('not found'), state.socialStatus);
      return bufRes(Buffer.from(JSON.stringify(state.social || social)));
    }
    if (u === 'https://www.mosport.app/data/social/2026-11-29-results.jpg') return bufRes(state.resultsImage || jpegBuf);
    if (u === 'https://www.mosport.app/data/social/2026-11-29-schedule.jpg') return bufRes(state.scheduleImage || schedJpeg);
    return null;
  };
}
const site = liveSite();
const runAt = opts => S.run({ leagueDay: '2026-11-29', now: NOW, ...opts });

test('missing secrets skip cleanly and never look like a failure', async () => {
  const out = await S.run({
    leagueDay: '2026-11-29',
    env: {},
    fetch: async () => { throw new Error('FETCH_SHOULD_NOT_RUN'); }
  });
  assert.equal(out.skipped, true);
  assert.equal(out.reason, 'SECRETS_MISSING');
});

test('redact strips tokens from logs', () => {
  const s = S.redact('https://graph.threads.net/v1.0/me?access_token=SECRETTOKEN123&fields=id');
  assert.doesNotMatch(s, /SECRETTOKEN123/);
  assert.match(s, /access_token=REDACTED/);
});

function jsonRes(obj, status = 200) {
  return { status, text: async () => JSON.stringify(obj), arrayBuffer: async () => Buffer.from(JSON.stringify(obj)) };
}
function verifiedIdentity(url, opts) {
  if (opts.method !== 'GET') return null;
  const { hostname, pathname, searchParams } = new URL(url);
  if (hostname === 'api.x.com' && pathname === '/2/users/me') {
    assert.match(opts.headers.authorization, /^OAuth /);
    return jsonRes({ data: { id: '2127338444485693441', username: 'Mosportapp' } });
  }
  if (hostname === 'graph.threads.net' && pathname === '/v1.0/me') {
    assert.equal(searchParams.get('fields'), 'id,username');
    return jsonRes({ id: '1', username: 'mosport.app' });
  }
  if (hostname === 'graph.facebook.com' && pathname === '/v27.0/2') {
    assert.equal(searchParams.get('fields'), 'username');
    return jsonRes({ id: '2', username: 'mosport.app' });
  }
  return null;
}

function bufRes(buf, status = 200) {
  return { status, arrayBuffer: async () => buf, text: async () => buf.toString() };
}

const metaEnv = { THREADS_USER_ID: '1', THREADS_ACCESS_TOKEN: 't', IG_USER_ID: '2', IG_ACCESS_TOKEN: 'i' };
const xEnv = {
  X_API_KEY: 'ck', X_API_SECRET: 'cs',
  X_ACCESS_TOKEN: 'at', X_ACCESS_TOKEN_SECRET: 'ats'
};

/** A checked-out site tree (data/daily + data/social + both cards) as the dry run reads it. */
function localSite(t, daily = report, doc = social, images = { results: jpegBuf, schedule: schedJpeg }) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'social-site-'));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  fs.mkdirSync(path.join(root, 'data/daily'), { recursive: true });
  fs.mkdirSync(path.join(root, 'data/social'), { recursive: true });
  fs.writeFileSync(path.join(root, 'data/daily/2026-11-29.json'), Buffer.from(JSON.stringify(daily)));
  fs.writeFileSync(path.join(root, 'data/social/2026-11-29.json'), JSON.stringify(doc, null, 2) + '\n');
  for (const [k, b] of Object.entries(images)) fs.writeFileSync(path.join(root, 'data/social/2026-11-29-' + k + '.jpg'), b);
  return root;
}

test('dry-run reads no secret and no network: checked-out files only, identical text per platform', async t => {
  const root = localSite(t);
  const env = new Proxy({}, { get(_, k) { if (typeof k === 'string' && /TOKEN|SECRET|API_KEY|USER_ID/.test(k)) throw new Error('SECRET_READ ' + k); } });
  const out = await runAt({ dryRun: true, siteRoot: root, env, fetch: async () => { throw new Error('NETWORK_SHOULD_NOT_RUN'); } });
  assert.equal(out.reason, 'DRY_RUN');
  assert.equal(out.secretsRead, false);
  assert.equal(out.network, false);
  for (const [column, text] of [['results', resultsText], ['schedule', scheduleText]]) {
    const w = out.wouldPost[column];
    assert.equal(w.text, text);
    assert.equal(w.identicalAcrossPlatforms, true);
    assert.equal(w.threads.sha256, sha(Buffer.from(text, 'utf8')));
    assert.equal(w.instagram.sha256, w.threads.sha256);
    assert.equal(w.x.sha256, w.threads.sha256);
    assert.equal(w.x.mode, 'MANUAL_DRAFT');
    assert.equal(w.x.weighted, social.columns[column].x_weighted_length);
    assert.equal(w.instagram.attach, 'https://www.mosport.app/data/social/2026-11-29-' + column + '.jpg');
  }
  assert.equal(out.source.dailySha256, sha(Buffer.from(JSON.stringify(report))));
  // A past slate is reported, not refused, so a dry run can still show the evidence.
  const late = await runAt({ dryRun: true, siteRoot: root, now: '2026-11-30T01:00:00Z' });
  assert.equal(late.wouldPost.schedule.liveWouldSkip, 'SCHEDULE_ALREADY_STARTED');
  const one = await runAt({ dryRun: true, siteRoot: root, column: 'schedule' });
  assert.deepEqual(Object.keys(one.wouldPost), ['schedule']);
});

test('dry-run refuses a tampered social file, a wrong card or a different daily sha', async t => {
  const edited = JSON.parse(JSON.stringify(social));
  edited.columns.results.text += '\n加料';
  await assert.rejects(runAt({ dryRun: true, siteRoot: localSite(t, report, edited) }), err => err.result.reason === 'SOCIAL_COLUMN_INVALID');
  await assert.rejects(runAt({ dryRun: true, siteRoot: localSite(t, report, social, { results: schedJpeg, schedule: schedJpeg }) }),
    err => err.result.reason === 'SOCIAL_IMAGE_SHA_MISMATCH' && err.result.detail === 'results');
  await assert.rejects(runAt({ dryRun: true, siteRoot: localSite(t), expectedSha: '0'.repeat(64) }), err => err.result.reason === 'PAGE_SHA_MISMATCH');
  const missing = localSite(t);
  fs.rmSync(path.join(missing, 'data/social/2026-11-29.json'));
  await assert.rejects(runAt({ dryRun: true, siteRoot: missing }), err => err.result.reason === 'SOCIAL_COLUMN_MISSING');
});

/** A fake Meta + X account that records every write and returns realistic read-backs. */
function platformFake(opts = {}) {
  const sent = { threads: [], instagram: [], x: [] };
  const timelines = { threads: opts.threads || [], instagram: opts.instagram || [], x: opts.x || [] };
  let n = 0;
  const xCalls = [];
  const fetch = async (url, o = {}) => {
    const live = (opts.site || site)(url);
    if (live) return live;
    if (new URL(url).hostname === 'api.x.com') xCalls.push((o.method || 'GET') + ' ' + new URL(url).pathname);
    const identity = verifiedIdentity(url, o);
    if (identity) return identity;
    const { hostname, pathname, searchParams } = new URL(url);
    const body = o.body && o.method === 'POST' && hostname !== 'api.x.com' ? Object.fromEntries(new URLSearchParams(o.body)) : null;
    if (pathname === '/v1.0/1/threads_publishing_limit') return jsonRes({ data: [{ quota_usage: 0, config: { quota_total: 250 } }] });
    if (pathname === '/v27.0/2/content_publishing_limit') return jsonRes({ data: [{ quota_usage: 0, config: { quota_total: 50 } }] });
    if (pathname === '/v1.0/1/threads' && o.method === 'GET') return jsonRes({ data: timelines.threads });
    if (pathname === '/v27.0/2/media' && o.method === 'GET') return jsonRes({ data: timelines.instagram });
    if (pathname === '/2/users/' + S.X_USER_ID + '/tweets') return jsonRes({ data: timelines.x });
    if (pathname === '/v1.0/1/threads' && o.method === 'POST') {
      if (opts.failThreads) return { status: 500, text: async () => 'threads boom' };
      sent.threads.push(body);
      return jsonRes({ id: 'tc' + (++n) });
    }
    if (/^\/v1\.0\/tc\d+$/.test(pathname)) return jsonRes({ status: 'FINISHED' });
    if (pathname === '/v1.0/1/threads_publish') {
      const id = 'tp' + sent.threads.length;
      timelines.threads.unshift({ id, text: sent.threads.at(-1).text });
      return jsonRes({ id });
    }
    if (/^\/v1\.0\/tp\d+$/.test(pathname)) {
      return jsonRes({ id: pathname.split('/').pop(), username: 'mosport.app', permalink: 'https://www.threads.com/@mosport.app/post/' + pathname.split('/').pop(), timestamp: publishedAt });
    }
    if (pathname === '/v27.0/2/media' && o.method === 'POST') { sent.instagram.push(body); return jsonRes({ id: 'igc' + (++n) }); }
    if (searchParams.get('fields') === 'status_code') return jsonRes({ status_code: 'FINISHED' });
    if (pathname === '/v27.0/2/media_publish') {
      const id = 'igp' + sent.instagram.length;
      timelines.instagram.unshift({ id, caption: sent.instagram.at(-1).caption });
      return jsonRes({ id });
    }
    if (/^\/v27\.0\/igp\d+$/.test(pathname)) {
      assert.equal(searchParams.get('fields'), 'id,username,permalink,timestamp');
      return jsonRes({ id: pathname.split('/').pop(), username: 'mosport.app', permalink: 'https://www.instagram.com/p/' + pathname.split('/').pop() + '/', timestamp: publishedAt });
    }
    if (pathname === '/2/tweets' && o.method === 'POST') {
      assert.match(o.headers.authorization, /^OAuth /);
      const payload = JSON.parse(o.body);
      sent.x.push(payload);
      const id = 'x' + sent.x.length;
      timelines.x.unshift({ id, text: payload.text, created_at: publishedAt });
      return jsonRes({ data: { id, text: payload.text } });
    }
    if (pathname.startsWith('/2/tweets/') && o.method === 'GET') {
      return jsonRes({ data: { id: pathname.split('/').pop(), author_id: S.X_USER_ID, created_at: publishedAt } });
    }
    throw new Error('unexpected ' + (o.method || 'GET') + ' ' + S.redact(url));
  };
  return { fetch, sent, timelines, xCalls };
}

test('Threads and Instagram send each column text byte for byte with the card; X is a manual draft of the same text', async t => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'social-receipts-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const fake = platformFake();
  // X secrets present on purpose: X must still never be called.
  const out = await runAt({ fetch: fake.fetch, env: { ...metaEnv, ...xEnv, SOCIAL_POST_RECEIPTS_FILE: path.join(dir, 'r.json') } });
  assert.equal(out.reason, 'OK');
  const entries = [social.columns.schedule, social.columns.results];
  for (const c of entries) {
    for (const p of ['threads', 'instagram']) assert.equal(out.columns[c.column][p].state, 'PUBLISHED', c.column + ' ' + p);
    assert.deepEqual(out.columns[c.column].x, { state: 'MANUAL_DRAFT', text: c.text, sha256: sha(Buffer.from(c.text, 'utf8')), attach: c.image.url });
  }
  assert.deepEqual(fake.sent.threads.map(b => b.text), entries.map(c => c.text));
  assert.deepEqual(fake.sent.instagram.map(b => b.caption), entries.map(c => c.text));
  assert.deepEqual(fake.sent.x, []);
  assert.deepEqual(fake.xCalls, []);
  assert.deepEqual(fake.sent.threads.map(b => [b.media_type, b.image_url]), entries.map(c => ['IMAGE', c.image.url]));
  assert.deepEqual(fake.sent.instagram.map(b => b.image_url), entries.map(c => c.image.url));
  // The daily JSON's English copy is never sent anywhere.
  const all = JSON.stringify(fake.sent);
  for (const english of [copy.threads, copy.instagram, copy.x]) assert.ok(!all.includes(JSON.stringify(english).slice(1, -1)));
  assert.doesNotMatch(all, /MOSPORT daily report/);
  assert.equal(out.columns.results.instagram.landingUrl, landingUrl);
  assert.equal(out.columns.results.instagram.permalink, 'https://www.instagram.com/p/igp2/');
});

test('X secrets alone post nothing: the job skips as SECRETS_MISSING without any request', async () => {
  const out = await runAt({ env: xEnv, fetch: async () => { throw new Error('FETCH_SHOULD_NOT_RUN'); } });
  assert.equal(out.reason, 'SECRETS_MISSING');
  assert.equal(S.X_AUTOMATION, false);
});

test('dedupes an already-published Threads post for the same column and day', async () => {
  const fake = platformFake({ threads: [{ id: 'th1', text: resultsText, permalink: 'https://www.threads.com/@mosport.app/post/x' }] });
  const out = await runAt({ column: 'results', fetch: fake.fetch, env: metaEnv });
  assert.equal(out.columns.results.threads.state, 'ALREADY_POSTED');
  assert.equal(out.columns.results.instagram.state, 'PUBLISHED');
  assert.equal(fake.sent.threads.length, 0);
  const { platform, accountId, accountHandle, id, permalink, publishedAt: timestamp, column } = out.columns.results.instagram;
  assert.deepEqual({ platform, column, accountId, accountHandle, id, permalink, timestamp, landingUrl: out.columns.results.instagram.landingUrl }, {
    platform: 'instagram', column: 'results', accountId: '2', accountHandle: 'mosport.app', id: 'igp1',
    permalink: 'https://www.instagram.com/p/igp1/', timestamp: publishedAt, landingUrl
  });
});

test('dedupes Instagram using the column text as the caption', async () => {
  const fake = platformFake({ instagram: [{ id: 'ig1', caption: resultsText, permalink: 'https://www.instagram.com/p/x/' }] });
  const out = await runAt({ column: 'results', fetch: fake.fetch, env: { IG_USER_ID: '2', IG_ACCESS_TOKEN: 'i' } });
  assert.equal(out.columns.results.instagram.state, 'ALREADY_POSTED');
  assert.equal(out.columns.results.threads.state, 'SKIPPED_NO_SECRETS');
  assert.equal(fake.sent.instagram.length, 0);
});

test('each column dedupes on its own marker: a posted 昨日賽果 never blocks 今日賽程', async () => {
  const threadsEnv = { THREADS_USER_ID: '1', THREADS_ACCESS_TOKEN: 't' };
  const fake = platformFake({ threads: [{ id: 'old', text: resultsText, permalink: 'https://www.threads.com/@mosport.app/post/old' }] });
  const out = await runAt({ fetch: fake.fetch, env: threadsEnv });
  assert.equal(out.columns.results.threads.state, 'ALREADY_POSTED');
  assert.equal(out.columns.schedule.threads.state, 'PUBLISHED');
  assert.deepEqual(fake.sent.threads.map(p => p.text), [scheduleText]);
  // A legacy English post for the same ET day is not a column post either.
  const legacy = platformFake({ threads: [{ id: 'eng', text: copy.threads }] });
  const again = await runAt({ column: 'results', fetch: legacy.fetch, env: threadsEnv });
  assert.equal(again.columns.results.threads.state, 'PUBLISHED');
  assert.deepEqual(legacy.sent.threads.map(p => p.text), [resultsText]);
});

test('--column limits the run to one column', async () => {
  const fake = platformFake();
  const out = await runAt({ column: 'schedule', fetch: fake.fetch, env: metaEnv });
  assert.deepEqual(Object.keys(out.columns), ['schedule']);
  assert.deepEqual(fake.sent.threads.map(p => p.text), [scheduleText]);
  await assert.rejects(runAt({ column: 'focus', fetch: fake.fetch, env: metaEnv }), err => err.result.reason === 'BAD_COLUMN');
});

test('refuses to post when the live JSON does not match the expected digest', async () => {
  const fetchImpl = async url => site(url) || (() => { throw new Error('unexpected ' + url); })();
  await assert.rejects(
    () => runAt({ expectedSha: '0'.repeat(64), fetch: fetchImpl, env: { THREADS_USER_ID: '1', THREADS_ACCESS_TOKEN: 't' } }),
    err => err.message === 'PAGE_SHA_MISMATCH'
  );
});

test('a missing social file is SOCIAL_COLUMN_MISSING: no fallback to the English copy, nothing posted', async () => {
  for (const status of [404, 500]) {
    const writes = [];
    const live = liveSite({ socialStatus: status });
    const fetch = async (url, o = {}) => {
      if (o.method === 'POST') writes.push(url);
      return live(url) || verifiedIdentity(url, o) || jsonRes({ data: [] });
    };
    await assert.rejects(runAt({ fetch, env: { ...metaEnv, ...xEnv } }), err => {
      assert.equal(err.result.reason, 'SOCIAL_COLUMN_MISSING');
      assert.equal(err.result.detail, 'SOCIAL_HTTP_' + status);
      return true;
    });
    assert.deepEqual(writes, []);
  }
});

test('an invalid, stale or tampered social file is refused before any write', async () => {
  const otherSource = socialFor({ ...report, generatedAt: 'other bytes' });
  const edited = JSON.parse(JSON.stringify(social));
  edited.columns.results.text = edited.columns.results.text + '\n加料';
  const noText = JSON.parse(JSON.stringify(social));
  delete noText.columns.schedule.text;
  const cases = [
    [{ social: otherSource }, 'SOCIAL_COLUMN_INVALID', /SOURCE_SHA_MISMATCH/],
    [{ social: edited }, 'SOCIAL_COLUMN_INVALID', /COLUMN_RESULTS_X_LENGTH_MISMATCH/],
    [{ social: noText }, 'SOCIAL_COLUMN_INVALID', /COLUMN_SCHEDULE_TEXT/],
    [{ resultsImage: Buffer.concat([jpegBuf, Buffer.from([1])]) }, 'SOCIAL_IMAGE_SHA_MISMATCH', /results/],
    [{ scheduleImage: Buffer.from('PNG') }, 'SOCIAL_IMAGE_NOT_JPEG', /schedule/]
  ];
  for (const [state, reason, detail] of cases) {
    const writes = [];
    const live = liveSite(state);
    const fetch = async (url, o = {}) => {
      if (o.method === 'POST') writes.push(url);
      return live(url) || verifiedIdentity(url, o) || jsonRes({ data: [] });
    };
    await assert.rejects(runAt({ fetch, env: { ...metaEnv, ...xEnv } }), err => {
      assert.equal(err.result.reason, reason);
      assert.match(err.result.detail, detail);
      return true;
    });
    assert.deepEqual(writes, []);
  }
});

test('no slate: 今日賽程 is absent and skipped as no data; a column missing despite data is a failure', async () => {
  const noSlate = { ...report, slate: [] };
  const noSlateSocial = socialFor(noSlate, { results: jpegBuf });
  assert.deepEqual(Object.keys(noSlateSocial.columns), ['results']);
  const fake = platformFake({ site: liveSite({ report: noSlate, social: noSlateSocial }) });
  const out = await runAt({ fetch: fake.fetch, env: metaEnv });
  assert.deepEqual(out.columns.schedule, { state: 'SKIPPED_NO_DATA', reason: 'SOCIAL_COLUMN_ABSENT' });
  assert.equal(out.columns.results.threads.state, 'PUBLISHED');

  // The slate exists in the daily JSON but the social file lacks its column: refuse, do not guess.
  const dropped = socialFor(report, { results: jpegBuf, schedule: schedJpeg });
  delete dropped.columns.schedule;
  const live = liveSite({ social: dropped });
  const writes = [];
  const fetch = async (url, o = {}) => { if (o.method === 'POST') writes.push(url); return live(url) || verifiedIdentity(url, o) || jsonRes({ data: [] }); };
  await assert.rejects(runAt({ column: 'schedule', fetch, env: metaEnv }), err => {
    assert.equal(err.result.reason, 'SOCIAL_COLUMN_MISSING');
    assert.equal(err.result.detail, 'schedule');
    return true;
  });
  assert.deepEqual(writes, []);
});

test('今日賽程 is never posted once the first game has started', async () => {
  const fake = platformFake();
  await assert.rejects(runAt({ now: '2026-11-30T00:00:00Z', fetch: fake.fetch, env: metaEnv }), err => {
    assert.deepEqual(err.result.columns.schedule, { state: 'SKIPPED_STALE', reason: 'SCHEDULE_ALREADY_STARTED' });
    assert.equal(err.result.columns.results.threads.state, 'PUBLISHED');
    return true;
  });
  assert.deepEqual(fake.sent.threads.map(p => p.text), [resultsText]);
});

test('token check skips when secrets are missing', async () => {
  const out = await T.run({ env: {}, fetch: async () => { throw new Error('no'); } });
  assert.equal(out.skipped, true);
});

test('token check warns when expiry is within 7 days and fails when expired', async () => {
  const now = '2026-11-29T04:00:00Z';
  const fetchOk = async () => ({ status: 200, text: async () => JSON.stringify({ id: '1', username: 'mosport.app' }) });
  const warn = await T.run({
    now, fetch: fetchOk,
    env: { THREADS_USER_ID: '1', THREADS_ACCESS_TOKEN: 't', THREADS_TOKEN_EXPIRES_AT: '2026-12-03T00:00:00Z' }
  });
  assert.equal(warn.threads.state, 'EXPIRING');
  assert.ok(warn.warnings.length);
  const expired = await T.run({
    now, fetch: fetchOk,
    env: { THREADS_USER_ID: '1', THREADS_ACCESS_TOKEN: 't', THREADS_TOKEN_EXPIRES_AT: '2026-11-28T00:00:00Z' }
  });
  assert.equal(expired.threads.state, 'EXPIRED');
  assert.ok(expired.failures.length);
});

test('redact strips OAuth Authorization headers', () => {
  const s = S.redact('Authorization: OAuth oauth_token="SECRETTOKEN123", oauth_signature="abc"');
  assert.doesNotMatch(s, /SECRETTOKEN123/);
  assert.match(s, /Authorization: OAuth REDACTED/);
});

test('a Threads timeline failure leaves dedupe unverified: no POST, Instagram still independent', async () => {
  const calls = [];
  const fake = platformFake();
  const fetchImpl = async (url, opts = {}) => {
    const u = new URL(String(url));
    calls.push((opts.method || 'GET') + ' ' + u.hostname + u.pathname);
    if (u.hostname === 'graph.threads.net' && u.pathname === '/v1.0/1/threads' && (opts.method || 'GET') === 'GET')
      return { status: 403, text: async () => '{"error":"Forbidden"}' };
    return fake.fetch(url, opts);
  };
  await assert.rejects(runAt({ column: 'results', fetch: fetchImpl, env: metaEnv }), err => {
    assert.equal(err.result.columns.results.threads.state, 'FAILED');
    assert.match(err.result.columns.results.threads.error, /THREADS_DEDUPE_UNAVAILABLE: META_HTTP_403/);
    assert.equal(err.result.columns.results.instagram.state, 'PUBLISHED');
    return true;
  });
  assert.equal(fake.sent.threads.length, 0);
  assert.ok(!calls.some(c => c.includes('api.x.com')));
});

test('blocks all publishing when an account is mismatched or unverified', async () => {
  const cases = [
    ['threads', 'graph.threads.net', jsonRes({ id: '99', username: 'mosport.app' })],
    ['threads', 'graph.threads.net', jsonRes({ id: '1', username: 'other' })],
    ['instagram', 'graph.facebook.com', jsonRes({ username: 'other' })],
    ['instagram', 'graph.facebook.com', jsonRes({ error: {} }, 403), 'CREDENTIAL_ACCOUNT_UNVERIFIED']
  ];
  const env = { ...xEnv, ...metaEnv };
  for (const [platform, host, response, reason = 'CREDENTIAL_ACCOUNT_MISMATCH'] of cases) {
    // X credentials are present but never verified or used (X stays manual).
    const writes = [];
    const fetch = async (url, opts) => {
      if (opts.method === 'POST') writes.push(new URL(url).hostname);
      const live = site(url);
      if (live) return live;
      if (new URL(url).hostname === host) return response;
      return verifiedIdentity(url, opts);
    };
    await assert.rejects(runAt({ fetch, env }), err => {
      assert.equal(err.result.reason, reason);
      assert.equal(err.result[platform].state, reason);
      return true;
    });
    assert.deepEqual(writes, []);
  }
});

test('uses configured identities and builds links from the configured handles', async () => {
  const fetch = async (url, opts) => {
    const { hostname, pathname } = new URL(url);
    const live = site(url);
    if (live) return live;
    if (hostname === 'api.x.com') throw new Error('X_SHOULD_NOT_RUN');
    if (hostname === 'graph.threads.net' && pathname === '/v1.0/me') {
      return jsonRes({ id: '1', username: 'brand.threads' });
    }
    if (pathname === '/v1.0/1/threads') {
      return opts.method === 'POST' ? jsonRes({ id: 'tc' }) : jsonRes({ data: [] });
    }
    if (pathname === '/v1.0/1/threads_publishing_limit') return jsonRes({ quota_usage: 0 });
    if (pathname === '/v1.0/tc') return jsonRes({ status: 'FINISHED' });
    if (pathname === '/v1.0/1/threads_publish') return jsonRes({ id: 'tp' });
    if (pathname === '/v1.0/tp' && opts.method === 'GET') {
      return jsonRes({ id: 'tp', username: 'brand.threads',
        permalink: 'https://www.threads.com/@brand.threads/post/platform-code', timestamp: publishedAt });
    }
    if (pathname === '/v27.0/2') return jsonRes({ username: 'brand.ig' });
    if (pathname === '/v27.0/2/media') return jsonRes({ data: [{ id: 'ip', caption: resultsText }] });
    throw new Error('UNEXPECTED_CALL');
  };
  const out = await runAt({ column: 'results', fetch, env: {
    ...xEnv, X_USER_ID: '42', X_HANDLE: '@BrandX',
    THREADS_USER_ID: '1', THREADS_ACCESS_TOKEN: 't', THREADS_HANDLE: '@brand.threads',
    IG_USER_ID: '2', IG_ACCESS_TOKEN: 'i', IG_HANDLE: '@brand.ig'
  } });
  assert.equal(out.columns.results.x.state, 'MANUAL_DRAFT');
  assert.equal(out.columns.results.threads.permalink, 'https://www.threads.com/@brand.threads/post/platform-code');
  assert.equal(out.columns.results.instagram.state, 'ALREADY_POSTED');
});

/** Dedupe / correction / readback fixture on Threads (the logic is platform-independent; X is manual). */
function correctionFixture(t, column = 'results') {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'social-receipts-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const file = path.join(dir, 'receipts.json');
  const posts = [];
  let readbackError = false;
  let pending = null, n = 0;
  const state = { report, social };
  const live = liveSite(state);
  const fetch = async (url, opts = {}) => {
    const { pathname, searchParams } = new URL(url);
    const page = live(url);
    if (page) return page;
    const identity = verifiedIdentity(url, opts);
    if (identity) return identity;
    if (pathname === '/v1.0/1/threads_publishing_limit') return jsonRes({ data: [{ quota_usage: 0, config: { quota_total: 250 } }] });
    if (pathname === '/v1.0/1/threads' && opts.method === 'GET') return jsonRes({ data: posts });
    if (pathname === '/v1.0/1/threads' && opts.method === 'POST') {
      pending = Object.fromEntries(new URLSearchParams(opts.body)).text;
      return jsonRes({ id: 'c' + (++n) });
    }
    if (/^\/v1\.0\/c\d+$/.test(pathname)) return jsonRes({ status: 'FINISHED' });
    if (pathname === '/v1.0/1/threads_publish') {
      const id = 'p' + (posts.length + 1);
      posts.unshift({ id, text: pending });
      return jsonRes({ id });
    }
    if (/^\/v1\.0\/p\d+$/.test(pathname) && opts.method === 'GET') {
      assert.equal(searchParams.get('fields'), 'id,username,permalink,timestamp');
      if (readbackError) return jsonRes({}, 404);
      const id = pathname.split('/').pop();
      return jsonRes({ id, username: 'mosport.app', permalink: 'https://www.threads.com/@mosport.app/post/' + id, timestamp: publishedAt });
    }
    throw new Error('UNEXPECTED_CALL ' + (opts.method || 'GET') + ' ' + pathname);
  };
  return {
    file, posts,
    /** Replace the live daily JSON; the live social file is rebuilt from its exact bytes. */
    setReport(value, images) { state.report = value; state.social = socialFor(value, images); },
    setImages(images) { state.resultsImage = images.results; state.scheduleImage = images.schedule; },
    failReadback(value) { readbackError = value; },
    run: (opts = {}) => runAt({ column, fetch, env: { THREADS_USER_ID: '1', THREADS_ACCESS_TOKEN: 't', SOCIAL_POST_RECEIPTS_FILE: file }, ...opts }),
    state: o => o.columns[column].threads
  };
}

test('dedupes stable reports and posts same-day corrections by content hash or manual dispatch', async t => {
  const fx = correctionFixture(t);
  assert.equal(fx.state(await fx.run()).state, 'PUBLISHED');
  fx.setReport({ ...report, generatedAt: '2026-11-30T09:31:00Z' });
  assert.equal(fx.state(await fx.run()).state, 'ALREADY_POSTED');
  fx.setReport({ ...report, finals: [{ ...report.finals[0], awayScore: 113 }] });
  const corrected = fx.state(await fx.run());
  assert.equal(corrected.state, 'CORRECTION_PUBLISHED');
  assert.equal(corrected.landingUrl, landingUrl);
  assert.equal(corrected.permalink, 'https://www.threads.com/@mosport.app/post/p2');
  assert.equal(corrected.publishedAt, publishedAt);
  assert.match(fx.posts[0].text, /^Correction \[.{16}\] · MOSPORT 昨日賽果 · 美東 2026-11-29\n/);
  assert.match(fx.posts[0].text, /熱火 113–108 騎士/);
  assert.equal(fx.state(await fx.run({ correction: true })).state, 'ALREADY_POSTED');
  fs.rmSync(fx.file);
  assert.equal(fx.state(await fx.run({ correction: true })).state, 'ALREADY_POSTED');
  assert.equal(fx.posts.length, 2);

  const manual = correctionFixture(t);
  assert.equal(manual.state(await manual.run()).state, 'PUBLISHED');
  fs.rmSync(manual.file);
  assert.equal(manual.state(await manual.run()).state, 'ALREADY_POSTED');
  assert.equal(manual.state(await manual.run({ correction: true })).state, 'CORRECTION_PUBLISHED');
  assert.equal(manual.state(await manual.run({ correction: true })).state, 'ALREADY_POSTED');
  assert.equal(manual.posts.length, 2);
});

test('each column is corrected on its own: a changed slate corrects 今日賽程 only', async t => {
  const fx = correctionFixture(t, 'schedule');
  const res = correctionFixture(t, 'results');
  assert.equal(fx.state(await fx.run()).state, 'PUBLISHED');
  assert.equal(res.state(await res.run()).state, 'PUBLISHED');
  const moved = { ...report, slate: [{ ...report.slate[0], tipoff: '2026-11-30T00:30:00Z' }] };
  fx.setReport(moved);
  res.setReport(moved);
  assert.equal(fx.state(await fx.run()).state, 'CORRECTION_PUBLISHED');
  assert.match(fx.posts[0].text, /^Correction \[.{16}\] · MOSPORT 今日賽程 · 台北 2026-11-30\n/);
  assert.equal(res.state(await res.run()).state, 'ALREADY_POSTED');
  assert.equal(res.posts.length, 1);
});

test('a correction keeps one identical text for every platform (X limit governs the fallback)', () => {
  const tag = 'Correction [0123456789abcdef] · ';
  const c = social.columns.results;
  assert.equal(S.correctionText(c.text, c.marker, tag, c.link), tag + c.text);
  const long = c.marker + '\n' + '騎士'.repeat(120) + '\nwww.mosport.app';
  assert.equal(S.correctionText(long, c.marker, tag, c.link), tag + c.marker + '\nwww.mosport.app');
  assert.throws(() => S.correctionText('x' + c.text, c.marker, tag, c.link), /COPY_MARKER_MISSING/);
});

test('dedupes a rerender with identical facts and detects changes to card inputs', async t => {
  const fx = correctionFixture(t);
  assert.equal(fx.state(await fx.run()).state, 'PUBLISHED');

  const rerendered = Buffer.concat([jpegBuf, Buffer.from([0x07])]);
  fx.setReport({ ...report, generatedAt: 'rerendered' }, { results: rerendered, schedule: schedJpeg });
  fx.setImages({ results: rerendered });
  assert.equal(fx.state(await fx.run()).state, 'ALREADY_POSTED');
  assert.equal(fx.posts.length, 1);

  fx.setReport({ ...report, finals: [{ ...report.finals[0], homeScore: 109 }] }, { results: rerendered, schedule: schedJpeg });
  assert.equal(fx.state(await fx.run()).state, 'CORRECTION_PUBLISHED');
  assert.equal(fx.posts.length, 2);
});

test('fails safely on a corrupt cache, marks it ineligible for save and dedupes after recovery', async t => {
  const fx = correctionFixture(t);
  assert.equal(fx.state(await fx.run()).state, 'PUBLISHED');
  for (const corrupt of ['{', '{"days":{"2026-11-29":{"accounts":[]}}}']) {
    fs.writeFileSync(fx.file, corrupt);
    await assert.rejects(fx.run({ correction: true }), err => {
      assert.equal(err.result.reason, 'SOCIAL_RECEIPTS_INVALID');
      assert.notEqual(err.result.receiptsValid, true);
      return true;
    });
    assert.equal(fs.readFileSync(fx.file, 'utf8'), corrupt);
    assert.equal(fx.posts.length, 1);
  }

  fs.rmSync(fx.file);
  const recovered = await fx.run();
  assert.equal(recovered.receiptsValid, true);
  assert.equal(fx.state(recovered).state, 'ALREADY_POSTED');
  assert.equal(fx.posts.length, 1);
});

test('retains acknowledged post ID and retries readback without publishing again', async t => {
  const fx = correctionFixture(t);
  fx.failReadback(true);
  await assert.rejects(fx.run(), err => {
    assert.equal(fx.state(err.result).state, 'PUBLISHED_READBACK_PENDING');
    assert.equal(fx.state(err.result).id, 'p1');
    assert.equal(fx.state(err.result).permalink, null);
    return true;
  });
  const cached = JSON.parse(fs.readFileSync(fx.file, 'utf8'));
  assert.equal(cached.days[report.leagueDay].accounts['threads:1:results'].readbackPending, true);
  await assert.rejects(fx.run(), /SOCIAL_PARTIAL_OR_FAILED/);
  fx.failReadback(false);
  const recovered = fx.state(await fx.run());
  assert.equal(recovered.state, 'ALREADY_POSTED');
  assert.equal(recovered.publishedAt, publishedAt);
  assert.equal(fx.posts.length, 1);
});

test('job summary shows missing, expiring, expired, and invalid dates without echoing invalid input', () => {
  const now = Date.parse('2026-11-30T00:00:00Z');
  const expiring = S.expirySummary({ THREADS_TOKEN_EXPIRES_AT: '2026-12-06T23:59:59Z' }, now);
  assert.match(expiring, /Threads \| EXPIRING/);
  assert.match(expiring, /Instagram \| MISSING/);
  const further = S.expirySummary({
    THREADS_TOKEN_EXPIRES_AT: '2026-12-07T00:00:00Z',
    IG_TOKEN_EXPIRES_AT: '2026-11-30T00:00:00Z'
  }, now);
  assert.match(further, /Threads \| OK/);
  assert.match(further, /Instagram \| EXPIRED/);
  const invalid = S.expirySummary({ IG_TOKEN_EXPIRES_AT: 'mock invalid raw input' }, now);
  assert.match(invalid, /Instagram \| INVALID/);
  assert.doesNotMatch(invalid, /mock invalid raw input/);
  const never = S.expirySummary({ IG_TOKEN_EXPIRES_AT: 'never' }, now);
  assert.match(never, /Instagram \| OK \| Never \(non-expiring token\)/);
});

test('Instagram uses the Facebook Login host and the token check reads the IG account by ID', async () => {
  assert.equal(S.IG_BASE, 'https://graph.facebook.com/v27.0');
  const urls = [];
  const out = await T.run({
    env: { IG_USER_ID: '17841400000000000', IG_ACCESS_TOKEN: 'i', IG_TOKEN_EXPIRES_AT: 'NEVER' },
    now: '2026-12-01T00:00:00Z',
    fetch: async url => {
      urls.push(url);
      return jsonRes({ id: '17841400000000000', username: 'mosport.app' });
    }
  });
  const u = new URL(urls[0]);
  assert.equal(u.hostname, 'graph.facebook.com');
  assert.equal(u.pathname, '/v27.0/17841400000000000');
  assert.equal(u.searchParams.get('fields'), 'id,username');
  assert.equal(out.instagram.state, 'OK');
  assert.equal(out.reason, 'OK');
  assert.deepEqual(out.failures, []);
});

test('workflow: the social job passes no X secret, and the dry-run step gets no secret at all', () => {
  const yaml = fs.readFileSync(path.join(__dirname, '../../.github/workflows/nba-daily-report.yml'), 'utf8');
  const job = yaml.slice(yaml.indexOf('\n  social:\n'), yaml.indexOf('\n  social_alert:\n'));
  assert.ok(job.length > 100);
  assert.doesNotMatch(job, /secrets\.X_/);
  const dry = job.slice(job.indexOf('- name: Dry run (no secrets, no network)'), job.indexOf('- name: Summarize Meta credential expiry'));
  assert.match(dry, /--dry-run/);
  assert.doesNotMatch(dry, /secrets\./);
  assert.doesNotMatch(dry, /curl|https?:\/\//);
  // Every step that can see a secret is skipped on a dry run.
  for (const name of ['Restore social post receipts', 'Post or skip']) {
    const step = job.slice(job.indexOf('- name: ' + name));
    assert.match(step.slice(0, 200), /if: \$\{\{ !\(github\.event_name == 'workflow_dispatch' && inputs\.dry_run\) \}\}/, name);
  }
  // 06:30 Asia/Taipei slot (target 07:00) exists and is gated by MOSPORT_SOCIAL_ENABLED like the other social slots.
  assert.match(yaml, /- cron: '30 22 \* \* \*'/);
  assert.match(job, /github\.event\.schedule == '30 22 \* \* \*'\) && vars\.MOSPORT_DAILY_REPORT_ENABLED == 'all' && vars\.MOSPORT_SOCIAL_ENABLED == 'on'/);
});
