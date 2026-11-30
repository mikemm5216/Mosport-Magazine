'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const C = require('../../site/js/contracts/contracts.js');
const R = require('../../scripts/nba-daily-report.js');

const root = path.resolve(__dirname, '../..');
const NOW = '2026-11-30T08:30:00Z'; // 16:30 Taipei, 03:30 ET on 2026-11-30
const FINAL_GAME = ['0022600305', 'MIA', 'CLE', '2026-11-29T20:30:00Z'];

function fixtureSite(tmp, games) {
  const site = path.join(tmp, 'site');
  // Keep the real team registry, but start with only fixture inputs and an empty report index.
  for (const dir of ['js/data', 'data/schedules', 'data/results']) {
    fs.mkdirSync(path.join(site, dir), { recursive: true });
  }
  fs.copyFileSync(path.join(root, 'site/js/teams.nba.js'), path.join(site, 'js/teams.nba.js'));
  const catalog = { schema: 'mosport-b/nba-season-catalog@1', games };
  fs.writeFileSync(path.join(site, 'data/nba-season-2026-27.json'), JSON.stringify(catalog) + '\n');
  return site;
}

function fingerprint(entry) {
  entry.source.contentFingerprint = C.sha256(C.canonical({
    game: entry.game,
    originalUrl: entry.source.originalUrl,
    observedAt: entry.source.observedAt
  }));
  return entry;
}

function fixtureGame(site, id, away, home, tipoff, awayScore, homeScore) {
  const officialUrl = R.officialUrl(away, home, id);
  const observedAt = '2026-11-30T02:15:00.000Z';
  const schedule = fingerprint({
    schema: 'mosport-b/schedule-entry@1',
    mode: 'LIVE',
    validUntil: tipoff,
    game: { gameId: id, away, home, status: 'SCHEDULED', tipoff },
    source: {
      schema: 'mosport-b/source-receipt@1',
      id: 'NBA-SCHEDULE-' + id + '-TEST',
      kind: 'OFFICIAL_FACT',
      originalUrl: officialUrl,
      publisher: 'NBA',
      observedAt: '2026-11-29T08:00:00.000Z',
      rightsStatus: 'LINK_ONLY',
      accessMethod: 'OFFICIAL_PAGE',
      contentFingerprint: '',
      language: 'en',
      verificationState: 'CONFIRMED',
      demo: false
    },
    contextSnapshot: null
  });
  const result = {
    schema: 'mosport-b/game-result@1',
    nbaGameId: id,
    espnGameId: '401000000',
    away, home, awayScore, homeScore,
    status: 'FINAL',
    officialUrl,
    confirmations: { nba: { observedAt }, espn: { observedAt } },
    receiptRef: 'MAG-AUTO-' + id + '-R1'
  };
  const pin = { digest: C.sha256(C.canonical(result)), receiptRef: result.receiptRef };
  assert.equal(C.validateGameResult(result, schedule, pin, NOW).length, 0);
  fs.writeFileSync(path.join(site, 'data/schedules', id + '.json'), JSON.stringify(schedule, null, 2) + '\n');
  fs.writeFileSync(path.join(site, 'data/results', id + '.json'), JSON.stringify(result, null, 2) + '\n');
  return pin;
}

function writePins(site, pins) {
  const lines = Object.entries(pins).map(([id, p]) =>
    "    '" + id + "': Object.freeze({ digest: '" + p.digest + "', receiptRef: '" + p.receiptRef + "' })"
  );
  fs.writeFileSync(path.join(site, 'js/data/result-pins.js'),
    "(function (root) {\n  'use strict';\n  var pins = Object.freeze({\n" +
    lines.join(',\n') + "\n  });\n  if (typeof module !== 'undefined' && module.exports) module.exports = pins;\n  else root.MOSPORT_RESULT_PINS = pins;\n})(typeof window !== 'undefined' ? window : globalThis);\n");
}

test('a fixture with games but no MAG-AUTO pins skips without reading live results', async () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'daily-report-empty-'));
  try {
    const site = fixtureSite(tmp, [
      ['0022699001', 'BOS', 'NYK', '2026-01-15T17:00:00Z'],
      ['0022699002', 'MIA', 'CHI', '2026-01-16T17:00:00Z'],
      ['0022699003', 'LAL', 'GSW', '2026-01-16T20:00:00Z']
    ]);
    writePins(site, {});
    R.useSiteRoot(site);
    const built = await R.buildReport({ date: '2026-01-15', now: '2026-01-16T08:30:00Z' });
    assert.equal(built.report.skip, true);
    assert.equal(built.reason, 'NO_QUALIFYING_FINALS');
    assert.equal(built.report.finals.length, 0);
    assert.equal(built.report.slate.length, 2);
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
    R.useSiteRoot(path.join(root, 'site'));
  }
});

test('a MAG-AUTO pin on ET 11-29 produces a fact-only English report', async () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'daily-report-'));
  try {
    const site = fixtureSite(tmp, [FINAL_GAME, ['0022699004', 'BOS', 'NYK', '2026-11-30T23:00:00Z']]);
    const pin = fixtureGame(site, ...FINAL_GAME, 112, 108);
    writePins(site, { [FINAL_GAME[0]]: pin });
    R.useSiteRoot(site);
    const built = await R.buildReport({ date: '2026-11-29', now: NOW });
    assert.equal(built.reason, 'READY');
    assert.equal(built.report.finals.length, 1);
    assert.equal(built.report.finals[0].awayScore, 112);
    assert.equal(built.report.finals[0].receiptRef, 'MAG-AUTO-0022600305-R1');
    assert.match(built.report.copy.threads, /MOSPORT daily report · 2026-11-29/);
    assert.match(built.report.copy.threads, /MIA 112–108 CLE/);
    assert.match(built.report.copy.threads, /utm_source=threads/);
    assert.match(built.report.copy.instagram, /MOSPORT daily report · 2026-11-29/);
    assert.match(built.report.copy.instagram, /utm_source=instagram/);
    assert.ok(built.report.copy.threads.length <= 500);
    assert.doesNotMatch(built.report.copy.threads, /win probability|I think|exclusive/i);
    const dir = path.join(site, 'data/analysis');
    fs.mkdirSync(dir);
    fs.writeFileSync(path.join(dir, FINAL_GAME[0] + '.json'), JSON.stringify({
      schema: 'mosport-b/public-analysis@1', nbaGameId: FINAL_GAME[0], away: 'MIA', home: 'CLE',
      pregame: { researchPrediction: { rule: 'season-record@1', pick: 'MIA', lockedAt: '2026-11-29T13:00:00Z' } },
      postgame: { predictionCheck: { status: 'HIT', pick: 'MIA', winner: 'MIA' } }
    }));
    const settled = await R.buildReport({ date: '2026-11-29', now: NOW });
    assert.equal(settled.report.settlement.tally.HIT, 1);
    for (const platform of ['threads', 'instagram', 'x']) {
      assert.equal(settled.report.copy[platform], built.report.copy[platform]);
      assert.doesNotMatch(settled.report.copy[platform], /\b(?:HIT|MISS|ABSTAIN|settlement|research prediction)\b/i);
    }
    const written = await R.writeReport(built.report, { skipCard: true });
    assert.equal(written.wrote, true);
    assert.equal(R.alreadySame(built.report), true);
    assert.equal(R.alreadySame(settled.report), false);
    const saved = JSON.parse(fs.readFileSync(path.join(site, 'data/daily/2026-11-29.json'), 'utf8'));
    assert.equal(saved.finals[0].home, 'CLE');
    const idx = JSON.parse(fs.readFileSync(path.join(site, 'data/daily/index.json'), 'utf8'));
    assert.deepEqual(idx.days, ['2026-11-29']);
    assert.equal(idx.latest, '2026-11-29');

    const legacy = { ...saved };
    delete legacy.settlement;
    const reportPath = path.join(site, R.reportRel('2026-11-29'));
    const legacyBytes = JSON.stringify(legacy);
    fs.writeFileSync(reportPath, legacyBytes);
    fs.copyFileSync(path.join(root, 'site', R.cardRel('2026-11-29')), path.join(site, R.cardRel('2026-11-29')));
    assert.equal(R.alreadySame(settled.report), true);
    const rerun = await R.main(['--date', '2026-11-29', '--now', NOW, '--write']);
    assert.equal(rerun.summary.reason, 'UNCHANGED');
    assert.equal(rerun.publish, false);
    assert.equal(fs.readFileSync(reportPath, 'utf8'), legacyBytes);
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
    R.useSiteRoot(path.join(root, 'site'));
  }
});

test('settlement copies committed analysis fields, counts outcomes and records missing inputs', () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'daily-settlement-'));
  try {
    const site = fixtureSite(tmp, []);
    R.useSiteRoot(site);
    const dir = path.join(site, 'data/analysis');
    fs.mkdirSync(dir);
    const lockedAt = '2026-11-29T13:00:00Z';
    const fixtures = [
      ['HIT', 'PHI', 'PHI'],
      ['MISS', 'MIL', 'PHI'],
      ['ABSTAIN', null, 'PHI'],
      ['NO_PREGAME_PREDICTION', null, 'PHI'],
      ['CHECK_MISSING', 'MIL', null],
      ['ANALYSIS_MISSING'],
      ['ANALYSIS_INVALID', 'MIL', 'PHI']
    ];
    const finals = fixtures.map(([status, pick, winner], index) => {
      const game = { nbaGameId: '002269900' + index, away: 'MIL', home: 'PHI' };
      const prediction = { rule: 'season-record@1', pick, lockedAt, worldProbability: '90%' };
      if (status === 'ANALYSIS_INVALID') prediction.lockedAt += ' 90％';
      if (status !== 'ANALYSIS_MISSING') {
        fs.writeFileSync(path.join(dir, game.nbaGameId + '.json'), JSON.stringify({
          schema: 'mosport-b/public-analysis@1', ...game,
          pregame: { researchPrediction: status === 'NO_PREGAME_PREDICTION' ? null : prediction },
          postgame: { predictionCheck: winner ? { status, pick, winner, baseline: { status: 'HIT' } } : null }
        }));
      }
      return game;
    });
    const settlement = R.settlementFor(finals);
    assert.deepEqual(settlement.tally, { HIT: 1, MISS: 1, ABSTAIN: 1, NO_PREGAME_PREDICTION: 1, MISSING: 3 });
    assert.deepEqual(settlement.games.map(game => game.status ?? game.missing), fixtures.map(([status]) => status));
    assert.deepEqual(settlement.games[0], {
      ...finals[0], rule: 'season-record@1', pick: 'PHI', winner: 'PHI', status: 'HIT', lockedAt
    });
    assert.equal(settlement.games[3].rule, null);
    assert.equal(settlement.games[3].lockedAt, null);
    assert.equal(settlement.games[4].winner, null);
    assert.doesNotMatch(JSON.stringify(settlement), /[%％]|probability|baseline/i);
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
    R.useSiteRoot(path.join(root, 'site'));
  }
});

test('existing NBA-R1 pins are not treated as MAG-AUTO finals', async () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'daily-report-nbar1-'));
  try {
    const site = fixtureSite(tmp, [FINAL_GAME]);
    fixtureGame(site, ...FINAL_GAME, 112, 108);
    // Overwrite the MAG-AUTO receipt with a legacy NBA-R1 pin/result.
    const resultPath = path.join(site, 'data/results/0022600305.json');
    const result = JSON.parse(fs.readFileSync(resultPath, 'utf8'));
    result.receiptRef = 'NBA-0022600305-R1';
    const pin = { digest: C.sha256(C.canonical(result)), receiptRef: result.receiptRef };
    fs.writeFileSync(resultPath, JSON.stringify(result, null, 2) + '\n');
    writePins(site, { [FINAL_GAME[0]]: pin });
    R.useSiteRoot(site);
    const { finals, blocked } = R.qualifyingFinals('2026-11-29', NOW);
    assert.equal(finals.length, 0);
    assert.ok(blocked.some(b => b.code === 'NOT_MAG_AUTO'));
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
    R.useSiteRoot(path.join(root, 'site'));
  }
});

test('a 10-final, 7-game slate still fits Threads and keeps the shared ISO marker', () => {
  const finals = Array.from({ length: 10 }, (_, i) => ({
    away: 'BOS', home: 'NYK', awayScore: 100 + i, homeScore: 110, tipoff: '2026-11-29T00:00:00Z'
  }));
  const slate = Array.from({ length: 7 }, (_, i) => ({
    away: 'MIA', home: 'CHI', tipoff: '2026-11-30T0' + (i) + ':00:00Z'
  }));
  const copy = R.buildCopy('2026-11-29', finals, slate);
  assert.ok(copy.threads.length <= 500, copy.threads.length);
  assert.ok(copy.instagram.length <= 2200, copy.instagram.length);
  assert.match(copy.threads, /MOSPORT daily report · 2026-11-29/);
  assert.match(copy.instagram, /MOSPORT daily report · 2026-11-29/);
});

test('checkPublish allows a generated JPEG report and rejects a PNG path', () => {
  const ok = {
    schema: 'mosport-media/daily-report-run@1',
    leagueDay: '2026-11-29',
    publish: true,
    publishFiles: [
      'site/data/daily/2026-11-29.json',
      'site/data/daily/2026-11-29-ig.jpg',
      'site/data/daily/index.json'
    ]
  };
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'daily-publish-'));
  try {
    const okPath = path.join(tmp, 'ok.json');
    fs.writeFileSync(okPath, JSON.stringify(ok));
    assert.equal(R.checkPublish(okPath, 'base').code, 0);
    const bad = { ...ok, publishFiles: ['site/data/daily/2026-11-29.json', 'site/data/daily/2026-11-29-ig.png', 'site/data/daily/index.json'] };
    const badPath = path.join(tmp, 'bad.json');
    fs.writeFileSync(badPath, JSON.stringify(bad));
    assert.throws(() => R.checkPublish(badPath, 'base'), err => err.code === 'PUBLISH_PATH_NOT_ALLOWED');
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});

test('X copy stays within 280 weighted characters and keeps the shared marker and page link', () => {
  const { weightedLength } = require('../../scripts/x-text.js');
  const finals = Array.from({ length: 10 }, (_, i) => ({
    away: 'BOS', home: 'NYK', awayScore: 100 + i, homeScore: 110, tipoff: '2026-11-29T00:00:00Z'
  }));
  const slate = Array.from({ length: 7 }, (_, i) => ({
    away: 'MIA', home: 'CHI', tipoff: '2026-11-30T0' + i + ':00:00Z'
  }));
  const copy = R.buildCopy('2026-11-29', finals, slate);
  assert.match(copy.x, /MOSPORT daily report · 2026-11-29/);
  assert.match(copy.x, /https:\/\/www\.mosport\.app\/daily\.html\?date=2026-11-29/);
  assert.ok(weightedLength(copy.x) <= 280, weightedLength(copy.x));
  assert.doesNotMatch(copy.x, /win probability|%|I think|exclusive/i);
});

test('a delayed scheduled report skips in-progress days, surfaces gaps and is idempotent', async () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'daily-report-scheduled-'));
  try {
    const olderGap = ['0022699100', 'BOS', 'NYK', '2026-11-30T22:00:00Z'];
    const inProgress = ['0022699101', 'LAL', 'GSW', '2026-12-02T00:30:00Z'];
    const site = fixtureSite(tmp, [FINAL_GAME, olderGap, inProgress]);
    writePins(site, { [FINAL_GAME[0]]: fixtureGame(site, ...FINAL_GAME, 112, 108) });
    R.useSiteRoot(site);
    const late = '2026-12-02T03:00:00Z'; // Still Dec 1 ET, Nov 30 is incomplete.
    assert.deepEqual(R.selectScheduledDay(late), { day: '2026-11-29', gaps: ['2026-11-30'] });
    assert.deepEqual(R.selectScheduledDay(late, ['2026-11-29']), { day: '', gaps: ['2026-11-30'] });
    const built = await R.buildReport({ date: '2026-11-29', now: late });
    await R.writeReport(built.report, { skipCard: true });
    assert.deepEqual(R.selectScheduledDay(late), { day: '', gaps: ['2026-11-30'] });
    assert.equal(R.scheduledSocialDay(late), '2026-11-29');
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
    R.useSiteRoot(path.join(root, 'site'));
  }
});

test('scheduled publication includes verified finals and reports unpinned games after the deadline', async t => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'daily-report-partial-'));
  t.after(() => {
    R.useSiteRoot(path.join(root, 'site'));
    fs.rmSync(tmp, { recursive: true, force: true });
  });
  const unpinned = ['0022699102', 'BOS', 'NYK', '2026-11-29T22:00:00Z'];
  const site = fixtureSite(tmp, [FINAL_GAME, unpinned]);
  writePins(site, { [FINAL_GAME[0]]: fixtureGame(site, ...FINAL_GAME, 112, 108) });
  R.useSiteRoot(site);
  assert.deepEqual(R.selectScheduledDay('2026-11-30T08:52:59Z'), { day: '', gaps: ['2026-11-29'] });
  const now = '2026-11-30T08:53:00Z';
  assert.deepEqual(R.selectScheduledDay(now), { day: '2026-11-29', gaps: [] });
  const summaryFile = path.join(tmp, 'summary.json');
  const run = await R.main(['--scheduled', '--date', '2026-11-29', '--now', now,
    '--skip-card', '--write', '--out-report', summaryFile]);
  assert.equal(run.publish, true);
  assert.equal(run.report.finals.length, 1);
  assert.deepEqual(run.report.blocked, [{ nbaGameId: unpinned[0], code: 'PIN_MISSING' }]);
  assert.equal(R.selectScheduledDay(now).day, '');
});

test('scheduled social uses the newest league day only within the current posting window', t => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'daily-social-window-'));
  t.after(() => {
    R.useSiteRoot(path.join(root, 'site'));
    fs.rmSync(tmp, { recursive: true, force: true });
  });
  const site = fixtureSite(tmp, []);
  const dir = path.join(site, 'data/daily');
  fs.mkdirSync(dir);
  const days = ['2026-11-28', '2026-11-29'];
  fs.writeFileSync(path.join(dir, 'index.json'), JSON.stringify({ schema: R.INDEX_SCHEMA, days, latest: days[1] }));
  function write(day, generatedAt) {
    fs.writeFileSync(path.join(dir, day + '.json'), JSON.stringify({ leagueDay: day, generatedAt }));
  }
  R.useSiteRoot(site);
  write(days[0], '2026-11-30T09:15:00Z');
  write(days[1], '2026-11-30T08:00:00Z');
  assert.equal(R.scheduledSocialDay('2026-11-30T09:30:00Z'), days[1]);
  assert.equal(R.scheduledSocialDay('2026-12-01T01:00:00Z'), days[1]);
  assert.equal(R.scheduledSocialDay('2026-12-01T08:00:00Z'), '');
  write(days[0], '2026-12-01T09:00:00Z');
  assert.equal(R.scheduledSocialDay('2026-12-01T09:52:00Z'), '');
  write(days[1], '2026-12-01T10:00:00Z');
  assert.equal(R.scheduledSocialDay('2026-12-01T09:52:00Z'), '');
});
