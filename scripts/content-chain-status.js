'use strict';

const fs = require('node:fs');
const path = require('node:path');
const { createHash } = require('node:crypto');
const { parseArgs } = require('node:util');
const { canonical, sha256 } = require('../site/js/contracts/contracts.js');

const { deskIds: assignedIds, validateAssignments } = require('./research-desks.js');

const etDay = new Intl.DateTimeFormat('en-CA', { timeZone: 'America/New_York' });
const deskFields = {
  'season-record': 'SEASON_WIN_RATIO', turnovers: 'turnovers', 'second-chance': 'pointsSecondChance'
};
const deskIds = Object.keys(deskFields);
const slots = ['mosport.main', ...deskIds.map(id => 'desk.' + id)];
const suppressed = /[%％‰]|probability|odds|winprob|勝率|機率/i;

function metadata(value) {
  return typeof value === 'string' && value.trim() && !suppressed.test(value) ? value : null;
}

function optional(read) {
  try {
    return read();
  } catch (error) {
    if (error.code === 'ENOENT') return null;
    throw error;
  }
}

function load(root, relative) {
  const bytes = optional(() => fs.readFileSync(path.join(root, relative)));
  if (!bytes) return null;
  try {
    return { path: relative, bytes, data: JSON.parse(bytes) };
  } catch {
    throw new Error('Invalid JSON in ' + relative);
  }
}

function reportWorld(readback, projection) {
  const candidate = readback?.worldCandidate ?? projection?.worldCandidate;
  const state = metadata(candidate?.state) ?? 'UNKNOWN';
  return {
    state,
    distributionEligibility: metadata(candidate?.distributionEligibility),
    missingReason: metadata(candidate?.missingReason),
    packageRevision: metadata(readback?.packageRevision ?? projection?.aPackage?.revision),
    inputVersion: metadata(candidate?.inputVersion),
    resultVersion: state === 'ISSUED' ? metadata(candidate.resultVersion) : null,
    completedAt: state === 'ISSUED' ? metadata(candidate.completedAt) : null
  };
}

function reportPublishedPrediction(record, world, feature, cutoff) {
  const issued = world.state === 'ISSUED';
  const worldResultVersion = metadata(record?.worldResultVersion);
  const lockedAt = metadata(record?.lockedAt);
  const basis = metadata(record?.basis);
  const pick = /^[A-Z]{2,3}$/.test(record?.pick) ? record.pick : null;
  const lockTime = Date.parse(lockedAt);
  const completedAt = Date.parse(world.completedAt);
  let state = issued ? 'AWAITING_DESK_LOCK' : 'MATERIALS_ONLY';
  if (issued && Number.isFinite(lockTime)) {
    if (worldResultVersion !== world.resultVersion || !worldResultVersion ||
        !Number.isFinite(completedAt) || lockTime < completedAt) {
      state = 'INVALID_WORLD_REF';
    } else if (lockTime >= Date.parse(cutoff)) {
      state = 'LATE';
    } else if (record.feature === feature && basis) {
      state = 'LOCKED';
    }
  }
  return { state, worldResultVersion, worldCompletedAt: world.completedAt, feature, basis, pick, lockedAt, cutoff };
}

function reportArticles(pregame, entries, world, researchDesks, articleSlots = slots) {
  const issued = world.state === 'ISSUED';
  const articles = Object.fromEntries(articleSlots.map((slot, index) => {
    const article = entries[index];
    const claimsWorld = typeof article?.worldVersion === 'string' && !!article.worldVersion.trim();
    const preparedAt = Date.parse(article?.preparedAt);
    const completedAt = Date.parse(world.completedAt);
    const violation = claimsWorld && (!issued || preparedAt < completedAt);
    const ready = claimsWorld && issued && world.inputVersion &&
      article.worldVersion === world.resultVersion && preparedAt >= completedAt;
    const status = violation ? 'ORDER_VIOLATION' : ready ? 'READY' :
      article ? 'NOT_WORLD_BOUND' : issued ? 'MISSING_ARTICLE' : 'PENDING_ANALYSIS';
    return [slot, status];
  }));
  const publishRecordId = metadata(pregame?.publishRecord?.id);
  const publishedAt = metadata(pregame?.publishRecord?.publishedAt);
  const publishTime = Date.parse(publishedAt);
  const publishedTogether = !!publishRecordId && Number.isFinite(publishTime) &&
    entries.every(article => article?.publishRecordId === publishRecordId);
  const predictions = Object.values(researchDesks).map(desk => desk.publishedPrediction);
  const prerequisites = [world.completedAt, ...entries.map(article => article?.preparedAt),
    ...predictions.map(prediction => prediction.lockedAt)];
  const prematurePublish = publishedTogether && (!issued || prerequisites.some(at => Date.parse(at) > publishTime));
  const statuses = Object.values(articles);
  const violation = statuses.includes('ORDER_VIOLATION') || prematurePublish ||
    predictions.some(prediction => ['INVALID_WORLD_REF', 'INVALID_DESK_RECORD', 'LATE'].includes(prediction.state));
  const complete = publishedTogether && statuses.every(status => status === 'READY') &&
    predictions.every(prediction => prediction.state === 'LOCKED');
  const articleSet = violation ? 'ORDER_VIOLATION' : complete ? 'COMPLETE' :
    issued ? 'WORLD_DONE_ARTICLES_MISSING' : 'PENDING_ANALYSIS';
  return {
    articles, articleSet, publishedTogether,
    publishRecord: publishedTogether ? { id: publishRecordId, publishedAt } : null,
    publicationNote: publishedTogether ? 'Four articles reference one publish record' : 'No shared publish record for all four articles'
  };
}

function researchLock(rule, feature, prediction, cutoff, source, missingState) {
  const lockedAt = metadata(prediction?.lockedAt);
  const pick = /^[A-Z]{2,3}$/.test(prediction?.pick) ? prediction.pick : null;
  const abstainReason = metadata(prediction?.abstainReason);
  let lockState = missingState;
  if (Number.isFinite(Date.parse(lockedAt))) {
    if (pick) lockState = 'LOCKED';
    else if (abstainReason || prediction?.abstained) lockState = 'ABSTAINED';
  }
  return {
    rule, feature, lockState, pick, abstainReason, lockedAt, cutoff,
    lockedBeforeCutoff: Date.parse(lockedAt) < Date.parse(cutoff), source
  };
}

function reportResearch(root, id, analysis, cutoff) {
  const prediction = analysis?.data.pregame?.researchPrediction;
  const initial = load(root, id + '/initial.json')?.data;
  const exploration = load(root, id + '/exploration.json');
  const record = exploration?.data;
  // The owner-edition export names these records <game ID>/{initial,exploration}.json.
  const localExploration = record?.schema === 'mosport-a/exploration@1' &&
    record.nbaGameId === id && initial?.nbaGameId === id &&
    Date.parse(record.tipoffAt) === Date.parse(cutoff) &&
    Date.parse(record.filedAt) > Date.parse(initial.lockedAt);
  const research = {
    'season-record': researchLock('season-record@1', deskFields['season-record'],
      prediction?.rule === 'season-record@1' ? prediction : null, cutoff, analysis?.path ?? null, 'NOT_LOCKED')
  };
  for (const desk of deskIds.slice(1)) {
    const row = localExploration && record.desks?.find(entry => entry.id === desk && entry.version === '1');
    const pick = row?.pick === 'AWAY' ? record.away : row?.pick === 'HOME' ? record.home : null;
    research[desk] = researchLock('v1', deskFields[desk], row ? {
      lockedAt: record.filedAt, pick, abstained: row.pick === null
    } : null, cutoff, row ? exploration.path : null, row ? 'NOT_LOCKED' : 'NOT_IN_REPO');
  }
  return research;
}

function gameTimes(root) {
  const times = new Map();
  for (const directory of ['site/data/schedules', 'site/data/analysis']) {
    const files = optional(() => fs.readdirSync(path.join(root, directory))) ?? [];
    for (const file of files.filter(name => /^\d{10}\.json$/.test(name))) {
      const id = path.basename(file, '.json');
      if (times.has(id)) continue;
      const record = load(root, directory + '/' + file)?.data;
      const tipoffAt = record?.game?.tipoff ?? record?.tipoffAt;
      if (Number.isFinite(Date.parse(tipoffAt))) times.set(id, tipoffAt);
    }
  }
  return times;
}

function reportGame(root, date, id, tipoffAt, privateReadback, externalHandoff) {
  const analysis = load(root, 'site/data/analysis/' + id + '.json');
  const pregame = analysis?.data.pregame;
  const handoff = 'data/a-handoff/' + date + '/' + id + '/';
  const receipt = load(root, handoff + 'receipt.json');
  const storedWorld = reportWorld(load(root, handoff + 'b-readback.json')?.data,
    load(root, handoff + 'projection.json')?.data);
  const privateGame = privateReadback?.nbaGameId === id ? privateReadback : null;
  if (privateGame) {
    const schedule = load(root, 'site/data/schedules/' + id + '.json')?.data;
    const revision = privateGame.targetSource === 'B_SCHEDULE_ESPN' && schedule
      ? 'sha256:' + sha256(canonical(schedule))
      : receipt?.data.packageRevision ??
        (externalHandoff?.nbaGameId === id ? externalHandoff.packageRevision : null);
    if (Date.parse(privateGame.tipoffAt) !== Date.parse(tipoffAt) ||
        privateGame.targetRevision !== revision) {
      throw new Error('Private readback does not match the scheduled game provenance');
    }
  }
  const world = privateGame ? reportWorld(privateGame) : storedWorld;
  const editorial = load(root, 'site/data/editorial/' + id + '.json')?.data;
  const editorialPregame = editorial?.nbaGameId === id ? editorial.editorial?.pregame : null;
  const assigned = privateGame?.schema === 'mosport-b/desk-world-readback@2';
  const ids = assigned ? assignedIds : deskIds;
  const deskArticles = ids.map(desk => editorialPregame?.desks?.find(article => article.id === desk));
  const independentResearch = assigned ? {} : reportResearch(root, id, analysis, tipoffAt);
  const researchDesks = Object.fromEntries(ids.map((desk, index) => {
    const record = privateGame
      ? privateGame.desks[desk]?.publishedPrediction
      : deskArticles[index]?.publishedPrediction;
    const cutoff = privateGame ? new Date(Date.parse(tipoffAt) - 900000).toISOString() : tipoffAt;
    const evidence = assigned ? privateGame.desks[desk].evidence : null;
    const feature = assigned ? evidence.feature : deskFields[desk];
    if (assigned) {
      const row = privateGame.desks[desk];
      independentResearch[desk] = researchLock(evidence.formulaVersion, feature, {
        lockedAt: evidence.researchLockedAt, pick: row.researchPick,
        abstained: row.researchPick === null, abstainReason: row.missingInput
      }, cutoff, privateGame.explorationDigest, 'NOT_LOCKED');
    }
    const prediction = reportPublishedPrediction(record, world, feature, cutoff);
    if (privateGame && prediction.state === 'LOCKED') {
      if (record.worldResultRef !== 'sha256:' + world.resultVersion ||
          record.worldCompletedAt !== world.completedAt) prediction.state = 'INVALID_WORLD_REF';
      else if (record.stance === 'ABSTAIN' && !prediction.pick && metadata(record.missingInput)) {
        prediction.state = 'ABSTAINED';
        prediction.missingInput = record.missingInput;
      } else if (record.stance !== 'PICK' || !prediction.pick) {
        prediction.state = 'INVALID_DESK_RECORD';
      }
    }
    return [desk, { independentResearch: independentResearch[desk], publishedPrediction: prediction }];
  }));
  const origin = metadata(analysis?.data.origin);
  const template = origin === 'TEMPLATE_V1';
  return {
    nbaGameId: id,
    tipoffAt,
    mediaIntake: analysis ? {
      path: analysis.path,
      fileSha256: createHash('sha256').update(analysis.bytes).digest('hex'),
      origin,
      frozenAt: metadata(pregame?.frozenAt),
      sources: (pregame?.sources ?? []).map(source => ({
        label: metadata(source.label), url: metadata(source.url), observedAt: metadata(source.observedAt)
      }))
    } : { status: 'MISSING' },
    aHandoff: receipt ? {
      evidence: 'TRANSPORT',
      path: receipt.path,
      savedAt: metadata(receipt.data.savedAt),
      runContext: metadata(receipt.data.runContext),
      runId: Number.isSafeInteger(receipt.data.runId) ? receipt.data.runId : metadata(receipt.data.runId),
      projectionSha256: metadata(receipt.data.projectionSha256),
      packageRevision: metadata(receipt.data.packageRevision)
    } : { evidence: 'TRANSPORT', status: 'NOT_ON_MAIN' },
    world,
    ...reportArticles(editorialPregame, [editorialPregame?.main, ...deskArticles], world, researchDesks, ['mosport.main', ...ids.map(id => 'desk.' + id)]),
    template: { present: template, origin, counted: false,
      note: template ? 'Research template only' : 'No TEMPLATE_V1 record' },
    researchDesks
  };
}

function markdown(games) {
  const headers = ['NBA game', 'MEDIA intake', 'A→B transport', 'World', 'MOSPORT main', 'Desk 1 article', 'Desk 2 article', 'Desk 3 article', 'Article set',
    'Published together', ...assignedIds.map(id => 'Research ' + id), ...assignedIds.map(id => 'Published prediction ' + id)];
  const rows = games.map(game => [
    game.nbaGameId, game.mediaIntake.origin ?? game.mediaIntake.status ?? 'RECORDED',
    game.aHandoff.status ?? 'SAVED', game.world.state, ...Object.values(game.articles),
    game.articleSet, game.publishedTogether ? 'YES' : 'NO',
    ...Object.values(game.researchDesks).map(desk => desk.independentResearch.lockState),
    ...Object.values(game.researchDesks).map(desk => desk.publishedPrediction.state)
  ]);
  return [headers, headers.map(() => '---'), ...rows].map(row =>
    '| ' + row.map(value => String(value).replace(/\|/g, '\\|').replace(/[\r\n]/g, ' ')).join(' | ') + ' |'
  ).join('\n');
}

function main() {
  const { values, positionals } = parseArgs({
    options: { json: { type: 'boolean' }, root: { type: 'string' }, 'private-readback': { type: 'string' }, 'handoff-receipt': { type: 'string' } },
    allowPositionals: true
  });
  const [date] = positionals;
  if (positionals.length !== 1 || !/^\d{4}-\d{2}-\d{2}$/.test(date) ||
      new Date(date).toJSON()?.slice(0, 10) !== date) {
    throw new Error('Usage: node scripts/content-chain-status.js <ET-date YYYY-MM-DD> [--json] [--root <dir>]');
  }
  const root = path.resolve(values.root ?? path.join(__dirname, '..'));
  fs.readdirSync(root);
  let privateReadback = null;
  if (values['private-readback']) {
    const serialized = fs.readFileSync(values['private-readback'], 'utf8');
    try {
      privateReadback = JSON.parse(serialized);
      const { readbackDigest, ...body } = privateReadback;
      if (serialized !== canonical(privateReadback) + '\n' || readbackDigest !== sha256(canonical(body)) ||
          !['mosport-b/desk-world-readback@1', 'mosport-b/desk-world-readback@2'].includes(body.schema) || body.distributionEligibility !== 'INTERNAL' ||
          body.publiclyEligible !== false || body.publicationEligible !== false ||
          !/^[a-f0-9]{64}$/.test(body.resultDigest) ||
          body.worldCandidate?.resultVersion !== body.resultDigest) throw new Error();
      if (body.schema === 'mosport-b/desk-world-readback@2') {
        if (!/^[a-f0-9]{64}$/.test(body.explorationDigest) || Object.keys(body.desks).length !== 3 ||
            !validateAssignments(assignedIds.map(id => ({ ...body.desks[id].evidence, id, pick: body.desks[id].researchSide })))) throw new Error();
      }
    } catch {
      throw new Error('Invalid private desk readback');
    }
  }
  const externalHandoff = values["handoff-receipt"]
    ? JSON.parse(fs.readFileSync(values["handoff-receipt"], "utf8")) : null;
  const games = [...gameTimes(root)].filter(([, tip]) => etDay.format(new Date(tip)) === date)
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([id, tip]) => reportGame(root, date, id, tip, privateReadback, externalHandoff));
  if (privateReadback && !games.some(game => game.nbaGameId === privateReadback.nbaGameId))
    throw new Error('Private readback game is missing from the selected schedule date');
  console.log(values.json ? JSON.stringify({ date, games }, null, 2) : markdown(games));
}

module.exports = { deskFields };

if (require.main === module) try {
  main();
} catch (error) {
  console.error(error.message);
  process.exitCode = 1;
}
