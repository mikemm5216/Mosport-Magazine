/* Public analysis (mosport-b/public-analysis@1, Founder L2 2026-11-29 16:28): validator,
   view model and the build switch. Fixtures live under tests/fixtures/public-analysis only. */
'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const PA = require('../../site/js/data/public-analysis.js');
const { build, analysisGate, ALLOW, PUBLIC_ANALYSIS } = require('../../scripts/build-public-release.js');

const DIR = path.join(__dirname, '../fixtures/public-analysis');
const fx = name => { const raw = JSON.parse(fs.readFileSync(path.join(DIR, name))); delete raw._fixture; return raw; };
const NOW = '2026-11-29T12:00:00Z';
const TEAMS = new Set(Object.keys(require('../../site/data/asset-registry.json').teamLogos.entries));
const opts = { now: NOW, isTeam: c => TEAMS.has(c) };
const v = raw => PA.validate(raw, opts);
const clean = r => !r.envelope.length && !r.pregame.length && !r.postgame.length;

test('valid fixtures: full, postgame-only (NO_PREGAME_PREDICTION) and abstain', () => {
  const full = fx('full-0022600301.json');
  assert.ok(clean(v(full)));
  const vm = PA.view(full, opts);
  assert.equal(vm.pregame.prediction.pick, 'PHI');
  assert.equal(vm.pregame.prediction.label.zh, '研究預測');
  assert.equal(vm.postgame.check.status, 'MISS');
  assert.deepEqual(vm.postgame.check.baseline, { pick: 'HOU', status: 'HIT' });
  assert.deepEqual(vm.postgame.sentences[0], { id: 'final', en: 'Final: PHI 93, HOU 131.', zh: '終場比分：PHI 93，HOU 131。' });

  const only = PA.view(fx('postgame-only-0022600300.json'), opts);
  assert.equal(only.pregame, null);
  assert.equal(only.postgame.check.status, 'NO_PREGAME_PREDICTION');
  assert.equal(only.postgame.check.baseline, null);

  const abstain = PA.view(fx('abstain-0022600299.json'), opts);
  assert.equal(abstain.pregame.prediction.pick, null);
  assert.equal(abstain.pregame.prediction.abstainReason, 'TIE');
  assert.equal(abstain.postgame.check.status, 'ABSTAIN');
  assert.deepEqual(abstain.postgame.check.baseline, { pick: 'CHI', status: 'HIT' });
});

test('invalid fixtures drop their block whole; a scored check without its prediction drops the postgame too', () => {
  const unbound = v(fx('invalid-unbound-digit-0022600301.json'));
  assert.equal(unbound.pregame[0].code, 'PREGAME_SENTENCE');
  assert.equal(unbound.postgame[0].code, 'POSTGAME_CHECK_WITHOUT_PREDICTION');
  assert.equal(PA.view(fx('invalid-unbound-digit-0022600301.json'), opts), null);

  const word = fx('invalid-forbidden-word-0022600301.json');
  assert.equal(v(word).postgame[0].code, 'POSTGAME_SENTENCE');
  const vm = PA.view(word, opts);
  assert.ok(vm.pregame && vm.postgame === null);

  const late = v(fx('invalid-pregame-after-tip-0022600301.json'));
  assert.equal(late.pregame[0].code, 'PREGAME_NOT_BEFORE_TIPOFF');
  assert.equal(PA.view(fx('invalid-pregame-after-tip-0022600301.json'), opts), null);
});

test('timing: capture margin, lock before tip, sources before freeze, nothing from the future', () => {
  const tip = Date.parse('2026-11-29T01:30:00Z');
  const at = ms => new Date(ms).toISOString();
  let raw = fx('full-0022600301.json');
  raw.pregame.frozenAt = at(tip - PA.PREGAME_MARGIN_MS + 1);
  assert.equal(v(raw).pregame[0].code, 'PREGAME_NOT_BEFORE_TIPOFF');
  raw = fx('full-0022600301.json');
  raw.pregame.sources[0].observedAt = '2026-11-28T22:00:01.000Z';
  assert.equal(v(raw).pregame[0].code, 'PREGAME_SOURCES');
  raw = fx('full-0022600301.json');
  raw.pregame.researchPrediction.lockedAt = '2026-11-28T22:00:01.000Z'; // after freeze
  assert.equal(v(raw).pregame[0].code, 'PREGAME_PREDICTION');
  raw = fx('full-0022600301.json');
  assert.equal(PA.validate(raw, { ...opts, now: '2026-11-29T06:00:00Z' }).postgame[0].code, 'POSTGAME_FROM_THE_FUTURE');
  assert.equal(PA.validate(raw, { ...opts, now: '2026-11-28T21:00:00Z' }).pregame[0].code, 'PREGAME_FROM_THE_FUTURE');
  raw = fx('full-0022600301.json');
  raw.postgame.generatedAt = raw.tipoffAt;
  assert.equal(v(raw).postgame[0].code, 'POSTGAME_TIME');
  raw = fx('full-0022600301.json');
  raw.tipoffAt = '2026-11-29 01:30';
  assert.equal(v(raw).envelope[0].code, 'TIPOFF');
});

test('exact keys, authority, origin, teams and https source allowlist', () => {
  const bad = (mutate, part, code) => { const raw = fx('full-0022600301.json'); mutate(raw); assert.equal(v(raw)[part][0]?.code, code, code); };
  bad(r => { r.extra = 1; }, 'envelope', 'SHAPE');
  bad(r => { r.authority = 'https://github.com/mikemm5216/Mosport-Magazine/issues/50'; }, 'envelope', 'AUTHORITY');
  bad(r => { r.origin = 'AI'; }, 'envelope', 'ORIGIN');
  bad(r => { r.home = 'XYZ'; }, 'envelope', 'TEAMS');
  bad(r => { r.pregame = null; r.postgame = null; }, 'envelope', 'EMPTY');
  bad(r => { r.editorial = {}; }, 'envelope', 'SHAPE');
  bad(r => { r.pregame.winProbability = 0.6; }, 'pregame', 'PREGAME_SHAPE');
  bad(r => { r.pregame.facts.away.winPct = 0.8; }, 'pregame', 'PREGAME_FACTS');
  bad(r => { r.pregame.facts.away.wins = -1; }, 'pregame', 'PREGAME_FACTS');
  bad(r => { r.pregame.researchPrediction.confidence = 0.7; }, 'pregame', 'PREGAME_PREDICTION');
  for (const url of ['http://www.nba.com/standings', 'https://evil.example/x', 'https://www.nba.com.evil.example/', 'https://user@www.nba.com/',
    'https://www.nba.com:8443/', 'https://github.com/someoneelse/x', 'javascript:alert(1)']) {
    bad(r => { r.pregame.sources[1].url = url; }, 'pregame', 'PREGAME_SOURCES');
  }
  for (const url of ['https://stats.nba.com/x', 'https://cdn.nba.com/x', 'https://site.api.espn.com/x', 'https://github.com/mikemm5216/Mosport-NBA/issues/177'])
    assert.ok(PA.safeUrl(url), url);
});

test('research prediction is recomputed from its frozen inputs; the check must follow the frozen pick', () => {
  const bad = (mutate, part, code) => { const raw = fx('full-0022600301.json'); mutate(raw); assert.equal(v(raw)[part][0]?.code, code); };
  bad(r => { r.pregame.researchPrediction.pick = 'HOU'; }, 'pregame', 'PREGAME_PREDICTION');
  bad(r => { r.pregame.researchPrediction.inputs.away.wins = 15; }, 'pregame', 'PREGAME_PREDICTION'); // disagrees with facts
  bad(r => { r.pregame.researchPrediction.baseline.pick = 'PHI'; }, 'pregame', 'PREGAME_PREDICTION');
  bad(r => { r.pregame.researchPrediction.label.en = 'Win probability'; }, 'pregame', 'PREGAME_PREDICTION');
  bad(r => { r.postgame.predictionCheck.status = 'HIT'; }, 'postgame', 'POSTGAME_CHECK');
  bad(r => { r.postgame.predictionCheck.baseline.status = 'MISS'; }, 'postgame', 'POSTGAME_CHECK_BASELINE');
  bad(r => { r.postgame.facts.final.winner = 'PHI'; }, 'postgame', 'POSTGAME_FINAL');
  bad(r => { r.postgame.facts.decisiveQuarter.margin = 19; }, 'postgame', 'POSTGAME_QUARTER');
  bad(r => { r.postgame.facts.differentials.reverse(); }, 'postgame', 'POSTGAME_DIFFERENTIALS');
  bad(r => { r.postgame.facts.differentials[0].stat = 'winShare'; }, 'postgame', 'POSTGAME_DIFFERENTIALS');
  bad(r => { r.postgame.receiptRef = 'MAG-AUTO-0022600300-R1'; }, 'postgame', 'POSTGAME_RECEIPT');
  // SOURCE_CONFLICT abstains whatever the records say.
  const raw = fx('abstain-0022600299.json');
  raw.pregame.researchPrediction.abstainReason = 'SOURCE_CONFLICT';
  raw.pregame.researchPrediction.inputs.away = null;
  assert.ok(clean(v(raw)));
});

test('sentence binding: digit runs must equal bound values; no probability, odds, percent or unearned adjectives', () => {
  const pre = (en, zh, bindings) => { const r = fx('full-0022600301.json'); r.pregame.sentences = [{ id: 'x', en, zh, bindings }]; return v(r).pregame; };
  assert.deepEqual(pre('PHI won 16.', 'PHI 16 勝。', ['facts.away.wins']), []);
  assert.equal(pre('PHI won 16 of 20.', 'PHI 16 勝。', ['facts.away.wins'])[0].code, 'PREGAME_SENTENCE');
  assert.equal(pre('PHI won 16.', 'PHI 17 勝。', ['facts.away.wins'])[0].code, 'PREGAME_SENTENCE');
  assert.equal(pre('PHI won 16.', 'PHI 16 勝。', ['facts.away.nope'])[0].code, 'PREGAME_SENTENCE');
  assert.equal(pre('PHI won 16.', 'PHI 16 勝。', ['constructor.name'])[0].code, 'PREGAME_SENTENCE');
  assert.equal(pre('PHI won 16.', 'PHI 16 勝。', [])[0].code, 'PREGAME_SENTENCE');
  for (const [en, zh] of [['PHI has 16 wins and good odds.', 'PHI 16 勝。'], ['PHI 16 wins, a 80% chance.', 'PHI 16 勝。'],
    ['PHI 16 wins, probability high.', 'PHI 16 勝。'], ['A dominant PHI has 16 wins.', 'PHI 16 勝。'], ['PHI 16 wins.', 'PHI 16 勝，勝率高。'],
    ['PHI 16 wins.', 'PHI 16 勝，機率高。'], ['PHI 16 wins, likely to win.', 'PHI 16 勝。'], ['PHI 16 wins.', 'PHI 16 勝，賠率低。']]) {
    assert.equal(pre(en, zh, ['facts.away.wins'])[0]?.code, 'PREGAME_SENTENCE', en + ' / ' + zh);
  }
});

test('view model carries no unknown field and is a copy', () => {
  const raw = fx('full-0022600301.json');
  const vm = PA.view(raw, opts);
  vm.pregame.facts.away.wins = 99;
  assert.equal(raw.pregame.facts.away.wins, 16);
  assert.ok(!('bindings' in vm.pregame.sentences[0]));
  assert.doesNotMatch(JSON.stringify(vm), /probab|odds|%|勝率|機率/i);
});

const teams = new Set(Object.keys(require('../../site/data/asset-registry.json').teamLogos.entries));
const catalog = require('../../site/data/nba-season-2026-27.json');
const games = new Map(catalog.games.map(([id, away, home, tipoff]) => [id, { id, away, home, tipoff }]));
const boxes = require('../../site/data/nba-game-boxes.json');
const finals = new Map(['0022600299', '0022600300', '0022600301'].map(id => [id, require('../../site/data/results/' + id + '.json')]));
function withDir(files, fn) {
  const d = fs.mkdtempSync(path.join(os.tmpdir(), 'mosport-analysis-'));
  try { for (const [name, raw] of Object.entries(files)) fs.writeFileSync(path.join(d, name), typeof raw === 'string' ? raw : JSON.stringify(raw)); return fn(d); }
  finally { fs.rmSync(d, { recursive: true, force: true }); }
}

test('build switch: valid files publish, invalid blocks are withheld whole, nothing is repaired', () => {
  assert.equal(PUBLIC_ANALYSIS, true);
  assert.ok(ALLOW.includes('js/data/public-analysis.js') && ALLOW.includes('js/pages/analysis-view.js') && ALLOW.includes('css/analysis.css'));
  assert.ok(!ALLOW.some(f => /owner-edition/.test(f)));
  const wrongFinal = fx('postgame-only-0022600300.json');
  wrongFinal.postgame.facts.final.home = 120;
  const swapped = fx('abstain-0022600299.json');
  swapped.away = 'CHI'; swapped.home = 'IND';
  withDir({
    '0022600301.json': fx('full-0022600301.json'),
    '0022600299.json': fx('invalid-forbidden-word-0022600301.json'), // wrong game id inside
    '0022600300.json': wrongFinal,
    '0022600274.json': '{not json',
    'notes.txt': 'x'
  }, d => {
    const out = analysisGate(games, finals, teams, NOW, d, boxes);
    assert.deepEqual([...out.files.keys()], ['data/analysis/0022600301.json']);
    assert.deepEqual(out.index, { '0022600301': { pregame: true, postgame: true } });
    assert.equal(out.withheld['0022600299.json'], 'GAME_MISMATCH');
    assert.equal(out.withheld['0022600300.json'], 'POSTGAME_SENTENCE'); // the changed final unbinds its sentence
    assert.equal(out.withheld['0022600274.json'], 'JSON');
    assert.equal(out.withheld['notes.txt'], 'NOT_AN_ANALYSIS_FILE');
    assert.deepEqual(JSON.parse(out.files.get('data/analysis/0022600301.json')), fx('full-0022600301.json'));
  });
  withDir({ '0022600301.json': fx('invalid-forbidden-word-0022600301.json'), '0022600299.json': swapped }, d => {
    const out = analysisGate(games, finals, teams, NOW, d, boxes);
    const shipped = JSON.parse(out.files.get('data/analysis/0022600301.json'));
    assert.equal(shipped.postgame, null);
    assert.deepEqual(shipped.pregame, fx('full-0022600301.json').pregame);
    assert.deepEqual(out.index, { '0022600301': { pregame: true, postgame: false } });
    assert.equal(out.withheld['0022600299.json'], 'GAME_MISMATCH');
  });
  withDir({ '0022600301.json': fx('invalid-pregame-after-tip-0022600301.json') }, d => {
    const out = analysisGate(games, finals, teams, NOW, d, boxes);
    assert.equal(out.files.size, 0);
  });
  // A postgame for a game with no verified final in this release is withheld.
  withDir({ '0022600301.json': fx('postgame-only-0022600300.json') }, d => {
    assert.equal(analysisGate(games, new Map(), teams, NOW, d, boxes).withheld['0022600301.json'], 'GAME_MISMATCH');
  });
  withDir({ '0022600300.json': fx('postgame-only-0022600300.json') }, d => {
    const out = analysisGate(games, new Map(), teams, NOW, d, boxes);
    assert.equal(out.files.size, 0);
    assert.equal(out.withheld['0022600300.json#postgame'], 'FINAL_MISMATCH');
  });
});

test('build: the switch off ships no analysis file and a null index; on, the files and index ship', () => withDir({
  '0022600301.json': fx('full-0022600301.json'), '0022600300.json': fx('postgame-only-0022600300.json')
}, d => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'mosport-analysis-build-'));
  try {
    const on = build(path.join(tmp, 'on'), { analysisDir: d });
    assert.ok(on.files['data/analysis/0022600301.json'] && on.files['data/analysis/0022600300.json']);
    assert.deepEqual(on.publicAnalysis, { published: 2, withheld: {} });
    assert.match(fs.readFileSync(path.join(tmp, 'on/js/production-config.js'), 'utf8'),
      /publicAnalysis: \{"0022600300":\{"pregame":false,"postgame":true\},"0022600301":\{"pregame":true,"postgame":true\}\}/);
    const off = build(path.join(tmp, 'off'), { analysisDir: d, publicAnalysis: false });
    assert.ok(!Object.keys(off.files).some(f => f.startsWith('data/analysis/')));
    assert.equal(off.publicAnalysis, 'DISABLED');
    assert.match(fs.readFileSync(path.join(tmp, 'off/js/production-config.js'), 'utf8'), /publicAnalysis: null/);
  } finally { fs.rmSync(tmp, { recursive: true, force: true }); }
}));

/* Regression: real DATA PR #58 (5ada52f) files that the first validator wrongly refused. */
test('real 0274: a lock published later (evidence after lock, both <= frozenAt) passes, sparse facts render as records only', () => {
  const raw = fx('real-0022600274.json');
  assert.ok(clean(v(raw)));
  const vm = PA.view(raw, opts);
  assert.deepEqual(vm.pregame.facts.away, { wins: 1, losses: 15 });
  assert.equal(vm.pregame.facts.venue, null);
  assert.equal(vm.pregame.prediction.pick, 'PHI');
  assert.equal(vm.postgame.check.status, 'HIT');
  const ordering = (mutate, ok) => { const r = fx('real-0022600274.json'); mutate(r.pregame); assert.equal(clean(v(r)), ok); };
  ordering(p => { p.researchPrediction.evidence.observedAt = '2026-11-21T06:55:24.000Z'; p.sources[0].observedAt = '2026-11-21T06:55:24.000Z'; }, true); // evidence before lock: allowed (addendum 2)
  ordering(p => { p.researchPrediction.evidence.observedAt = '2026-11-21T07:03:26Z'; }, false); // evidence after freeze
  ordering(p => { p.researchPrediction.lockedAt = '2026-11-21T07:03:26Z'; }, false); // lock after freeze
  ordering(p => { p.researchPrediction.evidence.observedAt = p.researchPrediction.lockedAt; }, true); // equal is allowed
  ordering(p => { p.frozenAt = '2026-11-21T17:50:01Z'; }, false); // inside the 10-minute capture margin (tip 18:00Z)
  ordering(p => { p.frozenAt = '2026-11-21T17:50:00Z'; }, true);
});

test('real 0064: the original pinned NBA-<id>-R1 receipt is accepted as is; other forms are not', () => {
  const raw = fx('real-0022600064.json');
  assert.equal(raw.postgame.receiptRef, 'NBA-0022600064-R1');
  assert.ok(clean(v(raw)));
  for (const ref of ['NBA-0022600068-R1', 'MAG-0022600064-R1', 'NBA-0022600064', 'nba-0022600064-R1', 'XNBA-0022600064-R1'])
    { const r = fx('real-0022600064.json'); r.postgame.receiptRef = ref; assert.equal(v(r).postgame[0]?.code, 'POSTGAME_RECEIPT', ref); }
  // The build still requires the receipt to equal the verified result's receiptRef.
  withDir({ '0022600064.json': fx('real-0022600064.json') }, d => {
    const result = require('../../site/data/results/0022600064.json');
    assert.equal(result.receiptRef, 'NBA-0022600064-R1');
    const ok = analysisGate(games, new Map([['0022600064', result]]), teams, NOW, d, boxes);
    assert.deepEqual(ok.index, { '0022600064': { pregame: false, postgame: true } });
    const other = analysisGate(games, new Map([['0022600064', { ...result, receiptRef: 'MAG-AUTO-0022600064-R1' }]]), teams, NOW, d, boxes);
    assert.equal(other.files.size, 0);
    assert.equal(other.withheld['0022600064.json#postgame'], 'FINAL_MISMATCH');
  });
});

/* Regression (contract addendum 2): a live automated run observes its sources and then locks. */
test('live-shaped pregame (DATA generator): evidence observed before the lock passes; both still bound by frozenAt and the margin', () => {
  const raw = fx('live-pregame-evidence-before-lock-0022600301.json');
  const p = raw.pregame.researchPrediction;
  assert.ok(Date.parse(p.evidence.observedAt) < Date.parse(p.lockedAt));
  assert.equal(p.lockedAt, raw.pregame.frozenAt);
  assert.ok(clean(v(raw)));
  assert.equal(PA.view(raw, opts).pregame.prediction.pick, 'PHI');
  const variant = (mutate, ok, why) => { const r = fx('live-pregame-evidence-before-lock-0022600301.json'); mutate(r.pregame); assert.equal(clean(v(r)), ok, why); };
  variant(x => { x.researchPrediction.lockedAt = '2026-11-28T22:00:03.011Z'; }, false, 'lock after freeze');
  variant(x => { x.researchPrediction.evidence.observedAt = '2026-11-28T22:00:03.011Z'; }, false, 'evidence after freeze');
  variant(x => { x.sources[1].observedAt = '2026-11-28T22:00:03.011Z'; }, false, 'source after freeze');
  variant(x => { x.researchPrediction.evidence.observedAt = '2026-11-01T00:00:00Z'; }, true, 'evidence long before lock');
  variant(x => { x.frozenAt = x.researchPrediction.lockedAt = '2026-11-29T01:20:00.001Z'; }, false, 'inside the 10-minute margin');
  variant(x => { x.frozenAt = x.researchPrediction.lockedAt = '2026-11-29T01:20:00Z'; }, true, 'exactly at the margin');
});

/* Codex review BLOCK (#59 7253927339) and WORLD BLOCK (7253886201): reproduce each mutation on the
   real 0301 file at the release gate; every one must be withheld. */
test('release gate: reviewer mutations are withheld (swapped final, free prose, false lead, unapproved EDITORIAL)', () => {
  const real = () => fx('real-0022600301.json');
  const gate = raw => withDir({ '0022600301.json': raw }, d => analysisGate(games, finals, teams, NOW, d, boxes));
  const base = gate(real());
  assert.deepEqual(base.index, { '0022600301': { pregame: false, postgame: true } });
  assert.deepEqual(base.withheld, {});

  // Swapped final digits in copy only (facts intact; the old digit-membership check let this pass).
  let raw = real();
  raw.postgame.sentences[0].en = 'Final: PHI 131, HOU 93.';
  assert.ok(!PA.validate(raw, opts).postgame.length, 'still passes the structural validator');
  assert.equal(gate(raw).withheld['0022600301.json#postgame'], 'POSTGAME_SENTENCES_NOT_TEMPLATE');
  // Swapped final in the facts as well.
  raw = real();
  Object.assign(raw.postgame.facts.final, { away: 131, home: 93, winner: 'PHI' });
  assert.equal(gate(raw).files.size, 0);
  // Free prose with no digits.
  raw = real();
  raw.postgame.sentences[0].en = 'The coach was fired.';
  assert.equal(gate(raw).withheld['0022600301.json#postgame'], 'POSTGAME_SENTENCES_NOT_TEMPLATE');
  assert.equal(gate(raw).files.size, 0);
  // biggestLead 999 with the optional sentence omitted.
  raw = real();
  raw.postgame.facts.biggestLead.home = 999;
  raw.postgame.sentences = raw.postgame.sentences.filter(x => x.id !== 'biggest-lead');
  assert.ok(!PA.validate(raw, opts).postgame.length, 'still passes the structural validator');
  assert.equal(gate(raw).withheld['0022600301.json#postgame'], 'FACTS_NOT_FROM_VERIFIED_BOX');
  // Differential and decisive quarter also come from the box.
  raw = real(); raw.postgame.facts.differentials.pop(); raw.postgame.sentences.pop();
  assert.equal(gate(raw).withheld['0022600301.json#postgame'], 'FACTS_NOT_FROM_VERIFIED_BOX');
  raw = real(); raw.postgame.facts.decisiveQuarter = null; raw.postgame.sentences = raw.postgame.sentences.filter(x => x.id !== 'decisive-quarter');
  assert.equal(gate(raw).withheld['0022600301.json#postgame'], 'FACTS_NOT_FROM_VERIFIED_BOX');
  // Unapproved EDITORIAL with 'per cent': refused whole, before anything is read from it.
  raw = real();
  raw.origin = 'EDITORIAL';
  raw.editorial = { en: { title: 'x', body: ['Philadelphia is at 80 per cent to win.'] }, zh: { title: 'x', body: ['x'] }, sources: [], preparedAt: '2026-11-29T07:00:00Z' };
  const ed = gate(raw);
  assert.equal(ed.files.size, 0);
  assert.equal(ed.withheld['0022600301.json'], 'EDITORIAL_NOT_PUBLIC');
  assert.equal(PA.validate(raw, opts).envelope[0].code, 'EDITORIAL_NOT_PUBLIC');
  assert.equal(PA.view(raw, opts), null);
  assert.equal(PA.publishable(raw, opts).file, null);
});

test('EDITORIAL never reaches the public artifact: no file, no index entry, no text anywhere in the build', () => {
  const raw = fx('full-0022600301.json');
  raw.origin = 'EDITORIAL';
  const MARK = 'EDITORIAL-CANARY Philadelphia is at 80 per cent to win';
  raw.editorial = { en: { title: MARK, body: [MARK] }, zh: { title: MARK, body: [MARK] },
    sources: [{ label: 'NBA box score', url: 'https://www.nba.com/game/0022600301/box-score', observedAt: '2026-11-29T06:12:34.933Z' }], preparedAt: '2026-11-29T07:00:00Z' };
  withDir({ '0022600301.json': raw, '0022600300.json': fx('postgame-only-0022600300.json') }, d => {
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'mosport-editorial-'));
    try {
      const out = path.join(tmp, 'public');
      const rec = build(out, { analysisDir: d });
      assert.equal(rec.publicAnalysis.withheld['0022600301.json'], 'EDITORIAL_NOT_PUBLIC');
      assert.ok(!rec.files['data/analysis/0022600301.json'] && rec.files['data/analysis/0022600300.json']);
      const walk = dir => fs.readdirSync(dir, { withFileTypes: true }).flatMap(e => e.isDirectory() ? walk(path.join(dir, e.name)) : [path.join(dir, e.name)]);
      for (const file of walk(out)) {
        const body = fs.readFileSync(file, 'latin1');
        assert.ok(!body.includes('EDITORIAL-CANARY') && !body.includes('per cent to win'), file);
      }
      const index = /publicAnalysis: (\{.*?\}\}) \};/.exec(fs.readFileSync(path.join(out, 'js/production-config.js'), 'utf8'))[1];
      assert.deepEqual(Object.keys(JSON.parse(index)), ['0022600300']);
    } finally { fs.rmSync(tmp, { recursive: true, force: true }); }
  });
});

test('calendar-valid timestamps, NFKC, DATA forbidden list parity, full-width digits', () => {
  const T = require('../../scripts/nba-analysis.js');
  for (const bad of ['2026-09-31T12:00:00Z', '2026-02-29T12:00:00Z', '2026-13-01T00:00:00Z', '2026-11-29T24:00:00Z', '2026-11-29T12:60:00Z', '2026-11-29T12:00:60Z', '2026-00-10T00:00:00Z']) {
    const raw = fx('full-0022600301.json'); raw.pregame.sources[1].observedAt = bad;
    assert.equal(v(raw).pregame[0]?.code, 'PREGAME_SOURCES', bad);
  }
  { const raw = fx('full-0022600301.json'); raw.pregame.sources[1].observedAt = '2028-02-29T12:00:00Z'; assert.equal(v(raw).pregame[0]?.code, 'PREGAME_SOURCES', 'leap day is valid but in the future'); }
  { const raw = fx('full-0022600301.json'); raw.tipoffAt = '2026-11-31T01:30:00Z'; assert.equal(v(raw).envelope[0].code, 'TIPOFF'); }
  const words = ['per cent', 'per-cent', 'likelihood', 'pct', 'underdog', 'projected', 'certain', 'elite', 'crushed', 'expected to win', '８０％', '80‰', '看好', '可能', 'ｐｅｒｃｅｎｔ', 'ｏｄｄｓ', 'a fair game', 'Final: PHI 93, HOU 131.'];
  for (const w of words) assert.equal(!PA.FORBIDDEN.test(w.normalize('NFKC')), T.publicText(w), w);
  const sentence = (en, zh) => { const r = fx('full-0022600301.json'); r.pregame.sentences = [{ id: 'x', en, zh, bindings: ['facts.away.wins'] }]; return v(r).pregame; };
  assert.equal(sentence('PHI won １６.', 'PHI 16 勝。')[0]?.code, 'PREGAME_SENTENCE');
  assert.equal(sentence('PHI won 16 per cent.', 'PHI 16 勝。')[0]?.code, 'PREGAME_SENTENCE');
  assert.equal(sentence('PHI ｗｏｎ 16 ｌｉｋｅｌｙ.', 'PHI 16 勝。')[0]?.code, 'PREGAME_SENTENCE');
});

/* Codex re-review BLOCK 7254652568 / WORLD 7254653158: a source label is never free text. */
test('release gate: a non-canonical source label (the reviewer\'s exact mutation) is withheld; canonical labels are bound to their URL shape', () => {
  const PROSE = 'The coach was fired. Philadelphia has an 80 in 100 shot at winning.';
  const real = () => fx('real-0022600301.json');
  const gate = raw => withDir({ '0022600301.json': raw }, d => analysisGate(games, finals, teams, NOW, d, boxes));
  let raw = real();
  raw.postgame.sources[0].label = PROSE;
  assert.equal(v(raw).postgame[0].code, 'POSTGAME_SOURCES');
  const out = gate(raw);
  assert.equal(out.files.size, 0);
  assert.equal(out.withheld['0022600301.json'], 'POSTGAME_SOURCES');
  // The same prose on 0274's pregame evidence or source.
  raw = fx('real-0022600274.json'); raw.pregame.researchPrediction.evidence.label = PROSE;
  assert.equal(v(raw).pregame[0].code, 'PREGAME_PREDICTION');
  raw = fx('real-0022600274.json'); raw.pregame.sources[0].label = PROSE;
  assert.equal(v(raw).pregame[0].code, 'PREGAME_SOURCES');
  // A canonical label on the wrong kind of URL, or a near-miss spelling, is refused too.
  for (const [label, url] of [['NBA box score', 'https://www.nba.com/standings'], ['ESPN scoreboard', 'https://www.nba.com/game/0022600301/box-score'],
    ['NBA box score ', 'https://www.nba.com/game/0022600301/box-score'], ['nba box score', 'https://www.nba.com/game/0022600301/box-score'],
    ['NBA internal record', 'https://github.com/mikemm5216/Mosport-NBA/blob/main/x.md']]) {
    raw = real(); raw.postgame.sources[0] = { ...raw.postgame.sources[0], label, url };
    assert.equal(v(raw).postgame[0]?.code, 'POSTGAME_SOURCES', label + ' ' + url);
  }
  assert.deepEqual(PA.sourceKind({ label: 'NBA #176 INITIAL record', url: 'https://github.com/mikemm5216/Mosport-NBA/issues/176#issuecomment-7059004271' }),
    { en: 'NBA internal record', zh: 'NBA 內部紀錄', internal: true });
  assert.equal(PA.sourceKind({ label: PROSE, url: 'https://www.nba.com/game/0022600301/box-score' }), null);
});
