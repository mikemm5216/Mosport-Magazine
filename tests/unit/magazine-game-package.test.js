'use strict';
/* MOSPORT data package -> Magazine intake view -> Magazine's four articles (fixed sentences).
 * Founder 2026-12-03 20:01 (Mosport-NBA #200 comment 7378051418): MOSPORT supplies data, features, picks and
 * settlement; Magazine writes the text and never fetches, computes or fills in a pick. Missing items are listed. */
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const P = require('../../scripts/magazine-game-package.js');
const W = require('../../scripts/magazine-four-articles.js');
const RD = require('../../site/js/data/research-display.js');

const ROOT = path.join(__dirname, '../..');
const json = rel => JSON.parse(fs.readFileSync(path.join(ROOT, rel), 'utf8'));
// The one real MOSPORT research delivery on file: 0022600319 IND @ CLE, PREVIEW_ONLY, digest pinned from its delivery record.
const research = () => json('data/a-handoff/2026-12-01/0022600319/research-display.json');
const DIGEST = json('data/a-handoff/2026-12-01/0022600319/delivery-record.json').deliveryReceipt.projectionDigest;
const result = () => json('site/data/results/0022600319.json');
const real = (extra = {}) => P.assemble({ research: research(), researchDigest: DIGEST, preview: true, result: result(), ...extra });
const items = pkg => pkg.missing.map(m => m.item + ' ' + m.reason);

test('0319 (real, partial): one eligible seat as delivered; the withheld seats, World, its pick and every settlement are listed as missing', () => {
  const out = real();
  assert.equal(out.ok, true);
  const pkg = out.package;
  assert.equal(pkg.schema, 'mosport-media/game-package@1');
  assert.deepEqual([pkg.nbaGameId, pkg.away, pkg.home, pkg.tipoffAt], ['0022600319', 'IND', 'CLE', '2026-12-02T00:00:00.000Z']);
  assert.deepEqual(pkg.research, { schema: 'mosport-a/research-display@1', digest: DIGEST, lockedAt: '2026-12-01T08:32:41.867Z',
    filedAt: '2026-12-01T08:32:57.213Z', analysisState: 'COMPLETE', publicationEligibility: 'PREVIEW_ONLY' });
  // Seat 1 is MOSPORT's row: feature, both values, its pick (HOME = CLE) and its sources. Nothing is added.
  const [one, two, three] = pkg.desks;
  assert.deepEqual({ ...one, sources: one.sources.map(s => s.kind) }, { seat: 1, featureId: 'SEASON_WIN_RATIO', state: 'ELIGIBLE', unit: 'WIN_LOSS_RECORD',
    awayValue: { wins: 6, losses: 14 }, homeValue: { wins: 9, losses: 11 }, pick: 'CLE', sources: ['NBA_GAME_PAGE', 'ESPN_SCOREBOARD'] });
  assert.deepEqual(two, { seat: 2, featureId: 'chart.turnovers', state: 'WITHHELD', reason: 'TIED' });
  assert.deepEqual(three, { seat: 3, featureId: 'chart.pointsSecondChance', state: 'WITHHELD', reason: 'UNVERIFIED_DISPLAY_UNIT' });
  // The verified official final on file, as it stands.
  assert.deepEqual([pkg.result.awayScore, pkg.result.homeScore], [124, 107]);
  assert.equal(pkg.world, null);
  assert.equal(pkg.settlement, null);
  assert.deepEqual(items(pkg), ['desk.2 TIED', 'desk.3 UNVERIFIED_DISPLAY_UNIT', 'world NO_PROJECTION_ON_FILE',
    'settlement.overall NO_MOSPORT_SETTLEMENT_RECORD', 'settlement.desk.1 NO_MOSPORT_SETTLEMENT_RECORD']);
  // Seat 1 took CLE and the final is IND 124, CLE 107. Magazine does not settle that: no HIT / MISS anywhere.
  assert.doesNotMatch(JSON.stringify(pkg), /"(HIT|MISS|ABSTAIN)"|winner/);
});

test('intake refuses what it cannot vouch for: wrong digest, a PREVIEW_ONLY file outside preview, an altered row, any settlement input', () => {
  assert.deepEqual(P.assemble({ research: research(), researchDigest: 'a'.repeat(63) + 'b', preview: true }), { ok: false, errors: ['RESEARCH_DIGEST_MISMATCH'] });
  assert.deepEqual(P.assemble({ research: research(), researchDigest: DIGEST }), { ok: false, errors: ['RESEARCH_PREVIEW_ONLY'] });
  const bent = research();
  bent.desks[0].pick = 'AWAY';   // a changed pick is another document: the pinned digest no longer matches
  assert.deepEqual(P.assemble({ research: bent, researchDigest: DIGEST, preview: true }).errors, ['RESEARCH_DIGEST_MISMATCH']);
  assert.deepEqual(P.assemble({ researchDigest: DIGEST }), { ok: false, errors: ['RESEARCH_MISSING'] });
  // MOSPORT has published no settlement format: anything handed in as one is refused, never interpreted.
  for (const settlement of [{ overall: 'MISS' }, 'MISS', null, { desks: { 1: 'MISS' } }]) {
    assert.deepEqual(real({ settlement }), { ok: false, errors: ['SETTLEMENT_FORMAT_UNKNOWN'] });
  }
});

test('World and the official final: read when on file and same game, otherwise missing with the reason', () => {
  const projection = (edit = {}) => ({ schema: 'mosport-a/handoff-projection@1', nbaGameId: '0022600319', away: 'IND', home: 'CLE',
    projectionSha256: 'c'.repeat(63) + 'd', aPackage: { schema: 'mosport-a/world-analysis-package@2', revision: 'sha256:4c32' },
    worldCandidate: { state: 'NOT_ISSUED', missingReason: 'FEATURE_PIPELINE_NOT_CONNECTED' }, ...edit });
  const notIssued = real({ projection: projection() }).package;
  assert.deepEqual(notIssued.world, { packageSchema: 'mosport-a/world-analysis-package@2', dataVersion: 'sha256:4c32',
    projectionSha256: 'c'.repeat(63) + 'd', state: 'NOT_ISSUED', pick: null });
  assert.ok(items(notIssued).includes('world.pick FEATURE_PIPELINE_NOT_CONNECTED'));
  // An issued result has no published pick field: the pick is not guessed from any key that may be there.
  const issued = real({ projection: projection({ worldCandidate: { state: 'ISSUED', pick: 'CLE', winner: 'CLE' } }) }).package;
  assert.equal(issued.world.pick, null);
  assert.ok(items(issued).includes('world.pick NO_MOSPORT_FORMAT_FOR_ISSUED_PICK'));
  // Another game's projection, or a malformed one, gives no World data at all.
  for (const bad of [projection({ nbaGameId: '0022600312' }), projection({ home: 'CHA' }), projection({ aPackage: {} }), {}, 'x']) {
    const pkg = real({ projection: bad }).package;
    assert.equal(pkg.world, null);
    assert.ok(items(pkg).includes('world PROJECTION_INVALID'));
  }
  // The real 0312 projection fixture is another game: refused for 0319.
  assert.ok(items(real({ projection: json('tests/fixtures/a-handoff/projection-0022600312.json') }).package).includes('world PROJECTION_INVALID'));
  // Official final: absent, another game, not FINAL.
  assert.ok(items(P.assemble({ research: research(), researchDigest: DIGEST, preview: true }).package).includes('result NO_OFFICIAL_RESULT_ON_FILE'));
  for (const bad of [{ ...result(), nbaGameId: '0022600312' }, { ...result(), status: 'LIVE' }, { ...result(), homeScore: '107' }]) {
    const pkg = real({ result: bad }).package;
    assert.equal(pkg.result, null);
    assert.ok(items(pkg).includes('result OFFICIAL_RESULT_INVALID'));
  }
});

test('four articles, 0319 real partial: overall is missing, only the eligible desk is written, every sentence is bound to package fields', () => {
  const pkg = real().package;
  const at = (obj, pointer) => pointer.split('.').reduce((o, k) => (o == null ? undefined : o[k]), obj);
  for (const kind of ['pregame', 'postgame']) {
    const doc = W.write(pkg, kind);
    assert.deepEqual([doc.schema, doc.template, doc.nbaGameId, doc.kind, doc.mode], ['mosport-media/four-articles@1', 'magazine-fixed-sentences@1', '0022600319', kind, undefined]);
    assert.deepEqual(doc.articles.map(a => a.slot + ' ' + a.state), ['mosport.main MISSING',
      'desk.season-record ' + (kind === 'pregame' ? 'WRITTEN' : 'PARTIAL'), 'desk.turnovers MISSING', 'desk.second-chance MISSING']);
    assert.deepEqual(doc.articles[0].missing, [{ item: 'world.pick', reason: 'NO_PROJECTION_ON_FILE' }]);
    assert.deepEqual(doc.articles[2].missing, [{ item: 'desk.2', reason: 'TIED' }]);
    for (const a of doc.articles) {
      if (a.state === 'MISSING') assert.deepEqual(a.sentences, []);
      for (const s of a.sentences) {
        assert.ok(s.bindings.length > 0, a.slot + ' ' + s.id);
        // Every bound field exists in the package, and every number in the sentence is one of the bound values.
        const values = s.bindings.map(b => at(pkg, b));
        assert.ok(values.every(v => v !== undefined && v !== null), a.slot + ' ' + s.id);
        for (const n of s.en.match(/\d+/g) || []) assert.ok(values.includes(Number(n)), a.slot + ' ' + s.id + ' ' + n);
      }
    }
  }
  const pre = W.write(pkg, 'pregame').articles[1];
  assert.deepEqual(pre.sentences.map(s => s.en), ['IND: 6 wins, 14 losses.', 'CLE: 9 wins, 11 losses.', 'Record Desk takes CLE.']);
  assert.deepEqual(pre.sentences.map(s => s.zh), ['IND：6 勝 14 敗。', 'CLE：9 勝 11 敗。', '戰績觀察室選 CLE。']);
  // Review: the official final is quoted; the settlement is MOSPORT's and is missing, so no verdict is written.
  const post = W.write(pkg, 'postgame').articles[1];
  assert.equal(post.sentences.at(-1).en, 'Final: IND 124, CLE 107.');
  assert.deepEqual(post.missing, [{ item: 'settlement.desk.1', reason: 'NO_MOSPORT_SETTLEMENT_RECORD' }]);
  const written = W.write(pkg, 'postgame').articles.flatMap(x => x.sentences).map(x => x.en + ' ' + x.zh).join(' ');
  assert.doesNotMatch(written, /\bhit\b|\bmiss\b|命中|\bwon\b|\blost\b|\bbeat\b|勝出|落敗/i);
});

test('0274 DEMO package: the flow end to end, labelled DEMO; a desk whose unit MOSPORT has not published is still missing', () => {
  const demo = json('tests/fixtures/magazine/demo-package-0022600274.json');
  assert.equal(demo.mode, 'DEMO');
  const pre = W.write(demo, 'pregame'), post = W.write(demo, 'postgame');
  assert.equal(pre.mode, 'DEMO');
  assert.equal(post.mode, 'DEMO');
  assert.deepEqual(pre.articles.map(a => a.slot + ' ' + a.state), ['mosport.main WRITTEN', 'desk.season-record WRITTEN', 'desk.turnovers MISSING', 'desk.second-chance MISSING']);
  assert.deepEqual(pre.articles[0].sentences.map(s => s.en), ['MOSPORT picks PHI.']);
  assert.deepEqual(post.articles[0].sentences.map(s => s.en), ['MOSPORT picks PHI.', 'Final: MIL 101, PHI 112.', 'Hit.']);
  assert.deepEqual(post.articles[1].sentences.map(s => s.zh).slice(-2), ['終場：MIL 101，PHI 112。', '命中。']);
  assert.equal(post.articles[0].state, 'WRITTEN');
  // The intake itself can never produce a DEMO package or a settlement.
  assert.equal(P.assemble({ research: research(), researchDigest: DIGEST, preview: true }).package.mode, undefined);
  assert.throws(() => W.write({ ...demo, schema: 'other' }, 'pregame'), /FOUR_ARTICLES_INPUT/);
  assert.throws(() => W.write(demo, 'live'), /FOUR_ARTICLES_INPUT/);
  // A feature without a Magazine desk, and an eligible seat in a unit without a template, are reported, not named or written.
  const odd = structuredClone(demo);
  odd.desks[1] = { seat: 2, featureId: 'chart.newThing', state: 'ELIGIBLE', unit: 'WIN_LOSS_RECORD', awayValue: { wins: 1, losses: 1 }, homeValue: { wins: 1, losses: 1 }, pick: 'MIL', sources: [] };
  odd.desks[2] = { seat: 3, featureId: 'chart.pointsSecondChance', state: 'ELIGIBLE', unit: 'PER_GAME', awayValue: 12.5, homeValue: 14, pick: 'PHI', sources: [] };
  const o = W.write(odd, 'pregame').articles;
  assert.deepEqual(o[2].missing, [{ item: 'desk.2', reason: 'NO_MAGAZINE_DESK_FOR_FEATURE' }]);
  assert.deepEqual(o[3].missing, [{ item: 'desk.3', reason: 'NO_TEMPLATE_FOR_UNIT' }]);
  assert.equal(RD.SCHEMA, demo.research.schema);
});
