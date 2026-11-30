'use strict';

const { isDeepStrictEqual } = require('node:util');
const { parseRecord } = require('./nba-analysis.js');

const NBA = 'https://stats.nba.com/stats/leaguestandingsv3?LeagueID=00&Season=2026-27&SeasonType=Regular%20Season';
const ESPN = 'https://site.api.espn.com/apis/v2/sports/basketball/nba/standings?season=2027';
const FILE = 'data/nba-standings.json';
const SCHEMA = 'mosport-b/standings@1';
const CONFERENCES = ['East', 'West'];
const nonnegative = n => Number.isSafeInteger(n) && n >= 0;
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

function project(nba, espn, normalizeTeam, analysisFacts) {
  const tables = JSON.parse(nba.body).resultSets;
  const table = tables.find(t => t.name === 'Standings');
  const fields = table.headers;
  const official = table.rowSet.map(row => Object.fromEntries(fields.map((key, i) => [key, row[i]])));
  const second = JSON.parse(espn.body);
  if (second.season.year !== 2027) throw new Error('ESPN_STANDINGS_SEASON_MISMATCH');
  const conferences = {};
  for (const name of CONFERENCES) {
    const group = second.children.filter(c => c.name === (name === 'East' ? 'Eastern Conference' : 'Western Conference'));
    if (group.length !== 1) throw new Error('ESPN_STANDINGS_CONFERENCE_INVALID');
    const records = new Map();
    for (const row of group[0].standings.entries) {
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
  if (sources.length < 2) {
    const failed = fetched.flatMap((r, i) => r.status === 'rejected' ?
      [(i === 0 ? 'NBA' : 'ESPN') + ' ' + (typeof r.reason?.code === 'string' ? r.reason.code : r.reason?.name === 'TimeoutError' ? 'TIMEOUT' : 'FETCH_FAILED')] : []);
    return { data, reason: failed.join(', ') };
  }
  try {
    const analysisFacts = analysis ? {} : null;
    data.conferences = project(fetched[0].value, fetched[1].value, normalizeTeam, analysisFacts);
    validateStandings(data, teams, now());
    return { data, reason: null, ...(analysis ? { analysisFacts } : {}) };
  } catch (error) {
    data.conferences = null;
    return { data, reason: /^(?:NBA_|ESPN_|STANDINGS_)[A-Z_]+$/.test(error.message) ? error.message : 'STANDINGS_SOURCE_FORMAT_UNKNOWN' };
  }
}

/* Fallback when stats.nba.com does not answer (it never answers GitHub-hosted runners:
   every results run since #57 reported `NBA TIMEOUT`). The official side is rebuilt only from
   official NBA data this repository already holds: the previous official table, plus each
   team's post-game record on the NBA box scores published since (nba-game-boxes.json, every
   one a two-source verified final). ESPN's live table must then agree with it for all 30 teams:
   wins, losses, streak and games back. Any gap (a final not yet published, a missing record, a
   non-consecutive record) or any disagreement rejects the whole table, and the previous file
   stays with its own observedAt, which the reader labels "as of". */
const SIDES = ['away', 'home'];
const points = side => Array.isArray(side?.periods) && side.periods.every(nonnegative) ? side.periods.reduce((a, b) => a + b, 0) : null;
const streakOf = value => {
  const match = typeof value === 'string' && /^([WL])\s*([1-9]\d*)$/.exec(value);
  return match ? { type: match[1], count: Number(match[2]) } : null;
};

function officialSince(previous, boxes, teams) {
  const rows = new Map(CONFERENCES.flatMap(conf => previous.conferences[conf].map(row => [row.team, row])));
  const games = new Map([...teams].map(team => [team, []]));
  for (const box of Object.values(boxes || {})) {
    if (!box || typeof box !== 'object' || !/^\d{10}$/.test(box.nbaGameId || '')) continue;
    const total = SIDES.map(side => points(box[side]));
    for (const side of SIDES) {
      const own = box[side], other = box[side === 'away' ? 'home' : 'away'];
      if (!own || !teams.has(own.team) || !own.record || !nonnegative(own.record.wins) || !nonnegative(own.record.losses)) continue;
      const before = rows.get(own.team);
      if (!before || own.record.wins + own.record.losses <= before.wins + before.losses) continue;
      const won = total[0] === null || total[1] === null || total[0] === total[1] ? null :
        (side === 'away' ? total[0] > total[1] : total[1] > total[0]);
      games.get(own.team).push({ id: box.nbaGameId, record: own.record, won, opponent: other?.team });
    }
  }
  const official = new Map(), used = new Set();
  for (const [team, list] of games) {
    const before = rows.get(team);
    if (!before) throw new Error('STANDINGS_BASIS_INCOMPLETE');
    list.sort((a, b) => (a.record.wins + a.record.losses) - (b.record.wins + b.record.losses));
    let wins = before.wins, losses = before.losses;
    let streak = before.streak ? { ...before.streak } : null, known = !!before.streak;
    for (const game of list) {
      const win = game.record.wins === wins + 1 && game.record.losses === losses;
      const loss = game.record.wins === wins && game.record.losses === losses + 1;
      // Consecutive records only, and the record change must agree with the box score.
      if ((!win && !loss) || game.won !== win) throw new Error('STANDINGS_BASIS_GAP');
      wins = game.record.wins; losses = game.record.losses;
      const type = win ? 'W' : 'L';
      if (streak && streak.type === type) streak.count++;
      else { if (streak) known = true; streak = { type, count: 1 }; }
      used.add(game.id);
    }
    official.set(team, { wins, losses, streak: known ? streak : null });
  }
  return { official, used: [...used].sort() };
}

function fromOfficialBoxes(espn, previous, boxes, teams, normalizeTeam, now) {
  validateStandings(previous, teams, now);
  if (!previous.conferences) throw new Error('STANDINGS_BASIS_MISSING');
  const { official, used } = officialSince(previous, boxes, teams);
  if (!used.length) throw new Error('STANDINGS_BASIS_UNCHANGED');
  const second = JSON.parse(espn.body);
  if (second?.season?.year !== 2027) throw new Error('ESPN_STANDINGS_SEASON_MISMATCH');
  const conferences = {};
  for (const name of CONFERENCES) {
    const group = (second.children || []).filter(c => c.name === (name === 'East' ? 'Eastern Conference' : 'Western Conference'));
    if (group.length !== 1) throw new Error('ESPN_STANDINGS_CONFERENCE_INVALID');
    const rows = (group[0].standings?.entries || []).map(entry => {
      const stat = key => { const found = (entry.stats || []).filter(s => s.name === key); return found.length === 1 ? found[0] : null; };
      return { team: normalizeTeam(entry.team?.abbreviation), seed: stat('playoffSeed')?.value, wins: stat('wins')?.value,
        losses: stat('losses')?.value, gamesBack: stat('gamesBehind')?.value, streak: streakOf(stat('streak')?.displayValue) };
    }).sort((a, b) => a.seed - b.seed);
    if (rows.length !== 15 || !rows.every((row, i) => row.seed === i + 1 && teams.has(row.team)) ||
        new Set(rows.map(row => row.team)).size !== 15) throw new Error('STANDINGS_INCOMPLETE');
    const pct = row => row.wins / (row.wins + row.losses || 1);
    const lead = rows[0];
    conferences[name] = rows.map((row, i) => {
      const truth = official.get(row.team);
      if (!truth || row.wins !== truth.wins || row.losses !== truth.losses) throw new Error('STANDINGS_RECORD_MISMATCH');
      if (truth.streak && !isDeepStrictEqual(truth.streak, row.streak)) throw new Error('STANDINGS_STREAK_MISMATCH');
      // ESPN's order must be a standings order (no projection): win% never rises down the table.
      if (i > 0 && pct(row) > pct(rows[i - 1])) throw new Error('STANDINGS_ORDER_INVALID');
      const gamesBack = ((lead.wins - row.wins) + (row.losses - lead.losses)) / 2;
      if (row.gamesBack !== gamesBack || gamesBack < 0) throw new Error('STANDINGS_GAMES_BACK_MISMATCH');
      const out = { team: row.team, wins: truth.wins, losses: truth.losses, gamesBack };
      if (truth.streak) out.streak = truth.streak;
      return out;
    });
  }
  if (new Set(CONFERENCES.flatMap(c => conferences[c].map(r => r.team))).size !== 30) throw new Error('STANDINGS_INCOMPLETE');
  return { conferences, basis: { previousObservedAt: previous.observedAt, boxes: used } };
}

async function refreshStandingsFromBoxes(get, now, teams, normalizeTeam, previous, boxes) {
  let espn;
  try { espn = await get(ESPN); } catch (error) {
    return { data: { schema: SCHEMA, observedAt: now(), sources: [], conferences: null },
      reason: 'ESPN ' + (typeof error?.code === 'string' ? error.code : error?.name === 'TimeoutError' ? 'TIMEOUT' : 'FETCH_FAILED') };
  }
  const data = { schema: SCHEMA, observedAt: now(), sources: [{ url: espn.url, observedAt: espn.observedAt }], conferences: null };
  try {
    const built = fromOfficialBoxes(espn, previous, boxes, teams, normalizeTeam, data.observedAt);
    data.conferences = built.conferences;
    data.basis = built.basis;
    validateStandings(data, teams, now());
    return { data, reason: null };
  } catch (error) {
    delete data.basis;
    data.conferences = null;
    return { data, reason: /^(?:NBA_|ESPN_|STANDINGS_)[A-Z_]+$/.test(error.message) ? error.message : 'STANDINGS_SOURCE_FORMAT_UNKNOWN' };
  }
}

module.exports = { NBA, ESPN, FILE, validateStandings, refreshStandings, refreshStandingsFromBoxes, fromOfficialBoxes };
