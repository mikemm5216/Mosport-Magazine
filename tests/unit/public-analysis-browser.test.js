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

test('public analysis renders only from valid data, labelled, without percent, in both languages and themes', async () => {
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
  /* Founder decision 2026-12-06 20:18 Taipei: the list of sources with their capture times is not shown to the
     reader. Every display name in the source kind table, in both languages, plus the list's own heading. The
     research-prediction card keeps its one evidence reference and is checked on its own. */
  const SOURCE_LIST_TEXT = new RegExp(['NBA box score', 'NBA game page', 'ESPN scoreboard', 'Official standings', 'NBA season schedule',
    'NBA final \\(previous game\\)', 'NBA internal record', 'Sources', 'NBA 技術統計', 'NBA 比賽頁面', 'ESPN 比分', '官方戰績', 'NBA 賽程',
    'NBA 終場（上一場）', 'NBA 內部紀錄', '資料來源'].join('|'));
  const noSourceList = async (page, block) => {
    assert.equal(await page.locator('.pa-sources').count(), 0);
    const rest = await page.locator(block).evaluate(el => {
      const copy = el.cloneNode(true);
      copy.querySelectorAll('#research-prediction').forEach(n => n.remove());
      return { text: copy.textContent, links: copy.querySelectorAll('a.source').length };
    });
    assert.doesNotMatch(rest.text, SOURCE_LIST_TEXT, block);
    assert.equal(rest.links, 0, block);
  };
  try {
    for (const width of [1440, 390]) for (const theme of ['light', 'dark']) {
      const ctx = await browser.newContext({ viewport: { width, height: 900 } });
      const page = await ctx.newPage();
      const errors = [];
      page.on('pageerror', e => errors.push(e.message));
      await page.clock.setFixedTime(CLOCK);
      const q = lang => '?lang=' + lang + '&theme=' + theme;

      // Match view, full file: postgame entry, pregame facts, research prediction, sentences.
      await page.goto(base + 'reader-v3.html' + q('en') + '&game=0022600301', { waitUntil: 'networkidle' });
      await page.locator('#analysis-pregame').waitFor();
      assert.equal(await page.locator('#research-prediction .pa-badge').innerText(), 'Research prediction');
      assert.match(await page.locator('#research-prediction h3').innerText(), /^Season record v1 picks the 76ers$/);
      assert.equal(await page.locator('#research-prediction .pa-baseline').innerText(), 'Home-court baseline: Rockets');
      assert.deepEqual(await page.locator('#analysis-pregame .pa-facts tbody th').allTextContents(),
        ['Record', 'Conference rank', 'Games back', 'Streak', 'Last 10', 'Home', 'Road', 'Rest days', 'Back-to-back']);
      assert.equal(await page.locator('#pa-pre-lines li').count(), fx('full-0022600301.json').pregame.sentences.length);
      assert.equal(await page.locator('#pa-pre-lines svg.card-icon').count(), 0);
      assert.match(await page.locator('#analysis-postgame-entry').innerText(), /Rockets 131–93 76ers[\s\S]*Miss/);
      assert.match(await page.locator('#analysis-postgame-entry a').getAttribute('href'), /^review\.html\?.*game=0022600301/);
      // The research card is its own aside, apart from team stats; no percent anywhere in analysis.
      assert.equal(await page.locator('#analysis-pregame aside.pa-predict').count(), 1);
      for (const sel of ['#analysis-pregame', '#analysis-postgame-entry'])
        assert.doesNotMatch(await page.locator(sel).innerText(), /%|probab|odds|chance|confiden|機率|勝率/i);
      assert.equal(await page.locator('.match-box tbody th').count(), 12); // team stats unchanged
      await noSourceList(page, '#analysis-pregame');
      // The list is only undrawn: the served data file still carries every source with its capture time.
      const kept = await page.evaluate(() => fetch('data/analysis/0022600301.json').then(r => r.json()));
      assert.deepEqual(kept.pregame.sources, fx('full-0022600301.json').pregame.sources);
      assert.deepEqual(kept.postgame.sources, fx('full-0022600301.json').postgame.sources);
      assert.ok(await noOverflow(page), 'match overflow ' + width);

      // 繁中 labels.
      await page.goto(base + 'reader-v3.html' + q('zh') + '&game=0022600301', { waitUntil: 'networkidle' });
      await page.locator('#research-prediction').waitFor();
      assert.equal(await page.locator('#research-prediction .pa-badge').innerText(), '研究預測');
      assert.match(await page.locator('#pa-pre-lines').innerText(), /PHI 本季戰績為 16 勝 4 敗。/);
      await noSourceList(page, '#analysis-pregame');
      assert.ok(await noOverflow(page));

      // Abstain and postgame-only.
      await page.goto(base + 'reader-v3.html' + q('en') + '&game=0022600299', { waitUntil: 'networkidle' });
      await page.locator('#research-prediction').waitFor();
      assert.match(await page.locator('#research-prediction').innerText(), /abstains[\s\S]*Season records are level\.[\s\S]*Home-court baseline: Bulls/);
      await page.goto(base + 'reader-v3.html' + q('en') + '&game=0022600300', { waitUntil: 'networkidle' });
      await page.locator('#analysis-postgame-entry').waitFor();
      assert.equal(await page.locator('#analysis-pregame').count(), 0);
      assert.match(await page.locator('#analysis-postgame-entry').innerText(), /No pregame prediction/);

      // Full review page.
      await page.goto(base + 'review.html' + q('en') + '&game=0022600301', { waitUntil: 'networkidle' });
      await page.locator('#analysis-review').waitFor();
      assert.match(await page.locator('#pa-rv-h').innerText(), /Rockets 131–93 76ers/);
      assert.match(await page.locator('.pa-dl').innerText(), /DECISIVE QUARTER[\s\S]*Q4 · PHI 18 – 38 HOU · Rockets \+20[\s\S]*PHI 8 · HOU 42/i);
      assert.deepEqual(await page.locator('.pa-diffs tbody th').allTextContents(), ['Fast-break points', 'Points in the paint', 'Assists']);
      assert.equal(await page.locator('.pa-diffs td.val.ahead').count(), 3);
      assert.match(await page.locator('#prediction-check').innerText(), /Research prediction[\s\S]*76ers · Miss[\s\S]*Home-court baseline: Rockets · Hit/);
      assert.equal(await page.locator('#pa-post-lines li').count(), fx('full-0022600301.json').postgame.sentences.length);
      await noSourceList(page, '#analysis-review');
      assert.doesNotMatch(await page.locator('#analysis-review').innerText(), /%|probab|odds|chance|機率|勝率/i);
      assert.ok(await noOverflow(page), 'review overflow ' + width);
      await page.goto(base + 'review.html' + q('zh') + '&game=0022600301', { waitUntil: 'networkidle' });
      await page.locator('#analysis-review').waitFor();
      await noSourceList(page, '#analysis-review');
      assert.ok(await noOverflow(page), 'review overflow zh ' + width);
      await page.goto(base + 'review.html' + q('en') + '&game=0022600300', { waitUntil: 'networkidle' });
      await page.locator('#prediction-check').waitFor();
      assert.match(await page.locator('#prediction-check').innerText(), /No pregame prediction/);

      // Real 0274: the private Mosport-NBA record is named in plain text with its time, never linked.
      await page.goto(base + 'reader-v3.html' + q('en') + '&game=0022600274', { waitUntil: 'networkidle' });
      await page.locator('#research-prediction').waitFor();
      assert.equal(await page.locator('a[href*="github.com/mikemm5216/Mosport-NBA"]').count(), 0);
      assert.match(await page.locator('#research-prediction .pa-meta').first().innerText(), /NBA internal record · \d{1,2} (?:Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Oct|Nov|Dec) \d{2}:\d{2} Taipei/);
      await noSourceList(page, '#analysis-pregame');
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
      assert.equal(await missed.locator('.card-pick').innerText(), 'Mosport: 76ers · Miss');
      await assertIcon(missed.locator('.card-pick'), 'target');
      const missIcon = await assertIcon(missed.locator('.card-pick'), 'miss');
      assert.equal(await missIcon.evaluate(el => getComputedStyle(el).color), theme === 'dark' ? 'rgb(236, 145, 149)' : 'rgb(155, 28, 34)');
      await assertIcon(missed.locator('.card-meta b'), 'flag');
      assert.equal(await page.locator('.lead .card-icon, .side .card-icon, .rail .card-icon').count(), 0);
      assert.equal(await missed.locator('.card-hook').count(), 0);
      assert.equal(await toggle('0022600301').getAttribute('aria-expanded'), 'false');
      assert.equal(await missed.getByRole('link').count(), 0);
      const listUrl = page.url();
      await toggle('0022600301').click();
      assert.equal(page.url(), listUrl);
      assert.equal(await toggle('0022600301').getAttribute('aria-expanded'), 'true');
      assert.deepEqual(await missed.locator('.pa-lines li').allTextContents(),
        [...full.pregame.sentences, ...full.postgame.sentences].map(line => line.en));
      for (const [id, type] of [['away-record', 'record'], ['away-rest', 'rest'], ['venue', 'venue'],
        ['final', 'score'], ['decisive-quarter', 'quarter'], ['biggest-lead', 'lead'], ['assists', 'assists']]) {
        await assertIcon(sentence(missed, id), type);
      }
      for (const id of ['away-rank', 'away-streak', 'away-last-ten', 'fast-break-points', 'points-in-paint']) {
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
      assert.equal(await page.locator('.card-legend').innerText(), 'Mosport 依固定賽前規則選邊，點開比賽看依據與賽後檢討。');
      assert.doesNotMatch(await page.locator('.board-main').textContent(), /研究預測/);
      assert.equal(await missed.locator('.card-pick').innerText(), 'Mosport：76人 · 未命中');
      for (const [id, status] of [['0022600300', '無賽前選隊'], ['0022600299', '棄權'], ['0022600297', null]]) {
        assert.equal(await card(id).locator('.card-pick').count(), 0);
        await toggle(id).press('Space');
        assert.deepEqual(await card(id).locator('.card-pick-status').allTextContents(), status ? [status] : []);
        assert.equal(await card(id).locator('svg[data-icon="hit"], svg[data-icon="miss"]').count(), 0);
      }
      assert.equal(await card('0022600300').locator('[id^="card-pre-"]').count(), 0);
      assert.equal(await card('0022600297').locator('.pa-lines').count(), 0);

      await page.clock.setFixedTime(new Date('2026-11-29T09:00:00Z'));
      await list('zh', '2026-11-22');
      const real = card('0022600274');
      assert.equal(await real.locator('.card-hook').innerText(), 'Ware 補進了那一球，公鹿為什麼還是差三分？');
      assert.equal(await real.locator('.card-pick').innerText(), 'Mosport：76人 · 命中');
      const hitIcon = await assertIcon(real.locator('.card-pick'), 'hit');
      assert.equal(await hitIcon.evaluate(el => getComputedStyle(el).color), theme === 'dark' ? 'rgb(128, 189, 147)' : 'rgb(31, 122, 63)');
      await toggle('0022600274').click();
      await assertIcon(sentence(real, 'points-off-turnovers'), 'turnovers');
      await assertIcon(sentence(real, 'rebounds'), 'rebounds');
      await assertIcon(real.getByRole('link', { name: '看完整分析 →', exact: true }), 'article');
      assert.ok(await noOverflow(page));

      await page.clock.setFixedTime(new Date('2026-11-29T01:00:00Z'));
      await list('en', '2026-11-29');
      assert.equal(await missed.locator('.card-pick').innerText(), 'Mosport: 76ers');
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
    // renderer itself never prints a raw label even when handed one directly. Since 2026-12-06 the source list is
    // not drawn at all, so the review prints no source; the one reference left on a page is the research card's
    // evidence, and that too is drawn from the kind table, never from the recorded label or URL.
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
        vm.pregame.sources.push({ label: prose, url: 'https://example.com/x', observedAt: vm.pregame.frozenAt });
        const known = V.pregame(c, vm);
        vm.pregame.prediction.evidence = { label: prose, url: 'https://example.com/x', observedAt: vm.pregame.frozenAt };
        const html = V.postgameReview(c, vm, '') + V.pregame(c, vm);
        return { prose: html.includes('coach was fired') || html.includes('80 in 100'), dropped: (html.match(/NBA box score/g) || []).length, canonical: (html.match(/ESPN scoreboard/g) || []).length,
          foreign: html.includes('example.com'), list: html.includes('pa-sources'), evidence: (known.match(/Official standings ↗/g) || []).length };
      });
    }, PROSE);
    assert.deepEqual(direct, { prose: false, dropped: 0, canonical: 0, foreign: false, list: false, evidence: 1 });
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
