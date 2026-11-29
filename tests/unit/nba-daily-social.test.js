'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const S = require('../../scripts/nba-daily-social.js');
const T = require('../../scripts/nba-daily-token-check.js');

const report = {
  schema: 'mosport-media/daily-report@1',
  leagueDay: '2026-11-29',
  skip: false,
  copy: {
    threads: 'MOSPORT daily report · 2026-11-29\nOfficial verified finals: MIA 112–108 CLE.\nhttps://www.mosport.app/daily.html?date=2026-11-29&utm_source=threads',
    instagram: 'MOSPORT daily report · 2026-11-29\n• MIA 112–108 CLE\nhttps://www.mosport.app/daily.html?date=2026-11-29&utm_source=instagram'
  },
  card: { file: 'data/daily/2026-11-29-ig.png', sha256: 'abc', width: 1080, height: 1350, format: 'png' }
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
    if (String(url).includes('-ig.png')) return bufRes(Buffer.from('png'));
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
    if (u.includes('-ig.png')) return bufRes(Buffer.from('png'));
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
