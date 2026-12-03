/* Read-only checks of MOSPORT-A's editorial handoff (Mosport-NBA #200 / #201,
 * docs/contracts/A-EDITORIAL-HANDOFF.md at 61376805, schemas in src/serving/editorialHandoff.ts):
 *
 *   data/a-handoff/<ET league date>/focus.json                          mosport-a/focus@1
 *   data/a-handoff/<ET league date>/<nbaGameId>/postgame-review.json    mosport-a/postgame-review@1
 *
 * These functions repeat A's strict shape rules so that B refuses a file A itself would refuse. They never
 * compute, choose, reorder or fill anything (AGENTS.md rule 1): a file that fails is unusable as a whole.
 * B checks what the file alone can show (shape, distinct games, order, chronology, digest). It cannot check
 * and does not claim: the official slate cutoff, A's pregame receipts, or the provenance of a review's claims.
 * Pure: no file system, no network, no clock.
 */
'use strict';
const { canonical, sha256 } = require('../site/js/contracts/contracts.js');

const FOCUS_SCHEMA = 'mosport-a/focus@1';
const REVIEW_SCHEMA = 'mosport-a/postgame-review@1';
const PROJECTION_SCHEMA = 'mosport-a/handoff-projection@1';
const RESULT_SCHEMA = 'mosport-a/nba-official-result@1';
const RESEARCH_SCHEMA = 'mosport-a/research-display@1';

const GAME_ID = /^00[245]\d{7}$/;
const TEAM = /^[A-Z0-9]{2,4}$/;
const HEX64 = /^[a-f0-9]{64}$/;
const DATE = /^\d{4}-\d{2}-\d{2}$/;
/* A writes UTC instants with milliseconds (zod datetime, precision 3). */
const INSTANT = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/;
/* A's own refusal of placeholder review text, repeated so B never posts one. */
const PLACEHOLDER = /^(?:todo|tbd|placeholder|lorem ipsum|unknown|n\/?a|待補|未交付|佔位|占位)(?:[\s\p{P}]*$|\s*[:：])/iu;

const isObj = v => !!v && typeof v === 'object' && !Array.isArray(v) && Object.getPrototypeOf(v) === Object.prototype;
const exact = (o, required, optional = []) => isObj(o) && required.every(k => Object.hasOwn(o, k)) &&
  Object.keys(o).every(k => required.includes(k) || optional.includes(k));
const digestOk = v => typeof v === 'string' && HEX64.test(v) && new Set(v).size > 1;
const at = v => (typeof v === 'string' && INSTANT.test(v) ? Date.parse(v) : NaN);
const isDate = v => typeof v === 'string' && DATE.test(v) && new Date(v + 'T00:00:00Z').toISOString().slice(0, 10) === v;
const taipeiDate = ms => new Intl.DateTimeFormat('sv-SE', { timeZone: 'Asia/Taipei', year: 'numeric', month: '2-digit', day: '2-digit' }).format(ms);
/** The digest A uses (canonical JSON, sha256). */
const digest = value => sha256(canonical(value));

function pregameOk(p) {
  return exact(p, ['schema', 'projectionSha256', 'savedAt']) && p.schema === PROJECTION_SCHEMA &&
    digestOk(p.projectionSha256) && Number.isFinite(at(p.savedAt));
}

/** Problems of a focus file; [] when A's schema would accept it. */
function validateFocus(raw) {
  if (!exact(raw, ['schema', 'leagueDate', 'taipeiPublicationDate', 'lockedAt', 'games', 'focusSha256']) || raw.schema !== FOCUS_SCHEMA) return ['FOCUS_SHAPE'];
  const e = [];
  if (!isDate(raw.leagueDate) || !isDate(raw.taipeiPublicationDate)) e.push('FOCUS_DATE');
  const lock = at(raw.lockedAt);
  if (!Number.isFinite(lock)) e.push('FOCUS_LOCK');
  if (!Array.isArray(raw.games) || raw.games.length < 1 || raw.games.length > 3) return e.concat('FOCUS_GAMES');
  for (const g of raw.games) {
    if (!exact(g, ['nbaGameId', 'away', 'home', 'tipoffAt', 'selection', 'pregame']) ||
        typeof g.nbaGameId !== 'string' || !GAME_ID.test(g.nbaGameId) ||
        ![g.away, g.home].every(t => typeof t === 'string' && TEAM.test(t)) ||
        !['A_SELECTED', 'A_FILL_IN'].includes(g.selection) || !pregameOk(g.pregame)) return e.concat('FOCUS_GAME_SHAPE');
  }
  if (new Set(raw.games.map(g => g.nbaGameId)).size !== raw.games.length) e.push('FOCUS_GAMES_NOT_DISTINCT');
  if (new Set(raw.games.map(g => g.pregame.projectionSha256)).size !== raw.games.length) e.push('FOCUS_PROJECTIONS_NOT_DISTINCT');
  raw.games.forEach((g, i) => {
    const tip = at(g.tipoffAt);
    const prev = raw.games[i - 1];
    if (prev && prev.selection === 'A_FILL_IN') {
      const prevTip = at(prev.tipoffAt);
      // Selections come first; fill-ins follow in ascending tipoff, then ascending game id.
      if (g.selection === 'A_SELECTED' || tip < prevTip || (tip === prevTip && g.nbaGameId < prev.nbaGameId)) e.push('FOCUS_ORDER');
    }
    if (g.away === g.home || !Number.isFinite(tip) || taipeiDate(tip) !== raw.taipeiPublicationDate ||
        !(lock < tip) || !(at(g.pregame.savedAt) <= lock)) e.push('FOCUS_CHRONOLOGY');
  });
  const { focusSha256, ...body } = raw;
  if (!digestOk(focusSha256) || digest(body) !== focusSha256) e.push('FOCUS_DIGEST');
  return [...new Set(e)];
}

/** Problems of a postgame review file; [] when A's schema would accept it. */
function validateReview(raw) {
  if (!exact(raw, ['schema', 'leagueDate', 'nbaGameId', 'tipoffAt', 'draftedAt', 'result', 'analysis', 'body'], ['pregame']) ||
      raw.schema !== REVIEW_SCHEMA) return ['REVIEW_SHAPE'];
  const e = [];
  if (!isDate(raw.leagueDate)) e.push('REVIEW_DATE');
  if (typeof raw.nbaGameId !== 'string' || !GAME_ID.test(raw.nbaGameId)) e.push('REVIEW_GAME_ID');
  const tip = at(raw.tipoffAt), drafted = at(raw.draftedAt);
  if (!Number.isFinite(tip) || !Number.isFinite(drafted)) e.push('REVIEW_TIME');
  if (Object.hasOwn(raw, 'pregame') && !pregameOk(raw.pregame)) return e.concat('REVIEW_PREGAME');
  const r = raw.result;
  if (!exact(r, ['schema', 'receiptSha256', 'producedAt']) || r.schema !== RESULT_SCHEMA || !digestOk(r.receiptSha256) ||
      !Number.isFinite(at(r.producedAt))) return e.concat('REVIEW_RESULT');
  const a = raw.analysis;
  const unavailable = exact(a, ['status']) && a.status === 'UNAVAILABLE';
  const issued = exact(a, ['status', 'schema', 'projectionDigest']) && a.status === 'A_ISSUED' && a.schema === RESEARCH_SCHEMA && digestOk(a.projectionDigest);
  if (!unavailable && !issued) return e.concat('REVIEW_ANALYSIS');
  if (typeof raw.body !== 'string' || !/[\p{L}\p{N}]/u.test(raw.body) || PLACEHOLDER.test(raw.body.trim())) e.push('REVIEW_BODY');
  if (issued && !raw.pregame) e.push('REVIEW_PREGAME_REQUIRED');
  if (raw.pregame && !(at(raw.pregame.savedAt) < tip)) e.push('REVIEW_PREGAME_AFTER_TIPOFF');
  // Tipoff, then the official result, then A's draft.
  if (!(at(r.producedAt) > tip) || !(drafted >= at(r.producedAt))) e.push('REVIEW_CHRONOLOGY');
  return [...new Set(e)];
}

module.exports = {
  FOCUS_SCHEMA, REVIEW_SCHEMA, PROJECTION_SCHEMA, RESULT_SCHEMA, RESEARCH_SCHEMA,
  validateFocus, validateReview, digest, taipeiDate
};
