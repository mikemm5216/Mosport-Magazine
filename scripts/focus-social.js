/* Single-game social posts for one game: the pregame "Focus Game" post and the postgame "Game Review" post
 * (Founder 2026-12-02, Mosport-NBA #200 and Magazine #35 comment 7333067200; A contract Mosport-NBA #201,
 * docs/contracts/A-EDITORIAL-HANDOFF.md). Contract of this file: docs/contracts/FOCUS_SOCIAL_V1.md.
 *
 * Analysis and review come only from MOSPORT-A. This generator computes nothing (AGENTS.md rule 1):
 *   pregame  A's research-display.json (mosport-a/research-display@1), PUBLIC, pinned by a human approval entry.
 *            Only the desks A marks as shown are stated, each signed by its desk. No pick is derived here.
 *   review   A's postgame-review.json (mosport-a/postgame-review@1), pinned by a human approval entry. A's
 *            `body` is posted as written; the final score is B's own verified official result.
 * B-computed fields (researchPrediction, decisive quarter, biggest lead, differentials) are never read.
 * Anything missing or not eligible blocks the post: there is no fallback wording and nothing is filled in.
 *
 * Language: English (Founder L2, NBA #170 comment 7250825504), `lang: "en"`. One shared text for Threads,
 * Instagram and the manual X draft, byte for byte, as in daily-social-columns.js; the same limits apply and a
 * text that passes a limit blocks instead of being shortened.
 *
 * One file per game and kind: site/data/social/focus/<nbaGameId>-<kind>.json (mosport-media/focus-social@1)
 * plus one Design D card (existing single-game schedule row / result card). Never posts, never reads social
 * secrets, never deploys.
 *
 *   node scripts/focus-social.js --kind pregame --game 0022600319 --out <dir>   (preview, outside site/)
 *   node scripts/focus-social.js --kind review  --game 0022600319 --write       (site/data/social/focus)
 */
'use strict';
const fs = require('node:fs');
const path = require('node:path');
const { parseArgs } = require('node:util');
const D = require('./daily-social-d.js');
const Social = require('./daily-social-columns.js');
const Report = require('./nba-daily-report.js');
const A = require('./a-editorial-handoff.js');
const RD = require('../site/js/data/research-display.js');
const C = require('../site/js/contracts/contracts.js');
const { weightedLength } = require('./x-text.js');
const { Blocked } = D;

const SCHEMA = 'mosport-media/focus-social@1';
const ALLOWLIST_SCHEMA = 'mosport-b/focus-social-allowlist@1';
const LANG = 'en';
const KINDS = ['pregame', 'review'];
const TITLES = { pregame: 'Focus Game', review: 'Game Review' };
const A_FILE = { pregame: 'research-display.json', review: 'postgame-review.json' };
const SOURCE_KIND = { pregame: 'a-research-display', review: 'a-postgame-review' };
const LINK = Social.LINK, HASHTAGS = Social.HASHTAGS;
const GAME_ID = /^00[2456]\d{7}$/, DAY_RE = /^\d{4}-\d{2}-\d{2}$/, HEX64 = /^[0-9a-f]{64}$/, HEX40 = /^[0-9a-f]{40}$/;
const MARKER_RE = /MOSPORT (Focus Game|Game Review) · ([A-Z]{3}) at ([A-Z]{3}) · ET (\d{4}-\d{2}-\d{2})/;
const MAX_A_FILE = 64 * 1024;
const PLATFORMS = ['threads', 'instagram', 'x'];
/* The desks this generator can state. A has published one display unit (WIN_LOSS_RECORD) and one shown
 * feature; the handle is the one the research board already uses for it (site/js/pages/research-board.js).
 * Any other shown feature blocks the post instead of being worded by guess. */
const DESKS = {
  SEASON_WIN_RATIO: { handle: D.CAST_EN.reporter, label: 'Season record' }
};
/* A review body is posted as A wrote it. CJK text means it is not an English draft; B does not translate. */
const CJK = /[⺀-鿿豈-﫿＀-￯]/;

const isObj = v => !!v && typeof v === 'object' && !Array.isArray(v) && Object.getPrototypeOf(v) === Object.prototype;
const isIso = v => typeof v === 'string' && Number.isFinite(Date.parse(v));
const isInt = v => Number.isInteger(v) && v >= 0;
const block = (code, detail) => { throw new Blocked(code, detail); };

function socialRel(id, kind) { return 'data/social/focus/' + id + '-' + kind + '.json'; }
function imageRel(id, kind) { return 'data/social/focus/' + id + '-' + kind + '.jpg'; }
function aRel(date, id, kind) { return 'data/a-handoff/' + date + '/' + id + '/' + A_FILE[kind]; }
/** The key this post has in the publisher (results, receipts, errors). One per game and kind. */
function columnKey(kind, id) { return 'focus-' + kind + '-' + id; }

/** "MOSPORT Focus Game · IND at CLE · ET 2026-12-01" / "MOSPORT Game Review · IND at CLE · ET 2026-12-01". */
function marker(kind, game, leagueDate) {
  if (!TITLES[kind] || !game || !/^[A-Z]{3}$/.test(game.away || '') || !/^[A-Z]{3}$/.test(game.home || '') || !DAY_RE.test(leagueDate || ''))
    block('BAD_MARKER', kind + ' ' + leagueDate);
  return 'MOSPORT ' + TITLES[kind] + ' · ' + game.away + ' at ' + game.home + ' · ET ' + leagueDate;
}
/** Parse a post's first single-game marker → { kind, away, home, day, marker } or null. */
function parseMarker(text) {
  const m = MARKER_RE.exec(text || '');
  if (!m) return null;
  const kind = KINDS.find(k => TITLES[k] === m[1]);
  return { kind, away: m[2], home: m[3], day: m[4], marker: m[0] };
}

/* ---------- approval entries ---------- */
/**
 * The human approval record for one post (AGENTS.md rule 3). `sha256` is the canonical sha256 of A's file,
 * taken from A's separately reviewed delivery record, as for the research-display allowlist.
 * A review whose analysis is A_ISSUED also needs `pregamePublication`: where and when the pregame edition
 * with that digest was public before tipoff (A contract: "Match the pregame edition readers received").
 */
function validEntry(e) {
  if (!isObj(e)) return false;
  const keys = Object.keys(e).sort().join('|');
  if (keys !== 'aCommit|approval|date|kind|nbaGameId|sha256' && keys !== 'aCommit|approval|date|kind|nbaGameId|pregamePublication|sha256') return false;
  if (!KINDS.includes(e.kind) || typeof e.nbaGameId !== 'string' || !GAME_ID.test(e.nbaGameId) || !DAY_RE.test(e.date || '') ||
      !HEX64.test(e.sha256 || '') || !HEX40.test(e.aCommit || '')) return false;
  const a = e.approval;
  if (!isObj(a) || Object.keys(a).sort().join('|') !== 'at|by|ref' || typeof a.by !== 'string' || !a.by.trim() ||
      !isIso(a.at) || !/^https:\/\/github\.com\/mikemm5216\//.test(a.ref || '')) return false;
  if ('pregamePublication' in e) {
    const p = e.pregamePublication;
    if (e.kind !== 'review' || !isObj(p) || Object.keys(p).sort().join('|') !== 'posts|projectionDigest' || !HEX64.test(p.projectionDigest || '') ||
        !Array.isArray(p.posts) || !p.posts.length || new Set(p.posts.map(x => x && x.platform)).size !== p.posts.length) return false;
    for (const post of p.posts) {
      if (!isObj(post) || Object.keys(post).sort().join('|') !== 'permalink|platform|publishedAt' || !PLATFORMS.includes(post.platform) ||
          !/^https:\/\/[^\s]+$/.test(post.permalink || '') || !isIso(post.publishedAt)) return false;
    }
  }
  return true;
}
/** Parse the allowlist; throws on anything malformed (fail closed). Returns Map(columnKey → entry). */
function readAllowlist(allow) {
  if (!isObj(allow) || allow.schema !== ALLOWLIST_SCHEMA || !Array.isArray(allow.entries)) block('FOCUS_ALLOWLIST_INVALID');
  const out = new Map();
  for (const e of allow.entries) {
    if (!validEntry(e)) block('FOCUS_ALLOWLIST_ENTRY_INVALID');
    const key = columnKey(e.kind, e.nbaGameId);
    if (out.has(key)) block('FOCUS_ALLOWLIST_ENTRY_DUPLICATED', key);
    out.set(key, e);
  }
  return out;
}

/* ---------- source checks ---------- */
function checkGame(game) {
  if (!isObj(game) || typeof game.id !== 'string' || !GAME_ID.test(game.id) || !isIso(game.tipoff)) block('GAME_NOT_ON_SCHEDULE', game && game.id);
  const teams = Report.loadTeams();
  if (![game.away, game.home].every(t => typeof t === 'string' && teams.get(t) && teams.get(t).code === t) || game.away === game.home)
    block('UNKNOWN_TEAM', game.id);
}
/** A writes canonical JSON followed by a newline; the approval pins its canonical sha256. */
function parseAFile(bytes, entry) {
  if (!Buffer.isBuffer(bytes) || bytes.length > MAX_A_FILE) block('A_FILE_UNUSABLE');
  let raw;
  try { raw = JSON.parse(bytes.toString('utf8')); } catch { block('A_FILE_NOT_JSON'); }
  if (!bytes.equals(Buffer.from(C.canonical(raw) + '\n'))) block('A_FILE_NOT_CANONICAL');
  if (C.sha256(C.canonical(raw)) !== entry.sha256) block('A_FILE_DIGEST_MISMATCH');
  return raw;
}

/**
 * The pregame plan. `in`: { game: { id, away, home, tipoff } from the released schedule, entry, aBytes, now }.
 * `now` is the generation time; a pregame post is never generated at or after tipoff.
 */
function planPregame({ game, entry, aBytes, now }) {
  const tip = Date.parse(game.tipoff), at = Date.parse(now);
  if (!Number.isFinite(at)) block('NO_CLOCK');
  if (!(at < tip)) block('PREGAME_AFTER_TIPOFF', game.id);
  if (!(Date.parse(entry.approval.at) <= at)) block('APPROVAL_AFTER_GENERATION', game.id);
  const raw = parseAFile(aBytes, entry);
  const opts = { now, game: { id: game.id, away: game.away, home: game.home, tipoff: game.tipoff } };
  const problems = RD.validate(raw, opts);
  // PREVIEW_ONLY, an incomplete analysis or any shape problem: the analysis is unavailable and nothing is posted.
  if (problems.length) block('ANALYSIS_UNAVAILABLE', problems[0].code);
  const view = RD.view(raw, entry.sha256, opts);
  if (!view || !view.rows.length) block('ANALYSIS_UNAVAILABLE', 'NO_SHOWN_DESK');
  const first = D.firstTip({ slate: [{ tipoff: game.tipoff }] });
  const lines = view.rows.map(row => {
    const desk = DESKS[row.featureId];
    if (!desk || row.unit !== RD.RECORD_UNIT) block('DESK_NOT_SUPPORTED', row.featureId);
    const side = row.pick === 'HOME' ? game.home : game.away;
    const rec = v => v.wins + '–' + v.losses;
    return desk.handle + ' picks ' + D.nick(side, LANG) + '. ' + desk.label + ': ' +
      D.nick(game.away, LANG) + ' ' + rec(row.awayValue) + ', ' + D.nick(game.home, LANG) + ' ' + rec(row.homeValue);
  });
  const leagueDate = Report.etDate(game.tipoff);
  const text = [
    marker('pregame', game, leagueDate),
    D.nick(game.away, LANG) + ' at ' + D.nick(game.home, LANG) + ', tipoff ' + D.mdEn(first.day) + ' ' + first.time + ' Taipei time',
    ...lines,
    LINK,
    HASHTAGS
  ].join('\n');
  return {
    kind: 'pregame', leagueDate, taipeiDate: first.day, text,
    facts: [game.id, game.away, game.home, new Date(tip).toISOString(), entry.sha256],
    postBefore: new Date(tip).toISOString(),
    card: { kind: 'slate', items: [{ nbaGameId: game.id, away: game.away, home: game.home, tipoff: game.tipoff }] }
  };
}

/**
 * The review plan. `in`: { game, final: B's verified official result for the same game, entry, aBytes, now }.
 */
function planReview({ game, final, entry, aBytes, now }) {
  const tip = Date.parse(game.tipoff), at = Date.parse(now);
  if (!Number.isFinite(at)) block('NO_CLOCK');
  if (!(Date.parse(entry.approval.at) <= at)) block('APPROVAL_AFTER_GENERATION', game.id);
  // The official final must already be verified on B's side (existing result archive); never taken from A's prose.
  if (!isObj(final) || final.status !== 'FINAL' || final.nbaGameId !== game.id || final.away !== game.away || final.home !== game.home ||
      !isInt(final.awayScore) || !isInt(final.homeScore) || final.awayScore === final.homeScore) block('FINAL_NOT_VERIFIED', game.id);
  const raw = parseAFile(aBytes, entry);
  const problems = A.validateReview(raw);
  if (problems.length) block('REVIEW_NOT_DELIVERED', problems.join(','));
  const leagueDate = Report.etDate(game.tipoff);
  if (raw.nbaGameId !== game.id || raw.leagueDate !== leagueDate || Date.parse(raw.tipoffAt) !== tip) block('REVIEW_GAME_MISMATCH', game.id);
  if (!(Date.parse(raw.draftedAt) <= at)) block('REVIEW_FROM_THE_FUTURE', game.id);
  if (raw.analysis.status === 'A_ISSUED') {
    // A review of a published pick or desk needs proof that this very edition was public before tipoff.
    const pub = entry.pregamePublication;
    if (!pub || pub.projectionDigest !== raw.analysis.projectionDigest ||
        !pub.posts.every(p => Date.parse(p.publishedAt) < tip)) block('REVIEW_PUBLICATION_UNPROVEN', game.id);
  } else if (entry.pregamePublication) block('REVIEW_PUBLICATION_NOT_APPLICABLE', game.id);
  const body = raw.body;
  if (body !== body.trim() || body.includes('\r')) block('REVIEW_BODY_WHITESPACE', game.id);
  if (CJK.test(body)) block('REVIEW_BODY_NOT_ENGLISH', game.id);
  if (parseMarker(body) || Social.parseMarker(body)) block('REVIEW_BODY_HAS_MARKER', game.id);
  const score = { nbaGameId: game.id, away: game.away, home: game.home, awayScore: final.awayScore, homeScore: final.homeScore };
  const text = [
    marker('review', game, leagueDate),
    'Final: ' + D.scoreLineIn(score, LANG),
    body,
    LINK,
    HASHTAGS
  ].join('\n');
  return {
    kind: 'review', leagueDate, taipeiDate: D.twDay(new Date(at).toISOString()), text,
    facts: [game.id, game.away, game.home, final.awayScore, final.homeScore, entry.sha256],
    card: { kind: 'results', items: [{ ...score, tipoff: game.tipoff }] }
  };
}

/** Pure plan for one post. Throws Blocked when the post cannot be made. */
function planPost(input) {
  const { kind, game, entry } = input || {};
  if (!KINDS.includes(kind)) block('BAD_KIND', String(kind));
  checkGame(game);
  if (!validEntry(entry) || entry.kind !== kind || entry.nbaGameId !== game.id) block('NOT_APPROVED', columnKey(kind, game.id));
  if (entry.date !== Report.etDate(game.tipoff)) block('APPROVAL_DATE_MISMATCH', game.id);
  const plan = kind === 'pregame' ? planPregame(input) : planReview(input);
  const column = columnKey(kind, game.id);
  // The same limits, forbidden terms and link rule as the daily columns; nothing is rewritten to fit.
  const counts = Social.measure(column, plan.text);
  return { ...plan, column, title: TITLES[kind], marker: marker(kind, game, plan.leagueDate), counts,
    facts_sha256: Social.sha256(JSON.stringify(plan.facts)) };
}

/** Assemble the public document. `image` = { bytes, width, height } (JPEG) from the renderer. */
function buildDocument(input, image, generatedAt) {
  const plan = planPost({ ...input, now: generatedAt });
  if (!image || !Buffer.isBuffer(image.bytes)) block('IMAGE_MISSING', plan.column);
  const { kind, game, entry } = input;
  const rel = imageRel(game.id, kind);
  const source = { kind: SOURCE_KIND[kind], path: aRel(entry.date, game.id, kind), sha256: entry.sha256 };
  const doc = {
    schema: SCHEMA, lang: LANG, kind, nbaGameId: game.id, leagueDate: plan.leagueDate,
    away: game.away, home: game.home, tipoff: new Date(Date.parse(game.tipoff)).toISOString(),
    generatedAt, source,
    posting: 'Threads, Instagram and the manual X draft use the post text byte for byte',
    post: {
      column: plan.column, title: plan.title, marker: plan.marker, leagueDay: plan.leagueDate, taipeiDate: plan.taipeiDate,
      ...(plan.postBefore ? { postBefore: plan.postBefore } : {}),
      text: plan.text, link: LINK, ...plan.counts, games: [game.id], facts_sha256: plan.facts_sha256,
      image: { url: Social.publicUrl(rel), file: rel, sha256: Social.sha256(image.bytes), width: image.width, height: image.height, format: 'jpeg' },
      generatedAt, source
    }
  };
  const errors = validateDocument(doc);
  if (errors.length) block('FOCUS_SOCIAL_INVALID', errors.join('; '));
  return doc;
}

/** Shape check of a stored document; [] means it satisfies mosport-media/focus-social@1. Pure. */
function validateDocument(doc) {
  if (!isObj(doc)) return ['NOT_OBJECT'];
  const e = [];
  if (doc.schema !== SCHEMA) e.push('SCHEMA');
  if (doc.lang !== LANG) e.push('LANG');
  if (!KINDS.includes(doc.kind)) return e.concat('KIND');
  if (typeof doc.nbaGameId !== 'string' || !GAME_ID.test(doc.nbaGameId)) return e.concat('GAME_ID');
  if (!DAY_RE.test(doc.leagueDate || '')) e.push('LEAGUE_DATE');
  if (![doc.away, doc.home].every(t => typeof t === 'string' && /^[A-Z]{3}$/.test(t)) || doc.away === doc.home) return e.concat('TEAMS');
  if (!isIso(doc.tipoff) || !isIso(doc.generatedAt)) return e.concat('TIME');
  if (DAY_RE.test(doc.leagueDate || '') && Report.etDate(doc.tipoff) !== doc.leagueDate) e.push('LEAGUE_DATE_MISMATCH');
  const src = doc.source;
  if (!isObj(src) || src.kind !== SOURCE_KIND[doc.kind] || src.path !== aRel(doc.leagueDate, doc.nbaGameId, doc.kind) || !HEX64.test(src.sha256 || '')) e.push('SOURCE');
  const c = doc.post;
  if (!isObj(c)) return e.concat('POST');
  if (c.column !== columnKey(doc.kind, doc.nbaGameId)) e.push('POST_COLUMN');
  if (c.title !== TITLES[doc.kind]) e.push('POST_TITLE');
  let want = null;
  try { want = marker(doc.kind, doc, doc.leagueDate); } catch { /* reported below */ }
  if (!want || c.marker !== want) e.push('POST_MARKER');
  if (c.leagueDay !== doc.leagueDate) e.push('POST_LEAGUE_DAY');
  if (!DAY_RE.test(c.taipeiDate || '')) e.push('POST_TAIPEI_DATE');
  // A pregame post states its deadline (tipoff); a review has none.
  if (doc.kind === 'pregame' ? c.postBefore !== doc.tipoff : 'postBefore' in c) e.push('POST_BEFORE');
  if (doc.kind === 'pregame' && !(Date.parse(doc.generatedAt) < Date.parse(doc.tipoff))) e.push('GENERATED_AFTER_TIPOFF');
  if (typeof c.text !== 'string' || !c.text) return e.concat('POST_TEXT');
  if (!c.text.startsWith(c.marker + '\n')) e.push('POST_TEXT_MARKER');
  if (c.link !== LINK || !c.text.includes(LINK)) e.push('POST_LINK');
  if (c.x_weighted_length !== weightedLength(c.text) || c.x_weighted_length_autolink !== Social.xAutolinkLength(c.text)) e.push('POST_X_LENGTH_MISMATCH');
  if (!(c.x_weighted_length <= D.X_LIMIT) || !(c.x_weighted_length_autolink <= D.X_LIMIT)) e.push('POST_X_TOO_LONG');
  if (c.threads_length !== c.text.length || c.threads_code_points !== [...c.text].length || c.threads_length > D.THREADS_LIMIT) e.push('POST_THREADS_LENGTH');
  if (c.ig_length !== c.text.length || c.ig_length > D.IG_LIMIT) e.push('POST_IG_LENGTH');
  if (D.forbiddenHits(c.text).length) e.push('POST_FORBIDDEN_WORDING');
  if (!Array.isArray(c.games) || c.games.length !== 1 || c.games[0] !== doc.nbaGameId) e.push('POST_GAMES');
  if (!HEX64.test(c.facts_sha256 || '')) e.push('POST_FACTS_SHA');
  const img = c.image || {};
  if (img.file !== imageRel(doc.nbaGameId, doc.kind) || img.url !== Social.publicUrl(img.file) || !HEX64.test(img.sha256 || '') ||
      img.format !== 'jpeg' || !isInt(img.width) || !isInt(img.height) || !img.width || !img.height) e.push('POST_IMAGE');
  if (!isIso(c.generatedAt) || c.generatedAt !== doc.generatedAt) e.push('POST_GENERATED_AT');
  if (!isObj(c.source) || !isObj(src) || c.source.kind !== src.kind || c.source.path !== src.path || c.source.sha256 !== src.sha256) e.push('POST_SOURCE');
  return e;
}

/**
 * Full check against the sources: the contract, the approval entry, and that the text, marker, facts and
 * source are exactly what this generator produces from A's file at the document's own generation time
 * (no hand edits). `input` as for planPost, without `now`. Used by the public build and the dry run.
 */
function checkAgainstSources(doc, input) {
  const e = validateDocument(doc);
  if (e.length) return e;
  let plan;
  try { plan = planPost({ ...input, kind: doc.kind, now: doc.generatedAt }); } catch (err) { return ['SOURCE_UNUSABLE:' + (err.code || err.message)]; }
  if (input.game.id !== doc.nbaGameId || input.game.away !== doc.away || input.game.home !== doc.home ||
      Date.parse(input.game.tipoff) !== Date.parse(doc.tipoff)) e.push('GAME_MISMATCH');
  if (doc.source.sha256 !== input.entry.sha256) e.push('SOURCE_SHA_MISMATCH');
  const c = doc.post;
  if (c.text !== plan.text || c.marker !== plan.marker || c.taipeiDate !== plan.taipeiDate || (c.postBefore || null) !== (plan.postBefore || null)) e.push('POST_TEXT_MISMATCH');
  else if (c.facts_sha256 !== plan.facts_sha256) e.push('POST_FACTS_MISMATCH');
  return e;
}

/* ---------- repository inputs ---------- */
const repoRoot = path.resolve(__dirname, '..');
function readRegular(p, max) {
  let stat;
  try { stat = fs.lstatSync(p); } catch { return null; }
  if (!stat.isFile() || stat.isSymbolicLink() || stat.size > max) block('NOT_REGULAR_FILE', path.basename(p));
  return fs.readFileSync(p);
}
/**
 * Load everything planPost needs for one game and kind from the checkout. opts: root (repository), siteRoot,
 * gameFor(id, date) → released schedule game, finalFor(id) → verified result (both default to the repository's
 * existing sources). Also reads A's focus.json for that league date when it exists: it must be valid, and the
 * result says whether the game is on the locked list. The single-game route does not need the game to be on it.
 */
function loadInput(kind, id, opts = {}) {
  if (!KINDS.includes(kind)) block('BAD_KIND', String(kind));
  if (typeof id !== 'string' || !GAME_ID.test(id)) block('BAD_GAME_ID', String(id));
  const root = path.resolve(opts.root || repoRoot);
  const siteRoot = path.resolve(opts.siteRoot || path.join(root, 'site'));
  const allowPath = opts.allowlist || path.join(siteRoot, 'data/focus-social-allowlist.json');
  if (!fs.existsSync(allowPath)) block('NOT_APPROVED', columnKey(kind, id));
  const entry = readAllowlist(JSON.parse(fs.readFileSync(allowPath, 'utf8'))).get(columnKey(kind, id));
  if (!entry) block('NOT_APPROVED', columnKey(kind, id));
  const gameFor = opts.gameFor || ((gid, date) => {
    const g = Report.tonightSlate(date).find(row => row.nbaGameId === gid);
    return g ? { id: g.nbaGameId, away: g.away, home: g.home, tipoff: g.tipoff } : null;
  });
  const game = gameFor(id, entry.date);
  if (!game) block('GAME_NOT_ON_SCHEDULE', id);
  const aBytes = readRegular(path.join(root, aRel(entry.date, id, kind)), MAX_A_FILE);
  if (!aBytes) block(kind === 'pregame' ? 'ANALYSIS_UNAVAILABLE' : 'REVIEW_NOT_DELIVERED', 'A_FILE_MISSING');
  const input = { kind, game, entry, aBytes };
  if (kind === 'review') {
    const finalFor = opts.finalFor || (gid => {
      const bytes = readRegular(path.join(siteRoot, 'data/results', gid + '.json'), MAX_A_FILE);
      return bytes ? JSON.parse(bytes.toString('utf8')) : null;
    });
    input.final = finalFor(id);
  }
  const focusBytes = readRegular(path.join(root, 'data/a-handoff', entry.date, 'focus.json'), MAX_A_FILE);
  let focus = { delivered: false };
  if (focusBytes) {
    let raw;
    try { raw = JSON.parse(focusBytes.toString('utf8')); } catch { block('FOCUS_INVALID', 'NOT_JSON'); }
    const problems = A.validateFocus(raw);
    if (problems.length || raw.leagueDate !== entry.date) block('FOCUS_INVALID', problems.join(',') || 'LEAGUE_DATE');
    focus = { delivered: true, onList: raw.games.some(g => g.nbaGameId === id) };
  }
  return { input, focus };
}

/* ---------- rendering (Playwright, offline) ---------- */
/** One Design D card for the post, through the daily columns' renderer (same layout, checks and assets). */
async function renderImage(plan, game) {
  const facts = { leagueDay: plan.leagueDate, slateDay: plan.leagueDate, finals: plan.card.kind === 'results' ? plan.card.items : [], slate: plan.card.kind === 'slate' ? plan.card.items : [] };
  const slot = plan.card.kind === 'results' ? 'results' : 'schedule';
  const out = await Social.renderImages({ facts, lang: LANG, columns: { [slot]: { card: plan.card, marker: plan.marker, title: plan.title } } });
  if (!out[slot]) block('IMAGE_MISSING', game.id);
  return out[slot];
}

/** Build and write one post's files under siteRoot. Returns { doc, files, image, focus }. */
async function writePost(kind, id, opts = {}) {
  const root = path.resolve(opts.root || repoRoot);
  const outRoot = path.resolve(opts.outRoot || path.join(root, 'site'));
  const { input, focus } = loadInput(kind, id, opts);
  const generatedAt = opts.generatedAt || new Date().toISOString();
  const plan = planPost({ ...input, now: generatedAt });
  const image = opts.image || await renderImage(plan, input.game);
  const doc = buildDocument(input, image, generatedAt);
  fs.mkdirSync(path.join(outRoot, 'data/social/focus'), { recursive: true });
  fs.writeFileSync(path.join(outRoot, doc.post.image.file), image.bytes);
  fs.writeFileSync(path.join(outRoot, socialRel(id, kind)), JSON.stringify(doc, null, 2) + '\n');
  return { doc, files: [socialRel(id, kind), doc.post.image.file], image, focus };
}

async function main(argv = process.argv.slice(2)) {
  const { values } = parseArgs({ args: argv, options: {
    kind: { type: 'string' }, game: { type: 'string' }, out: { type: 'string' }, write: { type: 'boolean', default: false }
  } });
  if (!values.kind || !values.game || (!values.out === !values.write)) throw Error('USAGE: --kind pregame|review --game <nbaGameId> (--out <dir> | --write)');
  let outRoot;
  if (values.write) outRoot = path.join(repoRoot, 'site');
  else {
    outRoot = path.resolve(values.out);
    const site = path.join(repoRoot, 'site');
    if (outRoot === site || outRoot.startsWith(site + path.sep)) throw Error('PREVIEW_MUST_BE_OUTSIDE_SITE');
  }
  const r = await writePost(values.kind, values.game, { outRoot });
  const c = r.doc.post;
  const summary = { game: values.game, kind: values.kind, files: r.files, marker: c.marker, taipeiDate: c.taipeiDate,
    x: c.x_weighted_length, xAutolink: c.x_weighted_length_autolink, threads: c.threads_length, ig: c.ig_length,
    image: c.image.file + ' ' + c.image.width + 'x' + c.image.height, focusList: r.focus };
  console.log(JSON.stringify(summary, null, 2));
  return summary;
}

if (require.main === module) {
  main().catch(e => { console.error('FOCUS_SOCIAL_BLOCKED: ' + (e && e.message)); process.exitCode = 1; });
}

module.exports = {
  SCHEMA, ALLOWLIST_SCHEMA, LANG, KINDS, TITLES, DESKS, MARKER_RE, A_FILE, SOURCE_KIND,
  socialRel, imageRel, aRel, columnKey, marker, parseMarker, validEntry, readAllowlist,
  planPost, buildDocument, validateDocument, checkAgainstSources, loadInput, renderImage, writePost, main
};
