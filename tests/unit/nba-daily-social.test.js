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

const publishedAt = '2026-11-30T09:30:00Z';
const landingUrl = 'https://www.mosport.app/daily.html?date=2026-11-29';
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
    const identity = verifiedIdentity(u, opts);
    if (identity) return identity;
    if (u.includes('/threads?') && (!opts.method || opts.method === 'GET')) {
      return jsonRes({ data: [{ id: 'th1', text: report.copy.threads, permalink: 'https://www.threads.com/@mosport.app/post/x' }] });
    }
    if (u.includes('/media?')) {
      return jsonRes({ data: [] });
    }
    if (u.includes('content_publishing_limit')) return jsonRes({ data: [{ quota_usage: 0, config: { quota_total: 50 } }] });
    const { pathname, searchParams } = new URL(u);
    if (pathname === '/v27.0/2/media' && opts.method === 'POST') return jsonRes({ id: 'igc' });
    if (searchParams.get('fields') === 'status_code') return jsonRes({ status_code: 'FINISHED' });
    if (pathname === '/v27.0/2/media_publish' && opts.method === 'POST') return jsonRes({ id: 'igp' });
    if (pathname === '/v27.0/igp' && opts.method === 'GET') {
      assert.equal(searchParams.get('fields'), 'id,username,permalink,timestamp');
      return jsonRes({ id: 'igp', username: 'mosport.app', permalink: 'https://www.instagram.com/p/real/', timestamp: publishedAt });
    }
    throw new Error('unexpected ' + (opts.method || 'GET') + ' ' + S.redact(u));
  };
  const out = await S.run({
    leagueDay: '2026-11-29',
    fetch: fetchImpl,
    env: { THREADS_USER_ID: '1', THREADS_ACCESS_TOKEN: 't', IG_USER_ID: '2', IG_ACCESS_TOKEN: 'i' }
  });
  assert.equal(out.threads.state, 'ALREADY_POSTED');
  assert.equal(out.instagram.state, 'PUBLISHED');
  const { platform, accountId, accountHandle, id, permalink, publishedAt: timestamp } = out.instagram;
  assert.deepEqual({ platform, accountId, accountHandle, id, permalink, timestamp, landingUrl: out.instagram.landingUrl }, {
    platform: 'instagram', accountId: '2', accountHandle: 'mosport.app', id: 'igp',
    permalink: 'https://www.instagram.com/p/real/', timestamp: publishedAt, landingUrl
  });
});

test('dedupes Instagram using the caption produced by buildCopy', async () => {
  const body = Buffer.from(JSON.stringify(report));
  const fetchImpl = async (url, opts = {}) => {
    const u = String(url);
    if (u.includes('2026-11-29.json')) return bufRes(body);
    if (u.includes('-ig.jpg')) return bufRes(jpegBuf);
    const identity = verifiedIdentity(u, opts);
    if (identity) return identity;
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

const xEnv = {
  X_API_KEY: 'ck', X_API_SECRET: 'cs',
  X_ACCESS_TOKEN: 'at', X_ACCESS_TOKEN_SECRET: 'ats'
};

test('X-only secrets dry-run would post to X and never call POST /2/tweets', async () => {
  const body = Buffer.from(JSON.stringify(report));
  let posted = false;
  const fetchImpl = async (url, opts = {}) => {
    if (String(url).includes('2026-11-29.json')) return bufRes(body);
    if (String(url).includes('-ig.jpg')) return bufRes(jpegBuf);
    if (String(url).includes('api.x.com')) { posted = true; throw new Error('X_SHOULD_NOT_RUN'); }
    throw new Error('unexpected ' + url);
  };
  const out = await S.run({
    leagueDay: '2026-11-29', dryRun: true, fetch: fetchImpl, env: xEnv
  });
  assert.equal(out.dryRun, true);
  assert.equal(out.wouldPost.x, true);
  assert.equal(out.wouldPost.threads, false);
  assert.equal(out.wouldPost.instagram, false);
  assert.equal(posted, false);
});

test('dedupes an already-published X post for the same league day', async () => {
  const body = Buffer.from(JSON.stringify(report));
  const fetchImpl = async (url, opts = {}) => {
    const u = String(url);
    if (u.includes('2026-11-29.json')) return bufRes(body);
    if (u.includes('-ig.jpg')) return bufRes(jpegBuf);
    const identity = verifiedIdentity(u, opts);
    if (identity) return identity;
    if (u.includes('/users/2127338444485693441/tweets') && (!opts.method || opts.method === 'GET')) {
      return jsonRes({ data: [{ id: 'x1', text: report.copy.x, created_at: '2026-11-30T09:30:00Z' }] });
    }
    if (u.includes('api.x.com/2/tweets') && opts.method === 'POST') throw new Error('X_POST_SHOULD_NOT_RUN');
    throw new Error('unexpected ' + (opts.method || 'GET') + ' ' + S.redact(u));
  };
  const out = await S.run({ leagueDay: '2026-11-29', fetch: fetchImpl, env: xEnv });
  assert.equal(out.x.state, 'ALREADY_POSTED');
  assert.equal(out.x.id, 'x1');
  assert.equal(out.x.permalink, 'https://x.com/Mosportapp/status/x1');
  assert.equal(out.threads.state, 'SKIPPED_NO_SECRETS');
});

test('falls back to a receipt file when X timeline reads are unavailable', async () => {
  const body = Buffer.from(JSON.stringify(report));
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'x-receipts-'));
  const file = path.join(dir, 'x-receipts.json');
  fs.writeFileSync(file, JSON.stringify({ days: { '2026-11-29': { id: 'cached1', accountId: '2127338444485693441', permalink: 'https://x.com/Mosportapp/status/cached1' } } }));
  try {
    const fetchImpl = async (url, opts = {}) => {
      const u = String(url);
      if (u.includes('2026-11-29.json')) return bufRes(body);
      if (u.includes('-ig.jpg')) return bufRes(jpegBuf);
      const identity = verifiedIdentity(u, opts);
      if (identity) return identity;
      if (u.includes('/users/2127338444485693441/tweets')) throw new Error('TIMELINE_SHOULD_NOT_RUN');
      if (u.includes('api.x.com/2/tweets') && opts.method === 'POST') throw new Error('X_POST_SHOULD_NOT_RUN');
      throw new Error('unexpected ' + u);
    };
    const out = await S.run({
      leagueDay: '2026-11-29', fetch: fetchImpl,
      env: { ...xEnv, X_POST_RECEIPTS_FILE: file }
    });
    assert.equal(out.x.state, 'ALREADY_POSTED');
    assert.equal(out.x.id, 'cached1');
    assert.equal(out.x.via, 'receipt');

    fs.writeFileSync(file, JSON.stringify({ days: {
      '2026-11-29': { id: 'old', permalink: 'https://x.com/Mosport/status/old' }
    } }));
    await assert.rejects(S.run({
      leagueDay: '2026-11-29', fetch: fetchImpl,
      env: { ...xEnv, X_POST_RECEIPTS_FILE: file }
    }), err => {
      assert.match(err.result.x.error, /X_DEDUPE_UNAVAILABLE: TIMELINE_SHOULD_NOT_RUN/);
      return true;
    });
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('posts to X independently of a Threads failure', async () => {
  const body = Buffer.from(JSON.stringify(report));
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'x-receipts-'));
  const file = path.join(dir, 'x-receipts.json');
  try {
    const fetchImpl = async (url, opts = {}) => {
      const u = String(url);
      if (u.includes('2026-11-29.json')) return bufRes(body);
      if (u.includes('-ig.jpg')) return bufRes(jpegBuf);
      const identity = verifiedIdentity(u, opts);
      if (identity) return identity;
      if (u.includes('/threads?')) return jsonRes({ data: [] });
      if (u.includes('threads_publishing_limit')) return jsonRes({ data: [{ quota_usage: 0, config: { quota_total: 250 } }] });
      if (u.includes('/threads') && opts.method === 'POST') {
        return { status: 500, text: async () => 'threads boom', arrayBuffer: async () => Buffer.from('') };
      }
      if (u.includes('/users/2127338444485693441/tweets')) return jsonRes({ data: [] });
      if (u.includes('api.x.com/2/tweets') && opts.method === 'POST') {
        assert.match(opts.headers.authorization, /^OAuth /);
        const payload = JSON.parse(opts.body);
        assert.match(payload.text, /MOSPORT daily report · 2026-11-29/);
        return jsonRes({ data: { id: 'posted1', text: payload.text } });
      }
      if (u.includes('/2/tweets/posted1?') && opts.method === 'GET') {
        return jsonRes({ data: { id: 'posted1', author_id: S.X_USER_ID, created_at: publishedAt } });
      }
      throw new Error('unexpected ' + (opts.method || 'GET') + ' ' + S.redact(u));
    };
    await assert.rejects(
      () => S.run({
        leagueDay: '2026-11-29', fetch: fetchImpl,
        env: {
          THREADS_USER_ID: '1', THREADS_ACCESS_TOKEN: 't',
          ...xEnv, X_POST_RECEIPTS_FILE: file
        }
      }),
      err => err.message === 'SOCIAL_PARTIAL_OR_FAILED' && err.result.x.state === 'PUBLISHED' && err.result.threads.state === 'FAILED'
    );
    const rec = JSON.parse(fs.readFileSync(file, 'utf8'));
    const receipt = rec.days['2026-11-29'].accounts['x:' + S.X_USER_ID];
    assert.equal(receipt.id, 'posted1');
    assert.equal(receipt.publishedAt, publishedAt);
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
    calls.push(opts.method || 'GET');
    if (u.includes('2026-11-29.json')) return bufRes(Buffer.from(JSON.stringify(report)));
    if (u.includes('-ig.jpg')) return bufRes(jpegBuf);
    const identity = verifiedIdentity(u, opts);
    if (identity) return identity;
    if (u.includes('/users/2127338444485693441/tweets')) {
      return { status: 403, text: async () => '{"title":"Forbidden"}' };
    }
    throw new Error('UNEXPECTED_CALL');
  };
  await assert.rejects(S.run({
    leagueDay: '2026-11-29', fetch: fetchImpl, env: xEnv
  }), err => {
    assert.equal(err.result.x.state, 'FAILED');
    assert.match(err.result.x.error, /X_DEDUPE_UNAVAILABLE: X_HTTP_403/);
    return true;
  });
  assert.deepEqual(calls, ['GET', 'GET', 'GET', 'GET']);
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
  const env = { ...xEnv, THREADS_USER_ID: '1', THREADS_ACCESS_TOKEN: 't',
    IG_USER_ID: '2', IG_ACCESS_TOKEN: 'i' };
  for (const [platform, host, response, reason = 'CREDENTIAL_ACCOUNT_MISMATCH'] of cases) {
    const writes = [];
    const fetch = async (url, opts) => {
      if (opts.method === 'POST') writes.push(new URL(url).hostname);
      if (url.endsWith('.json')) return jsonRes(report);
      if (url.endsWith('-ig.jpg')) return bufRes(jpegBuf);
      if (new URL(url).hostname === host) return response;
      return verifiedIdentity(url, opts);
    };
    await assert.rejects(S.run({ leagueDay: report.leagueDay, fetch, env }), err => {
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
    if (url.endsWith('.json')) return jsonRes(report);
    if (url.endsWith('-ig.jpg')) return bufRes(jpegBuf);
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
    if (pathname === '/v27.0/2/media') return jsonRes({ data: [{ id: 'ip', caption: copy.instagram }] });
    throw new Error('UNEXPECTED_CALL');
  };
  const out = await S.run({ leagueDay: report.leagueDay, fetch, env: {
    ...xEnv, X_USER_ID: '42', X_HANDLE: '@BrandX',
    THREADS_USER_ID: '1', THREADS_ACCESS_TOKEN: 't', THREADS_HANDLE: '@brand.threads',
    IG_USER_ID: '2', IG_ACCESS_TOKEN: 'i', IG_HANDLE: '@brand.ig'
  } });
  assert.equal(out.x.permalink, 'https://x.com/BrandX/status/xp');
  assert.equal(out.threads.permalink, 'https://www.threads.com/@brand.threads/post/platform-code');
  assert.equal(out.instagram.state, 'ALREADY_POSTED');
});


function xCorrectionFixture(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'social-receipts-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const file = path.join(dir, 'receipts.json');
  const posts = [];
  let readbackError = false;
  let current = report;
  let image = jpegBuf;
  const fetch = async (url, opts) => {
    const { pathname, searchParams } = new URL(url);
    if (url.endsWith('.json')) return jsonRes(current);
    if (url.endsWith('-ig.jpg')) return bufRes(image);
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
    setReport(value) { current = value; },
    setImage(value) { image = value; },
    failReadback(value) { readbackError = value; },
    run: (opts = {}) => S.run({
      leagueDay: report.leagueDay, fetch, env: { ...xEnv, SOCIAL_POST_RECEIPTS_FILE: file }, ...opts
    })
  };
}

test('dedupes stable reports and posts same-day corrections by content hash or manual dispatch', async t => {
  const fx = xCorrectionFixture(t);
  assert.equal((await fx.run()).x.state, 'PUBLISHED');
  fx.setReport({ ...report, generatedAt: '2026-11-30T09:31:00Z' });
  assert.equal((await fx.run()).x.state, 'ALREADY_POSTED');
  fx.setReport({ ...report, copy: { ...report.copy, x: report.copy.x.replace('112', '113') } });
  const corrected = (await fx.run()).x;
  assert.equal(corrected.state, 'CORRECTION_PUBLISHED');
  assert.equal(corrected.landingUrl, landingUrl);
  assert.equal(corrected.permalink, 'https://x.com/Mosportapp/status/2');
  assert.equal(corrected.publishedAt, publishedAt);
  assert.match(fx.posts[0].text, /^Correction \[.{16}\] · MOSPORT daily report · 2026-11-29/);
  assert.equal((await fx.run({ correction: true })).x.state, 'ALREADY_POSTED');
  fs.rmSync(fx.file);
  assert.equal((await fx.run({ correction: true })).x.state, 'ALREADY_POSTED');
  assert.equal(fx.posts.length, 2);

  const manual = xCorrectionFixture(t);
  assert.equal((await manual.run()).x.state, 'PUBLISHED');
  fs.rmSync(manual.file);
  assert.equal((await manual.run()).x.state, 'ALREADY_POSTED');
  assert.equal((await manual.run({ correction: true })).x.state, 'CORRECTION_PUBLISHED');
  assert.equal((await manual.run({ correction: true })).x.state, 'ALREADY_POSTED');
  assert.equal(manual.posts.length, 2);
});

test('dedupes a rerender with identical facts and detects changes to card inputs', async t => {
  const fx = xCorrectionFixture(t);
  const finals = [{ away: 'MIA', home: 'CLE', awayScore: 112, homeScore: 108 }];
  fx.setReport({ ...report, finals });
  assert.equal((await fx.run()).x.state, 'PUBLISHED');

  const rerendered = Buffer.concat([jpegBuf, Buffer.from([0x07])]);
  fx.setImage(rerendered);
  const card = { ...report.card, sha256: crypto.createHash('sha256').update(rerendered).digest('hex') };
  fx.setReport({ ...report, finals, card });
  assert.equal((await fx.run()).x.state, 'ALREADY_POSTED');
  assert.equal(fx.posts.length, 1);

  fx.setReport({ ...report, card, finals: [{ ...finals[0], homeScore: 109 }] });
  assert.equal((await fx.run()).x.state, 'CORRECTION_PUBLISHED');
  assert.equal(fx.posts.length, 2);
});

test('fails safely on a corrupt cache, marks it ineligible for save and dedupes after recovery', async t => {
  const fx = xCorrectionFixture(t);
  assert.equal((await fx.run()).x.state, 'PUBLISHED');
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
  assert.equal(recovered.x.state, 'ALREADY_POSTED');
  assert.equal(fx.posts.length, 1);
});

test('retains acknowledged post ID and retries readback without publishing again', async t => {
  const fx = xCorrectionFixture(t);
  fx.failReadback(true);
  await assert.rejects(fx.run(), err => {
    assert.equal(err.result.x.state, 'PUBLISHED_READBACK_PENDING');
    assert.equal(err.result.x.id, '1');
    assert.equal(err.result.x.permalink, null);
    return true;
  });
  const cached = JSON.parse(fs.readFileSync(fx.file, 'utf8'));
  assert.equal(cached.days[report.leagueDay].accounts['x:' + S.X_USER_ID].readbackPending, true);
  await assert.rejects(fx.run(), /SOCIAL_PARTIAL_OR_FAILED/);
  fx.failReadback(false);
  const recovered = (await fx.run()).x;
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
