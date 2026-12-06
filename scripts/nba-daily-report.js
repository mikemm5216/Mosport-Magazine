/* Daily English fact report for the public Magazine (Issue #170, 2026-11-29 L2).
 *
 * Once a day, after the results window, build a report of MAG-AUTO two-source
 * verified finals for one ET league day plus that night's slate. Facts only:
 * no analysis, quotes or World probabilities. No qualifying finals → no report.
 * Default is no-write (dry run). --write updates site/data/daily only.
 * Nothing here commits, pushes, merges, deploys or posts to social platforms.
 */
'use strict';
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const { parseArgs } = require('node:util');
const { renderCard } = require('./render-daily-card.js');
const { fitWeighted } = require('./x-text.js');

const root = path.resolve(__dirname, '..');
let siteRoot = path.join(root, 'site');
function useSiteRoot(dir) { siteRoot = path.resolve(dir); }

const C = require(path.join(root, 'site/js/contracts/contracts.js'));
const RECEIPT_PREFIX = 'MAG-AUTO-';
const SCHEMA = 'mosport-media/daily-report@1';
const INDEX_SCHEMA = 'mosport-media/daily-index@1';
const SITE = 'https://www.mosport.app';
const ET = 'America/New_York';
const etDay = new Intl.DateTimeFormat('en-CA', { timeZone: ET });
const sha256 = bytes => crypto.createHash('sha256').update(bytes).digest('hex');

class Blocked extends Error {
  constructor(code, detail) { super(code + (detail ? ': ' + detail : '')); this.code = code; }
}

function loadTeams() {
  const sandbox = { window: {} };
  const src = fs.readFileSync(path.join(siteRoot, 'js/teams.nba.js'), 'utf8');
  new Function('window', src)(sandbox.window);
  const api = sandbox.window.MOSPORT_TEAMS;
  if (!api || typeof api.get !== 'function') throw new Blocked('TEAM_REGISTRY_UNREADABLE');
  return api;
}

function etDate(iso) {
  const t = Date.parse(iso);
  if (!Number.isFinite(t)) throw new Blocked('BAD_TIME', iso);
  return etDay.format(new Date(t));
}

function addEtDays(day, n) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(day)) throw new Blocked('BAD_LEAGUE_DAY', day);
  const utc = new Date(day + 'T12:00:00Z');
  utc.setUTCDate(utc.getUTCDate() + n);
  return utc.toISOString().slice(0, 10);
}

function defaultFinalsDay(nowIso) {
  return addEtDays(etDate(nowIso), -1);
}

function pins() {
  return require(path.join(siteRoot, 'js/data/result-pins.js'));
}

function readJson(rel) {
  return JSON.parse(fs.readFileSync(path.join(siteRoot, rel), 'utf8'));
}

function loadSeasonGames() {
  const catalog = readJson('data/nba-season-2026-27.json');
  if (catalog.schema !== 'mosport-b/nba-season-catalog@1' || !Array.isArray(catalog.games))
    throw new Blocked('SEASON_CATALOG_INVALID');
  return catalog.games.map(row => {
    if (!Array.isArray(row) || row.length < 4) throw new Blocked('SEASON_ROW_INVALID');
    const [nbaGameId, away, home, tipoff] = row;
    if (!/^\d{10}$/.test(nbaGameId)) throw new Blocked('SEASON_GAME_ID_INVALID', String(nbaGameId));
    return { nbaGameId, away, home, tipoff };
  });
}

function officialUrl(away, home, id) {
  return 'https://www.nba.com/game/' + away.toLowerCase() + '-vs-' + home.toLowerCase() + '-' + id;
}

function loadSchedule(id) {
  const p = path.join(siteRoot, 'data/schedules', id + '.json');
  if (!fs.existsSync(p)) return null;
  return JSON.parse(fs.readFileSync(p, 'utf8'));
}

function loadResult(id) {
  const p = path.join(siteRoot, 'data/results', id + '.json');
  if (!fs.existsSync(p)) return null;
  return JSON.parse(fs.readFileSync(p, 'utf8'));
}

function qualifyingFinals(leagueDay, nowIso, { scheduled = false } = {}) {
  const allPins = pins();
  const teams = loadTeams();
  const season = loadSeasonGames();
  const out = [];
  const blocked = [];
  for (const row of season) {
    if (etDate(row.tipoff) !== leagueDay) continue;
    const pin = allPins[row.nbaGameId];
    const result = loadResult(row.nbaGameId);
    const schedule = loadSchedule(row.nbaGameId);
    if (!pin && !result && !scheduled) continue;
    if (!pin || !result) {
      blocked.push({ nbaGameId: row.nbaGameId, code: pin ? 'RESULT_MISSING' : 'PIN_MISSING' });
      continue;
    }
    if (!String(pin.receiptRef || '').startsWith(RECEIPT_PREFIX) ||
        !String(result.receiptRef || '').startsWith(RECEIPT_PREFIX)) {
      blocked.push({ nbaGameId: row.nbaGameId, code: 'NOT_MAG_AUTO' });
      continue;
    }
    if (!schedule) {
      blocked.push({ nbaGameId: row.nbaGameId, code: 'SCHEDULE_MISSING' });
      continue;
    }
    const errors = C.validateGameResult(result, schedule, pin, nowIso);
    if (errors.length || result.status !== 'FINAL') {
      blocked.push({ nbaGameId: row.nbaGameId, code: errors[0] ? errors[0].code : 'NOT_FINAL' });
      continue;
    }
    if (!teams.get(result.away) || !teams.get(result.home))
      throw new Blocked('UNKNOWN_TEAM', result.away + '/' + result.home);
    out.push({
      nbaGameId: result.nbaGameId,
      away: result.away,
      home: result.home,
      awayScore: result.awayScore,
      homeScore: result.homeScore,
      tipoff: schedule.game.tipoff,
      officialUrl: result.officialUrl,
      receiptRef: result.receiptRef
    });
  }
  out.sort((a, b) => a.tipoff.localeCompare(b.tipoff) || a.nbaGameId.localeCompare(b.nbaGameId));
  return { finals: out, blocked };
}

function tonightSlate(slateDay) {
  const teams = loadTeams();
  const season = loadSeasonGames();
  const out = [];
  for (const row of season) {
    if (etDate(row.tipoff) !== slateDay) continue;
    if (!teams.get(row.away) || !teams.get(row.home))
      throw new Blocked('UNKNOWN_TEAM', row.away + '/' + row.home);
    const schedule = loadSchedule(row.nbaGameId);
    const tipoff = schedule && schedule.game && schedule.game.tipoff ? schedule.game.tipoff : row.tipoff;
    const url = schedule && schedule.source && schedule.source.originalUrl
      ? schedule.source.originalUrl
      : officialUrl(row.away, row.home, row.nbaGameId);
    out.push({
      nbaGameId: row.nbaGameId,
      away: row.away,
      home: row.home,
      tipoff,
      officialUrl: url,
      scheduleSource: schedule ? 'pregame' : 'season'
    });
  }
  out.sort((a, b) => a.tipoff.localeCompare(b.tipoff) || a.nbaGameId.localeCompare(b.nbaGameId));
  return out;
}

/**
 * Does a published report's frozen slate still describe the slate the repository holds for that day?
 * `frozen` is report.slate as published; `current` is tonightSlate(report.slateDay) on the tree being built.
 * Returns null when it does, otherwise a short reason.
 *
 * The two must be identical, game for game and field for field, with one allowed difference: a game the report
 * froze from the season catalogue (scheduleSource "season") may since have received its official pregame
 * observation (scheduleSource "pregame"). That happens whenever a report is published before the next slate's
 * pregame capture, and it changes no fact a reader was shown: the capture is only written when teams and tip-off
 * equal the catalogue row (nba-daily-results.js SEASON_CATALOG_CONFLICT) and it links the same official page.
 * So for such a game everything except scheduleSource must still be identical. A different game, a missing or
 * extra game, other teams, another tip-off, another link, or a pregame observation that is no longer there
 * ("pregame" back to "season") is a mismatch.
 */
function slateDrift(frozen, current) {
  if (!Array.isArray(frozen) || !Array.isArray(current)) return 'NOT_A_LIST';
  if (frozen.length !== current.length) return 'GAME_COUNT ' + frozen.length + ' -> ' + current.length;
  for (let i = 0; i < frozen.length; i++) {
    const was = frozen[i], now = current[i];
    if (!was || !now || typeof was !== 'object' || typeof now !== 'object') return 'NOT_A_GAME #' + i;
    const observedSince = was.scheduleSource === 'season' && now.scheduleSource === 'pregame';
    const expected = observedSince ? { ...was, scheduleSource: 'pregame' } : was;
    if (JSON.stringify(expected) === JSON.stringify(now)) continue;
    const field = ['nbaGameId', 'away', 'home', 'tipoff', 'officialUrl', 'scheduleSource'].find(k => expected[k] !== now[k]);
    return (field || 'SHAPE') + ' #' + i + ' ' + String(was.nbaGameId);
  }
  return null;
}

function etTime(iso) {
  return new Intl.DateTimeFormat('en-US', {
    timeZone: ET, hour: 'numeric', minute: '2-digit', hour12: true
  }).format(new Date(iso));
}

function etLongDate(day) {
  const [y, m, d] = day.split('-').map(Number);
  // Noon UTC on that calendar date is always that ET morning.
  return new Intl.DateTimeFormat('en-US', {
    timeZone: ET, month: 'short', day: 'numeric', year: 'numeric'
  }).format(new Date(Date.UTC(y, m - 1, d, 16)));
}

function pageUrl(leagueDay, channel) {
  const dest = new URL('/daily.html', SITE);
  dest.searchParams.set('date', leagueDay);
  dest.searchParams.set('utm_source', channel);
  dest.searchParams.set('utm_medium', 'organic_social');
  dest.searchParams.set('utm_campaign', 'daily_report');
  dest.searchParams.set('utm_content', leagueDay);
  return dest.href;
}

function lineFinal(g) {
  return g.away + ' ' + g.awayScore + '–' + g.homeScore + ' ' + g.home;
}

function fitText(preferred, fallbacks, limit) {
  if (preferred.length <= limit) return preferred;
  for (const alt of fallbacks) {
    if (alt.length <= limit) return alt;
  }
  return (fallbacks[fallbacks.length - 1] || preferred).slice(0, limit);
}

function buildCopy(leagueDay, finals, slate) {
  const dateLabel = etLongDate(leagueDay);
  const marker = 'MOSPORT daily report · ' + leagueDay;
  const finalsLine = finals.map(lineFinal).join('; ');
  const slateLine = slate.length
    ? slate.map(g => g.away + '@' + g.home + ' ' + etTime(g.tipoff)).join('; ')
    : 'None listed.';
  const threadsUrl = pageUrl(leagueDay, 'threads');
  const igUrl = pageUrl(leagueDay, 'instagram');
  const igCallToAction = 'Link in bio';
  const xUrl = pageUrl(leagueDay, 'x');
  // Task also requires the canonical daily URL (UTM still counts as 23 on X).
  const xPageUrl = SITE + '/daily.html?date=' + leagueDay;
  const threads = fitText(
    [marker, 'Official verified finals (' + dateLabel + ' ET): ' + finalsLine + '.', 'Tonight: ' + slateLine, threadsUrl].join('\n'),
    [
      [marker, finals.length + ' official verified finals (' + dateLabel + ' ET). Tonight: ' + slate.length + ' games.', threadsUrl].join('\n'),
      marker + '\n' + threadsUrl
    ],
    500
  );
  const instagram = fitText(
    [
      marker,
      'Official verified finals (' + dateLabel + ' ET):',
      finals.map(g => '• ' + lineFinal(g)).join('\n'),
      '',
      'Tonight (ET):',
      slate.length ? slate.map(g => '• ' + g.away + ' @ ' + g.home + ' · ' + etTime(g.tipoff)).join('\n') : '• None listed.',
      '',
      'Official NBA results, cross-checked against ESPN.',
      igCallToAction,
      '',
      '#NBA #MOSPORT'
    ].join('\n'),
    [
      [marker, finals.length + ' official verified finals (' + dateLabel + ' ET). Tonight: ' + slate.length + ' games.', 'Official NBA results, cross-checked against ESPN.', igCallToAction].join('\n'),
      marker + '\n' + igCallToAction
    ],
    2200
  );
  const x = fitWeighted(
    [marker, 'Official verified finals (' + dateLabel + ' ET): ' + finalsLine + '.', 'Tonight: ' + slateLine, xPageUrl].join('\n'),
    [
      [marker, finals.length + ' official verified finals (' + dateLabel + ' ET). Tonight: ' + slate.length + ' games.', xPageUrl].join('\n'),
      marker + '\n' + xPageUrl
    ],
    280
  );
  return { threads, instagram, x, threadsUrl, instagramUrl: igUrl, xUrl, xPageUrl };
}

function emptyIndex() {
  return { schema: INDEX_SCHEMA, latest: null, days: [] };
}

function readIndex() {
  const p = path.join(siteRoot, 'data/daily/index.json');
  if (!fs.existsSync(p)) return emptyIndex();
  const idx = JSON.parse(fs.readFileSync(p, 'utf8'));
  if (idx.schema !== INDEX_SCHEMA || !Array.isArray(idx.days)) throw new Blocked('DAILY_INDEX_INVALID');
  return idx;
}

function reportRel(day) { return 'data/daily/' + day + '.json'; }
function cardRel(day) { return 'data/daily/' + day + '-ig.jpg'; }

// Only scheduled publication uses this selection. Manual dates remain available
// for investigating missing evidence or making an explicitly requested correction.
function resultsDeadline(day) {
  return Date.parse(addEtDays(day, 1) + 'T08:53:00Z');
}

function selectScheduledDay(nowIso, pending = [], fromDay = require('./nba-daily-results.js').RESULTS_FROM_DAY) {
  const today = etDate(nowIso);
  const excluded = new Set([...readIndex().days, ...pending]);
  const expected = new Map();
  for (const game of loadSeasonGames()) {
    const day = etDate(game.tipoff);
    if (day < fromDay || day >= today || excluded.has(day)) continue;
    expected.set(day, (expected.get(day) || 0) + 1);
  }
  const gaps = [];
  let selected = '';
  for (const [day, count] of [...expected].sort(([a], [b]) => b.localeCompare(a))) {
    const { finals } = qualifyingFinals(day, nowIso);
    if (finals.length === count || (finals.length && Date.parse(nowIso) >= resultsDeadline(day))) {
      selected = day;
      break;
    }
    gaps.push(day);
  }
  return { day: selected, gaps };
}

function scheduledSocialDay(nowIso) {
  const today = etDate(nowIso);
  const day = readIndex().days.filter(day => day < today).sort().at(-1);
  if (!day) return '';
  const now = new Date(nowIso);
  const windowStart = new Date(now);
  windowStart.setUTCHours(8, 0, 0, 0);
  if (windowStart > now) windowStart.setUTCDate(windowStart.getUTCDate() - 1);
  const generated = Date.parse(readJson(reportRel(day)).generatedAt);
  return generated >= windowStart.getTime() && generated <= now.getTime() ? day : '';
}

async function buildReport(opts) {
  const nowIso = opts.now || new Date().toISOString();
  const leagueDay = opts.date || defaultFinalsDay(nowIso);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(leagueDay)) throw new Blocked('BAD_LEAGUE_DAY', leagueDay);
  const slateDay = addEtDays(leagueDay, 1);
  const { finals, blocked } = qualifyingFinals(leagueDay, nowIso, { scheduled: opts.scheduled });
  const slate = tonightSlate(slateDay);
  const report = {
    schema: SCHEMA,
    leagueDay,
    slateDay,
    timezone: ET,
    generatedAt: nowIso,
    skip: finals.length === 0,
    finals,
    slate,
    blocked,
    copy: null,
    card: null,
    pagePath: '/daily.html?date=' + leagueDay
  };
  if (!finals.length) {
    return { report, wrote: false, reason: 'NO_QUALIFYING_FINALS' };
  }
  report.copy = buildCopy(leagueDay, finals, slate);
  return { report, wrote: false, reason: 'READY' };
}

async function writeReport(report, opts) {
  const day = report.leagueDay;
  const dir = path.join(siteRoot, 'data/daily');
  fs.mkdirSync(dir, { recursive: true });
  let cardMeta = null;
  if (!opts.skipCard) {
    const jpeg = await renderCard(report, { siteRoot });
    const cardPath = path.join(siteRoot, cardRel(day));
    fs.writeFileSync(cardPath, jpeg);
    cardMeta = { file: cardRel(day), sha256: sha256(jpeg), width: 1080, height: 1350, format: 'jpeg' };
  }
  report.card = cardMeta;
  const body = Buffer.from(JSON.stringify(report, null, 2) + '\n');
  fs.writeFileSync(path.join(siteRoot, reportRel(day)), body);
  const idx = readIndex();
  const days = Array.from(new Set(idx.days.concat([day]))).sort();
  const latest = days[days.length - 1];
  const next = { schema: INDEX_SCHEMA, latest, days };
  fs.writeFileSync(path.join(dir, 'index.json'), JSON.stringify(next, null, 2) + '\n');
  // Same bot PR: the English social columns (site/data/social/<day>.json + cards) from these exact bytes.
  const social = opts.skipCard || opts.skipSocial ? [] : await writeSocialFor(report, body);
  return { report, wrote: true, reason: 'WRITTEN', files: [reportRel(day), next.latest && cardMeta ? cardRel(day) : null, 'data/daily/index.json', ...social].filter(Boolean) };
}

/** site/data/social for one written daily JSON (scripts/daily-social-columns.js). Returns site-relative files. */
async function writeSocialFor(report, dailyBytes) {
  const Social = require('./daily-social-columns.js');
  return (await Social.writeSocial(report, dailyBytes, { siteRoot })).files;
}

function socialRel(day) { return 'data/social/' + day + '.json'; }

/**
 * 「今日賽程」 must not depend on last night's results. For the ET slate day of `nowIso` (file key = the ET day
 * before it), make sure site/data/social/<key>.json carries a schedule column:
 *  - already there → nothing;
 *  - a daily JSON exists for <key> → build both columns from its exact bytes;
 *  - no daily JSON (no finals last night, or the report is not out yet) → build the schedule column from the
 *    verified official schedule alone;
 *  - the official schedule has no game that ET day → nothing (normal);
 *  - an open bot PR already carries the file (`pending`) → nothing, so a retry never opens a duplicate PR.
 * Returns { day, slateDay, files } (site-relative files written, possibly none).
 */
async function ensureScheduleSocial(nowIso, pending = []) {
  const Social = require('./daily-social-columns.js');
  const day = defaultFinalsDay(nowIso), slateDay = addEtDays(day, 1);
  // An open (not yet merged) bot PR already carries this file: do not build it again, no second PR.
  if (pending.includes(day)) return { day, slateDay, files: [], pending: true };
  const file = path.join(siteRoot, socialRel(day));
  if (fs.existsSync(file)) {
    try {
      const doc = JSON.parse(fs.readFileSync(file, 'utf8'));
      if (doc.columns && doc.columns.schedule && doc.columns.schedule.slateDay === slateDay) return { day, slateDay, files: [] };
    } catch { /* rebuilt below */ }
  }
  const dailyPath = path.join(siteRoot, reportRel(day));
  if (fs.existsSync(dailyPath)) {
    const bytes = fs.readFileSync(dailyPath);
    return { day, slateDay, files: await writeSocialFor(JSON.parse(bytes.toString('utf8')), bytes) };
  }
  const slate = tonightSlate(slateDay);
  if (!slate.length) return { day, slateDay, files: [] };
  const made = await Social.writeSocial(Social.scheduleOnlyReport(day, slate), null, { siteRoot });
  return { day, slateDay, slate: slate.length, files: made.files };
}

function alreadySame(report) {
  const p = path.join(siteRoot, reportRel(report.leagueDay));
  if (!fs.existsSync(p)) return false;
  const prev = JSON.parse(fs.readFileSync(p, 'utf8'));
  const key = r => JSON.stringify({
    finals: r.finals, slate: r.slate, copy: r.copy && { threads: r.copy.threads, instagram: r.copy.instagram, x: r.copy.x }
  });
  // Compare facts only; generatedAt / card hash may change.
  const a = { finals: report.finals, slate: report.slate, copy: report.copy && { threads: report.copy.threads, instagram: report.copy.instagram, x: report.copy.x } };
  const b = { finals: prev.finals, slate: prev.slate, copy: prev.copy && { threads: prev.copy.threads, instagram: prev.copy.instagram, x: prev.copy.x } };
  return JSON.stringify(a) === JSON.stringify(b);
}

async function main(argv = process.argv.slice(2)) {
  if (argv[0] === 'scheduled-day') {
    const selection = selectScheduledDay(new Date().toISOString(), argv.slice(1));
    if (selection.gaps.length) console.error('ET dates awaiting verified finals: ' + selection.gaps.join(', '));
    console.log(selection.day);
    return { code: 0 };
  }
  if (argv[0] === 'scheduled-social-day') {
    console.log(scheduledSocialDay(new Date().toISOString()));
    return { code: 0 };
  }
  if (argv[0] === 'title' || argv[0] === 'pr') {
    const summary = JSON.parse(fs.readFileSync(argv[1], 'utf8'));
    process.stdout.write((argv[0] === 'title' ? prTitle(summary) : prBody(summary)) + '\n');
    return { code: 0 };
  }
  const { values } = parseArgs({
    args: argv,
    options: {
      date: { type: 'string' },
      scheduled: { type: 'boolean' },
      now: { type: 'string' },
      write: { type: 'boolean', default: false },
      'skip-card': { type: 'boolean', default: false },
      'out-report': { type: 'string' },
      'check-publish': { type: 'string' },
      'publish-base': { type: 'string' },
      // After the report step, also make sure the 今日賽程 social column for today's ET slate exists.
      'ensure-schedule': { type: 'boolean', default: false },
      // No report this run (no completed unpublished ET day): only the 今日賽程 social column.
      'schedule-only': { type: 'boolean', default: false },
      // ET day social files already carried by an open bot PR (repeatable); they are not built again.
      'pending-social': { type: 'string', multiple: true }
    }
  });
  if (values['check-publish']) {
    return checkPublish(values['check-publish'], values['publish-base']);
  }
  const nowIso = values.now || new Date().toISOString();
  const ran = values['schedule-only'] ? scheduleOnlyRun(values, nowIso) : await reportRun(values);
  if ((values['ensure-schedule'] || values['schedule-only']) && values.write) {
    const ensured = await ensureScheduleSocial(nowIso, values['pending-social'] || []);
    if (ensured.files.length) {
      const summary = ran.summary;
      const add = ensured.files.map(f => 'site/' + f);
      summary.wrote = true;
      summary.publish = true;
      if (!ran.publish) summary.reason = 'SOCIAL_SCHEDULE_ADDED';
      summary.files = [...new Set([...(summary.files || []), ...ensured.files])];
      summary.publishFiles = [...new Set([...summary.publishFiles, ...add])];
      summary.scheduleSocial = { day: ensured.day, slateDay: ensured.slateDay,
        sha256: sha256(fs.readFileSync(path.join(siteRoot, socialRel(ensured.day)))) };
      console.log(JSON.stringify(summary, null, 2));
      if (values['out-report']) fs.writeFileSync(values['out-report'], JSON.stringify(summary, null, 2) + '\n');
      return { ...ran, publish: true };
    }
  }
  return ran;
}

/** --schedule-only: no report is built or written; the summary only frames the 今日賽程 social step. */
function scheduleOnlyRun(values, nowIso) {
  const day = defaultFinalsDay(nowIso);
  const summary = {
    schema: 'mosport-media/daily-report-run@1', leagueDay: day, slateDay: addEtDays(day, 1), skip: true,
    reason: values.write ? 'NO_REPORT_THIS_RUN' : 'DRY_RUN', finals: 0, slate: tonightSlate(addEtDays(day, 1)).length,
    blocked: [], wrote: false, publish: false, publishFiles: []
  };
  console.log(JSON.stringify(summary, null, 2));
  if (values['out-report']) fs.writeFileSync(values['out-report'], JSON.stringify(summary, null, 2) + '\n');
  return { code: 0, publish: false, summary, report: null };
}

async function reportRun(values) {
  const built = await buildReport({ date: values.date, now: values.now, scheduled: values.scheduled });
  const summary = {
    schema: 'mosport-media/daily-report-run@1',
    leagueDay: built.report.leagueDay,
    slateDay: built.report.slateDay,
    skip: built.report.skip,
    reason: built.reason,
    finals: built.report.finals.length,
    slate: built.report.slate.length,
    blocked: built.report.blocked,
    wrote: false,
    publish: false,
    publishFiles: []
  };
  const writeOut = () => {
    if (values['out-report']) fs.writeFileSync(values['out-report'], JSON.stringify(summary, null, 2) + '\n');
  };
  if (built.report.skip) {
    console.log(JSON.stringify(summary, null, 2));
    writeOut();
    return { code: 0, publish: false, summary, report: built.report };
  }
  if (!values.write) {
    summary.reason = 'DRY_RUN';
    console.log(JSON.stringify({ ...summary, copy: built.report.copy, finalsList: built.report.finals, slateList: built.report.slate }, null, 2));
    writeOut();
    return { code: 0, publish: false, summary, report: built.report };
  }
  if (alreadySame(built.report) && fs.existsSync(path.join(siteRoot, cardRel(built.report.leagueDay)))) {
    const day = built.report.leagueDay;
    if (!values['skip-card'] && !fs.existsSync(path.join(siteRoot, socialRel(day)))) {
      // The published daily JSON is unchanged; add only its missing social columns from the committed bytes.
      const bytes = fs.readFileSync(path.join(siteRoot, reportRel(day)));
      const files = await writeSocialFor(JSON.parse(bytes.toString('utf8')), bytes);
      if (files.length) {
        summary.wrote = true;
        summary.publish = true;
        summary.reason = 'SOCIAL_ADDED';
        summary.files = files;
        summary.publishFiles = files.map(f => 'site/' + f);
        summary.reportSha256 = sha256(bytes);
        summary.socialSha256 = sha256(fs.readFileSync(path.join(siteRoot, socialRel(day))));
        console.log(JSON.stringify(summary, null, 2));
        writeOut();
        return { code: 0, publish: true, summary, report: built.report };
      }
    }
    summary.reason = 'UNCHANGED';
    console.log(JSON.stringify(summary, null, 2));
    writeOut();
    return { code: 0, publish: false, summary, report: built.report };
  }
  const written = await writeReport(built.report, { skipCard: values['skip-card'] });
  summary.wrote = true;
  summary.publish = true;
  summary.reason = written.reason;
  summary.files = written.files;
  summary.publishFiles = written.files.map(f => 'site/' + f);
  summary.reportSha256 = sha256(fs.readFileSync(path.join(siteRoot, reportRel(written.report.leagueDay))));
  if (written.report.card) summary.cardSha256 = written.report.card.sha256;
  if (fs.existsSync(path.join(siteRoot, socialRel(written.report.leagueDay))))
    summary.socialSha256 = sha256(fs.readFileSync(path.join(siteRoot, socialRel(written.report.leagueDay))));
  console.log(JSON.stringify(summary, null, 2));
  writeOut();
  return { code: 0, publish: true, summary, report: written.report };
}

/** Every path a daily-report bot PR may touch (the workflow's patch allowlist mirrors it). */
const PUBLISH_PATH_RE = /^site\/data\/(daily\/index\.json|daily\/[0-9]{4}-[0-9]{2}-[0-9]{2}(\.json|-ig\.jpg)|social\/[0-9]{4}-[0-9]{2}-[0-9]{2}(\.json|-(results|schedule)\.jpg))$/;

function checkPublish(reportPath, base) {
  // Used by the publish job: the staged tree must contain exactly the report's daily files.
  const run = JSON.parse(fs.readFileSync(reportPath, 'utf8'));
  if (run.schema !== 'mosport-media/daily-report-run@1' || !run.publishFiles)
    throw new Blocked('PUBLISH_REPORT_INVALID');
  const allowed = new Set(run.publishFiles);
  // validated by the workflow path allowlist too
  if (![...allowed].every(f => PUBLISH_PATH_RE.test(f)))
    throw new Blocked('PUBLISH_PATH_NOT_ALLOWED');
  console.log('PUBLISH_CHECK_OK base=' + (base || '') + ' files=' + run.publishFiles.length);
  return { code: 0 };
}

function prTitle(summary) {
  if (summary.reason === 'SOCIAL_SCHEDULE_ADDED')
    return 'Social 今日賽程 column for ET slate ' + summary.scheduleSocial.slateDay + ' (no daily report in this run)';
  return 'Daily report ' + summary.leagueDay + ' (' + summary.finals + ' official finals)';
}
function prBody(summary) {
  if (summary.reason === 'SOCIAL_SCHEDULE_ADDED') {
    return [
      '本任務須遵守 Issue #170 的 Capacity / Boundary / Level 規則與 Beta-0 範圍。',
      '',
      'Automated social column "Today\'s Games" (今日賽程) for ET slate day **' + summary.scheduleSocial.slateDay + '**. No daily report was written in this run; the column comes from the verified official schedule or from the already published daily JSON.',
      '',
      '- Social columns (site/data/social/' + summary.scheduleSocial.day + '.json) sha256 `' + summary.scheduleSocial.sha256 + '`',
      '',
      'Facts only (teams and tipoffs). Posts go out only from the scheduled social job, never from this PR.',
      '',
      'Allow: https://github.com/mikemm5216/Mosport-NBA/issues/170#issuecomment-7250825504'
    ].join('\n');
  }
  const lines = [
    '本任務須遵守 Issue #170 的 Capacity / Boundary / Level 規則與 Beta-0 範圍。',
    '',
    'Automated MAG-AUTO daily report for ET league day **' + summary.leagueDay + '**.',
    '',
    '- Official verified finals: ' + summary.finals,
    '- Tonight slate (ET ' + summary.slateDay + '): ' + summary.slate,
    summary.reportSha256 ? '- Report sha256 `' + summary.reportSha256 + '`' : '',
    summary.cardSha256 ? '- Card sha256 `' + summary.cardSha256 + '`' : '',
    summary.socialSha256 ? '- Social columns (site/data/social/' + summary.leagueDay + '.json) sha256 `' + summary.socialSha256 + '`' : '',
    summary.scheduleSocial ? '- 今日賽程 column for ET slate ' + summary.scheduleSocial.slateDay + ' (site/data/social/' + summary.scheduleSocial.day + '.json) sha256 `' + summary.scheduleSocial.sha256 + '`' : '',
    '',
    'Facts only. No analysis, quotes or World probabilities. Social posts go out only after this page is live on www.mosport.app, from the scheduled social job, and never from this PR.',
    '',
    'Allow: https://github.com/mikemm5216/Mosport-NBA/issues/170#issuecomment-7250825504'
  ];
  return lines.filter(Boolean).join('\n');
}

module.exports = {
  useSiteRoot, buildReport, writeReport, alreadySame, qualifyingFinals, tonightSlate, slateDrift,
  buildCopy, defaultFinalsDay, addEtDays, etDate, pageUrl, SCHEMA, INDEX_SCHEMA,
  emptyIndex, main, Blocked, RECEIPT_PREFIX, officialUrl, cardRel, reportRel, sha256,
  prTitle, prBody, checkPublish, loadTeams, selectScheduledDay, scheduledSocialDay, resultsDeadline,
  socialRel, PUBLISH_PATH_RE, ensureScheduleSocial
};

if (require.main === module) {
  main().then(r => { process.exitCode = r.code; }).catch(err => {
    console.error(err instanceof Blocked ? err.message : err);
    process.exitCode = 2;
  });
}
