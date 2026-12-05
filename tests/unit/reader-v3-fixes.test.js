/* Founder review 2026-11-30 (「B線有些要調整」): standings freshness label and link, Schedule view,
   Review index, Daily in V3, one date format, 3PT wording, score-strip overflow, legacy redirects,
   phone first screen, zh period/GB labels. Runs against a throw-away --reader-v3-home build. */
'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { execFileSync } = require('node:child_process');
const F = require('../../site/js/pages/reader-v3.js');
const { target } = require('../../site/js/legacy-redirect.js');

test('zh period labels and GB-free wording; en keeps Q/OT', () => {
  assert.deepEqual([0, 1, 2, 3, 4, 5, 6].map(i => F.periodLabel(i, 'zh')), ['第一節', '第二節', '第三節', '第四節', '延長賽', '第二延長賽', '第三延長賽']);
  assert.deepEqual([0, 3, 4, 5].map(i => F.periodLabel(i, 'en')), ['Q1', 'Q4', 'OT', 'OT2']);
});

test('3PT line reads as makes/attempts with its percentage, never as a W-L record', () => {
  assert.equal(F.threeLine([19, 35], 'en'), '3PT 19/35 (54%)');
  assert.equal(F.threeLine([19, 35], 'zh'), '三分 19/35（54%）');
  assert.doesNotMatch(F.threeLine([19, 35], 'en'), /\(19[–-]35\)/);
});

test('standings lag when a final shown on the page, or any verified official box, was observed after them', () => {
  const standings = { observedAt: '2026-11-29T06:31:47.063Z' };
  assert.equal(F.standingsLag(standings, [{ observedAt: '2026-11-29T05:00:00Z' }]), false);
  assert.equal(F.standingsLag(standings, [{ observedAt: '2026-11-29T05:00:00Z' }, { observedAt: '2026-11-30T05:29:53Z' }]), true);
  assert.equal(F.standingsLag(null, [{ observedAt: '2026-11-30T05:29:53Z' }]), false);
  assert.equal(F.standingsLag(standings, [null, { observedAt: 'nope' }]), false);
  // ... or when any verified official box in the published index was observed after them: boxes
  // already observed at `now` only, a malformed entry never counts.
  const boxes = { a: { observedAt: '2026-11-28T03:45:55.505Z' }, b: { observedAt: '2026-11-30T02:39:08.631Z' }, c: { observedAt: 'nope' }, d: null };
  assert.deepEqual(F.boxSources(boxes, '2026-11-30T12:00:00Z'), [{ observedAt: boxes.a.observedAt }, { observedAt: boxes.b.observedAt }]);
  assert.deepEqual(F.boxSources(boxes, '2026-11-29T12:00:00Z'), [{ observedAt: boxes.a.observedAt }]);
  assert.deepEqual(F.boxSources(undefined, '2026-11-30T12:00:00Z'), []);
  assert.equal(F.standingsLag(standings, F.boxSources(boxes, '2026-11-30T12:00:00Z')), true);
  assert.equal(F.standingsLag(standings, F.boxSources(boxes, '2026-11-29T12:00:00Z')), false);
  // A file rebuilt from official boxes (ESPN as its one live source) is read like any other.
  const fx = require('../fixtures/reader-v3/standings.fixture.json');
  const basis = { ...fx, sources: [{ url: 'https://site.api.espn.com/apis/v2/sports/basketball/nba/standings?season=2027', observedAt: fx.observedAt }],
    basis: { previousObservedAt: '2026-11-28T00:00:00.000Z', boxes: ['0022600305'] } };
  assert.ok(F.readStandings(basis, () => true));
});

test('legacy schedule/match links forward to the V3 views and keep every other parameter', () => {
  assert.equal(target('?schedule=0022600051&lang=zh'), 'reader-v3.html?lang=zh&game=0022600051&schedule=0022600051');
  assert.equal(target('?game=0022600305&lang=en&utm_source=x&utm_campaign=c'), 'reader-v3.html?lang=en&utm_source=x&utm_campaign=c&game=0022600305&schedule=0022600305');
  assert.equal(target('?game=0022600305&schedule=0022600051'), 'reader-v3.html?game=0022600305&schedule=0022600305');
  assert.equal(target('?lang=en'), 'reader-v3.html?lang=en&view=schedule');
  assert.equal(target(''), 'reader-v3.html?view=schedule');
  assert.equal(target('?game=DEMO-0041&theme=dark'), 'reader-v3.html?theme=dark&view=schedule');
  assert.equal(target('?game=0022600305', '#film-guide'), 'reader-v3.html?game=0022600305&schedule=0022600305#film-guide');
});

test('Reader V3 fixes in a browser: standings, schedule view, review index, daily, dates, strip, redirects, phone', async () => {
  const { chromium } = require('playwright');
  const http = require('node:http');
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'mosport-v3-fixes-'));
  const out = path.join(dir, 'public');
  execFileSync(process.execPath, [path.resolve(__dirname, '../../scripts/build-public-release.js'), out, '--reader-v3-home']);
  const types = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript', '.css': 'text/css', '.json': 'application/json', '.svg': 'image/svg+xml', '.woff2': 'font/woff2', '.png': 'image/png' };
  const server = http.createServer((req, res) => {
    const rel = decodeURIComponent(new URL(req.url, 'http://x').pathname).replace(/^\/+/, '') || 'index.html';
    const file = path.join(out, rel);
    if (!file.startsWith(out + path.sep) || !fs.existsSync(file) || !fs.statSync(file).isFile()) { res.writeHead(404); return res.end(); }
    res.writeHead(200, { 'content-type': types[path.extname(file)] || 'application/octet-stream' });
    res.end(fs.readFileSync(file));
  });
  await new Promise(r => server.listen(0, '127.0.0.1', r));
  const base = 'http://127.0.0.1:' + server.address().port + '/';
  const cfgText = fs.readFileSync(path.join(out, 'js/production-config.js'), 'utf8');
  const cfg = (() => { const window = {}; new Function('window', cfgText)(window); return window.MOSPORT_CONFIG; })();
  // The table this test reads is pinned: the checkout's own table changes with every results run
  // (two-source one day, rebuilt from official finals with ESPN as its live source the next), and
  // the assertions below are about one known table. The throw-away build gets the pinned copy too,
  // so the un-routed page loads further down read the same table.
  const standings = JSON.parse(fs.readFileSync(path.resolve(__dirname, '../fixtures/nba-standings-2026-11-29.json'), 'utf8'));
  // Replaced, not overwritten: a results run tests with its data files read-only, and a copy can
  // carry that mode into the build.
  fs.rmSync(path.join(out, 'data/nba-standings.json'), { force: true });
  fs.writeFileSync(path.join(out, 'data/nba-standings.json'), JSON.stringify(standings));
  // The same table as a results run writes it when stats.nba.com does not answer: one live source
  // (ESPN) and the official finals it was rebuilt from.
  const ESPN_API = 'https://site.api.espn.com/apis/v2/sports/basketball/nba/standings?season=2027';
  const fallback = { ...standings, sources: [{ url: ESPN_API, observedAt: standings.observedAt }],
    basis: { previousObservedAt: '2026-11-28T06:30:00.000Z', boxes: ['0022600302'] } };
  // A Taipei day with ten published finals (2026-11-29 ET), read the next evening.
  const CLOCK = new Date('2026-11-30T12:00:00Z');
  const DAY = '2026-11-30';
  const browser = await chromium.launch();
  try {
    for (const theme of ['light', 'dark']) {
      const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 }, timezoneId: 'Asia/Taipei' });
      const page = await ctx.newPage();
      const errors = [];
      page.on('pageerror', e => errors.push(e.message));
      await page.clock.setFixedTime(CLOCK);

      // 1. Standings older than this page's finals carry an "as of" mark; the link is the official page.
      await page.route('**/data/nba-standings.json', r => r.fulfill({ contentType: 'application/json',
        body: JSON.stringify({ ...standings, observedAt: '2026-11-29T06:31:47.063Z' }) }));
      await page.goto(base + 'index.html?lang=en&theme=' + theme + '&date=' + DAY);
      await page.locator('#side-standings').waitFor();
      assert.equal(await page.locator('.side .as-of').count(), 2, 'STREAK WATCH and standings both marked');
      // A plain observation time, no claim about which results the standings include (Codex #76).
      assert.equal(await page.locator('#side-standings ~ .as-of').innerText(), 'Standings as of 29 Nov 14:31');
      assert.match(await page.locator('.cl-streak .cl-deck').innerText(), / · standings as of 29 Nov 14:31$/);
      assert.equal(await page.getByText(/not counted|尚未計入/).count(), 0);
      // A table read from stats.nba.com and ESPN links the official NBA page, never the API host.
      assert.deepEqual(await page.locator('.side a.source').evaluateAll(as => [...new Set(as.map(a => a.href + ' ' + a.textContent))]),
        ['https://www.nba.com/standings NBA standings ↗']);
      assert.equal(await page.locator('a[href*="stats.nba.com"]').count(), 0);
      // A table written without stats.nba.com names the source it was actually read from: the ESPN
      // standings page, never the NBA page and never the API host (results run 47138159136).
      await page.unroute('**/data/nba-standings.json');
      await page.route('**/data/nba-standings.json', r => r.fulfill({ contentType: 'application/json', body: JSON.stringify(fallback) }));
      await page.reload();
      await page.locator('#side-standings').waitFor();
      assert.deepEqual(await page.locator('.side a.source').evaluateAll(as => [...new Set(as.map(a => a.href + ' ' + a.textContent))]),
        ['https://www.espn.com/nba/standings ESPN standings ↗']);
      assert.equal(await page.locator('a[href*="nba.com/standings"]').count(), 0);
      assert.equal(await page.locator('a[href*="site.api.espn.com"], a[href*="stats.nba.com"]').count(), 0);
      assert.ok(await page.locator('.standings tbody tr').count() > 0, 'the fallback table itself is shown');
      // Standings observed after every final on the page: no mark.
      await page.unroute('**/data/nba-standings.json');
      await page.route('**/data/nba-standings.json', r => r.fulfill({ contentType: 'application/json',
        body: JSON.stringify({ ...standings, observedAt: '2026-11-30T11:00:00.000Z', sources: standings.sources.map(s => ({ ...s, observedAt: '2026-11-30T11:00:00.000Z' })) }) }));
      await page.reload();
      await page.locator('#side-standings').waitFor();
      assert.equal(await page.locator('.as-of').count(), 0);
      assert.doesNotMatch(await page.locator('.cl-streak .cl-deck').innerText(), /as of/);
      await page.unroute('**/data/nba-standings.json');
      // Standings behind ANY verified official box, not only this page's finals: the day before
      // (finals confirmed by 29 Nov 06:13Z), with standings observed after those finals but before
      // the boxes of the following league day. The home page still says "Standings as of ...".
      const between = '2026-11-29T12:00:00.000Z';
      assert.ok(Object.values(cfg.gameBoxes).some(b => Date.parse(b.observedAt) > Date.parse(between) && Date.parse(b.observedAt) <= CLOCK.getTime()));
      await page.route('**/data/nba-standings.json', r => r.fulfill({ contentType: 'application/json',
        body: JSON.stringify({ ...standings, observedAt: between, sources: standings.sources.map(s => ({ ...s, observedAt: between })) }) }));
      await page.goto(base + 'index.html?lang=en&theme=' + theme + '&date=2026-11-29');
      await page.locator('#side-standings').waitFor();
      assert.equal(await page.locator('#side-standings ~ .as-of').innerText(), 'Standings as of 29 Nov 20:00');
      await page.unroute('**/data/nba-standings.json');
      await page.goto(base + 'index.html?lang=en&theme=' + theme + '&date=' + DAY);
      await page.locator('#side-standings').waitFor();

      // 6. 3PT reads as makes/attempts; 9. zh labels.
      assert.match(await page.locator('#side-numbers ~ ul').innerText(), /3PT \d+\/\d+ \(\d+%\)/);
      // The 3PT row states its percentage once (no second big figure).
      const threeRow = page.locator('#side-numbers ~ ul li', { hasText: '3PT' });
      assert.equal((await threeRow.innerText()).match(/\d+%/g).length, 1);
      assert.equal(await threeRow.locator('b').count(), 0);
      assert.doesNotMatch(await page.locator('#side-numbers ~ ul').innerText(), /\(\d+–\d+\)/);
      await page.goto(base + 'index.html?lang=zh&theme=' + theme + '&date=' + DAY);
      await page.locator('#side-standings').waitFor();
      assert.match(await page.locator('#side-numbers ~ ul').innerText(), /三分 \d+\/\d+（\d+%）/);
      if (await page.locator('.as-of').count()) assert.match(await page.locator('.as-of').first().innerText(), /^戰績截至 \d{1,2}月\d{1,2}日 \d{2}:\d{2}$/);
      assert.deepEqual(await page.locator('.standings thead th').evaluateAll(th => [...new Set(th.map(x => x.textContent))]), ['排名', '球隊', '勝-敗', '勝差']);
      const zhText = await page.locator('.cover-lines, #side-numbers ~ ul').allInnerTexts();
      assert.doesNotMatch(zhText.join(' '), /\bQ[1-4]\b|\bOT\d?\b|\bGB\b/);
      assert.match(zhText.join(' '), /第[一二三四]節/);

      // 5. One date format: zh 11月30日 / en 30 Nov; no numeric d/m, m/d/y or ISO dates in reader text.
      // 3PT makes/attempts (19/35) are not dates.
      const dateText = async () => (await page.locator('body').innerText()).replace(/(三分|3PT) \d+\/\d+/g, '');
      for (const lang of ['zh', 'en']) {
        await page.goto(base + 'index.html?lang=' + lang + '&theme=' + theme + '&date=' + DAY);
        await page.locator('#side-standings').waitFor();
        const t = await dateText();
        assert.doesNotMatch(t, /\b\d{1,2}\/\d{1,2}(\/\d{2,4})?\b|\d{4}-\d{2}-\d{2}|\b20\d\d\b/, lang + ' home');
        assert.match(t, lang === 'zh' ? /11月30日/ : /30 Nov/);
        assert.equal(await page.locator('.day-pick-text').innerText(), lang === 'zh' ? '11月30日' : '30 Nov');
        assert.equal(await page.locator('[data-reader-day]').inputValue(), DAY);
        // The native control is still the one that changes the day.
        await Promise.all([page.waitForURL(u => u.searchParams.get('date') === '2026-11-28'), page.locator('[data-reader-day]').fill('2026-11-28')]);
        const g = await page.locator('.cards .card[data-game]').first().getAttribute('data-game');
        await page.goto(base + 'reader-v3.html?lang=' + lang + '&theme=' + theme + '&game=' + g + '&schedule=' + g);
        await page.locator('.match-meta span').waitFor();
        assert.doesNotMatch(await dateText(), /\b\d{1,2}\/\d{1,2}(\/\d{2,4})?\b|\d{4}-\d{2}-\d{2}|\b20\d\d\b/, lang + ' game');
      }

      // 3. Schedule: its own view (picker first, no cover), Schedule highlighted, no fragment.
      await page.goto(base + 'index.html?lang=en&theme=' + theme + '&date=' + DAY);
      const schedule = page.locator('header.nav nav a', { hasText: 'Schedule' });
      assert.match(await schedule.getAttribute('href'), /view=schedule/);
      assert.doesNotMatch(await schedule.getAttribute('href'), /#/);
      await schedule.click();
      await page.locator('.schedule-view .season-nav').waitFor();
      assert.equal(await page.locator('header.nav nav a[aria-current="page"]').innerText(), 'Schedule');
      assert.equal(await page.locator('.cover').count(), 0);
      assert.match(await page.locator('.board-head h2').innerText(), /^SCHEDULE/);
      const pickTop = await page.locator('.season-nav').evaluate(el => el.getBoundingClientRect().top);
      assert.ok(pickTop < 300, 'date picker on the first screen: ' + pickTop);
      // Day steps stay in the schedule view; a game's back link returns to it.
      assert.match(await page.locator('.season-nav a').first().getAttribute('href'), /view=schedule/);
      const firstGame = await page.locator('.cards .card[data-game]').first().getAttribute('data-game');
      await page.goto(base + 'reader-v3.html?lang=en&theme=' + theme + '&game=' + firstGame + '&schedule=' + firstGame);
      await page.locator('.match-meta a').click();
      await page.locator('.schedule-view').waitFor();

      // 7a. Ticker (Founder 2026-12-02 10:48, as Mosport-Terminal's LiveTicker): the strip loops left on its
      // own, copies are hidden from assistive tech and the keyboard, and it stops under the pointer or focus.
      await page.goto(base + 'index.html?lang=en&theme=' + theme + '&date=' + DAY);
      await page.locator('.rail.is-marquee').waitFor();
      const ticker = await page.evaluate(() => {
        const inner = document.querySelector('.rail-inner'), all = [...inner.querySelectorAll('.chip')];
        const copies = all.filter(a => a.hasAttribute('data-rail-clone')), own = all.filter(a => !a.hasAttribute('data-rail-clone'));
        const anim = inner.getAnimations()[0];
        return { own: own.length, copies: copies.length, hidden: copies.every(a => a.getAttribute('aria-hidden') === 'true' && a.tabIndex === -1),
          state: anim && anim.playState, loop: getComputedStyle(document.querySelector('.rail')).getPropertyValue('--rail-loop'),
          arrows: [...document.querySelectorAll('.rail-more,.rail-back')].every(b => b.hidden) };
      });
      assert.ok(ticker.own > 1 && ticker.copies >= ticker.own && ticker.copies % ticker.own === 0, JSON.stringify(ticker));
      assert.deepEqual([ticker.hidden, ticker.state, ticker.arrows], [true, 'running', true]);
      assert.match(ticker.loop, /^\d+(\.\d+)?px$/);
      const x0 = await page.evaluate(() => new DOMMatrix(getComputedStyle(document.querySelector('.rail-inner')).transform).m41);
      await page.waitForTimeout(600);
      assert.ok(await page.evaluate(() => new DOMMatrix(getComputedStyle(document.querySelector('.rail-inner')).transform).m41) < x0, 'the strip moves left');
      await page.locator('.rail').hover();
      assert.equal(await page.evaluate(() => document.querySelector('.rail-inner').getAnimations()[0].playState), 'paused', 'stops under the pointer');
      await page.mouse.move(5, 600);
      await page.locator('.rail-inner .chip').first().focus();
      assert.equal(await page.evaluate(() => document.querySelector('.rail-inner').getAnimations()[0].playState), 'paused', 'stops with keyboard focus');
      await page.evaluate(() => document.activeElement.blur());
      // Content: the real yesterday (finals only), today and tomorrow, each after its day label, whatever date is shown.
      const strip = () => page.evaluate(() => {
        const out = []; let day = null;
        for (const el of document.querySelector('.rail-inner').children) {
          if (el.hasAttribute('data-rail-clone')) break;
          if (el.classList.contains('rail-day')) { day = el.querySelector('b').textContent; out.push({ day, date: el.querySelector('small').textContent, games: [] }); }
          else out[out.length - 1].games.push({ id: new URL(el.href).searchParams.get('game'), status: el.querySelector('.chip-status').textContent });
        }
        return out;
      });
      const shown = await strip();
      const order = ['Yesterday', 'Today', 'Tomorrow'];
      assert.ok(shown.length >= 1 && shown.every(d => d.games.length > 0), JSON.stringify(shown));
      assert.deepEqual(shown.map(d => order.indexOf(d.day)), [...shown.map(d => order.indexOf(d.day))].sort((a, b) => a - b));
      assert.ok(shown.every(d => order.includes(d.day) && /^\d{1,2} [A-Z][a-z]{2}$/.test(d.date)), JSON.stringify(shown));
      for (const d of shown.filter(d => d.day === 'Yesterday')) assert.ok(d.games.every(g => g.status === 'Final'), JSON.stringify(d));
      await page.goto(base + 'index.html?lang=en&theme=' + theme + '&date=2026-11-21');
      await page.locator('.rail.is-marquee').waitFor();
      await page.waitForFunction(n => document.querySelectorAll('.rail-inner .chip:not([data-rail-clone])').length === n, shown.reduce((t, d) => t + d.games.length, 0));
      assert.deepEqual(await strip(), shown, 'the ticker does not follow the selected date');

      // 7b. Reduced motion: no ticker, no copies; score strip overflow at 1024 shows a fade + › button, which scrolls on.
      await page.emulateMedia({ reducedMotion: 'reduce' });
      await page.setViewportSize({ width: 1024, height: 800 });
      await page.goto(base + 'index.html?lang=en&theme=' + theme + '&date=' + DAY);
      await page.locator('.rail.has-more').waitFor();
      assert.equal(await page.locator('.rail-more').isVisible(), true);
      assert.equal(await page.locator('.rail-back').isVisible(), false, 'no ‹ at the start');
      assert.equal(await page.locator('.rail.is-marquee, .rail [data-rail-clone]').count(), 0);
      await page.locator('.rail-more').click();
      await page.waitForFunction(() => document.querySelector('.rail-inner').scrollLeft > 0);
      // Keyboard to the end of the strip: when the › button goes away, focus lands on the last card, never <body>.
      await page.locator('.rail-more').focus();
      for (let i = 0; i < 8 && await page.locator('.rail-more').isVisible(); i++) {
        await page.keyboard.press('Enter');
        await page.waitForTimeout(450);
      }
      assert.equal(await page.locator('.rail-more').isVisible(), false);
      assert.deepEqual(await page.evaluate(() => { const a = document.activeElement; return [a.tagName, a.classList.contains('chip'), a === [...document.querySelectorAll('.rail-inner .chip')].pop()]; }), ['A', true, true]);
      // Back the other way: a left fade and ‹ appear once scrolled; at the start ‹ goes and focus lands on the first card.
      assert.equal(await page.locator('.rail.has-back').count(), 1);
      assert.equal(await page.locator('.rail-back').isVisible(), true);
      await page.locator('.rail-back').focus();
      for (let i = 0; i < 8 && await page.locator('.rail-back').isVisible(); i++) {
        await page.keyboard.press('Enter');
        await page.waitForTimeout(450);
      }
      assert.equal(await page.locator('.rail-back').isVisible(), false);
      assert.equal(await page.locator('.rail.has-back').count(), 0);
      assert.equal(await page.evaluate(() => document.querySelector('.rail-inner').scrollLeft), 0);
      assert.deepEqual(await page.evaluate(() => { const a = document.activeElement; return [a.tagName, a === document.querySelector('.rail-inner .chip')]; }), ['A', true]);
      await page.emulateMedia({ reducedMotion: 'no-preference' });
      await page.setViewportSize({ width: 1440, height: 900 });

      // 4. Review lists every published postgame review of a released game, each opening its page.
      const released = new Set([...cfg.editions, ...cfg.seasonEditions].filter(e => Date.parse(e.availableAt) <= CLOCK.getTime()).map(e => e.id));
      const tipoffById = Object.fromEntries([...cfg.editions, ...cfg.seasonEditions].map(e => [e.id, e.tipoff]));
      const reviewIds = Object.keys(cfg.publicAnalysis).filter(id => cfg.publicAnalysis[id].postgame && released.has(id) && Date.parse(tipoffById[id]) <= CLOCK.getTime());
      assert.ok(reviewIds.length > 0);
      await page.goto(base + 'review.html?lang=en&theme=' + theme);
      await page.locator('.rv-index').waitFor();
      assert.equal(await page.getByText(/not out yet/i).count(), 0);
      assert.deepEqual((await page.locator('[data-review]').evaluateAll(a => a.map(x => x.dataset.review))).sort(), reviewIds.sort());
      await page.locator('[data-review]').first().click();
      await page.locator('#analysis-review').waitFor();
      // An indexed review whose file is missing ends the wait honestly (Codex #76).
      await page.route('**/data/analysis/' + reviewIds[0] + '.json', r => r.fulfill({ status: 404, body: '' }));
      await page.goto(base + 'review.html?lang=en&theme=' + theme + '&game=' + reviewIds[0]);
      await page.locator('.rv-missing').waitFor();
      assert.equal(await page.locator('main').getAttribute('aria-busy'), 'false');
      assert.equal(await page.getByText(/Loading/).count(), 0);
      await page.locator('.rv-missing a').click();
      await page.locator('.rv-index').waitFor();
      await page.unroute('**/data/analysis/' + reviewIds[0] + '.json');
      // The editorial approval disclosure uses the site date format.
      if (cfg.publicAnalysis['0022600274']?.editorial) for (const [lang, day] of [['en', '29 Nov'], ['zh', '11月29日']]) {
        await page.goto(base + 'review.html?lang=' + lang + '&theme=' + theme + '&game=0022600274');
        await page.locator('.pa-ed-note').first().waitFor();
        const note = await page.locator('.pa-ed-note').first().innerText();
        assert.ok(note.includes(day) && !/2026-11-29/.test(note), note);
      }
      // A game page's postgame link opens that review.
      await page.goto(base + 'reader-v3.html?lang=en&theme=' + theme + '&game=' + reviewIds[0] + '&schedule=' + reviewIds[0]);
      const entry = page.locator('#analysis-postgame-entry a');
      if (await entry.count()) { await entry.click(); await page.locator('#analysis-review').waitFor(); }

      // 4. Daily is listed only when a report shipped.
      await page.route('**/js/production-config.js', r => r.fulfill({ contentType: 'text/javascript',
        body: cfgText.replace(/daily: \{[^}]*\}/, 'daily: {"latest":null,"days":[]}') }));
      await page.goto(base + 'index.html?lang=en&theme=' + theme);
      await page.locator('header.nav').waitFor();
      assert.deepEqual(await page.locator('header.nav nav a').allTextContents(), ['Today', 'Schedule', 'Review']);
      await page.unroute('**/js/production-config.js');
      // A direct visit to Daily with an empty index: honest empty state, and Daily leaves its own nav.
      await page.route('**/data/daily/index.json', r => r.fulfill({ contentType: 'application/json',
        body: JSON.stringify({ schema: 'mosport-media/daily-index@1', latest: null, days: [] }) }));
      await page.goto(base + 'daily.html?lang=en&theme=' + theme);
      await page.locator('.daily .empty').waitFor();
      assert.equal(await page.locator('.daily .empty').innerText(), 'No daily report has been published yet.');
      assert.deepEqual(await page.locator('header.nav nav a').allTextContents(), ['Today', 'Schedule', 'Review']);
      await page.unroute('**/data/daily/index.json');
      await page.goto(base + 'index.html?lang=en&theme=' + theme);
      await page.locator('header.nav').waitFor();
      assert.deepEqual(await page.locator('header.nav nav a').allTextContents(), cfg.daily.days.length ? ['Today', 'Schedule', 'Daily', 'Review'] : ['Today', 'Schedule', 'Review']);

      // Extra. Retired shells forward with their parameters.
      await page.goto(base + 'schedule.html?lang=zh&schedule=0022600051&theme=' + theme);
      await page.waitForURL(u => u.pathname.endsWith('/reader-v3.html') && u.searchParams.get('game') === '0022600051');
      await page.locator('.match-hero').waitFor();
      await page.goto(base + 'match.html?game=' + firstGame + '&lang=en&utm_source=x&theme=' + theme);
      await page.waitForURL(u => u.pathname.endsWith('/reader-v3.html') && u.searchParams.get('game') === firstGame && u.searchParams.get('utm_source') === 'x');
      await page.goto(base + 'schedule.html?lang=en&theme=' + theme);
      await page.waitForURL(u => u.pathname.endsWith('/reader-v3.html') && u.searchParams.get('view') === 'schedule');
      await page.locator('.schedule-view').waitFor();
      assert.equal(await page.locator('header.nav nav a[aria-current="page"]').innerText(), 'Schedule');
      assert.deepEqual(errors, []);
      await ctx.close();
    }

    // 8. Phone: two header rows, and a game (the featured card) on the first screen.
    for (const lang of ['zh', 'en']) {
      const ctx = await browser.newContext({ viewport: { width: 390, height: 844 }, timezoneId: 'Asia/Taipei' });
      const page = await ctx.newPage();
      await page.clock.setFixedTime(CLOCK);
      await page.goto(base + 'index.html?lang=' + lang + '&date=' + DAY);
      await page.locator('.lead').waitFor();
      const rows = await page.evaluate(() => new Set([...document.querySelectorAll('.nav-inner > *')].map(el => Math.round(el.getBoundingClientRect().top / 10))).size);
      assert.ok(rows <= 2, lang + ' header rows ' + rows);
      const lead = await page.locator('.lead').evaluate(el => el.getBoundingClientRect());
      assert.ok(lead.top < 844 && lead.top + 120 < 844, lang + ' featured game on the first screen: ' + lead.top);
      assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true);
      await ctx.close();
    }
  } finally {
    await browser.close();
    server.close();
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
