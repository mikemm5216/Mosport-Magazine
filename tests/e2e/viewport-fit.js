'use strict';
/*
 * Desktop fit (site/js/viewport-fit.js) on the BUILT public release.
 *
 * Matrix: window screen widths 1024/1280/1440/1920/2560/5120 px × browser zoom
 * 100/110/125/150 %. Browser zoom is emulated the way the implementation reads
 * it: a window W screen px wide at zoom z has a CSS viewport of W/z px, a
 * devicePixelRatio of z (deviceScaleFactor) and an outerWidth of W px (set by
 * an init script, since headless Chromium reports outerWidth = viewport). The
 * same detection was checked by hand with real Ctrl+ in headed Chromium; see
 * the PR body.
 *
 * Asserts, per cell: fit factor equals the unit-tested plan(); no horizontal
 * overflow; while fit is active the home board keeps the 1440 composition
 * (board + 300 px side rail, same card column count as 1440/100 %); the
 * smallest rendered text is >= 14 screen px (legacy match/schedule: never
 * below min(design size, 14 px)); text grows strictly with each
 * zoom step; display type (masthead, slogan, scores, headlines) grows strictly
 * while fit stays active and never shrinks on any step, including the fit →
 * reflow handoff, and stays inside the window; below 1024 CSS px the page reflows unscaled and matches the
 * script-blocked layout. Also: live resize, print, legacy routes.
 *
 * `node tests/e2e/viewport-fit.js --table` prints the matrix.
 */
const { chromium } = require('playwright');
const http = require('node:http');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { execFileSync } = require('node:child_process');
const assert = require('node:assert/strict');
const fit = require('../../site/js/viewport-fit.js');

const ROOT = path.resolve(__dirname, '../..');
const TMP = fs.mkdtempSync(path.join(os.tmpdir(), 'mosport-fit-'));
const PUB = path.join(TMP, 'public');
execFileSync(process.execPath, [path.join(ROOT, 'scripts/build-public-release.js'), PUB, '--reader-v3-home'], { stdio: 'pipe' });

const mime = { '.html': 'text/html', '.js': 'text/javascript', '.json': 'application/json', '.css': 'text/css', '.svg': 'image/svg+xml', '.png': 'image/png', '.webp': 'image/webp', '.woff2': 'font/woff2', '.jpg': 'image/jpeg' };
const server = http.createServer((req, res) => {
  const file = path.resolve(PUB, '.' + decodeURIComponent(new URL(req.url, 'http://localhost').pathname).replace(/\/$/, '/index.html'));
  if (!file.startsWith(PUB + path.sep) || !fs.existsSync(file) || !fs.statSync(file).isFile()) { res.writeHead(404).end(); return; }
  res.setHeader('Content-Type', mime[path.extname(file)] || 'application/octet-stream');
  res.end(fs.readFileSync(file));
});

const WIDTHS = [1024, 1280, 1440, 1920, 2560, 5120];
const ZOOMS = [1, 1.1, 1.25, 1.5];
const GAME = fs.readdirSync(path.join(PUB, 'data/analysis')).filter((f) => /^\d+\.json$/.test(f)).sort()[0].replace('.json', '');
// The published Daily archive day with the most finals (latest on a tie). The newest report can be a
// short night (3 finals on ET 2026-12-03) whose strip fits every width, so the overflow hint (#76) is
// checked on this archived day, whose strip does not change with tonight's slate.
const BUSY_DAY = JSON.parse(fs.readFileSync(path.join(PUB, 'data/daily/index.json'), 'utf8')).days
  .map((day) => ({ day, finals: JSON.parse(fs.readFileSync(path.join(PUB, 'data/daily', day + '.json'), 'utf8')).finals.length }))
  .sort((x, y) => y.finals - x.finals || (x.day < y.day ? 1 : -1))[0];
const ROUTES = [
  ['home', ''],
  ['game', 'reader-v3.html?game=' + GAME],
  ['daily', 'daily.html'],
  ['review', 'review.html?game=' + GAME],
  // #76: the Review index and the Schedule view (date picker first, no cover).
  ['review-index', 'review.html'],
  ['schedule-view', 'reader-v3.html?view=schedule'],
  ['match', 'match.html?game=' + GAME],
  ['schedule', 'schedule.html']
];

// Legacy pages carry small labels (10-13 px) at their 1:1 design; fit keeps
// them at that size and never shrinks them (listed in the PR body).
const LEGACY = new Set(['match', 'schedule']);
const measure = (page, z) => page.evaluate((z) => {
  const html = document.documentElement;
  const s = +(html.dataset.fit || 1);
  const tracks = (el) => (el ? getComputedStyle(el).gridTemplateColumns.split(' ').filter(Boolean).length : 0);
  const board = document.querySelector('.board.has-side');
  const side = board && board.querySelector('.side');
  const cards = document.querySelector('.board-main .cards') || document.querySelector('.cards');
  const up = parseFloat(html.style.getPropertyValue('--fit-up')) || 1;
  let minText = Infinity; let minSel = ''; let shrink = Infinity; let shrinkSel = '';
  for (const el of document.querySelectorAll('body *')) {
    if (!Array.from(el.childNodes).some((n) => n.nodeType === 3 && n.textContent.trim())) continue;
    const r = el.getBoundingClientRect();
    if (!r.width || !r.height || el.closest('.sr-only,.mo-live,[hidden],[inert]')) continue;
    const css = parseFloat(getComputedStyle(el).fontSize);
    const px = css * s * z;
    // Never below min(design size, 14 px) at this browser zoom.
    const margin = px - Math.min(css / up, 14) * z;
    if (margin < shrink) { shrink = margin; shrinkSel = el.tagName.toLowerCase() + ' "' + el.textContent.trim().slice(0, 30) + '"'; }
    if (px < minText) { minText = px; minSel = el.tagName.toLowerCase() + (el.className ? '.' + String(el.className).split(' ')[0] : '') + ' "' + el.textContent.trim().slice(0, 30) + '"'; }
  }
  let maxRight = 0;
  for (const el of document.querySelectorAll('body *')) {
    if (el.closest('.rail-inner,.ls-wrap,[style*="overflow"]')) continue;
    const r = el.getBoundingClientRect(); if (r.width && r.right > maxRight) maxRight = r.right;
  }
  const cssW = (el) => (el ? Math.round(parseFloat(getComputedStyle(el).width)) : 0);
  const geom = [cssW(board), cssW(board && board.querySelector('.board-main')), cssW(side)].join('/');
  const body = getComputedStyle(document.body);
  // Reading copy sized in px (vw-sized display type follows the window, not the zoom).
  const ref = ['.cl-deck', '.card-meta span', '.daily .src'].map((q) => document.querySelector(q)).find(Boolean);
  // #76 page headlines (px/rem sized, so they must follow the browser zoom).
  const head = ['.daily h1', '.page-review .sheet-head h1', '.schedule-view .board-head h2'].map((q) => document.querySelector(q)).find(Boolean);
  // #76 score strip: where the fade and the › button sit against the strip's visible right edge.
  let strip = null;
  // Overflow is measured from the strip itself; the fade and button are then required, never assumed.
  const rail = document.querySelector('.rail'); const inner = rail && rail.querySelector('.rail-inner'); const more = rail && rail.querySelector('.rail-more');
  if (inner) {
    const ir = inner.getBoundingClientRect(); const rr = rail.getBoundingClientRect();
    const chips = Array.from(inner.children).map((c) => c.getBoundingClientRect()).filter((c) => c.left < ir.right);
    const edge = Math.min(ir.right, Math.max(...chips.map((c) => c.right)));
    const px = rr.width / rail.clientWidth; // screen px per CSS px of the band
    const after = getComputedStyle(rail, '::after');
    const fadeRight = after.content === 'none' ? null : rr.right - parseFloat(after.right) * px;
    const fadeLeft = fadeRight === null ? null : fadeRight - parseFloat(after.width) * px;
    const b = !more || more.hidden ? null : more.getBoundingClientRect();
    strip = { over: inner.scrollWidth - inner.clientWidth > 4, hint: rail.classList.contains('has-more'), edge, innerLeft: ir.left,
      fadeLeft, fadeRight, button: b && { left: b.left, right: b.right } };
  }
  // Display type (masthead, slogan, featured score, game score, Daily/Review/match
  // headlines and match score), in screen px. It must never shrink on a Ctrl+ step,
  // including the step where fit hands off to reflow, and must stay inside the window.
  const DISP = ['.mast h1', '.slogan', '.lead .duo-mid strong', '.match-hero .duo-mid strong', '.daily h1', '.page-review .sheet-head h1', '.m-mid h1', '.m-mid .m-score'];
  const disp = {}; let dispOut = '';
  for (const q of DISP) {
    const e = document.querySelector(q);
    if (!e || !e.getBoundingClientRect().width) continue;
    disp[q] = parseFloat(getComputedStyle(e).fontSize) * s * z;
    const r = e.getBoundingClientRect();
    if (r.right > innerWidth + 1 || r.left < -1 || e.scrollWidth > e.clientWidth + 1) dispOut += q + ' ' + [Math.round(r.left), Math.round(r.right), e.scrollWidth, e.clientWidth].join('/') + '; ';
  }
  return {
    headText: head ? parseFloat(getComputedStyle(head).fontSize) * s * z : 0, strip,
    active: 'fit' in html.dataset, scale: s, cssZoom: html.style.zoom, innerWidth, box: parseFloat(getComputedStyle(html).width),
    overflow: html.scrollWidth - html.clientWidth, maxRight, side: !!(side && side.getBoundingClientRect().width),
    boardTracks: tracks(board), cardTracks: tracks(cards), geom, minText, minSel, shrink, shrinkSel, bodyText: parseFloat(body.fontSize) * s * z,
    refText: ref ? parseFloat(getComputedStyle(ref).fontSize) * s * z : 0, disp, dispOut
  };
}, z);

async function openAt(browser, W, z, route, opts) {
  const vw = Math.round(W / z);
  const ctx = await browser.newContext({ viewport: { width: vw, height: Math.round(900 / z) }, deviceScaleFactor: z, reducedMotion: 'reduce' });
  // outerWidth follows the window (screen px); for live-resize runs it tracks the viewport.
  if (opts && opts.liveOuter) await ctx.addInitScript(() => { Object.defineProperty(window, 'outerWidth', { get: () => window.innerWidth, configurable: true }); });
  else await ctx.addInitScript((W) => { Object.defineProperty(window, 'outerWidth', { get: () => W, configurable: true }); }, W);
  if (opts && opts.blockFit) await ctx.route('**/js/viewport-fit.js', (r) => r.fulfill({ status: 200, contentType: 'text/javascript', body: '' }));
  const page = await ctx.newPage();
  const errors = [];
  page.on('pageerror', (e) => errors.push(e.message));
  await page.goto(BASE + route, { waitUntil: 'networkidle' });
  await page.evaluate(() => document.fonts.ready);
  return { ctx, page, errors };
}

let BASE = '';
(async () => {
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  BASE = 'http://127.0.0.1:' + server.address().port + '/';
  const launch = process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE ? { executablePath: process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE } : {};
  const browser = await chromium.launch(launch);
  let checks = 0;
  const ok = (cond, msg) => { assert.ok(cond, msg); checks++; };
  // #76: an overflowing strip must show its fade and › button, both ending at the last visible chip edge.
  const stripOk = (id, st) => {
    if (!st || !st.over) return;
    ok(st.hint && st.button && st.fadeRight !== null, id + ' score strip overflow hint ' + JSON.stringify(st));
    ok(st.button.right <= st.edge + 1 && st.button.right >= st.edge - 60 && st.button.left >= st.innerLeft, id + ' › button sits at the strip edge ' + JSON.stringify(st));
    ok(Math.abs(st.fadeRight - st.edge) <= 1 && st.fadeLeft >= st.innerLeft - 1, id + ' fade sits at the strip edge ' + JSON.stringify(st));
  };
  const table = [];
  try {
    // Reference: the 1440 composition at 100 %.
    const ref = await openAt(browser, 1440, 1, '');
    const R = await measure(ref.page, 1);
    await ref.ctx.close();
    ok(R.active && R.scale === 1 && R.boardTracks === 2 && R.side && R.cardTracks >= 3 && R.geom === '1376/1056/300', '1440 reference composition ' + JSON.stringify(R));

    for (const W of WIDTHS) {
      let prev = null;
      const prevHead = {};
      const prevDisp = {};
      for (const z of ZOOMS) {
        const want = fit.plan(Math.round(W / z), z);
        const row = { W, z, css: Math.round(W / z) };
        for (const [name, route] of ROUTES) {
          const { ctx, page, errors } = await openAt(browser, W, z, route);
          const m = await measure(page, z);
          const id = `${name} ${W}px @${Math.round(z * 100)}%`;
          ok(errors.length === 0, id + ' page errors: ' + errors.join(' | '));
          ok(m.active === want.active && Math.abs(m.scale - want.scale) < 0.0005, id + ' fit ' + JSON.stringify([m.active, m.scale, want]));
          ok(m.overflow <= 1 && m.maxRight <= m.innerWidth + 1, id + ' horizontal overflow ' + m.overflow + ' / ' + m.maxRight);
          ok(m.shrink >= -0.01, id + ' text shrunk below min(design, 14 px): ' + m.shrink.toFixed(2) + ' ' + m.shrinkSel);
          if (!LEGACY.has(name)) ok(m.minText >= 14 - 0.01, id + ' smallest text ' + m.minText.toFixed(2) + ' ' + m.minSel);
          // #76: an overflowing score strip shows its fade and › button ON the strip: both end at the
          // last visible chip edge (never out in the empty band beside a capped, centred strip).
          stripOk(id, m.strip);
          // #76 headlines grow with every browser-zoom step at this window width.
          if (m.headText) {
            if (prevHead[name]) ok(m.headText > prevHead[name] + 0.01, id + ' headline grows with zoom ' + JSON.stringify([prevHead[name], m.headText]));
            prevHead[name] = m.headText;
          }
          ok(m.dispOut === '', id + ' display type outside its box: ' + m.dispOut);
          // Display type never shrinks on any Ctrl+ step: strictly grows while fit stays
          // active, and never drops where fit hands off to reflow (or within reflow).
          const pd = prevDisp[name];
          if (pd) {
            for (const [q, v] of Object.entries(m.disp)) {
              if (!(q in pd.disp)) continue;
              const strict = pd.active && m.active;
              ok(strict ? v > pd.disp[q] + 0.01 : v >= pd.disp[q] - 0.01, id + ' display type ' + q + (strict ? ' grows' : ' never shrinks') + ' from @' + Math.round(pd.z * 100) + '% ' + JSON.stringify([+pd.disp[q].toFixed(2), +v.toFixed(2), pd.active ? 'fit' : 'reflow', m.active ? 'fit' : 'reflow']));
            }
          }
          prevDisp[name] = { disp: m.disp, active: m.active, z };
          if (name === 'home') row.disp = Object.fromEntries(Object.entries(m.disp).map(([q, v]) => [q, +v.toFixed(2)]));
          // Spec, independent of plan(): fit is active exactly when the CSS window is >= 1024 px.
          ok(m.active === (m.innerWidth >= fit.MIN_WIDTH), id + ' fit active iff CSS width >= 1024: ' + m.innerWidth + ' ' + m.active);
          if (m.active) {
            ok(m.box >= fit.MIN_WIDTH - 1, id + ' layout box ' + m.box);
            if (name === 'home') {
              ok(m.boardTracks === 2 && m.side && m.cardTracks === R.cardTracks, id + ' keeps the 1440 composition ' + JSON.stringify(m));
              // A box of 1440 or more renders the exact 1440 geometry, centred (no unbounded growth).
              if (m.box >= 1440 - 1) ok(m.geom === R.geom, id + ' 1440 geometry ' + m.geom + ' vs ' + R.geom);
            }
          } else {
            ok(m.cssZoom === '' && m.scale === 1, id + ' reflows unscaled');
          }
          if (name === 'home') {
            Object.assign(row, { active: m.active, fit: m.scale, total: +(m.scale * z).toFixed(3), box: Math.round(m.box), board: m.boardTracks + (m.side ? '+side' : ''), cards: m.cardTracks, body: +m.bodyText.toFixed(2), ref: +m.refText.toFixed(2), min: +m.minText.toFixed(2), overflow: m.overflow });
            if (prev) ok(m.bodyText > prev.bodyText + 0.01 && m.refText > prev.refText + 0.01, id + ' text grows with zoom ' + JSON.stringify([prev.bodyText, m.bodyText, prev.refText, m.refText]));
            prev = m;
          }
          await ctx.close();
        }
        table.push(row);
      }
    }

    // Below 1024 CSS px: unchanged reflow, identical to the build without the script.
    for (const W of [390, 768, 1023]) {
      const geo = async (block) => {
        const { ctx, page } = await openAt(browser, W, 1, '', { blockFit: block });
        const g = await page.evaluate(() => ({ fit: 'fit' in document.documentElement.dataset, rects: Array.from(document.querySelectorAll('main, .board, .cards, .side, .cover-inner'), (e) => { const r = e.getBoundingClientRect(); return [Math.round(r.x), Math.round(r.width), Math.round(r.height)].join(','); }) }));
        await ctx.close();
        return g;
      };
      const a = await geo(false); const b = await geo(true);
      ok(!a.fit && JSON.stringify(a.rects) === JSON.stringify(b.rects), W + 'px reflow equals no-script control ' + JSON.stringify([a, b]));
    }

    // Live resize, then print.
    {
      const { ctx, page } = await openAt(browser, 1440, 1, '', { liveOuter: true });
      for (const w of [1024, 1023, 1280, 1920, 2304, 2560, 5120, 900, 1440]) {
        await page.setViewportSize({ width: w, height: 900 });
        await page.waitForTimeout(80);
        const s = await page.evaluate(() => document.documentElement.dataset.fit || null);
        const want = fit.plan(w, 1);
        ok(want.active ? +s === want.scale : s === null, 'live resize ' + w + ' -> ' + s);
      }
      await page.setViewportSize({ width: 1920, height: 900 });
      await page.waitForTimeout(80);
      await page.evaluate(() => window.dispatchEvent(new Event('beforeprint')));
      ok(await page.evaluate(() => document.documentElement.style.zoom === '' && !('fit' in document.documentElement.dataset)), 'print drops the scale');
      await page.evaluate(() => window.dispatchEvent(new Event('afterprint')));
      ok(await page.evaluate(() => document.documentElement.dataset.fit === '1.333'), 'after print restores the scale');
      await ctx.close();
    }

    // #76: after live resizes the strip's fade and › follow the new fit (no stale geometry).
    // Whether a live strip overflows depends on how many games it lists today, so on the live
    // pages the geometry is required only when the strip does overflow. The archived busy day
    // must overflow at every width, so the hint geometry is checked on every run.
    const busy = 'daily ' + BUSY_DAY.day + ' (' + BUSY_DAY.finals + ' finals)';
    for (const [name, route, must] of [['home', ''], ['schedule-view', 'reader-v3.html?view=schedule'], ['daily', 'daily.html'], [busy, 'daily.html?date=' + BUSY_DAY.day, true]]) {
      const { ctx, page } = await openAt(browser, 1024, 1, route, { liveOuter: true });
      for (const w of [1920, 2560, 1024]) {
        await page.setViewportSize({ width: w, height: 900 });
        await page.waitForTimeout(80);
        const m = await measure(page, 1);
        ok(m.strip, name + ' live ' + w + ' has a score strip ' + JSON.stringify(m.strip));
        if (must) ok(m.strip.over, name + ' live ' + w + ': the busiest archived day no longer overflows the strip; the hint geometry needs a strip that does ' + JSON.stringify(m.strip));
        stripOk(name + ' live resize to ' + w, m.strip);
      }
      await ctx.close();
    }

    if (process.argv.includes('--table')) {
      console.log('| window px | zoom | CSS px | fit | fit×zoom | box | board | cards | body px | deck px | min px | overflow | masthead | slogan | featured score |');
      console.log('|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|');
      for (const r of table) console.log(`| ${r.W} | ${Math.round(r.z * 100)}% | ${r.css} | ${r.active ? r.fit : 'reflow'} | ${r.total} | ${r.box} | ${r.board} | ${r.cards} | ${r.body} | ${r.ref} | ${r.min} | ${r.overflow} | ${(r.disp || {})['.mast h1']} | ${(r.disp || {})['.slogan']} | ${(r.disp || {})['.lead .duo-mid strong']} |`);
    }
    console.log(`viewport-fit: ${checks} checks passed`);
  } finally {
    await browser.close();
    server.close();
    fs.rmSync(TMP, { recursive: true, force: true });
  }
})().catch((e) => { console.error(e); process.exit(1); });
