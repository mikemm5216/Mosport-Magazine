'use strict';
/* scripts/nba-daily-results.js: pregame capture and two-source FINAL gates, offline with fixtures. */
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const D = require('../../scripts/nba-daily-results.js');
const C = require('../../site/js/contracts/contracts.js');

const SITE = path.join(__dirname, '../../site');
// Fixture day precedes the automation start; tests opt in explicitly (the floor has its own test).
const R = (day, o) => D.results(day, Object.assign({ fromDay: '0000-00-00' }, o));
const ID = '0022600297', DAY = '2026-11-28', TIP = '2026-11-28T22:00:00Z';

function scratchSite() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'mosport-daily-'));
  for (const rel of ['js/teams.nba.js', 'js/data/result-pins.js', 'data/nba-season-2026-27.json', 'data/nba-game-boxes.json']) {
    fs.mkdirSync(path.dirname(path.join(dir, rel)), { recursive: true });
    fs.copyFileSync(path.join(SITE, rel), path.join(dir, rel));
    fs.chmodSync(path.join(dir, rel), 0o644);   // the workflow keeps the real data read-only during tests
  }
  const pinsPath = path.join(dir, 'js/data/result-pins.js');
  const pins = fs.readFileSync(pinsPath, 'utf8');
  const auto = pins.indexOf(',\n    /* Automated two-source verification');
  if (auto >= 0) fs.writeFileSync(pinsPath, pins.slice(0, auto) + pins.slice(pins.indexOf('\n  });', auto)));
  const boxesPath = path.join(dir, 'data/nba-game-boxes.json');
  const boxes = require(path.join(SITE, 'data/nba-game-boxes.json'));
  fs.writeFileSync(boxesPath, JSON.stringify(Object.fromEntries(Object.entries(boxes)
    .filter(([, box]) => !box.receiptRef.startsWith('MAG-AUTO-')))));
  fs.mkdirSync(path.join(dir, 'data/schedules'), { recursive: true });
  fs.mkdirSync(path.join(dir, 'data/results'), { recursive: true });
  D.useSiteRoot(dir);
  return dir;
}
const page = props => '<html><script id="__NEXT_DATA__" type="application/json">' +
  JSON.stringify({ props: { pageProps: props } }) + '</script></html>';
function team(code, score, periods, numbers) {
  // Shooting chosen so 2*FGM + 3PM + FTM equals the points.
  const ftm = 10 + (score % 2), tpm = 10, fgm = (score - ftm - tpm) / 2;
  return {
    teamTricode: code, score, periods: periods.map((s, i) => ({ period: numbers ? numbers[i] : i + 1, score: s })),
    statistics: { fieldGoalsMade: fgm, fieldGoalsAttempted: fgm + 40, threePointersMade: tpm, threePointersAttempted: 30,
      freeThrowsMade: ftm, freeThrowsAttempted: 14, reboundsTotal: 44, assists: 25, points: score }
  };
}
function world(o = {}) {
  const status = o.status ?? 3;
  const away = o.away ?? 116, home = o.home ?? 91;
  const card = { gameId: ID, gameStatus: status, gameTimeUtc: o.cardTip ?? TIP,
    awayTeam: { teamTricode: 'ORL', score: away }, homeTeam: { teamTricode: 'WAS', score: home } };
  const listing = page({ selectedDate: o.selectedDate ?? DAY, gameCardFeed: { nextPageToken: null, modules: [{ cards: [{ cardData: card }] }] } });
  const game = { gameId: ID, gameStatus: o.boxStatus ?? status, gameTimeUTC: TIP,
    awayTeam: team('ORL', away, o.awayPeriods ?? [30, 28, 30, 28], o.awayPeriodNumbers), homeTeam: team('WAS', home, [21, 17, 30, 23]) };
  if (o.extraBox) {
    game.arena = { arenaName: 'Fixture Arena', arenaCity: 'Fixture City' };
    Object.assign(game.awayTeam, { teamWins: 10, teamLosses: 5 });
    Object.assign(game.awayTeam.statistics, { steals: 9, blocks: 4, turnovers: 9 });
    game.postgameCharts = { awayTeam: { statistics: { turnovers: 9, turnoversTeam: 2, turnoversTotal: 11,
      pointsFromTurnovers: 16, pointsInThePaint: 42, pointsFastBreak: 10, biggestLead: 25 } } };
  }
  const espn = JSON.stringify({ events: [{ id: '401910046', date: o.espnTip ?? '2026-11-28T22:00Z',
    status: { type: { name: o.espnFinal === false ? 'STATUS_IN_PROGRESS' : 'STATUS_FINAL', completed: o.espnFinal !== false } },
    competitions: [{ competitors: [
      { homeAway: 'home', team: { abbreviation: 'WSH' }, score: String(o.espnHome ?? home) },
      { homeAway: 'away', team: { abbreviation: 'ORL' }, score: String(away) }] }] }] });
  const routes = {
    ['https://www.nba.com/games?date=' + DAY]: listing,
    ['https://www.nba.com/game/orl-vs-was-' + ID]: page({ game }),
    ['https://www.nba.com/game/' + ID + '/box-score']: page({ game }),
    'https://site.api.espn.com/apis/site/v2/sports/basketball/nba/scoreboard?dates=20261128&limit=200': espn
  };
  return async url => {
    const body = routes[url];
    return { status: body === undefined ? 404 : 200, arrayBuffer: async () => Buffer.from(body ?? 'missing') };
  };
}
function clock(start) { let t = Date.parse(start); return () => new Date(t += 1000).toISOString(); }

async function capturePregame(dir) {
  const r = await D.pregame(DAY, { fetchImpl: world({ status: 1 }), now: clock('2026-11-28T12:00:00Z') });
  assert.equal(r.games[0].state, 'CAPTURED', JSON.stringify(r.games[0]));
  assert.deepEqual(D.apply(r), ['data/schedules/' + ID + '.json']);
  return JSON.parse(fs.readFileSync(path.join(dir, 'data/schedules', ID + '.json'), 'utf8'));
}

test('pregame saves a real pre-tipoff observation that passes the schedule contract', async () => {
  const dir = scratchSite();
  const entry = await capturePregame(dir);
  assert.equal(entry.validUntil, TIP);
  assert.equal(entry.source.originalUrl, 'https://www.nba.com/game/orl-vs-was-' + ID);
  assert.ok(Date.parse(entry.source.observedAt) < Date.parse(TIP));
  assert.deepEqual(C.validateSchedule(entry, { now: '2026-11-28T12:05:00Z' }), []);
  const again = await D.pregame(DAY, { fetchImpl: world({ status: 1 }), now: clock('2026-11-28T13:00:00Z') });
  assert.equal(again.games[0].state, 'ALREADY_SAVED');
});

test('pregame refuses to save within ten minutes of tip-off or after it', async () => {
  scratchSite();
  const r = await D.pregame(DAY, { fetchImpl: world({ status: 1 }), now: clock('2026-11-28T21:55:00Z') });
  assert.equal(r.games[0].state, 'BLOCKED');
  assert.match(r.games[0].reason, /TOO_CLOSE_TO_TIPOFF/);
  assert.deepEqual(D.apply(r), []);
});

test('two-source FINAL writes result, pin and box that the public validators accept', async () => {
  const dir = scratchSite();
  const entry = await capturePregame(dir);
  const r = await R(DAY, { fetchImpl: world(), now: clock('2026-11-29T02:00:00Z') });
  const row = r.games[0];
  assert.equal(row.state, 'VERIFIED', JSON.stringify(row));
  assert.equal(row.write.result.receiptRef, D.RECEIPT_PREFIX + ID + '-R1');
  D.apply(r);
  const pinsPath = path.join(dir, 'js/data/result-pins.js');
  delete require.cache[require.resolve(pinsPath)];
  const pins = require(pinsPath);
  const result = JSON.parse(fs.readFileSync(path.join(dir, 'data/results', ID + '.json'), 'utf8'));
  const boxes = JSON.parse(fs.readFileSync(path.join(dir, 'data/nba-game-boxes.json'), 'utf8'));
  assert.equal(Object.keys(pins).length, 5);
  assert.deepEqual(C.validateGameResult(result, entry, pins[ID], '2026-11-29T03:00:00Z'), []);
  assert.deepEqual(C.validateGameBox(boxes[ID], result, '2026-11-29T03:00:00Z'), []);
  const rerun = await R(DAY, { fetchImpl: world(), now: clock('2026-11-29T03:00:00Z') });
  assert.equal(rerun.games[0].state, 'ALREADY_PINNED');
});

const blocked = [
  ['no pregame observation', {}, /PREGAME_SCHEDULE_MISSING/, false],
  ['ESPN score disagrees', { espnHome: 92 }, /SCORE_MISMATCH/, true],
  ['ESPN not final', { espnFinal: false }, /ESPN_NOT_FINAL/, true],
  ['ESPN tip-off instant differs', { espnTip: '2026-11-28T22:30Z' }, /ESPN_GAME_MISSING_OR_CONFLICTING/, true],
  ['NBA box page not final', { boxStatus: 2 }, /OFFICIAL_GAME_NOT_FINAL/, true],
  ['periods do not sum to the score', { awayPeriods: [30, 28, 30, 27] }, /BOX_PERIODS_DO_NOT_SUM/, true],
  ['periods out of order', { awayPeriodNumbers: [1, 3, 2, 4] }, /BOX_PERIODS_OUT_OF_ORDER/, true],
  ['teams report different period counts', { awayPeriods: [30, 28, 30, 20, 8] }, /BOX_PERIOD_COUNT_MISMATCH/, true]
];
for (const [name, opts, reason, withPregame] of blocked) {
  test('results fail closed: ' + name, async () => {
    const dir = scratchSite();
    if (withPregame) await capturePregame(dir);
    const r = await R(DAY, { fetchImpl: world(opts), now: clock('2026-11-29T02:00:00Z') });
    assert.equal(r.games[0].state, 'BLOCKED');
    assert.match(r.games[0].reason, reason);
    assert.deepEqual(D.apply(r), []);
    assert.equal(fs.existsSync(path.join(dir, 'data/results', ID + '.json')), false);
  });
}

test('a listing for another date or a non-200 source stops the run', async () => {
  scratchSite();
  await assert.rejects(R(DAY, { fetchImpl: world({ selectedDate: '2026-11-27' }), now: clock('2026-11-29T02:00:00Z') }), /LISTING_DATE_MISMATCH/);
  await assert.rejects(R('2026-11-30', { fetchImpl: world(), now: clock('2026-11-29T02:00:00Z') }), /SOURCE_HTTP_404/);
});

test('results never accept a game that is not final yet', async () => {
  const dir = scratchSite();
  await capturePregame(dir);
  const r = await R(DAY, { fetchImpl: world({ status: 2 }), now: clock('2026-11-28T23:00:00Z') });
  assert.equal(r.games[0].state, 'NOT_FINAL_YET');
});

test('a season-catalog row saved as the game file never counts as a pregame observation', async () => {
  const dir = scratchSite();
  const game = { gameId: ID, away: 'ORL', home: 'WAS', status: 'SCHEDULED', tipoff: TIP };
  const url = 'https://www.nba.com/wizards/schedule', observedAt = '2026-11-29T01:00:00.000Z'; // after tip-off
  const season = { schema: C.SCHEMAS.seasonSchedule, mode: 'LIVE', game, source: {
    schema: C.SCHEMAS.source, id: 'NBA-SEASON-' + ID, kind: 'OFFICIAL_FACT', originalUrl: url, publisher: 'NBA', observedAt,
    rightsStatus: 'LINK_ONLY', accessMethod: 'OFFICIAL_PAGE', contentFingerprint: C.sha256(C.canonical({ game, originalUrl: url, observedAt })),
    language: 'en', verificationState: 'CONFIRMED', demo: false } };
  assert.deepEqual(C.validateSchedule(season, { now: '2026-11-29T02:00:00Z' }), []);
  fs.writeFileSync(path.join(dir, 'data/schedules', ID + '.json'), JSON.stringify(season));
  const r = await R(DAY, { fetchImpl: world(), now: clock('2026-11-29T02:00:00Z') });
  assert.equal(r.games[0].state, 'BLOCKED');
  assert.match(r.games[0].reason, /PREGAME_SCHEDULE_NOT_PER_GAME_PREGAME/);
  assert.deepEqual(D.apply(r), []);
});

test('the box read must strictly follow the listing read', async () => {
  const dir = scratchSite();
  await capturePregame(dir);
  const frozen = () => '2026-11-29T02:00:00.000Z';
  const r = await R(DAY, { fetchImpl: world(), now: frozen });
  assert.equal(r.games[0].state, 'BLOCKED');
  assert.match(r.games[0].reason, /BOX_MUST_FOLLOW_LISTING/);
});

test('a bot branch pin file is accepted only as append-only pin lines in the exact written form', async () => {
  const dir = scratchSite();
  const pinsPath = path.join(dir, 'js/data/result-pins.js');
  const base = fs.readFileSync(pinsPath, 'utf8').replace('var pregamePins = Object.freeze({',
    "var pregamePins = Object.freeze({\n    '" + ID + "': '" + 'a'.repeat(64) + "',");
  fs.writeFileSync(pinsPath, base);
  await capturePregame(dir);
  const report = await R(DAY, { fetchImpl: world(), now: clock('2026-11-29T02:00:00Z') });
  D.apply(report);
  const written = fs.readFileSync(pinsPath, 'utf8');
  assert.deepEqual(D.checkPinsAppendOnly(base, written), [ID]);
  assert.deepEqual(D.checkPinsAppendOnly(base, base), []);
  const evil = written.replace("receiptRef: 'MAG-AUTO-" + ID + "-R1' })", "receiptRef: 'MAG-AUTO-" + ID + "-R1' }), x: require('child_process')");
  assert.throws(() => D.checkPinsAppendOnly(base, evil), /PIN_FILE_NOT_APPEND_ONLY/);
  const edited = written.replace("'0022600051': Object.freeze({ digest: '3", "'0022600051': Object.freeze({ digest: '4");
  assert.throws(() => D.checkPinsAppendOnly(base, edited), /PIN_FILE_NOT_APPEND_ONLY/);
  const prefixed = '/* x */ ' + written;
  assert.throws(() => D.checkPinsAppendOnly(base, prefixed), /PIN_FILE_NOT_APPEND_ONLY/);

  const close = '\n  });\n  if (typeof module';
  const at = base.indexOf(close);
  const addition = written.slice(at, written.indexOf(close));
  const duplicate = written.slice(0, at) + addition + addition + written.slice(written.indexOf(close));
  assert.throws(() => D.checkPinsAppendOnly(written, duplicate), /PIN_FILE_NOT_APPEND_ONLY/);
  assert.throws(() => D.checkPinsAppendOnly(base, duplicate), /PIN_FILE_NOT_APPEND_ONLY/);

  const resultPath = path.join(dir, 'data/results', ID + '.json');
  fs.unlinkSync(resultPath);
  for (const badPins of [written, base.replace(close, ''), base + close]) {
    fs.writeFileSync(pinsPath, badPins);
    assert.throws(() => D.apply(report), /PIN_FILE_LAYOUT_CHANGED/);
    assert.equal(fs.existsSync(resultPath), false);
    assert.equal(fs.readFileSync(pinsPath, 'utf8'), badPins);
  }
  for (const badBase of [base.replace(close, ''), base + close]) {
    assert.throws(() => D.checkPinsAppendOnly(badBase, written), /PIN_FILE_LAYOUT_CHANGED/);
  }
});

test('a result carried by a resumed bot branch is re-verified and a tampered one is refused', async () => {
  const dir = scratchSite();
  await capturePregame(dir);
  D.apply(await R(DAY, { fetchImpl: world(), now: clock('2026-11-29T02:00:00Z') }));
  const ok = await R(DAY, { fetchImpl: world(), now: clock('2026-11-29T05:00:00Z'), recheck: new Set([ID]) });
  assert.equal(ok.games[0].state, 'RECHECKED', JSON.stringify(ok.games[0]));
  // Sources now disagree with the carried file (e.g. it was edited): refused.
  const bad = await R(DAY, { fetchImpl: world({ away: 117, awayPeriods: [30, 28, 30, 29] }), now: clock('2026-11-29T05:00:00Z'), recheck: new Set([ID]) });
  assert.equal(bad.games[0].state, 'BLOCKED');
  assert.match(bad.games[0].reason, /CARRIED_RESULT_MISMATCH/);
  const skip = await R(DAY, { fetchImpl: world(), now: clock('2026-11-29T05:00:00Z'), recheck: new Set(['0022600999']), recheckOnly: true });
  assert.equal(skip.games[0].state, 'SKIPPED_RECHECK_ONLY');
});

test('days before the automation start stay schedule-only (no backfill)', async () => {
  const dir = scratchSite();
  await capturePregame(dir);
  assert.ok(DAY < D.RESULTS_FROM_DAY);
  const r = await D.results(DAY, { fetchImpl: world(), now: clock('2026-11-29T02:00:00Z') });
  assert.equal(r.games[0].state, 'BEFORE_AUTOMATION_START');
  assert.equal(D.apply(r).length, 0);
});

test('games already in an open bot PR are not produced twice; results wait for the pregame merge', async () => {
  scratchSite();
  const p = await D.pregame(DAY, { fetchImpl: world({ status: 1 }), now: clock('2026-11-28T12:00:00Z'), pendingSchedules: new Set([ID]) });
  assert.equal(p.games[0].state, 'PENDING_IN_OPEN_PR');
  const w = await R(DAY, { fetchImpl: world(), now: clock('2026-11-29T02:00:00Z'), pendingSchedules: new Set([ID]) });
  assert.equal(w.games[0].state, 'WAITING_PREGAME_MERGE');
  const q = await R(DAY, { fetchImpl: world(), now: clock('2026-11-29T02:00:00Z'), pendingResults: new Set([ID]) });
  assert.equal(q.games[0].state, 'PENDING_IN_OPEN_PR');
  assert.equal(D.apply(w).length + D.apply(q).length, 0);
});

test('the publish job accepts only the exact files this run reported, as additions', async () => {
  const dir = scratchSite();
  const read = rel => fs.readFileSync(path.join(dir, rel), 'utf8');
  const baseBoxes = read('data/nba-game-boxes.json'), basePins = read('js/data/result-pins.js');
  // Results-only state: the pregame file is treated as already on main.
  await capturePregame(dir);
  const written = D.apply(await R(DAY, { fetchImpl: world(), now: clock('2026-11-29T02:00:00Z') }));
  const newBoxes = read('data/nba-game-boxes.json'), newPins = read('js/data/result-pins.js');
  const ok = 'A\tsite/data/results/' + ID + '.json\nM\tsite/data/nba-game-boxes.json\nM\tsite/js/data/result-pins.js\n';
  const args = { nameStatus: ok, written, baseBoxes, newBoxes, basePins, newPins, resultTexts: { [ID]: read('data/results/' + ID + '.json') } };
  assert.deepEqual(D.checkPublishDiff(args).results, [ID]);
  // An extra file, a modified or deleted data file, a rename, or a changed existing box is refused.
  assert.throws(() => D.checkPublishDiff({ ...args, nameStatus: ok + 'A\tsite/data/schedules/0022600999.json\n' }), /PUBLISH_DIFF_NOT_REPORT/);
  assert.throws(() => D.checkPublishDiff({ ...args, nameStatus: ok + 'M\tsite/data/schedules/0022600051.json\n' }), /PUBLISH_DIFF_UNEXPECTED/);
  assert.throws(() => D.checkPublishDiff({ ...args, nameStatus: ok + 'D\tsite/data/results/0022600051.json\n' }), /PUBLISH_DIFF_UNEXPECTED/);
  assert.throws(() => D.checkPublishDiff({ ...args, nameStatus: 'R100\ta\tb\n' + ok }), /PUBLISH_DIFF_RENAME/);
  const tampered = JSON.parse(newBoxes); const k = Object.keys(JSON.parse(baseBoxes))[0]; tampered[k].away.assists += 1;
  assert.throws(() => D.checkPublishDiff({ ...args, newBoxes: JSON.stringify(tampered) }), /PUBLISH_BOX_CHANGED/);
  assert.throws(() => D.checkPublishDiff({ ...args, newPins: basePins }), /PUBLISH_PIN_SET_MISMATCH/);
  const swapped = JSON.parse(args.resultTexts[ID]); swapped.awayScore = (swapped.awayScore || 0) + 1;
  assert.throws(() => D.checkPublishDiff({ ...args, resultTexts: { [ID]: JSON.stringify(swapped) } }), /PUBLISH_PIN_DIGEST_MISMATCH/);
});

test('W2 exception verifies a season-only game and projects official optional box facts', async () => {
  const dir = scratchSite();
  const report = await D.results(DAY, { backfillW2: true, fetchImpl: world({ extraBox: true }), now: clock('2026-11-29T02:00:00Z') });
  const row = report.games[0];
  assert.equal(row.state, 'VERIFIED', row.reason);
  const { result, gameBox } = row.write;
  assert.equal(result.confirmations.nba.url, row.box.url);
  assert.equal(result.confirmations.espn.url, report.espn.url);
  assert.equal(gameBox.schema, 'mosport-b/game-box@2');
  assert.deepEqual(gameBox.arena, { name: 'Fixture Arena', city: 'Fixture City' });
  assert.deepEqual(gameBox.away.record, { wins: 10, losses: 5 });
  assert.deepEqual([gameBox.away.steals, gameBox.away.blocks, gameBox.away.turnovers,
    gameBox.away.pointsOffTurnovers, gameBox.away.pointsInPaint, gameBox.away.fastBreakPoints,
    gameBox.away.biggestLead], [9, 4, 11, 16, 42, 10, 25]);
  assert.equal(Object.hasOwn(gameBox.home, 'turnovers'), false);
  assert.deepEqual(D.apply(report), ['data/results/' + ID + '.json']);
  assert.equal(fs.existsSync(path.join(dir, 'data/schedules', ID + '.json')), false);
});

test('standings require complete matching W-L and official seed order', async () => {
  const { refreshStandings, validateStandings } = require('../../scripts/nba-standings.js');
  const codes = 'ATL BOS CLE NOP CHI DAL DEN GSW HOU LAC LAL MIA MIL MIN BKN NYK ORL IND PHI PHX POR SAC SAS OKC TOR UTA MEM WAS DET CHA'.split(' ');
  const teams = new Set(codes);
  const now = () => '2026-11-29T06:00:00.000Z';
  const headers = ['SeasonID', 'TeamID', 'Conference', 'PlayoffRank', 'WINS', 'LOSSES', 'ConferenceGamesBack', 'strCurrentStreak'];
  const nba = { resultSets: [{ name: 'Standings', headers, rowSet: codes.map((_, i) =>
    ['22026', 1610612737 + i, i < 15 ? 'East' : 'West', i % 15 + 1, 15 - i % 15, 3, i % 15 * 1.5, 'W 2']).reverse() }] };
  const espn = { season: { year: 2027 }, children: ['Eastern', 'Western'].map((name, group) => ({
    name: name + ' Conference', standings: { entries: codes.slice(group * 15, group * 15 + 15).map((team, i) => ({
      team: { abbreviation: team }, stats: [{ name: 'wins', value: 15 - i }, { name: 'losses', value: 3 }]
    })) }
  })) };
  const refresh = () => refreshStandings(async url => ({ url, observedAt: now(),
    body: Buffer.from(JSON.stringify(url.includes('espn') ? espn : nba)) }), now, teams, team => team);
  const verified = await refresh();
  assert.equal(verified.reason, null);
  assert.deepEqual(verified.data.conferences.East[0], { team: 'ATL', wins: 15, losses: 3, gamesBack: 0, streak: { type: 'W', count: 2 } });
  assert.equal(verified.data.conferences.West.length, 15);

  const dir = scratchSite();
  const published = { standings: verified, standingsText: JSON.stringify(verified.data),
    nameStatus: 'M\tsite/data/nba-standings.json', written: ['data/nba-standings.json'] };
  assert.deepEqual(D.checkPublishDiff(published).added, []);
  assert.deepEqual(D.checkPublishDiff({ ...published, nameStatus: 'A\tsite/data/nba-standings.json' }).added, []);
  assert.throws(() => D.checkPublishDiff({ ...published, written: [] }), /PUBLISH_STANDINGS_NOT_REPORT/);
  assert.throws(() => D.checkPublishDiff({ ...published, standingsText: '{}' }), /PUBLISH_STANDINGS_MISMATCH/);
  const invalid = structuredClone(verified.data);
  invalid.conferences.East[0].winPercent = 0.5;
  assert.throws(() => validateStandings(invalid, teams, now()), /NBA_STANDINGS_REJECTED/);

  espn.children[0].standings.entries[0].stats[0].value--;
  const rejected = await refresh();
  assert.equal(rejected.data.conferences, null);
  assert.equal(rejected.reason, 'STANDINGS_RECORD_MISMATCH');

  const standingsPath = path.join(dir, published.written[0]);
  assert.deepEqual(D.applyStandings(rejected, now()), published.written);
  assert.equal(JSON.parse(fs.readFileSync(standingsPath, 'utf8')).conferences, null);
  assert.deepEqual(D.applyStandings(verified, now()), published.written);
  const previous = fs.readFileSync(standingsPath, 'utf8');
  assert.deepEqual(D.applyStandings(rejected, now()), []);
  assert.equal(fs.readFileSync(standingsPath, 'utf8'), previous);

  const { NBA, ESPN } = require('../../scripts/nba-standings.js');
  for (const [failedUrl, source] of [[NBA, 'NBA'], [ESPN, 'ESPN']]) {
    const timedOut = await refreshStandings(async url => {
      if (url === failedUrl) throw new DOMException('Timed out', 'TimeoutError');
      return { url, observedAt: now(), body: '' };
    }, now, teams, team => team);
    assert.equal(timedOut.reason, source + ' TIMEOUT');
    assert.deepEqual(D.applyStandings(timedOut, now()), []);
    assert.equal(fs.readFileSync(standingsPath, 'utf8'), previous);
  }
});

// stats.nba.com never answers GitHub-hosted runners (every results run since #57: NBA TIMEOUT).
// L2 fallback: the previous official table plus eligible finals (pinned result + official box +
// official season schedule), both teams advancing together; ESPN must agree on all 30 or nothing changes.
test('standings fallback: official base + joined eligible finals; ESPN must agree; fails closed (Codex #76 findings 1-2)', async () => {
  const S = require('../../scripts/nba-standings.js');
  const codes = 'ATL BOS CLE NOP CHI DAL DEN GSW HOU LAC LAL MIA MIL MIN BKN NYK ORL IND PHI PHX POR SAC SAS OKC TOR UTA MEM WAS DET CHA'.split(' ');
  const teams = new Set(codes);
  const now = () => '2026-11-30T06:00:00.000Z';
  const gb = (lead, r) => ((lead.wins - r.wins) + (r.losses - lead.losses)) / 2;
  const table = rows => rows.map(r => ({ ...r, gamesBack: gb(rows[0], r) }));
  const conf = group => table(codes.slice(group * 15, group * 15 + 15).map((team, i) => ({ team, wins: 15 - i, losses: 3, streak: { type: 'W', count: 2 } })));
  const previous = { schema: 'mosport-b/standings@1', observedAt: '2026-11-29T06:31:47.063Z',
    sources: [S.NBA, S.ESPN].map(url => ({ url, observedAt: '2026-11-29T06:31:47.063Z' })), conferences: { East: conf(0), West: conf(1) } };
  S.validateStandings(previous, teams, now());
  const final = (id, tipoff, away, home, awayRec, homeRec, awayScore, homeScore) => ({ id, tipoff,
    away: { team: away, score: awayScore, record: awayRec }, home: { team: home, score: homeScore, record: homeRec } });
  // East seeds 14 (MIN 2-3) and 15 (BKN 1-3): BKN wins at MIN.
  const played = final('0022600400', '2026-11-29T23:00:00Z', 'BKN', 'MIN', { wins: 2, losses: 3 }, { wins: 2, losses: 4 }, 101, 99);
  // Already inside the previous table for both teams: skipped, not an increment.
  const older = final('0022600100', '2026-11-20T23:00:00Z', 'ATL', 'BOS', { wins: 14, losses: 3 }, { wins: 13, losses: 3 }, 90, 80);
  const finals = [played, older];
  const after = { East: previous.conferences.East.map(r => ({ ...r })), West: previous.conferences.West.map(r => ({ ...r })) };
  Object.assign(after.East.find(r => r.team === 'BKN'), { wins: 2, streak: { type: 'W', count: 3 } });
  Object.assign(after.East.find(r => r.team === 'MIN'), { losses: 4, streak: { type: 'L', count: 1 } });
  after.East.sort((a, b) => b.wins / (b.wins + b.losses) - a.wins / (a.wins + a.losses));
  const espnOf = (confs, edit = () => {}) => ({ season: { year: 2027 }, children: ['East', 'West'].map(name => ({
    name: name + 'ern Conference', standings: { entries: table(confs[name]).map((r, i) => {
      const e = { team: { abbreviation: r.team }, stats: [{ name: 'wins', value: r.wins }, { name: 'losses', value: r.losses },
        { name: 'playoffSeed', value: i + 1 }, { name: 'gamesBehind', value: r.gamesBack }, { name: 'streak', displayValue: r.streak.type + r.streak.count }] };
      edit(e, name, i); return e;
    }) } })) });
  const run = (espn, prev = previous, list = finals) => S.refreshStandingsFromFinals(async url => ({ url, observedAt: now(),
    body: Buffer.from(JSON.stringify(espn)) }), now, teams, team => team, prev, list);

  const ok = await run(espnOf(after));
  assert.equal(ok.reason, null);
  assert.deepEqual(ok.data.basis, { previousObservedAt: previous.observedAt, boxes: ['0022600400'] });
  assert.deepEqual(ok.data.sources.map(s => s.url), [S.ESPN]);
  assert.deepEqual(ok.data.conferences.East.slice(-2), [
    { team: 'BKN', wins: 2, losses: 3, gamesBack: 6.5, streak: { type: 'W', count: 3 } },
    { team: 'MIN', wins: 2, losses: 4, gamesBack: 7, streak: { type: 'L', count: 1 } }]);
  S.validateStandings(ok.data, teams, now());
  const published = { standings: ok, standingsText: JSON.stringify(ok.data), nameStatus: 'M\tsite/data/nba-standings.json', written: ['data/nba-standings.json'] };
  assert.deepEqual(D.checkPublishDiff(published).added, []);
  // Publish-time join: the staged file must follow from the base table and the staged finals.
  S.checkStandingsBasis(ok.data, previous, finals, teams, now());
  assert.throws(() => S.checkStandingsBasis(ok.data, previous, [older], teams, now()), /STANDINGS_BASIS_BOXES_MISMATCH/);
  assert.throws(() => S.checkStandingsBasis(ok.data, { ...previous, observedAt: '2026-11-28T00:00:00.000Z' }, finals, teams, now()), /STANDINGS_BASIS_PREVIOUS_MISMATCH/);
  const edited = structuredClone(ok.data); edited.conferences.East.at(-1).wins++;
  assert.throws(() => S.checkStandingsBasis(edited, previous, finals, teams, now()), /STANDINGS_BASIS_ROW_MISMATCH|NBA_STANDINGS_REJECTED/);
  S.validateStandings(ok.data, teams, '2026-12-01T00:00:00.000Z'); // a fallback file can be the next base

  const reject = async (espn, reason, prev, list) => {
    const r = await run(espn, prev, list);
    assert.equal(r.reason, reason); assert.equal(r.data.conferences, null); assert.equal('basis' in r.data, false);
  };
  // Codex finding 1: conference membership comes from the official base table, not ESPN.
  const swapped = { East: after.East.map(r => r.team === 'ATL' ? { ...previous.conferences.West[0] } : r),
    West: after.West.map(r => r.team === codes[15] ? { ...previous.conferences.East[0] } : r) };
  swapped.East.sort((a, b) => b.wins / (b.wins + b.losses) - a.wins / (a.wins + a.losses));
  swapped.West.sort((a, b) => b.wins / (b.wins + b.losses) - a.wins / (a.wins + a.losses));
  await reject(espnOf(swapped), 'STANDINGS_CONFERENCE_MISMATCH');
  // Codex finding 2: each increment advances BOTH teams by one game; ids unique and regular-season.
  await reject(espnOf(after), 'STANDINGS_BASIS_GAP', previous, [final('0022600400', played.tipoff, 'BKN', 'MIN', { wins: 2, losses: 3 }, { wins: 2, losses: 3 }, 101, 99)]);
  await reject(espnOf(after), 'STANDINGS_BASIS_GAME_INVALID', previous, [played, { ...played }]);
  await reject(espnOf(after), 'STANDINGS_BASIS_GAME_INVALID', previous, [{ ...played, id: '0062600001' }]);   // NBA Cup championship
  await reject(espnOf(after), 'STANDINGS_BASIS_GAP', previous, [final('0022600400', played.tipoff, 'BKN', 'MIN', { wins: 2, losses: 3 }, { wins: 2, losses: 4 }, 99, 101)]);
  await reject(espnOf(after), 'STANDINGS_BASIS_GAP', previous, [final('0022600400', played.tipoff, 'BKN', 'MIN', { wins: 3, losses: 3 }, { wins: 2, losses: 4 }, 101, 99)]);
  // Codex finding 2: an unknown base streak never lets ESPN's streak through.
  const noStreak = structuredClone(previous); delete noStreak.conferences.East.find(r => r.team === 'BKN').streak;
  await reject(espnOf(after), 'STANDINGS_STREAK_UNKNOWN', noStreak);
  // ... but a change of result inside the new finals establishes it.
  const L = (t, rec, s) => ({ team: t, record: rec, score: s });
  const twoGames = [{ id: '0022600401', tipoff: '2026-11-29T23:00:00Z', away: L('BKN', { wins: 2, losses: 3 }, 101), home: L('MIN', { wins: 2, losses: 4 }, 99) },
    { id: '0022600402', tipoff: '2026-11-30T01:00:00Z', away: L('BKN', { wins: 2, losses: 4 }, 90), home: L('MIL', { wins: 4, losses: 3 }, 95) }];
  const { state } = S.officialAfter(noStreak, twoGames, teams);
  assert.deepEqual(state.get('BKN').streak, { type: 'L', count: 1 });
  // ESPN disagreements and gaps.
  await reject(espnOf(after, (e, n, i) => { if (n === 'West' && i === 0) e.stats[0].value++; }), 'STANDINGS_RECORD_MISMATCH');
  await reject(espnOf(after, e => { if (e.team.abbreviation === 'BKN') e.stats[4].displayValue = 'W1'; }), 'STANDINGS_STREAK_MISMATCH');
  await reject(espnOf(after, e => { if (e.team.abbreviation === 'MIN') e.stats[3].value = 12; }), 'STANDINGS_GAMES_BACK_MISMATCH');
  await reject(espnOf({ ...after, East: [after.East[1], after.East[0], ...after.East.slice(2)] }), 'STANDINGS_ORDER_INVALID');
  await reject(espnOf(previous.conferences), 'STANDINGS_BASIS_UNCHANGED', previous, [older]);
  await reject(espnOf(after), 'STANDINGS_BASIS_MISSING', { ...previous, conferences: null, sources: [] });
  const transport = await S.refreshStandingsFromFinals(async () => { throw new DOMException('Timed out', 'TimeoutError'); }, now, teams, t => t, previous, finals);
  assert.equal(transport.reason, 'ESPN TIMEOUT');

  // validateStandings: a basis file names ESPN alone, needs its boxes and a table.
  const bad = d => assert.throws(() => S.validateStandings(d, teams, now()), /NBA_STANDINGS_REJECTED/);
  bad({ ...ok.data, sources: [...ok.data.sources, { url: S.NBA, observedAt: now() }] });
  bad({ ...ok.data, basis: { ...ok.data.basis, boxes: [] } });
  bad({ ...ok.data, basis: { ...ok.data.basis, boxes: ['1', '1'] } });
  bad({ ...ok.data, basis: { ...ok.data.basis, previousObservedAt: now() } });
  bad({ ...ok.data, conferences: null });
  bad({ ...ok.data, basis: { ...ok.data.basis, extra: 1 } });
  const { basis, ...withoutBasis } = ok.data;
  bad(withoutBasis);

  // The workflow summary says which path produced the file, or why it kept the earlier one.
  const summary = standings => {
    const file = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'mosport-report-')), 'report.json');
    fs.writeFileSync(file, JSON.stringify({ step: 'results', mode: 'WRITE', days: [], written: [], standings }));
    return require('node:child_process').execFileSync(process.execPath, [path.join(__dirname, '../../scripts/nba-daily-results-report.js'), 'summary', file], { encoding: 'utf8' });
  };
  assert.match(summary({ ...ok, primaryReason: 'NBA TIMEOUT' }), /rebuilt from the previous official NBA table and 1 published NBA box scores; ESPN agreed.*stats\.nba\.com: NBA TIMEOUT/);
  assert.match(summary({ reason: 'STANDINGS_RECORD_MISMATCH', primaryReason: 'NBA TIMEOUT', data: {} }), /unsuccessful \(STANDINGS_RECORD_MISMATCH\)\. stats\.nba\.com: NBA TIMEOUT\. The published standings keep their earlier observation time/);
});

test('standings fallback: eligible finals are joined to pin, result, box and the official season schedule', () => {
  const dir = scratchSite();
  const now = '2026-11-30T12:00:00.000Z';
  for (const rel of ['data/results', 'data/schedules']) fs.mkdirSync(path.join(dir, rel), { recursive: true });
  const real = require(path.join(SITE, 'data/nba-game-boxes.json'));
  const id = '0022600305';
  // scratchSite strips the automated pins: no pin, no final.
  fs.writeFileSync(path.join(dir, 'data/nba-game-boxes.json'), JSON.stringify({ [id]: real[id] }));
  for (const rel of ['data/results/' + id + '.json', 'data/schedules/' + id + '.json']) fs.copyFileSync(path.join(SITE, rel), path.join(dir, rel));
  assert.deepEqual(D.eligibleFinals(now), []);
  fs.copyFileSync(path.join(SITE, 'js/data/result-pins.js'), path.join(dir, 'js/data/result-pins.js'));
  const [one] = D.eligibleFinals(now);
  assert.equal(one.id, id);
  assert.deepEqual(one.away, { team: 'MIA', score: 124, record: real[id].away.record });
  // Not before tip-off; a box filed under another id is not offered.
  assert.deepEqual(D.eligibleFinals('2026-11-29T20:00:00.000Z'), []);
  fs.writeFileSync(path.join(dir, 'data/nba-game-boxes.json'), JSON.stringify({ '0022600999': real[id] }));
  assert.deepEqual(D.eligibleFinals(now), []);
  // A box without records is not offered.
  const bare = structuredClone(real[id]); delete bare.away.record;
  fs.writeFileSync(path.join(dir, 'data/nba-game-boxes.json'), JSON.stringify({ [id]: bare }));
  assert.deepEqual(D.eligibleFinals(now), []);
});

test('ESPN transport failure preserves NBA schedule capture and freezes a missing-record abstention', async () => {
  const dir = scratchSite();
  const now = clock('2026-11-28T12:00:00Z');
  const official = world({ status: 1 });
  const fetchImpl = async (url, options) => {
    if (url.includes('espn.com')) throw new TypeError('fetch failed');
    return official(url, options);
  };
  const report = await D.pregame(DAY, { fetchImpl, now, analysis: true });
  assert.equal(report.games[0].state, 'CAPTURED');
  assert.deepEqual(D.apply(report, now), ['data/schedules/' + ID + '.json', 'data/analysis/' + ID + '.json']);
  const analysis = JSON.parse(fs.readFileSync(path.join(dir, 'data/analysis', ID + '.json')));
  const prediction = analysis.pregame.researchPrediction;
  assert.equal(prediction.pick, null);
  assert.equal(prediction.abstainReason, 'MISSING_RECORD');
  assert.equal(prediction.baseline.pick, null);
});
