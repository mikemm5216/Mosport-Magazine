'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const S = require('../../scripts/nba-daily-social.js');
const T = require('../../scripts/nba-daily-token-check.js');
const R = require('../../scripts/nba-daily-report.js');

const jpegBuf = Buffer.from([0xFF, 0xD8, 0xFF, 0xD9, 0x00, 0x01, 0x02, 0x03]);
const jpegSha = crypto.createHash('sha256').update(jpegBuf).digest('hex');
const copy = R.buildCopy('2026-11-29',
  [{ away: 'MIA', home: 'CLE', awayScore: 112, homeScore: 108, tipoff: '2026-11-29T20:30:00Z' }],
  [{ away: 'WAS', home: 'CHA', tipoff: '2026-11-30T00:00:00Z' }]
);
const report = {
  schema: 'mosport-media/daily-report@1',
  leagueDay: '2026-11-29',
  skip: false,
  copy,
  card: { file: 'data/daily/2026-11-29-ig.jpg', sha256: jpegSha, width: 1080, height: 1350, format: 'jpeg' }
};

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
function bufRes(buf, status = 200) {
  return { status, arrayBuffer: async () => buf, text: async () => buf.toString() };
}

test('dry-run posts nothing after the production page is live', async () => {
  const body = Buffer.from(JSON.stringify(report));
  const fetchImpl = async (url) => {
    if (String(url).includes('2026-11-29.json')) return bufRes(body);
    if (String(url).includes('-ig.jpg')) return bufRes(jpegBuf);
    throw new Error('unexpected ' + url);
  };
  const out = await S.run({
    leagueDay: '2026-11-29',
    dryRun: true,
    fetch: fetchImpl,
    env: { THREADS_USER_ID: '1', THREADS_ACCESS_TOKEN: 't', IG_USER_ID: '2', IG_ACCESS_TOKEN: 'i' }
  });
  assert.equal(out.dryRun, true);
  assert.equal(out.wouldPost.threads, true);
  assert.equal(out.wouldPost.instagram, true);
});

test('dedupes an already-published Threads post for the same league day', async () => {
  const body = Buffer.from(JSON.stringify(report));
  const fetchImpl = async (url, opts = {}) => {
    const u = String(url);
    if (u.includes('2026-11-29.json')) return bufRes(body);
    if (u.includes('-ig.jpg')) return bufRes(jpegBuf);
    if (u.includes('/threads?') && (!opts.method || opts.method === 'GET')) {
      return jsonRes({ data: [{ id: 'th1', text: report.copy.threads, permalink: 'https://www.threads.com/@mosp_ort/post/x' }] });
    }
    if (u.includes('/media?')) {
      return jsonRes({ data: [] });
    }
    if (u.includes('content_publishing_limit')) return jsonRes({ data: [{ quota_usage: 0, config: { quota_total: 50 } }] });
    if (u.includes('/media') && opts.method === 'POST') return jsonRes({ id: 'igc' });
    if (u.includes('status_code')) return jsonRes({ status_code: 'FINISHED' });
    if (u.includes('/media_publish')) return jsonRes({ id: 'igp' });
    throw new Error('unexpected ' + (opts.method || 'GET') + ' ' + S.redact(u));
  };
  const out = await S.run({
    leagueDay: '2026-11-29',
    fetch: fetchImpl,
    env: { THREADS_USER_ID: '1', THREADS_ACCESS_TOKEN: 't', IG_USER_ID: '2', IG_ACCESS_TOKEN: 'i' }
  });
  assert.equal(out.threads.state, 'ALREADY_POSTED');
  assert.equal(out.instagram.state, 'PUBLISHED');
});

test('dedupes Instagram using the caption produced by buildCopy', async () => {
  const body = Buffer.from(JSON.stringify(report));
  const fetchImpl = async (url, opts = {}) => {
    const u = String(url);
    if (u.includes('2026-11-29.json')) return bufRes(body);
    if (u.includes('-ig.jpg')) return bufRes(jpegBuf);
    if (u.includes('/media?') && (!opts.method || opts.method === 'GET')) {
      return jsonRes({ data: [{ id: 'ig1', caption: report.copy.instagram, permalink: 'https://www.instagram.com/p/x/' }] });
    }
    throw new Error('unexpected ' + (opts.method || 'GET') + ' ' + S.redact(u));
  };
  const out = await S.run({
    leagueDay: '2026-11-29',
    fetch: fetchImpl,
    env: { IG_USER_ID: '2', IG_ACCESS_TOKEN: 'i' }
  });
  assert.equal(out.instagram.state, 'ALREADY_POSTED');
  assert.equal(out.threads.state, 'SKIPPED_NO_SECRETS');
});

test('refuses to post when the live JSON does not match the expected digest', async () => {
  const body = Buffer.from(JSON.stringify(report));
  const fetchImpl = async (url) => {
    if (String(url).includes('2026-11-29.json')) return bufRes(body);
    if (String(url).includes('-ig.jpg')) return bufRes(jpegBuf);
    throw new Error('unexpected ' + url);
  };
  await assert.rejects(
    () => S.run({
      leagueDay: '2026-11-29',
      expectedSha: '0'.repeat(64),
      fetch: fetchImpl,
      env: { THREADS_USER_ID: '1', THREADS_ACCESS_TOKEN: 't' }
    }),
    err => err.message === 'PAGE_SHA_MISMATCH'
  );
});

test('token check skips when secrets are missing', async () => {
  const out = await T.run({ env: {}, fetch: async () => { throw new Error('no'); } });
  assert.equal(out.skipped, true);
});

test('token check warns when expiry is within 7 days and fails when expired', async () => {
  const now = '2026-11-29T04:00:00Z';
  const fetchOk = async () => ({ status: 200, text: async () => JSON.stringify({ id: '1', username: 'mosp_ort' }) });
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
