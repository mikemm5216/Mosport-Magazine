'use strict';

const fs = require('node:fs');
const path = require('node:path');
const { createHash } = require('node:crypto');
const { parseArgs } = require('node:util');

const etDay = new Intl.DateTimeFormat('en-CA', { timeZone: 'America/New_York' });
const deskFields = { turnovers: 'turnovers', 'second-chance': 'pointsSecondChance' };
const slots = ['mosport.main', 'desk.season-record', ...Object.keys(deskFields).map(id => 'desk.' + id)];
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
  return {
    state: metadata(candidate?.state) ?? 'UNKNOWN',
    distributionEligibility: metadata(candidate?.distributionEligibility),
    missingReason: metadata(candidate?.missingReason),
    packageRevision: metadata(readback?.packageRevision ?? projection?.aPackage?.revision),
    inputVersion: metadata(candidate?.inputVersion),
    resultVersion: metadata(candidate?.resultVersion),
    completedAt: metadata(candidate?.completedAt)
  };
}

function reportArticles(editorial, world, id) {
  const pregame = editorial?.nbaGameId === id ? editorial.editorial?.pregame : null;
  const issued = world.state === 'ISSUED';
  const articles = Object.fromEntries(slots.map(slot => {
    const article = slot === 'mosport.main' ? pregame?.main :
      pregame?.desks?.find(desk => desk.id === slot.slice('desk.'.length));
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
  const statuses = Object.values(articles);
  const articleSet = statuses.includes('ORDER_VIOLATION') ? 'ORDER_VIOLATION' :
    statuses.every(status => status === 'READY') ? 'COMPLETE' :
    issued ? 'WORLD_DONE_ARTICLES_MISSING' : 'PENDING_ANALYSIS';
  return { articles, articleSet };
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
    'season-record': researchLock('season-record@1', 'SEASON_WIN_RATIO',
      prediction?.rule === 'season-record@1' ? prediction : null, cutoff, analysis?.path ?? null, 'NOT_LOCKED')
  };
  for (const [desk, field] of Object.entries(deskFields)) {
    const row = localExploration && record.desks?.find(entry => entry.id === desk && entry.version === '1');
    const pick = row?.pick === 'AWAY' ? record.away : row?.pick === 'HOME' ? record.home : null;
    research[desk] = researchLock('v1', field, row ? {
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

function reportGame(root, date, id, tipoffAt) {
  const analysis = load(root, 'site/data/analysis/' + id + '.json');
  const pregame = analysis?.data.pregame;
  const handoff = 'data/a-handoff/' + date + '/' + id + '/';
  const receipt = load(root, handoff + 'receipt.json');
  const world = reportWorld(load(root, handoff + 'b-readback.json')?.data,
    load(root, handoff + 'projection.json')?.data);
  const editorial = load(root, 'site/data/editorial/' + id + '.json')?.data;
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
    ...reportArticles(editorial, world, id),
    template: { present: template, origin, counted: false,
      note: template ? 'Research template only' : 'No TEMPLATE_V1 record' },
    researchDesks: reportResearch(root, id, analysis, tipoffAt)
  };
}

function markdown(games) {
  const headers = ['NBA game', 'MEDIA intake', 'A→B transport', 'World', ...slots, 'Article set',
    'Research season-record', 'Research turnovers', 'Research second-chance'];
  const rows = games.map(game => [
    game.nbaGameId, game.mediaIntake.origin ?? game.mediaIntake.status ?? 'RECORDED',
    game.aHandoff.status ?? 'SAVED', game.world.state, ...Object.values(game.articles),
    game.articleSet, ...Object.values(game.researchDesks).map(desk => desk.lockState)
  ]);
  return [headers, headers.map(() => '---'), ...rows].map(row =>
    '| ' + row.map(value => String(value).replace(/\|/g, '\\|').replace(/[\r\n]/g, ' ')).join(' | ') + ' |'
  ).join('\n');
}

function main() {
  const { values, positionals } = parseArgs({
    options: { json: { type: 'boolean' }, root: { type: 'string' } },
    allowPositionals: true
  });
  const [date] = positionals;
  if (positionals.length !== 1 || !/^\d{4}-\d{2}-\d{2}$/.test(date) ||
      new Date(date).toJSON()?.slice(0, 10) !== date) {
    throw new Error('Usage: node scripts/content-chain-status.js <ET-date YYYY-MM-DD> [--json] [--root <dir>]');
  }
  const root = path.resolve(values.root ?? path.join(__dirname, '..'));
  fs.readdirSync(root);
  const games = [...gameTimes(root)].filter(([, tip]) => etDay.format(new Date(tip)) === date)
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([id, tip]) => reportGame(root, date, id, tip));
  console.log(values.json ? JSON.stringify({ date, games }, null, 2) : markdown(games));
}

try {
  main();
} catch (error) {
  console.error(error.message);
  process.exitCode = 1;
}
