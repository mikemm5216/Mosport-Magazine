'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { spawnSync } = require('node:child_process');
const A = require('../../scripts/nba-analysis.js');
const D = require('../../scripts/nba-daily-results.js');

const root = path.join(__dirname, '../..');
const id = '0022600274';
const site = path.join(root, 'site');
const json = rel => JSON.parse(fs.readFileSync(path.join(site, 'data', rel), 'utf8'));
const example = json('analysis/' + id + '.json');

// Pin text with exactly this test's own pregame pin. Tests must not depend on the live repository's
// pin map, which grows with every frozen pregame capture (the daily workflow runs these tests on it).
function fixturePins() {
  const live = fs.readFileSync(path.join(site, 'js/data/result-pins.js'), 'utf8');
  const map = /(  var pregamePins = Object\.freeze\(\{)[\s\S]*?(\n  \}\);)/;
  assert.match(live, map);
  return live.replace(map, (_, open, close) => open + "\n    '" + id + "': '" + D.pregameDigest(example) + "'" + close);
}
const game = { gameId: id, away: example.away, home: example.home, tipoff: example.tipoffAt };
const source = example.pregame.sources[0];
const lock = example.pregame.researchPrediction.lockedAt;
const record = (teamWins, teamLosses) => ({ teamWins, teamLosses });
const espn = (away, home, neutralSite = false) => ({
  awayRecords: away ? [{ name: 'overall', type: 'total', summary: away }] : [],
  homeRecords: home ? [{ name: 'overall', type: 'total', summary: home }] : [], neutralSite
});

test('season records are facts only: kept when NBA and the single ESPN total agree, never turned into a pick', () => {
  assert.equal(A.research, undefined, 'B no longer computes a research pick (Founder 2026-12-01)');
  assert.deepEqual(A.seasonRecords({ awayTeam: record(4, 4), homeTeam: record(3, 1) }, espn('4-4', '3-1')),
    { away: { wins: 4, losses: 4 }, home: { wins: 3, losses: 1 } });
  for (const [second, away, home] of [
    [espn(null, '1-1'), null, { wins: 1, losses: 1 }],
    [espn('4-1', '1-1'), null, { wins: 1, losses: 1 }],
    [espn('invalid', '1-1'), null, { wins: 1, losses: 1 }],
    [null, null, null]
  ]) assert.deepEqual(A.seasonRecords({ awayTeam: record(4, 4), homeTeam: record(1, 1) }, second), { away, home });
  const twice = espn('4-4', '1-1'); twice.awayRecords.push({ name: 'overall', type: 'total', summary: '4-4' });
  assert.equal(A.seasonRecords({ awayTeam: record(4, 4), homeTeam: record(1, 1) }, twice).away, null);
});

test('a new pregame document never carries a B research pick', () => {
  const doc = A.pregameDocument(game, { now: '2026-11-21T17:50:00.000Z', sources: [source], facts: example.pregame.facts });
  assert.equal(doc.pregame.researchPrediction, null);
  assert.ok(doc.pregame.sentences.every(s => s.bindings.every(b => b.startsWith('facts.'))));
  assert.ok(!A.validSentence(example.pregame, { id: 'x', en: 'PHI', zh: 'PHI', bindings: ['researchPrediction.pick'] }));
});

test('sentence validation rejects unresolved bindings, unbound digits, and forbidden language', () => {
  const block = example.pregame;
  const sentence = block.sentences.find(s => s.id === 'away-record');
  assert.ok(A.validSentence(block, sentence));
  for (const en of ['MIL 14 losses.', 'MIL dominant with 1 win.', 'MIL has a 1% chance.', 'Odds: 1.', 'MIL ２ wins.'])
    assert.ok(!A.validSentence(block, { ...sentence, en }), en);
  assert.ok(!A.validSentence(block, { ...sentence, zh: '勝率為 1。' }));
  assert.ok(!A.validSentence(block, { ...sentence, en: 'MIL season record: 15 wins, 1 loss.' }));
  assert.ok(!A.validSentence(block, { ...sentence, zh: 'MIL 本季戰績為 15 勝 1 敗。' }));
  assert.ok(!A.validSentence(block, { ...sentence, en: 'MIL has 1 win.' }));
  for (const word of ['per cent', 'pct', 'likelihood', 'expected to win', 'favored', 'favourite', 'crushed', 'elite', '可能', '機率', 'probable', 'underdog', 'likely', 'projected',
    'prediction confidence', '看好', '被看好', '‰', 'ｏｄｄｓ', 'ｐｃｔ', '％'])
    assert.ok(!A.validSentence(block, { ...sentence, en: sentence.en + ' ' + word }), word);
  assert.ok(!A.validSentence(block, { ...sentence, en: 'MIL season record: １ win, 15 losses.' }));
  assert.ok(!A.validSentence(block, { ...sentence, en: sentence.en + ' ¹' }));
  assert.match(sentence.en, /1 win, 15 losses/);
  assert.ok(!A.validSentence(block, { ...sentence, bindings: ['facts.away.absent'] }));
  assert.ok(!A.validSentence(block, { ...sentence, bindings: [] }));
});

test('rest uses ET schedule dates and the immediately preceding verified final', () => {
  const upcoming = { ...game, tipoff: '2026-11-29T02:00:00Z' };
  const schedule = [
    ['prior-verified', 'MIL', 'CHI', '2026-11-28T04:45:00Z'],
    ['prior-unknown', 'MIL', 'CHI', '2026-11-29T00:00:00Z']
  ];
  const finals = new Set(['prior-verified']);
  assert.deepEqual(A.scheduleRest(upcoming, 'MIL', schedule, finals), {});
  assert.deepEqual(A.scheduleRest(upcoming, 'MIL', schedule.slice(0, 1), finals), { restDays: 1, backToBack: true });
});

test('postgame carries only the verified final: no B quarter, lead, differentials or Hit/Miss', () => {
  const result = json('results/' + id + '.json');
  const box = {
    ...json('nba-game-boxes.json')[id],
    away: { periods: [10, 20, 25, 30, 44], biggestLead: 8, rebounds: 35, assists: 22, steals: 99, pointsInPaint: 50, fastBreakPoints: 10 },
    home: { periods: [17, 19, 32, 29, 35], biggestLead: 11, rebounds: 43, assists: 21, pointsInPaint: 28, fastBreakPoints: 15 }
  };
  // The frozen pregame still holds a legacy B pick on disk; it is never settled.
  const frozen = { ...example, postgame: null };
  assert.equal(frozen.pregame.researchPrediction.pick, 'PHI');
  const post = A.postgameDocument(game, frozen, result, box, example.postgame.generatedAt).postgame;
  assert.deepEqual(post.facts, { final: { away: result.awayScore, home: result.homeScore, winner: 'PHI' },
    decisiveQuarter: null, biggestLead: null, differentials: [] });
  assert.deepEqual(post.predictionCheck, { status: 'NO_PREGAME_PREDICTION', pick: null, winner: 'PHI', baseline: null });
  assert.deepEqual(post.sentences.map(s => s.id), ['final']);
  assert.ok(!/Quarter|Largest|Rebounds|Assists|Points|節|領先|籃板|助攻|得分：/.test(JSON.stringify(post.sentences)));
});

test('postgame append preserves the entire frozen pregame and refuses a second append', () => {
  const frozen = { ...example, postgame: null };
  A.assertAnalysisAppend(frozen, example);
  const changed = structuredClone(example);
  changed.pregame.facts.home.wins++;
  assert.throws(() => A.assertAnalysisAppend(frozen, changed), /ANALYSIS_PREGAME_CHANGED/);
  assert.throws(() => A.assertAnalysisAppend(example, example), /ANALYSIS_PREGAME_CHANGED/);
});

test('data-only workflow gates accept flat analysis files and reject sibling code, nested files and wrong modes', () => {
  const yaml = fs.readFileSync(path.join(root, '.github/workflows/nba-daily-results.yml'), 'utf8');
  assert.match(yaml, /DATA_PATHS: .*site\/data\/analysis/);
  const guards = [...yaml.matchAll(/(?:allowed=|grep -Ev )'([^'\n]*analysis[^'\n]*)'/g)].map(m => m[1]);
  assert.equal(guards.length, 4);
  for (const guard of guards) {
    const modeGuard = guard.includes('create mode');
    const matches = line => spawnSync('grep', ['-Eq', guard], { input: line + '\n' }).status === 0;
    assert.ok(matches((modeGuard ? ' create mode 100644 ' : '') + 'site/data/analysis/' + id + '.json'));
    for (const bad of [
      'scripts/nba-analysis.js', 'site/data/analysis/' + id + '.json.tmp',
      'site/data/analysis/nested/' + id + '.json', 'site/data/analysis/not-a-game.json'
    ]) assert.ok(!matches((modeGuard ? ' create mode 100644 ' : '') + bad));
    if (modeGuard) assert.ok(!matches(' create mode 120000 site/data/analysis/' + id + '.json'));
  }
  const newPins = fixturePins();
  const basePins = newPins.replace(/(var pregamePins = Object\.freeze\(\{)\n    '0022600274': '[a-f0-9]{64}'/, '$1');
  const args = {
    basePins, newPins,
    nameStatus: 'A\tsite/data/analysis/' + id + '.json', written: ['data/analysis/' + id + '.json'],
    analysisFiles: { [id]: { next: { ...example, postgame: null }, reported: { ...example, postgame: null } } }
  };
  args.nameStatus += '\nM\tsite/js/data/result-pins.js';
  assert.deepEqual(D.checkPublishDiff(args).added, ['site/data/analysis/' + id + '.json']);
  assert.throws(() => D.checkPublishDiff({ ...args, nameStatus: args.nameStatus.replace('A\t', 'D\t') }), /PUBLISH_DIFF_UNEXPECTED/);
  assert.throws(() => D.checkPublishDiff({ ...args, analysisFiles: {} }), /PUBLISH_ANALYSIS_NOT_REPORT/);
  assert.throws(() => D.checkPublishDiff({ ...args, nameStatus: args.nameStatus.replace('A\t', 'M\t'),
    analysisFiles: { [id]: { previous: { ...example, postgame: null }, next: example, reported: { ...example, authority: 'unexpected' } } }
  }), /PUBLISH_ANALYSIS_NOT_REPORT/);
});

test('every verified historical box has a schema-shaped postgame document and its original receipt', () => {
  const boxes = json('nba-game-boxes.json');
  const ids = fs.readdirSync(path.join(site, 'data/analysis')).filter(file => /^\d{10}\.json$/.test(file));
  const assertSource = s => {
    assert.deepEqual(Object.keys(s).sort(), ['label', 'observedAt', 'url']);
    assert.match(s.url, /^https:\/\//);
    assert.ok(Number.isFinite(Date.parse(s.observedAt)));
  };
  for (const [id, box] of Object.entries(boxes)) {
    const file = id + '.json';
    assert.ok(ids.includes(file), id);
    const r = json('results/' + file);
    const doc = json('analysis/' + file);
    assert.deepEqual(Object.keys(doc).sort(), ['authority', 'away', 'home', 'nbaGameId', 'origin', 'postgame', 'pregame', 'schema', 'tipoffAt']);
    assert.equal(doc.schema, 'mosport-b/public-analysis@1');
    assert.equal(doc.origin, 'TEMPLATE_V1');
    assert.equal(doc.nbaGameId, id);
    assert.deepEqual([doc.away, doc.home], [r.away, r.home]);
    const post = doc.postgame;
    assert.deepEqual(Object.keys(post).sort(), ['facts', 'generatedAt', 'predictionCheck', 'receiptRef', 'sentences', 'sources']);
    assert.equal(post.receiptRef, r.receiptRef);
    assert.equal(post.receiptRef, box.receiptRef);
    assert.ok(post.sources.length);
    post.sources.forEach(assertSource);
    assert.ok(post.sources.every(s => Date.parse(s.observedAt) <= Date.parse(post.generatedAt)));
    assert.ok(post.sentences.length && post.sentences.every(s => A.validSentence(post, s)));
    assert.equal(post.facts.final.away, r.awayScore);
    assert.equal(post.facts.final.home, r.homeScore);
    assert.ok(post.facts.differentials.length <= 3);
    if (id === example.nbaGameId) {
      const pre = doc.pregame;
      assert.deepEqual(Object.keys(pre).sort(), ['facts', 'frozenAt', 'researchPrediction', 'sentences', 'sources']);
      assert.deepEqual(pre.facts, { away: { wins: 1, losses: 15 }, home: { wins: 13, losses: 3 } });
      assert.ok(Date.parse(pre.researchPrediction.lockedAt) < Date.parse(pre.frozenAt));
      assert.ok(Date.parse(pre.frozenAt) < Date.parse(doc.tipoffAt));
      assert.deepEqual(pre.sources, [pre.researchPrediction.evidence]);
      pre.sources.forEach(assertSource);
      assert.ok(pre.sentences.every(s => A.validSentence(pre, s)));
      assert.equal(post.predictionCheck.status, 'HIT');
    } else if (!doc.pregame) {
      assert.deepEqual(post.predictionCheck, { status: 'NO_PREGAME_PREDICTION', pick: null, winner: post.facts.final.winner, baseline: null });
    }
  }
});

test('Addendum 2 (legacy frozen picks): chronology still admits both orderings and enforces the inclusive margin', () => {
  // A new pregame has no pick; a previously frozen legacy pick is still checked when a postgame is appended.
  const pre = example.pregame;
  const check = (now, lockedAt, observedAt) => {
    const evidence = { ...source, observedAt };
    A.assertPregameChronology(game.tipoff, { frozenAt: now, sources: [evidence], facts: pre.facts,
      researchPrediction: { ...pre.researchPrediction, lockedAt, evidence } });
    return true;
  };
  const margin = '2026-11-21T17:50:00.000Z';
  const oneSecondBefore = '2026-11-21T17:49:59.000Z';
  const oneMsAfter = '2026-11-21T17:50:00.001Z';
  assert.ok(check(margin, margin, oneSecondBefore));
  assert.ok(check(margin, oneSecondBefore, margin));
  assert.throws(() => check(oneMsAfter, margin, margin), /ANALYSIS_PREGAME_CHRONOLOGY/);
  assert.throws(() => check(margin, oneMsAfter, margin), /ANALYSIS_PREGAME_CHRONOLOGY/);
  assert.throws(() => check(margin, margin, oneMsAfter), /ANALYSIS_PREGAME_CHRONOLOGY/);
  assert.throws(() => A.pregameDocument(game, { now: oneMsAfter, sources: [source], facts: pre.facts }), /ANALYSIS_PREGAME_CHRONOLOGY/);
});

test('CI refuses a manual edit to frozen analysis and refuses replacement of its trusted pin', () => {
  const pins = fixturePins();
  assert.doesNotThrow(() => D.checkPregamePins(pins, { [id]: example }));
  const changed = structuredClone(example);
  changed.pregame.facts.home.wins++;
  assert.throws(() => D.checkPregamePins(pins, { [id]: changed }), /PREGAME_PIN_MISMATCH/);
  assert.throws(() => D.checkPregamePins(pins, {}), /PREGAME_PIN_DOCUMENT_MISSING/);
  const replacedPin = pins.replace(D.pregameDigest(example), D.pregameDigest(changed));
  assert.throws(() => D.checkPregamePinsAppendOnly(pins, replacedPin), /PREGAME_PINS_NOT_APPEND_ONLY/);
  assert.ok(!Object.hasOwn(json('schedules/' + id + '.json'), 'provenance'));
  assert.equal(source.url, 'https://github.com/mikemm5216/Mosport-NBA/issues/176#issuecomment-7059004271');
  assert.equal(source.observedAt, '2026-11-21T07:03:25Z');
  assert.deepEqual(example.pregame.researchPrediction.evidence, source);
});

test('committed analysis templates match the pure release API; legacy B postgame fields are left on disk unchanged', () => {
  const boxes = json('nba-game-boxes.json');
  const files = fs.readdirSync(path.join(site, 'data/analysis')).filter(file => /^\d{10}\.json$/.test(file));
  assert.ok(files.length >= 17, 'covers all launch analyses as well as later files');
  for (const file of files) {
    const doc = json('analysis/' + file);
    const { pregame, postgame, away, home } = doc;
    const original = JSON.stringify(doc);
    if (pregame) {
      const { sentences, ...block } = pregame;
      assert.deepEqual(A.renderPregameSentences({ ...block, away, home }), sentences, file);
    }
    if (postgame) {
      // The API now yields only the official final; historical files may still hold B-derived fields,
      // which the public build blanks and the reader never shows.
      const { sentences, facts, ...block } = postgame;
      const canonical = A.postgameFacts(boxes[doc.nbaGameId], json('results/' + file));
      assert.deepEqual(canonical.facts.final, facts.final, file);
      assert.deepEqual(canonical.predictionCheck, { status: 'NO_PREGAME_PREDICTION', pick: null, winner: facts.final.winner, baseline: null }, file);
      assert.deepEqual(A.renderPostgameSentences({ ...block, ...canonical, away, home }), sentences.filter(s => s.id === 'final'), file);
    }
    assert.equal(JSON.stringify(doc), original, file);
  }
});
