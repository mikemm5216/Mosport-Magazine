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

/* Founder 2026-12-01: older valid files still carry B's research pick, Hit/Miss check, decisive quarter,
   largest lead and differentials. They still validate, but the view model never passes them on. */
const LEGACY_VIEW_KEYS = ['prediction', 'check', 'decisiveQuarter', 'biggestLead', 'differentials'];
const noLegacyB = vm => {
  for (const block of [vm.pregame, vm.postgame].filter(Boolean)) for (const k of LEGACY_VIEW_KEYS) assert.ok(!(k in block), k);
  assert.ok(!(vm.postgame?.sentences || []).some(s => s.id !== 'final'), 'only the official-final line after the game');
};
test('valid fixtures: full, postgame-only and abstain validate; the view drops every B pick, check and derived stat', () => {
  const full = fx('full-0022600301.json');
  assert.ok(clean(v(full)));
  assert.equal(full.pregame.researchPrediction.pick, 'PHI'); // still on disk
  assert.ok(full.postgame.sentences.length > 1);
  const vm = PA.view(full, opts);
  noLegacyB(vm);
  assert.deepEqual(Object.keys(vm.postgame).sort(), ['final', 'generatedAt', 'receiptRef', 'sentences', 'sources']);
  assert.deepEqual(Object.keys(vm.pregame).sort(), ['facts', 'frozenAt', 'sentences', 'sources']);
  assert.deepEqual(vm.postgame.sentences, [{ id: 'final', en: 'Final: PHI 93, HOU 131.', zh: '終場比分：PHI 93，HOU 131。' }]);
  assert.equal(vm.pregame.sentences.length, full.pregame.sentences.length);

  const only = PA.view(fx('postgame-only-0022600300.json'), opts);
  assert.equal(only.pregame, null);
  noLegacyB(only);

  const abstain = PA.view(fx('abstain-0022600299.json'), opts);
  assert.ok(abstain.pregame && abstain.postgame);
  noLegacyB(abstain);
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
  // Wording only: fixed builder URLs (e.g. the standings URL's %20) are not copy.
  assert.doesNotMatch(JSON.stringify(vm, (k, x) => k === 'url' ? null : x), /probab|odds|%|勝率|機率/i);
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

/* Regression: real DATA PR #58 (5ada52f) files that the first validator wrongly refused. */
test('real 0274: a lock published later (evidence after lock, both <= frozenAt) passes, sparse facts render as records only', () => {
  const raw = fx('real-0022600274.json');
  assert.ok(clean(v(raw)));
  const vm = PA.view(raw, opts);
  assert.deepEqual(vm.pregame.facts.away, { wins: 1, losses: 15 });
  assert.equal(vm.pregame.facts.venue, null);
  noLegacyB(vm);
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
});

/* Regression (contract addendum 2): a live automated run observes its sources and then locks. */
test('live-shaped pregame (DATA generator): evidence observed before the lock passes; both still bound by frozenAt and the margin', () => {
  const raw = fx('live-pregame-evidence-before-lock-0022600301.json');
  const p = raw.pregame.researchPrediction;
  assert.ok(Date.parse(p.evidence.observedAt) < Date.parse(p.lockedAt));
  assert.equal(p.lockedAt, raw.pregame.frozenAt);
  assert.ok(clean(v(raw)));
  noLegacyB(PA.view(raw, opts));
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
