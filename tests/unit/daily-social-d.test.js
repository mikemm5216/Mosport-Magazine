'use strict';
/* Design D zh-TW daily social templates (scripts/daily-social-d.js, scripts/render-daily-social-d.js),
 * layout per the review spec relayed 2026-12-01. Fixture: the published
 * https://www.mosport.app/data/daily/2026-11-30.json, byte-identical (sha256 pinned). */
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
const URL = 'www.mosport.app';
const MARK = 'MOSPORT daily report · 2026-11-30';
// The review spec's banned list plus CONTROL note 6. Every term must be caught by the generator's guard.
const BANNED_TERMS = ['%', '％', '勝率', '機率', '投注', '下注', '賭', '賠率', '盤口', '讓分', '棄權', '鎖定時間', '原研究票', '重鎖',
  '與 World 不同調', '內部研究', '預測傾向', '偏向', '預測', 'winProb', 'probability'];
const BANNED = /%|％|勝率|機率|投注|下注|賭|賠率|盤口|讓分|棄權|鎖定|原研究票|重鎖|不同調|內部研究|預測|傾向|偏向|winProb|probability/i;
const allCards = (facts, mode) => D.cardPlan(facts).map(c => D.cardHtml(facts, { ...c, logoMode: mode }));
const NICK_SCORES = ['巫師 103–115 黃蜂', '金塊 99–112 活塞', '雷霆 109–101 籃網', '湖人 105–110 火箭', '塞爾提克 125–101 獨行俠', '馬刺 125–132 公鹿'];

test('fixture is the verified published JSON', () => {
  assert.equal(crypto.createHash('sha256').update(bytes).digest('hex'), FIXTURE_SHA);
  assert.equal(load().schema, 'mosport-media/daily-report@1');
});

test('X: marker, count line, at most two scores chosen by weight, canonical link, ≤280 weighted', () => {
  const copy = D.buildCopy(D.factsFrom(load()));
  const lines = copy.x.split('\n');
  assert.equal(lines[0], MARK);
  assert.equal(lines[1], '昨夜 6 場終場、今晚 8 場');
  assert.deepEqual(lines.slice(2, -1), NICK_SCORES.slice(0, 2));
  assert.equal(lines[lines.length - 1], URL);
  assert.equal(copy.xScores, 2);
  assert.ok(weightedLength(copy.x) <= 280);
  assert.equal(copy.counts.x.weighted, weightedLength(copy.x));
});

test('X drops to one or zero scores when two would pass the weight limit', () => {
  const facts = D.factsFrom(load());
  const w = n => weightedLength([MARK, '昨夜 6 場終場、今晚 8 場', ...NICK_SCORES.slice(0, n), URL].join('\n'));
  assert.equal(D.xText(facts, w(2)).split('\n').length, 5);
  assert.equal(D.xText(facts, w(2) - 1).split('\n').length, 4);
  assert.equal(D.xText(facts, w(1) - 1).split('\n').length, 3);
  assert.throws(() => D.xText(facts, w(0) - 1), /X_TOO_LONG/);
  for (const n of [2, 1, 0]) assert.ok(w(n) <= 280);
});

test('Threads: marker, one score line per final, ONE slate line, link, ≤500 chars', () => {
  const copy = D.buildCopy(D.factsFrom(load()));
  const lines = copy.threads.split('\n');
  assert.equal(lines[0], MARK);
  assert.deepEqual(lines.slice(1, 7), NICK_SCORES);
  assert.equal(lines.length, 9);
  assert.match(lines[7], /^今晚（美東 12\/1）8 場，台灣時間 12\/2 08:00 起/);
  assert.equal(lines[8], URL);
  assert.ok(copy.threads.length <= 500 && [...copy.threads].length <= 500);
});

test('IG caption: marker, one score line per final, www.mosport.app only, #NBA #MOSPORT', () => {
  const copy = D.buildCopy(D.factsFrom(load()));
  assert.equal(copy.instagram, [MARK, ...NICK_SCORES, URL, '#NBA #MOSPORT'].join('\n'));
  assert.ok(copy.instagram.length <= 2200);
  for (const k of ['x', 'threads', 'instagram']) {
    assert.match(copy[k], /www\.mosport\.app/);
    assert.doesNotMatch(copy[k], /https?:\/\/|daily\.html|Link in bio/i);
  }
});

test('a heavy night (15 finals, 13 next games) still fits every limit; all finals sit on one results card', () => {
  const r = load();
  const codes = ['ATL', 'BOS', 'BKN', 'CHA', 'CHI', 'CLE', 'DAL', 'DEN', 'DET', 'GSW', 'HOU', 'IND', 'LAC', 'LAL', 'MEM', 'MIA', 'MIL', 'MIN', 'NOP', 'NYK', 'OKC', 'ORL', 'PHI', 'PHX', 'POR', 'SAC', 'SAS', 'TOR', 'UTA', 'WAS'];
  r.finals = Array.from({ length: 15 }, (_, i) => ({ nbaGameId: '0022600' + (900 + i), away: codes[2 * i], home: codes[2 * i + 1], awayScore: 99 + i, homeScore: 120 - i, tipoff: '2026-12-01T00:00:00Z' }));
  r.slate = Array.from({ length: 13 }, (_, i) => ({ nbaGameId: '0022600' + (800 + i), away: codes[2 * i], home: codes[2 * i + 1], tipoff: '2026-12-02T00:00:00Z' }));
  const facts = D.factsFrom(r);
  const copy = D.buildCopy(facts);
  assert.ok(weightedLength(copy.x) <= 280);
  assert.ok(copy.threads.length <= 500);
  for (const k of ['x', 'threads', 'instagram']) assert.ok(copy[k].includes(MARK) && copy[k].includes(URL), k);
  const plan = D.cardPlan(facts);
  assert.deepEqual(plan.map(c => c.kind), ['cover', 'results', 'slate', 'slate', 'closing']);
  assert.deepEqual(plan.filter(c => c.kind === 'results').map(c => c.items.length), [15]);
  assert.equal(plan.find(c => c.kind === 'results').items.length, facts.finals.length);
});

test('carousel for 2026-11-30: cover, one results page with every final, slate, closing; X/Threads attach results', () => {
  const facts = D.factsFrom(load());
  const plan = D.cardPlan(facts);
  assert.deepEqual(plan.map(c => c.id), ['ig-card-01-cover', 'ig-card-02-results', 'ig-card-03-slate', 'ig-card-04-closing']);
  assert.equal(plan.filter(c => c.kind === 'results').length, 1);
  assert.equal(plan.find(c => c.kind === 'results').items.length, facts.finals.length);
  assert.equal(D.attachmentFor(plan), 'ig-card-02-results');
});

test('research page 4 is OFF: never planned by default and refused when asked (待 Founder 確認)', () => {
  assert.equal(D.RESEARCH_PAGE_ENABLED, false);
  const facts = D.factsFrom(load());
  assert.ok(!D.cardPlan(facts).some(c => /research/.test(c.kind)));
  assert.throws(() => D.cardPlan(facts, { researchPage: true }), /RESEARCH_PAGE_NOT_APPROVED/);
  const src = fs.readFileSync(path.join(__dirname, '../../scripts/daily-social-d.js'), 'utf8') +
    fs.readFileSync(path.join(__dirname, '../../scripts/render-daily-social-d.js'), 'utf8');
  assert.doesNotMatch(src, /require\([^)]*research-display/);
});

test('banned wording: the guard catches every listed term; no copy or card text contains any', () => {
  for (const w of BANNED_TERMS) assert.ok(D.forbiddenHits('x ' + w + ' y').length, w);
  const facts = D.factsFrom(load());
  const copy = D.buildCopy(facts);
  for (const k of ['x', 'threads', 'instagram']) assert.doesNotMatch(copy[k], BANNED, k);
  for (const doc of allCards(facts, 'prototype')) {
    const text = D.cardText(doc);
    assert.doesNotMatch(text, BANNED);
    assert.deepEqual(D.forbiddenHits(text), []);
  }
});

test('scores in copy and on result cards are exactly the JSON finals', () => {
  const r = load();
  const facts = D.factsFrom(r);
  const copy = D.buildCopy(facts);
  assert.deepEqual(r.finals.map(g => [g.away, g.awayScore, g.homeScore, g.home]),
    [['WAS', 103, 115, 'CHA'], ['DEN', 99, 112, 'DET'], ['OKC', 109, 101, 'BKN'], ['LAL', 105, 110, 'HOU'], ['BOS', 125, 101, 'DAL'], ['SAS', 125, 132, 'MIL']]);
  assert.deepEqual(r.finals.map(D.scoreLine), NICK_SCORES);
  for (const k of ['threads', 'instagram']) assert.deepEqual(copy[k].match(/\S+ \d+–\d+ \S+/g), NICK_SCORES, k);
  const seen = [];
  for (const c of D.cardPlan(facts).filter(p => p.kind === 'results')) {
    const doc = D.cardHtml(facts, c);
    for (const m of doc.matchAll(/<article class="sr rc" data-blocks="(?:filled|outline)" data-game="(\d+)" data-away="([A-Z]{3})" data-home="([A-Z]{3})" data-away-score="(\d+)" data-home-score="(\d+)"[\s\S]*?<span class="t score"><b><span class="s[wl]">(\d+)<\/span>–<span class="s[wl]">(\d+)<\/span><\/b>/g)) {
      seen.push([m[2], Number(m[4]), Number(m[5]), m[3]]);
      assert.deepEqual([Number(m[6]), Number(m[7])], [Number(m[4]), Number(m[5])]);
    }
  }
  assert.deepEqual(seen, r.finals.map(g => [g.away, g.awayScore, g.homeScore, g.home]));
});

test('one team-block style per card; the winner is marked in the score box; no 上客下主 / 本頁 caption', () => {
  const facts = D.factsFrom(load());
  const game = blocks => {
    const doc = D.cardHtml(facts, { ...D.cardPlan(facts)[1], blocks });
    const was = doc.match(/data-game="0022600312"[\s\S]*?<\/article>/)[0];
    return { doc, was, tms: [...was.matchAll(/<span class="tm[^"]*"[^>]*>/g)].map(x => x[0]) };
  };
  // WAS 103, CHA 115. Filled: both blocks carry a team colour; outline: both are white with a team-colour outline.
  const filled = game('filled'), outline = game('outline');
  assert.equal(filled.tms.length, 2);
  assert.match(filled.tms[1], /class="tm home win fill disc" style="background:#1D1160;color:#FFFFFF"/);   // CHA primary
  assert.match(filled.tms[0], /class="tm fill disc" style="background:#[0-9A-F]{6};color:#(?:FFFFFF|0B1220)"/);
  for (const tm of outline.tms) assert.match(tm, /style="background:#FFFFFF;color:#0B1426;box-shadow:inset 0 0 0 3px #[0-9A-F]{6}"/);
  assert.match(outline.tms[1], /class="tm home win"/);
  // The winner is in the score box, the same way in both styles.
  for (const g of [filled, outline]) assert.match(g.was, /<b><span class="sl">103<\/span>–<span class="sw">115<\/span><\/b>/);
  assert.doesNotMatch(filled.doc, /上客下主|勝方實心|本頁/);
  assert.match(filled.doc, new RegExp('昨夜 ' + facts.finals.length + ' 場終場'));
});

test('no highlight in the JSON means no highlight anywhere; a JSON highlight is used once per game', () => {
  const facts = D.factsFrom(load());
  assert.ok(facts.finals.every(g => !('highlight' in g)));
  for (const doc of allCards(facts)) assert.doesNotMatch(doc, /class="hl"/);
  const copy = D.buildCopy(facts);
  assert.doesNotMatch(copy.threads + copy.instagram, /（[^）]*）\n/);
  const r = load();
  r.finals[0].highlight = '延長賽後決勝負';
  const withH = D.factsFrom(r);
  assert.equal(D.buildCopy(withH).instagram.split('延長賽後決勝負').length - 1, 1);
  assert.equal((D.cardHtml(withH, D.cardPlan(withH)[1]).match(/class="hl"/g) || []).length, 1);
  r.finals[0].highlight = '勝率 70%';
  assert.throws(() => D.factsFrom(r), /HIGHLIGHT_FORBIDDEN/);
});

test('no slate in the JSON removes the slate page and every slate line (no 0, no placeholder)', () => {
  const r = load();
  r.slate = [];
  const facts = D.factsFrom(r);
  const copy = D.buildCopy(facts);
  assert.equal(copy.x.split('\n')[1], '昨夜 6 場終場');
  assert.doesNotMatch(copy.x + copy.threads + copy.instagram, /今晚/);
  const plan = D.cardPlan(facts);
  assert.deepEqual(plan.map(c => c.kind), ['cover', 'results', 'closing']);
  for (const doc of plan.map(c => D.cardHtml(facts, c))) assert.doesNotMatch(D.cardText(doc), /今晚/);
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

test('cards use site components and local files only; characters carry the review-spec labels', () => {
  const facts = D.factsFrom(load());
  for (const mode of ['prototype', 'production']) {
    for (const doc of allCards(facts, mode)) {
      assert.match(doc, new RegExp('MOSPORT_CONFIG=\\{mode:"' + mode + '"'));
      assert.match(doc, /<base href="file:\/\/[^"]+\/site\/">/);
      assert.doesNotMatch(doc, /https?:\/\//);
      assert.doesNotMatch(doc, /<img\b/); // every image comes from a registry-resolving component
      assert.match(doc, /<mo-brand-logo tone="on-light">/);
      assert.match(doc, /MOSPORT_PAGE=\{id:"today"\}/);
      assert.match(D.cardText(doc), /www\.mosport\.app/);
      assert.doesNotMatch(D.cardText(doc), /daily\.html|Link in bio/i);
    }
  }
  const docs = allCards(facts);
  assert.match(docs[1], /<mo-team-logo code="WAS"/);
  assert.match(docs[2], /<mo-team-logo code="IND"/);
  assert.deepEqual(D.CAST, { anchor: 'Mosport Coach', reporter: '@戰績控', fan: '@護球魔人', streetballer: '@二波獵人' });
  assert.doesNotMatch(docs.join(''), /場邊記者/);
  D.assertCharacters(path.resolve(__dirname, '../../site'), Object.keys(D.CAST));
});

test('renders offline: 1080×1350 PNG + JPEG pages, team logos per policy, manifest with input hash', async () => {
  const { renderPack } = require('../../scripts/render-daily-social-d.js');
  for (const productionAssets of [false, true]) {
    const out = fs.mkdtempSync(path.join(os.tmpdir(), 'mo-social-d-'));
    try {
      const m = await renderPack(load(), { out, jpeg: true, productionAssets, source: FIXTURE, inputSha256: FIXTURE_SHA });
      assert.deepEqual(m.cards.map(c => c.file), ['ig-card-01-cover-1080x1350.png', 'ig-card-02-results-1080x1350.png',
        'ig-card-03-slate-1080x1350.png', 'ig-card-04-closing-1080x1350.png']);
      for (const c of m.cards) {
        assert.deepEqual(pngSize(fs.readFileSync(path.join(out, c.file))), [1080, 1350]);
        assert.deepEqual(jpegSize(fs.readFileSync(path.join(out, c.jpeg.file))), [1080, 1350]);
      }
      const logos = m.cards.flatMap(c => c.teamLogos);
      assert.equal(logos.length, 12 + 16);
      assert.ok(logos.every(l => /:art$/.test(l)), logos.join(','));
      assert.equal(m.teamLogos.rights, 'UNVERIFIED');
      assert.equal(m.researchPage.enabled, false);
      assert.equal(m.copy.x.image, 'ig-card-02-results-1080x1350.png');
      assert.equal(m.copy.threads.image, 'ig-card-02-results-1080x1350.png');
      assert.equal(m.input.sha256, FIXTURE_SHA);
      assert.equal(m.input.highlights, 0);
      assert.equal(fs.readFileSync(path.join(out, 'x-text.txt'), 'utf8'), m.copy.x.text + '\n');
      assert.ok(!fs.readdirSync(out).some(f => f.endsWith('.html')));
    } finally {
      fs.rmSync(out, { recursive: true, force: true });
    }
  }
});

test('a card that asks for any non-file URL is blocked', async () => {
  const { renderPage } = require('../../scripts/render-daily-social-d.js');
  const { chromium } = require('playwright');
  const facts = D.factsFrom(load());
  const card = D.cardPlan(facts)[1];
  const doc = D.cardHtml(facts, card).replace('<main class="page">', '<main class="page"><img src="https://example.invalid/x.png" alt="">');
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'mo-social-d-'));
  const browser = await chromium.launch();
  try {
    await assert.rejects(renderPage(browser, doc, path.join(dir, 'c.html'), false), /EXTERNAL_REQUEST/);
  } finally {
    await browser.close();
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

/* ---------- 2026-12-03: the published results card looked crooked (Founder 「怎麼歪歪扭扭的！」) ---------- */
// The card posted on 2026-12-03 (11 finals) used a two-column layout whose score box was as wide as its own
// digits, so every row had other column edges, and one long name ("Timberwolves") shrank the whole card to 78%.
// No test rendered that layout and measured it. These do, with that day's real report.
// These live in this file, after the other render test, so the browser renders run one after another: unit files
// run side by side on the 2-core CI runner, and two files rendering at once made a screenshot fail there (run 47092094205).
test('column cards with more than 8 games: one aligned row per game at full scale (real 2026-12-02 report and 15 games)', async () => {
  const Social = require('../../scripts/daily-social-columns.js');
  const real = JSON.parse(fs.readFileSync(path.join(__dirname, '../fixtures/daily/daily-2026-12-02.json'), 'utf8'));
  assert.equal(real.finals.length, 11);
  // Two renders only: each one starts its own browser, and the unit files run side by side on the CI runner.
  const codes = 'ATL BOS BKN CHA CHI CLE DAL DEN DET GSW HOU IND LAC LAL MEM MIA MIL MIN NOP NYK OKC ORL PHI PHX POR SAC SAS TOR UTA WAS'.split(' ');
  const fifteen = structuredClone(real);
  fifteen.finals = Array.from({ length: 15 }, (_, i) => ({ ...real.finals[0], nbaGameId: '00226009' + String(i).padStart(2, '0'),
    away: codes[i * 2], home: codes[i * 2 + 1], awayScore: 101 + i * 3, homeScore: 140 - i * 2 }));
  for (const [name, report] of [['real', real], ['fifteen', fifteen]]) {
    const plan = Social.planColumns(report);
    const imgs = await Social.renderImages(plan);
    for (const k of Object.keys(imgs)) {
      assert.equal(imgs[k].layoutScale, 1, name + ' ' + k);                 // nothing shrinks the card
      assert.equal(imgs[k].rows, plan.columns[k].card.items.length, name + ' ' + k);   // every game is a measured row
    }
  }
});

test('a row whose columns follow its own content is refused by the renderer (LAYOUT_MISALIGNED)', async () => {
  const R = require('../../scripts/render-daily-social-d.js');
  const Social = require('../../scripts/daily-social-columns.js');
  const real = JSON.parse(fs.readFileSync(path.join(__dirname, '../fixtures/daily/daily-2026-12-02.json'), 'utf8'));
  const plan = Social.planColumns(real);
  const c = plan.columns.results;
  const siteRoot = R.prepareEditorialSite(path.resolve(__dirname, '../../site'));
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'mo-misaligned-'));
  const browser = await require('playwright').chromium.launch();
  try {
    const html = D.cardHtml(plan.facts, { ...c.card, marker: c.marker, title: c.title, lang: plan.lang, page: 1, pages: 1, dense: true, logoMode: 'production', siteRoot });
    const ok = await R.renderPage(browser, html, path.join(dir, 'ok.html'), false);
    assert.equal(ok.rows, 11);
    // The published layout's rule: the score column takes the width of its own digits.
    const crooked = html.replace('</style>', '.dense .sr-in{grid-template-columns:minmax(0,1fr) auto minmax(0,1fr) auto}.dense .t{justify-items:end}</style>');
    await assert.rejects(R.renderPage(browser, crooked, path.join(dir, 'crooked.html'), false), /LAYOUT_MISALIGNED/);
    // A score that does not fit its box is refused too.
    const narrow = html.replace('</style>', '.dense .sr-in{grid-template-columns:minmax(0,1fr) auto minmax(0,1fr) 40px}</style>');
    await assert.rejects(R.renderPage(browser, narrow, path.join(dir, 'narrow.html'), false), /LAYOUT_MISALIGNED/);
  } finally {
    await browser.close();
    fs.rmSync(siteRoot, { recursive: true, force: true });
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

/* Founder 2026-12-03 21:13 「輪換著用!!如果有節日可以特別」: one style per card, rotating by ET league day, with a
 * holiday table that overrides the rotation (empty for now). */
test('team block style: one per card, set by the ET league day (alternating), overridable by the holiday table', () => {
  const Social = require('../../scripts/daily-social-columns.js');
  assert.deepEqual(D.BLOCK_STYLES, ['filled', 'outline']);
  assert.deepEqual(D.HOLIDAY_BLOCKS, {});
  // Strict day-by-day alternation, across month and year ends too; a day always gives the same style.
  assert.deepEqual(['2026-12-01', '2026-12-02', '2026-12-03', '2026-12-31', '2027-01-01'].map(d => D.blocksFor(d)), ['filled', 'outline', 'filled', 'filled', 'outline']);
  let previous = null;
  for (let t = Date.UTC(2026, 9, 1); t < Date.UTC(2028, 5, 30); t += 864e5) {   // every day, through a leap day
    const day = new Date(t).toISOString().slice(0, 10), style = D.blocksFor(day);
    assert.ok(D.BLOCK_STYLES.includes(style) && style !== previous, day);
    assert.equal(D.blocksFor(day), style);
    previous = style;
  }
  // Holiday table: an entry replaces the rotation for that day only; an unregistered style is refused.
  const holidays = { '2026-12-25': 'outline', '2027-01-01': 'filled' };
  assert.equal(D.blocksFor('2026-12-25'), 'filled');
  assert.equal(D.blocksFor('2026-12-25', holidays), 'outline');
  assert.equal(D.blocksFor('2027-01-01', holidays), 'filled');
  assert.equal(D.blocksFor('2026-12-26', holidays), D.blocksFor('2026-12-26'));
  assert.throws(() => D.blocksFor('2026-12-25', { '2026-12-25': 'snow' }), /BAD_BLOCKS/);
  assert.throws(() => D.blocksFor('Dec 25'), /BAD_LEAGUE_DAY/);

  const real = JSON.parse(fs.readFileSync(path.join(__dirname, '../fixtures/daily/daily-2026-12-02.json'), 'utf8'));
  const plan = Social.planColumns(real);
  const c = plan.columns.results;
  const card = blocks => D.cardHtml(plan.facts, { ...c.card, ...(blocks ? { blocks } : {}), marker: c.marker, title: c.title, lang: plan.lang, page: 1, pages: 1, dense: true, logoMode: 'prototype' });
  const count = (html, re) => (html.match(re) || []).length;
  // The card of ET 2026-12-02 follows its day (outline); a rerun is the same card.
  assert.equal(card(), card('outline'));
  assert.equal(card(), card());
  const filled = card('filled'), outline = card('outline');
  assert.equal(count(filled, /class="tm[^"]* fill disc"/g), 22);
  assert.equal(count(filled, /box-shadow:inset/g), 0);
  assert.equal(count(outline, /box-shadow:inset 0 0 0 3px/g), 22);
  assert.equal(count(outline, /class="tm[^"]* fill/g), 0);
  for (const [style, html] of [['filled', filled], ['outline', outline]]) {
    assert.equal(count(html, new RegExp('data-blocks="' + style + '"', 'g')), 11);
    assert.equal(count(html, /class="sw"/g), 11);   // one bright (winner) and one dimmed score per game
    assert.equal(count(html, /class="sl"/g), 11);
  }
  // The old rule (winner filled, loser outlined) is no longer a style.
  assert.throws(() => card('winner'), /BAD_BLOCKS/);
  assert.throws(() => card('striped'), /BAD_BLOCKS/);
});

test('the renderer refuses a card that mixes filled and outlined team blocks (BLOCK_STYLE_MIXED)', async () => {
  const R = require('../../scripts/render-daily-social-d.js');
  const Social = require('../../scripts/daily-social-columns.js');
  const real = JSON.parse(fs.readFileSync(path.join(__dirname, '../fixtures/daily/daily-2026-12-02.json'), 'utf8'));
  const plan = Social.planColumns(real);
  const c = plan.columns.results;
  const siteRoot = R.prepareEditorialSite(path.resolve(__dirname, '../../site'));
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'mo-mixed-'));
  const browser = await require('playwright').chromium.launch();
  try {
    const html = blocks => D.cardHtml(plan.facts, { ...c.card, blocks, marker: c.marker, title: c.title, lang: plan.lang, page: 1, pages: 1, dense: true, logoMode: 'production', siteRoot });
    for (const style of D.BLOCK_STYLES) assert.equal((await R.renderPage(browser, html(style), path.join(dir, style + '.html'), false)).blocks, style);
    // One block drawn the other way (what the card posted on 2026-12-03 did for every loser).
    const oneFilled = html('outline').replace(/style="background:#FFFFFF;color:#0B1426;box-shadow:inset 0 0 0 3px (#[0-9A-F]{6})"/, 'style="background:$1;color:#FFFFFF"');
    await assert.rejects(R.renderPage(browser, oneFilled, path.join(dir, 'mixed.html'), false), /BLOCK_STYLE_MIXED/);
    const oneOutlined = html('filled').replace(/style="background:(#[0-9A-F]{6});color:#(?:FFFFFF|0B1220)"/, 'style="background:#FFFFFF;color:#0B1426;box-shadow:inset 0 0 0 3px $1"');
    await assert.rejects(R.renderPage(browser, oneOutlined, path.join(dir, 'mixed2.html'), false), /BLOCK_STYLE_MIXED/);
    // A card whose rows declare another style than the one drawn is refused too.
    await assert.rejects(R.renderPage(browser, html('filled').replace(/data-blocks="filled"/g, 'data-blocks="outline"'), path.join(dir, 'label.html'), false), /BLOCK_STYLE_MIXED/);
  } finally {
    await browser.close();
    fs.rmSync(siteRoot, { recursive: true, force: true });
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

/* Independent QA 2026-12-03 on #134 (comment 7380225479): a valid per-game highlight made its card taller and the
 * alignment check refused the whole results card. The check compares the game line, not the card. */
test('a game with a highlight note: the results card still renders, on the regular and the compact layout; a crooked row is still refused', async () => {
  const R = require('../../scripts/render-daily-social-d.js');
  const Social = require('../../scripts/daily-social-columns.js');
  const six = () => load();                                                    // tests/fixtures/daily/2026-11-30.json, 6 finals
  const eleven = () => JSON.parse(fs.readFileSync(path.join(__dirname, '../fixtures/daily/daily-2026-12-02.json'), 'utf8'));
  const cases = [
    ['six, first game noted (the QA input)', six, [0], ['延長賽後決勝負']],
    ['six, two games noted', six, [1, 5], ['Decided in overtime', 'Decided in double overtime']],
    ['eleven, one game noted', eleven, [3], ['Decided in overtime']],
    ['eleven, first and last noted', eleven, [0, 10], ['Decided in overtime', 'Decided in overtime']]
  ];
  for (const [name, make, at, notes] of cases) {
    const report = make();
    at.forEach((i, k) => { report.finals[i].highlight = notes[k]; });
    const plan = Social.planColumns(report);
    const imgs = await Social.renderImages(plan);
    assert.equal(imgs.results.rows, report.finals.length, name);
    // Notes take room: the fit loop may reduce the type one step (two notes on eleven games: 0.92). Rows still fill the card.
    assert.ok(imgs.results.layoutScale >= 0.9, name + ' ' + imgs.results.layoutScale);
  }
  // The geometry checks are unchanged for a card with a note: other column edges, or a score outside its box, are refused.
  const report = six();
  report.finals[0].highlight = '延長賽後決勝負';
  const plan = Social.planColumns(report);
  const c = plan.columns.results;
  const siteRoot = R.prepareEditorialSite(path.resolve(__dirname, '../../site'));
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'mo-noted-'));
  const browser = await require('playwright').chromium.launch();
  try {
    const html = D.cardHtml(plan.facts, { ...c.card, marker: c.marker, title: c.title, lang: plan.lang, page: 1, pages: 1, dense: false, logoMode: 'production', siteRoot });
    assert.match(html, /<article class="sr rc noted"[^>]*data-game="0022600312"[\s\S]*?<p class="hl" data-fit>延長賽後決勝負<\/p>/);
    assert.equal((await R.renderPage(browser, html, path.join(dir, 'ok.html'), false)).rows, 6);
    const crooked = html.replace('</style>', '.sr-in{grid-template-columns:1fr auto 1fr auto}</style>');
    await assert.rejects(R.renderPage(browser, crooked, path.join(dir, 'crooked.html'), false), /LAYOUT_MISALIGNED/);
    const narrow = html.replace('</style>', '.sr-in{grid-template-columns:1fr auto 1fr 40px}</style>');
    await assert.rejects(R.renderPage(browser, narrow, path.join(dir, 'narrow.html'), false), /LAYOUT_MISALIGNED/);
    // One game line taller than the others (not a note under it) is still misaligned.
    const tall = html.replace('</style>', '.rc:nth-child(2) .sr-in{padding-top:40px}</style>');
    await assert.rejects(R.renderPage(browser, tall, path.join(dir, 'tall.html'), false), /LAYOUT_MISALIGNED/);
  } finally {
    await browser.close();
    fs.rmSync(siteRoot, { recursive: true, force: true });
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
