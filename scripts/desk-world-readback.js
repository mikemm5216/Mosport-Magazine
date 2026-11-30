'use strict';

const fs = require('node:fs');
const path = require('node:path');
const { parseArgs } = require('node:util');
const { canonical, parseInstant, sha256 } = require('../site/js/contracts/contracts.js');
const { readGameHandoff, loadTransfer, scheduleTeam } = require('./a-handoff-readback.js');
const { loadPregamePins } = require('./build-public-release.js');
const { pregameDigest } = require('./nba-daily-results.js');
const { editionGame } = require('../site/js/data/pregame-edition.js');
const { deskFields } = require('./content-chain-status.js');

function nbaResearch(options, world, schedule, cutoff, now) {
  const initialPin = options['initial-digest'];
  const explorationPin = options['exploration-digest'];
  if (!options.initial && !initialPin && !options.exploration && !explorationPin) {
    return { initial: null, exploration: null };
  }
  if (!options.initial || !initialPin || Boolean(options.exploration) !== Boolean(explorationPin)) {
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
  if (!options.exploration) return { initial, exploration: null };
  const record = JSON.parse(fs.readFileSync(options.exploration, 'utf8'));
  if (sha256(canonical(record)) !== explorationPin ||
      record.schema !== 'mosport-a/exploration@1' || record.initialDigest !== initialPin ||
      record.nbaGameId !== world.nbaGameId || record.espnGameId !== world.espnGameId ||
      parseInstant(record.tipoffAt) !== parseInstant(world.tipoffAt) ||
      record.home !== schedule.game.home || record.away !== schedule.game.away ||
      !(parseInstant(record.filedAt) > parseInstant(initial.lockedAt) &&
        parseInstant(record.filedAt) < cutoff && parseInstant(record.filedAt) <= parseInstant(now)) ||
      !(parseInstant(record.source?.observedAt) <= parseInstant(initial.lockedAt)) ||
      record.source?.url !== schedule.source.originalUrl ||
      !/^[0-9a-f]{64}$/.test(record.source?.sha256) ||
      !Array.isArray(record.desks) || record.desks.length !== 2 ||
      !['turnovers', 'second-chance'].every((id, i) => {
        const row = record.desks[i];
        return row?.id === id && row.version === '1' && [null, 'HOME', 'AWAY'].includes(row.pick) &&
          [row.awayValue, row.homeValue].every(n => n === null || (Number.isFinite(n) && n >= 0)) &&
          (row.pick === null || (row.awayValue !== null && row.homeValue !== null && row.awayValue !== row.homeValue));
      })) throw new Error('Invalid pinned NBA exploration');
  return { initial, exploration: record };
}

const deskComparison = {
  'season-record': 'has the higher season win ratio',
  turnovers: 'has fewer turnovers in the pinned pregame comparison',
  'second-chance': 'has more second-chance points in the pinned pregame comparison'
};

function explainDesk(id, pick, evidence, missingInput, agreement) {
  if (pick) {
    const agrees = agreement === null ? 'World supplied no comparable direction.'
      : agreement ? 'This agrees with World.' : 'This disagrees with World.';
    return `${pick} ${deskComparison[id]}. ${agrees}`;
  }
  if (missingInput === 'TIED_FEATURE' || missingInput === 'TIED')
    return 'Abstain. The pinned feature comparison is tied.';
  if (id === 'season-record')
    return 'Abstain. The pinned season records do not support a pick.';
  const metric = id === 'turnovers' ? 'turnover' : 'second-chance points';
  return evidence ? `Abstain. The pinned ${metric} comparison is missing a team value.`
    : `Abstain. No same-game NBA INITIAL and pinned pregame ${metric} evidence were supplied.`;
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
    binding = readGameHandoff(world.nbaGameId, values['handoff-dir']);
  }
  const { report, projection, schedule, research } = binding;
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
  const { initial, exploration } = nbaResearch(values, world, schedule, cutoff, new Date(now).toISOString());
  const lockedAt = new Date().toISOString();
  const issued = world.status === 'COMPUTED' && completed < cutoff;
  const canLock = issued && parseInstant(lockedAt) < cutoff;
  const worldDirection = scheduleTeam(world.direction);
  const season = research?.pregame?.researchPrediction;
  const desks = Object.fromEntries(Object.entries(deskFields).map(([id, feature]) => {
    let evidence = null;
    let pick = null;
    let basis = 'missing:' + feature;
    let missingInput = 'PINNED_NBA_INITIAL_AND_PREGAME_CHART_EXPLORATION';
    if (id === 'season-record') {
      missingInput = 'PINNED_SEASON_RECORD_PREGAME_INPUT';
      if (initial) {
        evidence = { origin: 'NBA_INITIAL', rule: 'season-record@1',
          inputs: { away: initial.awayRecord, home: initial.homeRecord },
          dataCutoff: initial.dataCutoff, researchLockedAt: initial.lockedAt };
        pick = initial.pick === 'HOME' ? schedule.game.home : initial.pick === 'AWAY' ? schedule.game.away : null;
        basis = 'sha256:' + values['initial-digest'];
        missingInput = initial.reason;
      } else if (season?.rule === 'season-record@1' && parseInstant(season.lockedAt) < cutoff &&
          parseInstant(season.evidence?.observedAt) <= parseInstant(season.lockedAt) &&
          parseInstant(season.lockedAt) <= parseInstant(lockedAt)) {
        evidence = { origin: research.origin, rule: season.rule, inputs: season.inputs,
          source: season.evidence, pregameDigest: pregameDigest(research), researchLockedAt: season.lockedAt };
        pick = season.pick;
        basis = 'site/data/analysis/' + world.nbaGameId + '.json#/pregame/researchPrediction';
        missingInput = season.abstainReason ?? 'SEASON_RECORD_PICK_UNAVAILABLE';
      }
    } else if (exploration && parseInstant(exploration.filedAt) <= parseInstant(lockedAt)) {
      const row = exploration.desks.find(desk => desk.id === id);
      evidence = { rule: 'v1', awayValue: row.awayValue, homeValue: row.homeValue,
        source: exploration.source, researchLockedAt: exploration.filedAt };
      pick = row.pick === 'HOME' ? schedule.game.home : row.pick === 'AWAY' ? schedule.game.away : null;
      basis = 'sha256:' + values['exploration-digest'] + '#/desks/' + exploration.desks.indexOf(row);
      missingInput = row.awayValue === null || row.homeValue === null ? 'PREGAME_CHART_' + feature : 'TIED_FEATURE';
    }
    if (![schedule.game.away, schedule.game.home].includes(pick)) pick = null;
    const agreesWithWorld = canLock && pick && worldDirection ? pick === worldDirection : null;
    return [id, {
      explanation: explainDesk(id, pick, evidence, missingInput, agreesWithWorld),
      evidence, missingInput: pick ? null : missingInput,
      publishedPrediction: canLock ? {
        worldResultRef: 'sha256:' + resultDigest, worldResultVersion: resultDigest,
        worldCompletedAt: world.completedAt, worldDirection, feature, basis,
        stance: pick ? 'PICK' : 'ABSTAIN',
        agreesWithWorld,
        missingInput: pick ? null : missingInput,
        ...(pick ? { pick } : {}), lockedAt
      } : null
    }];
  }));
  const payload = {
    schema: 'mosport-b/desk-world-readback@1', distributionEligibility: 'INTERNAL',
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
    recordedAt: lockedAt,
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
    const optionNames = ['world', 'result-digest', 'output', 'initial', 'initial-digest', 'exploration', 'exploration-digest', 'handoff-dir'];
    const options = Object.fromEntries(optionNames.map(name => [name, { type: 'string' }]));
    const { values } = parseArgs({ options });
    console.log(JSON.stringify(writeReadback(values)));
  }
  catch (error) { console.error(error.message); process.exitCode = 1; }
}
