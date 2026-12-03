'use strict';

const { isDeepStrictEqual } = require('node:util');
const crypto = require('node:crypto');
const { parseRecord } = require('./nba-analysis.js');

const NBA = 'https://stats.nba.com/stats/leaguestandingsv3?LeagueID=00&Season=2026-27&SeasonType=Regular%20Season';
const ESPN = 'https://site.api.espn.com/apis/v2/sports/basketball/nba/standings?season=2027';
const FILE = 'data/nba-standings.json';
const SCHEMA = 'mosport-b/standings@1';
const CONFERENCES = ['East', 'West'];
const nonnegative = n => Number.isSafeInteger(n) && n >= 0;
/** What the report records for one source read: never the body, only its address, time and digest. */
const evidenceOf = source => {
  const body = Buffer.isBuffer(source.body) ? source.body : Buffer.from(String(source.body ?? ''));
  return { url: source.url, observedAt: source.observedAt, sha256: crypto.createHash('sha256').update(body).digest('hex'), bytes: body.length };
};
const keys = (o, required, optional = []) => o && typeof o === 'object' && !Array.isArray(o) &&
  required.every(k => Object.hasOwn(o, k)) && Object.keys(o).every(k => required.includes(k) || optional.includes(k));

function validateStandings(data, teams, now) {
  const time = value => typeof value === 'string' && /^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(?:\.\d{3})?Z$/.test(value) &&
    Number.isFinite(Date.parse(value)) && Date.parse(value) <= Date.parse(now);
  const requireValid = condition => { if (!condition) throw new Error('NBA_STANDINGS_REJECTED'); };
  requireValid(keys(data, ['schema', 'observedAt', 'sources', 'conferences'], ['basis']) && data.schema === SCHEMA &&
    time(data.observedAt) && Array.isArray(data.sources));
  const sources = new Set();
  for (const source of data.sources) {
    requireValid(keys(source, ['url', 'observedAt']) && [NBA, ESPN].includes(source.url) &&
      !sources.has(source.url) && time(source.observedAt) && Date.parse(source.observedAt) <= Date.parse(data.observedAt));
    sources.add(source.url);
  }
  // `basis`: the official side came from the previous official table plus the NBA box scores
  // (two-source verified finals) published since, cross-checked against ESPN (sourced below).
  const basis = Object.hasOwn(data, 'basis');
  if (basis) requireValid(data.conferences !== null && keys(data.basis, ['previousObservedAt', 'boxes']) &&
    time(data.basis.previousObservedAt) && Date.parse(data.basis.previousObservedAt) < Date.parse(data.observedAt) &&
    Array.isArray(data.basis.boxes) && data.basis.boxes.length > 0 &&
    data.basis.boxes.every((id, i, all) => typeof id === 'string' && /^\d{10}$/.test(id) && all.indexOf(id) === i));
  if (data.conferences === null) return;
  requireValid((basis ? sources.size === 1 && sources.has(ESPN) : sources.size === 2) && keys(data.conferences, CONFERENCES));
  const seen = new Set();
  for (const conference of CONFERENCES) {
    const rows = data.conferences[conference];
    requireValid(Array.isArray(rows) && rows.length === 15);
    for (const row of rows) {
      requireValid(keys(row, ['team', 'wins', 'losses'], ['gamesBack', 'streak']) &&
        teams.has(row.team) && !seen.has(row.team) && nonnegative(row.wins) && nonnegative(row.losses));
      if (Object.hasOwn(row, 'gamesBack')) requireValid(Number.isFinite(row.gamesBack) && row.gamesBack >= 0);
      if (Object.hasOwn(row, 'streak')) requireValid(keys(row.streak, ['type', 'count']) &&
        ['W', 'L'].includes(row.streak.type) && nonnegative(row.streak.count) && row.streak.count > 0);
      seen.add(row.team);
    }
  }
}

function analysisRow(row, stats) {
  const fields = {};
  const compare = (key, official, provided, parse) => {
    if (official != null && (!provided || isDeepStrictEqual(official, parse(provided)))) fields[key] = official;
  };
  const statistic = type => {
    const matches = stats.filter(s => s.type === type);
    return matches.length > 1 ? {} : matches[0];
  };
  const streak = value => {
    const match = typeof value === 'string' && /^([WL])\s*([1-9]\d*)$/.exec(value);
    return match ? { type: match[1], count: Number(match[2]) } : null;
  };
  compare('confRank', row.PlayoffRank, statistic('playoffseed'), s => s.value);
  compare('gamesBack', Number.isFinite(row.ConferenceGamesBack) && row.ConferenceGamesBack >= 0 &&
    Number.isInteger(row.ConferenceGamesBack * 2) ?
    row.ConferenceGamesBack : null, statistic('gamesbehind'), s => s.value);
  compare('streak', streak(row.strCurrentStreak), statistic('streak'), s => streak(s.displayValue));
  for (const [key, column, type] of [
    ['lastTen', 'L10', 'lasttengames'], ['homeRecord', 'HOME', 'home'], ['roadRecord', 'ROAD', 'road']
  ]) {
    const parsed = parseRecord(row[column]);
    if (parsed && (key !== 'lastTen' || parsed.wins + parsed.losses <= 10))
      compare(key, parsed, statistic(type), s => parseRecord(s.summary ?? s.displayValue));
  }
  return { conference: row.Conference, ...fields };
}

/* The one pure parser for each source body. Generation and the trusted publish check both build the
   table through these, from the exact bytes that were read: no clock, no file, no network. */
const text = body => Buffer.isBuffer(body) ? body.toString('utf8') : String(body);
/** stats.nba.com LeagueStandingsV3 body -> one object per team row, keyed by the official headers. */
function parseNbaStandings(body) {
  const table = JSON.parse(text(body)).resultSets.find(t => t.name === 'Standings');
  return table.rowSet.map(row => Object.fromEntries(table.headers.map((key, i) => [key, row[i]])));
}
/** ESPN standings body -> { East: entries, West: entries } for season 2027, one group per conference. */
function parseEspnStandings(body) {
  const second = JSON.parse(text(body));
  if (second?.season?.year !== 2027) throw new Error('ESPN_STANDINGS_SEASON_MISMATCH');
  const out = {};
  for (const name of CONFERENCES) {
    const group = (second.children || []).filter(c => c && c.name === (name === 'East' ? 'Eastern Conference' : 'Western Conference'));
    if (group.length !== 1) throw new Error('ESPN_STANDINGS_CONFERENCE_INVALID');
    out[name] = group[0].standings?.entries || [];
  }
  return out;
}

function project(nba, espn, normalizeTeam, analysisFacts) {
  const official = parseNbaStandings(nba.body);
  const second = parseEspnStandings(espn.body);
  const conferences = {};
  for (const name of CONFERENCES) {
    const records = new Map();
    for (const row of second[name]) {
      const team = normalizeTeam(row.team.abbreviation);
      if (records.has(team)) throw new Error('ESPN_STANDINGS_DUPLICATE');
      records.set(team, { wins: row.stats.find(s => s.name === 'wins')?.value, losses: row.stats.find(s => s.name === 'losses')?.value, stats: row.stats });
    }
    const rows = official.filter(row => row.Conference === name).sort((a, b) => a.PlayoffRank - b.PlayoffRank);
    if (rows.length !== 15 || records.size !== 15) throw new Error('STANDINGS_INCOMPLETE');
    conferences[name] = rows.map((row, i) => {
      if (row.SeasonID !== '22026' || row.PlayoffRank !== i + 1) throw new Error('NBA_STANDINGS_SEED_OR_SEASON_INVALID');
      // LeagueStandingsV3 reports a stable numeric franchise ID instead of a tricode.
      const team = recordsById.get(row.TeamID);
      const record = records.get(team);
      if (!record || !nonnegative(row.WINS) || !nonnegative(row.LOSSES) ||
          record.wins !== row.WINS || record.losses !== row.LOSSES) throw new Error('STANDINGS_RECORD_MISMATCH');
      if (analysisFacts) analysisFacts[team] = analysisRow(row, record.stats);
      const out = { team, wins: row.WINS, losses: row.LOSSES };
      if (Number.isFinite(row.ConferenceGamesBack) && row.ConferenceGamesBack >= 0) out.gamesBack = row.ConferenceGamesBack;
      const streak = /^([WL])\s*([1-9]\d*)$/.exec(row.strCurrentStreak || '');
      if (streak) out.streak = { type: streak[1], count: Number(streak[2]) };
      return out;
    });
  }
  return conferences;
}

const recordsById = new Map(
  'ATL BOS CLE NOP CHI DAL DEN GSW HOU LAC LAL MIA MIL MIN BKN NYK ORL IND PHI PHX POR SAC SAS OKC TOR UTA MEM WAS DET CHA'
    .split(' ').map((team, index) => [1610612737 + index, team])
);

async function refreshStandings(get, now, teams, normalizeTeam, { analysis = false } = {}) {
  const fetched = await Promise.allSettled([get(NBA), get(ESPN)]);
  const sources = fetched.flatMap(r => r.status === 'fulfilled' ? [{ url: r.value.url, observedAt: r.value.observedAt }] : []);
  const data = { schema: SCHEMA, observedAt: now(), sources, conferences: null };
  const evidence = fetched.flatMap(r => r.status === 'fulfilled' ? [evidenceOf(r.value)] : []);
  if (sources.length < 2) {
    const failed = fetched.flatMap((r, i) => r.status === 'rejected' ?
      [(i === 0 ? 'NBA' : 'ESPN') + ' ' + (typeof r.reason?.code === 'string' ? r.reason.code : r.reason?.name === 'TimeoutError' ? 'TIMEOUT' : 'FETCH_FAILED')] : []);
    return { data, evidence, reason: failed.join(', ') };
  }
  try {
    const analysisFacts = analysis ? {} : null;
    data.conferences = project(fetched[0].value, fetched[1].value, normalizeTeam, analysisFacts);
    validateStandings(data, teams, now());
    return { data, evidence, reason: null, ...(analysis ? { analysisFacts } : {}) };
  } catch (error) {
    data.conferences = null;
    return { data, evidence, reason: /^(?:NBA_|ESPN_|STANDINGS_)[A-Z_]+(?:: \d{10})?$/.test(error.message) ? error.message : 'STANDINGS_SOURCE_FORMAT_UNKNOWN' };
  }
}

/* Fallback when stats.nba.com does not answer (it never answers GitHub-hosted runners:
   every results run since #57 reported `NBA TIMEOUT`). L2: Founder decision required.

   The official side is rebuilt only from official data this repository already holds:
   - conference membership and the starting W-L/streak: the previous official table;
   - increments: eligible finals, each one joined by the caller (nba-daily-results.js
     eligibleFinals) to its pinned two-source result, its validated official box and the official
     season schedule (regular-season id, never the NBA Cup championship, tip-off in the past).
   Each final either is already inside the previous table for BOTH teams, or advances BOTH teams'
   official box records by exactly one game, in tip-off order, winner W and loser L by the score.
   After the base observation, a box whose teamWins/teamLosses still equal the running table is
   treated as a pre-game record and converted from the official score (NBA sometimes leaves the
   pre-game W-L on a box observed shortly after the final). The ESPN agreement check still has to
   pass before anything is written. A box behind the running table is still rejected.
   ESPN's live table must then agree for all 30 teams (same conference members, W-L, streak, games
   back, standings order). A streak the official side cannot establish rejects the table instead of
   trusting ESPN. Any gap or disagreement rejects the whole table; the previous file stays.
   Evidence cutoff: the caller offers only finals whose confirmations and box were observed no later
   than the ESPN standings read (`availableAt`), and a final "already inside the previous table" must
   have tipped before that table was observed. The publish check repeats all of this at the file's
   own ESPN observation time.
   Ties: inside a group tied on win%, the row order is ESPN's (no official tiebreak source); the
   reader shows such teams as tied (no distinct seed). Founder L2 decision pending. */
const streakOf = value => {
  const match = typeof value === 'string' && /^([WL])\s*([1-9]\d*)$/.exec(value);
  return match ? { type: match[1], count: Number(match[2]) } : null;
};
const SIDES = ['away', 'home'];
const REGULAR_SEASON_ID = /^00226\d{5}$/;
const isRecord = r => r && nonnegative(r.wins) && nonnegative(r.losses);
const pct = row => row.wins / (row.wins + row.losses || 1);

/** A conference table in standings order: win% never rises down the table, and games back is
    recomputed against the first row. Shared by the fallback builder and the publish check. */
function assertOrderAndGamesBack(rows) {
  const lead = rows[0];
  rows.forEach((row, i) => {
    if (i > 0 && pct(row) > pct(rows[i - 1])) throw new Error('STANDINGS_ORDER_INVALID');
    if (row.gamesBack !== ((lead.wins - row.wins) + (row.losses - lead.losses)) / 2) throw new Error('STANDINGS_GAMES_BACK_MISMATCH');
  });
}

/** Official W-L and streak after `finals`, starting from the previous official table. */
function officialAfter(previous, finals, teams) {
  if (!previous || !previous.conferences) throw new Error('STANDINGS_BASIS_MISSING');
  const state = new Map();
  for (const conf of CONFERENCES) for (const row of previous.conferences[conf]) {
    state.set(row.team, { conf, wins: row.wins, losses: row.losses, streak: row.streak ? { ...row.streak } : null });
  }
  if (state.size !== 30 || ![...teams].every(team => state.has(team))) throw new Error('STANDINGS_BASIS_INCOMPLETE');
  const seen = new Set(), used = [];
  const ordered = [...finals].sort((a, b) => Date.parse(a.tipoff) - Date.parse(b.tipoff) || a.id.localeCompare(b.id));
  for (const game of ordered) {
    if (!game || !REGULAR_SEASON_ID.test(game.id) || seen.has(game.id) || !Number.isFinite(Date.parse(game.tipoff))) throw new Error('STANDINGS_BASIS_GAME_INVALID');
    seen.add(game.id);
    let sides = SIDES.map(side => game[side]);
    if (!sides.every(t => t && state.has(t.team) && isRecord(t.record) && nonnegative(t.score)) || sides[0].team === sides[1].team ||
        sides[0].score === sides[1].score) throw new Error('STANDINGS_BASIS_GAME_INVALID');
    let step = sides.map(t => { const s = state.get(t.team); return t.record.wins + t.record.losses - (s.wins + s.losses); });
    if (step.every(n => n <= 0)) {
      // Already inside the previous table for both teams: only possible for a game that tipped before
      // that table was observed.
      if (Date.parse(game.tipoff) < Date.parse(previous.observedAt)) continue;
      // After the base, both teams' box records equal the running table: treat them as pre-game
      // (observed shortly after the final, before NBA updates teamWins/teamLosses) and convert to
      // post-game from the official score. ESPN must still agree before the table is written.
      // A box behind the running table is still rejected.
      if (!step.every(n => n === 0)) throw new Error('STANDINGS_BASIS_COUNTED_AFTER_BASE');
      sides = sides.map((t, i) => {
        const won = t.score > sides[1 - i].score;
        return { ...t, record: { wins: t.record.wins + (won ? 1 : 0), losses: t.record.losses + (won ? 0 : 1) } };
      });
      step = sides.map(t => { const s = state.get(t.team); return t.record.wins + t.record.losses - (s.wins + s.losses); });
    }
    if (!step.every(n => n === 1)) throw new Error('STANDINGS_BASIS_GAP');
    for (const [i, t] of sides.entries()) {
      const s = state.get(t.team), won = t.score > sides[1 - i].score;
      if (t.record.wins !== s.wins + (won ? 1 : 0) || t.record.losses !== s.losses + (won ? 0 : 1)) throw new Error('STANDINGS_BASIS_GAP');
      const type = won ? 'W' : 'L';
      s.wins = t.record.wins; s.losses = t.record.losses;
      if (s.streak) s.streak = s.streak.type === type ? { type, count: s.streak.count + 1 } : { type, count: 1 };
      // Without a previous streak, the streak becomes known only at the first change of result.
      else if (s.firstType === undefined) s.firstType = type;
      else if (s.firstType !== type) s.streak = { type, count: 1 };
    }
    used.push(game.id);
  }
  return { state, used };
}

/** Finals whose evidence existed at `cutoff`: tipped and confirmed (results and box) no later than it. */
function availableAt(finals, cutoff) {
  const at = Date.parse(cutoff);
  if (!Number.isFinite(at)) throw new Error('STANDINGS_BASIS_CUTOFF_INVALID');
  return finals.filter(game => {
    if (!game || !Number.isFinite(Date.parse(game.availableAt))) throw new Error('STANDINGS_BASIS_GAME_INVALID');
    return Date.parse(game.tipoff) < at && Date.parse(game.availableAt) <= at;
  });
}

function fromOfficialFinals(espn, previous, finals, teams, normalizeTeam, now) {
  validateStandings(previous, teams, now);
  const { state, used } = officialAfter(previous, availableAt(finals, espn.observedAt), teams);
  if (!used.length) throw new Error('STANDINGS_BASIS_UNCHANGED');
  for (const s of state.values()) if (!s.streak) throw new Error('STANDINGS_STREAK_UNKNOWN');
  const second = parseEspnStandings(espn.body);
  const conferences = {};
  for (const name of CONFERENCES) {
    const rows = second[name].map(entry => {
      const stat = key => { const found = (entry.stats || []).filter(s => s.name === key); return found.length === 1 ? found[0] : null; };
      return { team: normalizeTeam(entry.team?.abbreviation), seed: stat('playoffSeed')?.value, wins: stat('wins')?.value,
        losses: stat('losses')?.value, gamesBack: stat('gamesBehind')?.value, streak: streakOf(stat('streak')?.displayValue) };
    }).sort((a, b) => a.seed - b.seed);
    if (rows.length !== 15 || !rows.every((row, i) => row.seed === i + 1 && teams.has(row.team)) ||
        new Set(rows.map(row => row.team)).size !== 15) throw new Error('STANDINGS_INCOMPLETE');
    // Membership comes from the official table, never from ESPN.
    if (!rows.every(row => state.get(row.team).conf === name)) throw new Error('STANDINGS_CONFERENCE_MISMATCH');
    conferences[name] = rows.map(row => {
      const truth = state.get(row.team);
      if (row.wins !== truth.wins || row.losses !== truth.losses) throw new Error('STANDINGS_RECORD_MISMATCH');
      if (!isDeepStrictEqual(truth.streak, row.streak)) throw new Error('STANDINGS_STREAK_MISMATCH');
      return { team: row.team, wins: truth.wins, losses: truth.losses, gamesBack: row.gamesBack, streak: truth.streak };
    });
    // A standings order (no projection) and ESPN's games back equal to the recomputed value.
    assertOrderAndGamesBack(conferences[name]);
  }
  return { conferences, basis: { previousObservedAt: previous.observedAt, boxes: used.slice().sort() } };
}

/** Publish-time join: a `basis` file must follow from the base file and the staged finals whose
    evidence existed at the file's own ESPN observation time (`finalsAt(cutoff)`), with every row's
    W-L, streak, games back and the non-tied order recomputed. */
function checkStandingsBasis(staged, previous, finalsAt, teams, now) {
  validateStandings(staged, teams, now);
  if (!staged.basis) return;
  if (!previous || staged.basis.previousObservedAt !== previous.observedAt) throw new Error('STANDINGS_BASIS_PREVIOUS_MISMATCH');
  validateStandings(previous, teams, now);
  const cutoff = staged.sources[0].observedAt;    // the single ESPN read (validateStandings)
  const { state, used } = officialAfter(previous, availableAt(finalsAt(cutoff), cutoff), teams);
  if (JSON.stringify(used.slice().sort()) !== JSON.stringify(staged.basis.boxes)) throw new Error('STANDINGS_BASIS_BOXES_MISMATCH');
  for (const conf of CONFERENCES) {
    const rows = staged.conferences[conf];
    for (const row of rows) {
      const truth = state.get(row.team);
      if (truth.conf !== conf || truth.wins !== row.wins || truth.losses !== row.losses || !truth.streak ||
          !isDeepStrictEqual(truth.streak, row.streak)) throw new Error('STANDINGS_BASIS_ROW_MISMATCH');
    }
    assertOrderAndGamesBack(rows);
  }
}

/** The report's recorded source evidence must be exactly the staged file's sources (address and read
    time), each with a SHA-256 of the body that was read. The body is never stored; the digest is what
    the commit and PR record. */
function checkStandingsEvidence(staged, evidence) {
  const bad = () => new Error('STANDINGS_EVIDENCE_MISMATCH');
  if (!Array.isArray(evidence) || evidence.length !== staged.sources.length) throw bad();
  for (const e of evidence) {
    if (!keys(e, ['url', 'observedAt', 'sha256', 'bytes']) || typeof e.sha256 !== 'string' || !/^[0-9a-f]{64}$/.test(e.sha256) ||
        !nonnegative(e.bytes) || e.bytes === 0) throw bad();
  }
  for (const source of staged.sources) {
    if (evidence.filter(e => e.url === source.url && e.observedAt === source.observedAt).length !== 1) throw bad();
  }
}

/** Raw-snapshot binding (Option A, Founder decision 2026-12-03). The verify job keeps the exact bytes of
    every standings source it read; `raw(evidence)` hands them to this check. Each body must be present
    and match its recorded size and SHA-256. Nothing is trusted from the receipt alone. */
function rawBodies(evidence, raw) {
  const bodies = new Map();
  for (const e of evidence) {
    const body = typeof raw === 'function' ? raw(e) : null;
    if (!Buffer.isBuffer(body)) throw new Error('STANDINGS_RAW_MISSING');
    if (body.length !== e.bytes || crypto.createHash('sha256').update(body).digest('hex') !== e.sha256) throw new Error('STANDINGS_RAW_MISMATCH');
    bodies.set(e.url, body);
  }
  return bodies;
}
/** The staged table must be exactly the table the pure parsers rebuild from the raw bodies. */
function assertRebuilt(staged, rebuilt) {
  const shown = { conferences: staged.conferences, ...(staged.basis ? { basis: staged.basis } : {}) };
  if (!isDeepStrictEqual(shown, rebuilt)) throw new Error('STANDINGS_RAW_TABLE_MISMATCH');
}

/** Two-source table (NBA + ESPN): besides the raw rebuild, the staged
    table must be internally consistent and consistent with the official evidence this repository
    holds: league W total = L total, at most 82 games, a streak no longer than its W or L count,
    standings order and games back recomputed (a row without games back only when it would be
    negative), every team at or past the base table, in the same conference, at or past the official
    box record of every eligible final observed by the NBA standings read, and with no more games than
    the official season schedule had tipped off before that read (`scheduledBefore(cutoff)`: per-team
    counts plus the regular-season games whose teams are still pending, allowed to every team). */
const SEASON_GAMES = 82;
function checkTwoSourceTable(staged, previous, finalsAt, scheduledBefore, teams) {
  const bad = code => new Error('STANDINGS_TWO_SOURCE_' + code);
  const rows = CONFERENCES.flatMap(conf => staged.conferences[conf].map(row => ({ conf, row })));
  let wins = 0, losses = 0;
  for (const { row } of rows) {
    wins += row.wins; losses += row.losses;
    if (row.wins + row.losses > SEASON_GAMES) throw bad('GAMES_INVALID');
    if (row.streak && row.streak.count > (row.streak.type === 'W' ? row.wins : row.losses)) throw bad('STREAK_INVALID');
  }
  if (wins !== losses) throw bad('TOTALS_MISMATCH');
  for (const conf of CONFERENCES) {
    const list = staged.conferences[conf], lead = list[0];
    list.forEach((row, i) => {
      if (i > 0 && pct(row) > pct(list[i - 1])) throw new Error('STANDINGS_ORDER_INVALID');
      const gb = ((lead.wins - row.wins) + (row.losses - lead.losses)) / 2;
      if (Object.hasOwn(row, 'gamesBack') ? row.gamesBack !== gb : gb >= 0) throw new Error('STANDINGS_GAMES_BACK_MISMATCH');
    });
  }
  const byTeam = new Map(rows.map(({ conf, row }) => [row.team, { conf, ...row }]));
  if (byTeam.size !== 30 || ![...teams].every(team => byTeam.has(team))) throw bad('TEAMS_INVALID');
  if (previous && previous.conferences) {
    for (const conf of CONFERENCES) for (const old of previous.conferences[conf]) {
      const now = byTeam.get(old.team);
      if (!now || now.conf !== conf) throw new Error('STANDINGS_CONFERENCE_MISMATCH');
      if (now.wins < old.wins || now.losses < old.losses) throw bad('BEHIND_BASE');
    }
  }
  const nba = staged.sources.find(source => source.url === NBA);
  for (const game of availableAt(finalsAt(nba.observedAt), nba.observedAt)) {
    for (const side of SIDES) {
      const now = byTeam.get(game[side].team);
      if (!now || now.wins < game[side].record.wins || now.losses < game[side].record.losses) throw bad('BEHIND_OFFICIAL_BOX');
    }
  }
  const { counts, pending } = scheduledBefore(nba.observedAt);
  for (const [team, row] of byTeam) {
    if (row.wins + row.losses > (counts.get(team) || 0) + pending) throw bad('AHEAD_OF_SCHEDULE');
  }
}

/** Publish-time binding of the staged standings file to the path the report declares and to its
    recorded source evidence. Fails closed:
    - an unsuccessful refresh (report reason) may only write an empty table (no previous table);
    - NBA failed (`primaryReason`) => the file must be the ESPN-only `basis` rebuild, recomputed
      from the base table and the staged finals (checkStandingsBasis);
    - otherwise the file must be the NBA + ESPN table, with no `basis`, internally consistent and
      consistent with the official evidence (checkTwoSourceTable).
    Either table must also equal, row for row (conference, order, W-L, streak, games back), the table
    rebuilt from the raw source bodies: a fallback table is rebuilt from the base table, the staged
    finals and the ESPN snapshot (every team's W-L and streak must match that snapshot); a two-source
    table is rebuilt from the NBA and ESPN snapshots. */
function checkStandingsPublication(staged, reported, previous, { finalsAt, scheduledBefore, raw, normalizeTeam = team => team }, teams, now) {
  validateStandings(staged, teams, now);
  const path = new Error('STANDINGS_PATH_MISMATCH');
  if (!reported || typeof reported !== 'object') throw path;
  if (previous) validateStandings(previous, teams, now);
  const primary = reported.primaryReason;
  if (primary !== undefined && !(typeof primary === 'string' && /^NBA [A-Z_]+$/.test(primary))) throw path;
  checkStandingsEvidence(staged, reported.evidence);
  const bodies = rawBodies(reported.evidence, raw);
  const urls = staged.sources.map(source => source.url).sort().join(' ');
  if (staged.conferences === null) {
    if (!reported.reason || staged.basis || previous?.conferences) throw path;
    return 'EMPTY';
  }
  if (reported.reason !== null) throw path;
  if (primary !== undefined || staged.basis) {
    if (primary === undefined || !staged.basis || urls !== ESPN) throw path;
    checkStandingsBasis(staged, previous, finalsAt, teams, now);
    const cutoff = staged.sources[0].observedAt;
    assertRebuilt(staged, fromOfficialFinals({ url: ESPN, observedAt: cutoff, body: bodies.get(ESPN) }, previous, finalsAt(cutoff), teams, normalizeTeam, now));
    return 'BASIS';
  }
  if (urls !== [ESPN, NBA].sort().join(' ')) throw path;
  checkTwoSourceTable(staged, previous, finalsAt, scheduledBefore, teams);
  let rebuilt;
  try { rebuilt = { conferences: project({ body: bodies.get(NBA) }, { body: bodies.get(ESPN) }, normalizeTeam, null) }; }
  catch (error) { throw new Error(/^(?:NBA_|ESPN_|STANDINGS_)[A-Z_]+$/.test(error.message) ? error.message : 'STANDINGS_RAW_FORMAT_UNKNOWN'); }
  assertRebuilt(staged, rebuilt);
  return 'TWO_SOURCE';
}

/** `finalsAt(cutoff)` returns the eligible finals whose evidence existed at `cutoff` (the ESPN read). */
async function refreshStandingsFromFinals(get, now, teams, normalizeTeam, previous, finalsAt) {
  let espn;
  try { espn = await get(ESPN); } catch (error) {
    return { data: { schema: SCHEMA, observedAt: now(), sources: [], conferences: null },
      reason: 'ESPN ' + (typeof error?.code === 'string' ? error.code : error?.name === 'TimeoutError' ? 'TIMEOUT' : 'FETCH_FAILED') };
  }
  const data = { schema: SCHEMA, observedAt: now(), sources: [{ url: espn.url, observedAt: espn.observedAt }], conferences: null };
  const evidence = [evidenceOf(espn)];
  try {
    const built = fromOfficialFinals(espn, previous, finalsAt(espn.observedAt), teams, normalizeTeam, data.observedAt);
    data.conferences = built.conferences;
    data.basis = built.basis;
    validateStandings(data, teams, now());
    return { data, evidence, reason: null };
  } catch (error) {
    delete data.basis;
    data.conferences = null;
    return { data, evidence, reason: /^(?:NBA_|ESPN_|STANDINGS_)[A-Z_]+(?:: \d{10})?$/.test(error.message) ? error.message : 'STANDINGS_SOURCE_FORMAT_UNKNOWN' };
  }
}

/** Stale-standings alert: this run could not refresh the table because stats.nba.com timed out, and the
    table still published was observed more than one league day (US Eastern date) before this run. */
const leagueDay = new Intl.DateTimeFormat('en-CA', { timeZone: 'America/New_York' });
function staleStandings({ reason, primaryReason, observedAt, now }) {
  const timedOut = [reason, primaryReason].some(r => typeof r === 'string' && r.split(', ').includes('NBA TIMEOUT'));
  const seen = Date.parse(observedAt), at = Date.parse(now);
  if (!reason || !timedOut || !Number.isFinite(seen) || !Number.isFinite(at)) return null;
  const [from, to] = [seen, at].map(t => leagueDay.format(new Date(t)));
  const behind = Math.round((Date.parse(to + 'T00:00:00Z') - Date.parse(from + 'T00:00:00Z')) / 864e5);
  return behind > 1 ? { observedAt, leagueDay: from, currentLeagueDay: to, leagueDaysBehind: behind } : null;
}

module.exports = { parseNbaStandings, parseEspnStandings, staleStandings, NBA, ESPN, FILE, validateStandings, refreshStandings, refreshStandingsFromFinals, fromOfficialFinals, checkStandingsBasis, checkStandingsPublication, checkTwoSourceTable, officialAfter, assertOrderAndGamesBack };
