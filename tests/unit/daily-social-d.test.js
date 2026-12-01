'use strict';
/* Design D zh-TW daily social templates (scripts/daily-social-d.js, scripts/render-daily-social-d.js).
 * Fixture: the published https://www.mosport.app/data/daily/2026-11-30.json, byte-identical (sha256 pinned). */
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const crypto = require('node:crypto');
const D = require('../../scripts/daily-social-d.js');
const { weightedLength } = require('../../scripts/x-text.js');
const { pngSize } = require('../../scripts/render-social-card.js');
const { jpegSize } = require('../../scripts/render-daily-card.js');

const FIXTURE = path.join(__dirname, '../fixtures/daily/2026-11-30.json');
const FIXTURE_SHA = '98ea07b35bd3ed6103f9a2682186424956e27a69d7b374661262c91d840e51c6';
const bytes = fs.readFileSync(FIXTURE);
const load = () => JSON.parse(bytes.toString('utf8'));
const URL = 'https://www.mosport.app/daily.html?date=2026-11-30';
const BANNED = /%|％|勝率|機率|預測|winProb|probability/i;
const allCards = facts => D.cardPlan(facts).map(c => D.cardHtml(facts, c));

test('fixture is the verified published JSON', () => {
  assert.equal(crypto.createHash('sha256').update(bytes).digest('hex'), FIXTURE_SHA);
  assert.equal(load().schema, 'mosport-media/daily-report@1');
});

test('every copy carries the marker; X and Threads carry the canonical daily link', () => {
  const copy = D.buildCopy(D.factsFrom(load()));
  for (const k of ['x', 'threads', 'instagram']) assert.ok(copy[k].includes('MOSPORT daily report · 2026-11-30'), k);
  assert.ok(copy.x.split('\n').includes(URL));
  assert.equal(copy.xUrl, URL);
  assert.ok(copy.threads.includes(URL));
  // Instagram captions do not link (as in draft PR #84); the daily page is in the profile.
  assert.doesNotMatch(copy.instagram, /https?:\/\//);
  assert.match(copy.instagram, /Link in bio/);
});

test('X stays within 280 weighted, Threads within 500, Instagram within 2200', () => {
  const copy = D.buildCopy(D.factsFrom(load()));
  assert.ok(weightedLength(copy.x) <= 280, String(weightedLength(copy.x)));
  assert.equal(copy.counts.x.weighted, weightedLength(copy.x));
  assert.ok(copy.threads.length <= 500 && [...copy.threads].length <= 500);
  assert.ok(copy.instagram.length <= 2200);
  // The 2026-11-30 X post keeps the zh-TW names next to the tricodes.
  assert.match(copy.x, /巫師 WAS 103–115 CHA 黃蜂/);
});

test('a heavy night (15 finals, 13 next games) still fits every limit and paginates the cards', () => {
  const r = load();
  const codes = ['ATL', 'BOS', 'BKN', 'CHA', 'CHI', 'CLE', 'DAL', 'DEN', 'DET', 'GSW', 'HOU', 'IND', 'LAC', 'LAL', 'MEM', 'MIA', 'MIL', 'MIN', 'NOP', 'NYK', 'OKC', 'ORL', 'PHI', 'PHX', 'POR', 'SAC', 'SAS', 'TOR', 'UTA', 'WAS'];
  r.finals = Array.from({ length: 15 }, (_, i) => ({ nbaGameId: '0022600' + (900 + i), away: codes[2 * i], home: codes[2 * i + 1], awayScore: 99 + i, homeScore: 120 - i, tipoff: '2026-12-01T00:00:00Z' }));
  r.slate = Array.from({ length: 13 }, (_, i) => ({ nbaGameId: '0022600' + (800 + i), away: codes[2 * i], home: codes[2 * i + 1], tipoff: '2026-12-02T00:00:00Z' }));
  const facts = D.factsFrom(r);
  const copy = D.buildCopy(facts);
  assert.ok(weightedLength(copy.x) <= 280);
  assert.ok(copy.threads.length <= 500);
  for (const k of ['x', 'threads', 'instagram']) assert.ok(copy[k].includes('MOSPORT daily report · 2026-11-30'), k);
  const plan = D.cardPlan(facts);
  assert.deepEqual(plan.map(c => c.id), ['ig-card-01', 'ig-card-02', 'ig-card-03', 'ig-card-04', 'ig-card-05', 'square-card-01', 'square-card-02']);
  assert.equal(plan.filter(c => c.kind === 'finals' && c.format === 'portrait').reduce((n, c) => n + c.items.length, 0), 15);
  assert.equal(plan.filter(c => c.kind === 'slate').reduce((n, c) => n + c.items.length, 0), 13);
});

test('no percent, probability or prediction wording in any copy or card text', () => {
  const facts = D.factsFrom(load());
  const copy = D.buildCopy(facts);
  for (const k of ['x', 'threads', 'instagram']) assert.doesNotMatch(copy[k], BANNED, k);
  for (const doc of allCards(facts)) {
    const text = D.cardText(doc);
    assert.doesNotMatch(text, BANNED);
    assert.deepEqual(D.forbiddenHits(text), []);
  }
  // The guard itself catches each banned term.
  for (const w of ['60%', '６０％', '勝率', '機率', '預測', 'winProb', 'probability']) assert.ok(D.forbiddenHits('x ' + w).length, w);
});

test('scores in copy and on cards are exactly the JSON finals, with tricodes beside them', () => {
  const r = load();
  const facts = D.factsFrom(r);
  const copy = D.buildCopy(facts);
  const expected = r.finals.map(g => g.away + ' ' + g.awayScore + '–' + g.homeScore + ' ' + g.home);
  assert.deepEqual(expected, ['WAS 103–115 CHA', 'DEN 99–112 DET', 'OKC 109–101 BKN', 'LAL 105–110 HOU', 'BOS 125–101 DAL', 'SAS 125–132 MIL']);
  for (const k of ['x', 'threads', 'instagram']) {
    const found = copy[k].match(/[A-Z]{3} \d+–\d+ [A-Z]{3}/g);
    assert.deepEqual(found, expected, k);
  }
  const plan = D.cardPlan(facts);
  for (const c of plan.filter(p => p.kind === 'finals')) {
    const doc = D.cardHtml(facts, c);
    const games = [...doc.matchAll(/<article class="g" data-game="(\d+)">([\s\S]*?)<\/article>/g)].map(m => {
      const pts = [...m[2].matchAll(/<span class="pts">(\d+)<\/span>/g)].map(x => Number(x[1]));
      const codes = [...m[2].matchAll(/<i>([A-Z]{3})<\/i>/g)].map(x => x[1]);
      return { id: m[1], away: codes[0], home: codes[1], awayScore: pts[0], homeScore: pts[1] };
    });
    assert.deepEqual(games, c.items.map(g => ({ id: g.nbaGameId, away: g.away, home: g.home, awayScore: g.awayScore, homeScore: g.homeScore })));
  }
  assert.deepEqual(plan.filter(p => p.kind === 'finals' && p.format === 'square').flatMap(p => p.items.map(g => g.nbaGameId)), r.finals.map(g => g.nbaGameId));
});

test('no highlight in the JSON means no highlight anywhere; a JSON highlight is used once per game', () => {
  const facts = D.factsFrom(load());
  assert.ok(facts.finals.every(g => !('highlight' in g)));
  for (const doc of allCards(facts)) assert.doesNotMatch(doc, /class="hl"/);
  const copy = D.buildCopy(facts);
  assert.doesNotMatch(copy.threads + copy.instagram, /　· /);
  const r = load();
  r.finals[0].highlight = '延長賽後決勝負';
  const withH = D.factsFrom(r);
  const c2 = D.buildCopy(withH);
  assert.equal(c2.instagram.split('延長賽後決勝負').length - 1, 1);
  assert.equal((D.cardHtml(withH, D.cardPlan(withH)[0]).match(/class="hl"/g) || []).length, 1);
  r.finals[0].highlight = '勝率 70%';
  assert.throws(() => D.factsFrom(r), /HIGHLIGHT_FORBIDDEN/);
});

test('the English copy field of the report is never used', () => {
  const r = load();
  r.copy = { x: 'IGNORED-X', threads: 'IGNORED-T', instagram: 'IGNORED-I' };
  const copy = D.buildCopy(D.factsFrom(r));
  assert.doesNotMatch(copy.x + copy.threads + copy.instagram, /IGNORED|Official verified finals|Tonight/);
});

test('invalid input is refused rather than filled in', () => {
  const bad = mut => { const r = load(); mut(r); return () => D.factsFrom(r); };
  assert.throws(bad(r => { r.schema = 'x'; }), /SCHEMA/);
  assert.throws(bad(r => { r.skip = true; }), /REPORT_SKIPPED/);
  assert.throws(bad(r => { r.finals = []; }), /NO_FINALS/);
  assert.throws(bad(r => { r.finals[0].away = 'XXX'; }), /UNKNOWN_TEAM/);
  assert.throws(bad(r => { r.finals[0].homeScore = null; }), /BAD_SCORE/);
  assert.throws(bad(r => { r.slate[0].tipoff = 'soon'; }), /BAD_TIME/);
});

test('cards use only registry-resolved owned assets, local files and no team logos', () => {
  const site = path.resolve(__dirname, '../../site');
  const reg = require('../../site/data/asset-registry.json');
  const facts = D.factsFrom(load());
  for (const doc of allCards(facts)) {
    const srcs = [...doc.matchAll(/(?:src="|url\(')([^"']+)/g)].map(m => m[1]);
    for (const s of srcs) assert.match(s, /^(file:\/\/|local\()/, s);
    const imgs = [...doc.matchAll(/<img[^>]*src="([^"]+)"/g)].map(m => decodeURIComponent(new globalThis.URL(m[1]).pathname));
    assert.equal(imgs.length, 2);
    assert.equal(imgs[0], path.join(site, 'assets/brand/mosport-original.png'));
    assert.match(imgs[1], /assets\/characters\/(anchor|reporter)\.svg$/);
    assert.doesNotMatch(doc, /mo-team-logo|assets\/marks|assets\/teams|mosport-mark\.svg/);
    assert.doesNotMatch(doc, /https?:\/\//);
  }
  for (const name of ['anchor', 'reporter']) {
    const v = reg.logos['character-' + name].versions.find(x => x.id === reg.logos['character-' + name].activeVersion);
    assert.equal(v.rights.status, 'OWNED');
    assert.ok(v.provenance.approvedBy);
  }
});

test('renders offline: PNG cards at exact pixel sizes, IG JPEG, manifest with input hash', async () => {
  const { renderPack } = require('../../scripts/render-daily-social-d.js');
  const out = fs.mkdtempSync(path.join(os.tmpdir(), 'mo-social-d-'));
  try {
    const m = await renderPack(load(), { out, jpeg: true, source: FIXTURE, inputSha256: FIXTURE_SHA });
    assert.deepEqual(m.cards.map(c => [c.file, c.width, c.height]), [
      ['ig-card-01-1080x1350.png', 1080, 1350], ['ig-card-02-1080x1350.png', 1080, 1350], ['square-card-01-1080x1080.png', 1080, 1080]
    ]);
    for (const c of m.cards) {
      assert.deepEqual(pngSize(fs.readFileSync(path.join(out, c.file))), [c.width, c.height]);
      if (c.platform === 'instagram') assert.deepEqual(jpegSize(fs.readFileSync(path.join(out, c.jpeg.file))), [c.width, c.height]);
    }
    assert.equal(m.input.sha256, FIXTURE_SHA);
    assert.equal(m.input.highlights, 0);
    assert.equal(fs.readFileSync(path.join(out, 'x-text.txt'), 'utf8'), m.copy.x.text + '\n');
    assert.ok(m.copy.x.weighted <= 280 && m.copy.threads.chars <= 500);
    assert.ok(!fs.readdirSync(out).some(f => f.endsWith('.html')));
  } finally {
    fs.rmSync(out, { recursive: true, force: true });
  }
});

test('a card that asks for any non-file URL is blocked', async () => {
  const { renderPage } = require('../../scripts/render-daily-social-d.js');
  const { chromium } = require('playwright');
  const facts = D.factsFrom(load());
  const card = D.cardPlan(facts)[0];
  const doc = D.cardHtml(facts, card).replace('<main class="page">', '<main class="page"><img src="https://example.invalid/x.png" alt="">');
  const tmp = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'mo-social-d-')), 'c.html');
  const browser = await chromium.launch();
  try {
    await assert.rejects(renderPage(browser, doc, 1080, 1350, tmp, false), /EXTERNAL_REQUEST/);
  } finally {
    await browser.close();
    fs.rmSync(path.dirname(tmp), { recursive: true, force: true });
  }
});
