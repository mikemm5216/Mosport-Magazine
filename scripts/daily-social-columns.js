/* Daily social columns "Today's Games" (今日賽程) and "Last Night's Results" (昨日賽果) (Founder 2026-12-02,
 * Magazine #35 comment 7333067200; "X還是手動但是內容要跟其他兩個一樣"). Contract: docs/contracts/DAILY_SOCIAL_V1.md.
 *
 * Language: English (Founder L2, NBA #170 comment 7250825504 「語言: 英文」; Founder 2026-12-03 11:08). Every
 * document this generator writes carries `lang: "en"`: English titles, markers, team names, text and cards;
 * tipoffs are still stated in Taipei time. A file without `lang` is a zh-TW file written before that change;
 * it is history, is never regenerated, and is still verified against the zh-TW wording kept below (LANGS).
 *
 * One verified `mosport-media/daily-report@1` JSON → one public file
 *   site/data/social/<leagueDay>.json   (schema mosport-media/daily-social@1)
 * plus one Design D card per column (site/data/social/<leagueDay>-results.jpg / -schedule.jpg).
 *
 * Each column has ONE `text`, recomputable from the source. Up to ET 2026-12-04 Threads, the Instagram caption and
 * the manual X draft use it byte for byte. From ET 2026-12-05 each platform is sent its own copy, built when the
 * post goes out (previewPlatformCopy); `text` is then the plain-text baseline, not the text that is sent, and the
 * file's `posting` line says which of the two applies (postingStatement). If the text would pass X's 280 weighted
 * limit the build fails with X_TOO_LONG instead of switching wording.
 *
 * Facts only: team names, final scores, tipoffs, counts, the link. Never the daily report's `copy.*`.
 * Reuses daily-social-d.js (Design D cards, team names, FORBIDDEN_TERMS) and x-text.js (weightedLength). No analysis, no picks, no
 * focus games (those come only from MOSPORT-A, NBA #200/#201; not wired here). Missing data removes
 * the whole column: no finals → no 「昨日賽果」, no slate → no 「今日賽程」, neither → no file.
 * 「今日賽程」 does not depend on last night's results: with no daily report for the ET day, the file is built
 * from the verified official schedule alone (source.kind "official-schedule", schedule column only).
 * Never posts, never reads social secrets, never deploys.
 *
 *   node scripts/daily-social-columns.js --input site/data/daily/2026-12-01.json --out <dir>   (preview, outside site/)
 *   node scripts/daily-social-columns.js --input site/data/daily/2026-12-01.json --write        (site/data/social)
 */
'use strict';
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const { parseArgs } = require('node:util');
const D = require('./daily-social-d.js');
const Report = require('./nba-daily-report.js');
const { weightedLength } = require('./x-text.js');

const SCHEMA = 'mosport-media/daily-social@1';
const SITE = 'https://www.mosport.app';
const LINK = 'www.mosport.app';
const HASHTAGS = '#NBA #MOSPORT';
const X_LIMIT = D.X_LIMIT, THREADS_LIMIT = D.THREADS_LIMIT, IG_LIMIT = D.IG_LIMIT;
const COLUMNS = ['schedule', 'results'];
/* Wording per document language. `en` is what the generator writes; `zh-TW` only verifies files written
 * before 2026-12-03 (they have no `lang` field). */
const LANG = 'en', LEGACY_LANG = 'zh-TW';
const LANGS = {
  en: { titles: { schedule: "Today's Games", results: "Last Night's Results" }, tz: { schedule: 'Taipei', results: 'ET' } },
  'zh-TW': { titles: { schedule: '今日賽程', results: '昨日賽果' }, tz: { schedule: '台北', results: '美東' } }
};
const TITLES = LANGS[LANG].titles;
function wording(lang) {
  const w = LANGS[lang === undefined ? LANG : lang];
  if (!w) throw new Blocked('BAD_LANG', String(lang));
  return w;
}
/** The language of a stored document: `lang` when present, zh-TW for the files written before it existed. */
function docLang(doc) { return doc && doc.lang !== undefined ? doc.lang : LEGACY_LANG; }
/** Target posting times (Asia/Taipei). Documentation only: the workflow slot decides when anything runs
 * (「今日賽程」 has a primary cron at 06:15 Taipei and a backup at 06:40, before the 07:00 target; a monitor checks at 07:00). */
const TARGET_TAIPEI = { schedule: '07:00', results: '17:30' };
/** At most this many score lines in the 「昨日賽果」 text; the card carries every final. */
const RESULT_LINES = 3;
/** Column cards with more rows than this use the compact layout (one row per game, sized to the number of games). */
const DENSE_FROM = 8;
const DAY_RE = /^\d{4}-\d{2}-\d{2}$/;
const HEX64 = /^[0-9a-f]{64}$/;
/* Either language's marker. A typographic apostrophe (’) is accepted when parsing, because a platform may
 * return one for the straight apostrophe that was posted; parseMarker() gives back the canonical marker. */
const MARKER_RE = /MOSPORT (今日賽程|昨日賽果|Today['’]s Games|Last Night['’]s Results) · (台北|美東|Taipei|ET) (\d{4}-\d{2}-\d{2})/;
const sha256 = b => crypto.createHash('sha256').update(b).digest('hex');
const { Blocked } = D;

function socialRel(day) { return 'data/social/' + day + '.json'; }
function imageRel(day, column) { return 'data/social/' + day + '-' + column + '.jpg'; }
function publicUrl(rel) { return SITE + '/' + rel; }

/** "MOSPORT Today's Games · Taipei 2026-12-04" / "MOSPORT Last Night's Results · ET 2026-12-02"
 * (zh-TW history: 「MOSPORT 今日賽程 · 台北 2026-12-03」 / 「MOSPORT 昨日賽果 · 美東 2026-12-01」). */
function columnMarker(column, day, lang) {
  const w = wording(lang);
  if (!w.titles[column] || !DAY_RE.test(day || '')) throw new Blocked('BAD_MARKER', column + ' ' + day);
  return 'MOSPORT ' + w.titles[column] + ' · ' + w.tz[column] + ' ' + day;
}
/** Parse a post's first column marker → { column, day, marker, lang } or null. `marker` is the canonical
 * marker of that language; a title in one language with the other language's zone label is not a marker. */
function parseMarker(text) {
  const m = MARKER_RE.exec(text || '');
  if (!m) return null;
  const title = m[1].replace(/’/g, "'");
  for (const lang of Object.keys(LANGS)) {
    for (const column of COLUMNS) {
      if (LANGS[lang].titles[column] === title && LANGS[lang].tz[column] === m[2])
        return { column, day: m[3], marker: columnMarker(column, m[3], lang), lang };
    }
  }
  return null;
}

/** X counts a bare www.* domain as a 23-weight link once it auto-links; budget for that as well. */
function xAutolinkLength(text) {
  return weightedLength(String(text).replace(/(^|\s)(www\.[^\s]+)/g, (_, pre, host) => pre + 'https://' + host));
}

/* ---------- shared text ---------- */
const plural = (n, one, many) => n + ' ' + (n === 1 ? one : many);
function resultsText(facts, lang) {
  wording(lang);
  const shown = facts.finals.slice(0, RESULT_LINES);
  const rest = facts.finals.length - shown.length;
  if (lang === undefined || lang === 'en') return [
    columnMarker('results', facts.leagueDay, 'en'),
    'ET ' + D.mdEn(facts.leagueDay) + ': ' + plural(facts.finals.length, 'final', 'finals') + ' (' + D.SOURCE_EN + ')',
    ...shown.map(g => D.scoreLineIn(g, 'en')),
    ...(rest > 0 ? [plural(rest, 'more final', 'more finals') + ' on the card'] : []),
    LINK,
    HASHTAGS
  ].join('\n');
  return [
    columnMarker('results', facts.leagueDay, lang),
    '美東 ' + D.md(facts.leagueDay) + ' 共 ' + facts.finals.length + ' 場終場（' + D.SOURCE_ZH + '）',
    ...shown.map(D.scoreLine),
    ...(rest > 0 ? ['其餘 ' + rest + ' 場比分見圖'] : []),
    LINK,
    HASHTAGS
  ].join('\n');
}
/* Posted around 07:00 Taipei, i.e. the Taiwan morning of the ET evening games: no "tonight" / 「今晚」, dates
 * are explicit and the first tipoff is stated in Taipei time. */
function scheduleText(facts, lang) {
  wording(lang);
  const first = D.firstTip(facts);
  if (lang === undefined || lang === 'en') return [
    columnMarker('schedule', first.day, 'en'),
    'ET ' + D.mdEn(facts.slateDay) + ': ' + plural(facts.slate.length, 'game', 'games') + ' (' + D.SLATE_SOURCE_EN + ')',
    'First tipoff ' + D.mdEn(first.day) + ' ' + first.time + ' Taipei time',
    'Full schedule on the card (Taipei time, away left, home right)',
    LINK,
    HASHTAGS
  ].join('\n');
  return [
    columnMarker('schedule', first.day, lang),
    '美東 ' + D.md(facts.slateDay) + ' 共 ' + facts.slate.length + ' 場（' + D.SLATE_SOURCE_ZH + '）',
    '台灣時間 ' + D.md(first.day) + ' ' + first.time + ' 首場開打',
    '完整賽程見圖（台灣時間，左客右主）',
    LINK,
    HASHTAGS
  ].join('\n');
}

/** Every limit is checked on the one shared text. Any failure blocks the build; nothing is rewritten. */
function measure(column, text) {
  const counts = {
    x_weighted_length: weightedLength(text),
    x_weighted_length_autolink: xAutolinkLength(text),
    threads_length: text.length,
    threads_code_points: [...text].length,
    ig_length: text.length
  };
  if (counts.x_weighted_length > X_LIMIT || counts.x_weighted_length_autolink > X_LIMIT)
    throw new Blocked('X_TOO_LONG', column + ' ' + counts.x_weighted_length + '/' + counts.x_weighted_length_autolink);
  if (counts.threads_length > THREADS_LIMIT || counts.threads_code_points > THREADS_LIMIT) throw new Blocked('THREADS_TOO_LONG', column);
  if (counts.ig_length > IG_LIMIT) throw new Blocked('IG_TOO_LONG', column);
  const hits = D.forbiddenHits(text);
  if (hits.length) throw new Blocked('FORBIDDEN_WORDING', column + ' ' + hits.join(','));
  if (!text.includes(LINK)) throw new Blocked('LINK_MISSING', column);
  return counts;
}

/** Validated facts (finals may be empty here; the column is then dropped). */
function columnFacts(report) {
  return D.factsFrom(report, { allowNoFinals: true });
}

/**
 * Pure text plan for the columns that have data, keyed by column. Each entry: column, title, marker,
 * taipeiDate, publishTargetTaipei, text, counts, games and card (for the renderer).
 */
function planColumns(report, lang = LANG) {
  const titles = wording(lang).titles;
  const facts = columnFacts(report);
  const out = {};
  if (facts.slate.length) {
    const first = D.firstTip(facts);
    const text = scheduleText(facts, lang);
    out.schedule = {
      column: 'schedule', title: titles.schedule, marker: columnMarker('schedule', first.day, lang),
      leagueDay: facts.leagueDay, slateDay: facts.slateDay, taipeiDate: first.day,
      firstTipoff: facts.slate.reduce((a, b) => (Date.parse(b.tipoff) < Date.parse(a.tipoff) ? b : a)).tipoff,
      publishTargetTaipei: first.day + 'T' + TARGET_TAIPEI.schedule + ':00+08:00',
      text, counts: measure('schedule', text), games: facts.slate.map(g => g.nbaGameId),
      card: { kind: 'slate', items: facts.slate }
    };
  }
  if (facts.finals.length) {
    // Posted after the daily report, i.e. on the Taipei calendar day after the ET league day.
    const taipeiDate = Report.addEtDays(facts.leagueDay, 1);
    const text = resultsText(facts, lang);
    out.results = {
      column: 'results', title: titles.results, marker: columnMarker('results', facts.leagueDay, lang),
      leagueDay: facts.leagueDay, taipeiDate,
      publishTargetTaipei: taipeiDate + 'T' + TARGET_TAIPEI.results + ':00+08:00',
      text, counts: measure('results', text), games: facts.finals.map(g => g.nbaGameId),
      card: { kind: 'results', items: facts.finals }
    };
  }
  return { facts, columns: out, lang };
}

/** The canonical per-column fingerprint the publisher hashes (text + the facts it states). */
function columnFacts4Hash(column, report) {
  if (column === 'results') return (report.finals || []).map(({ nbaGameId, away, home, awayScore, homeScore }) => [nbaGameId, away, home, awayScore, homeScore]);
  return (report.slate || []).map(({ nbaGameId, away, home, tipoff }) => [nbaGameId, away, home, tipoff]);
}
/** sha256 of that fingerprint, stored per column as `facts_sha256` (same value whichever source built the column). */
function factsSha(column, report) { return sha256(JSON.stringify(columnFacts4Hash(column, report))); }

/* Sources. A document is built either from the published daily report (both columns) or, when no daily
 * report exists for that ET day (no finals last night, or the report is not out yet), from the verified
 * official schedule alone (「今日賽程」 only). 「今日賽程」 never depends on last night's results. */
const KIND_DAILY = 'daily-report', KIND_SCHEDULE = 'official-schedule';
/** A report-shaped object carrying only the official slate (no finals): input for a schedule-only document. */
function scheduleOnlyReport(day, slate) {
  if (!DAY_RE.test(day || '')) throw new Blocked('BAD_LEAGUE_DAY', day);
  return { schema: Report.SCHEMA, leagueDay: day, slateDay: Report.addEtDays(day, 1), skip: true, finals: [],
    slate: (slate || []).map(({ nbaGameId, away, home, tipoff }) => ({ nbaGameId, away, home, tipoff })) };
}

/** First ET league day whose columns are posted in the per-platform copy (previewPlatformCopy). The publisher's
 *  cutover (nba-daily-social.js) reads this same value. */
const NEW_COPY_FROM = '2026-12-05';
/** First ET league day whose file states it. The file of 2026-12-05 was published with the earlier sentence before
 *  this statement existed; a published file is not rewritten, so it is the one new-copy day that still carries it. */
const POSTING_STATEMENT_FROM = '2026-12-06';
const POSTING_SHARED_TEXT = 'Threads, Instagram and the manual X draft use each column text byte for byte';
const POSTING_PLATFORM_COPY = 'Each platform is sent its own copy, built from the published data when the post goes out. ' +
  'The text a platform actually carries is the one its publisher receipt records (textSha256 of the sent text, ' +
  'readbackTextSha256, readbackRewrite), not column text. Column text is the plain-text baseline recomputable from the source';
/** What a file of ET league day `day` says about how its columns are posted. It describes; no gate recomputes it. */
function postingStatement(day) {
  return String(day) >= POSTING_STATEMENT_FROM ? POSTING_PLATFORM_COPY : POSTING_SHARED_TEXT;
}

/**
 * Assemble the public document. `images[column]` = { bytes, width, height } (JPEG) from the renderer.
 * `dailyBytes` are the exact bytes of site/data/daily/<day>.json.
 */
function buildDocument(report, dailyBytes, images, generatedAt) {
  const { columns } = planColumns(report);
  if (!Object.keys(columns).length) throw new Blocked('NO_COLUMNS', report && report.leagueDay);
  const day = report.leagueDay;
  const scheduleOnly = !dailyBytes;
  if (scheduleOnly && columns.results) throw new Blocked('RESULTS_NEED_DAILY_REPORT', day);
  const source = scheduleOnly
    ? { kind: KIND_SCHEDULE, slateDay: report.slateDay, sha256: factsSha('schedule', report) }
    : { kind: KIND_DAILY, path: Report.reportRel(day), sha256: sha256(dailyBytes) };
  const doc = {
    schema: SCHEMA,
    lang: LANG,
    day,
    dateBasis: 'day = ET league day before the slate (the daily report\'s leagueDay when one exists); each column states its own taipeiDate',
    generatedAt,
    source: scheduleOnly ? { ...source } : { ...source, url: publicUrl(source.path) },
    posting: postingStatement(day),
    columns: {}
  };
  for (const column of COLUMNS) {
    const c = columns[column];
    if (!c) continue;
    const img = images && images[column];
    if (!img || !Buffer.isBuffer(img.bytes)) throw new Blocked('IMAGE_MISSING', column);
    const rel = imageRel(day, column);
    const entry = {
      column, title: c.title, marker: c.marker, leagueDay: c.leagueDay,
      ...(c.slateDay ? { slateDay: c.slateDay, firstTipoff: c.firstTipoff } : {}),
      taipeiDate: c.taipeiDate, publishTargetTaipei: c.publishTargetTaipei,
      text: c.text, link: LINK,
      ...c.counts,
      games: c.games,
      facts_sha256: factsSha(column, report),
      image: { url: publicUrl(rel), file: rel, sha256: sha256(img.bytes), width: img.width, height: img.height, format: 'jpeg' },
      generatedAt,
      source
    };
    doc.columns[column] = entry;
  }
  const errors = validateDocument(doc);
  if (errors.length) throw new Blocked('SOCIAL_INVALID', errors.join('; '));
  return doc;
}

/* ---------- contract validation (pure) ---------- */
const isInt = v => Number.isInteger(v) && v >= 0;
const isIso = v => typeof v === 'string' && Number.isFinite(Date.parse(v));

/** Returns a list of error codes; [] means the document satisfies mosport-media/daily-social@1. */
function validateDocument(doc, opts = {}) {
  const e = [];
  if (!doc || typeof doc !== 'object' || Array.isArray(doc)) return ['NOT_OBJECT'];
  if (doc.schema !== SCHEMA) e.push('SCHEMA');
  if (!DAY_RE.test(doc.day || '')) e.push('DAY');
  // `lang` is "en", or absent on the zh-TW files written before 2026-12-03. Nothing else, and never an explicit zh-TW.
  if ('lang' in doc && doc.lang !== LANG) return e.concat('LANG');
  const lang = docLang(doc), titles = LANGS[lang].titles;
  if (!isIso(doc.generatedAt)) e.push('GENERATED_AT');
  const src = doc.source || {};
  const scheduleOnly = src.kind === KIND_SCHEDULE;
  if (scheduleOnly) {
    if (!DAY_RE.test(doc.day || '') || src.slateDay !== Report.addEtDays(doc.day, 1) || !HEX64.test(src.sha256 || '') || 'path' in src || 'url' in src) e.push('SOURCE');
  } else if (src.kind !== KIND_DAILY || src.path !== Report.reportRel(doc.day) || !HEX64.test(src.sha256 || '') || src.url !== publicUrl(src.path)) e.push('SOURCE');
  if (opts.sourceSha256 && src.sha256 !== opts.sourceSha256) e.push('SOURCE_SHA_MISMATCH');
  const cols = doc.columns;
  if (!cols || typeof cols !== 'object' || Array.isArray(cols)) return e.concat('COLUMNS');
  const keys = Object.keys(cols);
  if (!keys.length) e.push('NO_COLUMNS');
  for (const k of keys) {
    const c = cols[k];
    const p = 'COLUMN_' + String(k).toUpperCase() + '_';
    if (!COLUMNS.includes(k) || !c || c.column !== k) { e.push(p + 'UNKNOWN'); continue; }
    if (scheduleOnly && k !== 'schedule') { e.push(p + 'NEEDS_DAILY_REPORT'); continue; }
    if (!HEX64.test(c.facts_sha256 || '')) e.push(p + 'FACTS_SHA');
    if (scheduleOnly && c.facts_sha256 !== src.sha256) e.push(p + 'FACTS_SOURCE_MISMATCH');
    if (c.title !== titles[k]) e.push(p + 'TITLE');
    if (!DAY_RE.test(c.taipeiDate || '')) e.push(p + 'TAIPEI_DATE');
    const markerDay = k === 'results' ? doc.day : c.taipeiDate;
    if (!DAY_RE.test(markerDay || '') || c.marker !== columnMarker(k, markerDay, lang)) e.push(p + 'MARKER');
    if (c.leagueDay !== doc.day) e.push(p + 'LEAGUE_DAY');
    if (typeof c.publishTargetTaipei !== 'string' || !c.publishTargetTaipei.startsWith(c.taipeiDate + 'T') || !isIso(c.publishTargetTaipei)) e.push(p + 'TARGET');
    if (typeof c.text !== 'string' || !c.text) { e.push(p + 'TEXT'); continue; }
    if (!c.text.startsWith(c.marker + '\n')) e.push(p + 'TEXT_MARKER');
    if (c.link !== LINK || !c.text.includes(LINK)) e.push(p + 'LINK');
    if (c.x_weighted_length !== weightedLength(c.text)) e.push(p + 'X_LENGTH_MISMATCH');
    if (c.x_weighted_length_autolink !== xAutolinkLength(c.text)) e.push(p + 'X_AUTOLINK_MISMATCH');
    if (!(c.x_weighted_length <= X_LIMIT) || !(c.x_weighted_length_autolink <= X_LIMIT)) e.push(p + 'X_TOO_LONG');
    if (c.threads_length !== c.text.length || c.threads_code_points !== [...c.text].length || c.threads_length > THREADS_LIMIT || c.threads_code_points > THREADS_LIMIT) e.push(p + 'THREADS_LENGTH');
    if (c.ig_length !== c.text.length || c.ig_length > IG_LIMIT) e.push(p + 'IG_LENGTH');
    if (D.forbiddenHits(c.text).length) e.push(p + 'FORBIDDEN_WORDING');
    if (!Array.isArray(c.games) || !c.games.length || !c.games.every(id => /^\d{10}$/.test(id))) e.push(p + 'GAMES');
    if (k === 'schedule' && (!DAY_RE.test(c.slateDay || '') || !isIso(c.firstTipoff))) e.push(p + 'SLATE');
    const img = c.image || {};
    if (img.file !== imageRel(doc.day, k) || img.url !== publicUrl(img.file) || !HEX64.test(img.sha256 || '') ||
        img.format !== 'jpeg' || !isInt(img.width) || !isInt(img.height) || !img.width || !img.height) e.push(p + 'IMAGE');
    if (!isIso(c.generatedAt)) e.push(p + 'GENERATED_AT');
    if (!c.source || c.source.kind !== src.kind || c.source.path !== src.path || c.source.sha256 !== src.sha256) e.push(p + 'SOURCE');
  }
  return e;
}

/**
 * Full check against the exact source daily bytes: the contract, the source hash, and that every
 * column's text, marker and game list are what this generator produces from that source (no hand
 * edits). Used by the public build. Returns errors.
 */
function checkAgainstSource(doc, dailyBytes) {
  if (doc && doc.source && doc.source.kind !== KIND_DAILY) return ['SOURCE_KIND'];
  const e = validateDocument(doc, { sourceSha256: sha256(dailyBytes) });
  if (e.length) return e;
  let report;
  try { report = JSON.parse(dailyBytes.toString('utf8')); } catch (err) { return ['SOURCE_UNUSABLE:' + err.message]; }
  return comparePlan(doc, report, e);
}

/**
 * The same check for a schedule-only document: `slate` is the verified official schedule of
 * doc.source.slateDay as the repository holds it (nba-daily-report.js tonightSlate). Returns errors.
 */
function checkAgainstSchedule(doc, slate) {
  if (!doc || !doc.source || doc.source.kind !== KIND_SCHEDULE) return ['SOURCE_KIND'];
  let report;
  try { report = scheduleOnlyReport(doc.day, slate); } catch (err) { return ['SOURCE_UNUSABLE:' + (err.code || err.message)]; }
  const e = validateDocument(doc, { sourceSha256: factsSha('schedule', report) });
  if (e.length) return e;
  return comparePlan(doc, report, e);
}

function comparePlan(doc, report, e) {
  let plan;
  try { plan = planColumns(report, docLang(doc)).columns; } catch (err) { return ['SOURCE_UNUSABLE:' + (err.code || err.message)]; }
  for (const k of COLUMNS) {
    const have = doc.columns[k], want = plan[k];
    if (!have && !want) continue;
    if (!have || !want) { e.push('COLUMN_' + k.toUpperCase() + (have ? '_NOT_SUPPORTED_BY_SOURCE' : '_MISSING')); continue; }
    if (have.text !== want.text || have.marker !== want.marker || have.taipeiDate !== want.taipeiDate ||
        JSON.stringify(have.games) !== JSON.stringify(want.games)) e.push('COLUMN_' + k.toUpperCase() + '_TEXT_MISMATCH');
    else if (have.facts_sha256 !== factsSha(k, report)) e.push('COLUMN_' + k.toUpperCase() + '_FACTS_MISMATCH');
  }
  return e;
}

/**
 * Which social file the scheduled 「今日賽程」 slot posts: the one whose schedule column covers the ET slate
 * day of `nowIso`. It does not look at the daily report or last night's finals. Returns { day } to post,
 * { day: '' } when the official schedule has no game that ET day (normal skip), and throws
 * SCHEDULE_FILE_MISSING when games exist but no social file carries them (a failure the alert sees).
 */
function scheduledScheduleDay(nowIso, opts = {}) {
  const siteRoot = path.resolve(opts.siteRoot || path.join(__dirname, '..', 'site'));
  const slateDay = Report.etDate(nowIso);
  const day = Report.addEtDays(slateDay, -1);
  const file = path.join(siteRoot, socialRel(day));
  if (fs.existsSync(file)) {
    let doc = null;
    try { doc = JSON.parse(fs.readFileSync(file, 'utf8')); } catch { /* reported below */ }
    const c = doc && doc.columns && doc.columns.schedule;
    if (c && c.slateDay === slateDay) return { day, slateDay };
  }
  const slate = (opts.slateFor || Report.tonightSlate)(slateDay);
  if (!slate.length) return { day: '', slateDay };
  throw new Blocked('SCHEDULE_FILE_MISSING', 'ET ' + slateDay + ' has ' + slate.length + ' games but ' + socialRel(day) + ' has no 今日賽程 column');
}

function emojiHeading(column, day) {
  if (column === 'results') return "🏁 MOSPORT Last Night's Results｜ET " + D.md(day);
  const weekday = new Intl.DateTimeFormat('en', { weekday: 'short', timeZone: 'UTC' })
    .format(new Date(day + 'T12:00:00Z'));
  return "📅 MOSPORT Today's Games｜Taipei " + D.md(day) + ' (' + weekday + ')';
}

/* The site address in the new copy is always the full URL: Threads and X turn a full URL into a link, a bare
 * domain is not guaranteed to become one (Founder 2026-12-06). An Instagram caption cannot carry a clickable
 * link at all, whatever is written; there the caption points to the link in the account's bio and still shows
 * the address as text. The legacy column texts (planColumns) keep their wording: published files pin them. */
const SITE_URL = 'https://www.mosport.app';
const IG_BIO_LINE = '🔗 Link in bio → @mosport.app';

function previewPlatformCopy(report, published = {}) {
  const tags = require('./nba-team-social-sources.json');
  const facts = columnFacts(report);
  const nick = code => D.nick(code, 'en');
  const copies = {};
  const format = (column, heading, rows, footer) => {
    const body = [heading, rows.map(row => row.full).join('\n'), footer].join('\n\n');
    const igBody = [heading, rows.map(row => row.full).join('\n'), IG_BIO_LINE + '\n' + footer].join('\n\n');
    const codesFor = chosen => [...new Set(chosen.flatMap(row => [row.game.away, row.game.home]))];
    const sourceValues = (field, chosen = rows) => codesFor(chosen).map(code => tags[code]?.[field]?.value).filter(Boolean);
    const hashtags = ['#NBA', '#MOSPORT', column === 'schedule' ? '#NBASchedule' : '#NBAResults'];
    const chars = text => text.length;
    const xLength = weightedLength;   // counts the full URL as X does (23), whatever its length
    const compose = (content, suffix) => suffix.length ? content + '\n\n' + suffix.join(' ') : content;
    const turn = (measure, limit, rootSuffix, tagsFor, numbered) => {
      const whole = compose(body, [...rootSuffix, ...tagsFor(rows)]);
      if (measure(whole) <= limit) return [whole];
      const groups = [];
      const room = limit - (numbered ? 10 : 0);
      const formatGroup = (games, first) => {
        const text = games.map(row => row.full).join('\n');
        return first ? compose([heading, text, footer].filter(Boolean).join('\n\n'), rootSuffix) : text;
      };
      let group = [];
      for (const row of rows) {
        const next = [...group, row];
        if (measure(formatGroup(next, groups.length === 0)) <= room) {
          group = next;
          continue;
        }
        if (group.length) {
          groups.push(group);
          group = [row];
        } else {
          // The first game may require a reply of its own. Keep the root heading/link.
          if (groups.length) throw new Blocked('SOCIAL_GAME_EXCEEDS_PLATFORM_LIMIT', row.game.nbaGameId);
          groups.push([]);
          group = [row];
        }
        if (measure(formatGroup(group, false)) > room)
          throw new Blocked('SOCIAL_GAME_EXCEEDS_PLATFORM_LIMIT', row.game.nbaGameId);
      }
      if (group.length) groups.push(group);
      const posts = groups.map((games, i) => formatGroup(games, i === 0));
      const suffix = numbered ? tagsFor(rows) : [];
      if (numbered) {
        let last = posts.length - 1;
        if (suffix.length && measure(compose(posts[last], suffix)) > room && measure(suffix.join(' ')) <= room)
          posts.push(suffix.join(' '));
        else {
          while (suffix.length && measure(compose(posts[last], suffix)) > room) suffix.pop();
          posts[last] = compose(posts[last], suffix);
        }
      } else for (const [i, games] of groups.entries()) {
        const mentions = tagsFor(games);
        while (mentions.length && measure(compose(posts[i], mentions)) > room) mentions.pop();
        posts[i] = compose(posts[i], mentions);
      }
      return numbered && posts.length > 1 ? posts.map((post, i) => (i + 1) + '/' + posts.length + '\n' + post) : posts;
    };
    // Instagram: the tags are part of the caption itself (Founder 2026-12-05: tag generously, and a first
    // comment is not posted automatically). At most 5 hashtags, then the teams' accounts. When a long slate
    // leaves no room, accounts are dropped from the end; the games and the hashtags are never cut.
    const igHashtags = [...new Set([...hashtags, ...sourceValues('hashtag')])].slice(0, 5);
    // Instagram allows 20 mentions in a whole caption. The body may already carry some (the bio line names the
    // account), so the teams get what is left: counted from the body, not a fixed number.
    const IG_MENTION_LIMIT = 20;
    const mentionsIn = text => (text.match(/@[\w.]/g) || []).length;
    const igMentions = [...new Set(sourceValues('instagram'))].slice(0, Math.max(0, IG_MENTION_LIMIT - mentionsIn(igBody)));
    const igCaption = () => {
      if (chars(compose(igBody, igHashtags)) > IG_LIMIT) return chars(igBody) <= IG_LIMIT ? igBody : null;
      const mentions = [...igMentions];
      while (mentions.length && chars(compose(igBody, [...igHashtags, ...mentions])) > IG_LIMIT) mentions.pop();
      return compose(igBody, [...igHashtags, ...mentions]);
    };
    // Threads as one post, the only form the publisher sends: every game and its score always stay. What
    // gives way on a long slate, in order: the team accounts, the note lines, then nicknames for team codes.
    const single = (pick, suffix) => compose([heading, rows.map(pick).join('\n'), footer].join('\n\n'), suffix);
    const threadsMentions = [...new Set(sourceValues('threads'))];
    const threadsTags = ['#NBA', '#MOSPORT'];
    const threadsSingle = [single(r => r.full, [...threadsTags, ...threadsMentions]), single(r => r.full, threadsTags),
      single(r => r.plain, threadsTags), single(r => r.compact, threadsTags)].find(text => chars(text) <= THREADS_LIMIT) || null;
    return {
      body,
      instagram: igCaption(),
      instagramComment: igHashtags.concat(igMentions).join(' '),
      threadsSingle,
      threads: turn(chars, THREADS_LIMIT, threadsTags, games => sourceValues('threads', games), false),
      x: turn(xLength, X_LIMIT, [], games => [...new Set([...hashtags, ...sourceValues('x', games), ...sourceValues('hashtag', games)])], true)
    };
  };
  const evidence = (game, final) => {
    const edition = published.editions?.get(game.nbaGameId);
    if (!edition || edition.away !== game.away || edition.home !== game.home || edition.tipoff !== game.tipoff) return {};
    const flags = published.index?.[game.nbaGameId];
    if (flags?.pregame !== true || flags.allowAnalysis === false) return {};
    // No pick, HIT/MISS or picks total is read here. Those marks belong to an official pick issued by the MOSPORT
    // engine (World, Mosport-NBA) with its official settlement (Founder 2026-12-05). The engine issues none today
    // (NOT_ISSUED) and the public release carries none; Magazine's own researchPrediction is not a substitute.
    // Putting them back needs an A contract field for the official pick and its settlement first (L1).
    const records = published.records?.get(game.nbaGameId);
    const box = published.boxes?.[game.nbaGameId];
    const matchesFinal = final && box?.away?.team === game.away && box?.home?.team === game.home &&
      box.away.periods.reduce((sum, points) => sum + points, 0) === game.awayScore &&
      box.home.periods.reduce((sum, points) => sum + points, 0) === game.homeScore;
    const line = final
      // Results note: only the quarter-score sentence, and only when the published box adds up to the official final.
      ? (matchesFinal && flags.postgame ? flags.postgameLines?.find(s => s.id === 'decisive-quarter')?.en : null)
      : flags.pregameLines?.find(s => !s.id.endsWith('-record'))?.en;
    return { records, line };
  };
  const row = (game, plain, compact, line) => ({ game, plain, compact, full: line ? plain + '\n📝 ' + line : plain });
  if (facts.finals.length) {
    const rows = facts.finals.map(game => {
      const { line } = evidence(game, true);
      const awayWon = game.awayScore > game.homeScore;
      const winner = awayWon ? game.away : game.home;
      const loser = awayWon ? game.home : game.away;
      const [high, low] = awayWon ? [game.awayScore, game.homeScore] : [game.homeScore, game.awayScore];
      const score = ' ' + high + '–' + low + ' ';
      return row(game, '🏀 ' + nick(winner) + score + nick(loser), '🏀 ' + winner + score + loser, line);
    });
    copies.results = format('results', emojiHeading('results', facts.leagueDay), rows, '📲 ' + SITE_URL);
  }
  if (facts.slate.length) {
    const rows = facts.slate.map(game => {
      const { records, line } = evidence(game, false);
      const label = side => {
        const rec = records?.[side];
        return nick(game[side]) + (rec ? ' (' + rec.wins + '-' + rec.losses + ')' : '');
      };
      const time = '🕗 ' + D.firstTip({ slate: [game] }).time + ' ';
      const plain = time + label('away') + ' @ ' + label('home');
      return row(game, plain, time + game.away + ' @ ' + game.home, line);
    });
    copies.schedule = format('schedule', emojiHeading('schedule', D.firstTip(facts).day), rows, '📲 Full breakdown 👉 ' + SITE_URL);
  }
  return copies;
}

/* ---------- rendering (Playwright, offline) ---------- */
async function renderImages(plan, opts = {}) {
  const R = require('./render-daily-social-d.js');
  const { jpegSize } = require('./render-daily-card.js');
  const siteRootSrc = path.resolve(__dirname, '..', 'site');
  D.assertCharacters(siteRootSrc, Object.keys(D.CAST));
  // Production assets: the public editorial team-identification registry, same as the website.
  const siteRoot = R.prepareEditorialSite(siteRootSrc);
  const tmpDir = fs.mkdtempSync(path.join(require('node:os').tmpdir(), 'mo-social-columns-'));
  const { chromium } = require('playwright');
  const browser = await chromium.launch();
  const out = {};
  try {
    for (const column of COLUMNS) {
      const c = plan.columns[column];
      if (!c) continue;
      // More than 8 rows: the compact layout, one aligned row per game (single-image column cards only).
      const dense = c.card.items.length > DENSE_FROM;
      const html = D.cardHtml(plan.facts, { ...c.card, marker: c.marker, title: c.title, lang: plan.lang, page: 1, pages: 1, dense, logoMode: 'production', siteRoot });
      const r = await R.renderPage(browser, html, path.join(tmpDir, column + '.html'), true);
      const [w, h] = jpegSize(r.jpg);
      if (w !== D.W || h !== D.H) throw new Blocked('JPEG_SIZE', column + ' ' + w + 'x' + h);
      out[column] = { bytes: r.jpg, png: r.png, width: w, height: h, layoutScale: Number(r.scale.toFixed(3)), rows: r.rows, blocks: r.blocks,
        teamLogos: r.teamLogos.map(t => t.slot.replace('team-logo:', '') + ':' + t.state) };
    }
  } finally {
    await browser.close();
    fs.rmSync(siteRoot, { recursive: true, force: true });
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
  return out;
}

/**
 * Build and write the social files for one daily JSON. `siteRoot` (default site/) receives
 * data/social/<day>.json and the JPEGs. Returns { doc, files, images } (files are site-relative).
 * A report without finals and slate writes nothing.
 */
async function writeSocial(report, dailyBytes, opts = {}) {
  const siteRoot = path.resolve(opts.siteRoot || path.join(__dirname, '..', 'site'));
  const plan = planColumns(report);
  if (!Object.keys(plan.columns).length) return { doc: null, files: [], images: {} };
  const images = opts.images || await renderImages(plan, opts);
  const doc = buildDocument(report, dailyBytes, images, opts.generatedAt || new Date().toISOString());
  const dir = path.join(siteRoot, 'data/social');
  fs.mkdirSync(dir, { recursive: true });
  // Remove this day's earlier column images so the folder matches the document.
  for (const column of COLUMNS) {
    const p = path.join(siteRoot, imageRel(report.leagueDay, column));
    if (!doc.columns[column] && fs.existsSync(p)) fs.unlinkSync(p);
  }
  const files = [];
  for (const column of COLUMNS) {
    if (!doc.columns[column]) continue;
    fs.writeFileSync(path.join(siteRoot, doc.columns[column].image.file), images[column].bytes);
    files.push(doc.columns[column].image.file);
  }
  fs.writeFileSync(path.join(siteRoot, socialRel(report.leagueDay)), JSON.stringify(doc, null, 2) + '\n');
  files.unshift(socialRel(report.leagueDay));
  return { doc, files, images };
}

async function main(argv = process.argv.slice(2)) {
  if (argv[0] === 'scheduled-schedule-day') {
    // Prints the ET day file the 「今日賽程」 slot posts now ('' = no games that ET day). Exits 1 on SCHEDULE_FILE_MISSING.
    console.log(scheduledScheduleDay(argv[1] || new Date().toISOString()).day);
    return null;
  }
  const { values } = parseArgs({ args: argv, options: {
    input: { type: 'string' }, out: { type: 'string' }, write: { type: 'boolean', default: false }
  } });
  if (!values.input || (!values.out === !values.write)) throw Error('USAGE: --input <daily.json> (--out <dir> | --write)');
  const bytes = fs.readFileSync(path.resolve(values.input));
  const report = JSON.parse(bytes.toString('utf8'));
  let siteRoot;
  if (values.write) siteRoot = path.join(__dirname, '..', 'site');
  else {
    siteRoot = path.resolve(values.out);
    const site = path.resolve(__dirname, '..', 'site');
    if (siteRoot === site || siteRoot.startsWith(site + path.sep)) throw Error('PREVIEW_MUST_BE_OUTSIDE_SITE');
  }
  const r = await writeSocial(report, bytes, { siteRoot });
  if (!values.write) {
    for (const column of COLUMNS) if (r.images[column]) {
      fs.writeFileSync(path.join(siteRoot, 'data/social', report.leagueDay + '-' + column + '.png'), r.images[column].png);
    }
  }
  const summary = { day: report.leagueDay, files: r.files, columns: {} };
  for (const [k, c] of Object.entries(r.doc ? r.doc.columns : {})) {
    summary.columns[k] = { marker: c.marker, taipeiDate: c.taipeiDate, x: c.x_weighted_length, xAutolink: c.x_weighted_length_autolink,
      threads: c.threads_length, ig: c.ig_length, image: c.image.file + ' ' + c.image.width + 'x' + c.image.height,
      layoutScale: r.images[k].layoutScale };
  }
  console.log(JSON.stringify(summary, null, 2));
  return summary;
}

if (require.main === module) {
  main().catch(e => { console.error('SOCIAL_COLUMNS_BLOCKED: ' + (e && e.message)); process.exitCode = 1; });
}

module.exports = {
  SCHEMA, COLUMNS, TITLES, LANG, LEGACY_LANG, LANGS, docLang, TARGET_TAIPEI, LINK, HASHTAGS, RESULT_LINES, DENSE_FROM, MARKER_RE,
  KIND_DAILY, KIND_SCHEDULE,
  socialRel, imageRel, publicUrl, columnMarker, parseMarker, xAutolinkLength,
  resultsText, scheduleText, measure, planColumns, columnFacts4Hash, factsSha, scheduleOnlyReport, buildDocument,
  validateDocument, checkAgainstSource, checkAgainstSchedule, scheduledScheduleDay, renderImages, writeSocial, main, sha256, previewPlatformCopy,
  NEW_COPY_FROM, POSTING_STATEMENT_FROM, POSTING_SHARED_TEXT, POSTING_PLATFORM_COPY, postingStatement
};
