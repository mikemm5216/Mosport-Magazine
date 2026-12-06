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

test('no Meta secrets at all is a missed post: the run fails (alert) without any request', async () => {
  await assert.rejects(S.run({ leagueDay: '2026-11-29', env: {}, fetch: async () => { throw new Error('FETCH_SHOULD_NOT_RUN'); } }), err => {
    assert.equal(err.result.reason, 'SECRETS_MISSING');
    assert.deepEqual(err.result.errors, ['threads:REQUIRED_PLATFORM_NOT_CONFIGURED', 'instagram:REQUIRED_PLATFORM_NOT_CONFIGURED']);
    return true;
  });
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
      assert.equal(searchParams.get('fields'), 'id,username,permalink,timestamp,text');
      const id = pathname.split('/').pop();
      const post = timelines.threads.find(p => p.id === id);
      // opts.readback lets a test make the platform return another text (or none) for the post it just accepted.
      const text = opts.readback && 'threads' in opts.readback ? opts.readback.threads(post.text) : post.text;
      return jsonRes({ id, username: 'mosport.app', permalink: 'https://www.threads.com/@mosport.app/post/' + id, timestamp: publishedAt, ...(text === undefined ? {} : { text }) });
    }
    if (pathname === '/v27.0/2/media' && o.method === 'POST') { sent.instagram.push(body); return jsonRes({ id: 'igc' + (++n) }); }
    if (searchParams.get('fields') === 'status_code') return jsonRes({ status_code: 'FINISHED' });
    if (pathname === '/v27.0/2/media_publish') {
      const id = 'igp' + sent.instagram.length;
      timelines.instagram.unshift({ id, caption: sent.instagram.at(-1).caption });
      return jsonRes({ id });
    }
    if (/^\/v27\.0\/igp\d+$/.test(pathname)) {
      assert.equal(searchParams.get('fields'), 'id,username,permalink,timestamp,caption');
      const id = pathname.split('/').pop();
      const post = timelines.instagram.find(p => p.id === id);
      const caption = opts.readback && 'instagram' in opts.readback ? opts.readback.instagram(post.caption) : post.caption;
      return jsonRes({ id, username: 'mosport.app', permalink: 'https://www.instagram.com/p/' + id + '/', timestamp: publishedAt, ...(caption === undefined ? {} : { caption }) });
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

test('X secrets alone post nothing: the run fails as SECRETS_MISSING without any request', async () => {
  await assert.rejects(runAt({ env: xEnv, fetch: async () => { throw new Error('FETCH_SHOULD_NOT_RUN'); } }), err => err.result.reason === 'SECRETS_MISSING');
  assert.equal(S.X_AUTOMATION, false);
  assert.deepEqual(S.REQUIRED_PLATFORMS, ['threads', 'instagram']);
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
  const out = await runAt({ column: 'results', requiredPlatforms: ['instagram'], fetch: fake.fetch, env: { IG_USER_ID: '2', IG_ACCESS_TOKEN: 'i' } });
  assert.equal(out.columns.results.instagram.state, 'ALREADY_POSTED');
  assert.equal(out.columns.results.threads.state, 'SKIPPED_NOT_REQUIRED');
  assert.equal(fake.sent.instagram.length, 0);
});

test('each column dedupes on its own marker: a posted 昨日賽果 never blocks 今日賽程', async () => {
  const threadsEnv = { THREADS_USER_ID: '1', THREADS_ACCESS_TOKEN: 't' };
  const fake = platformFake({ threads: [{ id: 'old', text: resultsText, permalink: 'https://www.threads.com/@mosport.app/post/old' }] });
  const out = await runAt({ requiredPlatforms: ['threads'], fetch: fake.fetch, env: threadsEnv });
  assert.equal(out.columns.results.threads.state, 'ALREADY_POSTED');
  assert.equal(out.columns.schedule.threads.state, 'PUBLISHED');
  assert.deepEqual(fake.sent.threads.map(p => p.text), [scheduleText]);
  // A legacy English post for the same ET day is not a column post either.
  const legacy = platformFake({ threads: [{ id: 'eng', text: copy.threads }] });
  const again = await runAt({ column: 'results', requiredPlatforms: ['threads'], fetch: legacy.fetch, env: threadsEnv });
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
    () => runAt({ expectedSha: '0'.repeat(64), requiredPlatforms: ['threads'], fetch: fetchImpl, env: { THREADS_USER_ID: '1', THREADS_ACCESS_TOKEN: 't' } }),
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

test('an unverified or mismatched account is closed for the run; the other platform still posts, keeps its receipt, and the run fails', async t => {
  const cases = [
    ['threads', 'graph.threads.net', '/v1.0/me', jsonRes({ id: '99', username: 'mosport.app' }), 'CREDENTIAL_ACCOUNT_MISMATCH'],
    ['threads', 'graph.threads.net', '/v1.0/me', jsonRes({ id: '1', username: 'other' }), 'CREDENTIAL_ACCOUNT_MISMATCH'],
    ['instagram', 'graph.facebook.com', '/v27.0/2', jsonRes({ username: 'other' }), 'CREDENTIAL_ACCOUNT_MISMATCH'],
    ['instagram', 'graph.facebook.com', '/v27.0/2', jsonRes({ error: {} }, 403), 'CREDENTIAL_ACCOUNT_UNVERIFIED']
  ];
  for (const [platform, host, pathName, response, reason] of cases) {
    const other = platform === 'threads' ? 'instagram' : 'threads';
    const file = tmpReceipts(t);
    const fake = platformFake();
    const touched = [];
    const fetch = async (url, opts = {}) => {
      const u = new URL(url);
      if (u.hostname === host) touched.push((opts.method || 'GET') + ' ' + u.pathname);
      if (u.hostname === host && u.pathname === pathName && (opts.method || 'GET') === 'GET' && !u.searchParams.get('fields')?.includes('status')) return response;
      return fake.fetch(url, opts);
    };
    // X credentials are present but never verified or used (X stays manual).
    await assert.rejects(runAt({ column: 'results', fetch, env: { ...xEnv, ...bothEnv(file) } }), err => {
      const c = err.result.columns.results;
      assert.deepEqual(c[platform], { state: 'NOT_DELIVERED', error: reason });
      assert.equal(c[other].state, 'PUBLISHED');
      assert.deepEqual(c.delivered, [other]);
      assert.deepEqual(c.notDelivered, [platform]);
      assert.equal(err.result.partial, true);
      assert.deepEqual(err.result.accounts, { [platform]: reason });
      assert.ok(err.result.errors.includes('results:' + platform + ':' + reason));
      return true;
    });
    // Nothing but the identity check ever reached the unverified account: no timeline read, no post.
    assert.deepEqual(touched, ['GET ' + pathName], platform);
    assert.equal(fake.sent[platform].length, 0);
    assert.equal(fake.sent[other].length, 1);
    const saved = JSON.parse(fs.readFileSync(file, 'utf8')).days['2026-11-29'].accounts;
    assert.deepEqual(Object.keys(saved).map(k => k.split(':')[0]), [other]);
    assert.deepEqual(fake.xCalls, []);
  }
});

test('uses configured identities and builds links from the configured handles', async () => {
  let sentText;
  const fetch = async (url, opts) => {
    const { hostname, pathname } = new URL(url);
    const live = site(url);
    if (live) return live;
    if (hostname === 'api.x.com') throw new Error('X_SHOULD_NOT_RUN');
    if (hostname === 'graph.threads.net' && pathname === '/v1.0/me') {
      return jsonRes({ id: '1', username: 'brand.threads' });
    }
    if (pathname === '/v1.0/1/threads') {
      if (opts.method === 'POST') { sentText = Object.fromEntries(new URLSearchParams(opts.body)).text; return jsonRes({ id: 'tc' }); }
      return jsonRes({ data: [] });
    }
    if (pathname === '/v1.0/1/threads_publishing_limit') return jsonRes({ quota_usage: 0 });
    if (pathname === '/v1.0/tc') return jsonRes({ status: 'FINISHED' });
    if (pathname === '/v1.0/1/threads_publish') return jsonRes({ id: 'tp' });
    if (pathname === '/v1.0/tp' && opts.method === 'GET') {
      return jsonRes({ id: 'tp', username: 'brand.threads', text: sentText,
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
  let readbackMutate = text => text;
  let pending = null, n = 0, postCalls = 0;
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
    if (opts.method === 'POST') postCalls++;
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
      assert.equal(searchParams.get('fields'), 'id,username,permalink,timestamp,text');
      if (readbackError) return jsonRes({}, 404);
      const id = pathname.split('/').pop();
      return jsonRes({ id, username: 'mosport.app', text: readbackMutate(posts.find(p => p.id === id).text), permalink: 'https://www.threads.com/@mosport.app/post/' + id, timestamp: publishedAt });
    }
    throw new Error('UNEXPECTED_CALL ' + (opts.method || 'GET') + ' ' + pathname);
  };
  return {
    file, posts,
    /** Replace the live daily JSON; the live social file is rebuilt from its exact bytes. */
    setReport(value, images) { state.report = value; state.social = socialFor(value, images); },
    /** Serve this social document as it is (e.g. a zh-TW file written before the language change). */
    setSocial(doc) { state.social = doc; },
    setImages(images) { state.resultsImage = images.results; state.scheduleImage = images.schedule; },
    failReadback(value) { readbackError = value; },
    /** What the platform returns for a post's text when it is read back (identity by default). */
    mutateReadback(fn) { readbackMutate = fn || (text => text); },
    /** Every POST the publisher has sent to the platform (container + publish). */
    postCalls: () => postCalls,
    run: (opts = {}) => runAt({ column, requiredPlatforms: ['threads'], fetch, env: { THREADS_USER_ID: '1', THREADS_ACCESS_TOKEN: 't', SOCIAL_POST_RECEIPTS_FILE: file }, ...opts }),
    state: o => o.columns[column].threads
  };
}

test('a changed version never corrects by itself: only the explicit correction flag publishes over an earlier post', async t => {
  const fx = correctionFixture(t);
  assert.equal(fx.state(await fx.run()).state, 'PUBLISHED');
  fx.setReport({ ...report, generatedAt: '2026-11-30T09:31:00Z' });
  assert.equal(fx.state(await fx.run()).state, 'ALREADY_POSTED');
  // The final score changes: a new version. Without correction=true nothing is posted and the run fails.
  fx.setReport({ ...report, finals: [{ ...report.finals[0], awayScore: 113 }] });
  await assert.rejects(fx.run(), err => {
    const r = fx.state(err.result);
    assert.equal(r.state, 'OLD_POST_FOUND_VERSION_UNCONFIRMED');
    assert.equal(r.detail, 'RECEIPT_IS_ANOTHER_VERSION');
    assert.equal(r.contentHash, null);
    return true;
  });
  assert.equal(fx.posts.length, 1);
  // The old receipt is kept as it was (still the earlier version), not rewritten as this version.
  const kept = JSON.parse(fs.readFileSync(fx.file, 'utf8')).days['2026-11-29'].accounts['threads:1:results'];
  assert.equal(kept.id, 'p1');
  assert.notEqual(kept.contentHash, S.columnContentHash('results', socialFor({ ...report, finals: [{ ...report.finals[0], awayScore: 113 }] }).columns.results));
  const corrected = fx.state(await fx.run({ correction: true }));
  assert.equal(corrected.state, 'CORRECTION_PUBLISHED');
  assert.equal(corrected.landingUrl, landingUrl);
  assert.equal(corrected.permalink, 'https://www.threads.com/@mosport.app/post/p2');
  assert.equal(corrected.publishedAt, publishedAt);
  assert.match(fx.posts[0].text, /^Correction \[.{16}\] · MOSPORT Last Night's Results · ET 2026-11-29\n/);
  assert.match(fx.posts[0].text, /Heat 113–108 Cavaliers/);
  assert.equal(fx.state(await fx.run({ correction: true })).state, 'ALREADY_POSTED');
  assert.equal(fx.state(await fx.run()).state, 'ALREADY_POSTED');
  fs.rmSync(fx.file);
  assert.equal(fx.state(await fx.run({ correction: true })).state, 'ALREADY_POSTED');
  assert.equal(fx.state(await fx.run()).state, 'ALREADY_POSTED');
  assert.equal(fx.posts.length, 2);

  const manual = correctionFixture(t);
  assert.equal(manual.state(await manual.run()).state, 'PUBLISHED');
  fs.rmSync(manual.file);
  assert.equal(manual.state(await manual.run()).state, 'ALREADY_POSTED');
  assert.equal(manual.state(await manual.run({ correction: true })).state, 'CORRECTION_PUBLISHED');
  assert.equal(manual.state(await manual.run({ correction: true })).state, 'ALREADY_POSTED');
  assert.equal(manual.posts.length, 2);
});

test('each column is corrected on its own: a changed slate touches 今日賽程 only, and only with the flag', async t => {
  const fx = correctionFixture(t, 'schedule');
  const res = correctionFixture(t, 'results');
  assert.equal(fx.state(await fx.run()).state, 'PUBLISHED');
  assert.equal(res.state(await res.run()).state, 'PUBLISHED');
  const moved = { ...report, slate: [{ ...report.slate[0], tipoff: '2026-11-30T00:30:00Z' }] };
  fx.setReport(moved);
  res.setReport(moved);
  await assert.rejects(fx.run(), err => fx.state(err.result).state === 'OLD_POST_FOUND_VERSION_UNCONFIRMED');
  assert.equal(fx.posts.length, 1);
  assert.equal(fx.state(await fx.run({ correction: true })).state, 'CORRECTION_PUBLISHED');
  assert.match(fx.posts[0].text, /^Correction \[.{16}\] · MOSPORT Today's Games · Taipei 2026-11-30\n/);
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
  await assert.rejects(fx.run(), err => fx.state(err.result).state === 'OLD_POST_FOUND_VERSION_UNCONFIRMED');
  assert.equal(fx.posts.length, 1);
  assert.equal(fx.state(await fx.run({ correction: true })).state, 'CORRECTION_PUBLISHED');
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
  assert.match(yaml, /- cron: '15 22 \* \* \*'/);
  assert.match(yaml, /- cron: '40 22 \* \* \*'/);
  assert.match(job, /github\.event\.schedule == '15 22 \* \* \*' \|\| github\.event\.schedule == '40 22 \* \* \*'\) && vars\.MOSPORT_DAILY_REPORT_ENABLED == 'all' && vars\.MOSPORT_SOCIAL_ENABLED == 'on'/);
});

/* ---------- DOT review 2026-12-02 (PR #123): corrections, required platforms, old posts, alert key, schedule-only ---------- */
const bothEnv = file => ({ ...metaEnv, SOCIAL_POST_RECEIPTS_FILE: file });
function tmpReceipts(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'social-dot-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  return path.join(dir, 'receipts.json');
}
const v2 = { ...report, finals: [{ ...report.finals[0], awayScore: 113 }] };

test('correction: one shared text and sha256 for Threads, Instagram and the manual X draft', async t => {
  // DOT case: both Meta platforms already carry a same-day older post (no receipts), operator sends --correction.
  const oldText = resultsText.replace('112', '110');
  assert.notEqual(oldText, resultsText);
  const fake = platformFake({
    threads: [{ id: 'th-old', text: oldText, permalink: 'https://www.threads.com/@mosport.app/post/th-old' }],
    instagram: [{ id: 'ig-old', caption: oldText, permalink: 'https://www.instagram.com/p/ig-old/' }]
  });
  const out = await runAt({ column: 'results', correction: true, fetch: fake.fetch, env: bothEnv(tmpReceipts(t)) });
  const c = out.columns.results;
  assert.equal(c.threads.state, 'CORRECTION_PUBLISHED');
  assert.equal(c.instagram.state, 'CORRECTION_PUBLISHED');
  assert.equal(fake.sent.threads.length, 1);
  assert.equal(fake.sent.instagram.length, 1);
  const sentText = fake.sent.threads[0].text;
  assert.match(sentText, /^Correction \[.{16}\] · MOSPORT Last Night's Results · ET 2026-11-29\n/);
  assert.equal(fake.sent.instagram[0].caption, sentText);
  assert.equal(c.x.text, sentText);
  assert.equal(c.x.state, 'MANUAL_DRAFT');
  assert.deepEqual([...new Set([c.x.sha256, c.version.sha256, c.threads.textSha256, c.instagram.textSha256, sha(Buffer.from(sentText, 'utf8'))])].length, 1);
  assert.equal(c.version.correction, true);
  assert.deepEqual(fake.xCalls, []);
});

test('correction with different platform states: same text on both, no duplicate, rerun posts nothing', async t => {
  const file = tmpReceipts(t);
  // v1 reached Threads only (Instagram failed that day and has nothing).
  const first = platformFake();
  await assert.rejects(runAt({ column: 'results', fetch: first.fetch, env: { THREADS_USER_ID: '1', THREADS_ACCESS_TOKEN: 't', SOCIAL_POST_RECEIPTS_FILE: file } }));
  assert.equal(first.sent.threads.length, 1);
  // v2 (a corrected final) arrives; both platforms are configured now. Without the flag: nothing goes out anywhere new as a correction.
  const fake = platformFake({ site: liveSite({ report: v2, social: socialFor(v2) }), threads: first.timelines.threads });
  await assert.rejects(runAt({ column: 'results', fetch: fake.fetch, env: bothEnv(file) }), err => {
    assert.equal(err.result.columns.results.threads.state, 'OLD_POST_FOUND_VERSION_UNCONFIRMED');
    return true;
  });
  assert.equal(fake.sent.threads.length, 0);
  // The operator confirms the correction: both platforms send one text, once each.
  const out = await runAt({ column: 'results', correction: true, fetch: fake.fetch, env: bothEnv(file) });
  const c = out.columns.results;
  assert.equal(c.threads.state, 'CORRECTION_PUBLISHED');
  assert.equal(fake.sent.threads.length, 1);
  assert.equal(fake.sent.threads[0].text, fake.sent.instagram.at(-1).caption);
  assert.equal(c.x.text, fake.sent.threads[0].text);
  assert.match(c.x.text, /^Correction \[.{16}\] · /);
  assert.match(c.x.text, /Heat 113–108 Cavaliers/);
  assert.equal(c.version.identicalOnPlatforms, true);
  // Rerun of the same version: nothing is posted again and the X draft is still that same correction text.
  const n = fake.sent.threads.length + fake.sent.instagram.length;
  const again = await runAt({ column: 'results', fetch: fake.fetch, env: bothEnv(file) });
  assert.equal(again.columns.results.threads.state, 'ALREADY_POSTED');
  assert.equal(again.columns.results.instagram.state, 'ALREADY_POSTED');
  assert.equal(fake.sent.threads.length + fake.sent.instagram.length, n);
  assert.equal(again.columns.results.x.text, c.x.text);
  assert.equal(again.columns.results.x.sha256, c.x.sha256);
});

test('a later rerun reuses the confirmed version text: Threads has the correction, Instagram missed it, Instagram and the X draft get that same correction', async t => {
  // DOT case (913710a): Threads already carries this version as a correction; Instagram did not send last time and has no post.
  const hash = S.columnContentHash('results', social.columns.results);
  const fixText = S.correctionText(resultsText, social.columns.results.marker, S.correctionTag(hash), 'www.mosport.app');
  for (const withReceipt of [true, false]) {
    const file = tmpReceipts(t);
    if (withReceipt) fs.writeFileSync(file, JSON.stringify({ days: { '2026-11-29': { accounts: { 'threads:1:results': {
      platform: 'threads', column: 'results', id: 'th-fix', contentHash: hash, correction: true, textSha256: sha(Buffer.from(fixText, 'utf8')),
      permalink: 'https://www.threads.com/@mosport.app/post/th-fix', publishedAt, readbackPending: false } } } } }));
    const fake = platformFake({ threads: [{ id: 'th-fix', text: fixText, permalink: 'https://www.threads.com/@mosport.app/post/th-fix' }] });
    const out = await runAt({ column: 'results', fetch: fake.fetch, env: bothEnv(file) });
    const c = out.columns.results;
    assert.equal(c.threads.state, 'ALREADY_POSTED');
    assert.equal(c.instagram.state, 'CORRECTION_PUBLISHED');
    assert.equal(fake.sent.threads.length, 0);
    assert.deepEqual(fake.sent.instagram.map(b => b.caption), [fixText]);
    assert.equal(c.x.text, fixText);
    // Evidence is the text each platform actually carries, not just this run's draft.
    const want = sha(Buffer.from(fixText, 'utf8'));
    assert.deepEqual(c.version.sentSha256, { threads: want, instagram: want });
    assert.equal(c.x.sha256, want);
    assert.equal(c.version.identicalOnPlatforms, true);
  }
  // The mirror case: Threads has the plain version, Instagram missed it → Instagram gets the plain text.
  const fake = platformFake({ threads: [{ id: 'th-plain', text: resultsText, permalink: 'https://www.threads.com/@mosport.app/post/th-plain' }] });
  const out = await runAt({ column: 'results', fetch: fake.fetch, env: bothEnv(tmpReceipts(t)) });
  assert.deepEqual(fake.sent.instagram.map(b => b.caption), [resultsText]);
  assert.equal(out.columns.results.x.text, resultsText);
  assert.equal(out.columns.results.version.identicalOnPlatforms, true);
});

test('platforms that already carry different texts for one version are reported, never called OK', async t => {
  const hash = S.columnContentHash('results', social.columns.results);
  const fixText = S.correctionText(resultsText, social.columns.results.marker, S.correctionTag(hash), 'www.mosport.app');
  const fake = platformFake({
    threads: [{ id: 'th-fix', text: fixText, permalink: 'https://www.threads.com/@mosport.app/post/th-fix' }],
    instagram: [{ id: 'ig-plain', caption: resultsText, permalink: 'https://www.instagram.com/p/ig-plain/' }]
  });
  await assert.rejects(runAt({ column: 'results', fetch: fake.fetch, env: bothEnv(tmpReceipts(t)) }), err => {
    assert.deepEqual(err.result.errors, ['results:PLATFORM_TEXT_DIVERGED']);
    assert.equal(err.result.columns.results.version.identicalOnPlatforms, false);
    return true;
  });
  assert.equal(fake.sent.threads.length + fake.sent.instagram.length, 0);
});

test('an old correction post with the same prefix but another body is not this version (whole-text match only)', async t => {
  // DOT case (913710a): same "Correction [..] · " prefix, different text after it.
  const hash = S.columnContentHash('results', social.columns.results);
  const tag = S.correctionTag(hash);
  const fake = platformFake({
    threads: [{ id: 'th-odd', text: tag + resultsText.replace('112', '111'), permalink: 'https://www.threads.com/@mosport.app/post/th-odd' }],
    instagram: [{ id: 'ig-ok', caption: tag + resultsText, permalink: 'https://www.instagram.com/p/ig-ok/' }]
  });
  const file = tmpReceipts(t);
  await assert.rejects(runAt({ column: 'results', fetch: fake.fetch, env: bothEnv(file) }), err => {
    const c = err.result.columns.results;
    assert.equal(c.threads.state, 'OLD_POST_FOUND_VERSION_UNCONFIRMED');
    assert.equal(c.threads.contentHash, null);
    assert.equal(c.instagram.state, 'ALREADY_POSTED');
    assert.equal(c.instagram.contentHash, hash);
    return true;
  });
  assert.equal(fake.sent.threads.length + fake.sent.instagram.length, 0);
  const saved = JSON.parse(fs.readFileSync(file, 'utf8')).days['2026-11-29'].accounts;
  assert.equal(saved['threads:1:results'], undefined);
  assert.equal(saved['instagram:2:results'].contentHash, hash);
});

test('a required platform that is not configured: the other still posts and keeps its receipt, the run fails as partial, the rerun fills only the gap', async t => {
  const file = tmpReceipts(t);
  const fake = platformFake();
  await assert.rejects(runAt({ column: 'results', fetch: fake.fetch, env: { THREADS_USER_ID: '1', THREADS_ACCESS_TOKEN: 't', SOCIAL_POST_RECEIPTS_FILE: file } }), err => {
    assert.equal(err.message, 'SOCIAL_PARTIAL_OR_FAILED');
    const c = err.result.columns.results;
    assert.equal(c.threads.state, 'PUBLISHED');
    assert.deepEqual(c.instagram, { state: 'NOT_DELIVERED', error: 'REQUIRED_PLATFORM_NOT_CONFIGURED' });
    assert.deepEqual(c.delivered, ['threads']);
    assert.deepEqual(c.notDelivered, ['instagram']);
    assert.equal(err.result.partial, true);
    assert.deepEqual(err.result.errors, ['results:instagram:REQUIRED_PLATFORM_NOT_CONFIGURED']);
    assert.equal(err.result.receiptsValid, true);
    return true;
  });
  assert.equal(JSON.parse(fs.readFileSync(file, 'utf8')).days['2026-11-29'].accounts['threads:1:results'].id, 'tp1');
  // Instagram credentials are added; the rerun posts only to Instagram, with the same text.
  const out = await runAt({ column: 'results', fetch: fake.fetch, env: bothEnv(file) });
  assert.equal(out.reason, 'OK');
  assert.equal(out.columns.results.threads.state, 'ALREADY_POSTED');
  assert.equal(out.columns.results.instagram.state, 'PUBLISHED');
  assert.equal(fake.sent.threads.length, 1);
  assert.deepEqual(fake.sent.instagram.map(b => b.caption), [resultsText]);
  assert.deepEqual(out.columns.results.notDelivered, []);
});

test('a platform failure is also partial: Threads fails, Instagram posts, the run fails for the alert', async t => {
  const fake = platformFake({ failThreads: true });
  await assert.rejects(runAt({ column: 'schedule', fetch: fake.fetch, env: bothEnv(tmpReceipts(t)) }), err => {
    assert.equal(err.result.columns.schedule.threads.state, 'FAILED');
    assert.equal(err.result.columns.schedule.instagram.state, 'PUBLISHED');
    assert.equal(err.result.partial, true);
    return true;
  });
});

test('an older post with the same marker is not this version: no repost, reported as unconfirmed, the run fails', async t => {
  // DOT case: no receipt; the platform has a 08:00 post, this version says 08:30.
  const moved = { ...report, slate: [{ ...report.slate[0], tipoff: '2026-11-30T00:30:00Z' }] };
  const movedSocial = socialFor(moved);
  assert.equal(movedSocial.columns.schedule.marker, social.columns.schedule.marker);
  assert.notEqual(movedSocial.columns.schedule.text, scheduleText);
  const fake = platformFake({
    site: liveSite({ report: moved, social: movedSocial }),
    threads: [{ id: 'th-0800', text: scheduleText, permalink: 'https://www.threads.com/@mosport.app/post/th-0800' }],
    instagram: [{ id: 'ig-same', caption: movedSocial.columns.schedule.text, permalink: 'https://www.instagram.com/p/ig-same/' }]
  });
  const file = tmpReceipts(t);
  await assert.rejects(runAt({ column: 'schedule', fetch: fake.fetch, env: bothEnv(file) }), err => {
    const c = err.result.columns.schedule;
    assert.equal(c.threads.state, 'OLD_POST_FOUND_VERSION_UNCONFIRMED');
    assert.equal(c.threads.id, 'th-0800');
    assert.equal(c.threads.contentHash, null);
    assert.equal(c.threads.versionConfirmed, false);
    // Only an exact text match counts as this version delivered.
    assert.equal(c.instagram.state, 'ALREADY_POSTED');
    assert.equal(c.instagram.contentHash, S.columnContentHash('schedule', movedSocial.columns.schedule));
    assert.deepEqual(c.delivered, ['instagram']);
    assert.deepEqual(c.notDelivered, ['threads']);
    assert.deepEqual(err.result.errors, ['schedule:threads:OLD_POST_FOUND_VERSION_UNCONFIRMED']);
    return true;
  });
  assert.equal(fake.sent.threads.length + fake.sent.instagram.length, 0);
  // The unconfirmed find is not stored as a delivery receipt.
  const saved = JSON.parse(fs.readFileSync(file, 'utf8')).days['2026-11-29'].accounts;
  assert.equal(saved['threads:1:schedule'], undefined);
  // The explicit correction path publishes this version once on the platform that lacks it.
  const fixed = await runAt({ column: 'schedule', correction: true, fetch: fake.fetch, env: bothEnv(file) });
  assert.equal(fixed.columns.schedule.threads.state, 'CORRECTION_PUBLISHED');
  assert.equal(fake.sent.threads.length, 1);
});

test('alert key: the task\'s target Taipei date + column; two columns differ, a retry or a late rerun of one task does not', t => {
  // 昨日賽果 17:30 Taipei 12/2 and 今日賽程 06:30 Taipei 12/3 both fall on UTC 2026-12-02.
  const results = S.alertKey('results', { runCreatedAt: '2026-12-02T09:30:00Z' });
  const retry = S.alertKey('results', { runCreatedAt: '2026-12-02T09:52:00Z' });
  const schedule = S.alertKey('schedule', { runCreatedAt: '2026-12-02T22:30:00Z' });
  assert.equal(results, 'mosport-daily-social-failure:2026-12-02:results');
  assert.equal(schedule, 'mosport-daily-social-failure:2026-12-03:schedule');
  assert.equal(retry, results);
  assert.notEqual(schedule, results);
  assert.equal(S.alertKey('nonsense', { runCreatedAt: '2026-12-02T09:30:00Z' }), 'mosport-daily-social-failure:2026-12-02:unknown');
  // A named ET day wins and no clock is involved at all.
  assert.equal(S.alertKey('results', { day: '2026-12-01' }), results);
  assert.equal(S.alertKey('schedule', { day: '2026-12-01' }), schedule);
  // Codex counter-example (aff18d3): the scheduled 12/2 17:30 Taipei 昨日賽果 run has no file date yet. The same
  // workflow run re-run a day (or a week) later keeps the 12/2 key, because the key comes from the run's
  // original creation time, which a re-run does not change. The current time is not an input any more.
  const realNow = Date.now;
  t.after(() => { Date.now = realNow; });
  for (const later of ['2026-12-03T09:30:00Z', '2026-12-09T01:00:00Z']) {
    Date.now = () => Date.parse(later);
    assert.equal(S.alertKey('results', { runCreatedAt: '2026-12-02T09:30:00Z' }), 'mosport-daily-social-failure:2026-12-02:results', later);
    assert.equal(S.alertKey('schedule', { runCreatedAt: '2026-12-02T22:30:00Z' }), 'mosport-daily-social-failure:2026-12-03:schedule', later);
  }
  Date.now = realNow;
  // No task day and no run creation time: an explicit error, never a date taken from the clock.
  assert.throws(() => S.alertKey('results', {}), /ALERT_TARGET_UNKNOWN/);
  assert.throws(() => S.alertKey('results'), /ALERT_TARGET_UNKNOWN/);
  assert.throws(() => S.alertKey('results', { now: '2026-12-02T09:30:00Z' }), /ALERT_TARGET_UNKNOWN/);
  assert.throws(() => S.alertKey('schedule', { runCreatedAt: 'yesterday-ish' }), /ALERT_TARGET_UNKNOWN/);
  // Without a social file the date is derived from the task's ET day, still not from the clock.
  const empty = fs.mkdtempSync(path.join(os.tmpdir(), 'social-key-'));
  t.after(() => fs.rmSync(empty, { recursive: true, force: true }));
  assert.equal(S.alertKey('results', { day: '2026-12-01', siteRoot: empty }), results);
  assert.equal(S.alertKey('schedule', { day: '2026-12-01', siteRoot: empty }), schedule);
  // A file whose first tipoff lands on another Taipei date wins over the derived date.
  fs.mkdirSync(path.join(empty, 'data/social'), { recursive: true });
  fs.writeFileSync(path.join(empty, 'data/social/2026-12-01.json'), JSON.stringify({ columns: { schedule: { taipeiDate: '2026-12-04' } } }));
  assert.equal(S.alertKey('schedule', { day: '2026-12-01', siteRoot: empty }), 'mosport-daily-social-failure:2026-12-04:schedule');

  // The workflow takes the key from the social job (the task), keeps the existing issue + comment dedupe, and
  // only falls back to the clock when the job could not name its task at all.
  const yaml = fs.readFileSync(path.join(__dirname, '../../.github/workflows/nba-daily-report.yml'), 'utf8');
  const alert = yaml.slice(yaml.indexOf('\n  social_alert:\n'), yaml.indexOf('\n  token_check:\n'));
  assert.ok(alert.includes('ALERT_KEY: ${{ needs.social.outputs.alert_key || needs.slot_check.outputs.social_alert_key }}'));
  assert.ok(alert.includes('echo "<!-- $ALERT_KEY -->"'));
  // No clock anywhere in the alert path: an unnamed task is reported as such and keyed to the workflow run.
  assert.doesNotMatch(alert, /date \+%|TZ=|date -u/);
  assert.ok(alert.includes('ALERT_KEY="mosport-daily-social-failure:target-unknown:$COLUMN:run-$GITHUB_RUN_ID"'));
  assert.ok(alert.includes('ALERT_TARGET_UNKNOWN'));
  // Dedupe (one entry per key) now lives in scripts/social-alert.js, which the job calls; see the alert tests below.
  assert.ok(alert.includes('node scripts/social-alert.js --title "$ALERT_TITLE" --key "$ALERT_KEY" --body-file "$body"'));
  assert.doesNotMatch(alert, /date -u \+%F/);
  const job = yaml.slice(yaml.indexOf('\n  social:\n'), yaml.indexOf('\n  social_alert:\n'));
  assert.ok(job.includes('alert_key: ${{ steps.post.outputs.alert_key || steps.key.outputs.alert_key }}'));
  assert.ok(job.includes('echo "alert_key=$(node scripts/nba-daily-social.js --alert-key --column "$column" --date "$date")" >> "$GITHUB_OUTPUT"'));
  assert.match(job, /column: \$\{\{ steps\.column\.outputs\.column \}\}/);
  const keyStep = job.slice(job.indexOf('- name: Resolve the task time and the alert key'), job.indexOf('- name: Dry run (no secrets, no network)'));
  assert.ok(keyStep.includes(`created=$(gh api "repos/\${GITHUB_REPOSITORY}/actions/runs/\${GITHUB_RUN_ID}" --jq '.created_at' || true)`));
  assert.ok(keyStep.includes('key_args+=(--run-created-at "$created")'));
  assert.ok(keyStep.includes('echo "task_time=$created" >> "$GITHUB_OUTPUT"'));
  assert.doesNotMatch(keyStep, /date \+%|TZ=|--now/);
  assert.doesNotMatch(keyStep, /secrets\./);
  assert.match(job, /permissions:\n      contents: read\n      actions: read/);
  // No shell pre-check that could turn a missing required platform into a quiet skip.
  assert.doesNotMatch(job, /threads_ready|ig_ready|SECRETS_MISSING/);
});

test('今日賽程 from the official schedule alone: posted without any daily report for that ET day', async t => {
  const only = Social.buildDocument(Social.scheduleOnlyReport('2026-11-29', report.slate), null,
    { schedule: { bytes: schedJpeg, width: 1080, height: 1350 } }, '2026-11-30T08:31:00Z');
  assert.equal(only.source.kind, 'official-schedule');
  assert.deepEqual(Object.keys(only.columns), ['schedule']);
  // Same facts, same text and same content hash as the column built from a daily report.
  assert.equal(only.columns.schedule.text, scheduleText);
  assert.equal(S.columnContentHash('schedule', only.columns.schedule), S.columnContentHash('schedule', social.columns.schedule));
  const fake = platformFake();
  const requested = [];
  const fetch = async (url, o = {}) => {
    const u = String(url);
    requested.push(u);
    if (u === 'https://www.mosport.app/data/social/2026-11-29.json') return bufRes(Buffer.from(JSON.stringify(only)));
    if (u.startsWith('https://www.mosport.app/data/daily/')) return bufRes(Buffer.from('not found'), 404);
    return fake.fetch(url, o);
  };
  const out = await runAt({ column: 'schedule', fetch, env: bothEnv(tmpReceipts(t)) });
  assert.equal(out.reason, 'OK');
  assert.equal(out.columns.schedule.threads.state, 'PUBLISHED');
  assert.equal(out.columns.schedule.instagram.state, 'PUBLISHED');
  assert.deepEqual(fake.sent.threads.map(b => b.text), [scheduleText]);
  assert.ok(!requested.some(u => u.includes('/data/daily/')));
  // 昨日賽果 has no data in a schedule-only file: reported, never invented.
  const all = await runAt({ column: 'all', fetch, env: bothEnv(tmpReceipts(t)) });
  assert.deepEqual(all.columns.results, { state: 'SKIPPED_NO_DATA', reason: 'SOCIAL_COLUMN_ABSENT' });
  // Dry run of the schedule-only file checks it against the official schedule (no daily JSON needed).
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'social-site-'));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  fs.mkdirSync(path.join(root, 'data/social'), { recursive: true });
  fs.writeFileSync(path.join(root, 'data/social/2026-11-29.json'), JSON.stringify(only, null, 2) + '\n');
  fs.writeFileSync(path.join(root, 'data/social/2026-11-29-schedule.jpg'), schedJpeg);
  const dry = await runAt({ dryRun: true, column: 'schedule', siteRoot: root, slateFor: () => report.slate });
  assert.equal(dry.source.kind, 'official-schedule');
  assert.equal(dry.wouldPost.schedule.identicalAcrossPlatforms, true);
  assert.equal(dry.wouldPost.schedule.ifCorrection.identicalAcrossPlatforms, true);
  await assert.rejects(runAt({ dryRun: true, column: 'schedule', siteRoot: root, slateFor: () => [{ ...report.slate[0], tipoff: '2026-11-30T01:00:00Z' }] }),
    err => err.result.reason === 'SOCIAL_COLUMN_INVALID');
});

test('dry run shows the correction text and that it is identical on every platform and within X 280', async t => {
  const out = await runAt({ dryRun: true, siteRoot: localSite(t) });
  for (const column of ['results', 'schedule']) {
    const c = out.wouldPost[column].ifCorrection;
    assert.match(c.text, /^Correction \[.{16}\] · MOSPORT /);
    assert.equal(c.threads, c.instagram);
    assert.equal(c.threads, c.x);
    assert.ok(c.xWeighted <= 280);
  }
});

/* ---------- Codex review 2026-12-02 (PR #123, aff18d3): delivery is judged on the text read back from the platform ---------- */
test('Instagram reads back another caption than this version: not delivered, not "identical", post id kept, never reposted', async t => {
  // Codex counter-example: same account, same post id, but the caption on the platform says 110 where this version says 112.
  const file = tmpReceipts(t);
  const fake = platformFake({ readback: { instagram: caption => caption.replace('112', '110') } });
  const changed = resultsText.replace('112', '110');
  assert.notEqual(changed, resultsText);
  await assert.rejects(runAt({ column: 'results', fetch: fake.fetch, env: bothEnv(file) }), err => {
    const c = err.result.columns.results;
    assert.equal(c.threads.state, 'PUBLISHED');
    assert.equal(c.instagram.state, 'PUBLISHED_TEXT_MISMATCH');
    assert.equal(c.instagram.error, 'POST_READBACK_TEXT_MISMATCH');
    assert.equal(c.instagram.id, 'igp1');
    assert.equal(c.instagram.expectedTextSha256, sha(Buffer.from(resultsText, 'utf8')));
    assert.equal(c.instagram.readbackTextSha256, sha(Buffer.from(changed, 'utf8')));
    assert.equal(c.instagram.textSha256, undefined);
    assert.deepEqual(c.delivered, ['threads']);
    assert.deepEqual(c.notDelivered, ['instagram']);
    // The evidence only lists platforms whose read-back text is this version.
    assert.deepEqual(c.version.sentSha256, { threads: sha(Buffer.from(resultsText, 'utf8')) });
    assert.deepEqual(err.result.errors, ['results:instagram:POST_READBACK_TEXT_MISMATCH']);
    assert.equal(err.result.partial, true);
    return true;
  });
  // The acknowledged post id is kept for reconciliation, without a confirmed text hash.
  const saved = JSON.parse(fs.readFileSync(file, 'utf8')).days['2026-11-29'].accounts['instagram:2:results'];
  assert.equal(saved.id, 'igp1');
  assert.equal(saved.readbackPending, true);
  assert.equal(saved.textSha256, undefined);
  assert.equal(saved.readbackTextSha256, sha(Buffer.from(changed, 'utf8')));
  // Rerun: read again, still different, still an error, and nothing is posted a second time.
  await assert.rejects(runAt({ column: 'results', fetch: fake.fetch, env: bothEnv(file) }), err => {
    assert.equal(err.result.columns.results.instagram.state, 'PUBLISHED_TEXT_MISMATCH');
    assert.equal(err.result.columns.results.threads.state, 'ALREADY_POSTED');
    return true;
  });
  assert.equal(fake.sent.instagram.length, 1);
  assert.equal(fake.sent.threads.length, 1);
  // Once the platform returns this version's text, the same post is confirmed (no new post).
  const healed = platformFake({ threads: fake.timelines.threads, instagram: fake.timelines.instagram });
  const ok = await runAt({ column: 'results', fetch: healed.fetch, env: bothEnv(file) });
  assert.equal(ok.columns.results.instagram.state, 'ALREADY_POSTED');
  assert.equal(ok.columns.results.instagram.id, 'igp1');
  assert.equal(ok.columns.results.version.identicalOnPlatforms, true);
  assert.equal(healed.sent.instagram.length, 0);
});

test('a readback without the post text cannot confirm delivery either (Threads `text`, Instagram `caption`)', async t => {
  for (const platform of ['threads', 'instagram']) {
    const other = platform === 'threads' ? 'instagram' : 'threads';
    const file = tmpReceipts(t);
    const fake = platformFake({ readback: { [platform]: () => undefined } });
    await assert.rejects(runAt({ column: 'schedule', fetch: fake.fetch, env: bothEnv(file) }), err => {
      const c = err.result.columns.schedule;
      assert.equal(c[platform].state, 'PUBLISHED_TEXT_UNCONFIRMED');
      assert.equal(c[platform].error, 'POST_READBACK_TEXT_MISSING');
      assert.ok(c[platform].id);
      assert.equal(c[other].state, 'PUBLISHED');
      assert.deepEqual(c.notDelivered, [platform]);
      assert.deepEqual(Object.keys(c.version.sentSha256), [other]);
      return true;
    });
    await assert.rejects(runAt({ column: 'schedule', fetch: fake.fetch, env: bothEnv(file) }));
    assert.equal(fake.sent[platform].length, 1, platform);
  }
});

test('a confirmed post records the sha256 of the text read back, equal on Threads, Instagram and the X draft', async t => {
  const fake = platformFake();
  const out = await runAt({ column: 'results', fetch: fake.fetch, env: bothEnv(tmpReceipts(t)) });
  const c = out.columns.results;
  const want = sha(Buffer.from(resultsText, 'utf8'));
  assert.equal(c.threads.readbackTextSha256, want);
  assert.equal(c.instagram.readbackTextSha256, want);
  assert.deepEqual(c.version.sentSha256, { threads: want, instagram: want });
  assert.equal(c.x.sha256, want);
  assert.equal(c.version.identicalOnPlatforms, true);
});

/* ---------- DOT review 2026-12-02 (PR #123, 2961799): selection, posting and alert share the task's own time ---------- */
test('same workflow run re-run on a later day, with files for both days: same file, same key (今日賽程 and 昨日賽果)', async t => {
  const site = fs.mkdtempSync(path.join(os.tmpdir(), 'social-task-'));
  t.after(() => { R.useSiteRoot(path.join(__dirname, '../../site')); fs.rmSync(site, { recursive: true, force: true }); });
  fs.mkdirSync(path.join(site, 'data/social'), { recursive: true });
  fs.mkdirSync(path.join(site, 'data/daily'), { recursive: true });
  // Two days of files exist, exactly the DOT case: ET 12/1 (今日賽程 for Taipei 12/3) and ET 12/2 (for Taipei 12/4).
  const socialDoc = (slateDay, taipeiDate, resultsDate) => JSON.stringify({ columns: {
    schedule: { slateDay, taipeiDate }, results: { taipeiDate: resultsDate } } });
  fs.writeFileSync(path.join(site, 'data/social/2026-12-01.json'), socialDoc('2026-12-02', '2026-12-03', '2026-12-02'));
  fs.writeFileSync(path.join(site, 'data/social/2026-12-02.json'), socialDoc('2026-12-03', '2026-12-04', '2026-12-03'));
  fs.writeFileSync(path.join(site, 'data/daily/index.json'), JSON.stringify({ schema: R.INDEX_SCHEMA, latest: '2026-12-02', days: ['2026-12-01', '2026-12-02'] }));
  fs.writeFileSync(path.join(site, 'data/daily/2026-12-01.json'), JSON.stringify({ generatedAt: '2026-12-02T08:46:24.324Z' }));
  fs.writeFileSync(path.join(site, 'data/daily/2026-12-02.json'), JSON.stringify({ generatedAt: '2026-12-03T08:40:00.000Z' }));
  R.useSiteRoot(site);
  const noSlate = () => { throw new Error('SLATE_LOOKUP_NOT_EXPECTED'); };
  const pick = (column, taskTime) => S.scheduledTaskDay(column, taskTime, { siteRoot: site, slateFor: noSlate }).day;
  const key = (column, day) => S.alertKey(column, { day, siteRoot: site });

  const scheduleTask = '2026-12-02T22:31:07Z'; // the Taipei 12/3 06:30 今日賽程 run was created then
  const resultsTask = '2026-12-02T09:30:41Z'; // the Taipei 12/2 17:30 昨日賽果 run
  const realNow = Date.now, RealDate = Date;
  t.after(() => { global.Date = RealDate; Date.now = realNow; });
  // The clock moves from the original run to a rerun one day later and one week later.
  for (const clock of ['2026-12-02T22:33:00Z', '2026-12-03T22:40:00Z', '2026-12-10T05:00:00Z']) {
    global.Date = class extends RealDate {
      constructor(...a) { super(...(a.length ? a : [clock])); }
      static now() { return RealDate.parse(clock); }
    };
    const sDay = pick('schedule', scheduleTask);
    assert.equal(sDay, '2026-12-01', clock);
    assert.equal(key('schedule', sDay), 'mosport-daily-social-failure:2026-12-03:schedule', clock);
    // The key resolved before selection (from the run time) is the same one: nothing is overwritten with another day.
    assert.equal(S.alertKey('schedule', { runCreatedAt: scheduleTask, siteRoot: site }), key('schedule', sDay), clock);
    const rDay = pick('results', resultsTask);
    assert.equal(rDay, '2026-12-01', clock);
    assert.equal(key('results', rDay), 'mosport-daily-social-failure:2026-12-02:results', clock);
    assert.equal(S.alertKey('results', { runCreatedAt: resultsTask, siteRoot: site }), key('results', rDay), clock);
  }
  global.Date = RealDate;
  // The next day's own scheduled runs are different tasks and select the next day's file.
  assert.equal(pick('schedule', '2026-12-03T22:30:55Z'), '2026-12-02');
  assert.equal(key('schedule', '2026-12-02'), 'mosport-daily-social-failure:2026-12-04:schedule');
  assert.equal(pick('results', '2026-12-03T09:31:00Z'), '2026-12-02');
  // No task time: an explicit error, nothing is selected from the clock.
  for (const bad of [undefined, '', 'now', '2026-12-02']) assert.throws(() => S.scheduledTaskDay('schedule', bad, { siteRoot: site }), /TASK_TIME_UNKNOWN/);
  assert.throws(() => S.scheduledTaskDay('all', scheduleTask), /BAD_COLUMN/);
});

test('a late rerun of 今日賽程 selects the original file and the publisher then refuses it once the games have started', async t => {
  // File selection is fixed by the task; the first-tipoff check still uses the real time.
  const fake = platformFake();
  await assert.rejects(runAt({ column: 'schedule', now: '2026-11-30T22:40:00Z', fetch: fake.fetch, env: bothEnv(tmpReceipts(t)) }), err => {
    assert.deepEqual(err.result.columns.schedule, { state: 'SKIPPED_STALE', reason: 'SCHEDULE_ALREADY_STARTED' });
    return true;
  });
  assert.equal(fake.sent.threads.length + fake.sent.instagram.length, 0);
});

test('workflow: a scheduled slot selects its file and its alert key from the run creation time, never from the clock', () => {
  const yaml = fs.readFileSync(path.join(__dirname, '../../.github/workflows/nba-daily-report.yml'), 'utf8');
  const job = yaml.slice(yaml.indexOf('\n  social:\n'), yaml.indexOf('\n  social_alert:\n'));
  const post = job.slice(job.indexOf('- name: Post or skip'), job.indexOf('- name: Check for validated social post receipts'));
  assert.ok(post.includes('TASK_TIME: ${{ steps.key.outputs.task_time }}'));
  assert.ok(post.includes('date=$(node scripts/nba-daily-social.js --scheduled-day --column "$column" --run-created-at "$TASK_TIME")'));
  assert.ok(post.includes('TASK_TIME_UNKNOWN: the scheduled slot cannot name its task'));
  // The old clock-based selectors are gone from the posting step, and no `new Date()` / `date` call picks a day.
  assert.doesNotMatch(post, /scheduled-schedule-day|scheduled-social-day/);
  assert.doesNotMatch(job, /new Date\(\)/);
  assert.doesNotMatch(job, /date \+%|TZ=/);
  // The key written after selection comes from the selected file's day, i.e. the same task.
  assert.ok(post.includes('--alert-key --column "$column" --date "$date"'));
});

/* ---------- Incident 2026-12-03 (issue #124): readback evidence, alert result, primary/backup slots, 07:00 monitor ---------- */
const Alert = require('../../scripts/social-alert.js');
const T_SCHEDULE = scheduleText;
const cpIndex = (text, needle) => [...text.slice(0, text.indexOf(needle))].length;

test('readback: the same text passes and records raw and canonical sha256', async t => {
  const fake = platformFake();
  const out = await runAt({ column: 'schedule', fetch: fake.fetch, env: bothEnv(tmpReceipts(t)) });
  const want = sha(Buffer.from(T_SCHEDULE, 'utf8'));
  for (const p of ['threads', 'instagram']) {
    const r = out.columns.schedule[p];
    assert.equal(r.state, 'PUBLISHED');
    assert.equal(r.rawReadbackSha256, want);
    assert.equal(r.canonicalReadbackSha256, want);
    assert.equal(r.readbackTextSha256, want);
    assert.equal(r.readbackDiff, undefined);
  }
});

test('readback: CRLF line ends and outer whitespace are the only canonical form; raw and canonical sha256 show it', async t => {
  const crlf = text => '  ' + text.replace(/\n/g, '\r\n') + '\r\n';
  const fake = platformFake({ readback: { threads: crlf } });
  const out = await runAt({ column: 'schedule', fetch: fake.fetch, env: bothEnv(tmpReceipts(t)) });
  const r = out.columns.schedule.threads;
  assert.equal(r.state, 'PUBLISHED');
  assert.equal(r.canonicalReadbackSha256, sha(Buffer.from(T_SCHEDULE, 'utf8')));
  assert.equal(r.rawReadbackSha256, sha(Buffer.from(crlf(T_SCHEDULE), 'utf8')));
  assert.notEqual(r.rawReadbackSha256, r.canonicalReadbackSha256);
  // NFC / NFD of the same characters is the same canonical text (function level: the column text has no such character).
  assert.equal(S.normText('Café équipe'), S.normText('Café équipe'));
  assert.equal(S.textDiff(S.normText('Café'), S.normText('Café')), null);
  // Compatibility forms are NOT folded: full-width digits or brackets are a different text.
  assert.notEqual(S.normText('１２'), S.normText('12'));
  assert.equal(S.textDiff('（NBA）', '(NBA)').kind, 'CHANGED');
});

test('readback: the real Threads case of 2026-12-03 (first "#" dropped) is described as one MISSING "#" and, since the Founder decision of 18:42, accepted for Threads only', async t => {
  // Issue #124 blocked this case. Founder decision 2026-12-03 18:42: Threads' hashtag rewrite is accepted (Threads only).
  // Expected "#NBA #MOSPORT", Threads returned "NBA #MOSPORT". The hashes below are the ones the live run recorded.
  const real = JSON.parse(fs.readFileSync(path.join(__dirname, '../../site/data/social/2026-12-01.json'), 'utf8')).columns.schedule.text;
  const got = real.replace('#NBA #MOSPORT', 'NBA #MOSPORT');
  assert.equal(sha(Buffer.from(real, 'utf8')), 'd6733637127537f6807515c52cc8f0eee65f4191171fa04abf03368e45ab820c');
  assert.equal(sha(Buffer.from(got, 'utf8')), '4ca7a4d551d7aa027437b9ba13d87ac54b9ac0e4e88e554049d786b00cc3a71a');
  assert.deepEqual(S.textDiff(real, got), {
    kind: 'MISSING', index: 109, line: 6, column: 1, expectedLength: 122, readbackLength: 121,
    expectedCodePoint: 'U+0023', readbackCodePoint: 'U+004E',
    expectedRun: ['U+0023'], readbackRun: [], expectedRunLength: 1, readbackRunLength: 0
  });
  assert.deepEqual(S.threadsTagRewrite(real, got), [109]);
  // Through the publisher: Threads is delivered, the receipt names the rewrite and keeps the hashes of what was read back.
  const file = tmpReceipts(t);
  const dropTag = text => text.replace('#NBA #MOSPORT', 'NBA #MOSPORT');
  const fake = platformFake({ readback: { threads: dropTag } });
  const out = await runAt({ column: 'schedule', fetch: fake.fetch, env: bothEnv(file) });
  const c = out.columns.schedule;
  assert.equal(c.threads.state, 'PUBLISHED');
  assert.deepEqual(c.threads.readbackRewrite, { rule: 'THREADS_HASHTAG_TO_TOPIC_TAG', removedHashAt: [cpIndex(T_SCHEDULE, '#NBA')] });
  assert.equal(c.threads.readbackDiff, undefined);
  assert.equal(c.threads.rawReadbackSha256, sha(Buffer.from(dropTag(T_SCHEDULE), 'utf8')));
  assert.equal(c.threads.canonicalReadbackSha256, c.threads.rawReadbackSha256);
  assert.equal(c.threads.textSha256, sha(Buffer.from(T_SCHEDULE, 'utf8')));
  assert.equal(c.instagram.state, 'PUBLISHED');
  assert.deepEqual(c.delivered, ['threads', 'instagram']);
  const saved = JSON.parse(fs.readFileSync(file, 'utf8')).days['2026-11-29'].accounts;
  assert.equal(saved['threads:1:schedule'].readbackPending, false);
  // Rerun: both platforms are confirmed from their receipts; nothing is posted.
  const calls = [];
  const watch = async (url, o = {}) => { calls.push((o.method || 'GET') + ' ' + new URL(url).hostname + new URL(url).pathname); return fake.fetch(url, o); };
  const again = await runAt({ column: 'schedule', fetch: watch, env: bothEnv(file) });
  assert.equal(again.columns.schedule.threads.state, 'ALREADY_POSTED');
  assert.equal(again.columns.schedule.instagram.state, 'ALREADY_POSTED');
  assert.equal(fake.sent.threads.length, 1);
  assert.equal(fake.sent.instagram.length, 1);
  assert.ok(!calls.some(c => c.startsWith('POST ')));
});

test('readback: truncation, a changed link, an added emoji, a removed line break, another score or team are all blocked', async t => {
  const cases = [
    ['truncated', 'schedule', text => text.slice(0, 40), 'TRUNCATED'],
    ['truncated with ellipsis', 'schedule', text => text.slice(0, 40) + '…', 'CHANGED'],
    ['link rewritten', 'schedule', text => text.replace('www.mosport.app', 'https://www.mosport.app'), 'EXTRA'],
    ['link removed', 'schedule', text => text.replace('\nwww.mosport.app', ''), 'MISSING'],
    ['emoji added', 'schedule', text => text.replace("MOSPORT Today's Games", "MOSPORT 🏀Today's Games"), 'EXTRA'],
    ['line break removed', 'schedule', text => text.replace('\n', ' '), 'CHANGED'],
    ['blank line added', 'schedule', text => text.replace('\n', '\n\n'), 'EXTRA'],
    ['game count changed', 'schedule', text => text.replace(': 1 game ', ': 2 game '), 'CHANGED'],
    ['score changed', 'results', text => text.replace('112', '110'), 'CHANGED'],
    ['team changed', 'results', text => text.replace('Heat', 'Cavaliers'), 'CHANGED']
  ];
  for (const [name, column, mutate, kind] of cases) {
    const expected = column === 'schedule' ? T_SCHEDULE : resultsText;
    assert.notEqual(mutate(expected), expected, name);
    const file = tmpReceipts(t);
    const fake = platformFake({ readback: { threads: mutate } });
    await assert.rejects(runAt({ column, fetch: fake.fetch, env: bothEnv(file) }), err => {
      const r = err.result.columns[column].threads;
      assert.equal(r.state, 'PUBLISHED_TEXT_MISMATCH', name);
      assert.equal(r.readbackDiff.kind, kind, name);
      assert.equal(r.textSha256, undefined, name);
      assert.deepEqual(err.result.columns[column].notDelivered, ['threads'], name);
      return true;
    });
    assert.equal(JSON.parse(fs.readFileSync(file, 'utf8')).days['2026-11-29'].accounts['threads:1:' + column].readbackPending, true, name);
    // Never reposted on a rerun.
    await assert.rejects(runAt({ column, fetch: fake.fetch, env: bothEnv(file) }));
    assert.equal(fake.sent.threads.length, 1, name);
  }
  // Code point positions count astral characters once.
  assert.equal(S.textDiff('🏀🏀x', '🏀🏀y').index, 2);
});

test('alert job result: created, already recorded and commented are success; an API failure is a failure', () => {
  const title = 'NBA 每日日報：需要處理';
  const key = 'mosport-daily-social-failure:2026-12-03:schedule';
  const body = 'text\n<!-- ' + key + ' -->\n';
  const ghFake = state => {
    const calls = [];
    const gh = args => {
      calls.push(args.slice(0, 2).join(' '));
      const step = args[1];
      if (state.fail === step) throw new Error('HTTP 403: Resource not accessible by integration');
      if (step === 'list') return JSON.stringify(state.issues || []);
      if (step === 'create') return 'https://github.com/o/r/issues/9\n';
      if (step === 'view') return JSON.stringify({ body: state.body || '', comments: (state.comments || []).map(b => ({ body: b })) });
      if (step === 'comment') return '';
      throw new Error('UNEXPECTED ' + step);
    };
    return { gh, calls };
  };
  // No open alert issue: create it.
  let f = ghFake({ issues: [] });
  assert.deepEqual(Alert.upsertAlert({ title, key, body, gh: f.gh }), { outcome: 'CREATED', issue: 'https://github.com/o/r/issues/9' });
  assert.deepEqual(f.calls, ['issue list', 'issue create']);
  // A similarly named issue is not the alert issue.
  f = ghFake({ issues: [{ number: 3, title: title + ' (old)' }] });
  assert.equal(Alert.upsertAlert({ title, key, body, gh: f.gh }).outcome, 'CREATED');
  // The same key is already on the issue (body or a comment): nothing is added, still success. One entry per day and column.
  for (const where of [{ body: '<!-- ' + key + ' -->' }, { comments: ['other', 'x <!-- ' + key + ' --> y'] }]) {
    f = ghFake({ issues: [{ number: 124, title }], ...where });
    assert.deepEqual(Alert.upsertAlert({ title, key, body, gh: f.gh }), { outcome: 'EXISTS', issue: 124 });
    assert.deepEqual(f.calls, ['issue list', 'issue view']);
  }
  // Another day or another column on the same issue: one new comment.
  f = ghFake({ issues: [{ number: 124, title }], comments: ['<!-- mosport-daily-social-failure:2026-12-03:results -->', '<!-- mosport-daily-social-failure:2026-12-02:schedule -->'] });
  assert.deepEqual(Alert.upsertAlert({ title, key, body, gh: f.gh }), { outcome: 'COMMENTED', issue: 124 });
  assert.deepEqual(f.calls, ['issue list', 'issue view', 'issue comment']);
  // Any API failure (no permission, network) is a failure of the alert job, at whichever step it happens.
  for (const [fail, state] of [['list', {}], ['create', { issues: [] }], ['view', { issues: [{ number: 124, title }] }], ['comment', { issues: [{ number: 124, title }] }]]) {
    f = ghFake({ ...state, fail });
    assert.throws(() => Alert.upsertAlert({ title, key, body, gh: f.gh }), err => err.message === 'ALERT_API_FAILED: ' + fail && err.step === fail);
  }
  f = ghFake({ issues: [] });
  f.gh = () => 'not json';
  assert.throws(() => Alert.upsertAlert({ title, key, body, gh: f.gh }), /ALERT_API_FAILED: list/);
  // Bad input never reaches the API.
  assert.throws(() => Alert.upsertAlert({ title, key: 'something-else', body, gh: () => { throw new Error('NO_CALL'); } }), /ALERT_KEY_INVALID/);
  assert.throws(() => Alert.upsertAlert({ title, key, body: 'no marker', gh: () => { throw new Error('NO_CALL'); } }), /ALERT_BODY_WITHOUT_KEY/);
  assert.ok(Alert.KEY_RE.test('mosport-daily-social-failure:target-unknown:schedule:run-46996199647'));
});

test('alert job result: the CLI exits 0 when the alert is recorded and 1 when the API refuses', t => {
  const { spawnSync } = require('node:child_process');
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'social-alert-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const key = 'mosport-daily-social-failure:2026-12-03:schedule';
  const bodyFile = path.join(dir, 'issue.md');
  fs.writeFileSync(bodyFile, 'x\n<!-- ' + key + ' -->\n');
  const fakeGh = mode => {
    const bin = path.join(dir, mode);
    fs.mkdirSync(bin, { recursive: true });
    fs.writeFileSync(path.join(bin, 'gh'), '#!/bin/sh\n' + (mode === 'ok'
      ? 'case "$2" in list) echo "[]";; create) echo "https://github.com/o/r/issues/9";; *) exit 9;; esac\n'
      : 'echo "HTTP 403: Resource not accessible by integration (secret-looking-detail)" >&2; exit 1\n'), { mode: 0o755 });
    return bin;
  };
  const runCli = mode => spawnSync(process.execPath, [path.join(__dirname, '../../scripts/social-alert.js'), '--title', 'NBA 每日日報：需要處理', '--key', key, '--body-file', bodyFile],
    { encoding: 'utf8', env: { PATH: fakeGh(mode) + ':' + process.env.PATH } });
  const ok = runCli('ok');
  assert.equal(ok.status, 0);
  assert.deepEqual(JSON.parse(ok.stdout), { outcome: 'CREATED', issue: 'https://github.com/o/r/issues/9' });
  const denied = runCli('denied');
  assert.equal(denied.status, 1);
  assert.match(denied.stderr, /ALERT_API_FAILED: list/);
  // The underlying command output is not echoed.
  assert.doesNotMatch(denied.stderr + denied.stdout, /secret-looking-detail/);
  // The workflow no longer forces a failure after a recorded alert.
  const yaml = fs.readFileSync(path.join(__dirname, '../../.github/workflows/nba-daily-report.yml'), 'utf8');
  const alert = yaml.slice(yaml.indexOf('\n  social_alert:\n'), yaml.indexOf('\n  token_check:\n'));
  assert.doesNotMatch(alert, /exit 1/);
});

test('primary and backup slots are one task: the backup never reposts what the primary delivered and only fills a gap', async t => {
  // 1) Primary delivered both; backup (same receipts) posts nothing.
  let file = tmpReceipts(t);
  let fake = platformFake();
  assert.equal((await runAt({ column: 'schedule', now: '2026-11-29T22:16:00Z', fetch: fake.fetch, env: bothEnv(file) })).reason, 'OK');
  let backup = await runAt({ column: 'schedule', now: '2026-11-29T22:41:00Z', fetch: fake.fetch, env: bothEnv(file) });
  assert.equal(backup.columns.schedule.threads.state, 'ALREADY_POSTED');
  assert.equal(backup.columns.schedule.instagram.state, 'ALREADY_POSTED');
  assert.equal(fake.sent.threads.length + fake.sent.instagram.length, 2);
  // 2) Both slots ran without sharing receipts (the cache of the first was not saved yet): the platform timeline stops the second.
  backup = await runAt({ column: 'schedule', now: '2026-11-29T22:41:00Z', fetch: fake.fetch, env: bothEnv(tmpReceipts(t)) });
  assert.equal(backup.columns.schedule.threads.state, 'ALREADY_POSTED');
  assert.equal(backup.columns.schedule.instagram.state, 'ALREADY_POSTED');
  assert.equal(fake.sent.threads.length + fake.sent.instagram.length, 2);
  // 3) The primary never ran (GitHub dropped it): the backup posts both.
  fake = platformFake();
  backup = await runAt({ column: 'schedule', now: '2026-11-29T22:41:00Z', fetch: fake.fetch, env: bothEnv(tmpReceipts(t)) });
  assert.equal(backup.columns.schedule.threads.state, 'PUBLISHED');
  assert.equal(backup.columns.schedule.instagram.state, 'PUBLISHED');
  // 4) The primary delivered Instagram only (Threads failed): the backup posts Threads only.
  file = tmpReceipts(t);
  const broken = platformFake({ failThreads: true });
  await assert.rejects(runAt({ column: 'schedule', now: '2026-11-29T22:16:00Z', fetch: broken.fetch, env: bothEnv(file) }));
  assert.equal(broken.sent.instagram.length, 1);
  fake = platformFake({ instagram: broken.timelines.instagram });
  backup = await runAt({ column: 'schedule', now: '2026-11-29T22:41:00Z', fetch: fake.fetch, env: bothEnv(file) });
  assert.equal(backup.columns.schedule.threads.state, 'PUBLISHED');
  assert.equal(backup.columns.schedule.instagram.state, 'ALREADY_POSTED');
  assert.equal(fake.sent.instagram.length, 0);
  assert.equal(fake.sent.threads.length, 1);
  // 5) After the first tipoff neither slot posts.
  fake = platformFake();
  await assert.rejects(runAt({ column: 'schedule', now: '2026-11-30T00:00:01Z', fetch: fake.fetch, env: bothEnv(tmpReceipts(t)) }),
    err => err.result.columns.schedule.reason === 'SCHEDULE_ALREADY_STARTED');
  assert.equal(fake.sent.threads.length + fake.sent.instagram.length, 0);
  // Both slots resolve to the same task file and the same alert key (file selection by run creation time).
  const site = fs.mkdtempSync(path.join(os.tmpdir(), 'social-slots-'));
  t.after(() => fs.rmSync(site, { recursive: true, force: true }));
  fs.mkdirSync(path.join(site, 'data/social'), { recursive: true });
  fs.writeFileSync(path.join(site, 'data/social/2026-12-01.json'), JSON.stringify({ columns: { schedule: { slateDay: '2026-12-02', taipeiDate: '2026-12-03' } } }));
  const pick = at => S.scheduledTaskDay('schedule', at, { siteRoot: site, slateFor: () => [] }).day;
  assert.equal(pick('2026-12-02T22:15:30Z'), '2026-12-01');
  assert.equal(pick('2026-12-02T22:40:30Z'), '2026-12-01');
  assert.equal(S.alertKey('schedule', { runCreatedAt: '2026-12-02T22:15:30Z', siteRoot: site }), S.alertKey('schedule', { runCreatedAt: '2026-12-02T22:40:30Z', siteRoot: site }));
  assert.deepEqual(S.SCHEDULE_CRONS, { primary: '15 22 * * *', backup: '40 22 * * *', monitor: '0 23 * * *' });
});

test('07:00 monitor: skips a day without games, passes with confirmed receipts, reports every other case', t => {
  const site = fs.mkdtempSync(path.join(os.tmpdir(), 'social-monitor-'));
  t.after(() => fs.rmSync(site, { recursive: true, force: true }));
  fs.mkdirSync(path.join(site, 'data/social'), { recursive: true });
  const real = JSON.parse(fs.readFileSync(path.join(__dirname, '../../site/data/social/2026-12-01.json'), 'utf8'));
  fs.writeFileSync(path.join(site, 'data/social/2026-12-01.json'), JSON.stringify(real));
  const hash = S.columnContentHash('schedule', real.columns.schedule);
  const taskTime = '2026-12-02T23:00:20Z'; // the 07:00 Taipei 12/3 monitor run
  const noSlate = () => [];
  const receipts = accounts => {
    const file = path.join(site, 'r-' + Math.random().toString(36).slice(2) + '.json');
    fs.writeFileSync(file, JSON.stringify({ days: { '2026-12-01': { accounts } } }));
    return file;
  };
  const good = (platform, id) => ({ platform, column: 'schedule', id, contentHash: hash, readbackPending: false, permalink: 'https://example.invalid/' + id, textSha256: real.columns.schedule && 'x' });
  const runs = [
    { databaseId: 11, displayTitle: 'NBA schedule: 15 22 * * *', createdAt: '2026-12-02T22:17:00Z' },
    { databaseId: 12, displayTitle: 'NBA schedule: 40 22 * * *', createdAt: '2026-12-02T22:44:00Z' },
    { databaseId: 5, displayTitle: 'NBA schedule: 15 22 * * *', createdAt: '2026-12-01T22:16:00Z' }
  ];
  const mon = extra => S.socialMonitor({ taskTime, siteRoot: site, slateFor: noSlate, runs, ...extra });
  // Confirmed receipts on both platforms.
  let r = mon({ receiptsFile: receipts({ 'threads:1:schedule': good('threads', 't1'), 'instagram:2:schedule': good('instagram', 'i1') }) });
  assert.equal(r.status, 'OK');
  assert.equal(r.day, '2026-12-01');
  assert.equal(r.alertKey, 'mosport-daily-social-failure:2026-12-03:schedule');
  assert.deepEqual(r.runs, { primary: { id: 11, createdAt: '2026-12-02T22:17:00Z' }, backup: { id: 12, createdAt: '2026-12-02T22:44:00Z' } });
  assert.deepEqual(r.missing, []);
  // The incident: Instagram confirmed, Threads published but its text is not confirmed.
  r = mon({ receiptsFile: receipts({ 'threads:1:schedule': { ...good('threads', 't1'), readbackPending: true }, 'instagram:2:schedule': good('instagram', 'i1') }) });
  assert.equal(r.status, 'MISSING');
  assert.deepEqual(r.missing, [{ platform: 'threads', reason: 'RECEIPT_TEXT_UNCONFIRMED', id: 't1', permalink: 'https://example.invalid/t1' }]);
  // Neither slot ran: no receipts at all.
  r = S.socialMonitor({ taskTime, siteRoot: site, slateFor: noSlate, runs: [], receiptsFile: receipts({}) });
  assert.equal(r.status, 'MISSING');
  assert.deepEqual(r.runs, { primary: null, backup: null });
  assert.deepEqual(r.missing, [{ platform: 'threads', reason: 'NO_RECEIPT' }, { platform: 'instagram', reason: 'NO_RECEIPT' }]);
  // A receipt for another version of the column, or for the other column, is not this delivery.
  r = mon({ receiptsFile: receipts({ 'threads:1:schedule': { ...good('threads', 't1'), contentHash: 'f'.repeat(64) }, 'instagram:2:results': good('instagram', 'i1') }) });
  assert.deepEqual(r.missing, [{ platform: 'threads', reason: 'RECEIPT_IS_ANOTHER_VERSION', id: 't1' }, { platform: 'instagram', reason: 'NO_RECEIPT' }]);
  // No receipts file (cache miss) or a corrupt one: never assumed delivered.
  for (const receiptsFile of [path.join(site, 'absent.json'), (() => { const f = path.join(site, 'bad.json'); fs.writeFileSync(f, '{'); return f; })()]) {
    r = mon({ receiptsFile });
    assert.equal(r.status, 'MISSING');
    assert.deepEqual(r.missing.map(m => m.reason), ['RECEIPTS_UNAVAILABLE', 'RECEIPTS_UNAVAILABLE']);
  }
  // A day without games (no file for that slate, nothing on the official schedule): normal skip.
  r = S.socialMonitor({ taskTime: '2026-12-05T23:00:10Z', siteRoot: site, slateFor: noSlate, runs: [], receiptsFile: receipts({}) });
  assert.equal(r.status, 'SKIP_NO_GAMES');
  assert.deepEqual(r.missing, []);
  // Games on the official schedule but no social file: reported.
  r = S.socialMonitor({ taskTime: '2026-12-05T23:00:10Z', siteRoot: site, slateFor: () => [{ nbaGameId: 'x' }], runs: [], receiptsFile: receipts({}) });
  assert.equal(r.status, 'MISSING');
  assert.equal(r.missing[0].reason, 'SCHEDULE_FILE_MISSING');
  assert.equal(r.alertKey, 'mosport-daily-social-failure:2026-12-06:schedule');
  assert.throws(() => S.socialMonitor({ siteRoot: site }), /TASK_TIME_UNKNOWN/);
});

test('workflow: backup slot, 07:00 monitor and the switch', () => {
  const yaml = fs.readFileSync(path.join(__dirname, '../../.github/workflows/nba-daily-report.yml'), 'utf8');
  const slice = (from, to) => yaml.slice(yaml.indexOf('\n  ' + from + ':\n'), yaml.indexOf('\n  ' + to + ':\n'));
  const slot = slice('slot_check', 'report_alert');
  const gate = "if: github.event.schedule == '0 23 * * *' && vars.MOSPORT_DAILY_REPORT_ENABLED == 'all' && vars.MOSPORT_SOCIAL_ENABLED == 'on'";
  // The monitor runs only in its slot and only with scheduled posting switched on; with the switch off nothing is expected or reported.
  assert.equal(slot.split(gate).length - 1, 2);
  assert.ok(slot.includes('node scripts/nba-daily-social.js --monitor --run-created-at "$created"'));
  assert.ok(slot.includes('social_missing: ${{ steps.monitor.outputs.social_missing }}'));
  // The monitor is read-only: it restores the receipts cache but never saves it, has no secret and no publish call.
  assert.ok(slot.includes('uses: actions/cache/restore@v4'));
  assert.doesNotMatch(slot, /actions\/cache\/save|secrets\.|--correction|nba-daily-social\.js "\$\{args/);
  // Scheduled posting itself: both 今日賽程 slots and both 昨日賽果 slots are behind the two switches (off = no automatic post).
  const social = slice('social', 'social_alert');
  assert.ok(social.includes("vars.MOSPORT_DAILY_REPORT_ENABLED == 'all' && vars.MOSPORT_SOCIAL_ENABLED == 'on'"));
  assert.doesNotMatch(social.match(/if: >-\n([\s\S]*?)\n    runs-on/)[1], /0 23 \* \* \*/);
  // The alert job also runs for the monitor, with the monitor's task key.
  const alert = slice('social_alert', 'token_check');
  assert.ok(alert.includes("needs: [social, slot_check]"));
  assert.ok(alert.includes("(needs.social.result == 'failure' || needs.slot_check.outputs.social_missing != '')"));
});

/* ---------- DOT QA 2026-12-03 (PR #125, d93b2cd): the monitor must not displace the waiting backup ---------- */
/** The workflow's concurrency group for one event, evaluated from the YAML itself (the one expression form it uses). */
function concurrencyGroup(yaml, event) {
  const m = yaml.match(/\nconcurrency:\n  group: (.+)\n  cancel-in-progress: (true|false)\n/);
  assert.ok(m, 'workflow-level concurrency');
  assert.equal(m[2], 'false');
  const expr = m[1].trim();
  if (!expr.startsWith('${{')) return expr; // a fixed group: every run shares it
  const e = expr.match(/^\$\{\{ github\.event_name == 'schedule' && github\.event\.schedule == '([^']+)' && '([^']+)' \|\| '([^']+)' \}\}$/);
  assert.ok(e, 'unexpected concurrency expression: ' + expr);
  return event.name === 'schedule' && event.schedule === e[1] ? e[2] : e[3];
}
/**
 * GitHub's documented queue rule for a concurrency group without `queue` and with cancel-in-progress: false:
 * one run executes, at most one waits, and a newly queued run cancels the one that was waiting.
 * This is a model of that rule, not GitHub itself.
 */
function queueModel(groupOf) {
  const groups = new Map();
  const cancelled = [], order = [];
  const g = name => { if (!groups.has(name)) groups.set(name, { running: null, pending: null }); return groups.get(name); };
  return {
    arrive(run) {
      const q = g(groupOf(run));
      if (!q.running) { q.running = run; order.push(run.id); return; }
      if (q.pending) cancelled.push(q.pending.id);
      q.pending = run;
    },
    finish(id) {
      for (const q of groups.values()) if (q.running && q.running.id === id) {
        q.running = q.pending; q.pending = null;
        if (q.running) order.push(q.running.id);
      }
    },
    running: () => [...groups.values()].map(q => q.running && q.running.id).filter(Boolean),
    cancelled, order
  };
}

test('queue timing: primary still running, backup waiting, monitor arrives: the backup is not cancelled and still runs', () => {
  const yaml = fs.readFileSync(path.join(__dirname, '../../.github/workflows/nba-daily-report.yml'), 'utf8');
  const sched = (id, schedule) => ({ id, name: 'schedule', schedule });
  const primary = sched('primary', S.SCHEDULE_CRONS.primary), backup = sched('backup', S.SCHEDULE_CRONS.backup), monitor = sched('monitor', S.SCHEDULE_CRONS.monitor);
  const groupOf = run => concurrencyGroup(yaml, run);
  // The monitor has its own group; every posting or writing run shares the other one.
  assert.equal(groupOf(monitor), 'mosport-nba-daily-monitor');
  for (const run of [primary, backup, sched('results', '30 9 * * *'), sched('results-retry', '52 9 * * *'), sched('report', '30 8 * * *'), sched('report-retry', '57 8 * * *'),
    { id: 'manual', name: 'workflow_dispatch', schedule: '' }]) assert.equal(groupOf(run), 'mosport-nba-daily-report', run.id);

  // DOT's sequence: 06:15 primary starts late and is still running at 07:00; 06:40 backup waits; 07:00 monitor is queued.
  let q = queueModel(groupOf);
  q.arrive(primary);
  q.arrive(backup);
  q.arrive(monitor);
  assert.deepEqual(q.cancelled, []);
  // The monitor runs beside the primary (it is read-only); the two posting runs are never in flight together.
  assert.deepEqual(q.running().sort(), ['monitor', 'primary']);
  q.finish('primary');
  assert.deepEqual(q.running().sort(), ['backup', 'monitor']);
  assert.deepEqual(q.order, ['primary', 'monitor', 'backup']);
  q.finish('monitor');
  q.finish('backup');
  assert.deepEqual(q.cancelled, []);

  // The same sequence with the earlier single shared group (d93b2cd) cancels the backup: the model has teeth.
  const old = queueModel(() => 'mosport-nba-daily-report');
  old.arrive(primary);
  old.arrive(backup);
  old.arrive(monitor);
  assert.deepEqual(old.cancelled, ['backup']);

  // Mutual exclusion of the posting runs is unchanged: primary and backup are serial in every order of arrival.
  q = queueModel(groupOf);
  q.arrive(backup);
  q.arrive(primary);
  assert.deepEqual(q.running(), ['backup']);
  // Still true, and documented: a THIRD run in the posting group (e.g. a manual dispatch) replaces a waiting one.
  q = queueModel(groupOf);
  q.arrive(primary);
  q.arrive(backup);
  q.arrive({ id: 'manual', name: 'workflow_dispatch', schedule: '' });
  assert.deepEqual(q.cancelled, ['backup']);
  // Between 06:15 and 07:00 Taipei no other schedule of this workflow can be that third run.
  const crons = [...yaml.matchAll(/^\s+- cron: '([^']+)'/gm)].map(m => m[1]);
  assert.deepEqual(crons.filter(c => / 22 | 23 /.test(' ' + c.split(' ')[1] + ' ')), ['15 22 * * *', '40 22 * * *', '0 23 * * *']);
});

test('monitor beside a running slot: a posting slot that has not finished is named, and missing receipts are still reported', t => {
  const site = fs.mkdtempSync(path.join(os.tmpdir(), 'social-monitor-run-'));
  t.after(() => fs.rmSync(site, { recursive: true, force: true }));
  fs.mkdirSync(path.join(site, 'data/social'), { recursive: true });
  const real = JSON.parse(fs.readFileSync(path.join(__dirname, '../../site/data/social/2026-12-01.json'), 'utf8'));
  fs.writeFileSync(path.join(site, 'data/social/2026-12-01.json'), JSON.stringify(real));
  const receiptsFile = path.join(site, 'r.json');
  fs.writeFileSync(receiptsFile, JSON.stringify({ days: {} }));
  const r = S.socialMonitor({ taskTime: '2026-12-02T23:00:20Z', siteRoot: site, slateFor: () => [], receiptsFile, runs: [
    { databaseId: 11, displayTitle: 'NBA schedule: 15 22 * * *', createdAt: '2026-12-02T22:50:00Z', status: 'in_progress' },
    { databaseId: 12, displayTitle: 'NBA schedule: 40 22 * * *', createdAt: '2026-12-02T22:52:00Z', status: 'queued' }
  ] });
  assert.equal(r.status, 'MISSING');
  assert.deepEqual(r.slotsInProgress, ['primary', 'backup']);
  assert.equal(r.runs.backup.status, 'queued');
  assert.deepEqual(r.missing.map(m => m.reason), ['NO_RECEIPT', 'NO_RECEIPT']);
  const done = S.socialMonitor({ taskTime: '2026-12-02T23:00:20Z', siteRoot: site, slateFor: () => [], receiptsFile, runs: [
    { databaseId: 11, displayTitle: 'NBA schedule: 15 22 * * *', createdAt: '2026-12-02T22:17:00Z', status: 'completed', conclusion: 'failure' }] });
  assert.deepEqual(done.slotsInProgress, []);
  assert.equal(done.runs.primary.conclusion, 'failure');
  // The monitor never posts and never writes the receipts file, so running beside a posting slot cannot double post.
  assert.equal(fs.readFileSync(receiptsFile, 'utf8'), JSON.stringify({ days: {} }));
});

/* ---------- DOT QA 2026-12-03 (PR #125, 466a627): publisher alert and monitor alert must not both write one key ---------- */
/** A shared alert issue behind a fake `gh`; `onView` lets a test interleave another writer between view and comment. */
function alertIssue({ title = 'NBA 每日日報：需要處理', exists = true, failStep = null } = {}) {
  const state = { number: 124, body: exists ? 'opened earlier' : null, comments: [], writes: [] };
  const gh = hooks => args => {
    const step = args[1];
    if (failStep === step) throw new Error('HTTP 403');
    if (step === 'list') return JSON.stringify(state.body === null ? [] : [{ number: state.number, title }]);
    if (step === 'view') {
      const snapshot = JSON.stringify({ body: state.body, comments: state.comments.map(b => ({ body: b })) });
      if (hooks && hooks.afterView) { const h = hooks.afterView; hooks.afterView = null; h(); }
      return snapshot;
    }
    const text = args[args.indexOf('--body') + 1];
    if (step === 'create') { state.body = text; state.writes.push('create'); return 'https://github.com/o/r/issues/124\n'; }
    if (step === 'comment') { state.comments.push(text); state.writes.push('comment'); return ''; }
    throw new Error('UNEXPECTED ' + step);
  };
  const count = key => [state.body || '', ...state.comments].filter(b => b.includes('<!-- ' + key + ' -->')).length;
  return { state, gh, count, title };
}
const alertBody = (key, who) => who + '\n<!-- ' + key + ' -->\n';

test('alert writers interleaved: unserialised they both write one key (the DOT case); in the job\'s group exactly one entry is written', () => {
  const key = 'mosport-daily-social-failure:2026-12-03:schedule';
  const other = 'mosport-daily-social-failure:2026-12-03:results';
  // 1) The race, reproduced: the monitor reads the issue (no key yet); before it comments, the publisher's alert
  //    reads and comments; then the monitor comments too. Two entries for one key.
  let issue = alertIssue();
  const publisher = () => Alert.upsertAlert({ title: issue.title, key, body: alertBody(key, 'publisher'), gh: issue.gh() });
  const racing = Alert.upsertAlert({ title: issue.title, key, body: alertBody(key, 'monitor'), gh: issue.gh({ afterView: publisher }) });
  assert.equal(racing.outcome, 'COMMENTED');
  assert.equal(issue.count(key), 2);

  // 2) The fix is in the workflow: both writers run the job `social_alert`, which is in one concurrency group,
  //    so the second starts only after the first has finished. Take the group from the workflow and run the same
  //    two writers through that queue.
  const yaml = fs.readFileSync(path.join(__dirname, '../../.github/workflows/nba-daily-report.yml'), 'utf8');
  const job = yaml.slice(yaml.indexOf('\n  social_alert:\n'), yaml.indexOf('\n  token_check:\n'));
  const m = job.match(/\n    concurrency:\n      group: ([^\n]+)\n      cancel-in-progress: false\n/);
  assert.ok(m, 'social_alert must have a job-level concurrency group');
  assert.equal(m[1], 'mosport-nba-daily-social-alert');
  assert.doesNotMatch(m[1], /\$\{\{/); // one fixed group for every run: publisher and monitor share it
  /** A job group as GitHub runs it: one job at a time, the next starts when the running one has finished. */
  const serial = () => {
    const waiting = [];
    let busy = false;
    const pump = () => { while (!busy && waiting.length) { busy = true; try { waiting.shift()(); } finally { busy = false; } } };
    return job => { waiting.push(job); pump(); };
  };
  for (const order of [['monitor', 'publisher'], ['publisher', 'monitor']]) {
    issue = alertIssue();
    const enqueue = serial();
    const results = {};
    const writer = who => () => { results[who] = Alert.upsertAlert({ title: issue.title, key, body: alertBody(key, who), gh: issue.gh() }).outcome; };
    // The second writer arrives while the first is between view and comment: it is queued, not run in between.
    enqueue(() => {
      results[order[0]] = Alert.upsertAlert({ title: issue.title, key, body: alertBody(key, order[0]),
        gh: issue.gh({ afterView: () => enqueue(writer(order[1])) }) }).outcome;
    });
    assert.deepEqual(results, { [order[0]]: 'COMMENTED', [order[1]]: 'EXISTS' }, order.join(' then '));
    assert.equal(issue.count(key), 1, order.join(' then '));
    assert.deepEqual(issue.state.writes, ['comment']);
  }
  // Different keys (another column the same day): one entry each, also when they arrive together.
  issue = alertIssue();
  let enqueue = serial();
  enqueue(() => Alert.upsertAlert({ title: issue.title, key, body: alertBody(key, 'monitor'),
    gh: issue.gh({ afterView: () => enqueue(() => Alert.upsertAlert({ title: issue.title, key: other, body: alertBody(other, 'publisher'), gh: issue.gh() })) }) }));
  assert.equal(issue.count(key), 1);
  assert.equal(issue.count(other), 1);
  // No alert issue yet: the first creates it, the second finds its key on the new issue; still one entry.
  issue = alertIssue({ exists: false });
  enqueue = serial();
  const out = [];
  for (const who of ['publisher', 'monitor']) enqueue(() => out.push(Alert.upsertAlert({ title: issue.title, key, body: alertBody(key, who), gh: issue.gh() }).outcome));
  assert.deepEqual(out, ['CREATED', 'EXISTS']);
  assert.equal(issue.count(key), 1);
  // An API failure is still a failure for the writer it happens to, and does not stop the next writer.
  for (const failStep of ['list', 'view', 'comment']) {
    issue = alertIssue({ failStep });
    assert.throws(() => Alert.upsertAlert({ title: issue.title, key, body: alertBody(key, 'monitor'), gh: issue.gh() }), new RegExp('ALERT_API_FAILED: ' + failStep));
    assert.equal(issue.count(key), 0);
  }
  issue = alertIssue();
  enqueue = serial();
  const seen = [];
  const failing = alertIssue({ failStep: 'comment' });
  enqueue(() => { try { Alert.upsertAlert({ title: issue.title, key, body: alertBody(key, 'monitor'), gh: failing.gh() }); } catch (e) { seen.push(e.message); } });
  enqueue(() => seen.push(Alert.upsertAlert({ title: issue.title, key, body: alertBody(key, 'publisher'), gh: issue.gh() }).outcome));
  assert.deepEqual(seen, ['ALERT_API_FAILED: comment', 'COMMENTED']);
  assert.equal(issue.count(key), 1);
});

test('the alert lock does not bring back the queue race: the monitor never waits in the posting group, and no alert job is cancelled', () => {
  const yaml = fs.readFileSync(path.join(__dirname, '../../.github/workflows/nba-daily-report.yml'), 'utf8');
  const sched = (id, schedule) => ({ id, name: 'schedule', schedule });
  const primary = sched('primary', S.SCHEDULE_CRONS.primary), backup = sched('backup', S.SCHEDULE_CRONS.backup), monitor = sched('monitor', S.SCHEDULE_CRONS.monitor);
  // Run level: unchanged from the previous fix. Primary running, backup waiting, monitor arrives: nothing is cancelled.
  const runs = queueModel(run => concurrencyGroup(yaml, run));
  runs.arrive(primary);
  runs.arrive(backup);
  runs.arrive(monitor);
  assert.deepEqual(runs.cancelled, []);
  assert.deepEqual(runs.running().sort(), ['monitor', 'primary']);
  // The alert group is job-level and used by social_alert only: no other job, and not the workflow, is in it.
  assert.equal(yaml.split('mosport-nba-daily-social-alert').length - 1, 1);
  const groupLines = yaml.split('\n').filter(l => /^\s+group: /.test(l));
  assert.equal(groupLines.length, 2);
  assert.equal(groupLines.filter(l => l.trim() === 'group: mosport-nba-daily-social-alert').length, 1);
  // Job level: an alert job exists only inside a running run, and each workflow-level group runs one run at a
  // time, so at most one alert job per workflow-level group can be alive: two contenders in total.
  const workflowGroups = new Set([primary, backup, monitor, sched('results', '30 9 * * *'), sched('report', '30 8 * * *'), { id: 'manual', name: 'workflow_dispatch', schedule: '' }]
    .map(run => concurrencyGroup(yaml, run)));
  assert.equal(workflowGroups.size, 2);
  const alerts = queueModel(() => 'mosport-nba-daily-social-alert');
  alerts.arrive({ id: 'alert-of-primary' });
  alerts.arrive({ id: 'alert-of-monitor' });
  assert.deepEqual(alerts.cancelled, []);
  alerts.finish('alert-of-primary');
  assert.deepEqual(alerts.running(), ['alert-of-monitor']);
  // The backup's alert job can only arrive after the primary's run (its alert job included) has ended.
  alerts.arrive({ id: 'alert-of-backup' });
  assert.deepEqual(alerts.cancelled, []);
  // Why the count matters: a third simultaneous contender would cancel the waiting one. The two-group bound above is what rules it out.
  const three = queueModel(() => 'g');
  three.arrive({ id: 'a' });
  three.arrive({ id: 'b' });
  three.arrive({ id: 'c' });
  assert.deepEqual(three.cancelled, ['b']);
});

/* ---------- dedupe across the language change (independent QA on PR #126, HEAD 9b3d886) ---------- */
/** The zh-TW document the generator wrote before 2026-12-03 for the same source: no `lang`, zh-TW title, marker and text. */
function zhDocFor(daily) {
  const doc = JSON.parse(JSON.stringify(socialFor(daily)));
  const zh = Social.planColumns(daily, 'zh-TW').columns;
  delete doc.lang;
  for (const k of Object.keys(doc.columns)) {
    Object.assign(doc.columns[k], { title: zh[k].title, marker: zh[k].marker, text: zh[k].text }, zh[k].counts);
  }
  assert.deepEqual(Social.validateDocument(doc), []);
  return doc;
}

for (const column of ['results', 'schedule']) {
  test('language change, ' + column + ': an earlier zh-TW post + the English file + lost receipts → nothing is posted again', async t => {
    const zh = zhDocFor(report), en = social;
    assert.equal(en.lang, 'en');
    assert.notEqual(zh.columns[column].marker, en.columns[column].marker);
    assert.notEqual(S.columnContentHash(column, zh.columns[column]), S.columnContentHash(column, en.columns[column]));

    // 1. The platform already has the zh-TW post; there is no receipts file at all (cache miss); the file is English.
    const fx = correctionFixture(t, column);
    fx.posts.push({ id: 'zh1', text: zh.columns[column].text });
    assert.equal(fs.existsSync(fx.file), false);
    await assert.rejects(fx.run(), err => {
      const r = fx.state(err.result);
      assert.equal(r.state, 'OLD_POST_FOUND_VERSION_UNCONFIRMED');
      assert.equal(r.id, 'zh1');
      assert.equal(r.contentHash, null);
      assert.equal(r.versionConfirmed, false);
      return true;
    });
    assert.deepEqual(fx.posts.map(p => p.id), ['zh1']);
    // Not recorded as delivered either: no receipt claims the English version.
    const saved = fs.existsSync(fx.file) ? JSON.stringify(JSON.parse(fs.readFileSync(fx.file, 'utf8'))) : '';
    assert.equal(saved.includes(S.columnContentHash(column, en.columns[column])), false);
    // A rerun changes nothing.
    await assert.rejects(fx.run(), err => fx.state(err.result).state === 'OLD_POST_FOUND_VERSION_UNCONFIRMED');
    assert.equal(fx.posts.length, 1);
    // A typographic apostrophe or a correction heading on the old post does not hide it.
    const fx2 = correctionFixture(t, column);
    fx2.posts.push({ id: 'zh2', text: 'Correction [0123456789abcdef] · ' + zh.columns[column].text });
    await assert.rejects(fx2.run(), err => fx2.state(err.result).state === 'OLD_POST_FOUND_VERSION_UNCONFIRMED');
    assert.equal(fx2.posts.length, 1);

    // 2. Posted in zh-TW with a receipt, then the file becomes English: refused with the receipt, and still
    //    refused when the receipts are lost. The zh-TW receipt is not overwritten.
    const live = correctionFixture(t, column);
    live.setSocial(zh);
    assert.equal(live.state(await live.run()).state, 'PUBLISHED');
    assert.equal(live.posts[0].text, zh.columns[column].text);
    const key = 'threads:1:' + column;
    const receiptOf = () => Object.values(JSON.parse(fs.readFileSync(live.file, 'utf8')).days).map(d => d.accounts[key]).find(Boolean);
    const before = receiptOf();
    assert.equal(before.contentHash, S.columnContentHash(column, zh.columns[column]));
    live.setSocial(en);
    await assert.rejects(live.run(), err => {
      const r = live.state(err.result);
      return r.state === 'OLD_POST_FOUND_VERSION_UNCONFIRMED' && r.detail === 'RECEIPT_IS_ANOTHER_VERSION';
    });
    assert.deepEqual(receiptOf(), before);
    fs.rmSync(live.file);
    await assert.rejects(live.run(), err => live.state(err.result).state === 'OLD_POST_FOUND_VERSION_UNCONFIRMED');
    assert.equal(live.posts.length, 1);
    // The zh-TW file itself is still recognised as delivered after a cache miss (strict whole-text match).
    live.setSocial(zh);
    assert.equal(live.state(await live.run()).state, 'ALREADY_POSTED');
    assert.equal(live.posts.length, 1);

    // 3. The reverse: an English post is found from a zh-TW file. Same rule.
    const rev = correctionFixture(t, column);
    rev.posts.push({ id: 'en1', text: en.columns[column].text });
    rev.setSocial(zh);
    await assert.rejects(rev.run(), err => rev.state(err.result).state === 'OLD_POST_FOUND_VERSION_UNCONFIRMED');
    assert.equal(rev.posts.length, 1);

    // 4. Still column + day only: the other column's zh-TW post, or this column's zh-TW post of another day, does not block.
    const other = column === 'results' ? 'schedule' : 'results';
    const free = correctionFixture(t, column);
    free.posts.push({ id: 'o1', text: zh.columns[other].text });
    free.posts.push({ id: 'o2', text: zh.columns[column].text.replace(/\d{4}-\d{2}-\d{2}/, '2026-11-01') });
    assert.equal(free.state(await free.run()).state, 'PUBLISHED');
    assert.equal(free.posts[0].text, en.columns[column].text);
    assert.equal(free.posts.length, 3);
    // Same language, same text, lost receipts: recognised by the whole text, as before.
    fs.rmSync(free.file);
    assert.equal(free.state(await free.run()).state, 'ALREADY_POSTED');
    assert.equal(free.posts.length, 3);
  });
}

for (const column of ['results', 'schedule']) {
  test('language change, ' + column + ': a zh-TW post that is still pending keeps its receipt byte for byte when the file is English; 0 POST', async t => {
    const zh = zhDocFor(report), en = social;
    const fx = correctionFixture(t, column);
    const key = 'threads:1:' + column;
    // Any unaccepted difference makes the post pending (Threads' own "#" rewrite no longer does, Founder 2026-12-03 18:42).
    const stripTag = text => text.replace('www.mosport.app', 'ww.mosport.app');
    const receipt = () => Object.values(JSON.parse(fs.readFileSync(fx.file, 'utf8')).days).map(d => d.accounts[key]).find(Boolean);

    // The zh-TW column is published; the platform returns it with one character missing → pending.
    fx.setSocial(zh);
    fx.mutateReadback(stripTag);
    await assert.rejects(fx.run(), err => fx.state(err.result).state === 'PUBLISHED_TEXT_MISMATCH');
    assert.equal(fx.posts.length, 1);
    const sent = fx.postCalls();
    assert.equal(sent, 2); // one container + one publish
    const original = receipt();
    const originalBytes = fs.readFileSync(fx.file);
    const zhSha = sha(Buffer.from(zh.columns[column].text, 'utf8'));
    assert.equal(original.readbackPending, true);
    assert.equal(original.contentHash, S.columnContentHash(column, zh.columns[column]));
    assert.equal(original.expectedTextSha256, zhSha);
    assert.equal(original.readbackDiff.kind, 'MISSING');
    assert.deepEqual(original.readbackDiff.expectedRun, ['U+0077']);
    assert.equal(original.rawReadbackSha256, sha(Buffer.from(stripTag(zh.columns[column].text), 'utf8')));

    // The file becomes English. Every later run leaves the receipt file exactly as it was and posts nothing,
    // with or without the correction flag, whatever the platform returns now.
    fx.setSocial(en);
    const enSha = sha(Buffer.from(en.columns[column].text, 'utf8'));
    for (const opts of [{}, {}, { correction: true }]) {
      for (const mutate of [stripTag, null]) {
        fx.mutateReadback(mutate);
        await assert.rejects(fx.run(opts), err => {
          const r = fx.state(err.result);
          assert.equal(r.state, 'OLD_POST_FOUND_VERSION_UNCONFIRMED');
          assert.equal(r.detail, 'PENDING_RECEIPT_IS_ANOTHER_VERSION');
          assert.equal(r.id, original.id);
          assert.equal(r.receiptVersion, original.contentHash);
          assert.equal(r.contentHash, null);
          return true;
        });
        assert.ok(fs.readFileSync(fx.file).equals(originalBytes));
      }
    }
    assert.equal(fs.readFileSync(fx.file, 'utf8').includes(enSha), false);
    assert.equal(fx.postCalls(), sent);
    assert.equal(fx.posts.length, 1);

    // Back on the version that was sent, the receipt is still checked against that version: still pending
    // with the same expected hash while the platform's text differs, confirmed once it matches. Still 0 POST.
    fx.setSocial(zh);
    fx.mutateReadback(stripTag);
    await assert.rejects(fx.run(), err => fx.state(err.result).state === 'PUBLISHED_TEXT_MISMATCH');
    assert.equal(receipt().expectedTextSha256, zhSha);
    assert.deepEqual(receipt().readbackDiff.expectedRun, ['U+0077']);
    fx.mutateReadback(null);
    assert.equal(fx.state(await fx.run()).state, 'ALREADY_POSTED');
    const confirmed = receipt();
    assert.equal(confirmed.readbackPending, false);
    assert.equal(confirmed.textSha256, zhSha);
    assert.equal(confirmed.contentHash, original.contentHash);
    assert.equal(fx.postCalls(), sent);
  });
}

/* ---------- Founder decision 2026-12-03 18:42: the Threads readback accepts Threads' own hashtag rewrite ---------- */
// The text sent on 2026-12-03 (run 47087082473, column results) and what Threads returned for it. The log holds
// no readback body, only its hashes and the difference (index 224, one U+0023 missing, next code point U+004E);
// the sent text with that one "#" removed hashes to the recorded rawReadbackSha256, so this is the exact readback.
const SENT_2026_12_03 = "MOSPORT Last Night's Results · ET 2026-12-02\nET Dec 2: 11 finals (Official NBA results, cross-checked with ESPN)\n" +
  'Grizzlies 89–97 Pistons\nNuggets 103–119 76ers\nHornets 99–105 Celtics\n8 more finals on the card\nwww.mosport.app\n#NBA #MOSPORT';
const READBACK_2026_12_03 = SENT_2026_12_03.replace('#NBA #MOSPORT', 'NBA #MOSPORT');
const strSha = text => sha(Buffer.from(text, 'utf8'));

test("Threads hashtag rewrite: today's actual readback is this version; anything else is still a mismatch", () => {
  assert.equal(strSha(SENT_2026_12_03), 'de08c9de26c4a7012c8a03459074b003552711b7024508e6c696b1f6a7ecb8bb');       // expectedTextSha256 of the run
  assert.equal(strSha(READBACK_2026_12_03), '6415fe39f4c85f74b56377005a86ab5c1ef65b3e0ff96ef8ac10656fca491a7c');   // rawReadbackSha256 of the run
  assert.deepEqual(S.textDiff(SENT_2026_12_03, READBACK_2026_12_03).index, 224);
  const R = S.threadsTagRewrite;
  assert.deepEqual(R(SENT_2026_12_03, READBACK_2026_12_03), [224]);
  assert.deepEqual(R(SENT_2026_12_03, SENT_2026_12_03), []);
  assert.deepEqual(R(SENT_2026_12_03, SENT_2026_12_03.replace('#NBA #MOSPORT', 'NBA MOSPORT')), [224, 229]);   // both tags rewritten
  // Still a mismatch: a score, a name, a missing line, a missing link, extra text, a tag's own letters.
  for (const other of [
    READBACK_2026_12_03.replace('89–97', '89–98'), READBACK_2026_12_03.replace('Pistons', 'Piston'),
    READBACK_2026_12_03.replace('8 more finals on the card\n', ''), READBACK_2026_12_03.replace('www.mosport.app\n', ''),
    READBACK_2026_12_03 + ' ', READBACK_2026_12_03 + '\nmore', READBACK_2026_12_03.replace('NBA #', 'NB #'),
    READBACK_2026_12_03.replace('#MOSPORT', '# MOSPORT'), SENT_2026_12_03.replace('#NBA #MOSPORT', ''), SENT_2026_12_03.replace('#NBA ', '')
  ]) assert.equal(R(SENT_2026_12_03, other), null, JSON.stringify(other.slice(-40)));
  // Only the "#" that opens a hashtag may be absent: not a "#" inside a word, before a space or at the end.
  assert.equal(R('Game #1 a#b', 'Game 1 ab'), null);
  assert.deepEqual(R('Game #1 a#b', 'Game 1 a#b'), [5]);
  assert.equal(R('No. # 7', 'No.  7'), null);
  assert.equal(R('end #', 'end '), null);
  assert.deepEqual(R('#NBA', 'NBA'), [0]);
  assert.deepEqual(R('看 #籃球', '看 籃球'), [2]);
});

test('Threads returns the post without the "#" of its first hashtag: delivered with the rewrite on the receipt; Instagram stays exact', async t => {
  assert.match(resultsText, /\n#NBA #MOSPORT$/);
  const rewritten = resultsText.replace('#NBA', 'NBA');
  const file = tmpReceipts(t);
  const fake = platformFake({ readback: { threads: text => text.replace('#NBA', 'NBA') } });
  const out = await runAt({ column: 'results', fetch: fake.fetch, env: bothEnv(file) });
  const c = out.columns.results;
  assert.equal(out.reason, 'OK');
  assert.equal(c.threads.state, 'PUBLISHED');
  assert.deepEqual(c.threads.readbackRewrite, { rule: 'THREADS_HASHTAG_TO_TOPIC_TAG', removedHashAt: [Array.from(resultsText).indexOf('#')] });
  assert.equal(c.threads.textSha256, strSha(resultsText));            // the text that was sent
  assert.equal(c.threads.readbackTextSha256, strSha(rewritten));      // what Threads returned
  assert.equal(c.threads.readbackPending, false);
  assert.equal(c.instagram.readbackRewrite, undefined);
  assert.deepEqual(c.delivered, ['threads', 'instagram']);
  assert.equal(c.version.identicalOnPlatforms, true);
  assert.deepEqual(fake.sent.threads.map(b => b.text), [resultsText]);   // the sent text itself is unchanged
  const saved = JSON.parse(fs.readFileSync(file, 'utf8')).days['2026-11-29'].accounts['threads:1:results'];
  assert.equal(saved.readbackPending, false);
  assert.equal(saved.readbackRewrite.rule, 'THREADS_HASHTAG_TO_TOPIC_TAG');
  // Rerun, and a run after the receipts are lost (the live post is found by its text): no second post.
  const again = await runAt({ column: 'results', fetch: fake.fetch, env: bothEnv(file) });
  assert.equal(again.columns.results.threads.state, 'ALREADY_POSTED');
  const live = platformFake({ threads: fake.timelines.threads.map(p => ({ ...p, text: rewritten })), instagram: fake.timelines.instagram });
  const lost = await runAt({ column: 'results', fetch: live.fetch, env: bothEnv(tmpReceipts(t)) });
  assert.equal(lost.columns.results.threads.state, 'ALREADY_POSTED');
  assert.equal(lost.columns.results.threads.textSha256, strSha(resultsText));
  assert.deepEqual(lost.columns.results.threads.readbackRewrite, c.threads.readbackRewrite);   // the rebuilt receipt names the rule too
  assert.equal(lost.columns.results.instagram.readbackRewrite, undefined);
  assert.equal(fake.sent.threads.length + live.sent.threads.length, 1);
  assert.equal(fake.sent.instagram.length + live.sent.instagram.length, 1);

  // The same rewrite on Instagram is not accepted.
  const ig = platformFake({ readback: { instagram: caption => caption.replace('#NBA', 'NBA') } });
  await assert.rejects(runAt({ column: 'results', fetch: ig.fetch, env: bothEnv(tmpReceipts(t)) }), err => {
    assert.equal(err.result.columns.results.instagram.error, 'POST_READBACK_TEXT_MISMATCH');
    assert.deepEqual(err.result.errors, ['results:instagram:POST_READBACK_TEXT_MISMATCH']);
    return true;
  });
  // The rewrite together with any other change is a Threads mismatch, and no rewrite is recorded as accepted.
  const both = platformFake({ readback: { threads: text => text.replace('#NBA', 'NBA').replace('112', '110') } });
  await assert.rejects(runAt({ column: 'results', fetch: both.fetch, env: bothEnv(tmpReceipts(t)) }), err => {
    assert.equal(err.result.columns.results.threads.state, 'PUBLISHED_TEXT_MISMATCH');
    assert.equal(err.result.columns.results.threads.readbackRewrite, undefined);
    assert.equal(err.result.columns.results.threads.textSha256, undefined);
    return true;
  });
});

test("today's case: a Threads post left pending by the old exact comparison is confirmed on the next run, without posting again", async t => {
  const file = tmpReceipts(t);
  const opts = { readback: { threads: text => text.replace('#NBA', 'NBA').replace('112', '110') } };
  const fake = platformFake(opts);
  await assert.rejects(runAt({ column: 'results', fetch: fake.fetch, env: bothEnv(file) }));
  const pending = JSON.parse(fs.readFileSync(file, 'utf8')).days['2026-11-29'].accounts['threads:1:results'];
  assert.equal(pending.readbackPending, true);
  assert.ok(pending.readbackDiff);
  // The post on Threads is this version with only the "#" removed (what the 2026-12-03 receipt recorded).
  opts.readback.threads = text => text.replace('#NBA', 'NBA');
  const out = await runAt({ column: 'results', fetch: fake.fetch, env: bothEnv(file) });
  const th = out.columns.results.threads;
  assert.equal(out.reason, 'OK');
  assert.equal(th.state, 'ALREADY_POSTED');
  assert.equal(th.id, pending.id);
  assert.equal(th.readbackPending, false);
  assert.equal(th.readbackDiff, undefined);
  assert.equal(th.readbackRewrite.rule, 'THREADS_HASHTAG_TO_TOPIC_TAG');
  assert.equal(fake.sent.threads.length, 1);
  assert.equal(fake.sent.instagram.length, 1);
});

// The Instagram caption sent on 2026-12-06 18:11 Taipei (run 47637064694) and what the Graph API returned for it.
const IG_SENT_2026_12_06 = "🏁 MOSPORT Last Night's Results｜ET 12/5\n\n🏀 Grizzlies 102–88 Trail Blazers\n📝 Quarter 2: MEM 32, POR 19.\n\n" +
  '🔗 Link in bio → @mosport.app\n📲 https://www.mosport.app\n\n#NBA #MOSPORT #NBAResults #BigMemphis #RipCity @memgrizz @trailblazers';
const IG_READBACK_2026_12_06 = IG_SENT_2026_12_06.replace('@mosport.app', 'mosport.app').replace('@memgrizz', 'memgrizz').replace('@trailblazers', 'trailblazers');
const noAt = text => text.replace(/(^|\s)@(?=[A-Za-z0-9_.])/g, '$1');

test("Instagram mention readback: tonight's actual readback is this version; anything else is still a mismatch", () => {
  // The two hashes are the run's own: expectedTextSha256 and rawReadbackSha256 of the mismatch it reported.
  assert.equal(strSha(IG_SENT_2026_12_06), '86f7f38f2fddd880d4f50450c06ab53dc73ede074b5d40939d2e89697c672efa');
  assert.equal(strSha(IG_READBACK_2026_12_06), '389ef86226cfb092fc6037a73a9bb510484b5ff3b856bd5db369fc70b558a568');
  assert.equal(noAt(IG_SENT_2026_12_06), IG_READBACK_2026_12_06);
  // ...and its diff: line 6 column 17, 229 code points sent, 226 read back, "@" expected where "m" came back.
  const diff = S.textDiff(IG_SENT_2026_12_06, IG_READBACK_2026_12_06);
  assert.deepEqual([diff.index, diff.line, diff.column, diff.expectedLength, diff.readbackLength, diff.expectedCodePoint, diff.readbackCodePoint],
    [119, 6, 17, 229, 226, 'U+0040', 'U+006D']);
  // The 3 code points of difference are the three mentions: its own account and the two teams.
  const sent = Array.from(IG_SENT_2026_12_06), at = name => sent.join('').indexOf(name) - (IG_SENT_2026_12_06.slice(0, IG_SENT_2026_12_06.indexOf(name)).length - Array.from(IG_SENT_2026_12_06.slice(0, IG_SENT_2026_12_06.indexOf(name))).length);
  const R = S.instagramMentionRewrite;
  assert.deepEqual(R(IG_SENT_2026_12_06, IG_READBACK_2026_12_06), [at('@mosport.app'), at('@memgrizz'), at('@trailblazers')]);
  assert.equal(R(IG_SENT_2026_12_06, IG_READBACK_2026_12_06)[0], 119);
  assert.deepEqual(R(IG_SENT_2026_12_06, IG_SENT_2026_12_06), []);
  // Any of the mentions may come back with or without its "@".
  assert.deepEqual(R(IG_SENT_2026_12_06, IG_SENT_2026_12_06.replace('@mosport.app', 'mosport.app')), [119]);
  assert.equal(R(IG_SENT_2026_12_06, IG_SENT_2026_12_06.replace('@memgrizz', 'memgrizz')).length, 1);
  assert.equal(R(IG_SENT_2026_12_06, IG_SENT_2026_12_06.replace('@memgrizz', 'memgrizz').replace('@trailblazers', 'trailblazers')).length, 2);
  // Still a mismatch: a score, a name, a missing line, a missing link, extra text, a changed or missing account,
  // a missing hashtag "#", an "@" that was never sent.
  for (const other of [
    IG_READBACK_2026_12_06.replace('102–88', '102–89'), IG_READBACK_2026_12_06.replace('Grizzlies', 'Grizzlie'),
    IG_READBACK_2026_12_06.replace('📝 Quarter 2: MEM 32, POR 19.\n', ''), IG_READBACK_2026_12_06.replace('https://www.mosport.app', 'www.mosport.app'),
    IG_READBACK_2026_12_06 + ' ', IG_READBACK_2026_12_06 + '\nmore', IG_READBACK_2026_12_06.replace('memgrizz', 'memgrizzlies'),
    IG_READBACK_2026_12_06.replace(' mosport.app', ' mosport'), IG_READBACK_2026_12_06.replace(' trailblazers', ''),
    IG_READBACK_2026_12_06.replace('→ mosport.app', '→ '), IG_READBACK_2026_12_06.replace('#NBA', 'NBA'),
    IG_SENT_2026_12_06.replace('#RipCity', 'RipCity'), IG_SENT_2026_12_06.replace('Link in bio', '@Link in bio'),
    IG_SENT_2026_12_06.replace('@memgrizz', '@ memgrizz'), IG_SENT_2026_12_06.replace('@memgrizz ', '')
  ]) assert.equal(R(IG_SENT_2026_12_06, other), null, JSON.stringify(other.slice(-60)));
  // Only the "@" that opens a mention may be absent: not the "@" of a matchup, inside a word, or at the end.
  assert.equal(R('Celtics @ Pistons', 'Celtics  Pistons'), null);
  assert.equal(R('mail a@b.c', 'mail ab.c'), null);
  assert.equal(R('end @', 'end '), null);
  assert.equal(R('see @-x', 'see -x'), null);
  assert.deepEqual(R('@mosport.app', 'mosport.app'), [0]);
  assert.deepEqual(R('🕗 08:30 Celtics @ Pistons\n@celtics @DetroitPistons', '🕗 08:30 Celtics @ Pistons\nceltics DetroitPistons'), [26, 35]);
  // Each rule belongs to its platform.
  assert.equal(S.threadsTagRewrite(IG_SENT_2026_12_06, IG_READBACK_2026_12_06), null);
  assert.equal(R('#NBA @a', 'NBA @a'), null);
});

test('Instagram returns the caption without the "@" of its mentions: delivered with the rewrite on the receipt, found again without a second post; Threads stays exact on "@"', async t => {
  const archive = require('../../site/data/daily/2026-12-03.json');
  const daily = { ...archive, leagueDay: '2026-12-05', slate: [], finals: archive.slate.map(game => ({ ...game, awayScore: 112, homeScore: 108 })) };
  const doc = socialFor(daily), COMMIT = 'a'.repeat(40);
  const serve = url => {
    const name = new URL(url).pathname;
    if (name === '/data/daily/2026-12-05.json') return bufRes(Buffer.from(JSON.stringify(daily)));
    if (name === '/data/social/2026-12-05.json') return bufRes(Buffer.from(JSON.stringify(doc)));
    if (name === '/data/social/2026-12-05-results.jpg') return bufRes(jpegBuf);
    if (name === '/public-release-manifest.json') return bufRes(Buffer.from(JSON.stringify({ sourceCommit: COMMIT })));
    return null;
  };
  const tags = text => text.replace('#NBA', 'NBA');
  const run = (fake, env) => S.run({ leagueDay: '2026-12-05', column: 'results', checkoutCommit: COMMIT, liveWait: { tries: 1, ms: 0 },
    now: '2026-12-06T09:30:00Z', env, fetch: fake.fetch });
  const key = file => JSON.parse(fs.readFileSync(file, 'utf8')).days['2026-12-05'].accounts['instagram:2:results'];

  // What the Graph API did on 2026-12-06: every mention comes back without its "@".
  const file = tmpReceipts(t);
  const fake = platformFake({ site: serve, readback: { threads: tags, instagram: noAt } });
  const out = await run(fake, bothEnv(file));
  const ig = out.columns.results.instagram, caption = fake.sent.instagram[0].caption;
  assert.equal(out.reason, 'OK');
  assert.equal(ig.state, 'PUBLISHED');
  const mentions = [...caption.matchAll(/(^|\s)@(?=[A-Za-z0-9_.])/g)];
  assert.equal(mentions.length, 5);                                   // @mosport.app in the bio line and four teams
  assert.match(caption, /🔗 Link in bio → @mosport\.app\n/);
  assert.equal(ig.readbackRewrite.rule, 'INSTAGRAM_MENTION_WITHOUT_AT');
  assert.equal(ig.readbackRewrite.removedAtAt.length, 5);
  for (const index of ig.readbackRewrite.removedAtAt) assert.equal(Array.from(caption)[index], '@');
  assert.equal(ig.textSha256, strSha(caption));                       // the caption that was sent
  assert.equal(ig.readbackTextSha256, strSha(noAt(caption)));         // what Instagram returned
  assert.equal(ig.readbackPending, false);
  assert.equal(ig.readbackDiff, undefined);
  assert.deepEqual(out.columns.results.delivered, ['threads', 'instagram']);
  assert.equal(key(file).readbackRewrite.rule, 'INSTAGRAM_MENTION_WITHOUT_AT');
  // Rerun with the receipt, and a run after the receipts are lost (the live post is found by its caption): no second post.
  assert.equal((await run(fake, bothEnv(file))).columns.results.instagram.state, 'ALREADY_POSTED');
  const live = platformFake({ site: serve, readback: { threads: tags, instagram: noAt },
    threads: fake.timelines.threads, instagram: fake.timelines.instagram.map(p => ({ ...p, caption: noAt(p.caption) })) });
  const lostFile = tmpReceipts(t);
  const lost = (await run(live, bothEnv(lostFile))).columns.results.instagram;
  assert.equal(lost.state, 'ALREADY_POSTED');
  assert.equal(lost.textSha256, strSha(caption));
  // The receipt rebuilt from the timeline says how the live caption differs from the one sent, exactly as the
  // receipt of a confirmed readback does; and it is what is saved.
  assert.equal(lost.via, 'api');
  assert.deepEqual(lost.readbackRewrite, ig.readbackRewrite);
  assert.equal(lost.readbackTextSha256, strSha(noAt(caption)));
  assert.deepEqual(key(lostFile).readbackRewrite, { rule: 'INSTAGRAM_MENTION_WITHOUT_AT', removedAtAt: ig.readbackRewrite.removedAtAt });
  // A live caption that still has every "@" is an exact match: the rebuilt receipt carries no rewrite.
  const exactFile = tmpReceipts(t);
  const exact = platformFake({ site: serve, readback: { threads: tags, instagram: noAt }, threads: fake.timelines.threads, instagram: fake.timelines.instagram });
  const found = (await run(exact, bothEnv(exactFile))).columns.results.instagram;
  assert.deepEqual([found.state, found.via, found.readbackRewrite, key(exactFile).readbackRewrite], ['ALREADY_POSTED', 'api', undefined, undefined]);
  assert.equal(exact.sent.instagram.length, 0);
  assert.equal(fake.sent.instagram.length + live.sent.instagram.length, 1);
  assert.equal(fake.sent.threads.length + live.sent.threads.length, 1);

  // The rewrite together with any other change is a mismatch, and no rewrite is recorded as accepted.
  const both = platformFake({ site: serve, readback: { threads: tags, instagram: text => noAt(text).replace('112', '110') } });
  await assert.rejects(run(both, bothEnv(tmpReceipts(t))), err => {
    const c = err.result.columns.results.instagram;
    assert.deepEqual([c.state, c.error, c.readbackRewrite, c.textSha256], ['PUBLISHED_TEXT_MISMATCH', 'POST_READBACK_TEXT_MISMATCH', undefined, undefined]);
    return true;
  });
  // A changed account name is a mismatch.
  const renamed = platformFake({ site: serve, readback: { threads: tags, instagram: text => noAt(text).replace('mosport.app\n📲', 'mosport\n📲') } });
  await assert.rejects(run(renamed, bothEnv(tmpReceipts(t))), err => err.result.columns.results.instagram.error === 'POST_READBACK_TEXT_MISMATCH');
  // Threads is not given this rule: a Threads readback without the "@" of its mentions is a mismatch.
  const threads = platformFake({ site: serve, readback: { threads: text => noAt(tags(text)), instagram: noAt } });
  await assert.rejects(run(threads, bothEnv(tmpReceipts(t))), err => {
    assert.match(fake.sent.threads[0].text, / @\w/);
    assert.deepEqual(err.result.errors, ['results:threads:POST_READBACK_TEXT_MISMATCH']);
    assert.equal(err.result.columns.results.instagram.state, 'PUBLISHED');
    return true;
  });

  // Tonight's case: the post is on Instagram, the receipt was left pending by the exact comparison. The next
  // run reads it again, confirms it, and sends nothing.
  const pendingFile = tmpReceipts(t), opts = { site: serve, readback: { threads: tags, instagram: text => noAt(text) + ' x' } };
  const first = platformFake(opts);
  await assert.rejects(run(first, bothEnv(pendingFile)));
  const pending = key(pendingFile);
  assert.equal(pending.readbackPending, true);
  assert.ok(pending.readbackDiff && pending.id);
  opts.readback.instagram = noAt;
  const next = (await run(first, bothEnv(pendingFile))).columns.results.instagram;
  assert.deepEqual([next.state, next.id, next.readbackPending, next.readbackDiff, next.readbackRewrite.rule],
    ['ALREADY_POSTED', pending.id, false, undefined, 'INSTAGRAM_MENTION_WITHOUT_AT']);
  assert.equal(first.sent.instagram.length, 1);
  assert.equal(first.sent.threads.length, 1);
});

test('ET 12/5 cutover publishes per-platform root copy, exports X, and dedupes on timeline', async t => {
  // Mock finals exercise the real cutover dates/IDs. No platform calls or claims about actual scores.
  const archive = require('../../site/data/daily/2026-12-03.json');
  const daily = { ...archive, leagueDay: '2026-12-05', slate: [],
    finals: archive.slate.map(game => ({ ...game, awayScore: 112, homeScore: 108 })) };
  const doc = socialFor(daily);
  const serve = url => {
    const name = new URL(url).pathname;
    if (name === '/data/daily/2026-12-05.json') return bufRes(Buffer.from(JSON.stringify(daily)));
    if (name === '/data/social/2026-12-05.json') return bufRes(Buffer.from(JSON.stringify(doc)));
    if (name === '/data/social/2026-12-05-results.jpg') return bufRes(jpegBuf);
    if (name === '/public-release-manifest.json') { manifestReads++; return bufRes(Buffer.from(JSON.stringify({ sourceCommit: liveCommit }))); }
    return null;
  };
  const COMMIT = 'a'.repeat(40);
  let liveCommit = 'b'.repeat(40), manifestReads = 0;
  const fake = platformFake({ site: serve, readback: { threads: text => text.replace('#NBA', 'NBA') } });
  const run = env => S.run({ leagueDay: '2026-12-05', column: 'results', checkoutCommit: COMMIT, liveWait: { tries: 2, ms: 0 },
    now: '2026-12-06T09:30:00Z', env, fetch: fake.fetch });
  // The live site was built from another commit: the copy would quote analysis readers cannot see. Nothing is sent.
  await assert.rejects(run(bothEnv(tmpReceipts(t))), err => /^EMOJI_RESULTS_SOURCE_COMMIT_MISMATCH: live=bbbbbbbbbbbb checkout=aaaaaaaaaaaa$/.test(err.result.reason));
  assert.equal(fake.sent.instagram.length + fake.sent.threads.length, 0);
  assert.equal(manifestReads, 2); // a bounded wait, then refused
  liveCommit = COMMIT;
  const out = (await run(bothEnv(tmpReceipts(t)))).columns.results;
  assert.equal(out.instagram.state, 'PUBLISHED');
  assert.equal(out.threads.state, 'PUBLISHED');
  assert.match(fake.sent.instagram[0].caption, /^🏁 MOSPORT Last Night's Results｜ET 12\/5/);
  // The address is the full URL on both platforms; Instagram also points to the link in the bio.
  assert.match(fake.sent.instagram[0].caption, /\n\n🔗 Link in bio → @mosport\.app\n📲 https:\/\/www\.mosport\.app\n\n#NBA #MOSPORT /);
  assert.match(fake.sent.threads[0].text, /\n\n📲 https:\/\/www\.mosport\.app\n\n#NBA #MOSPORT @/);
  assert.doesNotMatch(fake.sent.threads[0].text, /Link in bio/);
  assert.match(fake.sent.threads[0].text, /#NBA/);
  // The engine has issued no official pick (NOT_ISSUED): what is actually sent carries no pick, hit/miss or picks total.
  for (const text of [fake.sent.instagram[0].caption, fake.sent.threads[0].text])
    assert.doesNotMatch(text, /🎯|✅|❌|🔥|[Pp]ick|HIT|MISS/);
  // Instagram carries its tags in the caption itself: at most 5 hashtags and the teams' accounts.
  const igTags = fake.sent.instagram[0].caption.split('\n').at(-1).split(' ');
  assert.deepEqual(igTags.filter(tag => tag.startsWith('#')).slice(0, 3), ['#NBA', '#MOSPORT', '#NBAResults']);
  assert.ok(igTags.filter(tag => tag.startsWith('#')).length <= 5);
  assert.equal(igTags.filter(tag => tag.startsWith('@')).length, 4);
  assert.notEqual(fake.sent.instagram[0].caption, fake.sent.threads[0].text);
  assert.equal(out.instagram.textSha256, sha(Buffer.from(fake.sent.instagram[0].caption)));
  assert.equal(out.threads.textSha256, sha(Buffer.from(fake.sent.threads[0].text)));
  assert.ok(out.x.parts.every(part => Social.xAutolinkLength(part.replace(/\bmosport\.app/g, 'www.mosport.app')) <= 280));
  assert.equal(fake.sent.x.length, 0);
  const again = (await run(bothEnv(tmpReceipts(t)))).columns.results;
  assert.equal(again.instagram.state, 'ALREADY_POSTED');
  assert.equal(again.threads.state, 'ALREADY_POSTED');
  assert.equal(fake.sent.instagram.length, 1);
  assert.equal(fake.sent.threads.length, 1);
});

test('copy by league day: ET 12/3 and 12/4 (already published) keep the legacy path; 12/5, 12/6 and 2027-01-01 use the new copy or refuse', async t => {
  assert.equal(S.EMOJI_RESULTS_FROM, '2026-12-05');
  const archive = require('../../site/data/daily/2026-12-03.json');
  const finals = archive.slate.map(game => ({ ...game, awayScore: 112, homeScore: 108 }));
  const ids = finals.map(game => game.nbaGameId);
  const report = leagueDay => ({ ...archive, leagueDay, slate: [], finals });
  const heading = { '2026-12-05': 'ET 12/5', '2026-12-06': 'ET 12/6', '2027-01-01': 'ET 1/1' };
  const LEGACY = ['2026-11-30', '2026-12-03', '2026-12-04'];
  // 「今日賽程」: the same days, decided on the report's slate.
  const slate = archive.slate, slateIds = slate.map(game => game.nbaGameId);
  const withSlate = leagueDay => ({ ...archive, leagueDay, finals: [], slate });

  // The decision itself. null = "not the new copy" = the legacy text of the social file is posted.
  for (const day of LEGACY) {
    assert.equal(S.resultsCutover('results', report(day), { games: ids }), null, day);
    assert.equal(S.resultsCutover('schedule', withSlate(day), { games: slateIds }), null, day);
  }
  for (const day of Object.keys(heading)) {
    const morning = S.resultsCutover('schedule', withSlate(day), { games: [...slateIds].reverse() });
    for (const text of [morning.instagram, morning.threads, morning.x.join('\n\n')]) {
      assert.ok(text.startsWith("📅 MOSPORT Today's Games｜Taipei ") || /^1\/\d+\n📅 MOSPORT Today's Games｜Taipei /.test(text), day);
      assert.equal(text.split('https://www.mosport.app').length - 1, 1, day);
    }
    assert.ok(morning.threads.length <= 500, day);
    for (const [name, rep, games] of [
      ['no slate', { ...withSlate(day), slate: [] }, slateIds],
      ['the column misses a game', withSlate(day), slateIds.slice(1)],
      ['the column names another game', withSlate(day), [slateIds[0], '0022609999']],
      ['the column has a game the slate does not', withSlate(day), [...slateIds, '0022609999']]])
      assert.throws(() => S.resultsCutover('schedule', rep, { games }), /^Error: EMOJI_SCHEDULE_NEED_EVERY_SLATE_GAME$/, day + ': ' + name);
    assert.equal(S.resultsCutover('focus', withSlate(day), { games: slateIds }), null);   // no other column is part of it
    const copy = S.resultsCutover('results', report(day), { games: [...ids].reverse() });
    assert.ok(copy.instagram.startsWith("🏁 MOSPORT Last Night's Results｜" + heading[day] + '\n'), day);
    assert.ok(copy.threads.startsWith("🏁 MOSPORT Last Night's Results｜" + heading[day] + '\n'), day);
    assert.ok(copy.threads.length <= 500, day);
    assert.deepEqual(copy.threads.match(/#\w+/g), ['#NBA', '#MOSPORT'], day);
    assert.ok(copy.x.length >= 1, day);
    // Not enough data on a new-copy day is a refusal (a throw), never null: null would post the legacy wording.
    for (const [name, rep, games] of [
      ['no finals', { ...report(day), finals: [] }, ids],
      ['no finals and an empty column', { ...report(day), finals: [] }, []],
      ['the column misses a final', report(day), ids.slice(1)],
      ['the column has no game', report(day), []],
      ['the column names another game', report(day), [ids[0], '0022609999']],
      ['the column has a game the report does not', report(day), [...ids, '0022609999']]])
      assert.throws(() => S.resultsCutover('results', rep, { games }), /^Error: EMOJI_RESULTS_NEED_EVERY_CONFIRMED_FINAL$/, day + ': ' + name);
  }

  // The same matrix through the publisher: what is actually sent, and that a refusal sends nothing at all.
  const COMMIT = 'a'.repeat(40);
  for (const day of ['2026-12-03', '2026-12-04', ...Object.keys(heading)]) {
    const daily = report(day), doc = socialFor(daily), legacy = doc.columns.results.text;
    let manifest = { status: 200, sourceCommit: 'b'.repeat(40) }, manifestReads = 0;
    const serve = url => {
      const name = new URL(url).pathname;
      if (name === '/data/daily/' + day + '.json') return bufRes(Buffer.from(JSON.stringify(daily)));
      if (name === '/data/social/' + day + '.json') return bufRes(Buffer.from(JSON.stringify(doc)));
      if (name === '/data/social/' + day + '-results.jpg') return bufRes(jpegBuf);
      if (name === '/public-release-manifest.json') {
        manifestReads++;
        return manifest.status === 200 ? bufRes(Buffer.from(JSON.stringify({ sourceCommit: manifest.sourceCommit }))) : bufRes(Buffer.from('not found'), 404);
      }
      return null;
    };
    const fake = platformFake({ site: serve, readback: { threads: text => text.replace('#NBA', 'NBA') } });
    const now = new Date(Date.parse(day + 'T09:30:00Z') + 86400000).toISOString();   // 17:30 Taipei the next day
    const run = () => S.run({ leagueDay: day, column: 'results', checkoutCommit: COMMIT, liveWait: { tries: 1, ms: 0 },
      now, env: bothEnv(tmpReceipts(t)), fetch: fake.fetch });
    const sentCount = () => fake.sent.instagram.length + fake.sent.threads.length;
    if (LEGACY.includes(day)) {
      // Legacy day (ET 12/4 was published in this wording on 12/5 and is never re-derived): the social file's own text, on both platforms; the live-commit check is not part of this path.
      const out = (await run()).columns.results;
      assert.deepEqual([out.instagram.state, out.threads.state], ['PUBLISHED', 'PUBLISHED']);
      assert.equal(fake.sent.instagram[0].caption, legacy);
      assert.equal(fake.sent.threads[0].text, legacy);
      assert.doesNotMatch(legacy, /🏁/);
      assert.equal(manifestReads, 0);
      continue;
    }
    // New-copy day, live site on another commit, then without a manifest: refused, and the legacy text is not sent instead.
    await assert.rejects(run(), err => /^EMOJI_RESULTS_SOURCE_COMMIT_MISMATCH/.test(err.result.reason), day);
    manifest = { status: 404 };
    await assert.rejects(run(), err => err.result.reason === 'EMOJI_RESULTS_LIVE_MANIFEST_HTTP_404', day);
    assert.equal(sentCount(), 0, day);
    manifest = { status: 200, sourceCommit: COMMIT };
    const out = (await run()).columns.results;
    assert.deepEqual([out.instagram.state, out.threads.state], ['PUBLISHED', 'PUBLISHED'], day);
    for (const text of [fake.sent.instagram[0].caption, fake.sent.threads[0].text]) {
      assert.ok(text.startsWith("🏁 MOSPORT Last Night's Results｜" + heading[day] + '\n'), day);
      assert.notEqual(text, legacy, day);
      assert.ok(!text.includes(legacy.split('\n')[0]), day);   // not even the legacy first line
    }
    assert.equal(sentCount(), 2, day);
  }
});

test('「今日賽程」 of ET 12/5 goes out in the new copy with a full URL; ET 12/4, already published, keeps its legacy text', async t => {
  const archive = require('../../site/data/daily/2026-12-03.json');
  const COMMIT = 'c'.repeat(40);
  for (const day of ['2026-12-04', '2026-12-05']) {
    const daily = { ...archive, leagueDay: day, slateDay: R.addEtDays(day, 1), finals: [],
      slate: archive.slate.map(game => ({ ...game, tipoff: new Date(Date.parse(game.tipoff) + (Date.parse(day) - Date.parse('2026-12-03'))).toISOString().replace('.000Z', 'Z') })) };
    const doc = socialFor(daily), legacy = doc.columns.schedule.text;
    let manifestReads = 0;
    const serve = url => {
      const name = new URL(url).pathname;
      if (name === '/data/daily/' + day + '.json') return bufRes(Buffer.from(JSON.stringify(daily)));
      if (name === '/data/social/' + day + '.json') return bufRes(Buffer.from(JSON.stringify(doc)));
      if (name === '/data/social/' + day + '-schedule.jpg') return bufRes(schedJpeg);
      if (name === '/public-release-manifest.json') { manifestReads++; return bufRes(Buffer.from(JSON.stringify({ sourceCommit: COMMIT }))); }
      return null;
    };
    const fake = platformFake({ site: serve, readback: { threads: text => text.replace('#NBA', 'NBA').replace('#MOSPORT', 'MOSPORT') } });
    const firstTip = Math.min(...daily.slate.map(game => Date.parse(game.tipoff)));
    const out = (await S.run({ leagueDay: day, column: 'schedule', checkoutCommit: COMMIT, liveWait: { tries: 1, ms: 0 },
      now: new Date(firstTip - 2 * 3600000).toISOString(), env: bothEnv(tmpReceipts(t)), fetch: fake.fetch })).columns.schedule;
    assert.deepEqual([out.instagram.state, out.threads.state], ['PUBLISHED', 'PUBLISHED'], day);
    const [ig, threads] = [fake.sent.instagram[0].caption, fake.sent.threads[0].text];
    if (day === '2026-12-04') {
      assert.deepEqual([ig, threads], [legacy, legacy]);
      assert.equal(manifestReads, 0);
      continue;
    }
    assert.ok(manifestReads >= 1);
    for (const text of [ig, threads]) {
      assert.match(text, /^📅 MOSPORT Today's Games｜Taipei /);
      assert.match(text, /\n🕗 \d\d:\d\d /);
      assert.equal(text.split('https://www.mosport.app').length - 1, 1);
      assert.ok(!text.includes(legacy.split('\n')[0]));
      assert.doesNotMatch(text, /🎯|✅|❌|🔥|[Pp]ick|HIT|MISS/);
    }
    assert.match(ig, /\n\n🔗 Link in bio → @mosport\.app\n📲 Full breakdown 👉 https:\/\/www\.mosport\.app\n\n#NBA #MOSPORT #NBASchedule/);
    assert.match(threads, /\n\n📲 Full breakdown 👉 https:\/\/www\.mosport\.app\n\n#NBA #MOSPORT( @[\w.]+)+$/);
  }
});
