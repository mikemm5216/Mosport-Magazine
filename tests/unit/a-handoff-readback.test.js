'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { readback, scheduleTeam } = require('../../scripts/a-handoff-readback.js');
const { ESPN_TO_NBA } = require('../../scripts/nba-daily-results.js');
const { canonical, sha256 } = require('../../site/js/contracts/contracts.js');
const fixture = require('../fixtures/a-handoff/synthetic.json');
/* Frozen pregame copies. The daily verify writes live 0312 results and a postgame
   append, then runs this suite; these tests must not read site/data for 0312. */
const schedule = require('../fixtures/a-handoff/schedule-0022600312.json');
const research = require('../fixtures/a-handoff/research-0022600312.json');

function run(mutate = () => {}, rehash = true) {
  const data = structuredClone({ ...fixture, schedule, research, id: schedule.game.gameId });
  mutate(data);
  const { id, projection, receipt } = data;
  if (rehash) {
    const { projectionSha256, ...body } = projection;
    projection.projectionSha256 = receipt.projectionSha256 = sha256(canonical(body));
  }
  return readback(id, projection, receipt, data.schedule, data.research);
}

test('reads the synthetic handoff against the schedule and frozen B research pin', () => {
  assert.equal(fixture.authentic, false);
  const report = run(undefined, false);
  assert.equal(report.verdict, 'PASS');
  assert.equal(report.projectionSha256, fixture.receipt.projectionSha256);
  assert.equal(report.scheduleMatch, true);
  assert.equal(report.researchRecordUntouched, true);
  assert.equal(report.postgame, 'PENDING_FINAL');
});

test('rejects a changed projection with its old digest', () => {
  assert.throws(() => run(({ projection }) => { projection.away = 'NYK'; }, false), /SHA-256 mismatch/);
});

test('rejects a receipt that disagrees with the projection', () => {
  assert.throws(() => run(({ receipt }) => { receipt.aCommit = 'd'.repeat(40); }), /Receipt mismatch for aCommit/);
});

test('rejects extra keys, unknown versions and probability fields', () => {
  assert.throws(() => run(({ projection }) => { projection.extra = true; }), /unexpected key extra/);
  assert.throws(() => run(({ projection }) => { projection.schema = 'mosport-a/handoff-projection@2'; }), /invalid schema/);
  assert.throws(() => run(({ projection }) => { projection.aPackage.producerVersion = 'world-package/3.0.0'; }), /invalid producerVersion/);
  assert.throws(() => run(({ projection }) => { projection.worldCandidate.homeWinProbability = 0.65; }), /unexpected key homeWinProbability/);
  assert.throws(() => run(({ projection }) => { projection.worldCandidate.missingReason = '65%'; }), /invalid missingReason/);
});

test('rejects schedule ID, tipoff and team mismatches', () => {
  assert.throws(() => run(({ schedule }) => { schedule.game.gameId = '0022600313'; }), /Schedule mismatch/);
  assert.throws(() => run(({ schedule }) => { schedule.game.tipoff = '2026-12-01T00:00:01Z'; }), /Schedule mismatch/);
  assert.throws(() => run(({ schedule }) => { schedule.game.away = 'NYK'; }), /Schedule mismatch/);
});

test('refuses a save at or after tipoff', () => {
  for (const savedAt of ['2026-12-01T00:00:00Z', '2026-12-01T00:00:01Z']) {
    assert.throws(() => run(({ projection, receipt }) => {
      projection.savedAt = receipt.savedAt = savedAt;
    }), /Saved at or after tipoff/);
  }
});

test('rejects edits to research origin, freeze time, sources and extra A fields', () => {
  assert.throws(() => run(({ research }) => { research.origin = 'MOSPORT-A'; }), /research record changed/);
  assert.throws(() => run(({ research }) => { research.pregame.frozenAt = '2026-11-30T05:23:31Z'; }), /research record changed/);
  assert.throws(() => run(({ research }) => { research.pregame.sources[1].label = 'A handoff'; }), /research record changed/);
  assert.throws(() => run(({ research }) => { research.aCommit = fixture.receipt.aCommit; }), /research record changed/);
});

test('joins a pinned final for the same game and preserves B’s verified postgame append', () => {
  const id = '0022600308';
  const entry = require('../../site/data/schedules/0022600308.json');
  const analysis = require('../../site/data/analysis/0022600308.json');
  const final = require('../../site/data/results/0022600308.json');
  const boxes = require('../../site/data/nba-game-boxes.json');
  const { projectionSha256: unused, ...body } = structuredClone(fixture.projection);
  Object.assign(body, {
    nbaGameId: id,
    espnGameId: final.espnGameId,
    away: entry.game.away,
    home: entry.game.home,
    tipoffAt: entry.game.tipoff,
    savedAt: '2026-11-29T12:00:00Z'
  });
  body.aPackage.packageId = 'mosport-a:espn:' + final.espnGameId;
  body.sources.forEach(source => { source.observedAt = '2026-11-29T11:55:00Z'; });
  const projectionSha256 = sha256(canonical(body));
  const projection = { ...body, projectionSha256 };
  const receipt = { ...fixture.receipt, nbaGameId: id, tipoffAt: body.tipoffAt, savedAt: body.savedAt, projectionSha256 };
  assert.deepEqual(readback(id, projection, receipt, entry, analysis, final, boxes).officialFinal, {
    away: final.away, home: final.home,
    score: { away: final.awayScore, home: final.homeScore },
    source: final.officialUrl
  });
  assert.throws(() => readback(id, projection, receipt, entry, analysis, { ...final, awayScore: 0 }, boxes), /Official final failed/);
});

test('normalizes ESPN team abbreviations onto B schedule codes', () => {
  assert.deepEqual(ESPN_TO_NBA, {
    GS: 'GSW', NO: 'NOP', NY: 'NYK', SA: 'SAS', UTAH: 'UTA', WSH: 'WAS', PHO: 'PHX', BRK: 'BKN'
  });
  for (const [espn, nba] of Object.entries(ESPN_TO_NBA)) {
    assert.equal(scheduleTeam(espn), nba);
  }
  assert.equal(scheduleTeam('SAS'), 'SAS');
  assert.equal(scheduleTeam('NOP'), 'NOP');
  const report = run(({ projection, schedule }) => {
    projection.away = 'SA';
    schedule.game.away = 'SAS';
  });
  assert.equal(report.verdict, 'PASS');
  assert.equal(report.scheduleMatch, true);
  assert.throws(() => run(({ projection }) => { projection.away = 'SA'; }), /Schedule mismatch/);
});

test('accepts the four-letter ESPN alias UTAH via the existing map and rejects unknown four-letter codes', () => {
  const report = run(({ projection, schedule }) => {
    projection.away = 'UTAH';
    schedule.game.away = 'UTA';
  });
  assert.equal(report.verdict, 'PASS');
  assert.equal(report.scheduleMatch, true);
  assert.throws(() => run(({ projection }) => { projection.away = 'ABCD'; }), /projection has invalid away/);
  assert.throws(() => run(({ projection }) => { projection.away = 'uta'; }), /projection has invalid away/);
});
