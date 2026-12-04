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
  // Generation applies the publish gate: this synthetic table (W total 240 vs L total 90; a W 2 streak on a 1-win team) is never written.
  const bodyOf = e => Buffer.from(JSON.stringify(e.url.includes('espn') ? espn : nba));
  assert.equal(D.gateStandings(verified, now()).reason, 'STANDINGS_RAW_MISSING');   // no raw bodies: nothing is written
  const gated = D.gateStandings(verified, now(), bodyOf);
  assert.match(gated.reason, /^STANDINGS_TWO_SOURCE_(STREAK_INVALID|TOTALS_MISMATCH)$/);
  assert.equal(gated.data.conferences, null);
  assert.equal(verified.evidence.length, 2);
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
  // availableAt: the latest observation of its confirmations and box (three hours after tip-off here).
  const final = (id, tipoff, away, home, awayRec, homeRec, awayScore, homeScore) => ({ id, tipoff,
    availableAt: new Date(Date.parse(tipoff) + 3 * 3600e3).toISOString(),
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
    body: Buffer.from(JSON.stringify(espn)) }), now, teams, team => team, prev, () => list);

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
  const at = list => () => list;
  S.checkStandingsBasis(ok.data, previous, at(finals), teams, now());
  assert.throws(() => S.checkStandingsBasis(ok.data, previous, at([older]), teams, now()), /STANDINGS_BASIS_BOXES_MISMATCH/);
  assert.throws(() => S.checkStandingsBasis(ok.data, { ...previous, observedAt: '2026-11-28T00:00:00.000Z' }, at(finals), teams, now()), /STANDINGS_BASIS_PREVIOUS_MISMATCH/);
  const edited = structuredClone(ok.data); edited.conferences.East.at(-1).wins++;
  assert.throws(() => S.checkStandingsBasis(edited, previous, at(finals), teams, now()), /STANDINGS_BASIS_ROW_MISMATCH|NBA_STANDINGS_REJECTED/);
  // Codex #77 finding 1: games back, the non-tied order and the observation cutoff are recomputed.
  const tampered = edit => { const d = structuredClone(ok.data); edit(d); return d; };
  assert.throws(() => S.checkStandingsBasis(tampered(d => { d.conferences.West[3].gamesBack = 99; }), previous, at(finals), teams, now()),
    /STANDINGS_GAMES_BACK_MISMATCH/);
  assert.throws(() => S.checkStandingsBasis(tampered(d => { d.conferences.West.push(d.conferences.West.shift()); }), previous, at(finals), teams, now()),
    /STANDINGS_ORDER_INVALID|STANDINGS_GAMES_BACK_MISMATCH/);
  // ... also with games back made consistent with the moved leader: the order itself is rejected.
  assert.throws(() => S.checkStandingsBasis(tampered(d => { const w = d.conferences.West; w.push(w.shift());
    w.forEach(r => { r.gamesBack = ((w[0].wins - r.wins) + (r.losses - w[0].losses)) / 2; }); }), previous, at(finals), teams, now()),
    /STANDINGS_ORDER_INVALID|NBA_STANDINGS_REJECTED/);
  // Observation time before the counted game tipped (22:00 < 23:00), and after tip-off but before its
  // confirmations (00:00 < 02:00): the evidence did not exist at that cutoff.
  for (const t of ['2026-11-29T22:00:00.000Z', '2026-11-30T00:00:00.000Z']) {
    assert.throws(() => S.checkStandingsBasis(tampered(d => { d.observedAt = t; d.sources[0].observedAt = t; }), previous, at(finals), teams, now()),
      /STANDINGS_BASIS_BOXES_MISMATCH/);
    // Moving only the ESPN read back is the same cutoff.
    assert.throws(() => S.checkStandingsBasis(tampered(d => { d.sources[0].observedAt = t; }), previous, at(finals), teams, now()),
      /STANDINGS_BASIS_BOXES_MISMATCH/);
  }
  // The checker hands its finals source the file's own ESPN observation time as the cutoff.
  const asked = []; S.checkStandingsBasis(ok.data, previous, cutoff => { asked.push(cutoff); return finals; }, teams, now());
  assert.deepEqual(asked, [ok.data.sources[0].observedAt]);
  // Teams tied on win% may appear in either order (no official tiebreak source; the reader shows them
  // as tied, without distinct seeds). Founder L2 decision pending; records and streaks stay official.
  const tiedBase = structuredClone(previous);
  tiedBase.conferences.West[1].wins = 15; tiedBase.conferences.West = table(tiedBase.conferences.West);
  const tiedAfter = { East: after.East, West: tiedBase.conferences.West };
  for (const order of [tiedAfter.West, [tiedAfter.West[1], tiedAfter.West[0], ...tiedAfter.West.slice(2)]]) {
    const r = await run(espnOf({ ...tiedAfter, West: order }), tiedBase);
    assert.equal(r.reason, null);
    assert.deepEqual(r.data.conferences.West.slice(0, 2).map(x => x.team), order.slice(0, 2).map(x => x.team));
    S.checkStandingsBasis(r.data, tiedBase, at(finals), teams, now());
  }
  // After the base, box W-L equal to the running table is a pre-game record (0022600319: IND 6-14 /
  // CLE 9-11 on a box observed 2h22m after tip-off in #112). Convert from the official score.
  const pregameBox = final('0022600401', '2026-11-29T21:00:00Z', 'ATL', 'BOS', { wins: 15, losses: 3 }, { wins: 14, losses: 3 }, 90, 80);
  const fromPregame = S.officialAfter(previous, [pregameBox], teams);
  assert.deepEqual(fromPregame.used, ['0022600401']);
  assert.deepEqual(fromPregame.state.get('ATL'), { conf: 'East', wins: 16, losses: 3, streak: { type: 'W', count: 3 } });
  assert.deepEqual(fromPregame.state.get('BOS'), { conf: 'East', wins: 14, losses: 4, streak: { type: 'L', count: 1 } });
  const afterPregame = { East: previous.conferences.East.map(r => ({ ...r })), West: previous.conferences.West.map(r => ({ ...r })) };
  Object.assign(afterPregame.East.find(r => r.team === 'ATL'), { wins: 16, streak: { type: 'W', count: 3 } });
  Object.assign(afterPregame.East.find(r => r.team === 'BOS'), { losses: 4, streak: { type: 'L', count: 1 } });
  afterPregame.East.sort((a, b) => b.wins / (b.wins + b.losses) - a.wins / (a.wins + a.losses));
  const okPregame = await run(espnOf(afterPregame), previous, [pregameBox, older]);
  assert.equal(okPregame.reason, null);
  assert.deepEqual(okPregame.data.basis, { previousObservedAt: previous.observedAt, boxes: ['0022600401'] });
  assert.equal(okPregame.data.conferences.East[0].team, 'ATL');
  assert.deepEqual(okPregame.data.conferences.East[0], { team: 'ATL', wins: 16, losses: 3, gamesBack: 0, streak: { type: 'W', count: 3 } });
  S.checkStandingsBasis(okPregame.data, previous, at([pregameBox, older]), teams, now());
  // A later box whose records sit behind the running table is still rejected.
  const behind = final('0022600402', '2026-11-29T21:00:00Z', 'ATL', 'BOS', { wins: 14, losses: 3 }, { wins: 13, losses: 3 }, 90, 80);
  assert.throws(() => S.officialAfter(previous, [behind], teams), /STANDINGS_BASIS_COUNTED_AFTER_BASE/);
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
  // Pre-game conversion of an extra final changes official W-L; ESPN of `after` (only 0400) disagrees.
  await reject(espnOf(after), 'STANDINGS_RECORD_MISMATCH', previous, [...finals, pregameBox]);
  // A box behind the running table still fail-closes the fallback.
  await reject(espnOf(after), 'STANDINGS_BASIS_COUNTED_AFTER_BASE', previous, [behind, ...finals]);
  // Evidence observed after the ESPN read is not counted (nothing left to advance; with another
  // increment, ESPN's newer W-L would disagree instead).
  await reject(espnOf(after), 'STANDINGS_BASIS_UNCHANGED', previous, [{ ...played, availableAt: '2026-11-30T07:00:00.000Z' }, older]);
  // A schedule conflict raised while collecting finals rejects the table with its code.
  const conflicted = await S.refreshStandingsFromFinals(async url => ({ url, observedAt: now(), body: Buffer.from(JSON.stringify(espnOf(after))) }),
    now, teams, t => t, previous, () => { throw new Error('STANDINGS_BASIS_SCHEDULE_CONFLICT: 0022600400'); });
  assert.equal(conflicted.reason, 'STANDINGS_BASIS_SCHEDULE_CONFLICT: 0022600400');
  const transport = await S.refreshStandingsFromFinals(async () => { throw new DOMException('Timed out', 'TimeoutError'); }, now, teams, t => t, previous, () => finals);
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

// Codex #77 finding 3: the season join checks the whole official identity, not id membership.
test('standings fallback: a final counts only with its official schedule identity, not postponed or moved', () => {
  const dir = scratchSite();
  const now = '2026-11-30T12:00:00.000Z';
  const id = '0022600305';
  const real = require(path.join(SITE, 'data/nba-game-boxes.json'));
  const write = (rel, value) => { fs.mkdirSync(path.dirname(path.join(dir, rel)), { recursive: true }); fs.writeFileSync(path.join(dir, rel), JSON.stringify(value)); };
  const read = rel => JSON.parse(fs.readFileSync(path.join(SITE, rel), 'utf8'));
  const catalog = read('data/nba-season-2026-27.json'), schedule = read('data/schedules/' + id + '.json');
  const result = read('data/results/' + id + '.json');
  const reset = () => {
    write('data/nba-game-boxes.json', { [id]: real[id] });
    write('data/nba-season-2026-27.json', catalog);
    write('data/schedules/' + id + '.json', schedule);
    write('data/results/' + id + '.json', result);
  };
  fs.copyFileSync(path.join(SITE, 'js/data/result-pins.js'), path.join(dir, 'js/data/result-pins.js'));
  reset();
  const [one] = D.eligibleFinals(now);
  assert.equal(one.id, id);
  assert.equal(one.tipoff, '2026-11-29T20:30:00Z');
  assert.equal(one.availableAt, new Date(Math.max(...[result.confirmations.nba.observedAt, result.confirmations.espn.observedAt,
    real[id].observedAt].map(Date.parse))).toISOString());
  // Evidence not yet observed at the cutoff (after tip-off, before the confirmations): not offered.
  assert.deepEqual(D.eligibleFinals('2026-11-29T21:00:00.000Z'), []);
  assert.equal(D.eligibleFinals(one.availableAt).length, 1);
  const conflict = (edit, label) => {
    reset(); edit();
    assert.throws(() => D.eligibleFinals(now), /STANDINGS_BASIS_SCHEDULE_CONFLICT: 0022600305/, label);
  };
  const catalogRow = edit => () => write('data/nba-season-2026-27.json', { ...catalog, games: catalog.games.map(r => r[0] === id ? edit([...r]) : r) });
  conflict(catalogRow(r => { [r[1], r[2]] = [r[2], r[1]]; return r; }), 'catalog matchup swapped');
  conflict(catalogRow(r => { r[2] = 'BOS'; return r; }), 'catalog home team changed');
  conflict(catalogRow(r => { r[3] = '2026-11-28T20:30:00Z'; return r; }), 'catalog date changed');
  conflict(() => write('data/nba-season-2026-27.json', { ...catalog, games: catalog.games.filter(r => r[0] !== id) }), 'not in the season catalog');
  conflict(() => write('data/schedules/' + id + '.json', { ...schedule, game: { ...schedule.game, status: 'POSTPONED' } }), 'postponed');
  conflict(() => write('data/schedules/' + id + '.json', { ...schedule, game: { ...schedule.game, status: 'CANCELLED' } }), 'cancelled');
  conflict(() => write('data/schedules/' + id + '.json', { ...schedule, game: { ...schedule.game, tipoff: '2026-11-30T20:30:00Z' } }), 'rescheduled');
  conflict(() => write('data/schedules/' + id + '.json', { ...schedule, game: { ...schedule.game, away: 'BOS' } }), 'schedule team changed');
  conflict(() => write('data/nba-game-boxes.json', { [id]: { ...real[id], away: { ...real[id].away, periods: [0] } } }), 'box invalid');
  // Codex #77 re-review: the join reuses the results step's saved-pregame gate (validateSchedule at the cutoff).
  const C = require('../../site/js/contracts/contracts.js');
  const observed = at => { const source = { ...schedule.source, observedAt: at };
    source.contentFingerprint = C.sha256(C.canonical({ game: schedule.game, originalUrl: source.originalUrl, observedAt: at }));
    return { ...schedule, source }; };
  conflict(() => write('data/schedules/' + id + '.json', observed('2026-11-30T13:00:00.000Z')), 'schedule observed after the cutoff');
  conflict(() => write('data/schedules/' + id + '.json', { ...schedule, source: { ...schedule.source, observedAt: '2026-11-29T10:00:00.000Z' } }), 'schedule fingerprint broken');
  conflict(() => write('data/schedules/' + id + '.json', { ...schedule, validUntil: '2026-11-29T19:00:00Z' }), 'not a per-game pregame observation');
  assert.throws(() => D.assertSavedPregame(observed('2026-11-30T13:00:00.000Z'), now), /PREGAME_SCHEDULE_/);
  assert.doesNotThrow(() => D.assertSavedPregame(schedule, now));
  // The NBA Cup championship (0062…) is never a standings game.
  reset(); write('data/nba-game-boxes.json', { '0062600001': real[id] });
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

// Codex #77 finding 2: the publish job applies the patch in one checkout and runs the checker from a
// pristine checkout of the base. The standings check must recompute from the STAGED game files.
// Workflow-shaped replay: base lacks final 0022600311; the staged change adds it and a fallback table.
test('standings fallback: --check-publish recomputes from the staged index, not the trusted checkout', async () => {
  const { execFileSync } = require('node:child_process');
  const S = require('../../scripts/nba-standings.js');
  const REPO = path.join(__dirname, '../..');
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'mosport-publish-'));
  const repo = path.join(tmp, 'repo'), trusted = path.join(tmp, 'trusted');
  const git = (...a) => execFileSync('git', ['-C', repo, '-c', 'user.name=t', '-c', 'user.email=t@example.invalid', ...a], { encoding: 'utf8' });
  for (const rel of ['scripts', 'site/js', 'site/data']) fs.cpSync(path.join(REPO, rel), path.join(repo, rel), { recursive: true });
  // The results workflow freezes the data it wrote read-only (chmod -R a-w) before these tests run, and
  // cpSync keeps those modes. Only this temporary copy is made writable; the checkout is not touched.
  const unfreeze = p => { const st = fs.lstatSync(p); if (st.isSymbolicLink()) return;
    fs.chmodSync(p, st.mode | (st.isDirectory() ? 0o700 : 0o600));
    if (st.isDirectory()) for (const name of fs.readdirSync(p)) unfreeze(path.join(p, name)); };
  unfreeze(repo);
  // The replay starts from a fixed base table (the standings published 2026-11-29), not from whatever
  // table the checkout holds: a run that has just written a newer table must not change this test.
  fs.writeFileSync(path.join(repo, 'site/data/nba-standings.json'), fs.readFileSync(path.join(__dirname, '../fixtures/nba-standings-2026-11-29.json')));
  const id = '0022600311';
  const file = rel => path.join(repo, 'site', rel);
  const real = { box: JSON.parse(fs.readFileSync(file('data/nba-game-boxes.json'))), pins: fs.readFileSync(file('js/data/result-pins.js'), 'utf8'),
    result: fs.readFileSync(file('data/results/' + id + '.json'), 'utf8'), analysis: fs.readFileSync(file('data/analysis/' + id + '.json'), 'utf8') };
  // Base: the same tree before game 311's final was published.
  const { [id]: box311, ...baseBoxes } = real.box;
  fs.writeFileSync(file('data/nba-game-boxes.json'), JSON.stringify(baseBoxes, null, 2) + '\n');
  // Base pins: the real file without 311's entry. Staged pins: that base with the entry appended, the
  // only form the append-only pin check accepts (on main, later finals now follow 311).
  const pinEntry = new RegExp("\\n    /\\* Automated two-source verification \\(scripts/nba-daily-results\\.js\\), league day 2026-11-29: [^\\n]*\\*/\\n    '" + id + "': Object\\.freeze\\(\\{[^\\n]*\\}\\),?").exec(real.pins);
  assert.ok(pinEntry);
  const basePins = real.pins.slice(0, pinEntry.index) + real.pins.slice(pinEntry.index + pinEntry[0].length);
  const pinsEnd = basePins.lastIndexOf('\n  });');
  real.pins = basePins.slice(0, pinsEnd) + ',' + pinEntry[0].replace(/,$/, '') + basePins.slice(pinsEnd);
  assert.deepEqual(Object.keys(D.parseResultPins(real.pins)).sort(), Object.keys(D.parseResultPins(basePins)).concat(id).sort());
  fs.writeFileSync(file('js/data/result-pins.js'), basePins);
  fs.rmSync(file('data/results/' + id + '.json'));
  fs.writeFileSync(file('data/analysis/' + id + '.json'), JSON.stringify({ ...JSON.parse(real.analysis), postgame: null }, null, 2) + '\n');
  git('init', '-q'); git('add', '-A'); git('commit', '-qm', 'base');
  const BASE = git('rev-parse', 'HEAD').trim();
  git('worktree', 'add', '-q', '--detach', trusted, BASE);
  // Staged: the final, and a fallback table built by the real generation path from those files.
  fs.writeFileSync(file('data/nba-game-boxes.json'), JSON.stringify(real.box, null, 2) + '\n');
  fs.writeFileSync(file('js/data/result-pins.js'), real.pins);
  fs.writeFileSync(file('data/results/' + id + '.json'), real.result);
  fs.writeFileSync(file('data/analysis/' + id + '.json'), real.analysis);
  const previous = JSON.parse(fs.readFileSync(file('data/nba-standings.json')));
  const teams = new Set([...Object.values(previous.conferences).flat()].map(r => r.team));
  const cutoff = '2026-11-30T06:00:00.000Z', clock = () => '2026-11-30T06:00:01.000Z';
  D.useSiteRoot(path.join(repo, 'site'));
  const { state } = S.officialAfter(previous, D.eligibleFinals(cutoff), teams);
  const pct = r => r.wins / (r.wins + r.losses);
  const espn = { season: { year: 2027 }, children: ['East', 'West'].map(name => {
    const rows = previous.conferences[name].map(r => ({ team: r.team, ...state.get(r.team) })).sort((a, b) => pct(b) - pct(a));
    return { name: name + 'ern Conference', standings: { entries: rows.map((r, i) => ({ team: { abbreviation: r.team }, stats: [
      { name: 'wins', value: r.wins }, { name: 'losses', value: r.losses }, { name: 'playoffSeed', value: i + 1 },
      { name: 'gamesBehind', value: ((rows[0].wins - r.wins) + (r.losses - rows[0].losses)) / 2 },
      { name: 'streak', displayValue: r.streak.type + r.streak.count }] })) } };
  }) };
  // Raw snapshots (Option A): the artifact directory holds each source body under its SHA-256.
  const rawDir = path.join(tmp, 'standings-raw');
  fs.mkdirSync(rawDir);
  const putRaw = body => {
    const sha256 = require('node:crypto').createHash('sha256').update(body).digest('hex');
    fs.writeFileSync(path.join(rawDir, sha256 + '.bin'), body);
    return { sha256, bytes: body.length };
  };
  putRaw(Buffer.from(JSON.stringify(espn)));
  // Source bodies that the pure parsers project to exactly `conferences` (row order = seed order).
  const TEAM_IDS = 'ATL BOS CLE NOP CHI DAL DEN GSW HOU LAC LAL MIA MIL MIN BKN NYK ORL IND PHI PHX POR SAC SAS OKC TOR UTA MEM WAS DET CHA'.split(' ');
  const bodiesOf = conferences => ({
    [S.NBA]: Buffer.from(JSON.stringify({ resultSets: [{ name: 'Standings',
      headers: ['SeasonID', 'TeamID', 'Conference', 'PlayoffRank', 'WINS', 'LOSSES', 'ConferenceGamesBack', 'strCurrentStreak'],
      rowSet: ['East', 'West'].flatMap(name => conferences[name].map((r, i) => ['22026', 1610612737 + TEAM_IDS.indexOf(r.team), name, i + 1, r.wins, r.losses,
        r.gamesBack ?? null, r.streak ? r.streak.type + ' ' + r.streak.count : ''])) }] })),
    [S.ESPN]: Buffer.from(JSON.stringify({ season: { year: 2027 }, children: ['East', 'West'].map(name => ({ name: name + 'ern Conference',
      standings: { entries: conferences[name].map((r, i) => ({ team: { abbreviation: r.team }, stats: [
        { name: 'wins', value: r.wins }, { name: 'losses', value: r.losses }, { name: 'playoffSeed', value: i + 1 },
        ...(r.gamesBack === undefined ? [] : [{ name: 'gamesBehind', value: r.gamesBack }]),
        ...(r.streak ? [{ name: 'streak', displayValue: r.streak.type + r.streak.count }] : [])] })) } })) }))
  });
  // Evidence for a two-source file whose raw snapshots say `conferences` (default: the file's own table).
  const snapshots = (data, conferences = data.conferences) => { const bodies = bodiesOf(conferences);
    return data.sources.map(source => ({ ...source, ...putRaw(bodies[source.url]) })); };
  const built = await S.refreshStandingsFromFinals(async url => ({ url, observedAt: cutoff, body: Buffer.from(JSON.stringify(espn)) }),
    clock, teams, t => t, previous, at => D.eligibleFinals(at));
  assert.equal(built.reason, null);
  assert.equal(built.data.basis.boxes.length, 10);
  assert.ok(built.data.basis.boxes.includes(id));
  assert.equal(built.evidence.length, 1);
  assert.match(built.evidence[0].sha256, /^[0-9a-f]{64}$/);
  // The report records the run's own source evidence; a tampered file is staged with evidence aligned to it.
  const aligned = data => data.sources.map(s => ({ ...s, sha256: built.evidence[0].sha256, bytes: built.evidence[0].bytes }));
  const stage = (data, standings = { data, evidence: aligned(data), reason: null, primaryReason: 'NBA TIMEOUT' }, games = true) => {
    fs.writeFileSync(file('data/nba-standings.json'), JSON.stringify(data, null, 2) + '\n');
    git('add', '-A');
    const report = path.join(tmp, 'report.json');
    fs.writeFileSync(report, JSON.stringify({ step: 'results', mode: 'WRITE', standings,
      written: [...(games ? ['data/results/' + id + '.json', 'data/analysis/' + id + '.json'] : []), 'data/nba-standings.json'],
      days: [{ day: '2026-11-29', games: games ? [{ gameId: id, analysis: JSON.parse(real.analysis) }] : [] }] }));
    return report;
  };
  const check = (report, extra = ['--publish-staged', repo, '--standings-raw', rawDir], base = BASE) => execFileSync(process.execPath,
    [path.join(trusted, 'scripts/nba-daily-results.js'), '--check-publish', report, '--publish-base', base, ...extra],
    { cwd: repo, encoding: 'utf8', stdio: 'pipe' });
  const fails = (report, pattern, extra, base) => assert.throws(() => check(report, extra, base), e => pattern.test(String(e.stderr)), pattern);

  // The counterexample: the trusted checkout alone does not hold 311, so recomputing from it fails.
  D.useSiteRoot(path.join(trusted, 'site'));
  assert.throws(() => S.checkStandingsBasis(built.data, previous, at => D.eligibleFinals(at), teams, clock()), /STANDINGS_BASIS_BOXES_MISMATCH/);
  // The staged index holds it: the valid refresh passes publish.
  const report = stage(built.data);
  assert.match(check(report), /"publishDiffMatchesReport":true/);
  // The verify job runs the same check from the patched checkout itself: it passes there too.
  assert.match(execFileSync(process.execPath, [path.join(repo, 'scripts/nba-daily-results.js'), '--check-publish', report,
    '--publish-base', BASE, '--publish-staged', repo, '--standings-raw', rawDir], { cwd: repo, encoding: 'utf8' }), /"publishDiffMatchesReport":true/);
  fails(report, /PUBLISH_STAGED_INVALID/, []);   // the staged checkout must be named explicitly
  // Raw-snapshot binding (Option A): without the snapshot, or with other bytes under its name, nothing publishes.
  fails(report, /STANDINGS_RAW_MISSING/, ['--publish-staged', repo]);
  fails(report, /STANDINGS_RAW_MISSING/, ['--publish-staged', repo, '--standings-raw', path.join(tmp, 'absent')]);
  const snapshotFile = path.join(rawDir, built.evidence[0].sha256 + '.bin'), snapshot = fs.readFileSync(snapshotFile);
  fs.writeFileSync(snapshotFile, Buffer.concat([snapshot, Buffer.from(' ')]));
  fails(report, /STANDINGS_RAW_MISMATCH/);
  fs.writeFileSync(snapshotFile, snapshot);
  // Fallback path: every team's W-L and streak must match the ESPN raw snapshot. A correctly recomputed
  // table whose recorded snapshot says otherwise (ATL streak; ATL one more win) is refused.
  const espnSays = edit => { const copy = structuredClone(espn);
    edit(copy.children.flatMap(c => c.standings.entries).find(e => e.team.abbreviation === 'ATL').stats);
    return [{ ...built.data.sources[0], ...putRaw(Buffer.from(JSON.stringify(copy))) }]; };
  const withSnapshot = evidence => stage(built.data, { data: built.data, evidence, reason: null, primaryReason: 'NBA TIMEOUT' });
  fails(withSnapshot(espnSays(stats => { stats[4].displayValue = 'L1'; })), /STANDINGS_STREAK_MISMATCH/);
  fails(withSnapshot(espnSays(stats => { stats[0].value++; })), /STANDINGS_RECORD_MISMATCH/);
  // Tampered staged inputs still fail: standings games back / order / backdated observation,
  fails(stage({ ...built.data, conferences: { ...built.data.conferences,
    West: built.data.conferences.West.map((r, i) => i === 4 ? { ...r, gamesBack: 99 } : r) } }), /STANDINGS_GAMES_BACK_MISMATCH/);
  const w = built.data.conferences.West;
  fails(stage({ ...built.data, conferences: { ...built.data.conferences, West: [...w.slice(1), w[0]] } }), /STANDINGS_ORDER_INVALID|STANDINGS_GAMES_BACK_MISMATCH/);
  const early = '2026-11-29T20:00:00.000Z';
  fails(stage({ ...built.data, observedAt: early, sources: [{ ...built.data.sources[0], observedAt: early }] }), /STANDINGS_BASIS_BOXES_MISMATCH/);
  // and a staged box whose official record does not follow from the score.
  const bent = structuredClone(real.box); bent[id].home.record.wins++;
  fs.writeFileSync(file('data/nba-game-boxes.json'), JSON.stringify(bent, null, 2) + '\n');
  fails(stage(built.data), /STANDINGS_BASIS_(GAP|ROW_MISMATCH)/);
  fs.writeFileSync(file('data/nba-game-boxes.json'), JSON.stringify(real.box, null, 2) + '\n');
  assert.match(check(stage(built.data)), /"standingsPath":"BASIS"/);

  // Codex #77 re-review blocker 1: drop `basis`, claim the NBA two-source path, add 300 wins and
  // gamesBack 99 to one row. The report still says stats.nba.com timed out.
  const { NBA: NBA_URL, ESPN: ESPN_URL } = S;
  const twoSource = conferences => {
    const { basis, ...rest } = built.data;
    return { ...rest, conferences, sources: [{ url: NBA_URL, observedAt: cutoff }, { url: ESPN_URL, observedAt: cutoff }] };
  };
  const bent300 = twoSource({ ...built.data.conferences, East: built.data.conferences.East.map((r, i) => i === 3 ? { ...r, wins: r.wins + 300, gamesBack: 99 } : r) });
  fails(stage(bent300), /STANDINGS_PATH_MISMATCH/);
  // Same file, the report's NBA failure removed as well: the two-source table is still recomputed.
  const claim = (data, evidence = snapshots(data)) => stage(data, { data, evidence, reason: null });
  fails(claim(bent300), /STANDINGS_TWO_SOURCE_GAMES_INVALID/);
  // Each internal check on its own (rows re-sorted and games back recomputed where the mutation would otherwise trip them):
  const resort = rows => {
    const sorted = rows.slice().sort((a, b) => b.wins / (b.wins + b.losses) - a.wins / (a.wins + a.losses));
    return sorted.map(r => ({ ...r, gamesBack: ((sorted[0].wins - r.wins) + (r.losses - sorted[0].losses)) / 2 }));
  };
  const mutate = (conf, f) => twoSource({ ...built.data.conferences, [conf]: resort(built.data.conferences[conf].map(f)) });
  const valid = twoSource(built.data.conferences);
  assert.match(check(claim(valid)), /"standingsPath":"TWO_SOURCE"/);   // a consistent two-source table passes
  fails(stage(valid), /STANDINGS_PATH_MISMATCH/);                       // ... but never when the report says NBA failed

  // Codex #77 3rd review (6114127471), blocker 2: every record, the order, games back and the receipts
  // are right, only Atlanta's streak is wrong. The internal two-source check accepts it (the reproduced
  // blocker); the table rebuilt from the raw snapshots does not.
  D.useSiteRoot(path.join(repo, 'site'));
  const finalsAt = at => D.eligibleFinals(at), scheduled = at => D.scheduledBefore(at);
  const atl = valid.conferences.East.find(r => r.team === 'ATL');
  assert.ok(atl.streak.type === 'W' && atl.losses > 0);
  const wrongStreak = { ...valid, conferences: { ...valid.conferences,
    East: valid.conferences.East.map(r => r.team === 'ATL' ? { ...r, streak: { type: 'L', count: 1 } } : r) } };
  S.checkTwoSourceTable(wrongStreak, previous, finalsAt, scheduled, teams);
  const honest = snapshots(valid);
  const publication = (data, evidence, raw = e => fs.readFileSync(path.join(rawDir, e.sha256 + '.bin'))) =>
    S.checkStandingsPublication(data, { data, evidence, reason: null }, previous, { finalsAt, scheduledBefore: scheduled, raw }, teams, new Date().toISOString());
  assert.equal(publication(valid, honest), 'TWO_SOURCE');
  assert.throws(() => publication(wrongStreak, honest), /STANDINGS_RAW_TABLE_MISMATCH/);
  assert.throws(() => publication(valid, honest, () => null), /STANDINGS_RAW_MISSING/);
  fails(claim(wrongStreak, honest), /STANDINGS_RAW_TABLE_MISMATCH/);

  // Blocker 1: a balanced fake result while a game is in progress. 0022600305 MIA @ CLE tipped at
  // 20:30Z; at 20:31Z no final exists, yet a table giving Cleveland the win and Miami the loss keeps
  // league W = L, stays inside the schedule (the game has tipped) and passes the internal check. The
  // NBA and ESPN snapshots read at 20:31Z still hold the earlier records, so the rebuild refuses it.
  const during = '2026-11-29T20:31:00.000Z';
  assert.deepEqual(JSON.parse(fs.readFileSync(file('data/nba-season-2026-27.json'))).games.find(g => g[0] === '0022600305').slice(1, 4), ['MIA', 'CLE', '2026-11-29T20:30:00Z']);
  const at2031 = conferences => ({ schema: previous.schema, observedAt: during, conferences,
    sources: [{ url: NBA_URL, observedAt: during }, { url: ESPN_URL, observedAt: during }] });
  const truth = at2031(previous.conferences);
  const fakeLoss = at2031({ ...previous.conferences, East: resort(previous.conferences.East.map(r =>
    r.team === 'CLE' ? { ...r, wins: r.wins + 1, streak: { type: 'W', count: 1 } } :
    r.team === 'MIA' ? { ...r, losses: r.losses + 1, streak: { type: 'L', count: 1 } } : r)) });
  assert.equal(D.eligibleFinals(during).some(g => g.id === '0022600305'), false);
  S.checkTwoSourceTable(fakeLoss, previous, finalsAt, scheduled, teams);
  const before = snapshots(truth);
  assert.throws(() => publication(fakeLoss, before), /STANDINGS_RAW_TABLE_MISMATCH/);
  fails(claim(fakeLoss, before), /STANDINGS_RAW_TABLE_MISMATCH/);
  // The same fake with snapshots forged to agree is still stopped one minute earlier (not yet tipped).
  const early2029 = { ...fakeLoss, observedAt: '2026-11-29T20:30:00.000Z', sources: fakeLoss.sources.map(s => ({ ...s, observedAt: '2026-11-29T20:30:00.000Z' })) };
  assert.throws(() => publication(early2029, snapshots(early2029)), /STANDINGS_TWO_SOURCE_AHEAD_OF_SCHEDULE/);
  D.useSiteRoot(path.join(trusted, 'site'));
  fails(stage(valid, { data: valid, evidence: aligned(valid).slice(1), reason: null }), /STANDINGS_EVIDENCE_MISMATCH/);
  fails(stage(valid, { data: valid, evidence: aligned(valid).map(e => ({ ...e, sha256: 'x' })), reason: null }), /STANDINGS_EVIDENCE_MISMATCH/);
  fails(claim(mutate('East', (r, i) => i === 3 ? { ...r, wins: r.wins + 1 } : r)), /STANDINGS_TWO_SOURCE_TOTALS_MISMATCH/);
  fails(claim(mutate('East', (r, i) => i === 0 ? { ...r, streak: { type: r.streak.type, count: 80 } } : r)), /STANDINGS_TWO_SOURCE_STREAK_INVALID/);
  fails(claim(twoSource({ ...built.data.conferences, West: built.data.conferences.West.map((r, i) => i === 4 ? { ...r, gamesBack: 99 } : r) })), /STANDINGS_GAMES_BACK_MISMATCH/);
  fails(claim(twoSource({ ...built.data.conferences, West: [...w.slice(1), w[0]] })), /STANDINGS_ORDER_INVALID|STANDINGS_GAMES_BACK_MISMATCH/);
  // Totals balanced (one team +1 W, another +1 L): more games than the official schedule had tipped off.
  const [a, b] = [built.data.conferences.East[0].team, built.data.conferences.East[1].team];
  fails(claim(mutate('East', r => r.team === a ? { ...r, wins: r.wins + 1 } : r.team === b ? { ...r, losses: r.losses + 1 } : r)), /STANDINGS_TWO_SOURCE_AHEAD_OF_SCHEDULE/);
  // Behind the base table, or behind a published official box record.
  const rolled = mutate('East', r => r.team === a ? { ...r, wins: previous.conferences.East.find(p => p.team === a).wins - 1 } :
    r.team === b ? { ...r, losses: previous.conferences.East.find(p => p.team === b).losses - 1 } : r);
  fails(claim(rolled), /STANDINGS_TWO_SOURCE_(TOTALS_MISMATCH|BEHIND_BASE)/);
  const swapConf = twoSource({ East: built.data.conferences.West, West: built.data.conferences.East });
  fails(claim(swapConf), /STANDINGS_CONFERENCE_MISMATCH/);
  // The base table relabelled as a fresh two-source read: behind final 311's official box record.
  fails(claim(twoSource(previous.conferences)), /STANDINGS_TWO_SOURCE_BEHIND_OFFICIAL_BOX/);
  git('worktree', 'remove', '--force', trusted);

  // Codex #77 re-review blocker 2: a standings-only refresh. The finals it is rebuilt from are already
  // on main; this run verified no new game (ALREADY_PINNED). Replay the publish job: trusted check,
  // the real commit reporter, and the workflow's own evidence grep (read from the workflow file).
  fs.writeFileSync(file('data/nba-standings.json'), JSON.stringify(previous, null, 2) + '\n');
  git('add', '-A'); git('commit', '-qm', 'finals on main');
  const BASE2 = git('rev-parse', 'HEAD').trim();
  git('worktree', 'add', '-q', '--detach', trusted, BASE2);
  const only = stage(built.data, { data: built.data, evidence: built.evidence, reason: null, primaryReason: 'NBA TIMEOUT' }, false);
  const rep = JSON.parse(fs.readFileSync(only));
  rep.days[0].games = [{ gameId: id, matchup: 'X @ Y', tipoff: '2026-11-29T20:00:00Z', state: 'ALREADY_PINNED' }];
  fs.writeFileSync(only, JSON.stringify(rep));
  assert.match(check(only, undefined, BASE2), /"standingsPath":"BASIS"/);
  const yml = fs.readFileSync(path.join(REPO, '.github/workflows/nba-daily-results.yml'), 'utf8');
  const gate = yml.split('\n').map(l => l.trim()).filter(l => l.includes('EVIDENCE_MISSING') && l.startsWith('grep -q'));
  assert.equal(gate.length, 1);
  const commitText = path.join(tmp, 'commit.txt');
  const publishGate = reportFile => {
    fs.writeFileSync(commitText, execFileSync(process.execPath, [path.join(trusted, 'scripts/nba-daily-results-report.js'), 'commit', reportFile], { encoding: 'utf8' }));
    return require('node:child_process').spawnSync('bash', ['-c', gate[0]], { env: { ...process.env, RUNNER_TEMP: tmp }, encoding: 'utf8' });
  };
  const passed = publishGate(only);
  assert.equal(passed.status, 0, passed.stdout);
  const text = fs.readFileSync(commitText, 'utf8');
  assert.match(text, /更新排名/);
  assert.ok(text.includes('ESPN 排名：' + S.ESPN + ' · ' + cutoff + ' · sha256 `' + built.evidence[0].sha256 + '`'), text);
  assert.ok(text.includes('已發布 NBA box ' + built.data.basis.boxes.join(', ')), text);
  // Without the standings evidence the same report stops at EVIDENCE_MISSING (the reproduced failure).
  delete rep.standings.evidence;
  fs.writeFileSync(only, JSON.stringify(rep));
  const missing = publishGate(only);
  assert.equal(missing.status, 1);
  assert.match(missing.stdout, /EVIDENCE_MISSING/);
  fails(only, /STANDINGS_EVIDENCE_MISMATCH/, undefined, BASE2);   // and publish refuses it
  git('worktree', 'remove', '--force', trusted);
});

// Codex #77 re-review (non-blocking): a pin inside a comment is not an active pin.
test('staged pin parser ignores entries inside comments', () => {
  const text = fs.readFileSync(path.join(SITE, 'js/data/result-pins.js'), 'utf8');
  const pins = D.parseResultPins(text);
  const at = text.indexOf("Object.freeze({", text.indexOf("'" + Object.keys(pins)[0] + "'")) ;
  assert.ok(at > 0);
  const lineStart = text.lastIndexOf('\n', at);
  const hidden = text.slice(0, lineStart) + "\n    /* '0022600999': Object.freeze({ digest: '" + 'a'.repeat(64) + "', receiptRef: 'MAG-AUTO-0022600999-R1' }), */" + text.slice(lineStart);
  const parsed = D.parseResultPins(hidden);
  assert.equal(Object.hasOwn(parsed, '0022600999'), false);
  assert.deepEqual(parsed, pins);
});

// Stale-standings alert: stats.nba.com timed out, nothing replaced the table, and the published table
// was observed more than one league day (US Eastern date) before the run.
test('stale standings alert: NBA TIMEOUT with a table more than one league day old', () => {
  const S = require('../../scripts/nba-standings.js');
  const { execFileSync } = require('node:child_process');
  const observedAt = '2026-11-29T06:31:47.063Z';   // league day 2026-11-29 (01:31 ET)
  const stale = (now, o = {}) => S.staleStandings({ reason: 'NBA TIMEOUT', observedAt, now, ...o });
  assert.equal(stale('2026-11-29T23:00:00.000Z'), null);                    // same league day
  assert.equal(stale('2026-12-01T04:59:59.000Z'), null);                    // exactly one league day behind (Nov 30 ET)
  assert.deepEqual(stale('2026-12-01T05:00:00.000Z'), { observedAt, leagueDay: '2026-11-29', currentLeagueDay: '2026-12-01', leagueDaysBehind: 2 });
  const late = '2026-12-03T04:00:00.000Z';
  assert.equal(stale(late).leagueDaysBehind, 3);
  // Only an unsuccessful refresh caused by the NBA timeout: the fallback's own failure still counts
  // (primaryReason), a refreshed table, another cause or an open bot PR does not.
  assert.equal(stale(late, { reason: 'STANDINGS_RECORD_MISMATCH', primaryReason: 'NBA TIMEOUT' }).leagueDaysBehind, 3);
  assert.equal(stale(late, { reason: 'NBA TIMEOUT, ESPN TIMEOUT' }).leagueDaysBehind, 3);
  assert.equal(stale(late, { reason: null, primaryReason: 'NBA TIMEOUT' }), null);
  assert.equal(stale(late, { reason: 'ESPN TIMEOUT' }), null);
  assert.equal(stale(late, { reason: 'NBA SOURCE_HTTP_403' }), null);
  assert.equal(stale(late, { reason: 'PENDING_IN_OPEN_PR' }), null);
  assert.equal(stale(late, { observedAt: undefined }), null);

  // Reporter: a fixed line for the alert issue, a per-league-day key, nothing when not stale.
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'mosport-stale-'));
  const run = (mode, report) => { const file = path.join(dir, 'report.json'); fs.writeFileSync(file, JSON.stringify(report));
    return execFileSync(process.execPath, [path.join(__dirname, '../../scripts/nba-daily-results-report.js'), mode, file], { encoding: 'utf8' }); };
  const base = { step: 'results', mode: 'WRITE', days: [], written: [], standings: { reason: 'NBA TIMEOUT' } };
  const flagged = { ...base, standingsStale: stale(late) };
  assert.equal(run('standings-stale', base), '');
  assert.match(run('standings-stale', flagged), /^\*\*戰績未更新\*\*.*NBA TIMEOUT.*2026-11-29T06:31:47\.063Z.*聯盟日 2026-11-29.*聯盟日 2026-12-02.*Standings as of/);
  assert.doesNotMatch(run('alert-key', base), /standings-stale/);
  assert.match(run('alert-key', flagged), /<!-- standings-stale:2026-12-02 -->\n$/);
  // Report text never reaches the issue unvalidated.
  assert.equal(run('standings-stale', { ...base, standingsStale: { ...stale(late), leagueDay: '](http://x) @someone' } }), '');

  // Workflow wiring: the verify job exposes the flag for a writing run and the alert job fires on it.
  const yml = fs.readFileSync(path.join(__dirname, '../../.github/workflows/nba-daily-results.yml'), 'utf8');
  assert.match(yml, /standings_stale: \$\{\{ steps\.gate\.outputs\.standings_stale \}\}/);
  assert.match(yml, /\[ "\$DRY" = false \] && \[ -n "\$\(node scripts\/nba-daily-results-report\.js standings-stale /);
  assert.match(yml, /needs\.verify\.outputs\.standings_stale == 'true'/);
  // Raw snapshots travel in the existing artifact (kept 14 days) and both publish checks read them.
  assert.match(yml, /--standings-raw "\$RUNNER_TEMP\/out\/standings-raw"\)/);
  assert.equal(yml.split('--check-publish').length - 1, yml.split('--standings-raw "$').length - 2);
  assert.match(yml, /path: \$\{\{ runner\.temp \}\}\/out\/\n\s+if-no-files-found: ignore\n\s+retention-days: 14/);
});

test('standings raw snapshots: one pure parser per source; bodies are stored by digest and re-read exactly', () => {
  const S = require('../../scripts/nba-standings.js');
  const crypto = require('node:crypto');
  const nba = Buffer.from(JSON.stringify({ resultSets: [{ name: 'Other', headers: [], rowSet: [] },
    { name: 'Standings', headers: ['TeamID', 'WINS'], rowSet: [[1610612737, 12]] }] }));
  assert.deepEqual(S.parseNbaStandings(nba), [{ TeamID: 1610612737, WINS: 12 }]);
  assert.deepEqual(S.parseNbaStandings(nba.toString()), S.parseNbaStandings(nba));   // bytes or text, same rows
  const entry = { team: { abbreviation: 'ATL' }, stats: [] };
  const espn = year => JSON.stringify({ season: { year }, children: [{ name: 'Eastern Conference', standings: { entries: [entry] } }, { name: 'Western Conference', standings: {} }] });
  assert.deepEqual(S.parseEspnStandings(Buffer.from(espn(2027))), { East: [entry], West: [] });
  assert.throws(() => S.parseEspnStandings(espn(2026)), /ESPN_STANDINGS_SEASON_MISMATCH/);
  assert.throws(() => S.parseEspnStandings(JSON.stringify({ season: { year: 2027 }, children: [{ name: 'Eastern Conference' }] })), /ESPN_STANDINGS_CONFERENCE_INVALID/);

  const dir = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'mosport-raw-')), 'standings-raw');
  const evidence = [nba, Buffer.from(espn(2027))].map((body, i) => ({ url: i ? S.ESPN : S.NBA, observedAt: '2026-12-03T00:00:0' + i + '.000Z',
    sha256: crypto.createHash('sha256').update(body).digest('hex'), bytes: body.length, body }));
  D.writeStandingsRaw(dir, evidence, new Map(evidence.map(e => [e.url + ' ' + e.observedAt, e.body])));
  assert.deepEqual(fs.readdirSync(dir).sort(), evidence.map(e => e.sha256 + '.bin').sort());
  const read = D.readStandingsRaw(dir);
  for (const e of evidence) assert.ok(read(e).equals(e.body));
  assert.equal(read({ sha256: '../' + evidence[0].sha256 }), null);   // a name that is not a digest is never a path
  assert.equal(read({ sha256: 'f'.repeat(64) }), null);
  assert.equal(D.readStandingsRaw(undefined)(evidence[0]), null);
});
