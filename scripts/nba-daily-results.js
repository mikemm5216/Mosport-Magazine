/* Daily verified NBA results for the public Magazine (Issue #170, Beta-0).
 *
 * Two steps, both fail closed:
 *   pregame  Before tip-off, read the official NBA day listing and each game page and
 *            save a per-game schedule observation (mosport-b/schedule-entry@1) with the
 *            real observation time. It is valid only until the scheduled tip-off.
 *   results  After the official FINAL, read the NBA day listing, the NBA box score page
 *            and the ESPN scoreboard. Only two-source agreement on the same game
 *            (identity, tip-off instant, FINAL, both scores) produces a result projection,
 *            its B-side pin and the reduced official box.
 *
 * Sources are the same public pages the A producer reads (NBA #174): nba.com day listing,
 * nba.com game box-score page and the ESPN site scoreboard. Raw bodies are never written
 * to the repository; only the public projection plus URL / observedAt / SHA-256 evidence.
 * Default is no-write (dry run). --write writes data files; nothing here commits,
 * pushes, merges or deploys.
 */
'use strict';
const A = require('./nba-analysis.js');
const { isDeepStrictEqual } = require('node:util');
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const { parseArgs } = require('node:util');
const { NBA: NBA_STANDINGS, FILE: STANDINGS_FILE, validateStandings, refreshStandings, refreshStandingsFromFinals, checkStandingsPublication, staleStandings } = require('./nba-standings.js');

const root = path.resolve(__dirname, '..');
let siteRoot = path.join(root, 'site');
const C = require(path.join(root, 'site/js/contracts/contracts.js'));
/* Tests point the reader/writer at a scratch copy of site/. */
function useSiteRoot(dir) { siteRoot = path.resolve(dir); }

const UA = 'Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131 Safari/537.36';
const { PREGAME_MARGIN_MS } = A;
const RECEIPT_PREFIX = 'MAG-AUTO-';
/* ESPN abbreviations that differ from the official NBA tricode. */
const ESPN_TO_NBA = { GS: 'GSW', NO: 'NOP', NY: 'NYK', SA: 'SAS', UTAH: 'UTA', WSH: 'WAS', PHO: 'PHX', BRK: 'BKN' };
const etDay = new Intl.DateTimeFormat('en-CA', { timeZone: 'America/New_York' });
// Founder 2026-11-29 10:54 Asia/Taipei: games before automation starts stay schedule-only (no backfill).
// Finals are published automatically only for ET league days on or after this date.
const W2_BACKFILL_DAYS = new Set(['2026-11-27', '2026-11-28']);
const RESULTS_FROM_DAY = '2026-11-29';

const sha256 = bytes => crypto.createHash('sha256').update(bytes).digest('hex');
const listingUrl = day => 'https://www.nba.com/games?date=' + day;
const boxUrl = id => 'https://www.nba.com/game/' + id + '/box-score';
const gameUrl = (away, home, id) => 'https://www.nba.com/game/' + away.toLowerCase() + '-vs-' + home.toLowerCase() + '-' + id;
const espnUrl = day => 'https://site.api.espn.com/apis/site/v2/sports/basketball/nba/scoreboard?dates=' + day.replaceAll('-', '') + '&limit=200';
const instant = s => (typeof s === 'string' ? Date.parse(s) : NaN);

class Blocked extends Error {
  constructor(code, detail) { super(code + (detail ? ': ' + detail : '')); this.code = code; }
}

/* One HTTP 200 response bound to its exact bytes and the time it was fully received. */
async function fetchSource(url, fetchImpl = globalThis.fetch, clock = () => new Date().toISOString()) {
  const headers = { 'user-agent': UA, accept: '*/*' };
  if (url === NBA_STANDINGS) Object.assign(headers, {
    accept: 'application/json', referer: 'https://www.nba.com/', origin: 'https://www.nba.com'
  });
  const res = await fetchImpl(url, { redirect: 'manual', signal: AbortSignal.timeout(20000), headers });
  const bytes = Buffer.from(await res.arrayBuffer());
  const observedAt = clock();
  if (res.status !== 200) throw new Blocked('SOURCE_HTTP_' + res.status, url);
  return { url, observedAt, sha256: sha256(bytes), bytes: bytes.length, body: bytes };
}
const evidence = s => ({ url: s.url, observedAt: s.observedAt, sha256: s.sha256, bytes: s.bytes });

function nextData(bytes) {
  let html;
  try { html = new TextDecoder('utf-8', { fatal: true }).decode(bytes); } catch { throw new Blocked('SOURCE_NOT_UTF8'); }
  const m = /<script id="__NEXT_DATA__" type="application\/json"[^>]*>([\s\S]*?)<\/script>/.exec(html);
  if (!m) throw new Blocked('NEXT_DATA_MISSING');
  try { return JSON.parse(m[1]).props.pageProps; } catch { throw new Blocked('NEXT_DATA_INVALID'); }
}

const isInt = n => Number.isSafeInteger(n) && n >= 0;
function teamCodes() {
  const sandbox = { window: {} };
  const src = fs.readFileSync(path.join(siteRoot, 'js/teams.nba.js'), 'utf8');
  new Function('window', src)(sandbox.window);
  const list = sandbox.window.MOSPORT_TEAMS && sandbox.window.MOSPORT_TEAMS.list;
  const codes = Array.isArray(list) ? list.map(t => t.code) : [];
  if (codes.length !== 30) throw new Blocked('TEAM_REGISTRY_UNREADABLE');
  return new Set(codes);
}

/* The official day listing: selected date, unpaginated. The raw game cards, in page order. */
function listingCardData(source, day) {
  const props = nextData(source.body);
  if (props.selectedDate !== day) throw new Blocked('LISTING_DATE_MISMATCH', String(props.selectedDate));
  const feed = props.gameCardFeed;
  if (!feed || feed.nextPageToken != null || !Array.isArray(feed.modules)) throw new Blocked('LISTING_FEED_INVALID');
  const out = [];
  for (const mod of feed.modules) for (const c of (mod.cards || [])) {
    const d = c && c.cardData;
    if (d && /^00[2456]\d{7}$/.test(d.gameId || '')) out.push(d);
  }
  return out;
}
/* One listing card as a game of that league day: two known teams and a real tip-off instant. */
function listingCard(d, day, teams) {
  const away = d.awayTeam && d.awayTeam.teamTricode, home = d.homeTeam && d.homeTeam.teamTricode;
  if (!teams.has(away) || !teams.has(home) || away === home) throw new Blocked('LISTING_TEAM_UNKNOWN', d.gameId);
  if (!Number.isFinite(instant(d.gameTimeUtc))) throw new Blocked('LISTING_TIPOFF_INVALID', d.gameId);
  if (etDay.format(new Date(d.gameTimeUtc)) !== day) throw new Blocked('LISTING_LEAGUE_DAY_MISMATCH', d.gameId);
  return {
    gameId: d.gameId, away, home, tipoff: d.gameTimeUtc, status: d.gameStatus,
    awayScore: d.awayTeam.score, homeScore: d.homeTeam.score
  };
}
/* Every card must be a game, one card per game id. */
function parseListing(source, day, teams) {
  const cards = new Map();
  for (const d of listingCardData(source, day)) {
    const card = listingCard(d, day, teams);
    if (cards.has(d.gameId)) throw new Blocked('LISTING_DUPLICATE_CARD', d.gameId);
    cards.set(d.gameId, card);
  }
  return [...cards.values()];
}

/* The official game (or box-score) page must name the same game, teams and tip-off instant. */
function parseGamePage(source, card) {
  const g = nextData(source.body).game;
  if (!g || g.gameId !== card.gameId) throw new Blocked('GAME_PAGE_ID_MISMATCH', card.gameId);
  if (!g.awayTeam || !g.homeTeam || g.awayTeam.teamTricode !== card.away || g.homeTeam.teamTricode !== card.home)
    throw new Blocked('GAME_PAGE_TEAM_MISMATCH', card.gameId);
  if (instant(g.gameTimeUTC) !== instant(card.tipoff)) throw new Blocked('GAME_PAGE_TIPOFF_MISMATCH', card.gameId);
  return g;
}

function seasonSchedule() {
  return readJson('data/nba-season-2026-27.json').games;
}

function seasonRow(id) {
  return seasonSchedule().find(row => row[0] === id) || null;
}

function readJson(rel) {
  const p = path.join(siteRoot, rel);
  return fs.existsSync(p) ? JSON.parse(fs.readFileSync(p, 'utf8')) : null;
}
function loadPins() {
  const p = path.join(siteRoot, 'js/data/result-pins.js');
  delete require.cache[require.resolve(p)];
  return require(p);
}

/* Where game files are read from: this checkout's site/ (default), or, on the publish job, the staged
   index of the patched checkout (stagedSource). The staged pin file is parsed as text, never executed. */
const siteSource = () => ({ json: readJson, pins: loadPins });
function stagedSource(show) {
  const json = rel => { const text = show(':site/' + rel); return text === null ? null : JSON.parse(text); };
  return { json, pins: () => parseResultPins(show(':site/' + pinPath)) };
}

/* Regular-season games the official season schedule had tipped off before `cutoff`: per-team counts,
   plus the pending games (teams not yet known) dated before it, which any team may have played. */
function scheduledBefore(cutoff, src = siteSource()) {
  const catalog = src.json('data/nba-season-2026-27.json');
  if (!catalog || !Array.isArray(catalog.games) || !Array.isArray(catalog.pending)) throw new Error('STANDINGS_SCHEDULE_MISSING');
  const at = instant(cutoff), counts = new Map();
  for (const [id, away, home, tipoff] of catalog.games) {
    if (!/^00226\d{5}$/.test(id) || !(instant(tipoff) < at)) continue;
    for (const team of [away, home]) counts.set(team, (counts.get(team) || 0) + 1);
  }
  const pending = catalog.pending.filter(([id, , date, tipoff]) => /^00226\d{5}$/.test(id) &&
    !(instant(tipoff || date + 'T00:00:00Z') >= at)).length;
  return { counts, pending };
}

/* A saved per-game pregame observation: only that qualifies (a season-catalog entry never does), and it
   must pass the schedule contract at `now` (its source observed no later than `now`). */
function assertSavedPregame(entry, now) {
  if (!entry || entry.schema !== C.SCHEMAS.schedule || !entry.game || entry.game.status !== 'SCHEDULED' ||
      !(instant(entry.source && entry.source.observedAt) < instant(entry.game.tipoff)) ||
      instant(entry.validUntil) !== instant(entry.game.tipoff)) throw new Blocked('PREGAME_SCHEDULE_NOT_PER_GAME_PREGAME');
  if (C.validateSchedule(entry, { now }).length) throw new Blocked('PREGAME_SCHEDULE_REJECTED');
}

/* Finals the standings fallback may count (nba-standings.js), with the evidence available at `now`
   (the cutoff: the ESPN standings read). Every published final (box + pin) is resolved explicitly:
   - not a regular-season id (e.g. the NBA Cup championship 0062…): never counted;
   - no per-game schedule observation, no official post-game records, or evidence observed after the
     cutoff: not offered (a final ESPN counts but this repository cannot back fails the W-L check);
   - otherwise its id, both teams and tip-off must equal the official season schedule row, the
     per-game schedule must agree and be SCHEDULED (never POSTPONED/CANCELLED or moved), and
     verifiedFinals() must accept its pinned result against that catalog identity, and its box must
     validate. Any disagreement throws STANDINGS_BASIS_SCHEDULE_CONFLICT: the table is not rebuilt. */
function eligibleFinals(now, src = siteSource()) {
  const conflict = id => new Error('STANDINGS_BASIS_SCHEDULE_CONFLICT: ' + id);
  const boxes = src.json('data/nba-game-boxes.json') || {};
  const catalog = src.json('data/nba-season-2026-27.json');
  if (!catalog || !Array.isArray(catalog.games)) throw new Error('STANDINGS_BASIS_SCHEDULE_MISSING');
  const rows = new Map();
  for (const row of catalog.games) {
    if (rows.has(row[0])) throw conflict(row[0]);
    rows.set(row[0], row);
  }
  const pins = src.pins();
  const out = [];
  for (const [id, box] of Object.entries(boxes)) {
    if (!/^00226\d{5}$/.test(id) || !Object.hasOwn(pins, id)) continue;
    const result = src.json('data/results/' + id + '.json'), schedule = src.json('data/schedules/' + id + '.json');
    if (!result || !schedule || !box || !box.away?.record || !box.home?.record) continue;
    const confirmations = result.confirmations || {};
    const seen = [confirmations.nba?.observedAt, confirmations.espn?.observedAt, box.observedAt].map(instant);
    if (seen.some(Number.isNaN)) throw conflict(id);
    const availableAt = new Date(Math.max(...seen)).toISOString();
    if (!(instant(availableAt) <= instant(now))) continue;   // not yet observed at the cutoff
    // The same saved-pregame gate the results step applies, at the cutoff.
    try { assertSavedPregame(schedule, now); } catch { throw conflict(id); }
    const row = rows.get(id), g = schedule.game;
    if (!row || !g || box.nbaGameId !== id || g.gameId !== id || g.away !== row[1] || g.home !== row[2] ||
        instant(g.tipoff) !== instant(row[3]) || g.status !== 'SCHEDULED') throw conflict(id);
    const final = verifiedFinals([row], now, src).get(id);
    if (!final || final.status !== 'FINAL' || C.validateGameBox(box, final, now).length) throw conflict(id);
    out.push({ id, tipoff: row[3], availableAt,
      away: { team: final.away, score: final.awayScore, record: { wins: box.away.record.wins, losses: box.away.record.losses } },
      home: { team: final.home, score: final.homeScore, record: { wins: box.home.record.wins, losses: box.home.record.losses } } });
  }
  return out;
}

/* ---------- pregame ---------- */
function scheduleEntry(card, page) {
  const game = { gameId: card.gameId, away: card.away, home: card.home, status: 'SCHEDULED', tipoff: card.tipoff };
  const originalUrl = gameUrl(card.away, card.home, card.gameId);
  const observedAt = page.observedAt;
  return {
    schema: C.SCHEMAS.schedule, mode: 'LIVE', validUntil: card.tipoff, game,
    source: {
      schema: C.SCHEMAS.source,
      id: 'NBA-SCHEDULE-' + card.gameId + '-' + observedAt.replace(/[-:]/g, '').replace(/\.\d+Z$/, ''),
      kind: 'OFFICIAL_FACT', originalUrl, publisher: 'NBA', observedAt, rightsStatus: 'LINK_ONLY',
      accessMethod: 'OFFICIAL_PAGE',
      contentFingerprint: C.sha256(C.canonical({ game, originalUrl, observedAt })),
      language: 'en', verificationState: 'CONFIRMED', demo: false
    },
    contextSnapshot: null
  };
}

const analysisPath = id => 'data/analysis/' + id + '.json';
const teamCode = code => ESPN_TO_NBA[code] || code;

function verifiedFinals(schedule, now, src = siteSource()) {
  const pins = src.pins();
  const verified = new Map();
  for (const [gameId, away, home, tipoff] of schedule) {
    if (!pins[gameId] || instant(tipoff) >= instant(now)) continue;
    const result = src.json('data/results/' + gameId + '.json');
    if (!C.validateGameResult(result, { game: { gameId, away, home, tipoff } }, pins[gameId], now).length)
      verified.set(gameId, result);
  }
  return verified;
}

function captureAnalysis(card, g, page, feeds, catalog, finals, now) {
  const { espn, matches, standings } = feeds;
  const matchesGame = matches.filter(e => e.scheduled && e.away === card.away && e.home === card.home &&
    instant(e.tipoff) === instant(card.tipoff));
  const secondary = matchesGame.length === 1 ? matchesGame[0] : null;
  const nba = A.source('NBA game page', page);
  const sources = [nba];
  if (secondary) sources.push(A.source('ESPN scoreboard', espn));
  if (standings?.analysisFacts) for (const entry of standings.data.sources)
    sources.push(A.source('Official standings cross-check', entry));
  const prediction = A.research(card, g, secondary, now, nba);
  const facts = {};
  for (const side of ['away', 'home']) {
    const rest = A.scheduleRest(card, card[side], catalog.games, finals);
    const prior = rest.restDays !== undefined && A.previousScheduledGame(card, card[side], catalog.games);
    const scheduled = prior && catalog.sources[prior[4]];
    const includeRest = scheduled && instant(scheduled.observedAt) <= instant(now);
    if (includeRest) {
      const final = finals.get(prior[0]);
      const receipt = final.confirmations.nba;
      for (const witness of [
        A.source('NBA season schedule (prior game)', scheduled),
        A.source('NBA pinned prior final', { url: receipt.url || final.officialUrl, observedAt: receipt.observedAt })
      ]) {
        if (!sources.some(source => isDeepStrictEqual(source, witness))) sources.push(witness);
      }
    }
    facts[side] = {
      ...(prediction.inputs[side] || {}),
      ...standings?.analysisFacts?.[card[side]],
      ...(includeRest ? rest : {})
    };
  }
  const { arenaName, arenaCity } = g.arena || {};
  if (A.publicText(arenaName) && A.publicText(arenaCity))
    facts.venue = { name: arenaName, city: arenaCity };
  return A.pregameDocument(card, { now, sources, facts, prediction });
}

async function pregame(day, { fetchImpl, now = () => new Date().toISOString(), teams = teamCodes(), pendingSchedules = new Set(), analysis = false } = {}) {
  const get = url => fetchSource(url, fetchImpl, now);
  const report = { step: 'pregame', day, listing: null, games: [] };
  const listing = await get(listingUrl(day));
  report.listing = evidence(listing);
  let feeds, catalog, finals;
  for (const card of parseListing(listing, day, teams)) {
    const row = { gameId: card.gameId, matchup: card.away + ' @ ' + card.home, tipoff: card.tipoff };
    report.games.push(row);
    try {
      const existing = readJson('data/schedules/' + card.gameId + '.json');
      if (existing) {
        if (existing.game.away !== card.away || existing.game.home !== card.home || instant(existing.game.tipoff) !== instant(card.tipoff))
          throw new Blocked('SAVED_SCHEDULE_CONFLICT', 'official listing changed after the saved observation');
        if (!analysis || readJson(analysisPath(card.gameId)) || card.status !== 1 ||
          instant(now()) + PREGAME_MARGIN_MS > instant(card.tipoff)) { row.state = 'ALREADY_SAVED'; continue; }
      }
      // Already captured in an open bot PR awaiting review: do not capture it a second time.
      if (pendingSchedules.has(card.gameId)) { row.state = 'PENDING_IN_OPEN_PR'; continue; }
      if (card.status !== 1) { row.state = 'SKIPPED_NOT_SCHEDULED'; continue; }
      const season = seasonRow(card.gameId);
      if (!season) throw new Blocked('SEASON_CATALOG_MISSING');
      if (season[1] !== card.away || season[2] !== card.home || instant(season[3]) !== instant(card.tipoff))
        throw new Blocked('SEASON_CATALOG_CONFLICT');
      const page = await get(gameUrl(card.away, card.home, card.gameId));
      row.page = evidence(page);
      const g = parseGamePage(page, card);
      if (g.gameStatus !== 1) throw new Blocked('GAME_PAGE_NOT_SCHEDULED');
      if (instant(page.observedAt) + PREGAME_MARGIN_MS > instant(card.tipoff)) throw new Blocked('TOO_CLOSE_TO_TIPOFF');
      const entry = scheduleEntry(card, page);
      const problems = C.validateSchedule(entry, { now: now() });
      if (problems.length) throw new Blocked('SCHEDULE_CONTRACT_' + problems[0].code);
      row.state = 'CAPTURED';
      row.write = existing ? {} : { ['data/schedules/' + card.gameId + '.json']: entry };
      if (analysis) {
        if (!feeds) {
          const [secondary, officialStandings] = await Promise.allSettled([
            get(espnUrl(day)), refreshStandings(get, now, teams, teamCode, { analysis: true })
          ]);
          if (officialStandings.status === 'rejected') throw officialStandings.reason;
          const espn = secondary.value;
          let matches = [];
          try { if (espn) matches = espnGames(espn, day); } catch (error) {
            if (!(error instanceof Blocked)) throw error;
          }
          feeds = { espn, matches, standings: officialStandings.value };
          if (espn && matches.length) report.espn = evidence(espn);
          catalog = readJson('data/nba-season-2026-27.json');
          finals = verifiedFinals(catalog.games, now());
        }
        const frozenAt = now();
        if (instant(frozenAt) + PREGAME_MARGIN_MS <= instant(card.tipoff))
          row.write[analysisPath(card.gameId)] = captureAnalysis((existing || entry).game, g, page, feeds, catalog, finals, frozenAt);
        if (!Object.keys(row.write).length) delete row.write;
      }
    } catch (e) {
      if (!(e instanceof Blocked)) throw e;
      row.state = 'BLOCKED'; row.reason = e.message;
    }
  }
  return report;
}

/* ---------- results ---------- */
function espnGames(source, day) {
  let data;
  try { data = JSON.parse(source.body.toString('utf8')); } catch { throw new Blocked('ESPN_JSON_INVALID'); }
  if (!Array.isArray(data.events)) throw new Blocked('ESPN_EVENTS_MISSING');
  return data.events.map(ev => {
    const comp = ev.competitions && ev.competitions[0];
    const side = k => {
      const matches = Array.isArray(comp?.competitors) ? comp.competitors.filter(c => c?.homeAway === k) : [];
      return matches.length === 1 ? matches[0] : null;
    };
    const a = side('away'), h = side('home');
    const code = c => c && c.team && (ESPN_TO_NBA[c.team.abbreviation] || c.team.abbreviation);
    const score = c => (c && /^\d+$/.test(String(c.score)) ? Number(c.score) : null);
    return {
      espnGameId: String(ev.id), tipoff: ev.date, away: code(a), home: code(h),
      final: !!(ev.status && ev.status.type && ev.status.type.completed === true && ev.status.type.name === 'STATUS_FINAL'),
      awayScore: score(a), homeScore: score(h),
      scheduled: ev.status?.type?.name === 'STATUS_SCHEDULED' && ev.status.type.completed === false,
      awayRecords: Array.isArray(a?.records) ? a.records.filter(Boolean) : [],
      homeRecords: Array.isArray(h?.records) ? h.records.filter(Boolean) : [],
      neutralSite: comp?.neutralSite
    };
  }).filter(g => /^\d{6,12}$/.test(g.espnGameId));
}

function boxTeam(team, points, chart = {}) {
  const s = team.statistics || {};
  // Periods must be numbered 1..n in order with no gaps or repeats; output follows that numbering.
  const raw = Array.isArray(team.periods) ? team.periods : [];
  if (!raw.every((p, i) => p && p.period === i + 1)) throw new Blocked('BOX_PERIODS_OUT_OF_ORDER', team.teamTricode);
  const periods = raw.map(p => p.score);
  const out = {
    team: team.teamTricode, periods,
    fieldGoals: [s.fieldGoalsMade, s.fieldGoalsAttempted],
    threePointers: [s.threePointersMade, s.threePointersAttempted],
    freeThrows: [s.freeThrowsMade, s.freeThrowsAttempted],
    rebounds: s.reboundsTotal, assists: s.assists
  };
  const nums = [...periods, ...out.fieldGoals, ...out.threePointers, ...out.freeThrows, out.rebounds, out.assists];
  if (!nums.every(isInt) || periods.length < 4) throw new Blocked('BOX_STATS_INVALID', team.teamTricode);
  if (periods.reduce((x, y) => x + y, 0) !== points || s.points !== points) throw new Blocked('BOX_PERIODS_DO_NOT_SUM', team.teamTricode);
  if (isInt(team.teamWins) && isInt(team.teamLosses)) out.record = { wins: team.teamWins, losses: team.teamLosses };
  const extra = {
    steals: s.steals, blocks: s.blocks, turnovers: chart.turnoversTotal,
    pointsOffTurnovers: chart.pointsFromTurnovers, pointsInPaint: chart.pointsInThePaint,
    fastBreakPoints: chart.pointsFastBreak, biggestLead: chart.biggestLead
  };
  if ([chart.turnovers, chart.turnoversTeam, chart.turnoversTotal].every(isInt) &&
      chart.turnovers + chart.turnoversTeam !== chart.turnoversTotal) throw new Blocked('BOX_TURNOVER_TOTAL_MISMATCH');
  for (const [key, value] of Object.entries(extra)) if (isInt(value)) out[key] = value;
  return out;
}

function historicalEntry(id) {
  const row = seasonRow(id);
  if (!row) return null;
  const [, away, home, tipoff] = row;
  if (!W2_BACKFILL_DAYS.has(etDay.format(new Date(tipoff)))) return null;
  return { game: { gameId: id, away, home, tipoff } };
}

async function results(day, { fetchImpl, now = () => new Date().toISOString(), teams = teamCodes(), diagnosticWithoutPregame = false,
  recheck = new Set(), recheckOnly = false, pendingSchedules = new Set(), pendingResults = new Set(), fromDay = RESULTS_FROM_DAY, backfillW2 = false, analysis = false } = {}) {
  const historical = backfillW2 && W2_BACKFILL_DAYS.has(day);
  const get = url => fetchSource(url, fetchImpl, now);
  const report = { step: 'results', day, listing: null, espn: null, games: [] };
  const listing = await get(listingUrl(day));
  report.listing = evidence(listing);
  const cards = parseListing(listing, day, teams);
  const pins = loadPins();
  let espn = null, espnList = null;
  for (const card of cards) {
    const row = { gameId: card.gameId, matchup: card.away + ' @ ' + card.home, tipoff: card.tipoff };
    report.games.push(row);
    try {
      const pinned = Object.prototype.hasOwnProperty.call(pins, card.gameId);
      // A result carried by a resumed bot branch was not verified by this run: verify it again from the sources.
      const rechecking = pinned && recheck.has(card.gameId);
      if (recheckOnly && !rechecking) { row.state = 'SKIPPED_RECHECK_ONLY'; continue; }
      if (pinned && !rechecking) { row.state = 'ALREADY_PINNED'; continue; }
      if (rechecking) row.carried = true;
      if (!rechecking && day < fromDay && !historical) { row.state = 'BEFORE_AUTOMATION_START'; continue; }
      if (!rechecking && pendingResults.has(card.gameId)) { row.state = 'PENDING_IN_OPEN_PR'; continue; }
      if (card.status !== 3) { row.state = 'NOT_FINAL_YET'; continue; }
      if (pendingSchedules.has(card.gameId) && !diagnosticWithoutPregame &&
          (!readJson('data/schedules/' + card.gameId + '.json') || (analysis && !readJson(analysisPath(card.gameId))))) {
        // The pregame observation exists only in an open bot PR: publish after the Founder merges it.
        row.state = 'WAITING_PREGAME_MERGE'; continue;
      }
      let entry = readJson('data/schedules/' + card.gameId + '.json');
      let diagnostic = false;
      if (!entry && diagnosticWithoutPregame) {
        // Dry-run diagnostics only: exercise the postgame gates without a pregame record. Never writable.
        diagnostic = true;
        entry = { game: { gameId: card.gameId, away: card.away, home: card.home, status: 'SCHEDULED', tipoff: card.tipoff }, contextSnapshot: null };
      }
      const savedPregame = !!entry;
      if (!entry && historical) entry = historicalEntry(card.gameId);
      if (!entry) throw new Blocked('PREGAME_SCHEDULE_MISSING', 'no saved pregame observation; a result cannot be published');
      if (!diagnostic && savedPregame) {
        assertSavedPregame(entry, now());
      }
      if (entry.game.away !== card.away || entry.game.home !== card.home || instant(entry.game.tipoff) !== instant(card.tipoff))
        throw new Blocked('PREGAME_IDENTITY_MISMATCH');
      if (!rechecking && readJson('data/results/' + card.gameId + '.json')) throw new Blocked('UNPINNED_RESULT_FILE_EXISTS');
      const tip = instant(card.tipoff);
      // NBA box after the listing; ESPN read once for the day after the listing.
      const box = await get(boxUrl(card.gameId));
      row.box = evidence(box);
      if (!espn) {
        espn = await get(espnUrl(day));
        report.espn = evidence(espn);
        espnList = espnGames(espn, day);
      }
      const g = parseGamePage(box, card);
      if (g.gameStatus !== 3) throw new Blocked('OFFICIAL_GAME_NOT_FINAL');
      const nbaAway = g.awayTeam.score, nbaHome = g.homeTeam.score;
      if (!isInt(nbaAway) || !isInt(nbaHome)) throw new Blocked('OFFICIAL_SCORE_INVALID');
      if (nbaAway === nbaHome) throw new Blocked('OFFICIAL_FINAL_TIED');
      if (card.awayScore !== nbaAway || card.homeScore !== nbaHome) throw new Blocked('OFFICIAL_LISTING_BOX_DISAGREE');
      const matches = espnList.filter(e => e.away === card.away && e.home === card.home && instant(e.tipoff) === tip);
      if (matches.length !== 1) throw new Blocked('ESPN_GAME_MISSING_OR_CONFLICTING');
      const e = matches[0];
      if (!e.final) throw new Blocked('ESPN_NOT_FINAL');
      if (e.awayScore !== nbaAway || e.homeScore !== nbaHome) throw new Blocked('SCORE_MISMATCH', 'NBA ' + nbaAway + '-' + nbaHome + ' / ESPN ' + e.awayScore + '-' + e.homeScore);
      const t = instant(now());
      for (const [k, s] of [['listing', listing], ['box', box], ['espn', espn]]) {
        const at = instant(s.observedAt);
        if (!(at > tip) || at > t) throw new Blocked('POSTGAME_CHRONOLOGY_INVALID', k);
      }
      if (!(instant(box.observedAt) > instant(listing.observedAt))) throw new Blocked('BOX_MUST_FOLLOW_LISTING');
      const receiptRef = RECEIPT_PREFIX + card.gameId + '-R1';
      const result = {
        schema: C.SCHEMAS.gameResult, nbaGameId: card.gameId, espnGameId: e.espnGameId,
        away: card.away, home: card.home, awayScore: nbaAway, homeScore: nbaHome, status: 'FINAL',
        officialUrl: gameUrl(card.away, card.home, card.gameId),
        confirmations: { nba: { observedAt: box.observedAt, url: box.url }, espn: { observedAt: espn.observedAt, url: espn.url } },
        receiptRef
      };
      const pin = { digest: C.sha256(C.canonical(result)), receiptRef };
      const rp = C.validateGameResult(result, entry, pin, now());
      if (rp.length) throw new Blocked('RESULT_CONTRACT_' + rp[0].code);
      const gameBox = {
        schema: C.SCHEMAS.gameBox, nbaGameId: card.gameId, receiptRef, officialUrl: boxUrl(card.gameId),
        observedAt: box.observedAt,
        away: boxTeam(g.awayTeam, nbaAway, g.postgameCharts?.awayTeam?.statistics),
        home: boxTeam(g.homeTeam, nbaHome, g.postgameCharts?.homeTeam?.statistics)
      };
      const { arenaName, arenaCity } = g.arena || {};
      if (typeof arenaName === 'string' && arenaName.trim() && typeof arenaCity === 'string' && arenaCity.trim()) {
        gameBox.arena = { name: arenaName, city: arenaCity };
      }
      if (gameBox.away.periods.length !== gameBox.home.periods.length) throw new Blocked('BOX_PERIOD_COUNT_MISMATCH');
      const bp = C.validateGameBox(gameBox, result, now());
      if (bp.length) throw new Blocked('BOX_CONTRACT_' + bp[0].code);
      if (diagnostic) {
        row.state = 'BLOCKED'; row.reason = 'PREGAME_SCHEDULE_MISSING: postgame gates passed (diagnostic only, not publishable)';
        row.verification = { nba: 'OFFICIAL_FINAL_VERIFIED', espn: 'SCORE_MATCH', score: card.away + ' ' + nbaAway + ' – ' + nbaHome + ' ' + card.home };
        row.diagnostic = { result, pin, gameBox };
        continue;
      }
      if (rechecking) {
        const saved = readJson('data/results/' + card.gameId + '.json');
        const savedBox = (readJson('data/nba-game-boxes.json') || {})[card.gameId];
        const same = (a, b) => JSON.stringify(C.canonical(a)) === JSON.stringify(C.canonical(b));
        const strip = r => Object.assign({}, r, { confirmations: null });
        // Old boxes carry a subset of the fields available on a fresh fetch.
        const matchesBox = (old, fresh) => Object.entries(old).every(([k, v]) => same(v, fresh[k]));
        if (!saved || !savedBox || !String(saved.receiptRef).startsWith(RECEIPT_PREFIX) || !same(strip(saved), strip(result)) ||
            C.validateGameResult(saved, entry, pins[card.gameId], now()).length ||
            C.validateGameBox(savedBox, saved, now()).length ||
            !matchesBox(savedBox.away, gameBox.away) || !matchesBox(savedBox.home, gameBox.home) ||
            (savedBox.arena && !same(savedBox.arena, gameBox.arena)))
          throw new Blocked('CARRIED_RESULT_MISMATCH');
        row.state = 'RECHECKED';
        row.verification = { nba: 'OFFICIAL_FINAL_VERIFIED', espn: 'SCORE_MATCH', score: card.away + ' ' + nbaAway + ' – ' + nbaHome + ' ' + card.home };
        continue;
      }
      row.state = 'VERIFIED';
      row.verification = { nba: 'OFFICIAL_FINAL_VERIFIED', espn: 'SCORE_MATCH', score: card.away + ' ' + nbaAway + ' – ' + nbaHome + ' ' + card.home };
      row.write = { result, pin, gameBox };
      if (analysis) {
        const previous = readJson(analysisPath(card.gameId));
        row.write.analysis = A.postgameDocument(entry.game, previous, result, gameBox, now());
      }
    } catch (err) {
      if (!(err instanceof Blocked)) throw err;
      row.state = 'BLOCKED'; row.reason = err.message;
    }
  }
  return report;
}

/* ---------- writers (only with --write; never overwrite) ---------- */
function writeNew(rel, value) {
  const p = path.join(siteRoot, rel);
  fs.mkdirSync(path.dirname(p), { recursive: true });
  fs.writeFileSync(p, JSON.stringify(value, null, 2) + '\n', { flag: 'wx' });
}
const pinPath = 'js/data/result-pins.js';
function resultPinBounds(src) {
  const open = '\n  var pins = Object.freeze({';
  const close = '\n  });\n  if (typeof module';
  const start = src.indexOf(open);
  const at = src.indexOf(close);
  if (start < 0 || at < start + open.length ||
      src.indexOf(open, start + 1) >= 0 || src.indexOf(close, at + 1) >= 0)
    throw new Blocked('PIN_FILE_LAYOUT_CHANGED');
  return { at, entries: src.slice(start + open.length, at) };
}
function appendResultPin(src, id, pin, day) {
  const { at, entries } = resultPinBounds(src);
  if (entries.includes("'" + id + "'")) throw new Blocked('PIN_FILE_LAYOUT_CHANGED');
  const line = '\n    /* Automated two-source verification (scripts/nba-daily-results.js), league day ' + day + ': ' +
    'NBA OFFICIAL_FINAL_VERIFIED + ESPN SCORE_MATCH. */\n' +
    "    '" + id + "': Object.freeze({ digest: '" + pin.digest + "', receiptRef: '" + pin.receiptRef + "' })";
  return src.slice(0, at) + ',' + line + src.slice(at);
}
function addBox(id, box) {
  const p = path.join(siteRoot, 'data/nba-game-boxes.json');
  const boxes = JSON.parse(fs.readFileSync(p, 'utf8'));
  if (Object.prototype.hasOwnProperty.call(boxes, id)) throw new Blocked('BOX_ALREADY_PRESENT', id);
  boxes[id] = box;
  fs.writeFileSync(p, JSON.stringify(boxes, null, 2) + '\n');
}
/* A bot branch's result-pins.js is JavaScript, so before any of its content is executed it must be
   proven to be its merge-base text plus only pin lines in exactly the form appendResultPin() writes. */
const PIN_BLOCK = /^(?:,\n    \/\* Automated two-source verification \(scripts\/nba-daily-results\.js\), league day \d{4}-\d{2}-\d{2}: NBA OFFICIAL_FINAL_VERIFIED \+ ESPN SCORE_MATCH\. \*\/\n    '(\d{10})': Object\.freeze\(\{ digest: '[0-9a-f]{64}', receiptRef: 'MAG-AUTO-(\d{10})-R1' \}\))+$/;
const PIN_ITEM = /'(\d{10})': Object\.freeze\(\{ digest: '[0-9a-f]{64}', receiptRef: 'MAG-AUTO-(\d{10})-R1' \}\)/g;
/* The result pins as data, from the text alone (a staged pin file is never executed). Every entry must
   be in the one-line form this file uses; anything else in the block rejects the file. */
const RESULT_PIN_ENTRY = /'(\d{10})': Object\.freeze\(\{ digest: '([0-9a-f]{64})', receiptRef: '([A-Za-z0-9._:-]+)' \}\)/g;
function parseResultPins(text) {
  if (typeof text !== 'string') throw new Blocked('PIN_FILE_LAYOUT_CHANGED');
  // Comments are removed first: an entry inside a comment is not a pin.
  const active = resultPinBounds(text).entries.replace(/\/\*[^]*?\*\//g, '');
  const pins = {};
  for (const m of active.matchAll(RESULT_PIN_ENTRY)) {
    if (Object.hasOwn(pins, m[1])) throw new Blocked('PIN_FILE_LAYOUT_CHANGED');
    pins[m[1]] = { digest: m[2], receiptRef: m[3] };
  }
  if (active.replace(RESULT_PIN_ENTRY, '').replace(/[\s,]/g, '') !== '')
    throw new Blocked('PIN_FILE_LAYOUT_CHANGED');
  return pins;
}
function checkPinsAppendOnly(baseText, branchText) {
  if (baseText === branchText) return [];
  const { at, entries } = resultPinBounds(baseText);
  const head = baseText.slice(0, at), tail = baseText.slice(at);
  if (!branchText.startsWith(head) || !branchText.endsWith(tail) || branchText.length <= baseText.length)
    throw new Blocked('PIN_FILE_NOT_APPEND_ONLY');
  const added = branchText.slice(head.length, branchText.length - tail.length);
  if (!PIN_BLOCK.test(added)) throw new Blocked('PIN_FILE_NOT_APPEND_ONLY');
  const ids = [];
  for (const m of added.matchAll(PIN_ITEM)) {
    if (m[1] !== m[2] || ids.includes(m[1]) || entries.includes("'" + m[1] + "'")) throw new Blocked('PIN_FILE_NOT_APPEND_ONLY');
    ids.push(m[1]);
  }
  return ids;
}

const PREGAME_PIN_MAP = /(  var pregamePins = Object\.freeze\(\{)([\s\S]*?)(\n  \}\);)/;
const PREGAME_PIN_ITEM = /'([0-9]{10})': '([0-9a-f]{64})'/g;

function pregamePinMap(text) {
  const match = PREGAME_PIN_MAP.exec(text);
  if (!match || !/^(?:\n    '[0-9]{10}': '[0-9a-f]{64}'(?:,\n    '[0-9]{10}': '[0-9a-f]{64}')*)?$/.test(match[2]))
    throw new Error('PREGAME_PIN_LAYOUT');
  const entries = [...match[2].matchAll(PREGAME_PIN_ITEM)].map(m => [m[1], m[2]]);
  const pins = Object.fromEntries(entries);
  if (Object.keys(pins).length !== entries.length) throw new Error('PREGAME_PIN_DUPLICATE');
  return { match, pins };
}

function checkPregamePinsAppendOnly(base, next) {
  const old = PREGAME_PIN_MAP.test(base) ? pregamePinMap(base).pins : {};
  const { pins } = pregamePinMap(next);
  const previous = Object.entries(old), current = Object.entries(pins);
  // NBA IDs start with zero, so JS preserves insertion order for these string keys.
  if (!isDeepStrictEqual(previous, current.slice(0, previous.length))) throw new Error('PREGAME_PINS_NOT_APPEND_ONLY');
  return current.slice(previous.length).map(([id]) => id);
}

function pregameDigest(doc) {
  A.assertPregameChronology(doc.tipoffAt, doc.pregame);
  return C.sha256(C.canonical({ ...doc, postgame: null }));
}

function checkPregamePins(text, documents) {
  const { pins } = pregamePinMap(text);
  for (const [id, doc] of Object.entries(documents)) {
    if (doc.nbaGameId !== id || (doc.pregame !== null
      ? pins[id] !== pregameDigest(doc) : Object.hasOwn(pins, id)))
      throw new Error('PREGAME_PIN_MISMATCH: ' + id);
  }
  for (const id of Object.keys(pins)) {
    if (!Object.hasOwn(documents, id)) throw new Error('PREGAME_PIN_DOCUMENT_MISSING: ' + id);
  }
}

function addPregamePin(id, doc) {
  const file = path.join(siteRoot, pinPath);
  const text = fs.readFileSync(file, 'utf8');
  const { match, pins } = pregamePinMap(text);
  if (Object.hasOwn(pins, id)) throw new Error('PREGAME_PIN_DUPLICATE: ' + id);
  const at = match.index + match[1].length + match[2].length;
  const line = "\n    '" + id + "': '" + pregameDigest(doc) + "'";
  fs.writeFileSync(file, text.slice(0, at) + (match[2] ? ',' : '') + line + text.slice(at));
}

function apply(report, now = () => new Date().toISOString()) {
  const written = [];
  for (const row of report.games) {
    if (!row.write) continue;
    if (report.step === 'pregame') {
      for (const [rel, value] of Object.entries(row.write)) {
        if (rel === analysisPath(row.gameId) && instant(now()) + PREGAME_MARGIN_MS > instant(value.tipoffAt)) {
          delete row.write[rel];
          continue;
        }
        writeNew(rel, value);
        if (rel === analysisPath(row.gameId)) addPregamePin(row.gameId, value);
        written.push(rel);
      }
    } else {
      const rel = analysisPath(row.gameId);
      const previous = row.write.analysis && readJson(rel);
      if (previous) A.assertAnalysisAppend(previous, row.write.analysis);
      const targetPins = path.join(siteRoot, pinPath);
      const nextPins = appendResultPin(fs.readFileSync(targetPins, 'utf8'), row.gameId, row.write.pin, report.day);
      writeNew('data/results/' + row.gameId + '.json', row.write.result);
      fs.writeFileSync(targetPins, nextPins);
      addBox(row.gameId, row.write.gameBox);
      written.push('data/results/' + row.gameId + '.json');
      if (row.write.analysis) {
        if (previous) {
          const target = path.join(siteRoot, rel);
          const temp = target + '.tmp';
          fs.writeFileSync(temp, JSON.stringify(row.write.analysis, null, 2) + '\n', { flag: 'wx' });
          fs.renameSync(temp, target);
        } else {
          writeNew(rel, row.write.analysis);
        }
        written.push(rel);
      }
    }
  }
  if (report.step === 'results' && written.length) {
    // Re-validate the written state exactly as the public build will read it.
    const pins = loadPins();
    for (const row of report.games.filter(r => r.write)) {
      const entry = readJson('data/schedules/' + row.gameId + '.json') || historicalEntry(row.gameId);
      const result = readJson('data/results/' + row.gameId + '.json');
      if (C.validateGameResult(result, entry, pins[row.gameId], row.write.result.confirmations.nba.observedAt > row.write.result.confirmations.espn.observedAt ? row.write.result.confirmations.nba.observedAt : row.write.result.confirmations.espn.observedAt).length) throw new Blocked('WRITTEN_RESULT_REJECTED', row.gameId);
    }
  }
  return written;
}

function defaultDays(nowIso) {
  const t = instant(nowIso);
  return [...new Set([etDay.format(new Date(t - 24 * 3600 * 1000)), etDay.format(new Date(t))])];
}

function publicReport(report) {
  return Object.assign({}, report, {
    games: report.games.map(r => {
      const o = Object.assign({}, r);
      if (o.write) {
        const analysis = report.step === 'pregame' ? o.write[analysisPath(r.gameId)] : o.write.analysis;
        o.write = report.step === 'pregame' ? Object.keys(o.write) : { result: o.write.result, pin: o.write.pin };
        if (analysis) o.analysis = analysis;
      }
      return o;
    })
  });
}

/* Publish-side check: the staged change must be exactly what this run's report wrote. New schedule and
   result files are additions only; the box index and pin file may only gain the written games. */
function checkPublishDiff({ nameStatus, written, baseBoxes, newBoxes, basePins, newPins, resultTexts = {}, standings, standingsText, analysisFiles = {} }) {
  const standingsWritten = written.includes(STANDINGS_FILE);
  const want = new Set(written.filter(rel => rel !== STANDINGS_FILE).map(rel => 'site/' + rel));
  const results = written.filter(rel => /^data\/results\/\d{10}\.json$/.test(rel)).map(rel => rel.slice(13, 23));
  const added = new Set();
  const newPregames = [];
  let boxesChanged = false, pinsChanged = false, standingsChanged = false;
  for (const line of nameStatus.split('\n').filter(Boolean)) {
    const [st, file, extra] = line.split('\t');
    if (extra !== undefined) throw new Error('PUBLISH_DIFF_RENAME: ' + line);
    if (st === 'A' && /^site\/data\/(schedules|results)\/\d{10}\.json$/.test(file)) added.add(file);
    else if (/^site\/data\/analysis\/\d{10}\.json$/.test(file) && ['A', 'M'].includes(st)) {
      const id = file.slice(-15, -5);
      const pair = analysisFiles[id];
      if (!pair?.next || pair.next.nbaGameId !== id || !isDeepStrictEqual(pair.next, pair.reported) || (st === 'M') !== !!pair.previous)
        throw new Error('PUBLISH_ANALYSIS_NOT_REPORT: ' + file);
      if (pair.previous) A.assertAnalysisAppend(pair.previous, pair.next);
      if (pair.next.postgame) {
        if (!results.includes(id) || (pair.previous == null && pair.next.pregame !== null) || !isDeepStrictEqual(pair.next, A.postgameDocument(
          { gameId: id, away: pair.next.away, home: pair.next.home, tipoff: pair.next.tipoffAt },
          pair.previous, JSON.parse(resultTexts[id]), JSON.parse(newBoxes)[id], pair.next.postgame.generatedAt)))
          throw new Error('PUBLISH_ANALYSIS_RESULT_MISMATCH: ' + file);
      } else if (!pair.next.pregame || results.includes(id) || (pair.schedule && (
        pair.schedule.game.gameId !== id || pair.schedule.game.away !== pair.next.away ||
        pair.schedule.game.home !== pair.next.home || instant(pair.schedule.game.tipoff) !== instant(pair.next.tipoffAt)
      )) || !(instant(pair.next.pregame.frozenAt) + PREGAME_MARGIN_MS <= instant(pair.next.tipoffAt))) {
        throw new Error('PUBLISH_ANALYSIS_BLOCK_MISMATCH: ' + file);
      }
      if (pair.next.pregame) {
        if (newPins && pregamePinMap(newPins).pins[id] !== pregameDigest(pair.next))
          throw new Error('PUBLISH_PREGAME_PIN_MISMATCH: ' + id);
        if (!pair.previous) newPregames.push(id);
      }
      added.add(file);
    }
    else if (st === 'M' && file === 'site/data/nba-game-boxes.json') boxesChanged = true;
    else if (st === 'M' && file === 'site/js/data/result-pins.js') pinsChanged = true;
    else if ((st === 'A' || st === 'M') && file === 'site/' + STANDINGS_FILE) standingsChanged = true;
    else throw new Error('PUBLISH_DIFF_UNEXPECTED: ' + line);
  }
  if (standingsChanged !== standingsWritten) throw new Error('PUBLISH_STANDINGS_NOT_REPORT');
  if (standingsChanged) {
    if (JSON.stringify(standings?.data) !== JSON.stringify(JSON.parse(standingsText))) throw new Error('PUBLISH_STANDINGS_MISMATCH');
    validateStandings(standings.data, teamCodes(), new Date().toISOString());
  }
  if (added.size !== want.size || [...want].some(f => !added.has(f))) throw new Error('PUBLISH_DIFF_NOT_REPORT');
  if (boxesChanged !== results.length > 0 || pinsChanged !== (results.length + newPregames.length > 0)) throw new Error('PUBLISH_DIFF_INDEX_MISMATCH');
  if (newPregames.length || (basePins && PREGAME_PIN_MAP.test(basePins))) {
    const added = checkPregamePinsAppendOnly(basePins, newPins);
    if (!isDeepStrictEqual(added.sort(), newPregames.sort())) throw new Error('PUBLISH_PREGAME_PIN_SET_MISMATCH');
  }
  const oldResultPins = basePins?.replace(PREGAME_PIN_MAP, '');
  const nextResultPins = newPins?.replace(PREGAME_PIN_MAP, '');
  if (!results.length && oldResultPins !== nextResultPins)
    throw new Error('PUBLISH_RESULT_PINS_CHANGED');
  if (results.length) {
    const oldB = JSON.parse(baseBoxes), newB = JSON.parse(newBoxes);
    for (const k of Object.keys(oldB)) if (JSON.stringify(oldB[k]) !== JSON.stringify(newB[k])) throw new Error('PUBLISH_BOX_CHANGED: ' + k);
    const extra = Object.keys(newB).filter(k => !(k in oldB)).sort();
    if (JSON.stringify(extra) !== JSON.stringify([...results].sort())) throw new Error('PUBLISH_BOX_SET_MISMATCH');
    const pinIds = checkPinsAppendOnly(oldResultPins, nextResultPins).slice().sort();
    if (JSON.stringify(pinIds) !== JSON.stringify([...results].sort())) throw new Error('PUBLISH_PIN_SET_MISMATCH');
    // Each new pin must bind the staged result file it points at.
    for (const id of results) {
      const m = newPins.match(new RegExp("'" + id + "': Object\\.freeze\\(\\{ digest: '([0-9a-f]{64})'"));
      if (!m || typeof resultTexts[id] !== 'string' || C.sha256(C.canonical(JSON.parse(resultTexts[id]))) !== m[1]) throw new Error('PUBLISH_PIN_DIGEST_MISMATCH: ' + id);
    }
  }
  return { added: [...added].sort(), results };
}

function applyStandings({ data, reason }, now) {
  const teams = teamCodes();
  let previous;
  try {
    previous = readJson(STANDINGS_FILE);
    if (previous) validateStandings(previous, teams, now);
  } catch (error) {
    if (!(error instanceof SyntaxError) && error.message !== 'NBA_STANDINGS_REJECTED') throw error;
    previous = null;
  }
  if (reason && previous?.conferences) return [];
  if (previous && JSON.stringify(previous.conferences) === JSON.stringify(data.conferences) &&
      JSON.stringify(previous.sources.map(s => s.url).sort()) === JSON.stringify(data.sources.map(s => s.url).sort())) return [];
  validateStandings(data, teams, now);
  fs.writeFileSync(path.join(siteRoot, STANDINGS_FILE), JSON.stringify(data, null, 2) + '\n');
  return [STANDINGS_FILE];
}

/* The publish job's standings gate, applied at generation to the files this run just wrote: a table the
   publish check would refuse is never written (the previous file stays), so it cannot block the run's
   verified results at publish. */
const standingsTeam = code => ESPN_TO_NBA[code] || code;
/* Raw standings snapshots, one file per source body, named by its SHA-256. They travel in the run
   artifact (never in the repository); the publish check re-hashes each one against the report. */
const RAW_MAX_BYTES = 8 << 20;
const rawFile = (dir, e) => path.join(dir, e.sha256 + '.bin');
function writeStandingsRaw(dir, evidence, bodies) {
  fs.mkdirSync(dir, { recursive: true });
  for (const e of evidence || []) {
    const body = bodies.get(e.url + ' ' + e.observedAt);
    if (Buffer.isBuffer(body) && /^[0-9a-f]{64}$/.test(e.sha256)) fs.writeFileSync(rawFile(dir, e), body);
  }
}
function readStandingsRaw(dir) {
  return e => {
    if (!dir || !e || typeof e.sha256 !== 'string' || !/^[0-9a-f]{64}$/.test(e.sha256)) return null;
    let stat;
    try { stat = fs.lstatSync(rawFile(dir, e)); } catch { return null; }
    return stat.isFile() && stat.size <= RAW_MAX_BYTES ? fs.readFileSync(rawFile(dir, e)) : null;
  };
}

function gateStandings(standings, now, raw) {
  if (standings.reason) return standings;
  let previous = null;
  try { previous = readJson(STANDINGS_FILE); } catch (error) { if (!(error instanceof SyntaxError)) throw error; }
  try {
    checkStandingsPublication(standings.data, standings, previous,
      { finalsAt: cutoff => eligibleFinals(cutoff), scheduledBefore: cutoff => scheduledBefore(cutoff), raw, normalizeTeam: standingsTeam }, teamCodes(), now);
    return standings;
  } catch (error) {
    const { basis, ...data } = standings.data;
    return { ...standings, data: { ...data, conferences: null },
      reason: /^(?:NBA_|ESPN_|STANDINGS_)[A-Z_]+(?:: \d{10})?$/.test(error.message) ? error.message : 'STANDINGS_PUBLISH_CHECK_FAILED' };
  }
}

async function main() {
  const { values } = parseArgs({ options: {
    'check-pins': { type: 'string', multiple: true },
    'check-analysis-pins': { type: 'boolean' }, 'pin-base': { type: 'string' },
    step: { type: 'string' }, date: { type: 'string', multiple: true }, write: { type: 'boolean' },
    report: { type: 'string' }, 'diagnostic-without-pregame': { type: 'boolean' },
    recheck: { type: 'string', multiple: true },
    'pending-schedule': { type: 'string', multiple: true }, 'pending-result': { type: 'string', multiple: true },
    'pending-standings': { type: 'boolean' },
    'allow-before-start': { type: 'boolean' }, 'backfill-w2': { type: 'boolean' }, 'check-publish': { type: 'string' }, 'publish-base': { type: 'string' }, 'publish-staged': { type: 'string' },
    'standings-raw': { type: 'string' }
  } });
  if (values['check-analysis-pins']) {
    const text = fs.readFileSync(path.join(siteRoot, pinPath), 'utf8');
    if (values['pin-base']) {
      const base = values['pin-base'];
      if (!/^[0-9a-f]{40}$/.test(base)) throw new Error('PIN_BASE_INVALID');
      const { execFileSync } = require('node:child_process');
      const previous = execFileSync('git', ['show', base + ':site/' + pinPath], { encoding: 'utf8' });
      checkPregamePinsAppendOnly(previous, text);
    }
    const dir = path.join(siteRoot, 'data/analysis');
    const files = fs.readdirSync(dir).filter(file => /^\d{10}\.json$/.test(file));
    checkPregamePins(text, Object.fromEntries(files.map(file => [file.slice(0, -5), readJson('data/analysis/' + file)])));
    console.log('Frozen pregame analysis pins verified');
    return;
  }
  if (values['check-publish']) {
    // Run on the publish job against the staged index (git apply --index), base = origin/main.
    const { execFileSync } = require('node:child_process');
    // --publish-staged: the patched checkout whose index holds the staged change. Every staged file,
    // including the game files the standings check recomputes from, is read from that index.
    const staged = values['publish-staged'];
    if (!staged || !fs.existsSync(path.join(staged, '.git'))) throw new Error('PUBLISH_STAGED_INVALID');
    const git = (...a) => execFileSync('git', ['-C', staged, ...a], { encoding: 'utf8', maxBuffer: 64 << 20 });
    const base = values['publish-base'] || 'origin/main';
    if (!/^(origin\/main|[0-9a-f]{40})$/.test(base)) throw new Error('PUBLISH_BASE_INVALID');
    const report = JSON.parse(fs.readFileSync(values['check-publish'], 'utf8'));
    if (report.mode !== 'WRITE' || !Array.isArray(report.written)) throw new Error('PUBLISH_REPORT_INVALID');
    const analysisFiles = Object.fromEntries(report.written.filter(rel => /^data\/analysis\/\d{10}\.json$/.test(rel))
      .map(rel => {
        const id = rel.slice(-15, -5);
        const file = 'site/' + rel;
        const exists = git('ls-tree', base, '--', file).trim();
        const rows = report.days.flatMap(day => day.games).filter(row => row.gameId === id && row.analysis);
        return [id, { previous: exists ? JSON.parse(git('show', base + ':' + file)) : null,
          next: JSON.parse(git('show', ':' + file)), reported: rows.length === 1 ? rows[0].analysis : null,
          schedule: report.step === 'pregame' ? JSON.parse(git('show', ':site/data/schedules/' + id + '.json')) : null }];
      }));
    const res = checkPublishDiff({
      analysisFiles,
      nameStatus: git('diff', '--cached', '--name-status', '--no-renames', base), written: report.written,
      baseBoxes: git('show', base + ':site/data/nba-game-boxes.json'), newBoxes: git('show', ':site/data/nba-game-boxes.json'),
      basePins: git('show', base + ':site/js/data/result-pins.js'), newPins: git('show', ':site/js/data/result-pins.js'),
      standings: report.standings,
      standingsText: report.written.includes(STANDINGS_FILE) ? git('show', ':site/' + STANDINGS_FILE) : undefined,
      resultTexts: Object.fromEntries(report.written.filter(rel => /^data\/results\/\d{10}\.json$/.test(rel))
        .map(rel => [rel.slice(13, 23), git('show', ':site/' + rel)]))
    });
    if (report.step === 'results' && res.results.some(id => !analysisFiles[id]))
      throw new Error('PUBLISH_RESULT_WITHOUT_ANALYSIS');
    // A written standings file must match the path the report declares (two-source, or the NBA-failure
    // rebuild) and its recorded source evidence; either table is recomputed against the base table and
    // the finals staged here, and rebuilt row for row from the raw source snapshots (--standings-raw:
    // the artifact directory; each file is re-hashed against the report before it is parsed).
    if (report.written.includes(STANDINGS_FILE)) {
      const stagedStandings = JSON.parse(git('show', ':site/' + STANDINGS_FILE));
      const exists = git('ls-tree', base, '--', 'site/' + STANDINGS_FILE).trim();
      // A path absent from the index reads as missing (null); anything present is read as staged.
      const src = stagedSource(spec => {
        try { execFileSync('git', ['-C', staged, 'cat-file', '-e', spec], { stdio: 'ignore' }); } catch { return null; }
        return git('show', spec);
      });
      res.standingsPath = checkStandingsPublication(stagedStandings, report.standings,
        exists ? JSON.parse(git('show', base + ':site/' + STANDINGS_FILE)) : null,
        { finalsAt: cutoff => eligibleFinals(cutoff, src), scheduledBefore: cutoff => scheduledBefore(cutoff, src),
          raw: readStandingsRaw(values['standings-raw']), normalizeTeam: standingsTeam },
        teamCodes(), new Date().toISOString());
    }
    console.log(JSON.stringify({ publishDiffMatchesReport: true, ...res }));
    return;
  }
  if (values['check-pins']) {
    const [base, branch] = values['check-pins'];
    if (!base || !branch || values['check-pins'].length !== 2) throw new Error('Usage: --check-pins <base.js> --check-pins <branch.js>');
    const ids = checkPinsAppendOnly(fs.readFileSync(base, 'utf8'), fs.readFileSync(branch, 'utf8'));
    console.log(JSON.stringify({ pinsAppendOnly: true, added: ids }));
    return;
  }
  const diagnosticWithoutPregame = !!values['diagnostic-without-pregame'];
  if (diagnosticWithoutPregame && (values.write || values.step !== 'results')) throw new Error('DIAGNOSTIC_IS_DRY_RUN_RESULTS_ONLY');
  const step = values.step;
  if (!['pregame', 'results'].includes(step)) throw new Error('Usage: --step pregame|results [--date YYYY-MM-DD ...] [--write] [--report file.json]');
  const days = values.date && values.date.length ? values.date : defaultDays(new Date().toISOString());
  if (!days.every(d => C.isDate(d))) throw new Error('INVALID_DATE');
  const backfillW2 = !!values['backfill-w2'];
  if (backfillW2 && (step !== 'results' || !days.every(day => W2_BACKFILL_DAYS.has(day)))) throw new Error('INVALID_W2_BACKFILL_DATES');
  const recheck = new Set(values.recheck || []);
  if (![...recheck].every(id => /^\d{10}$/.test(id))) throw new Error('INVALID_RECHECK_ID');
  const pendingSchedules = new Set(values['pending-schedule'] || []);
  const pendingResults = new Set(values['pending-result'] || []);
  if (![...pendingSchedules, ...pendingResults].every(id => /^\d{10}$/.test(id))) throw new Error('INVALID_PENDING_ID');
  // Dry-run only: diagnose days before the automation start (never writable).
  if (values['allow-before-start'] && values.write) throw new Error('BEFORE_START_IS_DRY_RUN_ONLY');
  const fromDay = values['allow-before-start'] ? '0000-00-00' : RESULTS_FROM_DAY;
  // Each carried result is re-verified on its own league day.
  const recheckDays = new Map();
  for (const id of recheck) {
    const entry = readJson('data/schedules/' + id + '.json');
    if (!entry) throw new Error('CARRIED_RESULT_WITHOUT_SCHEDULE: ' + id);
    const d = etDay.format(new Date(entry.game.tipoff));
    recheckDays.set(d, (recheckDays.get(d) || []).concat(id));
  }
  const out = { step, mode: values.write ? 'WRITE' : 'DRY_RUN', startedAt: new Date().toISOString(), days: [], written: [] };
  for (const day of days) {
    try {
      const report = await (step === 'pregame' ? pregame(day, { pendingSchedules, analysis: true }) : results(day, { diagnosticWithoutPregame, recheck, pendingSchedules, pendingResults, fromDay, backfillW2, analysis: true }));
      if (values.write) out.written.push(...apply(report));
      out.days.push(publicReport(report));
    } catch (error) {
      if (!backfillW2 || !(error instanceof Blocked)) throw error;
      out.days.push({ step, day, games: [], reason: error.message });
    }
  }
  if (step === 'results' && values['pending-standings']) {
    out.standings = { reason: 'PENDING_IN_OPEN_PR' };
  } else if (step === 'results') {
    const now = () => new Date().toISOString();
    // The exact bytes of every standings read stay in memory for the gate below and go to the run
    // artifact (--standings-raw). The report and the repository only ever hold their digests.
    const bodies = new Map();
    const get = async url => { const source = await fetchSource(url, globalThis.fetch, now); bodies.set(source.url + ' ' + source.observedAt, source.body); return source; };
    const published = (() => { try { return readJson(STANDINGS_FILE); } catch { return null; } })();
    out.standings = await refreshStandings(get, now, teamCodes(), standingsTeam);
    // stats.nba.com does not answer GitHub-hosted runners. Without it, rebuild the official side
    // from the previous official table and the NBA box scores already published (this run's
    // included), and require ESPN to agree for every team. See nba-standings.js. L2: Founder decision.
    if (out.standings.reason && /^NBA (?!.*ESPN)/.test(out.standings.reason)) {
      const fallback = await refreshStandingsFromFinals(get, now, teamCodes(), standingsTeam,
        published, cutoff => eligibleFinals(cutoff));
      out.standings = { ...fallback, primaryReason: out.standings.reason };
    }
    out.standings = gateStandings(out.standings, now(), e => bodies.get(e.url + ' ' + e.observedAt) || null);
    if (values['standings-raw']) writeStandingsRaw(values['standings-raw'], out.standings.evidence, bodies);
    if (values.write) out.written.push(...applyStandings(out.standings, now()));
    // Alert, not a block: stats.nba.com timed out, nothing replaced the table, and the table still
    // published is more than one league day old.
    const stale = out.written.includes(STANDINGS_FILE) ? null : staleStandings({ reason: out.standings.reason,
      primaryReason: out.standings.primaryReason, observedAt: published?.observedAt, now: now() });
    if (stale) out.standingsStale = stale;
  }
  const covered = new Set(out.days.flatMap(d => d.games).filter(r => r.carried).map(r => r.gameId));
  for (const [day, ids] of recheckDays) {
    if (ids.every(id => covered.has(id))) continue;
    const report = await results(day, { recheck: new Set(ids), recheckOnly: true });
    out.days.push(publicReport(Object.assign(report, { step: 'recheck' })));
  }
  const rows = out.days.flatMap(d => d.games);
  out.carried = [...recheck].map(id => ({ gameId: id, state: (rows.find(r => r.gameId === id && r.carried) || {}).state || 'NOT_FOUND' }));
  out.blocked = rows.filter(r => r.state === 'BLOCKED').map(r => ({ gameId: r.gameId, reason: r.reason }));
  const json = JSON.stringify(out, null, 2);
  if (values.report) fs.writeFileSync(values.report, json + '\n');
  console.log(json);
  // Exit 3: at least one game could not be verified. The caller must surface it; nothing unverified is written.
  if (out.blocked.length || out.days.some(d => d.reason)) process.exitCode = 3;
  // Exit 4: a result carried by the bot branch could not be re-verified; the branch must not be pushed.
  if (out.carried.some(c => c.state !== 'RECHECKED')) process.exitCode = 4;
}

if (require.main === module) {
  // One printable-ASCII line only: source text inside an error can never start a runner command (::...).
  main().catch(err => { console.error('NBA_DAILY_RESULTS_FAILED: ' + String(err && err.message).replace(/[^\x20-\x7E]/g, '?').replace(/::/g, ': :').slice(0, 500)); process.exitCode = 1; });
}
module.exports = { gateStandings, writeStandingsRaw, readStandingsRaw, scheduledBefore, assertSavedPregame, eligibleFinals, stagedSource, parseResultPins, verifiedFinals, useSiteRoot, pregameDigest, teamCode, ESPN_TO_NBA, checkPregamePins, checkPregamePinsAppendOnly, checkPinsAppendOnly, pregame, results, apply, applyStandings, parseListing, listingCardData, listingCard, listingUrl, teamCodes, parseGamePage, espnGames, boxTeam, scheduleEntry, defaultDays, fetchSource, Blocked, RECEIPT_PREFIX, RESULTS_FROM_DAY, checkPublishDiff };
