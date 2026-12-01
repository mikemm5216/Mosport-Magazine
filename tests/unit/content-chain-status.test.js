'use strict';

const assert = require('node:assert/strict');
const { spawnSync } = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { test } = require('node:test');
const { canonical, sha256 } = require('../../site/js/contracts/contracts.js');

const repo = path.resolve(__dirname, '../..');
const script = path.join(repo, 'scripts/content-chain-status.js');
const date = '2026-11-30';
const id = '0022600312';
const tipoffAt = '2026-12-01T00:00:00Z';
const lockedAt = '2026-11-30T05:23:30Z';
const handoff = 'data/a-handoff/' + date + '/' + id;
const editorialPath = 'site/data/editorial/' + id + '.json';

function run(root, format = ['--json']) {
  const result = spawnSync(process.execPath, [script, date, '--root', root, ...format], { encoding: 'utf8' });
  assert.equal(result.status, 0, result.stderr);
  return result.stdout;
}

function fixture(t) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'content-chain-'));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  function save(relative, body) {
    const output = path.join(root, relative);
    fs.mkdirSync(path.dirname(output), { recursive: true });
    fs.writeFileSync(output, JSON.stringify(body));
  }
  save('site/data/analysis/' + id + '.json', {
    nbaGameId: id, tipoffAt, origin: 'TEMPLATE_V1', pregame: {
      frozenAt: lockedAt,
      researchPrediction: { rule: 'season-record@1', lockedAt, pick: 'WAS' }
    }
  });
  save(handoff + '/b-readback.json', {
    worldCandidate: { state: 'NOT_ISSUED', distributionEligibility: 'INTERNAL' }
  });
  return { save, root, game: () => JSON.parse(run(root)).games[0] };
}

function editorial(main, desks = []) {
  return { nbaGameId: id, schema: 'mosport-b/public-editorial@1',
    editorial: { pregame: { main, desks }, postgame: null } };
}

test('NOT_ISSUED leaves all four article slots pending and excludes the template', t => {
  const { game } = fixture(t);
  const report = game();
  assert.deepEqual(report.articles, {
    'mosport.main': 'PENDING_ANALYSIS',
    'desk.season-record': 'PENDING_ANALYSIS',
    'desk.turnovers': 'PENDING_ANALYSIS',
    'desk.second-chance': 'PENDING_ANALYSIS'
  });
  assert.equal(report.template.present, true);
  assert.equal(report.template.counted, false);
  assert.equal(report.articleSet, 'PENDING_ANALYSIS');
  assert.equal(report.publishedTogether, false);
  assert.equal(report.world.resultVersion, null);
  assert.equal(report.world.completedAt, null);
  assert.match(report.mediaIntake.fileSha256, /^[a-f0-9]{64}$/);
});

test('existing unbound editorial never fills a slot', t => {
  const { save, game } = fixture(t);
  save(editorialPath, editorial({ preparedAt: lockedAt }));
  assert.equal(game().articles['mosport.main'], 'NOT_WORLD_BOUND');
  assert.equal(game().articleSet, 'PENDING_ANALYSIS');
});

test('claimed binding before World issuance reports a violation and exits zero', t => {
  const { save, game } = fixture(t);
  save(editorialPath, editorial({ worldVersion: 'world-result-1' }));
  assert.equal(game().articleSet, 'ORDER_VIOLATION');
});

const completedAt = '2026-11-30T11:00:00Z';
const publication = { id: 'shared-publication-1', publishedAt: '2026-11-30T13:00:00Z' };
const worldResultVersion = 'world-result-1';

function issueWorld(save) {
  save(handoff + '/b-readback.json', { worldCandidate: {
    state: 'ISSUED', inputVersion: 'media-1', resultVersion: worldResultVersion, completedAt
  } });
}

function articleSet() {
  const article = { worldVersion: worldResultVersion, preparedAt: '2026-11-30T12:00:00Z',
    publishRecordId: publication.id };
  const desks = [
    ['season-record', 'SEASON_WIN_RATIO'], ['turnovers', 'turnovers'], ['second-chance', 'pointsSecondChance']
  ].map(([id, feature]) => ({
    id, ...article, publishedPrediction: {
      worldResultVersion, feature, basis: 'evidence/' + id, pick: 'CHA', lockedAt: '2026-11-30T11:30:00Z'
    }
  }));
  const record = editorial(article, desks);
  const pregame = record.editorial.pregame;
  pregame.publishRecord = { ...publication };
  return { record, pregame, desks };
}

test('issued World requires four timely articles, three valid locks, and one shared publish record', t => {
  const { save, game } = fixture(t);
  issueWorld(save);
  assert.equal(game().articleSet, 'WORLD_DONE_ARTICLES_MISSING');
  assert.equal(game().researchDesks['season-record'].publishedPrediction.state, 'AWAITING_DESK_LOCK');
  const { record, pregame, desks } = articleSet();
  save(editorialPath, record);
  const complete = game();
  assert.equal(complete.articleSet, 'COMPLETE');
  assert.equal(complete.publishedTogether, true);
  assert.deepEqual(complete.publishRecord, publication);
  const main = pregame.main;
  pregame.main = { ...main, worldVersion: 'other-result' };
  save(editorialPath, record);
  assert.equal(game().articleSet, 'WORLD_DONE_ARTICLES_MISSING');
  pregame.main = { ...main, preparedAt: lockedAt };
  save(editorialPath, record);
  assert.equal(game().articleSet, 'ORDER_VIOLATION');
  pregame.main = { ...main, publishRecordId: 'other-publication' };
  save(editorialPath, record);
  assert.equal(game().publishedTogether, false);
  assert.equal(game().articleSet, 'WORLD_DONE_ARTICLES_MISSING');
  pregame.main = main;
  const prediction = desks[0].publishedPrediction;
  delete desks[0].publishedPrediction;
  save(editorialPath, record);
  assert.equal(game().publishedTogether, true);
  assert.equal(game().articleSet, 'WORLD_DONE_ARTICLES_MISSING');
  desks[0].publishedPrediction = prediction;
  pregame.publishRecord.publishedAt = completedAt;
  save(editorialPath, record);
  assert.equal(game().articleSet, 'ORDER_VIOLATION');
});

test('desk lock with a mismatched World version or a pre-World lock time is invalid', t => {
  const { save, game } = fixture(t);
  issueWorld(save);
  const { record, desks } = articleSet();
  desks[0].publishedPrediction.worldResultVersion = 'other-result';
  desks[1].publishedPrediction.lockedAt = lockedAt;
  save(editorialPath, record);
  const report = game();
  assert.equal(report.researchDesks['season-record'].publishedPrediction.state, 'INVALID_WORLD_REF');
  assert.equal(report.researchDesks.turnovers.publishedPrediction.state, 'INVALID_WORLD_REF');
  assert.equal(report.researchDesks['second-chance'].publishedPrediction.state, 'LOCKED');
  assert.equal(report.articleSet, 'ORDER_VIOLATION');
});

test('a desk lock at or after tip remains visible as LATE', t => {
  const { save, game } = fixture(t);
  issueWorld(save);
  const { record, desks } = articleSet();
  desks[0].publishedPrediction.lockedAt = tipoffAt;
  desks[1].publishedPrediction.lockedAt = '2026-12-01T00:01:00Z';
  save(editorialPath, record);
  const report = game();
  for (const [id, expectedTime] of [['season-record', tipoffAt], ['turnovers', '2026-12-01T00:01:00Z']]) {
    const prediction = report.researchDesks[id].publishedPrediction;
    assert.equal(prediction.state, 'LATE');
    assert.equal(prediction.lockedAt, expectedTime);
    assert.equal(prediction.cutoff, tipoffAt);
  }
  assert.equal(report.articleSet, 'ORDER_VIOLATION');
});

function automationFiles(directory) {
  return fs.readdirSync(directory, { withFileTypes: true }).flatMap(entry => {
    const file = path.join(directory, entry.name);
    return entry.isDirectory() ? automationFiles(file) : [file];
  });
}

function writesEditorial(source) {
  // Check destination arguments and shell commands, including common directory aliases.
  const target = String.raw`(?:site[/\\]+data(?:[/\\]+|['"\x60]\s*,\s*['"\x60])|['"\x60]site['"\x60]\s*,\s*['"\x60]data['"\x60]\s*,\s*['"\x60])editorial(?:-allowlist\.json)?\b`;
  const variables = [...source.matchAll(/^\s*(?:(?:const|let|var|export)\s+)?(\w+)\s*=(?!=)\s*([^;\n]+)/gm)]
    .filter(([, , value]) => new RegExp(target).test(value) ||
      /(?:sourceRoot|SITE)\s*,\s*['"`]data\/editorial(?:-allowlist\.json)?\b/.test(value))
    .map(([, name]) => name);
  const destination = [target, ...variables.map(name => String.raw`\b${name}\b`)].join('|');
  const firstArg = String.raw`(?:path\.(?:join|resolve)\([^)]*\)|[^,\n]+)`;
  const writer = String.raw`\b(?:writeFile|appendFile|createWriteStream|open|mkdir|outputFile|writeJson|outputJson|write_text|write_bytes)(?:Sync)?\s*\(\s*`;
  const mover = String.raw`\b(?:rename|copyFile|copy|cp)(?:Sync)?\s*\(\s*${firstArg}\s*,\s*`;
  const matches = (prefix, arg) => Array.from(source.matchAll(new RegExp(prefix + '(' + arg + ')', 'g')))
    .some(([, value]) => new RegExp(destination).test(value));
  const firstDestination = writer.replace('|open', '');
  if (matches(firstDestination, firstArg) || matches(mover, firstArg)) return true;
  const openForWrite = new RegExp(
    String.raw`\bopen(?:Sync)?\s*\(\s*(${firstArg})\s*,\s*['"][waxr]?[+wax]`, 'g');
  if (Array.from(source.matchAll(openForWrite)).some(([, value]) => new RegExp(destination).test(value))) return true;
  return source.split('\n').some(line => {
    if (/^\s*(?:#|\/\/|\*)/.test(line)) return false;
    const write = line.match(/(?:^|\s)(?:\d?>>?|tee(?:\s+-a)?\s+|(?:cp|mv|install|rsync|mkdir|touch)\s+)(.+)$/);
    // Redirects and tee take an output path. Copy/move take it as the last operand.
    const output = write?.[1].trim().split(/\s+/).at(-1);
    return output && new RegExp(destination).test(output);
  });
}

test('automation does not write to the checked-in editorial sources', () => {
  assert.equal(writesEditorial("const DIR = path.join(root, 'site/data/editorial');\nfs.readFileSync(path.join(DIR, name));"), false);
  assert.equal(writesEditorial("fs.openSync('site/data/editorial/example.json', 'r')"), false);
  assert.equal(writesEditorial('cat site/data/editorial/example.json > /tmp/example.json'), false);
  assert.equal(writesEditorial("const DIR = path.join(root, 'site/data/editorial');\nfs.writeFileSync(path.join(DIR, name), bytes);"), true);
  assert.equal(writesEditorial("fs.copyFileSync(src, path.join(root, 'site', 'data', 'editorial', name));"), true);
  assert.equal(writesEditorial('node source.js > site/data/editorial/example.json'), true);
  assert.equal(writesEditorial('cp source.json site/data/editorial-allowlist.json'), true);
  for (const directory of ['scripts', '.github/workflows']) {
    for (const file of automationFiles(path.join(repo, directory))) {
      assert.equal(writesEditorial(fs.readFileSync(file, 'utf8')), false, path.relative(repo, file));
    }
  }
});

test('both formats omit World numerical content', t => {
  const { save, root } = fixture(t);
  save(handoff + '/projection.json', { worldCandidate: { winProbability: 0.75 } });
  save(handoff + '/b-readback.json', { worldCandidate: {
    state: 'NOT_ISSUED', missingReason: '勝率機率 75%', odds: 2, winProb: 0.75
  } });
  for (const format of [[], ['--json']]) {
    assert.doesNotMatch(run(root, format), /%|probability|odds|winProb|勝率|機率/i);
  }
});

test('real November 30 slate has seven pending article sets and seven timely season-record locks', () => {
  const { games } = JSON.parse(run(repo));
  assert.deepEqual(games.map(game => game.nbaGameId),
    ['0022600312', '0022600313', '0022600314', '0022600315', '0022600316', '0022600317', '0022600318']);
  for (const game of games) {
    assert.equal(game.articleSet, 'PENDING_ANALYSIS');
    assert.equal(game.publishedTogether, false);
    for (const desk of Object.values(game.researchDesks)) {
      assert.equal(desk.publishedPrediction.state, 'MATERIALS_ONLY');
    }
    const desk = game.researchDesks['season-record'].independentResearch;
    assert.equal(desk.lockState, 'LOCKED');
    assert.equal(desk.lockedBeforeCutoff, true);
    assert.ok(Date.parse(desk.lockedAt) < Date.parse(game.tipoffAt));
  }
});

test('independent research survives pending delivery and a differing published prediction', t => {
  const { save, game } = fixture(t);
  const pending = game();
  assert.equal(pending.articleSet, 'PENDING_ANALYSIS');
  const original = Object.values(pending.researchDesks).map(desk => desk.independentResearch);
  assert.deepEqual(original.map(desk => desk.lockState), ['LOCKED', 'NOT_IN_REPO', 'NOT_IN_REPO']);
  issueWorld(save);
  const issued = game();
  assert.equal(issued.articleSet, 'WORLD_DONE_ARTICLES_MISSING');
  assert.deepEqual(Object.values(issued.researchDesks).map(desk => desk.independentResearch), original);
  const { record } = articleSet();
  save(editorialPath, record);
  const withPublication = game();
  assert.deepEqual(Object.values(withPublication.researchDesks).map(desk => desk.independentResearch), original);
  const season = withPublication.researchDesks['season-record'];
  assert.equal(season.independentResearch.pick, 'WAS');
  assert.equal(season.publishedPrediction.pick, 'CHA');
  assert.equal(season.publishedPrediction.state, 'LOCKED');
  assert.equal(season.publishedPrediction.worldResultVersion, worldResultVersion);
  assert.equal(season.publishedPrediction.worldCompletedAt, completedAt);
});

test('existing exploration reads the filed picks and preserves the schedule cutoff', t => {
  const { save, game } = fixture(t);
  const cutoff = '2026-12-01T00:30:00Z';
  save('site/data/schedules/' + id + '.json', { game: { gameId: id, tipoff: cutoff } });
  save(id + '/initial.json', { nbaGameId: id, lockedAt });
  const filedAt = '2026-11-30T15:00:00Z';
  save(id + '/exploration.json', {
    schema: 'mosport-a/exploration@1', nbaGameId: id, tipoffAt: cutoff, filedAt, away: 'WAS', home: 'CHA',
    desks: [{ id: 'turnovers', version: '1', pick: 'HOME' }, { id: 'second-chance', version: '1', pick: null }]
  });
  const report = game();
  assert.equal(report.tipoffAt, cutoff);
  assert.equal(report.articleSet, 'PENDING_ANALYSIS');
  assert.deepEqual(report.researchDesks.turnovers.independentResearch, {
    rule: 'v1', feature: 'turnovers', lockState: 'LOCKED', pick: 'CHA', abstainReason: null,
    lockedAt: filedAt, cutoff, lockedBeforeCutoff: true, source: id + '/exploration.json'
  });
  assert.equal(report.researchDesks['second-chance'].independentResearch.lockState, 'ABSTAINED');
  assert.equal(report.researchDesks['second-chance'].independentResearch.abstainReason, null);
});

test('private desks bind the World digest and stop strictly at T−15', t => {
  const { save, root } = fixture(t);
  const targetRevision = 'sha256:' + 'a'.repeat(64);
  const resultVersion = 'b'.repeat(64);
  save(handoff + '/receipt.json', { packageRevision: targetRevision });
  function prediction(feature, fields = {}) {
    return { publishedPrediction: {
      feature, worldResultRef: 'sha256:' + resultVersion, worldResultVersion: resultVersion,
      worldCompletedAt: completedAt, basis: 'private-basis', lockedAt: '2026-11-30T23:44:59.999Z',
      stance: 'PICK', pick: 'WAS', ...fields
    } };
  }
  const privateFile = 'private/desk-world.json';
  const payload = {
    schema: 'mosport-b/desk-world-readback@1', distributionEligibility: 'INTERNAL',
    publiclyEligible: false, publicationEligible: false, nbaGameId: id, tipoffAt, targetRevision,
    resultDigest: resultVersion, worldCandidate: { state: 'ISSUED', resultVersion, completedAt },
    desks: {
      'season-record': prediction('SEASON_WIN_RATIO'),
      turnovers: prediction('turnovers', { lockedAt: '2026-11-30T23:45:00Z' }),
      'second-chance': prediction('pointsSecondChance', {
        stance: 'ABSTAIN', pick: null, missingInput: 'PREGAME_CHART'
      })
    }
  };
  fs.mkdirSync(path.join(root, 'private'));
  fs.writeFileSync(path.join(root, privateFile), canonical({ ...payload, readbackDigest: sha256(canonical(payload)) }) + '\n');
  const report = JSON.parse(run(root, ['--json', '--private-readback', path.join(root, privateFile)])).games[0];
  assert.deepEqual(Object.values(report.researchDesks).map(desk => desk.publishedPrediction.state),
    ['LOCKED', 'LATE', 'ABSTAINED']);
  assert.equal(report.researchDesks['season-record'].independentResearch.pick, 'WAS');
  assert.equal(report.researchDesks['second-chance'].publishedPrediction.missingInput, 'PREGAME_CHART');
  assert.equal(report.publishedTogether, false);
});
