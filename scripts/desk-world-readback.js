'use strict';

const fs = require('node:fs');
const path = require('node:path');
const { parseArgs } = require('node:util');
const { canonical, parseInstant, sha256 } = require('../site/js/contracts/contracts.js');
const { readGameHandoff, loadTransfer, scheduleTeam } = require('./a-handoff-readback.js');
const { loadPregamePins } = require('./build-public-release.js');
const { pregameDigest } = require('./nba-daily-results.js');
const { editionGame } = require('../site/js/data/pregame-edition.js');
const { validateAssignments } = require('./research-desks.js');

function nbaResearch(options, world, schedule, cutoff, now) {
  const initialPin = options['initial-digest'];
  const explorationPin = options['exploration-digest'];
  if (!options.initial || !initialPin || !options.exploration || !explorationPin) {
    throw new Error('Supply each NBA research file with its trusted digest and bind exploration to INITIAL');
  }
  const initial = JSON.parse(fs.readFileSync(options.initial, 'utf8'));
  const edition = { games: { [world.nbaGameId]: {
    espnGameId: world.espnGameId, INITIAL: initial,
    pins: { schedule: sha256(canonical(schedule)), INITIAL: initialPin }
  } } };
  const validated = editionGame(edition, schedule, null, now);
  if (!validated?.stages.some(stage => stage.stage === 'INITIAL')) {
    throw new Error('Invalid pinned NBA INITIAL');
  }
  const record = JSON.parse(fs.readFileSync(options.exploration, 'utf8'));
  if (sha256(canonical(record)) !== explorationPin ||
      record.schema !== 'mosport-a/exploration@2' || record.initialDigest !== initialPin ||
      record.nbaGameId !== world.nbaGameId || record.espnGameId !== world.espnGameId ||
      parseInstant(record.tipoffAt) !== parseInstant(world.tipoffAt) ||
      record.home !== schedule.game.home || record.away !== schedule.game.away ||
      !(parseInstant(record.filedAt) >= parseInstant(initial.lockedAt) &&
        parseInstant(record.filedAt) < cutoff && parseInstant(record.filedAt) <= parseInstant(now)) ||
      !(parseInstant(record.source?.observedAt) <= parseInstant(initial.lockedAt)) ||
      record.source?.url !== schedule.source.originalUrl ||
      !/^[0-9a-f]{64}$/.test(record.source?.sha256) ||
      !validateAssignments(record.desks)) throw new Error('Invalid pinned NBA exploration');
  return record;
}

function writeReadback(values) {
  if (!values.world || !values['result-digest'] || !values.output) {
    throw new Error('Usage: node scripts/desk-world-readback.js --world <file> --result-digest <pin> --output <private file>');
  }
  const output = path.resolve(values.output);
  const outputDir = fs.realpathSync(path.dirname(output));
  const repo = fs.realpathSync(path.join(__dirname, '..'));
  if (outputDir === repo || outputDir.startsWith(repo + path.sep)) {
    throw new Error('Use a private output path outside the checkout');
  }
  let world;
  try {
    ({ value: world } = loadTransfer(values.world));
  } catch {
    throw new Error('Private World result could not be read as canonical JSON');
  }
  const { resultDigest, ...body } = world;
  if (world.schema !== 'mosport-a/world-candidate-result@1' ||
      world.distributionEligibility !== 'INTERNAL' || world.publiclyEligible !== false ||
      world.publicationEligible !== false || resultDigest !== values['result-digest'] ||
      sha256(canonical(body)) !== resultDigest ||
      !/^00[246]\d{7}$/.test(world.nbaGameId) ||
      !['COMPUTED', 'ABSTAIN', 'BLOCKED'].includes(world.status)) {
    throw new Error('Invalid pinned private World result');
  }
  const fallback = world.targetSource === 'B_SCHEDULE_ESPN';
  if (fallback && values['handoff-dir']) throw new Error('Conflicting schedule and A handoff provenance');
  const local = (kind, optional = false) => {
    try {
      return JSON.parse(fs.readFileSync(path.join(repo, 'site/data', kind, world.nbaGameId + '.json')));
    } catch (error) {
      if (optional && error.code === 'ENOENT') return null;
      throw error;
    }
  };
  let binding;
  if (fallback) {
    const schedule = local('schedules');
    const g = schedule.game;
    const research = local('analysis', true);
    if (research && (research.nbaGameId !== world.nbaGameId || research.origin !== 'TEMPLATE_V1' ||
        pregameDigest(research) !== loadPregamePins()[world.nbaGameId])) {
      throw new Error('Frozen B research record changed');
    }
    if (schedule.schema !== 'mosport-b/schedule-entry@1' || schedule.mode !== 'LIVE' ||
        g.gameId !== world.nbaGameId || g.status !== 'SCHEDULED' ||
        (schedule.contextSnapshot && schedule.contextSnapshot.gameId !== world.espnGameId)) {
      throw new Error('B schedule identity mismatch');
    }
    binding = {
      schedule, research,
      report: { packageRevision: 'sha256:' + sha256(canonical(schedule)), savedAt: schedule.source.observedAt },
      projection: { espnGameId: world.espnGameId, tipoffAt: g.tipoff, home: g.home, away: g.away }
    };
  } else {
    binding = readGameHandoff(world.nbaGameId, values['handoff-dir'], values['data-dir']);
  }
  const { report, projection, schedule } = binding;
  const tip = parseInstant(world.tipoffAt);
  const cutoff = tip - 900000;
  const completed = parseInstant(world.completedAt);
  const inputs = parseInstant(world.inputCutoffAt);
  const now = Date.now();
  if (world.targetRevision !== report.packageRevision ||
      world.espnGameId !== projection.espnGameId || tip !== parseInstant(projection.tipoffAt) ||
      world.home !== projection.home || world.away !== projection.away ||
      !(parseInstant(report.savedAt) < inputs && inputs < cutoff && inputs <= completed && completed <= now) ||
      world.runTiming !== (completed < cutoff ? 'PRE_CUTOFF' : 'POST_CUTOFF_VERIFICATION') ||
      ![world.away, world.home, null].includes(world.direction)) {
    throw new Error('World result does not match the handoff or its chronology');
  }
  const exploration = nbaResearch(values, world, schedule, cutoff, new Date(now).toISOString());
  const lockedAt = new Date().toISOString();
  const issued = world.status === 'COMPUTED' && completed < cutoff;
  const canLock = issued && parseInstant(lockedAt) < cutoff;
  const worldDirection = scheduleTeam(world.direction);
  const desks = Object.fromEntries(exploration.desks.map((row, i) => {
    const { id, feature, formulaVersion, direction, hypothesis, awayValue, homeValue } = row;
    const pick = row.pick === 'HOME' ? schedule.game.home : row.pick === 'AWAY' ? schedule.game.away : null;
    const missingInput = awayValue === null || homeValue === null ? 'MISSING_PREGAME_VALUE' : 'TIED_FEATURE';
    const basis = 'sha256:' + values['exploration-digest'] + '#/desks/' + i;
    const evidence = { feature, formulaVersion, direction, hypothesis, awayValue, homeValue,
      source: exploration.source, initialDigest: exploration.initialDigest, researchLockedAt: exploration.filedAt };
    const agreesWithWorld = canLock && pick && worldDirection ? pick === worldDirection : null;
    return [id, {
      explanation: pick ? `${pick} has the ${direction} value for ${feature}. ${hypothesis}`
        : `Abstain on ${feature}. ${missingInput === 'TIED_FEATURE' ? 'The values are tied.' : 'A pregame value is missing.'}`,
      researchSide: row.pick, researchPick: pick, evidence, missingInput: pick ? null : missingInput,
      publishedPrediction: canLock ? {
        worldResultRef: 'sha256:' + resultDigest, worldResultVersion: resultDigest,
        worldCompletedAt: world.completedAt, worldDirection, feature, formulaVersion, basis,
        stance: pick ? 'PICK' : 'ABSTAIN',
        agreesWithWorld,
        missingInput: pick ? null : missingInput,
        ...(pick ? { pick } : {}), lockedAt
      } : null
    }];
  }));
  const payload = {
    schema: 'mosport-b/desk-world-readback@2', distributionEligibility: 'INTERNAL',
    publiclyEligible: false, publicationEligible: false,
    nbaGameId: world.nbaGameId, espnGameId: world.espnGameId, tipoffAt: world.tipoffAt,
    targetSource: fallback ? 'B_SCHEDULE_ESPN' : 'A_HANDOFF',
    targetRevision: world.targetRevision, packageRevision: world.targetRevision,
    resultDigest, worldModelVersion: world.modelVersion, worldParameterVersion: world.parameterVersion,
    worldCandidate: {
      state: issued ? 'ISSUED' : 'NOT_ISSUED', distributionEligibility: 'INTERNAL',
      missingReason: issued ? null : world.status === 'COMPUTED' ? world.runTiming : world.status,
      inputVersion: world.inputsManifestSha256, resultVersion: resultDigest, completedAt: world.completedAt
    },
    explorationDigest: values['exploration-digest'], recordedAt: lockedAt,
    founderGap: 'World×desk combination rule',
    desks
  };
  const receipt = { ...payload, readbackDigest: sha256(canonical(payload)) };
  fs.writeFileSync(path.join(outputDir, path.basename(output)), canonical(receipt) + '\n', { mode: 0o600, flag: 'wx' });
  return { nbaGameId: world.nbaGameId, resultDigest, recordedAt: lockedAt,
    state: canLock ? 'RECORDED' : 'MATERIALS_ONLY' };
}

module.exports = { writeReadback };

if (require.main === module) {
  try {
    const optionNames = ['world', 'result-digest', 'output', 'initial', 'initial-digest', 'exploration', 'exploration-digest', 'handoff-dir', 'data-dir'];
    const options = Object.fromEntries(optionNames.map(name => [name, { type: 'string' }]));
    const { values } = parseArgs({ options });
    console.log(JSON.stringify(writeReadback(values)));
  }
  catch (error) { console.error(error.message); process.exitCode = 1; }
}
