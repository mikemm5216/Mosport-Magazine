/* The pregame step against the season catalogue as committed, for the night the catalogue was topped up for:
   ET 2026-12-06, games 0022601205–0022601211 (scripts/nba-season-catalog.js, run 2026-12-06 20:46 Taipei).

   The official listing and the seven official game pages are answered from memory with exactly the teams and
   tip-off instants the catalogue rows record; everything else is the real pregame code on a scratch copy of the
   site: the catalogue lookup, the game-page cross-check, the ten-minute cutoff and the schedule contract. */
'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const D = require('../../scripts/nba-daily-results.js');
const Cat = require('../../scripts/nba-season-catalog.js');
const C = require('../../site/js/contracts/contracts.js');

const SITE = path.join(__dirname, '../../site');
const DAY = '2026-12-06';
const NIGHT = ['0022601205', '0022601206', '0022601207', '0022601208', '0022601209', '0022601210', '0022601211'];
const catalog = JSON.parse(fs.readFileSync(path.join(SITE, Cat.CATALOG), 'utf8'));
const etDay = new Intl.DateTimeFormat('en-CA', { timeZone: 'America/New_York' });
const rows = catalog.games.filter(row => etDay.format(new Date(row[3])) === DAY);
const page = props => '<html><script id="__NEXT_DATA__" type="application/json">' +
  JSON.stringify({ props: { pageProps: props } }) + '</script></html>';
const gamePage = (away, home, id) => 'https://www.nba.com/game/' + away.toLowerCase() + '-vs-' + home.toLowerCase() + '-' + id;

function scratch(t, edit) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'mosport-pregame-top-up-'));
  t.after(() => { D.useSiteRoot(SITE); fs.rmSync(dir, { recursive: true, force: true }); });
  for (const rel of ['js/teams.nba.js', 'js/data/result-pins.js', Cat.CATALOG, 'data/nba-game-boxes.json']) {
    fs.mkdirSync(path.dirname(path.join(dir, rel)), { recursive: true });
    fs.copyFileSync(path.join(SITE, rel), path.join(dir, rel));
    fs.chmodSync(path.join(dir, rel), 0o644); // the workflow keeps the real data read-only during tests
  }
  fs.mkdirSync(path.join(dir, 'data/schedules'), { recursive: true });
  // The verified finals of earlier games, so rest days are worked out from the catalogue as in production.
  fs.cpSync(path.join(SITE, 'data/results'), path.join(dir, 'data/results'), { recursive: true });
  for (const name of fs.readdirSync(path.join(dir, 'data/results'))) fs.chmodSync(path.join(dir, 'data/results', name), 0o644);
  if (edit) fs.writeFileSync(path.join(dir, Cat.CATALOG), Cat.serialize(edit(JSON.parse(JSON.stringify(catalog)))));
  D.useSiteRoot(dir);
  return dir;
}
/* The official pages of that night. `change` edits one game's page or card. */
function official(change = {}) {
  const cards = [], routes = {};
  for (const [id, away, home, tipoff] of rows) {
    const card = { gameId: id, gameStatus: 1, gameStatusText: '7:00 pm ET', gameTimeUtc: tipoff,
      awayTeam: { teamTricode: away, score: 0 }, homeTeam: { teamTricode: home, score: 0 } };
    const game = { gameId: id, gameStatus: 1, gameTimeUTC: tipoff, awayTeam: { teamTricode: away }, homeTeam: { teamTricode: home } };
    if (change.card && change.id === id) change.card(card);
    if (change.game && change.id === id) change.game(game);
    cards.push({ cardData: card });
    routes[gamePage(away, home, id)] = page({ game });
  }
  routes['https://www.nba.com/games?date=' + DAY] = page({ selectedDate: DAY, gameCardFeed: { nextPageToken: null, modules: [{ cards }] } });
  const asked = [];
  const fetchImpl = async url => {
    asked.push(url);
    const body = routes[url];
    return { status: body === undefined ? 404 : 200, arrayBuffer: async () => Buffer.from(body ?? 'missing') };
  };
  return { fetchImpl, asked };
}
const clock = start => { let t = Date.parse(start); return () => new Date(t += 1000).toISOString(); };
const states = report => report.games.map(g => [g.gameId, g.state, g.reason]);

test('the committed catalogue holds that night as the official listing gave it', () => {
  assert.deepEqual(rows.map(row => row[0]), NIGHT);
  assert.deepEqual(rows.map(row => row.slice(1, 4).join(' ')), [
    'PHX HOU 2026-12-06T20:30:00Z', 'MIL UTA 2026-12-06T22:00:00Z', 'ORL CLE 2026-12-06T23:00:00Z', 'WAS NYK 2026-12-06T23:00:00Z',
    'LAC MIN 2026-12-07T00:00:00Z', 'LAL OKC 2026-12-07T00:00:00Z', 'SAC DEN 2026-12-07T02:00:00Z']);
  // Every one of them cites the 12/6 listing as it was read, with its receive time and byte hash.
  const source = catalog.sources[rows[0][4]];
  assert.ok(rows.every(row => row[4] === rows[0][4]));
  assert.deepEqual([source.url, source.observedAt, source.sha256],
    ['https://www.nba.com/games?date=2026-12-06', '2026-12-06T12:46:45.107Z', 'edf52a943097932aa7c3ebbe9708fa33fc49c60dc042289bd3367c83d71333db']);
});

test('the 02:07 Taipei pregame round captures all seven games; without the top-up it captured none', async t => {
  const dir = scratch(t);
  const net = official();
  const now = clock('2026-12-06T18:07:00.000Z'); // 02:07 Taipei on 12/7, the last round before the first tip-off
  // analysis: true is how the workflow runs the step (nba-daily-results.js main). ESPN and the standings feeds
  // are not answered here, so each frozen analysis carries the schedule facts only and its rule abstains.
  const report = await D.pregame(DAY, { fetchImpl: net.fetchImpl, now, analysis: true });
  assert.deepEqual(states(report), NIGHT.map(id => [id, 'CAPTURED', undefined]));
  // The listing first, and each game's own official page is read: the cross-check is not skipped.
  assert.equal(net.asked[0], 'https://www.nba.com/games?date=' + DAY);
  for (const [id, away, home] of rows) assert.ok(net.asked.includes(gamePage(away, home, id)), id);
  assert.deepEqual(D.apply(report, now).sort(), NIGHT.flatMap(id => ['data/analysis/' + id + '.json', 'data/schedules/' + id + '.json']).sort());
  for (const [id, away, home, tipoff] of rows) {
    const entry = JSON.parse(fs.readFileSync(path.join(dir, 'data/schedules', id + '.json'), 'utf8'));
    assert.deepEqual([entry.game.gameId, entry.game.away, entry.game.home, entry.game.tipoff, entry.validUntil], [id, away, home, tipoff, tipoff]);
    assert.equal(entry.source.originalUrl, gamePage(away, home, id));
    assert.ok(Date.parse(entry.source.observedAt) < Date.parse(tipoff));
    assert.deepEqual(C.validateSchedule(entry, { now: '2026-12-06T18:10:00Z' }), []);
    D.assertSavedPregame(entry, tipoff); // what the results step will require of it after the final
    const analysis = JSON.parse(fs.readFileSync(path.join(dir, 'data/analysis', id + '.json'), 'utf8'));
    assert.deepEqual([analysis.nbaGameId, analysis.away, analysis.home, analysis.tipoffAt, analysis.postgame], [id, away, home, tipoff, null]);
    assert.ok(Date.parse(analysis.pregame.frozenAt) + 10 * 60 * 1000 <= Date.parse(tipoff));
    assert.deepEqual(analysis.pregame.sources[0], { label: 'NBA game page', url: gamePage(away, home, id), observedAt: entry.source.observedAt });
    // Rest days come from the catalogue and the verified finals; each witness is a source the catalogue itself
    // recorded for that team's previous game.
    assert.ok(Number.isInteger(analysis.pregame.facts.away.restDays) && Number.isInteger(analysis.pregame.facts.home.restDays), id);
    const witnesses = analysis.pregame.sources.filter(source => source.label === 'NBA season schedule (prior game)');
    assert.ok(witnesses.length >= 1, id);
    for (const witness of witnesses)
      assert.ok(catalog.sources.some(source => source.url === witness.url && source.observedAt === witness.observedAt), id);
  }
  // A second round finds them saved and writes nothing more.
  const again = await D.pregame(DAY, { fetchImpl: official().fetchImpl, now: clock('2026-12-06T18:37:00.000Z'), analysis: true });
  assert.deepEqual(states(again), NIGHT.map(id => [id, 'ALREADY_SAVED', undefined]));

  // The catalogue as it was before the top-up: the same official pages, and every game is refused.
  scratch(t, before => {
    const first = Math.min(...rows.map(row => row[4]));
    before.games = before.games.filter(row => row[4] < first);
    before.sources = before.sources.slice(0, first);
    return before;
  });
  const missing = await D.pregame(DAY, { fetchImpl: official().fetchImpl, now: clock('2026-12-06T18:07:00.000Z'), analysis: true });
  assert.deepEqual(states(missing), NIGHT.map(id => [id, 'BLOCKED', 'SEASON_CATALOG_MISSING']));
});

test('the cutoff and the cross-checks still decide: nothing is captured on the catalogue row alone', async t => {
  scratch(t);
  const rest = NIGHT.slice(1).map(id => [id, 'CAPTURED', undefined]);
  // 04:21 Taipei: nine minutes before PHX@HOU. That game is refused; the later ones are still in time.
  const late = await D.pregame(DAY, { fetchImpl: official().fetchImpl, now: clock('2026-12-06T20:20:55.000Z') });
  assert.deepEqual(states(late), [[NIGHT[0], 'BLOCKED', 'TOO_CLOSE_TO_TIPOFF'], ...rest]);
  // After its tip-off the listing no longer shows it as scheduled.
  const started = await D.pregame(DAY, { fetchImpl: official({ id: NIGHT[0], card: c => { c.gameStatus = 2; } }).fetchImpl, now: clock('2026-12-06T20:40:00.000Z') });
  assert.deepEqual(states(started)[0], [NIGHT[0], 'SKIPPED_NOT_SCHEDULED', undefined]);

  const at = '2026-12-06T18:07:00.000Z';
  const first = async change => states(await D.pregame(DAY, { fetchImpl: official({ id: NIGHT[0], ...change }).fetchImpl, now: clock(at) }))[0];
  // The listing disagrees with the catalogue row.
  assert.deepEqual(await first({ card: c => { c.gameTimeUtc = '2026-12-06T21:00:00Z'; } }), [NIGHT[0], 'BLOCKED', 'SEASON_CATALOG_CONFLICT']);
  assert.deepEqual(await first({ card: c => { [c.awayTeam, c.homeTeam] = [c.homeTeam, c.awayTeam]; } }), [NIGHT[0], 'BLOCKED', 'SEASON_CATALOG_CONFLICT']);
  // The game's own page disagrees with the listing, or no longer shows a scheduled game.
  assert.deepEqual(await first({ game: g => { g.gameTimeUTC = '2026-12-06T21:00:00Z'; } }), [NIGHT[0], 'BLOCKED', 'GAME_PAGE_TIPOFF_MISMATCH: ' + NIGHT[0]]);
  assert.deepEqual(await first({ game: g => { g.gameStatus = 2; } }), [NIGHT[0], 'BLOCKED', 'GAME_PAGE_NOT_SCHEDULED']);
  assert.match((await first({ game: g => { g.awayTeam.teamTricode = 'BOS'; } }))[2], /^GAME_PAGE_/);
});
