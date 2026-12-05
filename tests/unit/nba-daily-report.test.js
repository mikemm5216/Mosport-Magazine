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
    assert.match(built.report.copy.instagram, /Official NBA results, cross-checked against ESPN/);
    assert.match(built.report.copy.instagram, /Link in bio/);
    assert.doesNotMatch(built.report.copy.instagram, /https?:\/\//);
    assert.ok(built.report.copy.threads.length <= 500);
    assert.doesNotMatch(built.report.copy.threads, /win probability|I think|exclusive/i);
    const written = await R.writeReport(built.report, { skipCard: true });
    assert.equal(written.wrote, true);
    const saved = JSON.parse(fs.readFileSync(path.join(site, 'data/daily/2026-11-29.json'), 'utf8'));
    assert.equal(saved.finals[0].home, 'CLE');
    const idx = JSON.parse(fs.readFileSync(path.join(site, 'data/daily/index.json'), 'utf8'));
    assert.deepEqual(idx.days, ['2026-11-29']);
    assert.equal(idx.latest, '2026-11-29');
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

test('oversized Instagram copy keeps the bio CTA and other platforms keep their URLs', () => {
  const finals = Array.from({ length: 120 }, () => ({
    away: 'BOS', home: 'NYK', awayScore: 100, homeScore: 110
  }));
  const copy = R.buildCopy('2026-11-29', finals, []);
  assert.ok(copy.instagram.length <= 2200);
  assert.match(copy.instagram, /Official NBA results, cross-checked against ESPN/);
  assert.match(copy.instagram, /Link in bio/);
  assert.doesNotMatch(copy.instagram, /https?:\/\//);
  assert.ok(copy.threads.includes(copy.threadsUrl));
  assert.ok(copy.x.includes(copy.xPageUrl));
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

test('bot PR paths: the daily files plus that day\'s social columns, nothing else', () => {
  const ok = ['site/data/daily/index.json', 'site/data/daily/2026-12-01.json', 'site/data/daily/2026-12-01-ig.jpg',
    'site/data/social/2026-12-01.json', 'site/data/social/2026-12-01-results.jpg', 'site/data/social/2026-12-01-schedule.jpg'];
  for (const f of ok) assert.match(f, R.PUBLISH_PATH_RE);
  for (const f of ['site/data/social/index.json', 'site/data/social/2026-12-01-focus.jpg', 'site/data/social/2026-12-01.png',
    'site/data/social/README.md', 'site/data/results/0022600319.json', 'site/data/social/../daily/x.json'])
    assert.doesNotMatch(f, R.PUBLISH_PATH_RE);
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'daily-publish-'));
  try {
    const file = path.join(dir, 'run.json');
    fs.writeFileSync(file, JSON.stringify({ schema: 'mosport-media/daily-report-run@1', publishFiles: ok }));
    assert.equal(R.checkPublish(file).code, 0);
    fs.writeFileSync(file, JSON.stringify({ schema: 'mosport-media/daily-report-run@1', publishFiles: [...ok, 'site/data/social/x.txt'] }));
    assert.throws(() => R.checkPublish(file), /PUBLISH_PATH_NOT_ALLOWED/);
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
  // The workflow patch allowlist names the same social paths.
  const yaml = fs.readFileSync(path.join(root, '.github/workflows/nba-daily-report.yml'), 'utf8');
  assert.ok(yaml.includes('site/data/social/[0-9]{4}-[0-9]{2}-[0-9]{2}(\\.json|-(results|schedule)\\.jpg)'));
  assert.match(yaml, /DATA_PATHS: site\/data\/daily site\/data\/social\n/);
  assert.match(R.prBody({ leagueDay: '2026-12-01', finals: 8, slateDay: '2026-12-02', slate: 11, reportSha256: 'a'.repeat(64), socialSha256: 'b'.repeat(64) }),
    /Social columns \(site\/data\/social\/2026-12-01\.json\) sha256 `b{64}`/);
});

test('writeReport writes the social columns from the exact daily bytes it just wrote (renderer stubbed)', async () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'daily-report-social-'));
  const Social = require('../../scripts/daily-social-columns.js');
  const real = Social.writeSocial;
  try {
    const site = fixtureSite(tmp, [FINAL_GAME, ['0022699004', 'BOS', 'NYK', '2026-11-30T23:00:00Z']]);
    const pin = fixtureGame(site, ...FINAL_GAME, 112, 108);
    writePins(site, { [FINAL_GAME[0]]: pin });
    R.useSiteRoot(site);
    const built = await R.buildReport({ date: '2026-11-29', now: NOW });
    let seen;
    Social.writeSocial = async (report, bytes, opts) => { seen = { report, bytes, opts }; return { files: ['data/social/2026-11-29.json'] }; };
    // The English card renderer reads the brand mark and fonts from the site root.
    for (const dir of ['assets/brand', 'assets/fonts', 'css']) fs.cpSync(path.join(root, 'site', dir), path.join(site, dir), { recursive: true });
    const written = await R.writeReport(built.report, {});
    assert.ok(written.files.includes('data/social/2026-11-29.json'));
    assert.deepEqual(seen.bytes, fs.readFileSync(path.join(site, 'data/daily/2026-11-29.json')));
    assert.equal(seen.opts.siteRoot, site);
    const skipped = await R.writeReport(built.report, { skipCard: true });
    assert.ok(!skipped.files.some(f => f.startsWith('data/social/')));
  } finally {
    Social.writeSocial = real;
    fs.rmSync(tmp, { recursive: true, force: true });
    R.useSiteRoot(path.join(root, 'site'));
  }
});

/* ---------- 今日賽程 does not depend on last night's results (DOT review 2026-12-02, PR #123) ---------- */
test('no finals last night: the scheduled run still writes the 今日賽程 social column from the official schedule', async () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'daily-report-schedule-only-'));
  const Social = require('../../scripts/daily-social-columns.js');
  const real = Social.writeSocial;
  try {
    // Nothing was played on ET 2026-11-29; two games are on the official schedule for ET 2026-11-30.
    const site = fixtureSite(tmp, [['0022699004', 'BOS', 'NYK', '2026-11-30T23:00:00Z'], ['0022699005', 'LAL', 'DEN', '2026-12-01T02:00:00Z']]);
    writePins(site, {});
    R.useSiteRoot(site);
    const calls = [];
    Social.writeSocial = async (report, bytes, opts) => {
      calls.push({ report, bytes });
      const rel = 'data/social/' + report.leagueDay + '.json';
      fs.mkdirSync(path.join(opts.siteRoot, 'data/social'), { recursive: true });
      fs.writeFileSync(path.join(opts.siteRoot, rel), JSON.stringify({ columns: { schedule: { slateDay: report.slateDay } } }));
      return { files: [rel, 'data/social/' + report.leagueDay + '-schedule.jpg'] };
    };
    const out = path.join(tmp, 'run.json');
    const run = await R.main(['--schedule-only', '--write', '--now', NOW, '--out-report', out]);
    assert.equal(run.publish, true);
    assert.equal(calls.length, 1);
    assert.equal(calls[0].bytes, null); // no daily JSON: schedule-only source
    assert.equal(calls[0].report.leagueDay, '2026-11-29');
    assert.equal(calls[0].report.slateDay, '2026-11-30');
    assert.deepEqual(calls[0].report.finals, []);
    assert.deepEqual(calls[0].report.slate.map(g => g.nbaGameId), ['0022699004', '0022699005']);
    const summary = JSON.parse(fs.readFileSync(out, 'utf8'));
    assert.equal(summary.reason, 'SOCIAL_SCHEDULE_ADDED');
    assert.deepEqual(summary.publishFiles, ['site/data/social/2026-11-29.json', 'site/data/social/2026-11-29-schedule.jpg']);
    assert.ok(!fs.existsSync(path.join(site, 'data/daily/2026-11-29.json')));
    assert.equal(R.checkPublish(out).code, 0);
    assert.equal(R.prTitle(summary), 'Social 今日賽程 column for ET slate 2026-11-30 (no daily report in this run)');
    assert.match(R.prBody(summary), /site\/data\/social\/2026-11-29\.json\) sha256 `[0-9a-f]{64}`/);
    // Second slot the same day: the column is already there, nothing is written or published again.
    const again = await R.main(['--schedule-only', '--write', '--now', '2026-11-30T08:57:00Z']);
    assert.equal(again.publish, false);
    assert.equal(calls.length, 1);
    // An open, not yet merged bot PR already carries this file: the retry slot builds nothing, so no second PR.
    fs.rmSync(path.join(site, 'data/social'), { recursive: true });
    const pending = await R.main(['--schedule-only', '--write', '--now', '2026-11-30T08:57:00Z', '--pending-social', '2026-11-29']);
    assert.equal(pending.publish, false);
    assert.equal(calls.length, 1);
    assert.ok(!fs.existsSync(path.join(site, 'data/social')));
    assert.deepEqual(await R.ensureScheduleSocial('2026-11-30T08:57:00Z', ['2026-11-29']), { day: '2026-11-29', slateDay: '2026-11-30', files: [], pending: true });
    // A pending file for another day does not hide this one.
    assert.equal((await R.ensureScheduleSocial('2026-11-30T08:57:00Z', ['2026-11-28'])).files.length, 2);
    assert.equal(calls.length, 2);
    // A dry run writes nothing.
    fs.rmSync(path.join(site, 'data/social'), { recursive: true });
    const dry = await R.main(['--schedule-only', '--now', NOW]);
    assert.equal(dry.publish, false);
    assert.equal(calls.length, 2);
  } finally {
    Social.writeSocial = real;
    fs.rmSync(tmp, { recursive: true, force: true });
    R.useSiteRoot(path.join(root, 'site'));
  }
});

test('ensureScheduleSocial: zero games writes nothing; an existing daily JSON is used as the source', async () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'daily-report-ensure-'));
  const Social = require('../../scripts/daily-social-columns.js');
  const real = Social.writeSocial;
  try {
    const site = fixtureSite(tmp, [FINAL_GAME]); // nothing scheduled for ET 2026-11-30
    writePins(site, {});
    R.useSiteRoot(site);
    const calls = [];
    Social.writeSocial = async (report, bytes) => { calls.push({ report, bytes }); return { files: ['data/social/' + report.leagueDay + '.json'] }; };
    assert.deepEqual(await R.ensureScheduleSocial(NOW), { day: '2026-11-29', slateDay: '2026-11-30', files: [] });
    assert.equal(calls.length, 0);
    // The daily JSON for that ET day is already published but has no social file: both columns come from its bytes.
    fs.mkdirSync(path.join(site, 'data/daily'), { recursive: true });
    const daily = Buffer.from(JSON.stringify({ schema: R.SCHEMA, leagueDay: '2026-11-29', slateDay: '2026-11-30', finals: [], slate: [] }));
    fs.writeFileSync(path.join(site, 'data/daily/2026-11-29.json'), daily);
    const made = await R.ensureScheduleSocial(NOW);
    assert.deepEqual(made.files, ['data/social/2026-11-29.json']);
    assert.deepEqual(calls[0].bytes, daily);
  } finally {
    Social.writeSocial = real;
    fs.rmSync(tmp, { recursive: true, force: true });
    R.useSiteRoot(path.join(root, 'site'));
  }
});

test('workflow: scheduled report runs always reach the generate step and ask for the 今日賽程 column', () => {
  const yaml = fs.readFileSync(path.join(root, '.github/workflows/nba-daily-report.yml'), 'utf8');
  const verify = yaml.slice(yaml.indexOf('\n  report_verify:\n'), yaml.indexOf('\n  report_publish:\n'));
  assert.ok(verify.includes("if: github.event_name == 'workflow_dispatch' || github.event_name == 'schedule'"));
  assert.ok(verify.includes('if [ -n "$DATE" ]; then args+=(--scheduled --ensure-schedule); else args+=(--schedule-only); fi'));
  // Social files carried by an open bot PR are passed on so they are not built (and PR'd) twice.
  assert.ok(verify.includes('select(test("^site/data/social/[0-9]{4}-[0-9]{2}-[0-9]{2}[.]json$"))'));
  assert.ok(verify.includes('echo "social_pending=$open_social" >> "$GITHUB_OUTPUT"'));
  assert.ok(verify.includes('args+=(--pending-social "$d")'));
  const social = yaml.slice(yaml.indexOf('\n  social:\n'), yaml.indexOf('\n  social_alert:\n'));
  // The 今日賽程 slot selects its file from the official schedule, not from the daily report index.
  assert.ok(social.includes('date=$(node scripts/nba-daily-social.js --scheduled-day --column "$column" --run-created-at "$TASK_TIME")'));
});
