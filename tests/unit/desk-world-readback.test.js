'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { test } = require('node:test');
const { canonical, sha256 } = require('../../site/js/contracts/contracts.js');
const { readGameHandoff } = require('../../scripts/a-handoff-readback.js');
const { writeReadback } = require('../../scripts/desk-world-readback.js');

test('writes an exclusive private record with a pinned research basis, and refuses invalid pins and paths', t => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'desk-world-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  t.mock.timers.enable({ apis: ['Date'], now: Date.parse('2026-11-30T15:20:00.000Z') });

  const { projection } = readGameHandoff('0022600312');
  const result = {
    schema: 'mosport-a/world-candidate-result@1', distributionEligibility: 'INTERNAL',
    publiclyEligible: false, publicationEligible: false,
    status: 'COMPUTED', runTiming: 'PRE_CUTOFF',
    nbaGameId: projection.nbaGameId, espnGameId: projection.espnGameId,
    away: projection.away, home: projection.home, tipoffAt: projection.tipoffAt,
    targetRevision: projection.aPackage.revision,
    inputCutoffAt: '2026-11-30T15:00:00.000Z', completedAt: '2026-11-30T15:10:00.000Z',
    direction: null, modelVersion: 'fixture', parameterVersion: 'fixture',
    inputsManifestSha256: 'a'.repeat(64)
  };
  const resultDigest = sha256(canonical(result));
  const world = path.join(dir, 'world.json');
  const output = path.join(dir, 'desks.json');
  fs.writeFileSync(world, canonical({ ...result, resultDigest }) + '\n');
  const options = { world, output, 'result-digest': resultDigest };
  assert.throws(() => writeReadback({ ...options, 'result-digest': 'b'.repeat(64) }), /Invalid pinned/);
  assert.throws(() => writeReadback({ ...options, output: path.join(__dirname, '../../data/blocked.json') }), /outside the checkout/);
  assert.equal(writeReadback(options).state, 'RECORDED');
  const parsed = JSON.parse(fs.readFileSync(output, 'utf8'));
  const { readbackDigest, ...body } = parsed;
  assert.equal(readbackDigest, sha256(canonical(body)));
  assert.equal(parsed.desks['season-record'].publishedPrediction.agreesWithWorld, null);
  assert.match(parsed.desks['season-record'].explanation, /higher season win ratio.*no comparable direction/);
  assert.match(parsed.desks.turnovers.explanation, /Abstain.*turnover evidence/);
  assert.match(parsed.desks['second-chance'].explanation, /Abstain.*second-chance points evidence/);
  assert.match(parsed.desks['season-record'].evidence.pregameDigest, /^[a-f0-9]{64}$/);
  assert.equal(parsed.desks.turnovers.publishedPrediction.stance, 'ABSTAIN');
  assert.equal(parsed.desks['second-chance'].publishedPrediction.stance, 'ABSTAIN');
  assert.throws(() => writeReadback(options), { code: 'EEXIST' });
  t.mock.timers.setTime(Date.parse('2026-11-30T23:45:00.000Z'));
  const late = path.join(dir, 'late.json');
  assert.equal(writeReadback({ ...options, output: late }).state, 'MATERIALS_ONLY');
  assert.equal(JSON.parse(fs.readFileSync(late, 'utf8')).desks['season-record'].publishedPrediction, null);
});
