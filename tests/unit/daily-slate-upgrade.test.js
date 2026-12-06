/* A published daily report freezes tonight's slate. When the report is published before the pregame capture of
   that slate, its games are frozen with scheduleSource "season"; the capture later turns the repository's slate
   to "pregame". The public build must accept exactly that and nothing else (2026-12-06: the ET 12/4 report was
   frozen at 16:44 Taipei, the capture of BOS@DET / MEM@POR came at 04:16, and every public-build test failed with
   DAILY_SLATE_MISMATCH, so the pregame files could not be published). */
'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawnSync } = require('node:child_process');

const root = path.resolve(__dirname, '../..');
const Report = require('../../scripts/nba-daily-report.js');
const Results = require('../../scripts/nba-daily-results.js');

// The real case: the two NBA Cup games of ET 2026-12-05, as the ET 12/4 report froze them.
const DAY = '2026-12-04', SLATE_DAY = '2026-12-05', BOS = '0022601201', MEM = '0022601204';
const OBSERVED = '2026-12-05T20:16:40.000Z';   // 04:16 Taipei, before both tip-offs
const frozenReport = () => JSON.parse(fs.readFileSync(path.join(root, 'site/data/daily', DAY + '.json'), 'utf8'));

/** A pregame schedule entry exactly as the daily workflow writes it (nba-daily-results.js scheduleEntry). */
const pregameEntry = (game, observedAt = OBSERVED) =>
  Results.scheduleEntry({ gameId: game.nbaGameId, away: game.away, home: game.home, tipoff: game.tipoff }, { observedAt });

test('the ET 12/4 report is frozen from the season catalogue (the case this file guards)', () => {
  const report = frozenReport();
  assert.equal(report.slateDay, SLATE_DAY);
  assert.deepEqual(report.slate.map(g => [g.nbaGameId, g.away, g.home, g.tipoff, g.scheduleSource]), [
    [BOS, 'BOS', 'DET', '2026-12-06T00:30:00Z', 'season'],
    [MEM, 'MEM', 'POR', '2026-12-06T03:00:00Z', 'season']]);
});

test('slateDrift: identical slates and a season -> pregame observation pass; every real change is a mismatch', () => {
  const frozen = frozenReport().slate;
  const observed = frozen.map(g => ({ ...g, scheduleSource: 'pregame' }));
  const change = (list, i, patch) => list.map((g, at) => (at === i ? { ...g, ...patch } : g));
  assert.equal(Report.slateDrift(frozen, structuredClone(frozen)), null);
  assert.equal(Report.slateDrift(observed, structuredClone(observed)), null);
  assert.equal(Report.slateDrift([], []), null);
  // The one tolerated difference: both games, or only one of them, observed since the report was frozen.
  assert.equal(Report.slateDrift(frozen, observed), null);
  assert.equal(Report.slateDrift(frozen, change(frozen, 0, { scheduleSource: 'pregame' })), null);
  assert.equal(Report.slateDrift(frozen, change(frozen, 1, { scheduleSource: 'pregame' })), null);

  const mismatches = {
    'a game replaced by another game': [frozen, change(observed, 1, { nbaGameId: '0022601203', away: 'SAS', home: 'DAL', officialUrl: 'https://www.nba.com/game/sas-vs-dal-0022601203' })],
    'another game id, same teams and time': [frozen, change(observed, 0, { nbaGameId: '0022609999' })],
    'a game dropped': [frozen, observed.slice(0, 1)],
    'a game added': [frozen, [...observed, { ...observed[1], nbaGameId: '0022601205' }]],
    'no games left': [frozen, []],
    'games in another order': [frozen, [observed[1], observed[0]]],
    'away team changed': [frozen, change(observed, 0, { away: 'NYK' })],
    'home and away swapped': [frozen, change(observed, 0, { away: 'DET', home: 'BOS' })],
    'tip-off moved by 30 minutes': [frozen, change(observed, 0, { tipoff: '2026-12-06T01:00:00Z' })],
    'tip-off moved to another day': [frozen, change(observed, 1, { tipoff: '2026-12-07T03:00:00Z' })],
    'same instant written differently': [frozen, change(observed, 0, { tipoff: '2026-12-06T00:30:00.000Z' })],
    'official link changed': [frozen, change(observed, 0, { officialUrl: 'https://www.nba.com/game/bos-vs-det-0022601299' })],
    'official link missing': [frozen, observed.map((g, i) => (i ? g : { nbaGameId: g.nbaGameId, away: g.away, home: g.home, tipoff: g.tipoff, scheduleSource: 'pregame' }))],
    'an extra field on a game': [frozen, change(observed, 0, { note: 'x' })],
    'unknown schedule source': [frozen, change(frozen, 0, { scheduleSource: 'manual' })],
    'tip-off moved while still from the catalogue': [frozen, change(frozen, 0, { tipoff: '2026-12-06T01:00:00Z' })],
    // The other direction is not an upgrade: a report frozen from a pregame observation that is no longer there.
    'pregame back to season': [observed, frozen],
    'pregame back to season, one game': [observed, change(observed, 1, { scheduleSource: 'season' })],
    'not a list': [frozen, null],
    'frozen slate not a list': [undefined, observed],
    'a hole in the list': [frozen, [observed[0], null]]
  };
  for (const [name, [was, now]] of Object.entries(mismatches))
    assert.equal(typeof Report.slateDrift(was, now), 'string', name);
  assert.match(Report.slateDrift(frozen, mismatches['tip-off moved by 30 minutes'][1]), /^tipoff #0 0022601201$/);
  assert.match(Report.slateDrift(frozen, mismatches['a game dropped'][1]), /^GAME_COUNT 2 -> 1$/);
});

/** A scratch site holding only what tonightSlate reads. Files are written fresh, so the scratch tree is writable
 *  even when the daily workflow has made the repository's data read-only before the tests. */
function scratchSite(t) {
  const site = fs.mkdtempSync(path.join(os.tmpdir(), 'mosport-slate-'));
  t.after(() => fs.rmSync(site, { recursive: true, force: true }));
  for (const rel of ['js/teams.nba.js', 'data/nba-season-2026-27.json']) {
    fs.mkdirSync(path.dirname(path.join(site, rel)), { recursive: true });
    fs.writeFileSync(path.join(site, rel), fs.readFileSync(path.join(root, 'site', rel)));
  }
  fs.mkdirSync(path.join(site, 'data/schedules'));
  return site;
}

test('the slate the repository computes: a real pregame capture is accepted against the frozen report, a changed game is not', t => {
  const site = scratchSite(t);
  const put = entry => fs.writeFileSync(path.join(site, 'data/schedules', entry.game.gameId + '.json'), JSON.stringify(entry, null, 2) + '\n');
  Report.useSiteRoot(site);
  t.after(() => Report.useSiteRoot(path.join(root, 'site')));
  const frozen = frozenReport().slate;

  // Before the capture the repository's slate is the frozen one, byte for byte.
  assert.deepEqual(Report.tonightSlate(SLATE_DAY), frozen);
  // After the capture of one game, then of both, written by the workflow's own entry builder.
  put(pregameEntry(frozen[0]));
  assert.deepEqual(Report.tonightSlate(SLATE_DAY).map(g => g.scheduleSource), ['pregame', 'season']);
  assert.equal(Report.slateDrift(frozen, Report.tonightSlate(SLATE_DAY)), null);
  put(pregameEntry(frozen[1]));
  const observed = Report.tonightSlate(SLATE_DAY);
  assert.deepEqual(observed, frozen.map(g => ({ ...g, scheduleSource: 'pregame' })));
  assert.equal(Report.slateDrift(frozen, observed), null);
  // What the gate did before this change: an exact comparison, which is why the capture could not be published.
  assert.notEqual(JSON.stringify(observed), JSON.stringify(frozen));

  // A saved observation with another tip-off: the slate really changed after the report was published.
  put(pregameEntry({ ...frozen[0], tipoff: '2026-12-06T01:00:00Z' }));
  assert.match(Report.slateDrift(frozen, Report.tonightSlate(SLATE_DAY)), /^tipoff #0 0022601201$/);
  put(pregameEntry(frozen[0]));
  assert.equal(Report.slateDrift(frozen, Report.tonightSlate(SLATE_DAY)), null);

  // The catalogue itself changed: a game left the day, another joined it, the visiting team changed.
  const catalogPath = path.join(site, 'data/nba-season-2026-27.json');
  const original = fs.readFileSync(catalogPath, 'utf8');
  const withCatalog = (edit, check) => {
    const catalog = JSON.parse(original);
    edit(catalog.games);
    fs.writeFileSync(catalogPath, JSON.stringify(catalog));
    try { check(Report.slateDrift(frozen, Report.tonightSlate(SLATE_DAY))); } finally { fs.writeFileSync(catalogPath, original); }
  };
  withCatalog(games => { games.splice(games.findIndex(row => row[0] === MEM), 1); }, drift => assert.match(drift, /^GAME_COUNT 2 -> 1$/));
  withCatalog(games => { games.find(row => row[0] === MEM)[3] = '2026-12-07T03:00:00Z'; }, drift => assert.match(drift, /^GAME_COUNT 2 -> 1$/));
  withCatalog(games => { games.push(['0022601299', 'NYK', 'ORL', '2026-12-06T01:30:00Z']); }, drift => assert.match(drift, /^GAME_COUNT 2 -> 3$/));
  withCatalog(games => { games.find(row => row[0] === BOS)[1] = 'NYK'; }, drift => assert.match(drift, /^away #0 0022601201$/));
  assert.equal(Report.slateDrift(frozen, Report.tonightSlate(SLATE_DAY)), null);

  // A report frozen from the pregame observation, whose observation is then gone, is a mismatch.
  fs.rmSync(path.join(site, 'data/schedules', BOS + '.json'));
  assert.match(Report.slateDrift(observed, Report.tonightSlate(SLATE_DAY)), /^scheduleSource #0 0022601201$/);
});

/** The whole repository tree the public build reads, copied and made writable (the daily workflow makes the
 *  repository's data read-only before the tests and a copy keeps the modes). */
function scratchRepo(t) {
  const repo = fs.mkdtempSync(path.join(os.tmpdir(), 'mosport-build-'));
  t.after(() => fs.rmSync(repo, { recursive: true, force: true }));
  for (const name of ['site', 'scripts', 'data', 'package.json'])
    if (fs.existsSync(path.join(root, name))) fs.cpSync(path.join(root, name), path.join(repo, name), { recursive: true });
  (function writable(p) {
    const st = fs.lstatSync(p);
    if (st.isSymbolicLink()) return;
    fs.chmodSync(p, st.mode | 0o200);
    if (st.isDirectory()) for (const name of fs.readdirSync(p)) writable(path.join(p, name));
  })(repo);
  if (fs.existsSync(path.join(root, 'node_modules'))) fs.symlinkSync(path.join(root, 'node_modules'), path.join(repo, 'node_modules'));
  let n = 0;
  const build = () => {
    const env = { ...process.env };
    delete env.CI; delete env.VERCEL;
    const run = spawnSync(process.execPath, [path.join(repo, 'scripts/build-public-release.js'), path.join(repo, 'out-' + n++)],
      { cwd: repo, env, encoding: 'utf8' });
    return { ok: run.status === 0, text: (run.stdout + run.stderr).trim().split('\n').at(-1) };
  };
  return { repo, site: path.join(repo, 'site'), build };
}

test('public build: the frozen ET 12/4 report passes once its two games have their pregame capture; a changed slate still fails', t => {
  const { site, build } = scratchRepo(t);
  const reportPath = path.join(site, 'data/daily', DAY + '.json');
  const frozenBytes = fs.readFileSync(reportPath, 'utf8');
  const frozen = JSON.parse(frozenBytes).slate;
  // Bring the scratch tree to the state the 04:16 run wrote: both slate games have a saved pregame schedule.
  for (const game of frozen) {
    const file = path.join(site, 'data/schedules', game.nbaGameId + '.json');
    if (!fs.existsSync(file)) fs.writeFileSync(file, JSON.stringify(pregameEntry(game), null, 2) + '\n');
  }
  Report.useSiteRoot(site);
  t.after(() => Report.useSiteRoot(path.join(root, 'site')));
  assert.deepEqual(Report.tonightSlate(SLATE_DAY).map(g => g.scheduleSource), ['pregame', 'pregame']);
  assert.deepEqual(frozen.map(g => g.scheduleSource), ['season', 'season']);

  const passed = build();
  assert.ok(passed.ok, passed.text);
  assert.match(passed.text, /^PUBLIC_VERCEL_CANDIDATE_OK files=\d+/);

  // The gate is still there. A report whose frozen slate names another game, another tip-off, one game fewer, or
  // claims a pregame observation for a game listed with other teams is refused with the same error as before.
  const tamper = edit => {
    const report = JSON.parse(frozenBytes);
    edit(report.slate);
    fs.writeFileSync(reportPath, JSON.stringify(report, null, 2) + '\n');
    try { return build(); } finally { fs.writeFileSync(reportPath, frozenBytes); }
  };
  for (const [name, edit] of Object.entries({
    'another game in the frozen slate': slate => { slate[1] = { ...slate[1], nbaGameId: '0022601203', away: 'SAS', home: 'DAL', officialUrl: 'https://www.nba.com/game/sas-vs-dal-0022601203' }; },
    'another tip-off in the frozen slate': slate => { slate[0].tipoff = '2026-12-06T01:00:00Z'; },
    'a game missing from the frozen slate': slate => { slate.pop(); },
    'other teams in the frozen slate': slate => { slate[0].away = 'NYK'; },
    'another link in the frozen slate': slate => { slate[0].officialUrl = 'https://www.nba.com/game/bos-vs-det-0022601299'; }
  })) {
    const refused = tamper(edit);
    assert.ok(!refused.ok, name);
    assert.equal(refused.text, 'PUBLIC_VERCEL_BLOCKED: DAILY_SLATE_MISMATCH: ' + DAY, name);
  }
  // Restored report: the build passes again.
  assert.ok(build().ok);
});
