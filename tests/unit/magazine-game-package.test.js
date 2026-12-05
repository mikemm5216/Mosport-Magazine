'use strict';
/* MOSPORT's two per-game records -> Magazine intake view -> Magazine's four articles (fixed sentences) -> local preview.
 * Founder 2026-12-03 20:01 (Mosport-NBA #200 comment 7378051418): MOSPORT supplies data, features, picks and
 * settlement; Magazine writes the text and never fetches, computes or fills in a pick. Missing items are listed.
 *
 * EXAMPLE: tests/fixtures/magazine/a-schema-example-0022609999/ holds a pregame-data and a postgame-data file written
 * by MOSPORT's own producer (Mosport-NBA 85eed92 `nba:handoff:data`, through the #210 box runner) from SYNTHETIC
 * sources. The bytes and digests are MOSPORT's; the game, its numbers and its score are a schema example. It is not
 * a real game, never a delivery and never published. Variants below are re-signed in this file and say so. */
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const C = require('../../site/js/contracts/contracts.js');
const P = require('../../scripts/magazine-game-package.js');
const W = require('../../scripts/magazine-four-articles.js');
const V = require('../../scripts/magazine-preview.js');
const RD = require('../../site/js/data/research-display.js');
const { forbiddenHits } = require('../../scripts/daily-social-d.js');

const ROOT = path.join(__dirname, '../..');
const json = rel => JSON.parse(fs.readFileSync(path.join(ROOT, rel), 'utf8'));
const EX = 'tests/fixtures/magazine/a-schema-example-0022609999/';
const pre = () => json(EX + 'pregame-data.json');
const post = () => json(EX + 'postgame-data.json');
const BEFORE_TIP = '2026-12-04T15:00:00.000Z', LATER = '2026-12-05T00:00:00.000Z';
const sign = record => { const { dataSha256: _, ...body } = record; return { ...body, dataSha256: C.sha256(C.canonical(body)) }; };
/** A re-signed variant of the pregame example (TEST VARIANT, not MOSPORT's bytes). */
function variant(mutate) {
  const r = pre();
  mutate(r);
  if (r.analysis.status === 'A_ISSUED') {
    r.analysis.projectionDigest = RD.digest(r.analysis.display);
    r.missing = [{ item: 'official.pick', reason: r.official.reason },
      ...r.analysis.display.desks.filter(d => !d.displayEligible).map(d => ({ item: 'analysis.desk-' + d.seat, reason: d.reason }))];
  }
  return sign(r);
}
const errors = input => P.assemble({ preview: true, now: LATER, ...input }).errors;
const held = (d, reason) => Object.assign(d, { awayValue: null, homeValue: null, unit: null, displayPrecision: null, pick: null, displayEligible: false, reason, sources: [] });

test('intake, pregame only: MOSPORT’s record is read as delivered; World, the desks and what is missing come from that one record', () => {
  const out = P.assemble({ pregame: pre(), preview: true, now: BEFORE_TIP });
  assert.equal(out.ok, true);
  const pkg = out.package;
  assert.deepEqual([pkg.schema, pkg.leagueDate, pkg.nbaGameId, pkg.away, pkg.home, pkg.tipoffAt],
    ['mosport-media/game-package@1', '2026-12-04', '0022609999', 'MIL', 'PHI', '2026-12-04T15:30:00.000Z']);
  assert.equal(pkg.pregame.dataSha256, pre().dataSha256);
  assert.deepEqual([pkg.world.state, pkg.world.pick, pkg.world.dataVersion], ['NOT_ISSUED', null, pre().world.revision]);
  assert.deepEqual(pkg.research, { digest: pre().analysis.projectionDigest, publicationEligibility: 'PREVIEW_ONLY' });
  assert.equal(pkg.preview, true);
  // Seat 2 is steals, not turnovers: MOSPORT skipped the tied turnover values. Magazine takes the seat as delivered.
  assert.deepEqual(pkg.desks.map(d => [d.seat, d.featureId, d.state, d.unit, d.awayValue, d.homeValue, d.pick]), [
    [1, 'SEASON_WIN_RATIO', 'ELIGIBLE', 'WIN_LOSS_RECORD', { wins: 1, losses: 3 }, { wins: 7, losses: 1 }, 'PHI'],
    [2, 'chart.steals', 'ELIGIBLE', 'PER_GAME_SEASON_AVERAGE', 7, 8.1, 'PHI'],
    [3, 'chart.pointsSecondChance', 'ELIGIBLE', 'PER_GAME_SEASON_AVERAGE', 11, 13.4, 'PHI']]);
  assert.deepEqual([pkg.result, pkg.settlement], [null, null]);
  assert.deepEqual(pkg.missing, [{ item: 'official.pick', reason: 'FEATURE_PIPELINE_NOT_CONNECTED' },
    { item: 'result', reason: 'NO_POSTGAME_DATA_DELIVERED' }, { item: 'settlement', reason: 'NO_POSTGAME_DATA_DELIVERED' }]);
});

test('intake, with postgame: the official final and each settlement are MOSPORT’s; Magazine compares no pick with a score', () => {
  const pkg = P.assemble({ pregame: pre(), postgame: post(), preview: true, now: LATER }).package;
  assert.deepEqual(pkg.result, { awayScore: 104, homeScore: 99, receiptSha256: post().result.receiptSha256 });
  assert.deepEqual(pkg.settlement, { dataSha256: post().dataSha256, overall: null, desks: { 1: 'MISS', 2: 'MISS', 3: 'MISS' } });
  assert.deepEqual(pkg.missing, [{ item: 'official.pick', reason: 'FEATURE_PIPELINE_NOT_CONNECTED' }, { item: 'settlement.official', reason: 'FEATURE_PIPELINE_NOT_CONNECTED' }]);
  // TEST VARIANT: a settlement row re-signed with another outcome is reported as delivered. Judging it is MOSPORT's job.
  const other = post(); other.settlement.desks.rows[0].outcome = 'HIT';
  assert.equal(P.assemble({ pregame: pre(), postgame: sign(other), preview: true, now: LATER }).package.settlement.desks[1], 'HIT');
});

test('intake refuses what it cannot vouch for, as a whole', () => {
  assert.deepEqual(P.assemble({ pregame: pre(), now: LATER }).errors, ['RESEARCH_PREVIEW_ONLY'], 'a PREVIEW_ONLY display outside a preview');
  assert.deepEqual(P.assemble({ pregame: pre(), preview: true }).errors, ['NO_CLOCK']);
  assert.deepEqual(errors({}), ['PREGAME_MISSING']);
  const edited = pre(); edited.analysis.display.desks[1].homeValue = 9.9;
  assert.deepEqual(errors({ pregame: edited }), ['PREGAME_DIGEST_MISMATCH'], 'an edited value');
  const extra = sign({ ...pre(), body: 'article text' });
  assert.deepEqual(errors({ pregame: extra }), ['PREGAME_SHAPE'], 'the contract has no field for article text');
  const display = pre(); display.analysis.display.desks[1].homeValue = 9.9;
  assert.deepEqual(errors({ pregame: sign(display) }), ['RESEARCH_DIGEST_MISMATCH'], 'a display that is not the pinned copy');
  const list = pre(); list.missing = [];
  assert.deepEqual(errors({ pregame: sign(list) }), ['PREGAME_MISSING_LIST_MISMATCH'], 'missing must list exactly what is absent');
  const late = pre(); late.producedAt = '2026-12-04T15:30:00.000Z';
  assert.deepEqual(errors({ pregame: sign(late) }), ['PREGAME_CHRONOLOGY'], 'a pregame record produced at tipoff');
  const otherGame = variant(r => { r.analysis.display.nbaGameId = '0022609998'; });
  assert.deepEqual(errors({ pregame: otherGame }), ['RESEARCH_GAME_MISMATCH'], 'a display for another game');
  assert.deepEqual(errors({ pregame: pre(), postgame: sign({ ...post(), nbaGameId: '0022609998' }) }), ['POSTGAME_GAME_MISMATCH']);
  const edit = post(); edit.result.homeScore = 120;
  assert.deepEqual(errors({ pregame: pre(), postgame: edit }), ['POSTGAME_DIGEST_MISMATCH']);
  // A postgame record must settle this exact pregame record: same digest, same seat, feature, formula and pick.
  assert.deepEqual(errors({ pregame: variant(r => { r.producedAt = '2026-12-04T14:40:00.000Z'; }), postgame: post() }), ['POSTGAME_DOES_NOT_SETTLE_THIS_PREGAME']);
  const pick = post(); pick.settlement.desks.rows[1].pick = 'AWAY';
  assert.deepEqual(errors({ pregame: pre(), postgame: sign(pick) }), ['POSTGAME_SETTLEMENT_NOT_THE_PREGAME_TICKET']);
  const noTicket = post(); noTicket.settlement = { status: 'NO_PREGAME_TICKET', reason: 'NO_PREGAME_DATA_DELIVERED' }; noTicket.missing = [{ item: 'settlement', reason: 'NO_PREGAME_DATA_DELIVERED' }];
  assert.deepEqual(errors({ pregame: pre(), postgame: sign(noTicket) }), ['POSTGAME_DOES_NOT_SETTLE_THIS_PREGAME']);
});

test('four articles from the example: no overall article without an official pick; each delivered seat is written in its approved channel', () => {
  const pkg = P.assemble({ pregame: pre(), postgame: post(), preview: true, now: LATER }).package;
  const before = W.write(pkg, 'pregame'), after = W.write(pkg, 'postgame');
  assert.deepEqual([before.schema, before.template, before.preview, before.kind], ['mosport-media/four-articles@1', 'magazine-fixed-sentences@2', true, 'pregame']);
  assert.deepEqual(before.articles.map(a => [a.slot, a.state, a.name.zh]), [['mosport.main', 'MISSING', 'MOSPORT 總評'],
    ['desk.seat-1', 'WRITTEN', '@戰績控'], ['desk.seat-2', 'WRITTEN', '@護球魔人'], ['desk.seat-3', 'WRITTEN', '@二波獵人']]);
  assert.deepEqual(before.articles[0].missing, [{ item: 'official.pick', reason: 'FEATURE_PIPELINE_NOT_CONNECTED' }]);
  assert.deepEqual(before.articles[2].sentences.map(s => [s.zh, s.en]), [
    ['場均抄截：公鹿 7.0，76人 8.1。', 'Steals per game: Bucks 7.0, 76ers 8.1.'], ['@護球魔人 選76人。', '@BallSecurity picks the 76ers.']]);
  assert.deepEqual(before.articles[1].sentences[0].zh, '本季戰績：公鹿 1 勝 3 敗，76人 7 勝 1 敗。');
  // A review repeats the pregame lines and adds MOSPORT's final and settlement, nothing else.
  assert.deepEqual(after.articles[2].sentences.slice(2).map(s => [s.id, s.zh, s.en]), [
    ['final', '終場：公鹿 104，76人 99。', 'Final: Bucks 104, 76ers 99.'], ['settlement', '未命中。', 'Miss.']]);
  assert.equal(after.articles[2].state, 'WRITTEN');
  // Every sentence is bound to package fields that exist, and every number printed is one of the bound values.
  const at = p => p.split('.').reduce((o, k) => (o == null ? o : o[k]), pkg);
  for (const set of [before, after]) for (const a of set.articles) for (const s of a.sentences) {
    const bound = s.bindings.map(at);
    assert.ok(bound.every(v => v !== undefined && v !== null), a.slot + ' ' + s.id);
    const printed = (s.en.replace(/76ers/g, '').match(/\d+(\.\d+)?/g) || []).map(Number);
    for (const n of printed) assert.ok(bound.includes(n), `${a.slot} ${s.id}: ${n} is not a bound value`);
    assert.deepEqual(forbiddenHits(s.en + s.zh), []);
    assert.ok(!/%|棄權|勝率|機率/.test(s.en + s.zh));
  }
  // Before the postgame record exists a review says so instead of guessing.
  const early = W.write(P.assemble({ pregame: pre(), preview: true, now: BEFORE_TIP }).package, 'postgame').articles[1];
  assert.equal(early.state, 'PARTIAL');
  assert.deepEqual(early.missing, [{ item: 'result', reason: 'NO_POSTGAME_DATA_DELIVERED' }, { item: 'settlement.desk-1', reason: 'NO_POSTGAME_DATA_DELIVERED' }]);
});

test('four articles: a withheld seat, a feature without an approved card, an undecided unit and absent desks are missing, never worded around', () => {
  // TEST VARIANTS, re-signed here.
  const withheld = variant(r => held(r.analysis.display.desks[2], 'TIED'));
  const seat3 = W.write(P.assemble({ pregame: withheld, preview: true, now: LATER }).package, 'pregame').articles[3];
  assert.deepEqual([seat3.slot, seat3.state, seat3.sentences, seat3.missing], ['desk.seat-3', 'MISSING', [], [{ item: 'analysis.desk-3', reason: 'TIED' }]]);
  const noCard = variant(r => { r.analysis.display.desks[1].featureId = 'chart.points'; });
  assert.deepEqual(W.write(P.assemble({ pregame: noCard, preview: true, now: LATER }).package, 'pregame').articles[2].missing,
    [{ item: 'analysis.desk-2', reason: 'NO_APPROVED_CARD' }], 'chart.points has no approved on-screen label yet');
  const fraction = variant(r => Object.assign(r.analysis.display.desks[1], { featureId: 'chart.fieldGoalsPercentage', awayValue: 0.462, homeValue: 0.455, unit: 'SEASON_MADE_OVER_ATTEMPTED', displayPrecision: 3, pick: 'AWAY' }));
  const pct = P.assemble({ pregame: fraction, preview: true, now: LATER });
  assert.equal(pct.ok, true, 'the intake accepts the unit');
  assert.equal(W.write(pct.package, 'pregame').articles[2].state, 'MISSING', 'no sentence until its card and its display form are approved');
  const none = variant(r => { r.analysis = { status: 'UNAVAILABLE', reason: 'RESEARCH_DISPLAY_NOT_FILED' }; r.missing = [{ item: 'official.pick', reason: r.official.reason }, { item: 'analysis.desks', reason: 'RESEARCH_DISPLAY_NOT_FILED' }]; });
  const bare = P.assemble({ pregame: none, now: LATER });
  assert.equal(bare.ok, true, 'a record without a display needs no preview flag');
  assert.deepEqual(W.write(bare.package, 'pregame').articles.map(a => [a.slot, a.state, a.missing[0].reason]),
    [['mosport.main', 'MISSING', 'FEATURE_PIPELINE_NOT_CONNECTED'], ['desks', 'MISSING', 'RESEARCH_DISPLAY_NOT_FILED']]);
});

test('0274 DEMO package: the flow with an official pick and its settlement, labelled DEMO', () => {
  const demo = json('tests/fixtures/magazine/demo-package-0022600274.json');
  const before = W.write(demo, 'pregame'), after = W.write(demo, 'postgame');
  assert.equal(before.mode, 'DEMO');
  assert.deepEqual(before.articles[0].sentences.map(s => s.zh), ['Mosport 選76人。']);
  assert.deepEqual(after.articles[0].sentences.map(s => s.zh), ['Mosport 選76人。', '終場：公鹿 101，76人 112。', '命中。']);
  assert.deepEqual(after.articles[2].sentences.map(s => s.zh), ['場均失誤：公鹿 13.2，76人 14.8。', '@護球魔人 選公鹿。', '終場：公鹿 101，76人 112。', '未命中。']);
  assert.deepEqual([after.articles[3].state, after.articles[3].missing], ['MISSING', [{ item: 'analysis.desk-3', reason: 'TIED' }]]);
  assert.throws(() => W.write({ ...demo, schema: 'other' }, 'pregame'), /FOUR_ARTICLES_INPUT/);
});

test('preview: text and social dry run are marked as not published; a record the intake refuses previews nothing', () => {
  const p = V.preview({ pregame: pre(), postgame: post(), now: LATER });
  assert.equal(p.ok, true);
  const md = V.markdown(p), dry = V.socialDryRun(p);
  assert.match(md, /^# DRY RUN — 未發布｜MIL @ PHI｜0022609999\n/);
  assert.ok(md.includes('場均抄截：公鹿 7.0，76人 8.1。@護球魔人 選76人。') && md.includes('`official.pick` — `FEATURE_PIPELINE_NOT_CONNECTED`'));
  const blocks = dry.trim().split('\n\n');
  assert.equal(blocks.length, 8);
  for (const b of blocks) assert.ok(b.startsWith('[DRY RUN — not published] '));
  assert.ok(blocks[0].includes('MOSPORT: nothing to post (official.pick FEATURE_PIPELINE_NOT_CONNECTED)'));
  assert.deepEqual(forbiddenHits(md + dry), []);
  const bad = pre(); bad.away = 'XXX';
  assert.deepEqual(V.preview({ pregame: bad, now: LATER }), { ok: false, errors: ['PREGAME_DIGEST_MISMATCH'] });
});
