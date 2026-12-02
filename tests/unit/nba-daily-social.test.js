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

test('dry-run posts nothing after the production page and social file are live', async () => {
  const fetchImpl = async url => site(url) || (() => { throw new Error('unexpected ' + url); })();
  const out = await runAt({ dryRun: true, fetch: fetchImpl, env: metaEnv });
  assert.equal(out.dryRun, true);
  assert.equal(out.wouldPost.results.threads, true);
  assert.equal(out.wouldPost.results.instagram, true);
  assert.equal(out.wouldPost.results.text, resultsText);
  assert.equal(out.wouldPost.schedule.text, scheduleText);
  assert.equal(out.wouldPost.results.imageUrl, 'https://www.mosport.app/data/social/2026-11-29-results.jpg');
});

/** A fake Meta + X account that records every write and returns realistic read-backs. */
function platformFake(opts = {}) {
  const sent = { threads: [], instagram: [], x: [] };
  const timelines = { threads: opts.threads || [], instagram: opts.instagram || [], x: opts.x || [] };
  let n = 0;
  const fetch = async (url, o = {}) => {
    const live = (opts.site || site)(url);
    if (live) return live;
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
  return { fetch, sent, timelines };
}

test('Threads, Instagram and X send each column text byte for byte; Meta attaches that column card', async t => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'social-receipts-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const fake = platformFake();
  const out = await runAt({ fetch: fake.fetch, env: { ...metaEnv, ...xEnv, SOCIAL_POST_RECEIPTS_FILE: path.join(dir, 'r.json') } });
  assert.equal(out.reason, 'OK');
  for (const column of ['schedule', 'results']) {
    for (const p of ['threads', 'instagram', 'x']) assert.equal(out.columns[column][p].state, 'PUBLISHED', column + ' ' + p);
  }
  const entries = [social.columns.schedule, social.columns.results];
  assert.deepEqual(fake.sent.threads.map(b => b.text), entries.map(c => c.text));
  assert.deepEqual(fake.sent.instagram.map(b => b.caption), entries.map(c => c.text));
  assert.deepEqual(fake.sent.x.map(b => b.text), entries.map(c => c.text));
  assert.deepEqual(fake.sent.threads.map(b => [b.media_type, b.image_url]), entries.map(c => ['IMAGE', c.image.url]));
  assert.deepEqual(fake.sent.instagram.map(b => b.image_url), entries.map(c => c.image.url));
  // The daily JSON's English copy is never sent anywhere.
  const all = JSON.stringify(fake.sent);
  for (const english of [copy.threads, copy.instagram, copy.x]) assert.ok(!all.includes(JSON.stringify(english).slice(1, -1)));
  assert.doesNotMatch(all, /MOSPORT daily report/);
  assert.equal(out.columns.results.instagram.landingUrl, landingUrl);
  assert.equal(out.columns.results.instagram.permalink, 'https://www.instagram.com/p/igp2/');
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
  const fake = platformFake({ x: [{ id: 'old', text: resultsText, created_at: publishedAt }] });
  const out = await runAt({ fetch: fake.fetch, env: xEnv });
  assert.equal(out.columns.results.x.state, 'ALREADY_POSTED');
  assert.equal(out.columns.schedule.x.state, 'PUBLISHED');
  assert.deepEqual(fake.sent.x.map(p => p.text), [scheduleText]);
  // A legacy English post for the same ET day is not a column post either.
  const legacy = platformFake({ x: [{ id: 'eng', text: copy.x, created_at: publishedAt }] });
  const again = await runAt({ column: 'results', fetch: legacy.fetch, env: xEnv });
  assert.equal(again.columns.results.x.state, 'PUBLISHED');
  assert.deepEqual(legacy.sent.x.map(p => p.text), [resultsText]);
});

test('--column limits the run to one column', async () => {
  const fake = platformFake();
  const out = await runAt({ column: 'schedule', fetch: fake.fetch, env: xEnv });
  assert.deepEqual(Object.keys(out.columns), ['schedule']);
  assert.deepEqual(fake.sent.x.map(p => p.text), [scheduleText]);
  await assert.rejects(runAt({ column: 'focus', fetch: fake.fetch, env: xEnv }), err => err.result.reason === 'BAD_COLUMN');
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
  const out = await runAt({ fetch: fake.fetch, env: xEnv });
  assert.deepEqual(out.columns.schedule, { state: 'SKIPPED_NO_DATA', reason: 'SOCIAL_COLUMN_ABSENT' });
  assert.equal(out.columns.results.x.state, 'PUBLISHED');

  // The slate exists in the daily JSON but the social file lacks its column: refuse, do not guess.
  const dropped = socialFor(report, { results: jpegBuf, schedule: schedJpeg });
  delete dropped.columns.schedule;
  const live = liveSite({ social: dropped });
  const writes = [];
  const fetch = async (url, o = {}) => { if (o.method === 'POST') writes.push(url); return live(url) || verifiedIdentity(url, o) || jsonRes({ data: [] }); };
  await assert.rejects(runAt({ column: 'schedule', fetch, env: xEnv }), err => {
    assert.equal(err.result.reason, 'SOCIAL_COLUMN_MISSING');
    assert.equal(err.result.detail, 'schedule');
    return true;
  });
  assert.deepEqual(writes, []);
});

test('今日賽程 is never posted once the first game has started', async () => {
  const fake = platformFake();
  await assert.rejects(runAt({ now: '2026-11-30T00:00:00Z', fetch: fake.fetch, env: xEnv }), err => {
    assert.deepEqual(err.result.columns.schedule, { state: 'SKIPPED_STALE', reason: 'SCHEDULE_ALREADY_STARTED' });
    assert.equal(err.result.columns.results.x.state, 'PUBLISHED');
    return true;
  });
  assert.deepEqual(fake.sent.x.map(p => p.text), [resultsText]);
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

test('X-only secrets dry-run would post to X and never call POST /2/tweets', async () => {
  let posted = false;
  const fetchImpl = async (url) => {
    const live = site(url);
    if (live) return live;
    if (String(url).includes('api.x.com')) { posted = true; throw new Error('X_SHOULD_NOT_RUN'); }
    throw new Error('unexpected ' + url);
  };
  const out = await runAt({ dryRun: true, fetch: fetchImpl, env: xEnv });
  assert.equal(out.dryRun, true);
  assert.equal(out.wouldPost.results.x, true);
  assert.equal(out.wouldPost.results.threads, false);
  assert.equal(out.wouldPost.results.instagram, false);
  assert.equal(out.wouldPost.results.xWeightedChars, social.columns.results.x_weighted_length);
  assert.equal(posted, false);
});

test('dedupes an already-published X post for the same column and day', async () => {
  const fetchImpl = async (url, opts = {}) => {
    const u = String(url);
    const live = site(u);
    if (live) return live;
    const identity = verifiedIdentity(u, opts);
    if (identity) return identity;
    if (u.includes('/users/2127338444485693441/tweets') && (!opts.method || opts.method === 'GET')) {
      return jsonRes({ data: [{ id: 'x1', text: resultsText, created_at: '2026-11-30T09:30:00Z' }] });
    }
    if (u.includes('api.x.com/2/tweets') && opts.method === 'POST') throw new Error('X_POST_SHOULD_NOT_RUN');
    throw new Error('unexpected ' + (opts.method || 'GET') + ' ' + S.redact(u));
  };
  const out = await runAt({ column: 'results', fetch: fetchImpl, env: xEnv });
  assert.equal(out.columns.results.x.state, 'ALREADY_POSTED');
  assert.equal(out.columns.results.x.id, 'x1');
  assert.equal(out.columns.results.x.permalink, 'https://x.com/Mosportapp/status/x1');
  assert.equal(out.columns.results.threads.state, 'SKIPPED_NO_SECRETS');
});

test('falls back to a per-column receipt file when X timeline reads are unavailable', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'x-receipts-'));
  const file = path.join(dir, 'x-receipts.json');
  const key = 'x:2127338444485693441:results';
  fs.writeFileSync(file, JSON.stringify({ days: { '2026-11-29': { accounts: { [key]: { id: 'cached1', permalink: 'https://x.com/Mosportapp/status/cached1' } } } } }));
  try {
    const fetchImpl = async (url, opts = {}) => {
      const u = String(url);
      const live = site(u);
      if (live) return live;
      const identity = verifiedIdentity(u, opts);
      if (identity) return identity;
      if (u.includes('/users/2127338444485693441/tweets')) throw new Error('TIMELINE_SHOULD_NOT_RUN');
      if (u.includes('api.x.com/2/tweets') && opts.method === 'POST') throw new Error('X_POST_SHOULD_NOT_RUN');
      throw new Error('unexpected ' + u);
    };
    const out = await runAt({ column: 'results', fetch: fetchImpl, env: { ...xEnv, X_POST_RECEIPTS_FILE: file } });
    assert.equal(out.columns.results.x.state, 'ALREADY_POSTED');
    assert.equal(out.columns.results.x.id, 'cached1');
    assert.equal(out.columns.results.x.via, 'receipt');

    // The results receipt does not cover 今日賽程, and the timeline cannot be read: refuse that column.
    await assert.rejects(runAt({ column: 'schedule', fetch: fetchImpl, env: { ...xEnv, X_POST_RECEIPTS_FILE: file } }), err => {
      assert.match(err.result.columns.schedule.x.error, /X_DEDUPE_UNAVAILABLE: TIMELINE_SHOULD_NOT_RUN/);
      return true;
    });
    // A legacy single-post receipt (pre-columns) does not count for any column.
    fs.writeFileSync(file, JSON.stringify({ days: {
      '2026-11-29': { id: 'old', accountId: S.X_USER_ID, permalink: 'https://x.com/Mosport/status/old' }
    } }));
    await assert.rejects(runAt({ column: 'results', fetch: fetchImpl, env: { ...xEnv, X_POST_RECEIPTS_FILE: file } }), err => {
      assert.match(err.result.columns.results.x.error, /X_DEDUPE_UNAVAILABLE: TIMELINE_SHOULD_NOT_RUN/);
      return true;
    });
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('posts to X independently of a Threads failure', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'x-receipts-'));
  const file = path.join(dir, 'x-receipts.json');
  try {
    const fake = platformFake({ failThreads: true });
    await assert.rejects(
      () => runAt({ column: 'results', fetch: fake.fetch, env: { THREADS_USER_ID: '1', THREADS_ACCESS_TOKEN: 't', ...xEnv, X_POST_RECEIPTS_FILE: file } }),
      err => err.message === 'SOCIAL_PARTIAL_OR_FAILED' && err.result.columns.results.x.state === 'PUBLISHED' &&
        err.result.columns.results.threads.state === 'FAILED'
    );
    assert.equal(fake.sent.x[0].text, resultsText);
    const rec = JSON.parse(fs.readFileSync(file, 'utf8'));
    const receipt = rec.days['2026-11-29'].accounts['x:' + S.X_USER_ID + ':results'];
    assert.equal(receipt.id, 'x1');
    assert.equal(receipt.publishedAt, publishedAt);
    assert.equal(receipt.marker, social.columns.results.marker);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('redact strips OAuth Authorization headers', () => {
  const s = S.redact('Authorization: OAuth oauth_token="SECRETTOKEN123", oauth_signature="abc"');
  assert.doesNotMatch(s, /SECRETTOKEN123/);
  assert.match(s, /Authorization: OAuth REDACTED/);
});

test('X refuses to POST when a timeline failure leaves deduplication unverified', async () => {
  const calls = [];
  const fetchImpl = async (url, opts = {}) => {
    const u = String(url);
    calls.push((opts.method || 'GET') + ' ' + new URL(u).pathname);
    const live = site(u);
    if (live) return live;
    const identity = verifiedIdentity(u, opts);
    if (identity) return identity;
    if (u.includes('/users/2127338444485693441/tweets')) {
      return { status: 403, text: async () => '{"title":"Forbidden"}' };
    }
    throw new Error('UNEXPECTED_CALL');
  };
  await assert.rejects(runAt({ column: 'results', fetch: fetchImpl, env: xEnv }), err => {
    assert.equal(err.result.columns.results.x.state, 'FAILED');
    assert.match(err.result.columns.results.x.error, /X_DEDUPE_UNAVAILABLE: X_HTTP_403/);
    return true;
  });
  assert.deepEqual(calls, [
    'GET /data/daily/2026-11-29.json', 'GET /data/social/2026-11-29.json', 'GET /data/social/2026-11-29-results.jpg',
    'GET /2/users/me', 'GET /2/users/2127338444485693441/tweets'
  ]);
});

test('blocks all publishing when an account is mismatched or unverified', async () => {
  const cases = [
    ['x', 'api.x.com', jsonRes({ data: { id: '319952727', username: 'Mosportapp' } })],
    ['x', 'api.x.com', jsonRes({ data: { id: S.X_USER_ID, username: 'Mosport' } })],
    ['threads', 'graph.threads.net', jsonRes({ id: '99', username: 'mosport.app' })],
    ['threads', 'graph.threads.net', jsonRes({ id: '1', username: 'other' })],
    ['instagram', 'graph.facebook.com', jsonRes({ username: 'other' })],
    ['instagram', 'graph.facebook.com', jsonRes({ error: {} }, 403), 'CREDENTIAL_ACCOUNT_UNVERIFIED']
  ];
  const env = { ...xEnv, ...metaEnv };
  for (const [platform, host, response, reason = 'CREDENTIAL_ACCOUNT_MISMATCH'] of cases) {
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
    if (pathname === '/2/users/me') return jsonRes({ data: { id: '42', username: 'brandx' } });
    if (pathname === '/2/users/42/tweets') return jsonRes({ data: [] });
    if (pathname === '/2/tweets' && opts.method === 'POST') return jsonRes({ data: { id: 'xp' } });
    if (pathname === '/2/tweets/xp' && opts.method === 'GET') {
      return jsonRes({ data: { id: 'xp', author_id: '42', created_at: publishedAt } });
    }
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
  assert.equal(out.columns.results.x.permalink, 'https://x.com/BrandX/status/xp');
  assert.equal(out.columns.results.threads.permalink, 'https://www.threads.com/@brand.threads/post/platform-code');
  assert.equal(out.columns.results.instagram.state, 'ALREADY_POSTED');
});

function xCorrectionFixture(t, column = 'results') {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'social-receipts-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const file = path.join(dir, 'receipts.json');
  const posts = [];
  let readbackError = false;
  const state = { report, social };
  const live = liveSite(state);
  const fetch = async (url, opts) => {
    const { pathname, searchParams } = new URL(url);
    const page = live(url);
    if (page) return page;
    const identity = verifiedIdentity(url, opts);
    if (identity) return identity;
    if (pathname === '/2/users/' + S.X_USER_ID + '/tweets') return jsonRes({ data: posts });
    if (pathname === '/2/tweets' && opts.method === 'POST') {
      const id = String(posts.length + 1);
      const { text } = JSON.parse(opts.body);
      posts.unshift({ id, text, author_id: S.X_USER_ID, created_at: publishedAt });
      return jsonRes({ data: { id } });
    }
    if (pathname.startsWith('/2/tweets/') && opts.method === 'GET') {
      assert.equal(searchParams.get('tweet.fields'), 'author_id,created_at');
      if (readbackError) return jsonRes({}, 404);
      return jsonRes({ data: posts.find(post => pathname.endsWith('/' + post.id)) });
    }
    throw new Error('UNEXPECTED_CALL');
  };
  return {
    file, posts,
    /** Replace the live daily JSON; the live social file is rebuilt from its exact bytes. */
    setReport(value, images) { state.report = value; state.social = socialFor(value, images); },
    setImages(images) { state.resultsImage = images.results; state.scheduleImage = images.schedule; },
    failReadback(value) { readbackError = value; },
    run: (opts = {}) => runAt({ column, fetch, env: { ...xEnv, SOCIAL_POST_RECEIPTS_FILE: file }, ...opts }),
    state: o => o.columns[column].x
  };
}

test('dedupes stable reports and posts same-day corrections by content hash or manual dispatch', async t => {
  const fx = xCorrectionFixture(t);
  assert.equal(fx.state(await fx.run()).state, 'PUBLISHED');
  fx.setReport({ ...report, generatedAt: '2026-11-30T09:31:00Z' });
  assert.equal(fx.state(await fx.run()).state, 'ALREADY_POSTED');
  fx.setReport({ ...report, finals: [{ ...report.finals[0], awayScore: 113 }] });
  const corrected = fx.state(await fx.run());
  assert.equal(corrected.state, 'CORRECTION_PUBLISHED');
  assert.equal(corrected.landingUrl, landingUrl);
  assert.equal(corrected.permalink, 'https://x.com/Mosportapp/status/2');
  assert.equal(corrected.publishedAt, publishedAt);
  assert.match(fx.posts[0].text, /^Correction \[.{16}\] · MOSPORT 昨日賽果 · 美東 2026-11-29\n/);
  assert.match(fx.posts[0].text, /熱火 113–108 騎士/);
  assert.equal(fx.state(await fx.run({ correction: true })).state, 'ALREADY_POSTED');
  fs.rmSync(fx.file);
  assert.equal(fx.state(await fx.run({ correction: true })).state, 'ALREADY_POSTED');
  assert.equal(fx.posts.length, 2);

  const manual = xCorrectionFixture(t);
  assert.equal(manual.state(await manual.run()).state, 'PUBLISHED');
  fs.rmSync(manual.file);
  assert.equal(manual.state(await manual.run()).state, 'ALREADY_POSTED');
  assert.equal(manual.state(await manual.run({ correction: true })).state, 'CORRECTION_PUBLISHED');
  assert.equal(manual.state(await manual.run({ correction: true })).state, 'ALREADY_POSTED');
  assert.equal(manual.posts.length, 2);
});

test('each column is corrected on its own: a changed slate corrects 今日賽程 only', async t => {
  const fx = xCorrectionFixture(t, 'schedule');
  const res = xCorrectionFixture(t, 'results');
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
  const fx = xCorrectionFixture(t);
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
  const fx = xCorrectionFixture(t);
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
  const fx = xCorrectionFixture(t);
  fx.failReadback(true);
  await assert.rejects(fx.run(), err => {
    assert.equal(fx.state(err.result).state, 'PUBLISHED_READBACK_PENDING');
    assert.equal(fx.state(err.result).id, '1');
    assert.equal(fx.state(err.result).permalink, null);
    return true;
  });
  const cached = JSON.parse(fs.readFileSync(fx.file, 'utf8'));
  assert.equal(cached.days[report.leagueDay].accounts['x:' + S.X_USER_ID + ':results'].readbackPending, true);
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
