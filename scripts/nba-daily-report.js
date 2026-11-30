/* Daily English fact report for the public Magazine (Issue #170, 2026-11-29 L2).
 *
 * Once a day, after the results window, build a report of MAG-AUTO two-source
 * verified finals for one ET league day plus that night's slate. The reader report also includes
 * direction-only research settlements. Social copy carries verified facts. No qualifying finals → no report.
 * Default is no-write (dry run). --write updates site/data/daily only.
 * Nothing here commits, pushes, merges, deploys or posts to social platforms.
 */
'use strict';
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const { parseArgs } = require('node:util');
const { renderCard } = require('./render-daily-card.js');
const { publicText } = require('./nba-analysis.js');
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
      'Facts only, from official NBA and ESPN agreement. ' + igUrl,
      '',
      '#NBA #MOSPORT'
    ].join('\n'),
    [
      [marker, finals.length + ' official verified finals (' + dateLabel + ' ET). Tonight: ' + slate.length + ' games.', igUrl].join('\n'),
      marker + '\n' + igUrl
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

function settlementFor(finals) {
  const tally = { HIT: 0, MISS: 0, ABSTAIN: 0, NO_PREGAME_PREDICTION: 0, MISSING: 0 };
  const games = finals.map(({ nbaGameId, away, home }) => {
    const row = { nbaGameId, away, home, rule: null, pick: null, winner: null, status: null, lockedAt: null };
    const missing = reason => {
      tally.MISSING++;
      return { ...row, missing: reason };
    };
    let analysis;
    try {
      analysis = readJson('data/analysis/' + nbaGameId + '.json');
    } catch (err) {
      if (err.code === 'ENOENT') return missing('ANALYSIS_MISSING');
      throw err;
    }
    if (analysis?.schema !== 'mosport-b/public-analysis@1' ||
        analysis.nbaGameId !== nbaGameId || analysis.away !== away || analysis.home !== home)
      return missing('ANALYSIS_INVALID');

    const prediction = analysis.pregame?.researchPrediction;
    const rule = prediction?.rule ?? null;
    const lockedAt = prediction?.lockedAt ?? null;
    const pick = prediction?.pick ?? null;
    const teams = [away, home];
    if (prediction && (rule !== 'season-record@1' || !publicText(rule) || !publicText(lockedAt) ||
        !Number.isFinite(Date.parse(lockedAt)) || (pick !== null && (!teams.includes(pick) || !publicText(pick)))))
      return missing('ANALYSIS_INVALID');

    Object.assign(row, { rule, pick, lockedAt });
    const check = analysis.postgame?.predictionCheck;
    if (!check) return missing('CHECK_MISSING');
    const { status, winner } = check;
    if (!Object.hasOwn(tally, status) || status === 'MISSING' || !publicText(status) ||
        !teams.includes(winner) || !publicText(winner) || check.pick !== pick ||
        (prediction ? status === 'NO_PREGAME_PREDICTION' || (status === 'ABSTAIN') !== (pick === null)
          : status !== 'NO_PREGAME_PREDICTION'))
      return missing('CHECK_INVALID');

    tally[status]++;
    return { ...row, winner, status };
  });
  return { tally, games };
}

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
    settlement: settlementFor(finals),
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
  return { report, wrote: true, reason: 'WRITTEN', files: [reportRel(day), next.latest && cardMeta ? cardRel(day) : null, 'data/daily/index.json'].filter(Boolean) };
}

function alreadySame(report) {
  const p = path.join(siteRoot, reportRel(report.leagueDay));
  if (!fs.existsSync(p)) return false;
  const prev = JSON.parse(fs.readFileSync(p, 'utf8'));
  // Ignore generatedAt and card hash when checking for a meaningful change.
  // An otherwise unchanged legacy report stays published as issued. Reports
  // that already carry settlement can refresh when their stored checks arrive.
  const includeSettlement = Object.hasOwn(prev, 'settlement');
  const key = r => JSON.stringify({
    finals: r.finals, settlement: includeSettlement ? r.settlement : undefined, slate: r.slate,
    copy: r.copy && { threads: r.copy.threads, instagram: r.copy.instagram, x: r.copy.x }
  });
  return key(report) === key(prev);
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
      'publish-base': { type: 'string' }
    }
  });
  if (values['check-publish']) {
    return checkPublish(values['check-publish'], values['publish-base']);
  }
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
    console.log(JSON.stringify({ ...summary, copy: built.report.copy, settlement: built.report.settlement, finalsList: built.report.finals, slateList: built.report.slate }, null, 2));
    writeOut();
    return { code: 0, publish: false, summary, report: built.report };
  }
  if (alreadySame(built.report) && fs.existsSync(path.join(siteRoot, cardRel(built.report.leagueDay)))) {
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
  console.log(JSON.stringify(summary, null, 2));
  writeOut();
  return { code: 0, publish: true, summary, report: written.report };
}

function checkPublish(reportPath, base) {
  // Used by the publish job: the staged tree must contain exactly the report's daily files.
  const run = JSON.parse(fs.readFileSync(reportPath, 'utf8'));
  if (run.schema !== 'mosport-media/daily-report-run@1' || !run.publishFiles)
    throw new Blocked('PUBLISH_REPORT_INVALID');
  const allowed = new Set(run.publishFiles);
  // validated by the workflow path allowlist too
  if (![...allowed].every(f => /^site\/data\/daily\/[0-9]{4}-[0-9]{2}-[0-9]{2}(\.json|-ig\.jpg)$/.test(f) || f === 'site/data/daily/index.json'))
    throw new Blocked('PUBLISH_PATH_NOT_ALLOWED');
  console.log('PUBLISH_CHECK_OK base=' + (base || '') + ' files=' + run.publishFiles.length);
  return { code: 0 };
}

function prTitle(summary) {
  return 'Daily report ' + summary.leagueDay + ' (' + summary.finals + ' official finals)';
}
function prBody(summary) {
  const lines = [
    '本任務須遵守 Issue #170 的 Capacity / Boundary / Level 規則與 Beta-0 範圍。',
    '',
    'Automated MAG-AUTO daily report for ET league day **' + summary.leagueDay + '**.',
    '',
    '- Official verified finals: ' + summary.finals,
    '- Tonight slate (ET ' + summary.slateDay + '): ' + summary.slate,
    summary.reportSha256 ? '- Report sha256 `' + summary.reportSha256 + '`' : '',
    summary.cardSha256 ? '- Card sha256 `' + summary.cardSha256 + '`' : '',
    '',
    'The site report includes direction-only research settlement with counts and without percentages or probabilities. Social copy remains fact-only. Social posts go out only after this page is live on www.mosport.app, from the scheduled social job, and never from this PR.',
    '',
    'Allow: https://github.com/mikemm5216/Mosport-NBA/issues/170#issuecomment-7250825504'
  ];
  return lines.filter(Boolean).join('\n');
}

module.exports = {
  useSiteRoot, buildReport, writeReport, alreadySame, qualifyingFinals, tonightSlate,
  buildCopy, settlementFor, defaultFinalsDay, addEtDays, etDate, pageUrl, SCHEMA, INDEX_SCHEMA,
  emptyIndex, main, Blocked, RECEIPT_PREFIX, officialUrl, cardRel, reportRel, sha256,
  prTitle, prBody, checkPublish, selectScheduledDay, scheduledSocialDay, resultsDeadline
};

if (require.main === module) {
  main().then(r => { process.exitCode = r.code; }).catch(err => {
    console.error(err instanceof Blocked ? err.message : err);
    process.exitCode = 2;
  });
}
