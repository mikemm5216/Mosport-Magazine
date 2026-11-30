'use strict';

const assert = require('node:assert/strict');
const { spawnSync } = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { test } = require('node:test');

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

test('issued World requires four timely articles bound to the same result', t => {
  const { save, game } = fixture(t);
  const completedAt = '2026-11-30T11:00:00Z';
  save(handoff + '/b-readback.json', { worldCandidate: {
    state: 'ISSUED', inputVersion: 'media-1', resultVersion: 'world-result-1', completedAt
  } });
  assert.equal(game().articleSet, 'WORLD_DONE_ARTICLES_MISSING');
  const article = { worldVersion: 'world-result-1', preparedAt: completedAt };
  const desks = ['season-record', 'turnovers', 'second-chance'].map(id => ({ id, ...article }));
  save(editorialPath, editorial({ ...article, worldVersion: 'other-result' }, desks));
  assert.equal(game().articleSet, 'WORLD_DONE_ARTICLES_MISSING');
  save(editorialPath, editorial({ ...article, preparedAt: lockedAt }, desks));
  assert.equal(game().articleSet, 'ORDER_VIOLATION');
  save(editorialPath, editorial(article, desks));
  assert.equal(game().articleSet, 'COMPLETE');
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
    const desk = game.researchDesks['season-record'];
    assert.equal(desk.lockState, 'LOCKED');
    assert.equal(desk.lockedBeforeCutoff, true);
    assert.ok(Date.parse(desk.lockedAt) < Date.parse(game.tipoffAt));
  }
});

test('research lock states are independent of pending article delivery', t => {
  const { save, game } = fixture(t);
  const pending = game();
  assert.equal(pending.articleSet, 'PENDING_ANALYSIS');
  assert.deepEqual(Object.values(pending.researchDesks).map(desk => desk.lockState),
    ['LOCKED', 'NOT_IN_REPO', 'NOT_IN_REPO']);
  save(handoff + '/b-readback.json', { worldCandidate: { state: 'ISSUED' } });
  const issued = game();
  assert.equal(issued.articleSet, 'WORLD_DONE_ARTICLES_MISSING');
  assert.deepEqual(issued.researchDesks, pending.researchDesks);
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
  assert.deepEqual(report.researchDesks.turnovers, {
    rule: 'v1', feature: 'turnovers', lockState: 'LOCKED', pick: 'CHA', abstainReason: null,
    lockedAt: filedAt, cutoff, lockedBeforeCutoff: true, source: id + '/exploration.json'
  });
  assert.equal(report.researchDesks['second-chance'].lockState, 'ABSTAINED');
  assert.equal(report.researchDesks['second-chance'].abstainReason, null);
});
