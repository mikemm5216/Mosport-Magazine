'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { test } = require('node:test');
const { canonical, sha256 } = require('../../site/js/contracts/contracts.js');
const { writeReadback } = require('../../scripts/desk-world-readback.js');
const schedule = require('../fixtures/a-handoff/schedule-0022600312.json');
const research = require('../fixtures/a-handoff/research-0022600312.json');
const projection = require('../fixtures/a-handoff/projection-0022600312.json');

test('writes an exclusive private record with a pinned research basis, and refuses invalid pins and paths', t => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'desk-world-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  t.mock.timers.enable({ apis: ['Date'], now: Date.parse('2026-11-30T15:20:00.000Z') });

  /* Isolate writeReadback from live site/data. The daily verify writes an
     official 0312 final, and this test's mocked clock is before tipoff, so
     result chronology would fail against the live tree. */
  const dataDir = path.join(dir, 'site-data');
  fs.mkdirSync(path.join(dataDir, 'schedules'), { recursive: true });
  fs.mkdirSync(path.join(dataDir, 'analysis'), { recursive: true });
  fs.writeFileSync(path.join(dataDir, 'schedules', '0022600312.json'), JSON.stringify(schedule));
  fs.writeFileSync(path.join(dataDir, 'analysis', '0022600312.json'), JSON.stringify(research));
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
  const options = { world, output, 'result-digest': resultDigest, 'data-dir': dataDir };
  assert.throws(() => writeReadback({ ...options, 'result-digest': 'b'.repeat(64) }), /Invalid pinned/);
  assert.throws(() => writeReadback({ ...options, output: path.join(__dirname, '../../data/blocked.json') }), /outside the checkout/);
  assert.throws(() => writeReadback(options), /NBA research file/);
  const initial = {
    schema: 'mosport-a/research-pick@1', nbaGameId: result.nbaGameId, espnGameId: result.espnGameId,
    away: schedule.game.away, home: schedule.game.home, tipoffAt: result.tipoffAt,
    stage: 'INITIAL', lockedAt: result.inputCutoffAt, dataCutoff: result.inputCutoffAt,
    personaId: 'season-record', personaVersion: '1', feature: 'SEASON_WIN_RATIO',
    awayRecord: null, homeRecord: null, pick: null, reason: 'RECORD_MISSING', baselinePick: 'HOME', priorDigest: null
  };
  options.initial = path.join(dir, 'initial.json');
  options['initial-digest'] = sha256(canonical(initial));
  fs.writeFileSync(options.initial, JSON.stringify(initial));
  const metric = (id, feature, direction, awayValue, homeValue, pick) => ({
    id, feature, direction, formulaVersion: 'nba-pregame-compare@1/' + direction,
    hypothesis: 'Pregame research fixture', awayValue, homeValue, pick
  });
  const exploration = {
    schema: 'mosport-a/exploration@2', nbaGameId: result.nbaGameId, espnGameId: result.espnGameId,
    tipoffAt: result.tipoffAt, away: initial.away, home: initial.home,
    initialDigest: options['initial-digest'], filedAt: result.completedAt,
    source: { url: schedule.source.originalUrl, observedAt: result.inputCutoffAt, sha256: 'd'.repeat(64) },
    desks: [metric('desk-1', 'chart.assists', 'higher', 13, 12, 'AWAY'),
      metric('desk-2', 'chart.turnovers', 'lower', 9, 9, null),
      metric('desk-3', 'chart.pointsSecondChance', 'higher', null, 12, null)]
  };
  options.exploration = path.join(dir, 'exploration.json');
  fs.writeFileSync(options.exploration, JSON.stringify(exploration));
  options['exploration-digest'] = sha256(canonical(exploration));
  assert.throws(() => writeReadback({ ...options, 'exploration-digest': 'a'.repeat(64) }), /Invalid pinned NBA exploration/);
  assert.equal(writeReadback(options).state, 'RECORDED');
  const parsed = JSON.parse(fs.readFileSync(output, 'utf8'));
  const { readbackDigest, ...body } = parsed;
  assert.equal(readbackDigest, sha256(canonical(body)));
  assert.equal(parsed.schema, 'mosport-b/desk-world-readback@2');
  assert.equal(parsed.desks['desk-1'].publishedPrediction.pick, schedule.game.away);
  assert.equal(parsed.desks['desk-1'].publishedPrediction.feature, 'chart.assists');
  assert.equal(parsed.desks['desk-2'].missingInput, 'TIED_FEATURE');
  assert.equal(parsed.desks['desk-3'].missingInput, 'MISSING_PREGAME_VALUE');
  const status = require('node:child_process').execFileSync(process.execPath,
    [path.join(__dirname, '../../scripts/content-chain-status.js'), '2026-11-30', '--private-readback', output, '--json']);
  const game = JSON.parse(status).games.find(g => g.nbaGameId === result.nbaGameId);
  assert.equal(game.researchDesks['desk-1'].independentResearch.feature, 'chart.assists');
  assert.equal(game.researchDesks['desk-1'].publishedPrediction.state, 'LOCKED');
  assert.equal(game.researchDesks['desk-3'].publishedPrediction.state, 'ABSTAINED');
  assert.throws(() => writeReadback(options), { code: 'EEXIST' });
  t.mock.timers.setTime(Date.parse('2026-11-30T23:45:00.000Z'));
  const late = path.join(dir, 'late.json');
  assert.equal(writeReadback({ ...options, output: late }).state, 'MATERIALS_ONLY');
  assert.equal(JSON.parse(fs.readFileSync(late, 'utf8')).desks['desk-1'].publishedPrediction, null);
});
