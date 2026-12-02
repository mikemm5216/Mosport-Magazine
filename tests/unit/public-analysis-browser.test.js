/* Public analysis in a browser: Reader V3 match view, review.html?game=, Game Day cards.
   A throw-away production build with test fixtures (tests/fixtures/public-analysis) passed
   through --analysis-dir; site/data/analysis/ is never written. */
'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const http = require('node:http');
const { execFileSync } = require('node:child_process');

const FX = path.join(__dirname, '../fixtures/public-analysis');
const fx = name => { const raw = JSON.parse(fs.readFileSync(path.join(FX, name))); delete raw._fixture; return raw; };
const CLOCK = new Date('2026-11-29T08:00:00Z');

/* Founder 2026-12-01: no B-computed pick, Hit/Miss, "fixed pregame rule" legend, decisive quarter, largest lead or
   team-stat differentials anywhere, even though these fixtures (like older real files) still carry them. */
const B_PICK_TEXT = /Research prediction|研究預測|Season record v1|Home-court baseline|主場基準|Mosport[:：]|\bHit\b|\bMiss\b|命中|未命中|棄權|Abstain|No pregame (?:pick|prediction)|無賽前|fixed pregame rule|固定賽前規則|選邊/;
const B_STATS_TEXT = /Decisive quarter|關鍵單節|Biggest team-stat gaps|差距最大的球隊數據|Largest leads?:|最大領先：|Quarter \d+:|第 \d+ 節：/;
test('public analysis renders only from valid data, without B picks or B-derived stats, in both languages and themes', async () => {
  const { chromium } = require('playwright');
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'mosport-analysis-ui-'));
  const src = path.join(dir, 'src'), out = path.join(dir, 'public');
  fs.mkdirSync(src);
  for (const [name, id] of [['full-0022600301.json', '0022600301'], ['postgame-only-0022600300.json', '0022600300'], ['abstain-0022600299.json', '0022600299'], ['real-0022600274.json', '0022600274']])
    fs.writeFileSync(path.join(src, id + '.json'), JSON.stringify(fx(name)));
  // Synthetic pregames carry their own pins here (in production DATA commits them to result-pins.js).
  const { build, loadPregamePins } = require('../../scripts/build-public-release.js');
  const C = require('../../site/js/contracts/contracts.js');
  const pins = loadPregamePins();
  for (const n of fs.readdirSync(src)) { const r = JSON.parse(fs.readFileSync(path.join(src, n))); if (r.pregame) pins[r.nbaGameId] = C.sha256(C.canonical({ ...r, postgame: null })); }
  build(out, { readerV3Home: true, analysisDir: src, pregamePins: pins });
  const types = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript', '.css': 'text/css', '.json': 'application/json', '.svg': 'image/svg+xml', '.woff2': 'font/woff2' };
  const server = http.createServer((req, res) => {
    const rel = decodeURIComponent(new URL(req.url, 'http://x').pathname).replace(/^\/+/, '') || 'index.html';
    const file = path.join(out, rel);
    if (!file.startsWith(out + path.sep) || !fs.existsSync(file) || !fs.statSync(file).isFile()) { res.writeHead(404); return res.end(); }
    res.writeHead(200, { 'content-type': types[path.extname(file)] || 'application/octet-stream' });
    res.end(fs.readFileSync(file));
  });
  await new Promise(r => server.listen(0, '127.0.0.1', r));
  const base = 'http://127.0.0.1:' + server.address().port + '/';
  const browser = await chromium.launch();
  const noOverflow = page => page.evaluate(() => document.documentElement.scrollWidth <= innerWidth);
  try {
    for (const width of [1440, 390]) for (const theme of ['light', 'dark']) {
      const ctx = await browser.newContext({ viewport: { width, height: 900 } });
      const page = await ctx.newPage();
      const errors = [];
      page.on('pageerror', e => errors.push(e.message));
      await page.clock.setFixedTime(CLOCK);
      const q = lang => '?lang=' + lang + '&theme=' + theme;

      // Match view, full file: postgame entry and pregame facts and sentences; no research prediction card.
      await page.goto(base + 'reader-v3.html' + q('en') + '&game=0022600301', { waitUntil: 'networkidle' });
      await page.locator('#analysis-pregame').waitFor();
      assert.equal(await page.locator('#research-prediction, .pa-predict, #prediction-check').count(), 0);
      assert.doesNotMatch(await page.locator('main').innerText(), B_PICK_TEXT);
      assert.deepEqual(await page.locator('#analysis-pregame .pa-facts tbody th').allTextContents(),
        ['Record', 'Conference rank', 'Games back', 'Streak', 'Last 10', 'Home', 'Road', 'Rest days', 'Back-to-back']);
      assert.equal(await page.locator('#pa-pre-lines li').count(), fx('full-0022600301.json').pregame.sentences.length);
      assert.equal(await page.locator('#pa-pre-lines svg.card-icon').count(), 0);
      assert.match(await page.locator('#analysis-postgame-entry').innerText(), /Rockets 131–93 76ers/);
      assert.match(await page.locator('#analysis-postgame-entry a').getAttribute('href'), /^review\.html\?.*game=0022600301/);
      // No percent anywhere in analysis.
      for (const sel of ['#analysis-pregame', '#analysis-postgame-entry'])
        assert.doesNotMatch(await page.locator(sel).innerText(), /%|probab|odds|chance|confiden|機率|勝率/i);
      assert.equal(await page.locator('.match-box tbody th').count(), 12); // official team stats unchanged
      assert.equal(await page.locator('.match-box tbody th', { hasText: 'Largest lead' }).count(), 1); // official box row kept
      assert.ok(await noOverflow(page), 'match overflow ' + width);

      // 繁中 labels.
      await page.goto(base + 'reader-v3.html' + q('zh') + '&game=0022600301', { waitUntil: 'networkidle' });
      await page.locator('#analysis-pregame').waitFor();
      assert.equal(await page.locator('#research-prediction').count(), 0);
      assert.doesNotMatch(await page.locator('main').innerText(), B_PICK_TEXT);
      assert.match(await page.locator('#pa-pre-lines').innerText(), /PHI 本季戰績為 16 勝 4 敗。/);
      assert.ok(await noOverflow(page));

      // Formerly abstaining and postgame-only files: no pick, abstention or check text either.
      await page.goto(base + 'reader-v3.html' + q('en') + '&game=0022600299', { waitUntil: 'networkidle' });
      await page.locator('#analysis-pregame').waitFor();
      assert.equal(await page.locator('#research-prediction').count(), 0);
      assert.doesNotMatch(await page.locator('main').innerText(), B_PICK_TEXT);
      await page.goto(base + 'reader-v3.html' + q('en') + '&game=0022600300', { waitUntil: 'networkidle' });
      await page.locator('#analysis-postgame-entry').waitFor();
      assert.equal(await page.locator('#analysis-pregame').count(), 0);
      assert.doesNotMatch(await page.locator('#analysis-postgame-entry').innerText(), B_PICK_TEXT);

      // Full review page.
      await page.goto(base + 'review.html' + q('en') + '&game=0022600301', { waitUntil: 'networkidle' });
      await page.locator('#analysis-review').waitFor();
      assert.match(await page.locator('#pa-rv-h').innerText(), /Rockets 131–93 76ers/);
      // Only the official final remains; the B-derived quarter, lead, differentials and check are gone.
      assert.equal(await page.locator('.pa-dl, .pa-diffs, #prediction-check').count(), 0);
      assert.deepEqual(await page.locator('#pa-post-lines li').evaluateAll(xs => xs.map(li => li.dataset.sentence)), ['final']);
      assert.ok(fx('full-0022600301.json').postgame.sentences.length > 1, 'the fixture still carries the legacy lines');
      assert.doesNotMatch(await page.locator('#analysis-review').innerText(), B_PICK_TEXT);
      assert.doesNotMatch(await page.locator('#analysis-review').innerText(), B_STATS_TEXT);
      assert.equal(await page.locator('.pa-sources a').count(), 2);
      assert.doesNotMatch(await page.locator('#analysis-review').innerText(), /%|probab|odds|chance|機率|勝率/i);
      assert.ok(await noOverflow(page), 'review overflow ' + width);
      await page.goto(base + 'review.html' + q('en') + '&game=0022600300', { waitUntil: 'networkidle' });
      await page.locator('#analysis-review').waitFor();
      assert.equal(await page.locator('#prediction-check').count(), 0);
      assert.doesNotMatch(await page.locator('#analysis-review').innerText(), B_PICK_TEXT);

      // Real 0274: the private Mosport-NBA record is named in plain text with its time, never linked.
      await page.goto(base + 'reader-v3.html' + q('en') + '&game=0022600274', { waitUntil: 'networkidle' });
      await page.locator('#analysis-pregame').waitFor();
      assert.equal(await page.locator('#research-prediction').count(), 0);
      assert.equal(await page.locator('a[href*="github.com/mikemm5216/Mosport-NBA"]').count(), 0);
      assert.match(await page.locator('#analysis-pregame .pa-sources').innerText(), /^NBA internal record · /);
      assert.deepEqual(await page.locator('#analysis-pregame .pa-facts tbody th').allTextContents(), ['Record']);
      assert.ok(await noOverflow(page));

      const card = id => page.locator('.cards [data-game="' + id + '"]');
      const toggle = id => card(id).getByRole('button');
      const list = (lang, date) => page.goto(base + 'reader-v3.html' + q(lang) + '&date=' + date, { waitUntil: 'networkidle' });
      const assertIcon = async (parent, type) => {
        const icon = parent.locator('svg[data-icon="' + type + '"]');
        assert.equal(await icon.count(), 1, type);
        assert.equal(await icon.getAttribute('aria-hidden'), 'true');
        assert.equal(await icon.locator('title').count(), 0);
        assert.equal(await icon.getAttribute('stroke'), 'currentColor');
        assert.equal(await icon.getAttribute('stroke-width'), '2');
        assert.equal(await icon.getAttribute('stroke-linecap'), 'round');
        assert.equal(await icon.getAttribute('stroke-linejoin'), 'round');
        return icon;
      };
      const sentence = (gameCard, id) => gameCard.locator('.pa-lines li[data-sentence="' + id + '"]');
      const full = fx('full-0022600301.json');
      await list('en', '2026-11-29');
      const missed = card('0022600301');
      // No "Mosport: <team> · Hit/Miss" line and no target / hit / miss icon on any card.
      assert.equal(await page.locator('.card-pick, .card-pick-status, .card-legend').count(), 0);
      assert.equal(await page.locator('svg[data-icon="target"], svg[data-icon="hit"], svg[data-icon="miss"]').count(), 0);
      assert.doesNotMatch(await page.locator('.board-main').innerText(), B_PICK_TEXT);
      await assertIcon(missed.locator('.card-meta b'), 'flag');
      assert.equal(await page.locator('.lead .card-icon, .side .card-icon, .rail .card-icon').count(), 0);
      assert.equal(await missed.locator('.card-hook').count(), 0);
      assert.equal(await toggle('0022600301').getAttribute('aria-expanded'), 'false');
      assert.equal(await missed.getByRole('link').count(), 0);
      const listUrl = page.url();
      await toggle('0022600301').click();
      assert.equal(page.url(), listUrl);
      assert.equal(await toggle('0022600301').getAttribute('aria-expanded'), 'true');
      // Frozen fact lines, then only the official final: no B quarter, lead or differential lines.
      assert.deepEqual(await missed.locator('.pa-lines li').allTextContents(),
        [...full.pregame.sentences, ...full.postgame.sentences.filter(line => line.id === 'final')].map(line => line.en));
      assert.doesNotMatch(await missed.locator('.card-analysis').innerText(), B_STATS_TEXT);
      for (const id of ['decisive-quarter', 'biggest-lead', 'assists', 'fast-break-points', 'points-in-paint'])
        assert.equal(await sentence(missed, id).count(), 0, id);
      for (const [id, type] of [['away-record', 'record'], ['away-rest', 'rest'], ['venue', 'venue'], ['final', 'score']]) {
        await assertIcon(sentence(missed, id), type);
      }
      for (const id of ['away-rank', 'away-streak', 'away-last-ten']) {
        assert.equal(await sentence(missed, id).count(), 1);
        assert.equal(await sentence(missed, id).locator('svg').count(), 0);
        assert.equal(await sentence(missed, id).locator('.card-line-dot[aria-hidden="true"]').count(), 1);
      }
      const rows = await missed.locator('.pa-lines li').evaluateAll(items => items.map(li => {
        const style = getComputedStyle(li);
        const marker = li.firstElementChild;
        const text = li.lastElementChild;
        const range = document.createRange();
        range.selectNodeContents(text);
        return {
          id: li.dataset.sentence,
          markerVisible: marker.getBoundingClientRect().width > 0,
          columns: style.gridTemplateColumns.split(' '),
          listStyle: style.listStyleType,
          textStarts: Array.from(range.getClientRects(), rect => rect.left)
        };
      }));
      const textStart = rows[0].textStarts[0];
      const markerWidth = rows[0].columns[0];
      assert.ok(parseFloat(markerWidth) > 0);
      for (const row of rows) {
        assert.equal(row.listStyle, 'none', row.id);
        assert.equal(row.columns.length, 2, row.id);
        assert.equal(row.columns[0], markerWidth, row.id);
        assert.ok(row.markerVisible && row.textStarts.length > 0, row.id);
        assert.ok(row.textStarts.every(left => Math.abs(left - textStart) < 1), row.id);
      }
      const cta = missed.getByRole('link', { name: 'Read the full analysis →', exact: true });
      assert.match(await cta.getAttribute('href'), /^reader-v3\.html\?.*game=0022600301/);
      await assertIcon(cta, 'article');
      assert.ok(await noOverflow(page));
      await toggle('0022600301').press('Enter');
      assert.equal(await toggle('0022600301').getAttribute('aria-expanded'), 'false');
      assert.equal(await missed.getByRole('link').count(), 0);

      await list('zh', '2026-11-29');
      assert.equal(await page.locator('.card-legend, .card-pick').count(), 0);
      assert.doesNotMatch(await page.locator('.board-main').textContent(), B_PICK_TEXT);
      for (const id of ['0022600300', '0022600299', '0022600297']) {
        await toggle(id).press('Space');
        assert.equal(await card(id).locator('.card-pick, .card-pick-status').count(), 0);
        assert.equal(await card(id).locator('svg[data-icon="hit"], svg[data-icon="miss"], svg[data-icon="target"]').count(), 0);
      }
      assert.doesNotMatch(await page.locator('.board-main').textContent(), B_PICK_TEXT);
      assert.equal(await card('0022600300').locator('[id^="card-pre-"]').count(), 0);
      assert.equal(await card('0022600297').locator('.pa-lines').count(), 0);

      await page.clock.setFixedTime(new Date('2026-11-29T09:00:00Z'));
      await list('zh', '2026-11-22');
      const real = card('0022600274');
      assert.equal(await real.locator('.card-hook').innerText(), 'Ware 補進了那一球，公鹿為什麼還是差三分？');
      assert.equal(await real.locator('.card-pick').count(), 0);
      await toggle('0022600274').click();
      assert.equal(await sentence(real, 'points-off-turnovers').count(), 0);
      assert.equal(await sentence(real, 'rebounds').count(), 0);
      await assertIcon(sentence(real, 'final'), 'score');
      assert.doesNotMatch(await page.locator('.board-main').innerText(), B_PICK_TEXT);
      await assertIcon(real.getByRole('link', { name: '看完整分析 →', exact: true }), 'article');
      assert.ok(await noOverflow(page));

      await page.clock.setFixedTime(new Date('2026-11-29T01:00:00Z'));
      await list('en', '2026-11-29');
      assert.equal(await missed.locator('.card-pick').count(), 0);
      assert.doesNotMatch(await page.locator('.board-main').innerText(), B_PICK_TEXT);
      await assertIcon(missed.locator('.card-meta'), 'clock');
      assert.equal(await missed.locator('svg[data-icon="hit"], svg[data-icon="miss"], svg[data-icon="flag"]').count(), 0);
      await page.clock.setFixedTime(new Date('2026-11-29T16:00:00Z'));
      await list('zh', '2026-11-30');
      assert.equal(await page.locator('.cards .card').count(), 10);
      assert.equal(await page.locator('.cards .card-hook').count(), 0);
      assert.ok(await noOverflow(page));
      assert.deepEqual(errors, []);
      await ctx.close();
    }

    // The browser re-validates: a tampered file served later shows only what still passes.
    const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 } });
    const page = await ctx.newPage();
    await page.clock.setFixedTime(CLOCK);
    const serveAs = name => page.route('**/data/analysis/0022600301.json', r => r.fulfill({ contentType: 'application/json', body: JSON.stringify(fx(name)) }));
    await serveAs('invalid-forbidden-word-0022600301.json');
    await page.goto(base + 'reader-v3.html?lang=en&game=0022600301', { waitUntil: 'networkidle' });
    await page.locator('#analysis-pregame').waitFor();
    assert.equal(await page.locator('#analysis-postgame-entry').count(), 0);
    await page.goto(base + 'review.html?lang=en&game=0022600301', { waitUntil: 'networkidle' });
    await page.locator('.sheet-head').waitFor();
    assert.equal(await page.locator('#analysis-review').count(), 0);
    await page.unroute('**/data/analysis/0022600301.json');
    for (const name of ['invalid-unbound-digit-0022600301.json', 'invalid-pregame-after-tip-0022600301.json']) {
      await serveAs(name);
      await page.goto(base + 'reader-v3.html?lang=en&game=0022600301', { waitUntil: 'networkidle' });
      await page.locator('.match-box').waitFor();
      assert.equal(await page.locator('#analysis-pregame, #analysis-postgame-entry, .pa-card').count(), 0, name);
      await page.unroute('**/data/analysis/0022600301.json');
    }
    // Reviewer mutation (BLOCK 7254652568): prose in a source label. The served file is refused, and the
    // renderer itself never prints a raw label even when handed one directly.
    const PROSE = 'The coach was fired. Philadelphia has an 80 in 100 shot at winning.';
    const mutated = fx('full-0022600301.json'); mutated.postgame.sources[0].label = PROSE;
    await page.route('**/data/analysis/0022600301.json', r => r.fulfill({ contentType: 'application/json', body: JSON.stringify(mutated) }));
    await page.goto(base + 'review.html?lang=en&game=0022600301', { waitUntil: 'networkidle' });
    await page.locator('.sheet-head').waitFor();
    assert.equal(await page.locator('#analysis-review').count(), 0);
    assert.equal(await page.getByText('coach was fired').count(), 0);
    await page.unroute('**/data/analysis/0022600301.json');
    await page.goto(base + 'review.html?lang=en&game=0022600301', { waitUntil: 'networkidle' });
    await page.locator('#analysis-review').waitFor();
    const direct = await page.evaluate(prose => {
      const V = window.MOSPORT_ANALYSIS_VIEW, PA = window.MOSPORT_PUBLIC_ANALYSIS;
      return fetch('data/analysis/0022600301.json').then(r => r.json()).then(raw => {
        const vm = PA.view(raw, { now: new Date().toISOString() });
        vm.postgame.sources[0].label = prose; // bypass the validator on purpose
        vm.postgame.sources.push({ label: prose, url: 'https://example.com/x', observedAt: vm.postgame.generatedAt });
        const c = { lang: 'en', esc: s => String(s).replace(/[&<>"]/g, ch => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[ch]),
          teamName: x => x, href: (p, q) => p + '?game=' + q.game, T: k => k };
        const html = V.postgameReview(c, vm, '');
        return { prose: html.includes('coach was fired') || html.includes('80 in 100'), dropped: (html.match(/NBA box score/g) || []).length, canonical: (html.match(/ESPN scoreboard ↗/g) || []).length, foreign: html.includes('example.com') };
      });
    }, PROSE);
    assert.deepEqual(direct, { prose: false, dropped: 0, canonical: 1, foreign: false });
    // An older index that still carries pick / checkStatus: the review list shows neither and does not throw.
    const legacyList = await page.evaluate(() => {
      const cfg = window.MOSPORT_CONFIG, saved = cfg.publicAnalysis;
      cfg.publicAnalysis = Object.fromEntries(Object.entries(saved || {}).map(([id, f]) => [id, { ...f, pick: 'PHI', checkStatus: 'MISS' }]));
      const c = { lang: 'en', esc: s => String(s), teamName: x => x, href: (p, q) => p + '?game=' + q.game, T: k => k };
      try { const html = window.MOSPORT_ANALYSIS_VIEW.reviewList(c, Date.now()); return { rows: (html.match(/data-review=/g) || []).length, check: html.includes('rv-check'), text: /Research prediction|研究預測|\bMiss\b/.test(html.replace(/<[^>]+>/g, ' ')) }; }
      catch (e) { return { error: String(e) }; } finally { cfg.publicAnalysis = saved; }
    });
    assert.ok(legacyList.rows > 0, JSON.stringify(legacyList));
    assert.deepEqual({ check: legacyList.check, text: legacyList.text }, { check: false, text: false });
    // A game the build did not list is never fetched.
    let asked = false;
    await page.route('**/data/analysis/0022600297.json', r => { asked = true; r.fulfill({ status: 404, body: '' }); });
    await page.goto(base + 'reader-v3.html?lang=en&game=0022600297', { waitUntil: 'networkidle' });
    await page.locator('.match-box').waitFor();
    assert.equal(asked, false);
    await ctx.close();
  } finally {
    await browser.close();
    server.close();
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
