/*
 * Research display (mosport-a/research-display@1): A's locked per-game research rows. The shape follows the
 * contract A published on Mosport-NBA #199 (src/serving/researchDisplay.ts, first real delivery 0022600319 at
 * adfd97c): every desk carries seat, featureId, formulaVersion, direction, awayValue, homeValue, unit,
 * displayPrecision, pick, displayEligible, reason and sources. This file only checks and re-emits; it never
 * computes, adjusts or back-fills a pick or a value (AGENTS.md rule 1). A file with any other key is refused whole.
 *
 *  - A shown desk (displayEligible true) carries one of the three display units A has published, a HOME / AWAY
 *    pick, reason null and at least one source:
 *      WIN_LOSS_RECORD             SEASON_WIN_RATIO only; { wins, losses } on each side, precision 0
 *      PER_GAME_SEASON_AVERAGE     a chart.* count; a number per side, precision 1 (season per-game mean)
 *      SEASON_MADE_OVER_ATTEMPTED  a chart.* percentage; a fraction 0..1 per side, precision 3 (season makes / attempts)
 *    (Mosport-NBA #199 / #209, docs/operations/NBA-RESEARCH-PICK.md "Private Magazine display preview".) The two
 *    sides of a shown desk always differ: A never selects equal values. Any other unit is refused, not guessed.
 *  - A withheld desk (displayEligible false) carries A's reason and no value or pick: both values null, pick
 *    null. It is never drawn and its reason never reaches the page.
 *  - publicationEligibility PUBLIC is the only state the public build accepts. PREVIEW_ONLY is accepted only by
 *    an explicit preview call (opts.preview), used by the local preview build; it is never turned into PUBLIC.
 *
 * Shared by the build gate (scripts/build-public-release.js researchGate) and the browser
 * (js/pages/analysis-view.js loadResearch). Lock times and digests are verified here and never drawn.
 */
(function (root) {
  'use strict';
  var node = typeof module !== 'undefined' && module.exports;
  var C = node ? require('../contracts/contracts.js') : root.MOSPORT_CONTRACTS;
  var SCHEMA = 'mosport-a/research-display@1';
  var FILING_MARGIN_MS = 15 * 60 * 1000; // A's research filing cutoff: T-15
  var GAME_ID = /^00[246]\d{7}$/, TEAM = /^[A-Z]{3}$/, FEATURE = /^(SEASON_WIN_RATIO|chart\.[a-z][A-Za-z0-9]{0,63})$/;
  var RECORD_UNIT = 'WIN_LOSS_RECORD';
  /* Numeric units: display precision and the largest value a side may carry. */
  var NUMBER_UNITS = { PER_GAME_SEASON_AVERAGE: { precision: 1, max: 400 }, SEASON_MADE_OVER_ATTEMPTED: { precision: 3, max: 1 } };
  var REASON = /^[A-Z][A-Z0-9_]{1,63}$/;
  var DESK_KEYS = ['seat', 'featureId', 'formulaVersion', 'direction', 'awayValue', 'homeValue', 'unit', 'displayPrecision', 'pick', 'displayEligible', 'reason', 'sources'];
  var TOP_KEYS = ['schema', 'nbaGameId', 'away', 'home', 'tipoffAt', 'lockedAt', 'filedAt', 'analysisState', 'publicationEligibility', 'desks'];
  /* Source kind -> the only host it may point at. */
  var KINDS = { NBA_GAME_PAGE: 'www.nba.com', ESPN_SCOREBOARD: 'site.api.espn.com' };

  function own(o, k) { return Object.prototype.hasOwnProperty.call(o, k); }
  function isObj(v) { return !!v && typeof v === 'object' && !Array.isArray(v) && Object.getPrototypeOf(v) === Object.prototype; }
  function exact(o, required, optional) {
    if (!isObj(o)) return false;
    var allowed = required.concat(optional || []);
    return required.every(function (k) { return own(o, k); }) && Object.keys(o).every(function (k) { return allowed.indexOf(k) !== -1; });
  }
  function at(s) { return typeof s === 'string' ? C.parseInstant(s) : NaN; }
  function count(v) { return Number.isInteger(v) && v >= 0 && v <= 82; }

  /* A source is shown only when its URL is one this game's official pages can produce, on the host its kind names. */
  function officialPageUrl(url, id, kind) {
    if (typeof url !== 'string' || url.length > 300) return false;
    var u;
    try { u = new URL(url); } catch (e) { return false; }
    if (u.protocol !== 'https:' || u.username || u.password || u.port || u.hash || u.hostname !== KINDS[kind]) return false;
    if (u.hostname === 'www.nba.com') return new RegExp('^/game/[a-z0-9-]+-' + id + '$').test(u.pathname) && !u.search;
    return /^\/apis\/site\/v2\/sports\/basketball\/nba\/[A-Za-z0-9/_-]+$/.test(u.pathname) && /^(\?[A-Za-z0-9=&_-]*)?$/.test(u.search);
  }
  function sources(list, id, lockedAt, allowEmpty) {
    return Array.isArray(list) && (allowEmpty || list.length > 0) && list.length <= 6 && list.every(function (s) {
      return exact(s, ['kind', 'url', 'observedAt']) && own(KINDS, s.kind) && officialPageUrl(s.url, id, s.kind) &&
        Number.isFinite(at(s.observedAt)) && at(s.observedAt) <= lockedAt;
    });
  }
  function record(r) { return exact(r, ['wins', 'losses']) && count(r.wins) && count(r.losses); }
  function amount(v, unit) { return typeof v === 'number' && Number.isFinite(v) && v >= 0 && v <= unit.max; }
  function values(d) {
    if (d.unit === RECORD_UNIT) return d.featureId === 'SEASON_WIN_RATIO' && d.displayPrecision === 0 && record(d.awayValue) && record(d.homeValue);
    var unit = own(NUMBER_UNITS, d.unit) ? NUMBER_UNITS[d.unit] : null;
    return !!unit && d.featureId !== 'SEASON_WIN_RATIO' && d.displayPrecision === unit.precision &&
      amount(d.awayValue, unit) && amount(d.homeValue, unit) && d.awayValue !== d.homeValue;
  }
  function shown(d, id, lockedAt) {
    return values(d) && (d.pick === 'HOME' || d.pick === 'AWAY') && d.reason === null && sources(d.sources, id, lockedAt, false);
  }
  function withheld(d, id, lockedAt) {
    return d.awayValue === null && d.homeValue === null && d.pick === null && typeof d.reason === 'string' && REASON.test(d.reason) &&
      (d.unit === null || d.unit === RECORD_UNIT) && (d.displayPrecision === null || d.displayPrecision === 0) &&
      sources(d.sources, id, lockedAt, true);
  }
  function desk(d, id, lockedAt) {
    if (!exact(d, DESK_KEYS)) return false;
    if ([1, 2, 3].indexOf(d.seat) === -1 || ['higher', 'lower'].indexOf(d.direction) === -1) return false;
    if (typeof d.featureId !== 'string' || !FEATURE.test(d.featureId)) return false;
    if (typeof d.formulaVersion !== 'string' || !/^[A-Za-z0-9@./_-]{1,80}$/.test(d.formulaVersion)) return false;
    if (d.displayEligible === true) return shown(d, id, lockedAt);
    if (d.displayEligible === false) return withheld(d, id, lockedAt);
    return false;
  }

  /** Problems for a research-display file; [] when it may be considered.
      opts.game: the released schedule's { id, away, home, tipoff }. opts.preview: accept PREVIEW_ONLY (local preview build only). */
  function validate(raw, opts) {
    opts = opts || {};
    var now = opts.now == null ? Date.now() : at(opts.now);
    var bad = function (code) { return [{ code: code, path: 'research' }]; };
    if (!Number.isFinite(now)) return bad('NO_CLOCK');
    if (!exact(raw, TOP_KEYS) || raw.schema !== SCHEMA) return bad('RESEARCH_SHAPE');
    if (typeof raw.nbaGameId !== 'string' || !GAME_ID.test(raw.nbaGameId)) return bad('GAME_ID');
    if (![raw.away, raw.home].every(function (t) { return typeof t === 'string' && TEAM.test(t); }) || raw.away === raw.home) return bad('RESEARCH_TEAMS');
    var tip = at(raw.tipoffAt), locked = at(raw.lockedAt), filed = at(raw.filedAt);
    if (![tip, locked, filed].every(Number.isFinite)) return bad('RESEARCH_TIME');
    // source <= lock <= file < T-15 (the filing cutoff is A's; the preview evidence before tipoff is recorded apart).
    if (!(locked <= filed && filed < tip - FILING_MARGIN_MS)) return bad('RESEARCH_FILED_LATE');
    if (filed > now) return bad('RESEARCH_FROM_THE_FUTURE');
    if (raw.analysisState !== 'COMPLETE') return bad('RESEARCH_NOT_ELIGIBLE');
    if (raw.publicationEligibility === 'PREVIEW_ONLY') { if (opts.preview !== true) return bad('RESEARCH_PREVIEW_ONLY'); }
    else if (raw.publicationEligibility !== 'PUBLIC') return bad('RESEARCH_NOT_ELIGIBLE');
    var g = opts.game;
    if (g && (g.id !== raw.nbaGameId || g.away !== raw.away || g.home !== raw.home || at(g.tipoff) !== tip)) return bad('RESEARCH_GAME_MISMATCH');
    if (!Array.isArray(raw.desks) || raw.desks.length < 1 || raw.desks.length > 3 ||
        !raw.desks.every(function (d) { return desk(d, raw.nbaGameId, locked); })) return bad('RESEARCH_DESK');
    var seats = raw.desks.map(function (d) { return d.seat; }), features = raw.desks.map(function (d) { return d.featureId; });
    if (new Set(seats).size !== seats.length || new Set(features).size !== features.length) return bad('RESEARCH_DESK');
    return [];
  }

  function emitSources(list) { return list.map(function (s) { return { kind: s.kind, url: s.url, observedAt: s.observedAt }; }); }
  function emitValue(v) { return v === null || typeof v === 'number' ? v : { wins: v.wins, losses: v.losses }; }
  /** Whitelisted re-emit of a valid file. The gate ships this object only when it is canonically identical to the input. */
  function rebuild(raw) {
    return { schema: SCHEMA, nbaGameId: raw.nbaGameId, away: raw.away, home: raw.home, tipoffAt: raw.tipoffAt, lockedAt: raw.lockedAt, filedAt: raw.filedAt,
      analysisState: raw.analysisState, publicationEligibility: raw.publicationEligibility,
      desks: raw.desks.map(function (d) {
        return { seat: d.seat, featureId: d.featureId, formulaVersion: d.formulaVersion, direction: d.direction,
          awayValue: emitValue(d.awayValue), homeValue: emitValue(d.homeValue), unit: d.unit, displayPrecision: d.displayPrecision,
          pick: d.pick, displayEligible: d.displayEligible, reason: d.reason, sources: emitSources(d.sources) };
      }) };
  }
  function digest(raw) { return C.sha256(C.canonical(raw)); }

  /* Only A's shown desks are drawn; a withheld desk (tied, missing, unverified unit) is dropped whole. */
  function row(d) {
    return { featureId: d.featureId, unit: d.unit, displayPrecision: d.displayPrecision, awayValue: emitValue(d.awayValue), homeValue: emitValue(d.homeValue),
      pick: d.pick, sources: emitSources(d.sources) };
  }
  /** The page view, or null. expected: the digest the build index carries for this game. Lock times and reasons never leave
      this function. preview is true only for a PREVIEW_ONLY file accepted through opts.preview. */
  function view(raw, expected, opts) {
    if (typeof expected !== 'string' || !/^[0-9a-f]{64}$/.test(expected) || validate(raw, opts).length || digest(raw) !== expected) return null;
    var rows = raw.desks.slice().sort(function (a, b) { return a.seat - b.seat; })
      .filter(function (d) { return d.displayEligible === true; }).map(row);
    if (!rows.length) return null;
    return { nbaGameId: raw.nbaGameId, away: raw.away, home: raw.home, rows: rows, mosport: null, preview: raw.publicationEligibility === 'PREVIEW_ONLY' };
  }

  var api = { SCHEMA: SCHEMA, RECORD_UNIT: RECORD_UNIT, NUMBER_UNITS: NUMBER_UNITS, FILING_MARGIN_MS: FILING_MARGIN_MS, validate: validate, rebuild: rebuild, digest: digest, view: view };
  if (node) module.exports = api;
  else root.MOSPORT_RESEARCH_DISPLAY = api;
})(typeof window !== 'undefined' ? window : globalThis);
