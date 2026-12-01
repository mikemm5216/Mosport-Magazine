/*
 * Research display (mosport-a/research-display@1): A's locked per-game research rows, as agreed on
 * Mosport-NBA #198. This file only checks and re-emits; it never computes, adjusts or back-fills a pick
 * or a value (AGENTS.md rule 1). The field names follow the #198 draft and stay provisional until A
 * publishes the contract; a file with any other key is refused whole.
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
  var UNITS = ['record', 'per-game', 'count'];
  var REASON = /^[A-Z][A-Z0-9_]{1,63}$/;

  function own(o, k) { return Object.prototype.hasOwnProperty.call(o, k); }
  function isObj(v) { return !!v && typeof v === 'object' && !Array.isArray(v) && Object.getPrototypeOf(v) === Object.prototype; }
  function exact(o, required, optional) {
    if (!isObj(o)) return false;
    var allowed = required.concat(optional || []);
    return required.every(function (k) { return own(o, k); }) && Object.keys(o).every(function (k) { return allowed.indexOf(k) !== -1; });
  }
  function at(s) { return typeof s === 'string' ? C.parseInstant(s) : NaN; }
  function num(v) { return typeof v === 'number' && Number.isFinite(v) && v >= 0; }
  function count(v) { return Number.isInteger(v) && v >= 0 && v <= 82; }

  /* A source is shown only when its URL is one this game's official pages can produce. */
  function sourceUrl(url, id) {
    if (typeof url !== 'string' || url.length > 300) return false;
    var u;
    try { u = new URL(url); } catch (e) { return false; }
    if (u.protocol !== 'https:' || u.username || u.password || u.port || u.hash) return false;
    if (u.hostname === 'www.nba.com') return new RegExp('^/game/[a-z0-9-]+-' + id + '$').test(u.pathname) && !u.search;
    if (u.hostname === 'site.api.espn.com') return /^\/apis\/site\/v2\/sports\/basketball\/nba\/[A-Za-z0-9/_-]+$/.test(u.pathname) && /^(\?[A-Za-z0-9=&_-]*)?$/.test(u.search);
    return false;
  }
  function sources(list, id, lockedAt) {
    return Array.isArray(list) && list.length > 0 && list.length <= 6 && list.every(function (s) {
      return exact(s, ['url', 'observedAt']) && sourceUrl(s.url, id) && Number.isFinite(at(s.observedAt)) && at(s.observedAt) <= lockedAt;
    });
  }
  function side(v) { return v === null || num(v); }
  function record(r) {
    return exact(r, ['away', 'home']) && [r.away, r.home].every(function (x) { return exact(x, ['wins', 'losses']) && count(x.wins) && count(x.losses); });
  }
  function measured(x) {
    return typeof x.featureId === 'string' && FEATURE.test(x.featureId) && side(x.awayValue) && side(x.homeValue) &&
      UNITS.indexOf(x.unit) !== -1 && Number.isInteger(x.displayPrecision) && x.displayPrecision >= 0 && x.displayPrecision <= 2 &&
      (x.unit === 'record') === own(x, 'record') && (!own(x, 'record') || record(x.record));
  }
  function desk(d, id, lockedAt) {
    if (!exact(d, ['seat', 'featureId', 'formulaVersion', 'direction', 'awayValue', 'homeValue', 'unit', 'displayPrecision', 'pick', 'display', 'sources'], ['record'])) return false;
    if ([1, 2, 3].indexOf(d.seat) === -1 || ['higher', 'lower'].indexOf(d.direction) === -1) return false;
    if (typeof d.formulaVersion !== 'string' || !/^[A-Za-z0-9@./_-]{1,80}$/.test(d.formulaVersion)) return false;
    if ([null, 'HOME', 'AWAY'].indexOf(d.pick) === -1 || !measured(d)) return false;
    if (!exact(d.display, ['state'], ['reason']) || ['SHOW', 'HIDE'].indexOf(d.display.state) === -1) return false;
    if ((d.display.state === 'HIDE') !== own(d.display, 'reason') || (own(d.display, 'reason') && !REASON.test(d.display.reason))) return false;
    return sources(d.sources, id, lockedAt);
  }
  function official(m, id, lockedAt) {
    return exact(m, ['pick', 'featureId', 'awayValue', 'homeValue', 'unit', 'displayPrecision', 'sources'], ['record']) &&
      ['HOME', 'AWAY'].indexOf(m.pick) !== -1 && measured(m) && sources(m.sources, id, lockedAt);
  }

  /** Problems for a research-display file; [] when it may be considered. game: the released schedule's { id, away, home, tipoff }. */
  function validate(raw, opts) {
    opts = opts || {};
    var now = opts.now == null ? Date.now() : at(opts.now);
    var bad = function (code) { return [{ code: code, path: 'research' }]; };
    if (!Number.isFinite(now)) return bad('NO_CLOCK');
    if (!exact(raw, ['schema', 'nbaGameId', 'away', 'home', 'tipoffAt', 'lockedAt', 'filedAt', 'analysisState', 'publicationEligibility', 'desks'], ['mosport']) ||
        raw.schema !== SCHEMA) return bad('RESEARCH_SHAPE');
    if (typeof raw.nbaGameId !== 'string' || !GAME_ID.test(raw.nbaGameId)) return bad('GAME_ID');
    if (![raw.away, raw.home].every(function (t) { return typeof t === 'string' && TEAM.test(t); }) || raw.away === raw.home) return bad('RESEARCH_TEAMS');
    var tip = at(raw.tipoffAt), locked = at(raw.lockedAt), filed = at(raw.filedAt);
    if (![tip, locked, filed].every(Number.isFinite)) return bad('RESEARCH_TIME');
    // source <= lock <= file < T-15 (the filing cutoff is A's; the preview evidence before tipoff is recorded apart).
    if (!(locked <= filed && filed < tip - FILING_MARGIN_MS)) return bad('RESEARCH_FILED_LATE');
    if (filed > now) return bad('RESEARCH_FROM_THE_FUTURE');
    if (raw.analysisState !== 'COMPLETE' || raw.publicationEligibility !== 'PUBLIC') return bad('RESEARCH_NOT_ELIGIBLE');
    var g = opts.game;
    if (g && (g.id !== raw.nbaGameId || g.away !== raw.away || g.home !== raw.home || at(g.tipoff) !== tip)) return bad('RESEARCH_GAME_MISMATCH');
    if (!Array.isArray(raw.desks) || raw.desks.length < 1 || raw.desks.length > 3 ||
        !raw.desks.every(function (d) { return desk(d, raw.nbaGameId, locked); })) return bad('RESEARCH_DESK');
    var seats = raw.desks.map(function (d) { return d.seat; }), features = raw.desks.map(function (d) { return d.featureId; });
    if (new Set(seats).size !== seats.length || new Set(features).size !== features.length) return bad('RESEARCH_DESK');
    if (own(raw, 'mosport') && !official(raw.mosport, raw.nbaGameId, locked)) return bad('RESEARCH_OFFICIAL');
    return [];
  }

  function emitSources(list) { return list.map(function (s) { return { url: s.url, observedAt: s.observedAt }; }); }
  function emitMeasured(x) {
    var out = { featureId: x.featureId, awayValue: x.awayValue, homeValue: x.homeValue, unit: x.unit, displayPrecision: x.displayPrecision };
    if (own(x, 'record')) out.record = { away: { wins: x.record.away.wins, losses: x.record.away.losses }, home: { wins: x.record.home.wins, losses: x.record.home.losses } };
    return out;
  }
  /** Whitelisted re-emit of a valid file. The gate ships this object only when it is canonically identical to the input. */
  function rebuild(raw) {
    var out = { schema: SCHEMA, nbaGameId: raw.nbaGameId, away: raw.away, home: raw.home, tipoffAt: raw.tipoffAt, lockedAt: raw.lockedAt, filedAt: raw.filedAt,
      analysisState: raw.analysisState, publicationEligibility: raw.publicationEligibility,
      desks: raw.desks.map(function (d) {
        var display = { state: d.display.state };
        if (own(d.display, 'reason')) display.reason = d.display.reason;
        return Object.assign({ seat: d.seat }, emitMeasured(d), { formulaVersion: d.formulaVersion, direction: d.direction, pick: d.pick, display: display, sources: emitSources(d.sources) });
      }) };
    if (own(raw, 'mosport')) out.mosport = Object.assign({ pick: raw.mosport.pick }, emitMeasured(raw.mosport), { sources: emitSources(raw.mosport.sources) });
    return out;
  }
  function digest(raw) { return C.sha256(C.canonical(raw)); }

  /* A row is drawable only with a pick and both sides present; a tie, a missing side or A's HIDE drops it. */
  function drawable(x) {
    if (x.pick !== 'HOME' && x.pick !== 'AWAY') return false;
    if (x.unit === 'record') return true;
    return x.awayValue !== null && x.homeValue !== null && x.awayValue !== x.homeValue;
  }
  function row(x) { return Object.assign(emitMeasured(x), { pick: x.pick, sources: emitSources(x.sources) }); }
  /** The page view, or null. expected: the digest the build index carries for this game. Lock times never leave this function. */
  function view(raw, expected, opts) {
    if (typeof expected !== 'string' || !/^[0-9a-f]{64}$/.test(expected) || validate(raw, opts).length || digest(raw) !== expected) return null;
    var rows = raw.desks.slice().sort(function (a, b) { return a.seat - b.seat; })
      .filter(function (d) { return d.display.state === 'SHOW' && drawable(d); }).map(row);
    var mosport = own(raw, 'mosport') && drawable(raw.mosport) ? row(raw.mosport) : null;
    if (!rows.length && !mosport) return null;
    return { nbaGameId: raw.nbaGameId, away: raw.away, home: raw.home, rows: rows, mosport: mosport };
  }

  var api = { SCHEMA: SCHEMA, FILING_MARGIN_MS: FILING_MARGIN_MS, validate: validate, rebuild: rebuild, digest: digest, view: view };
  if (node) module.exports = api;
  else root.MOSPORT_RESEARCH_DISPLAY = api;
})(typeof window !== 'undefined' ? window : globalThis);
