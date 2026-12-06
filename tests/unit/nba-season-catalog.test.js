/* scripts/nba-season-catalog.js: the season catalogue gains the games the league has fixed since it was
   compiled, from the official day listing, and nothing else about it changes. Every case runs on a scratch
   site with a small fixed catalogue, so the committed catalogue's own contents do not decide the outcome. */
'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const crypto = require('node:crypto');
const Cat = require('../../scripts/nba-season-catalog.js');
const D = require('../../scripts/nba-daily-results.js');
const Slots = require('../../scripts/nba-daily-slots.js');
const { compileSeason } = require('../../scripts/release-nba-season.js');

const SITE = path.join(__dirname, '../../site');
const sha = bytes => crypto.createHash('sha256').update(bytes).digest('hex');
const H = c => c.repeat(64);
const BASE = {
  schema: 'mosport-b/nba-season-catalog@1',
  sources: [
    { url: 'https://www.nba.com/pistons/schedule', observedAt: '2026-11-28T06:03:47.625Z', sha256: H('a') },
    { url: 'https://www.nba.com/blazers/schedule', observedAt: '2026-11-28T06:03:50.000Z', sha256: H('b') },
    { url: 'https://www.nba.com/games?date=2026-12-08', observedAt: '2026-11-28T06:05:39.581Z', sha256: H('c') },
    { url: 'https://www.nba.com/games?date=2026-12-11', observedAt: '2026-11-28T06:05:39.661Z', sha256: H('d') }
  ],
  games: [
    ['0022601201', 'BOS', 'DET', '2026-12-06T00:30:00Z', 0],
    ['0022601204', 'MEM', 'POR', '2026-12-06T03:00:00Z', 1]
  ],
  pending: [
    ['0022601229', 'Semifinal', '2026-12-08', null, 2],
    ['0022601230', 'Semifinal', '2026-12-08', null, 2],
    ['0062600001', 'Championship', '2026-12-11', '2026-12-12T01:00:00Z', 3]
  ]
};
const page = props => '<html><script id="__NEXT_DATA__" type="application/json">' +
  JSON.stringify({ props: { pageProps: props } }) + '</script></html>';
const card = (gameId, away, home, gameTimeUtc, more = {}) => ({ gameId, gameStatus: 1, gameStatusText: '3:30 pm ET', gameTimeUtc,
  awayTeam: { teamTricode: away, score: 0 }, homeTeam: { teamTricode: home, score: 0 }, ...more });
const listing = (day, cards, more = {}) => Buffer.from(page({ selectedDate: day,
  gameCardFeed: { nextPageToken: null, modules: [{ cards: cards.map(cardData => ({ cardData })) }] }, ...more }));
const DEC6 = [card('0022601205', 'PHX', 'HOU', '2026-12-06T20:30:00Z'), card('0022601206', 'MIL', 'UTA', '2026-12-07T02:00:00Z')];
const DEC7 = [card('0022601212', 'MIA', 'IND', '2026-12-07T22:00:00Z')];

function scratch(t, catalog = BASE) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'mosport-season-catalog-'));
  t.after(() => { D.useSiteRoot(SITE); fs.rmSync(dir, { recursive: true, force: true }); });
  fs.mkdirSync(path.join(dir, 'data'), { recursive: true });
  fs.mkdirSync(path.join(dir, 'js'));
  fs.copyFileSync(path.join(SITE, 'js/teams.nba.js'), path.join(dir, 'js/teams.nba.js'));
  fs.writeFileSync(path.join(dir, Cat.CATALOG), Cat.serialize(catalog));
  return dir;
}
const text = dir => fs.readFileSync(path.join(dir, Cat.CATALOG), 'utf8');
/* pages: { [day]: Buffer | { status } }. Each response is received one second after the previous one. */
function web(pages, start = '2026-12-06T12:50:00.000Z') {
  let n = 0;
  const asked = [];
  return {
    asked,
    clock: () => new Date(Date.parse(start) + 1000 * n++).toISOString(),
    fetchImpl: async url => {
      asked.push(url);
      const day = url.replace('https://www.nba.com/games?date=', '');
      const hit = pages[day];
      if (!hit) return { status: 404, arrayBuffer: async () => new ArrayBuffer(0) };
      const body = Buffer.isBuffer(hit) ? hit : Buffer.from('');
      return { status: Buffer.isBuffer(hit) ? 200 : hit.status, arrayBuffer: async () => body.buffer.slice(body.byteOffset, body.byteOffset + body.length) };
    }
  };
}
const blocked = (promise, pattern) => assert.rejects(promise, e => e instanceof D.Blocked && pattern.test(e.message));

test('the committed catalogue is in the layout the tool writes, so a top-up is a line-level diff', () => {
  const file = fs.readFileSync(path.join(SITE, Cat.CATALOG), 'utf8');
  assert.equal(Cat.serialize(JSON.parse(file)), file);
});

test('games the league has fixed are added from the official listing with its url, receive time and byte hash', async t => {
  const dir = scratch(t);
  const pages = { '2026-12-06': listing('2026-12-06', DEC6), '2026-12-07': listing('2026-12-07', DEC7) };
  const net = web(pages);

  // Before: the missed-slot check counts games from the catalogue, so these two tip-offs are invisible to it.
  const after = '2026-12-07T03:00:00.000Z';
  assert.deepEqual(Slots.missedProducts('results', 'pregame', after, dir).filter(m => m.day === '2026-12-06'), []);

  const dry = await Cat.run({ days: ['2026-12-06', '2026-12-07'], siteRoot: dir, ...web(pages) });
  assert.equal(dry.written, false);
  assert.equal(text(dir), Cat.serialize(BASE), 'a dry run writes nothing');

  const report = await Cat.run({ days: ['2026-12-06', '2026-12-07'], write: true, siteRoot: dir, ...net });
  assert.deepEqual(net.asked, ['https://www.nba.com/games?date=2026-12-06', 'https://www.nba.com/games?date=2026-12-07']);
  assert.deepEqual([report.added, report.promoted, report.notSettled, report.changed, report.written], [3, 0, 0, true, true]);
  assert.deepEqual(report.days[0].cards.map(c => [c.gameId, c.state, c.away, c.home, c.tipoff, c.statusText]), [
    ['0022601205', 'ADDED', 'PHX', 'HOU', '2026-12-06T20:30:00Z', '3:30 pm ET'],
    ['0022601206', 'ADDED', 'MIL', 'UTA', '2026-12-07T02:00:00Z', '3:30 pm ET']]);

  const next = JSON.parse(text(dir));
  assert.equal(Cat.serialize(next), text(dir));
  // Append only: every earlier source keeps its index and bytes; the two listings follow, in the order read.
  assert.deepEqual(next.sources.slice(0, BASE.sources.length), BASE.sources);
  assert.deepEqual(next.sources.slice(BASE.sources.length), [
    { url: 'https://www.nba.com/games?date=2026-12-06', observedAt: '2026-12-06T12:50:00.000Z', sha256: sha(pages['2026-12-06']) },
    { url: 'https://www.nba.com/games?date=2026-12-07', observedAt: '2026-12-06T12:50:01.000Z', sha256: sha(pages['2026-12-07']) }]);
  assert.deepEqual(next.games, [...BASE.games,
    ['0022601205', 'PHX', 'HOU', '2026-12-06T20:30:00Z', 4],
    ['0022601206', 'MIL', 'UTA', '2026-12-07T02:00:00Z', 4],
    ['0022601212', 'MIA', 'IND', '2026-12-07T22:00:00Z', 5]]);
  assert.deepEqual(next.pending, BASE.pending);

  // The public build's reading accepts it and gives each new game its fact-only schedule from that listing.
  const season = compileSeason(next, [], D.teamCodes(), after);
  const entry = JSON.parse(season.files.get('data/schedules/0022601205.json'));
  assert.deepEqual([entry.game.away, entry.game.home, entry.game.tipoff, entry.source.originalUrl, entry.source.observedAt],
    ['PHX', 'HOU', '2026-12-06T20:30:00Z', 'https://www.nba.com/games?date=2026-12-06', '2026-12-06T12:50:00.000Z']);
  // After: the same check now sees both tip-offs of that league day as missing their pregame.
  assert.deepEqual(Slots.missedProducts('results', 'pregame', after, dir).filter(m => m.day === '2026-12-06'),
    [{ step: 'pregame', day: '2026-12-06', count: 2 }]);

  // Reading the same listings again adds nothing: no new source, the file keeps its bytes.
  const settledText = text(dir);
  const again = await Cat.run({ days: ['2026-12-06', '2026-12-07'], write: true, siteRoot: dir, ...web(pages, '2026-12-06T14:00:00.000Z') });
  assert.deepEqual([again.added, again.changed, again.written], [0, false, false]);
  assert.ok(again.days.every(d => d.cards.every(c => c.state === 'ALREADY_IN_CATALOG')));
  assert.equal(text(dir), settledText);
});

test('a game whose teams or time are not fixed is not added, and a pending row stays as it is', async t => {
  const dir = scratch(t);
  const cards = [
    card('0022601229', 'TBD', 'TBD', '2026-12-08T22:00:00Z'),                              // pending, teams open
    card('0022601230', null, null, '2026-12-09T01:30:00Z'),                                // pending, no team at all
    card('0022601221', 'LAL', 'DEN', '2026-12-09T00:00:00Z', { gameStatusText: 'TBD' }),   // teams known, time open
    card('0022601222', 'LAL', 'LAL', '2026-12-09T00:00:00Z'),                              // not a matchup
    card('0022601223', 'NYK', 'BOS', 'soon'),                                              // no instant
    card('0022601224', 'NYK', 'BOS', '2026-12-09T22:00:00Z'),                              // another league day
    card('0042600101', 'NYK', 'BOS', '2026-12-08T23:00:00Z')];                             // an id the catalogue does not hold
  const report = await Cat.run({ days: ['2026-12-08'], write: true, siteRoot: dir, ...web({ '2026-12-08': listing('2026-12-08', cards) }) });
  assert.deepEqual(report.days[0].cards.map(c => [c.gameId, c.state, c.reason]), [
    ['0022601229', 'STILL_PENDING', 'LISTING_TEAM_UNKNOWN'],
    ['0022601230', 'STILL_PENDING', 'LISTING_TEAM_UNKNOWN'],
    ['0022601221', 'NOT_SETTLED', 'TIPOFF_TBD'],
    ['0022601222', 'NOT_SETTLED', 'LISTING_TEAM_UNKNOWN'],
    ['0022601223', 'NOT_SETTLED', 'LISTING_TIPOFF_INVALID'],
    ['0022601224', 'NOT_SETTLED', 'LISTING_LEAGUE_DAY_MISMATCH'],
    ['0042600101', 'NOT_SETTLED', 'ID_OUTSIDE_CATALOG']]);
  assert.deepEqual([report.added, report.promoted, report.notSettled, report.changed, report.written], [0, 0, 7, false, false]);
  assert.equal(text(dir), Cat.serialize(BASE), 'no source is recorded for a listing that added nothing');
});

test('only a card the listing still shows as scheduled becomes a catalogue row', async t => {
  const dir = scratch(t);
  const at = (id, away, home, more) => card(id, away, home, '2026-12-06T23:00:00Z', more);
  const cards = [
    at('0022601205', 'PHX', 'HOU', { gameStatus: 2, gameStatusText: 'Q2 5:13' }),          // live
    at('0022601206', 'MIL', 'UTA', { gameStatus: 3, gameStatusText: 'Final' }),            // final
    at('0022601207', 'ORL', 'CLE', { gameStatus: undefined }),                             // no status at all
    at('0022601208', 'WAS', 'NYK', { gameStatus: '1' }),                                   // not the number 1
    at('0022601209', 'LAC', 'MIN', { gameStatus: 1, gameStatusText: 'PPD' }),              // postponed, still "1"
    at('0022601210', 'LAL', 'OKC', { gameStatus: 1, gameStatusText: 'Postponed' }),
    at('0022601213', 'CHA', 'TOR', { gameStatus: 1, gameStatusText: 'Cancelled' }),
    at('0022601211', 'SAC', 'DEN', { gameStatus: 1 })];                                    // the one scheduled game
  const report = await Cat.run({ days: ['2026-12-06'], write: true, siteRoot: dir, ...web({ '2026-12-06': listing('2026-12-06', cards) }) });
  assert.deepEqual(report.days[0].cards.map(c => [c.gameId, c.state, c.reason]), [
    ['0022601205', 'NOT_SETTLED', 'NOT_SCHEDULED'],
    ['0022601206', 'NOT_SETTLED', 'NOT_SCHEDULED'],
    ['0022601207', 'NOT_SETTLED', 'NOT_SCHEDULED'],
    ['0022601208', 'NOT_SETTLED', 'NOT_SCHEDULED'],
    ['0022601209', 'NOT_SETTLED', 'POSTPONED_OR_CANCELLED'],
    ['0022601210', 'NOT_SETTLED', 'POSTPONED_OR_CANCELLED'],
    ['0022601213', 'NOT_SETTLED', 'POSTPONED_OR_CANCELLED'],
    ['0022601211', 'ADDED', undefined]]);
  assert.deepEqual(JSON.parse(text(dir)).games.map(g => g[0]), ['0022601201', '0022601204', '0022601211']);

  // A pending game that is already under way or over is not promoted either.
  const pendingDir = scratch(t);
  const played = await Cat.run({ days: ['2026-12-08'], write: true, siteRoot: pendingDir, ...web({ '2026-12-08': listing('2026-12-08', [
    card('0022601229', 'BOS', 'ATL', '2026-12-09T00:00:00Z', { gameStatus: 3, gameStatusText: 'Final' }),
    card('0022601230', 'SAS', 'MEM', '2026-12-09T02:30:00Z', { gameStatus: 2, gameStatusText: 'Halftime' })]) }) });
  assert.deepEqual(played.days[0].cards.map(c => [c.gameId, c.state, c.reason]),
    [['0022601229', 'STILL_PENDING', 'NOT_SCHEDULED'], ['0022601230', 'STILL_PENDING', 'NOT_SCHEDULED']]);
  assert.equal(text(pendingDir), Cat.serialize(BASE));

  // A game the catalogue already holds is the same game after it has been played: no conflict, nothing rewritten.
  const knownDir = scratch(t);
  const known = await Cat.run({ days: ['2026-12-05'], write: true, siteRoot: knownDir, ...web({ '2026-12-05': listing('2026-12-05', [
    card('0022601201', 'BOS', 'DET', '2026-12-06T00:30:00Z', { gameStatus: 3, gameStatusText: 'Final' }),
    card('0022601204', 'MEM', 'POR', '2026-12-06T03:00:00Z', { gameStatus: 2, gameStatusText: 'Q4 1:02' })]) }) });
  assert.deepEqual(known.days[0].cards.map(c => c.state), ['ALREADY_IN_CATALOG', 'ALREADY_IN_CATALOG']);
  assert.equal(text(knownDir), Cat.serialize(BASE));
});

test('a pending game moves into games only once the listing fixes both teams and the time', async t => {
  const dir = scratch(t);
  const cards = [card('0022601229', 'OKC', 'SAS', '2026-12-08T22:00:00Z'), card('0022601230', 'TBD', 'TBD', '2026-12-09T01:30:00Z')];
  const body = listing('2026-12-08', cards);
  // Read together with a listing that has nothing new: that one leaves no source behind.
  const known = listing('2026-12-05', [card('0022601201', 'BOS', 'DET', '2026-12-06T00:30:00Z')]);
  const report = await Cat.run({ days: ['2026-12-05', '2026-12-08'], write: true, siteRoot: dir, ...web({ '2026-12-05': known, '2026-12-08': body }) });
  assert.deepEqual(report.days[0].cards.map(c => [c.gameId, c.state]), [['0022601201', 'ALREADY_IN_CATALOG']]);
  assert.deepEqual(report.days[1].cards.map(c => [c.gameId, c.state]), [['0022601229', 'PROMOTED_FROM_PENDING'], ['0022601230', 'STILL_PENDING']]);
  const next = JSON.parse(text(dir));
  assert.deepEqual(next.pending, BASE.pending.slice(1));
  assert.deepEqual(next.games.at(-1), ['0022601229', 'OKC', 'SAS', '2026-12-08T22:00:00Z', 4]);
  // The 11-28 observation the pending rows cite stays where it was; the promoted game cites today's.
  assert.deepEqual(next.sources.slice(0, 4), BASE.sources);
  assert.deepEqual(next.sources.slice(4), [{ url: 'https://www.nba.com/games?date=2026-12-08', observedAt: '2026-12-06T12:50:01.000Z', sha256: sha(body) }]);
  assert.equal(next.games.filter(g => g[0] === '0022601229').length, 1);
});

test('a listing that disagrees with a catalogue row stops the run; the row is never overwritten', async t => {
  const dir = scratch(t);
  const same = [card('0022601201', 'BOS', 'DET', '2026-12-06T00:30:00Z'), card('0022601204', 'MEM', 'POR', '2026-12-06T03:00:00.000Z')];
  const ok = await Cat.run({ days: ['2026-12-05'], write: true, siteRoot: dir, ...web({ '2026-12-05': listing('2026-12-05', same) }) });
  assert.deepEqual(ok.days[0].cards.map(c => c.state), ['ALREADY_IN_CATALOG', 'ALREADY_IN_CATALOG']);
  const fresh = card('0022601207', 'ORL', 'CLE', '2026-12-06T01:00:00Z'); // would be added if the run went through
  for (const [edit, pattern] of [
    [c => { c.gameTimeUtc = '2026-12-06T01:00:00Z'; }, /^SEASON_CATALOG_CONFLICT: 0022601201 catalogue BOS DET 2026-12-06T00:30:00Z, listing BOS DET 2026-12-06T01:00:00Z$/],
    [c => { c.awayTeam.teamTricode = 'NYK'; }, /^SEASON_CATALOG_CONFLICT: 0022601201 /],
    [c => { [c.awayTeam, c.homeTeam] = [c.homeTeam, c.awayTeam]; }, /^SEASON_CATALOG_CONFLICT: 0022601201 /],
    [c => { c.gameStatusText = 'TBD'; }, /^SEASON_CATALOG_CONFLICT: 0022601201 listed as TIPOFF_TBD$/],
    [c => { c.homeTeam.teamTricode = 'TBD'; }, /^SEASON_CATALOG_CONFLICT: 0022601201 listed as LISTING_TEAM_UNKNOWN$/]]) {
    const changed = JSON.parse(JSON.stringify(same[0])); edit(changed);
    await blocked(Cat.run({ days: ['2026-12-05'], write: true, siteRoot: dir, ...web({ '2026-12-05': listing('2026-12-05', [fresh, changed, same[1]]) }) }), pattern);
    assert.equal(text(dir), Cat.serialize(BASE));
  }
});

test('an unreadable or inconsistent source writes nothing', async t => {
  const dir = scratch(t);
  const good = listing('2026-12-06', DEC6);
  const go = (pages, days = Object.keys(pages), more = {}) => Cat.run({ days, write: true, siteRoot: dir, ...web(pages), ...more });
  await blocked(go({ '2026-12-06': good, '2026-12-07': { status: 503 } }), /^SOURCE_HTTP_503: https:\/\/www\.nba\.com\/games\?date=2026-12-07$/);
  await blocked(go({ '2026-12-06': listing('2026-12-05', DEC6) }), /^LISTING_DATE_MISMATCH: 2026-12-05$/);
  await blocked(go({ '2026-12-06': listing('2026-12-06', DEC6, { gameCardFeed: { nextPageToken: 'x', modules: [] } }) }), /^LISTING_FEED_INVALID$/);
  await blocked(go({ '2026-12-06': Buffer.from('<html>no data</html>') }), /^NEXT_DATA_MISSING$/);
  await blocked(go({ '2026-12-06': listing('2026-12-06', [DEC6[0], DEC6[0]]) }), /^LISTING_DUPLICATE_CARD: 0022601205$/);
  // The same id on two days' listings is a duplicate too.
  await blocked(go({ '2026-12-06': good, '2026-12-07': listing('2026-12-07', [card('0022601205', 'PHX', 'HOU', '2026-12-07T20:30:00Z')]) }), /^LISTING_DUPLICATE_CARD: 0022601205$/);
  for (const days of [[], ['2026-12-06', '2026-12-06'], ['2026-13-01'], ['12/6'], Array.from({ length: 15 }, (_, i) => '2026-12-' + String(i + 1).padStart(2, '0'))])
    await blocked(go({ '2026-12-06': good }, days), /^SEASON_TOP_UP_DAY_INVALID/);
  await blocked(go({ '2026-12-06': good }, ['2026-12-06'], { rawDir: path.join(__dirname, '../../artifacts/raw') }), /^RAW_DIR_INSIDE_REPOSITORY$/);
  assert.equal(text(dir), Cat.serialize(BASE));

  // A catalogue someone reformatted is refused before anything is fetched.
  fs.writeFileSync(path.join(dir, Cat.CATALOG), JSON.stringify(BASE));
  const net = web({ '2026-12-06': good });
  await blocked(Cat.run({ days: ['2026-12-06'], write: true, siteRoot: dir, ...net }), /^SEASON_CATALOG_LAYOUT_CHANGED$/);
  assert.deepEqual(net.asked, []);
});

test('raw pages are kept only outside the repository, named by the hash the catalogue records', async t => {
  const dir = scratch(t);
  const raw = path.join(dir, 'raw');
  const body = listing('2026-12-06', DEC6);
  await Cat.run({ days: ['2026-12-06'], write: true, rawDir: raw, siteRoot: dir, ...web({ '2026-12-06': body }) });
  const recorded = JSON.parse(text(dir)).sources.at(-1).sha256;
  assert.deepEqual(fs.readdirSync(raw), [recorded + '.bin']);
  assert.equal(sha(fs.readFileSync(path.join(raw, recorded + '.bin'))), recorded);
});

test('the daily listing reader is unchanged by sharing its card reader', () => {
  const teams = D.teamCodes();
  const source = body => ({ body });
  assert.deepEqual(D.parseListing(source(listing('2026-12-06', DEC6)), '2026-12-06', teams), [
    { gameId: '0022601205', away: 'PHX', home: 'HOU', tipoff: '2026-12-06T20:30:00Z', status: 1, awayScore: 0, homeScore: 0 },
    { gameId: '0022601206', away: 'MIL', home: 'UTA', tipoff: '2026-12-07T02:00:00Z', status: 1, awayScore: 0, homeScore: 0 }]);
  const refuses = (cards, pattern) => assert.throws(() => D.parseListing(source(listing('2026-12-06', cards)), '2026-12-06', teams), e => e instanceof D.Blocked && pattern.test(e.message));
  refuses([card('0022601205', 'TBD', 'HOU', '2026-12-06T20:30:00Z')], /^LISTING_TEAM_UNKNOWN: 0022601205$/);
  refuses([card('0022601205', 'PHX', 'HOU', 'soon')], /^LISTING_TIPOFF_INVALID: 0022601205$/);
  refuses([card('0022601205', 'PHX', 'HOU', '2026-12-08T20:30:00Z')], /^LISTING_LEAGUE_DAY_MISMATCH: 0022601205$/);
  refuses([DEC6[0], DEC6[0]], /^LISTING_DUPLICATE_CARD: 0022601205$/);
  // The daily reader does not look at the status text: a card it accepted before is still accepted.
  assert.equal(D.parseListing(source(listing('2026-12-06', [card('0022601205', 'PHX', 'HOU', '2026-12-06T20:30:00Z', { gameStatusText: 'TBD' })])), '2026-12-06', teams).length, 1);
});
