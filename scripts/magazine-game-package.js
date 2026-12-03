/* Magazine's intake of one game's MOSPORT data package (Founder 2026-12-03 20:01, recorded on Mosport-NBA #200
 * comment 7378051418): MOSPORT supplies the data, features, picks and settlement; Magazine writes the four
 * articles (MOSPORT overall + three desks) from that same-game, same-version delivery and never fetches,
 * computes or fills in a pick.
 *
 * This module reads what MOSPORT has actually delivered and returns one view per game,
 * `mosport-media/game-package@1`, in which every item is either MOSPORT's value or listed under `missing`
 * with a reason. Contract: docs/contracts/MAGAZINE_GAME_PACKAGE_V1.md.
 *
 * What is read today:
 *   research   mosport-a/research-display@1   per-seat feature, values, sources and pick (site/js/data/research-display.js)
 *   projection mosport-a/handoff-projection@1 the World data version of the game and whether World issued a result
 *   result     mosport-b/game-result@1        the verified official final already on file
 * What has no MOSPORT format yet and is therefore always missing, never derived:
 *   the official MOSPORT pick of an issued World result, and every settlement (HIT / MISS / ABSTAIN).
 * A pick and a final score on file are NOT compared here: settlement is MOSPORT's.
 *
 * Pure: no file system, no network, no clock.
 */
'use strict';
const RD = require('../site/js/data/research-display.js');

const SCHEMA = 'mosport-media/game-package@1';
const PROJECTION_SCHEMA = 'mosport-a/handoff-projection@1';
const RESULT_SCHEMA = 'mosport-b/game-result@1';
const HEX64 = /^[a-f0-9]{64}$/;
const isObj = v => !!v && typeof v === 'object' && !Array.isArray(v);
const str = v => typeof v === 'string' && v.trim().length > 0;

/** Reasons Magazine itself assigns. A withheld seat carries MOSPORT's own reason code instead. */
const REASONS = Object.freeze({
  NO_PROJECTION: 'NO_PROJECTION_ON_FILE',
  PROJECTION_INVALID: 'PROJECTION_INVALID',
  WORLD_NOT_ISSUED: 'WORLD_NOT_ISSUED',
  WORLD_PICK_FORMAT: 'NO_MOSPORT_FORMAT_FOR_ISSUED_PICK',
  NO_RESULT: 'NO_OFFICIAL_RESULT_ON_FILE',
  RESULT_INVALID: 'OFFICIAL_RESULT_INVALID',
  NO_SETTLEMENT: 'NO_MOSPORT_SETTLEMENT_RECORD'
});

/**
 * @param input.research        the research-display file (required: it names the game)
 * @param input.researchDigest  the digest pinned from MOSPORT's separately reviewed delivery record
 * @param input.preview         true only for a PREVIEW_ONLY delivery in a local preview / partial acceptance
 * @param input.projection      the game's handoff projection, or undefined when none is on file
 * @param input.result          the verified official result file, or undefined
 * @param input.settlement      must be undefined: MOSPORT has published no settlement format
 * @returns { ok: true, package } or { ok: false, errors: [code] }. A refused input is unusable as a whole.
 */
function assemble(input = {}) {
  const { research, researchDigest, preview = false, projection, result } = input;
  if (Object.hasOwn(input, 'settlement') && input.settlement !== undefined) return { ok: false, errors: ['SETTLEMENT_FORMAT_UNKNOWN'] };
  if (!isObj(research)) return { ok: false, errors: ['RESEARCH_MISSING'] };
  const problems = RD.validate(research, { preview: preview === true });
  if (problems.length) return { ok: false, errors: problems.map(p => p.code) };
  if (typeof researchDigest !== 'string' || !HEX64.test(researchDigest) || RD.digest(research) !== researchDigest) return { ok: false, errors: ['RESEARCH_DIGEST_MISMATCH'] };

  const id = research.nbaGameId, { away, home } = research;
  const team = side => (side === 'HOME' ? home : side === 'AWAY' ? away : null);
  const missing = [];
  const miss = (item, reason) => { missing.push({ item, reason }); return null; };

  // Seats: MOSPORT's rows as delivered. A withheld seat keeps MOSPORT's reason; nothing replaces it.
  const desks = research.desks.slice().sort((a, b) => a.seat - b.seat).map(d => {
    if (d.displayEligible !== true) {
      miss('desk.' + d.seat, d.reason);
      return { seat: d.seat, featureId: d.featureId, state: 'WITHHELD', reason: d.reason };
    }
    return {
      seat: d.seat, featureId: d.featureId, state: 'ELIGIBLE', unit: d.unit,
      awayValue: { ...d.awayValue }, homeValue: { ...d.homeValue }, pick: team(d.pick),
      sources: d.sources.map(s => ({ kind: s.kind, url: s.url, observedAt: s.observedAt }))
    };
  });

  // World: the data version comes from the projection; the official pick only from an issued result.
  let world = null;
  if (projection === undefined) miss('world', REASONS.NO_PROJECTION);
  else if (!isObj(projection) || projection.schema !== PROJECTION_SCHEMA || projection.nbaGameId !== id ||
      projection.away !== away || projection.home !== home || !HEX64.test(String(projection.projectionSha256)) ||
      !isObj(projection.aPackage) || !str(projection.aPackage.schema) || !str(projection.aPackage.revision) ||
      !isObj(projection.worldCandidate) || !str(projection.worldCandidate.state)) miss('world', REASONS.PROJECTION_INVALID);
  else {
    world = {
      packageSchema: projection.aPackage.schema, dataVersion: projection.aPackage.revision,
      projectionSha256: projection.projectionSha256, state: projection.worldCandidate.state, pick: null
    };
    if (projection.worldCandidate.state === 'NOT_ISSUED') miss('world.pick', str(projection.worldCandidate.missingReason) ? projection.worldCandidate.missingReason : REASONS.WORLD_NOT_ISSUED);
    else miss('world.pick', REASONS.WORLD_PICK_FORMAT);   // an issued pick has no published shape: not guessed
  }

  // Official final: the verified result on file, as it stands. No winner, margin or comparison is derived.
  let final = null;
  if (result === undefined) miss('result', REASONS.NO_RESULT);
  else if (!isObj(result) || result.schema !== RESULT_SCHEMA || result.nbaGameId !== id || result.away !== away || result.home !== home ||
      result.status !== 'FINAL' || ![result.awayScore, result.homeScore].every(n => Number.isInteger(n) && n >= 0 && n < 400)) miss('result', REASONS.RESULT_INVALID);
  else final = { awayScore: result.awayScore, homeScore: result.homeScore, officialUrl: result.officialUrl || null, receiptRef: result.receiptRef || null };

  // Settlement: MOSPORT's. No record format exists, so every line is missing.
  miss('settlement.overall', REASONS.NO_SETTLEMENT);
  for (const d of desks) if (d.state === 'ELIGIBLE') miss('settlement.desk.' + d.seat, REASONS.NO_SETTLEMENT);

  return { ok: true, package: {
    schema: SCHEMA, nbaGameId: id, away, home, tipoffAt: research.tipoffAt,
    research: { schema: research.schema, digest: researchDigest, lockedAt: research.lockedAt, filedAt: research.filedAt,
      analysisState: research.analysisState, publicationEligibility: research.publicationEligibility },
    world, desks, result: final, settlement: null, missing
  } };
}

module.exports = { SCHEMA, REASONS, assemble };
