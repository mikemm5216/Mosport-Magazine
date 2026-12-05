/* Magazine's intake of one game's MOSPORT data package (Founder 2026-12-03 20:01, recorded on Mosport-NBA #200
 * comment 7378051418): MOSPORT supplies the data, features, picks and settlement; Magazine writes the four
 * articles (MOSPORT overall + three desks) from that same-game, same-version delivery and never fetches,
 * computes or fills in a pick.
 *
 * Input is MOSPORT's two per-game records and nothing else (Mosport-NBA docs/contracts/A-EDITORIAL-HANDOFF.md,
 * merged by Mosport-NBA #207):
 *   pregame   mosport-a/pregame-data@1    game, World data version, official pick or its absence, the three desks
 *   postgame  mosport-a/postgame-data@1   official final and the settlement of that same pregame record
 * The view returned, `mosport-media/game-package@1`, carries every item either as MOSPORT's value or under
 * `missing` with MOSPORT's own reason. Contract: docs/contracts/MAGAZINE_GAME_PACKAGE_V1.md.
 *
 * What is checked: the exact field set, each record's own digest (`dataSha256`), the pinned research display
 * (site/js/data/research-display.js), that `missing` lists exactly what the record lacks, and that the postgame
 * record settles this pregame record: same game, same digest, same seat, feature, formula version and pick.
 * What is not done: a pick and a score are never compared here. HIT / MISS / ABSTAIN is read from MOSPORT's
 * settlement as delivered.
 *
 * Pure: no file system, no network, no clock (`now` is passed in).
 */
'use strict';
const C = require('../site/js/contracts/contracts.js');
const RD = require('../site/js/data/research-display.js');

const SCHEMA = 'mosport-media/game-package@1';
const PREGAME = 'mosport-a/pregame-data@1';
const POSTGAME = 'mosport-a/postgame-data@1';
const RESULT = 'mosport-a/nba-official-result@1';
const HEX64 = /^[a-f0-9]{64}$/;
const REASON = /^[A-Z][A-Z0-9_]{2,63}$/;
const INSTANT = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/;
const DAY = /^\d{4}-\d{2}-\d{2}$/;
const OUTCOMES = ['HIT', 'MISS', 'ABSTAIN'];
const isObj = v => !!v && typeof v === 'object' && !Array.isArray(v) && Object.getPrototypeOf(v) === Object.prototype;
const exact = (o, keys) => isObj(o) && Object.keys(o).length === keys.length && keys.every(k => Object.hasOwn(o, k));
const str = v => typeof v === 'string' && v.length > 0 && v.length <= 200;
const sha = v => typeof v === 'string' && HEX64.test(v);
const reason = v => typeof v === 'string' && REASON.test(v);
const instant = v => typeof v === 'string' && INSTANT.test(v) && Number.isFinite(Date.parse(v));
const score = v => Number.isInteger(v) && v >= 0 && v < 400;
const side = v => v === 'HOME' || v === 'AWAY';
const same = (a, b) => C.canonical(a) === C.canonical(b);
/** A record's own digest: its canonical JSON without the digest field, as MOSPORT signs it. */
const selfDigest = record => { const { dataSha256: _, ...body } = record; return C.sha256(C.canonical(body)); };
const leagueDay = new Intl.DateTimeFormat('sv-SE', { timeZone: 'America/New_York', year: 'numeric', month: '2-digit', day: '2-digit' });

function identity(r) {
  return typeof r.leagueDate === 'string' && DAY.test(r.leagueDate) && typeof r.nbaGameId === 'string' && /^00[246]\d{7}$/.test(r.nbaGameId) &&
    [r.away, r.home].every(t => typeof t === 'string' && /^[A-Z]{3}$/.test(t)) && r.away !== r.home && instant(r.tipoffAt) &&
    leagueDay.format(Date.parse(r.tipoffAt)) === r.leagueDate;
}
function officialOk(o) {
  if (isObj(o) && o.status === 'NOT_ISSUED') return exact(o, ['status', 'reason']) && reason(o.reason);
  return exact(o, ['status', 'pick', 'issuedAt', 'issuanceSha256']) && o.status === 'ISSUED' && (o.pick === null || side(o.pick)) &&
    instant(o.issuedAt) && sha(o.issuanceSha256);
}

/** Problems of a pregame record; [] when Magazine may write from it. */
function checkPregame(r, { preview, now }) {
  if (!exact(r, ['schema', 'leagueDate', 'nbaGameId', 'away', 'home', 'tipoffAt', 'producedAt', 'pregame', 'world', 'official', 'analysis', 'missing', 'dataSha256']) ||
      r.schema !== PREGAME || !identity(r) || !instant(r.producedAt)) return ['PREGAME_SHAPE'];
  if (!sha(r.dataSha256) || selfDigest(r) !== r.dataSha256) return ['PREGAME_DIGEST_MISMATCH'];
  const tip = Date.parse(r.tipoffAt), produced = Date.parse(r.producedAt);
  if (!exact(r.pregame, ['schema', 'projectionSha256', 'savedAt']) || r.pregame.schema !== 'mosport-a/handoff-projection@1' ||
      !sha(r.pregame.projectionSha256) || !instant(r.pregame.savedAt) ||
      !exact(r.world, ['producerVersion', 'packageId', 'revision', 'fingerprint']) || !Object.values(r.world).every(str)) return ['PREGAME_SHAPE'];
  if (!officialOk(r.official)) return ['PREGAME_OFFICIAL_SHAPE'];
  // Pregame chronology, as MOSPORT's schema states it: everything cited precedes the delivery, and the delivery precedes tipoff.
  if (!(produced < tip) || Date.parse(r.pregame.savedAt) > produced ||
      (r.official.status === 'ISSUED' && Date.parse(r.official.issuedAt) > produced)) return ['PREGAME_CHRONOLOGY'];
  const expected = [];
  if (r.official.status === 'NOT_ISSUED') expected.push({ item: 'official.pick', reason: r.official.reason });
  const a = r.analysis;
  if (isObj(a) && a.status === 'UNAVAILABLE') {
    if (!exact(a, ['status', 'reason']) || !reason(a.reason)) return ['PREGAME_ANALYSIS_SHAPE'];
    expected.push({ item: 'analysis.desks', reason: a.reason });
  } else {
    if (!exact(a, ['status', 'projectionDigest', 'display']) || a.status !== 'A_ISSUED' || !sha(a.projectionDigest)) return ['PREGAME_ANALYSIS_SHAPE'];
    const problems = RD.validate(a.display, { preview: preview === true, now,
      game: { id: r.nbaGameId, away: r.away, home: r.home, tipoff: r.tipoffAt } });
    if (problems.length) return problems.map(p => p.code);
    if (RD.digest(a.display) !== a.projectionDigest) return ['RESEARCH_DIGEST_MISMATCH'];
    if (a.display.desks.length !== 3 || a.display.desks.some((d, i) => d.seat !== i + 1) || Date.parse(a.display.filedAt) > produced) return ['PREGAME_ANALYSIS_SHAPE'];
    for (const d of a.display.desks) if (d.displayEligible !== true) expected.push({ item: 'analysis.desk-' + d.seat, reason: d.reason });
  }
  if (!Array.isArray(r.missing) || !same(r.missing, expected)) return ['PREGAME_MISSING_LIST_MISMATCH'];
  return [];
}

/** Problems of a postgame record against the pregame record it must settle; [] when usable. */
function checkPostgame(p, pre) {
  if (!exact(p, ['schema', 'leagueDate', 'nbaGameId', 'away', 'home', 'tipoffAt', 'producedAt', 'result', 'settlement', 'missing', 'dataSha256']) ||
      p.schema !== POSTGAME || !identity(p) || !instant(p.producedAt)) return ['POSTGAME_SHAPE'];
  if (!sha(p.dataSha256) || selfDigest(p) !== p.dataSha256) return ['POSTGAME_DIGEST_MISMATCH'];
  if (['leagueDate', 'nbaGameId', 'away', 'home', 'tipoffAt'].some(k => p[k] !== pre[k])) return ['POSTGAME_GAME_MISMATCH'];
  const res = p.result;
  if (!exact(res, ['schema', 'receiptSha256', 'producedAt', 'awayScore', 'homeScore']) || res.schema !== RESULT || !sha(res.receiptSha256) ||
      !instant(res.producedAt) || !score(res.awayScore) || !score(res.homeScore) || res.awayScore === res.homeScore) return ['POSTGAME_RESULT_SHAPE'];
  if (!(Date.parse(pre.tipoffAt) < Date.parse(res.producedAt)) || Date.parse(res.producedAt) > Date.parse(p.producedAt)) return ['POSTGAME_CHRONOLOGY'];
  const s = p.settlement, expected = [];
  // A pregame record was delivered for this game, so "no pregame ticket" cannot be its settlement.
  if (!exact(s, ['status', 'pregame', 'official', 'desks']) || s.status !== 'SETTLED') return [isObj(s) && s.status === 'NO_PREGAME_TICKET' ? 'POSTGAME_DOES_NOT_SETTLE_THIS_PREGAME' : 'POSTGAME_SETTLEMENT_SHAPE'];
  if (!exact(s.pregame, ['schema', 'dataSha256']) || s.pregame.schema !== PREGAME || s.pregame.dataSha256 !== pre.dataSha256) return ['POSTGAME_DOES_NOT_SETTLE_THIS_PREGAME'];
  if (pre.official.status === 'NOT_ISSUED') {
    if (!same(s.official, pre.official)) return ['POSTGAME_SETTLEMENT_NOT_THE_PREGAME_TICKET'];
    expected.push({ item: 'settlement.official', reason: pre.official.reason });
  } else if (!exact(s.official, ['status', 'pick', 'outcome']) || s.official.status !== 'ISSUED' || s.official.pick !== pre.official.pick ||
      !OUTCOMES.includes(s.official.outcome)) return ['POSTGAME_SETTLEMENT_NOT_THE_PREGAME_TICKET'];
  if (pre.analysis.status === 'UNAVAILABLE') {
    if (!same(s.desks, pre.analysis)) return ['POSTGAME_SETTLEMENT_NOT_THE_PREGAME_TICKET'];
    expected.push({ item: 'settlement.desks', reason: pre.analysis.reason });
  } else {
    const rows = s.desks && s.desks.rows, desks = pre.analysis.display.desks;
    if (!exact(s.desks, ['status', 'projectionDigest', 'rows']) || s.desks.status !== 'A_ISSUED' || s.desks.projectionDigest !== pre.analysis.projectionDigest ||
        !Array.isArray(rows) || rows.length !== desks.length) return ['POSTGAME_SETTLEMENT_NOT_THE_PREGAME_TICKET'];
    for (let i = 0; i < rows.length; i++) {
      const row = rows[i], d = desks[i];
      if (!exact(row, ['seat', 'featureId', 'formulaVersion', 'pick', 'reason', 'outcome']) || !OUTCOMES.includes(row.outcome) ||
          row.seat !== d.seat || row.featureId !== d.featureId || row.formulaVersion !== d.formulaVersion || row.pick !== d.pick || row.reason !== d.reason ||
          (row.pick === null) !== (row.outcome === 'ABSTAIN')) return ['POSTGAME_SETTLEMENT_NOT_THE_PREGAME_TICKET'];
      if (row.reason !== null) expected.push({ item: 'settlement.desk-' + row.seat, reason: row.reason });
    }
  }
  if (!Array.isArray(p.missing) || !same(p.missing, expected)) return ['POSTGAME_MISSING_LIST_MISMATCH'];
  return [];
}

/**
 * @param input.pregame   MOSPORT's pregame-data record for the game (required: it names the game)
 * @param input.postgame  MOSPORT's postgame-data record for the same game, or undefined before it exists
 * @param input.preview   true only for a PREVIEW_ONLY display in a local preview or dry run; never for a public build
 * @param input.now       ISO instant used for the "not from the future" check
 * @returns { ok: true, package } or { ok: false, errors: [code] }. A refused input is unusable as a whole.
 */
function assemble(input = {}) {
  const { pregame, postgame, preview = false, now } = input;
  if (!isObj(pregame)) return { ok: false, errors: ['PREGAME_MISSING'] };
  if (typeof now !== 'string' || !Number.isFinite(Date.parse(now))) return { ok: false, errors: ['NO_CLOCK'] };
  let errors = checkPregame(pregame, { preview, now });
  if (errors.length) return { ok: false, errors };
  if (postgame !== undefined) {
    if (!isObj(postgame)) return { ok: false, errors: ['POSTGAME_SHAPE'] };
    errors = checkPostgame(postgame, pregame);
    if (errors.length) return { ok: false, errors };
  }

  const { away, home } = pregame;
  const team = s => (s === 'HOME' ? home : s === 'AWAY' ? away : null);
  const missing = pregame.missing.map(m => ({ item: m.item, reason: m.reason }));
  const display = pregame.analysis.status === 'A_ISSUED' ? pregame.analysis.display : null;
  // Seats: MOSPORT's rows as delivered. A withheld seat keeps MOSPORT's reason; nothing replaces it.
  const desks = display ? display.desks.map(d => d.displayEligible !== true
    ? { seat: d.seat, featureId: d.featureId, state: 'WITHHELD', reason: d.reason }
    : { seat: d.seat, featureId: d.featureId, state: 'ELIGIBLE', unit: d.unit, displayPrecision: d.displayPrecision,
      awayValue: isObj(d.awayValue) ? { ...d.awayValue } : d.awayValue, homeValue: isObj(d.homeValue) ? { ...d.homeValue } : d.homeValue,
      pick: team(d.pick), sources: d.sources.map(s => ({ kind: s.kind, url: s.url, observedAt: s.observedAt })) }) : [];

  let result = null, settlement = null;
  if (postgame === undefined) missing.push({ item: 'result', reason: 'NO_POSTGAME_DATA_DELIVERED' }, { item: 'settlement', reason: 'NO_POSTGAME_DATA_DELIVERED' });
  else {
    result = { awayScore: postgame.result.awayScore, homeScore: postgame.result.homeScore, receiptSha256: postgame.result.receiptSha256 };
    const s = postgame.settlement;
    settlement = { dataSha256: postgame.dataSha256,
      overall: s.official.status === 'ISSUED' ? s.official.outcome : null,
      desks: Object.fromEntries(s.desks.status === 'A_ISSUED' ? s.desks.rows.map(row => [row.seat, row.outcome]) : []) };
    for (const m of postgame.missing) missing.push({ item: m.item, reason: m.reason });
  }

  return { ok: true, package: {
    schema: SCHEMA, leagueDate: pregame.leagueDate, nbaGameId: pregame.nbaGameId, away, home, tipoffAt: pregame.tipoffAt,
    // One pregame record and one World data version under all four articles.
    pregame: { dataSha256: pregame.dataSha256, producedAt: pregame.producedAt },
    world: { producerVersion: pregame.world.producerVersion, packageId: pregame.world.packageId, dataVersion: pregame.world.revision,
      fingerprint: pregame.world.fingerprint, state: pregame.official.status,
      pick: pregame.official.status === 'ISSUED' ? team(pregame.official.pick) : null },
    research: display ? { digest: pregame.analysis.projectionDigest, publicationEligibility: display.publicationEligibility } : null,
    preview: !!display && display.publicationEligibility === 'PREVIEW_ONLY',
    desks, result, settlement, missing
  } };
}

module.exports = { SCHEMA, PREGAME, POSTGAME, assemble, checkPregame, checkPostgame };
