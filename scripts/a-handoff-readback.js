'use strict';

const fs = require('node:fs');
const path = require('node:path');
const { createHash } = require('node:crypto');
const { canonical, parseInstant, validateGameResult, validateGameBox, SCHEMAS } = require('../site/js/contracts/contracts.js');
const { loadPregamePins } = require('./build-public-release.js');
const resultPins = require('../site/js/data/result-pins.js');
const { pregameDigest, teamCode } = require('./nba-daily-results.js');
const { postgameDocument, blankLegacyB } = require('./nba-analysis.js');

const root = path.resolve(__dirname, '..');
const gameId = /^00[246]\d{7}$/;
const digest = /^[0-9a-f]{64}$/;
const commit = /^[0-9a-f]{40}$/;
const sourceRef = /^(?:https:\/\/www\.nba\.com\/game\/[a-z0-9-]+(?:\/box-score)?|https:\/\/site\.api\.espn\.com\/apis\/site\/v2\/sports\/basketball\/nba\/scoreboard\?dates=\d{8}(?:&limit=200)?)$/;
const leagueDate = new Intl.DateTimeFormat('en-CA', {
  timeZone: 'America/New_York', year: 'numeric', month: '2-digit', day: '2-digit'
});

// A's ESPN abbreviations to B's NBA schedule codes. Same map as nba-daily-results.
const scheduleTeam = teamCode;

const sha256 = bytes => createHash('sha256').update(bytes).digest('hex');
const matches = pattern => value => typeof value === 'string' && pattern.test(value);
const instant = value => Number.isFinite(parseInstant(value));
const literal = expected => value => value === expected;
const hash = matches(digest);
const gitCommit = matches(commit);
// Raw A codes: 2-3 letter codes pass as before; a 4-letter code passes only when
// it is a known ESPN alias that the existing schedule map resolves (e.g. UTAH->UTA).
// The raw projection bytes are not rewritten; only validation changes.
const team = value => typeof value === 'string' &&
  (/^[A-Z]{2,3}$/.test(value) || (/^[A-Z]{4}$/.test(value) && /^[A-Z]{2,3}$/.test(scheduleTeam(value))));
const revision = matches(/^sha256:[0-9a-f]{64}$/);

function record(value, fields, label) {
  if (!value || Object.getPrototypeOf(value) !== Object.prototype) throw new Error(label + ' must be an object');
  for (const key of Object.keys(value)) {
    if (!Object.hasOwn(fields, key)) throw new Error(label + ' has unexpected key ' + key);
  }
  for (const [key, check] of Object.entries(fields)) {
    if (!Object.hasOwn(value, key) || !check(value[key])) throw new Error(label + ' has invalid ' + key);
  }
}

function readback(id, projection, receipt, schedule, research, final, boxes) {
  record(projection, {
    schema: literal('mosport-a/handoff-projection@1'),
    nbaGameId: matches(gameId),
    espnGameId: matches(/^\d+$/),
    away: team,
    home: team,
    tipoffAt: instant,
    savedAt: instant,
    sources: value => Array.isArray(value) && value.length === 3,
    aPackage: value => value !== null && typeof value === 'object',
    aCommit: gitCommit,
    worldCandidate: value => value !== null && typeof value === 'object',
    pregameStatus: literal('PREGAME'),
    projectionSha256: hash
  }, 'projection');
  const { projectionSha256, ...body } = projection;

  for (const source of body.sources) {
    record(source, { sourceRef: matches(sourceRef), observedAt: instant, sha256: hash }, 'source');
  }
  record(body.aPackage, {
    schema: literal('mosport-a/world-analysis-package@2'),
    producerVersion: literal('world-package/2.0.0'),
    packageId: literal('mosport-a:espn:' + body.espnGameId),
    revision: literal('sha256:' + body.aPackage.fingerprint),
    fingerprint: hash
  }, 'aPackage');
  record(body.worldCandidate, {
    state: literal('NOT_ISSUED'),
    publiclyEligible: literal(false),
    distributionEligibility: literal('INTERNAL'),
    missingReason: literal('FEATURE_PIPELINE_NOT_CONNECTED')
  }, 'worldCandidate');
  record(receipt, {
    nbaGameId: matches(gameId),
    tipoffAt: instant,
    savedAt: instant,
    projectionSha256: hash,
    packageRevision: revision,
    aCommit: gitCommit,
    runContext: value => ['NATIVE_SCHEDULE', 'FALLBACK', 'MANUAL'].includes(value),
    runId: matches(/^[A-Za-z0-9][A-Za-z0-9._:-]*$/)
  }, 'receipt');

  if (sha256(canonical(body)) !== projectionSha256) throw new Error('Projection SHA-256 mismatch');
  for (const key of ['nbaGameId', 'tipoffAt', 'savedAt', 'projectionSha256', 'aCommit']) {
    if (projection[key] !== receipt[key]) throw new Error('Receipt mismatch for ' + key);
  }
  if (body.aPackage.revision !== receipt.packageRevision) throw new Error('Receipt package revision mismatch');

  const game = schedule?.game;
  const now = new Date().toISOString();
  const tip = parseInstant(body.tipoffAt);
  const saved = parseInstant(body.savedAt);
  if (saved >= tip) throw new Error('Saved at or after tipoff');
  if (body.sources.some(source => parseInstant(source.observedAt) > saved)) throw new Error('Source observed after save');
  if (schedule?.schema !== SCHEMAS.schedule || schedule.mode !== 'LIVE' || id !== body.nbaGameId ||
      id !== game?.gameId || tip !== parseInstant(game.tipoff) || scheduleTeam(body.away) !== game.away ||
      scheduleTeam(body.home) !== game.home || (schedule.contextSnapshot && schedule.contextSnapshot.gameId !== body.espnGameId)) {
    throw new Error('Schedule mismatch');
  }

  let postgame = { postgame: 'PENDING_FINAL' };
  if (final?.status === 'FINAL') {
    if (final.espnGameId !== body.espnGameId ||
        validateGameResult(final, schedule, resultPins[id], now).length) {
      throw new Error('Official final failed existing result checks');
    }
    postgame = { officialFinal: {
      away: final.away,
      home: final.home,
      score: { away: final.awayScore, home: final.homeScore },
      source: final.officialUrl
    } };
  }

  // Compare to B's append-only pregame pin. A separately verified B postgame append is allowed.
  const expectedPin = loadPregamePins()[id];
  if (!expectedPin || research?.origin !== 'TEMPLATE_V1' || pregameDigest(research) !== expectedPin) {
    throw new Error('Frozen B research record changed');
  }
  if (research.postgame !== null) {
    const box = boxes?.[id];
    const rebuilt = final?.status === 'FINAL' && !validateGameBox(box, final, now).length &&
      postgameDocument(game, { ...research, postgame: null }, final, box, research.postgame.generatedAt);
    // Founder 2026-12-01: B no longer derives postgame stats or settles its legacy pick; compare with those blanked.
    if (!rebuilt || canonical(blankLegacyB(research)) !== canonical(blankLegacyB(rebuilt))) throw new Error('B research postgame changed');
  }

  const { nbaGameId, tipoffAt, savedAt, packageRevision, aCommit, runContext } = receipt;
  return {
    nbaGameId, tipoffAt, savedAt, projectionSha256, packageRevision, aCommit, runContext,
    worldCandidate: body.worldCandidate,
    scheduleMatch: true,
    researchRecordUntouched: true,
    ...postgame,
    verdict: 'PASS'
  };
}

function loadJson(filename, optional = false) {
  try {
    return JSON.parse(fs.readFileSync(filename, 'utf8'));
  } catch (error) {
    if (optional && error.code === 'ENOENT') return null;
    throw error;
  }
}

// A writes canonical JSON followed by a newline. Requiring those bytes also rejects duplicate keys.
function loadTransfer(file) {
  const bytes = fs.readFileSync(file);
  const value = JSON.parse(bytes);
  if (!bytes.equals(Buffer.from(canonical(value) + '\n'))) throw new Error('Transfer file is not canonical: ' + path.basename(file));
  return { value, sha256: sha256(bytes) };
}

function readGameHandoff(id, externalDir, dataDir) {
  if (!matches(gameId)(id)) throw new Error('Usage: node scripts/a-handoff-readback.js <nbaGameId>');
  const data = dataDir ? path.resolve(dataDir) : path.join(root, 'site/data');
  const schedule = loadJson(path.join(data, 'schedules', id + '.json'));
  const parts = Object.fromEntries(leagueDate.formatToParts(new Date(schedule.game.tipoff))
    .map(({ type, value }) => [type, value]));
  const date = [parts.year, parts.month, parts.day].join('-');
  const dir = externalDir ?? path.join(root, 'data/a-handoff', date, id);
  const projection = loadTransfer(path.join(dir, 'projection.json'));
  const receipt = loadTransfer(path.join(dir, 'receipt.json'));
  const provenance = loadJson(path.join(dir, 'PROVENANCE.json'));
  record(provenance, {
    sourceRepo: literal('mikemm5216/Mosport-NBA'),
    recordsCommit: gitCommit,
    projectionFileSha256: literal(projection.sha256),
    receiptFileSha256: literal(receipt.sha256)
  }, 'provenance');

  const research = loadJson(path.join(data, 'analysis', id + '.json'));
  const final = loadJson(path.join(data, 'results', id + '.json'), true);
  const boxes = research.postgame === null ? null : loadJson(path.join(data, 'nba-game-boxes.json'));
  const report = readback(id, projection.value, receipt.value, schedule, research, final, boxes);
  return { dir, report, projection: projection.value, schedule, research };
}

function run(id) {
  const { dir, report } = readGameHandoff(id);
  const output = JSON.stringify(report, null, 2) + '\n';
  const destination = path.join(dir, 'b-readback.json');
  const temp = fs.mkdtempSync(path.join(dir, '.readback-'));
  try {
    fs.writeFileSync(path.join(temp, 'report.json'), output);
    fs.renameSync(path.join(temp, 'report.json'), destination);
  } finally {
    fs.rmSync(temp, { recursive: true, force: true });
  }
  process.stdout.write(output);
}

if (require.main === module) {
  try {
    run(process.argv[2]);
  } catch (error) {
    process.stderr.write(error.message + '\n');
    process.exitCode = 1;
  }
}

module.exports = { readback, readGameHandoff, loadTransfer, scheduleTeam };
