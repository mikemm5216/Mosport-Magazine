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
  requireValid(keys(data, ['schema', 'observedAt', 'sources', 'conferences']) && data.schema === SCHEMA &&
    time(data.observedAt) && Array.isArray(data.sources));
  const sources = new Set();
  for (const source of data.sources) {
    requireValid(keys(source, ['url', 'observedAt']) && [NBA, ESPN].includes(source.url) &&
      !sources.has(source.url) && time(source.observedAt) && Date.parse(source.observedAt) <= Date.parse(data.observedAt));
    sources.add(source.url);
  }
  if (data.conferences === null) return;
  requireValid(sources.size === 2 && keys(data.conferences, CONFERENCES));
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

module.exports = { NBA, ESPN, FILE, validateStandings, refreshStandings };
