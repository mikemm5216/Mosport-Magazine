'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const { test } = require('node:test');
const { checkReader } = require('../../scripts/nba-reader-readback.js');
const { compileSeason } = require('../../scripts/release-nba-season.js');

const HOME = '<body class="page-reader-v3"><script src="js/pages/reader-v3.js"></script>';
const GAME = '0022600327';

async function fixture(t, files) {
  const siteRoot = await fs.mkdtemp(path.join(os.tmpdir(), 'mosport-reader-'));
  t.after(() => fs.rm(siteRoot, { force: true, recursive: true }));
  const contents = {
    'data/nba-season-2026-27.json': {
      schema: 'mosport-b/nba-season-catalog@1',
      sources: [{ url: 'https://www.nba.com/games?date=2026-12-02', observedAt: '2026-12-01T00:00:00Z', sha256: 'ab'.repeat(32) }],
      games: [[GAME, 'MEM', 'DET', '2026-12-03T00:00:00Z', 0]],
      pending: []
    },
    'data/asset-registry.json': { teamLogos: { entries: { MEM: {}, DET: {} } } },
    ...files
  };
  for (const [rel, data] of Object.entries(contents)) {
    const file = path.join(siteRoot, rel);
    await fs.mkdir(path.dirname(file), { recursive: true });
    await fs.writeFile(file, JSON.stringify(data));
  }
  return siteRoot;
}

test('07:00 reader check maps the UTC run to the Taipei slate and compares exact public bytes', async t => {
  const rel = 'data/schedules/' + GAME + '.json';
  const data = { game: { gameId: GAME } };
  const siteRoot = await fixture(t, { [rel]: data });
  const calls = [];
  const report = await checkReader({
    phase: 'morning', taskTime: '2026-12-02T23:00:00Z', siteRoot,
    fetchImpl: async (url, options) => {
      calls.push(url);
      assert.equal(options.redirect, 'error');
      assert.equal(options.headers, undefined);
      return new Response(url.endsWith('/') ? HOME : JSON.stringify(data));
    }
  });
  assert.equal(report.date, '2026-12-03');
  assert.equal(report.checkedGames, 1);
  assert.equal(report.leagueDay, null);
  assert.deepEqual(calls, ['https://www.mosport.app/', 'https://www.mosport.app/' + rel]);
  assert.deepEqual(report.checks.map(check => check.status), ['OK', 'OK']);
});

test('18:30 reader check reports changed results and a missing report on the previous ET day', async t => {
  const rel = 'data/results/' + GAME + '.json';
  const siteRoot = await fixture(t, { [rel]: { status: 'FINAL', homeScore: 100 } });
  const report = await checkReader({
    phase: 'evening', taskTime: '2026-12-03T10:30:00Z', siteRoot,
    fetchImpl: async url => new Response(url.endsWith('/') ? 'generic HTML' : '{"status":"FINAL","homeScore":101}')
  });
  assert.equal(report.leagueDay, '2026-12-02');
  assert.deepEqual(report.checks, [
    { path: '/', status: 'READER_HTML_MISMATCH' },
    { path: '/' + rel, status: 'VERSION_MISMATCH' },
    { path: '/data/daily/2026-12-02.json', status: 'SOURCE_NOT_READY' }
  ]);
});

test('non-final results and public HTTP failures remain visible', async t => {
  const rel = 'data/results/' + GAME + '.json';
  const siteRoot = await fixture(t, { [rel]: { status: 'PENDING' }, 'data/daily/2026-12-02.json': {} });
  const report = await checkReader({
    phase: 'evening', taskTime: '2026-12-03T10:30:00Z', siteRoot,
    fetchImpl: async () => new Response('offline', { status: 503 })
  });
  assert.deepEqual(report.checks.map(check => check.status), ['HTTP_503', 'SOURCE_NOT_READY', 'HTTP_503']);
});

test('no-game morning still reads the home page and a network failure is not a pass', async t => {
  const siteRoot = await fixture(t, {});
  const report = await checkReader({
    phase: 'morning', taskTime: '2026-12-04T23:00:00Z', siteRoot,
    fetchImpl: async () => { throw new Error('offline'); }
  });
  assert.equal(report.checkedGames, 0);
  assert.deepEqual(report.checks, [{ path: '/', status: 'FETCH_FAILED' }]);
});


test('catalog-only schedules are checked against the official public-release fallback', async t => {
  const siteRoot = await fixture(t, {});
  const catalog = JSON.parse(await fs.readFile(path.join(siteRoot, 'data/nba-season-2026-27.json'), 'utf8'));
  const rel = 'data/schedules/' + GAME + '.json';
  const expected = compileSeason(catalog, [], new Set(['MEM', 'DET']), '2026-12-02T23:00:00Z').files.get(rel);
  const report = await checkReader({
    phase: 'morning', taskTime: '2026-12-02T23:00:00Z', siteRoot,
    fetchImpl: async url => new Response(url.endsWith('/') ? HOME : expected)
  });
  assert.deepEqual(report.checks, [{ path: '/', status: 'OK' }, { path: '/' + rel, status: 'OK' }]);
});
