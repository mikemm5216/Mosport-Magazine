'use strict';
const test = require('node:test');
const assert = require('node:assert');
const { plan, displayFloor, scaleFor, fitFactor, browserZoom, DESIGN_WIDTH, MIN_WIDTH, MIN_FIT, MAX_FIT, MIN_BOX } = require('../../site/js/viewport-fit.js');

const STEPS = [1, 1.1, 1.25, 1.5, 1.75, 2, 2.5, 3, 4, 5];

test('spec constants: 1440 design, active from 1024, clamp 0.889..1.6', () => {
  assert.deepStrictEqual([DESIGN_WIDTH, MIN_WIDTH, MIN_FIT, MAX_FIT], [1440, 1024, 0.889, 1.6]);
  assert.ok(Math.abs(MIN_BOX - 1024 / 0.889) < 1e-9);
});

test('100 % browser zoom: fit = width / 1440 clamped to 0.889..1.6', () => {
  const want = { 1024: 0.889, 1100: 0.889, 1280: 0.889, 1300: 0.903, 1440: 1, 1680: 1.167, 1920: 1.333, 2304: 1.6, 2560: 1.6, 3840: 1.6, 5120: 1.6 };
  for (const [w, s] of Object.entries(want)) {
    const p = plan(+w, 1);
    assert.strictEqual(p.active, true, w);
    assert.strictEqual(p.scale, s, w + ' -> ' + p.scale);
    assert.strictEqual(fitFactor(+w), s);
  }
});

test('below 1024 CSS px nothing is scaled (reflow)', () => {
  for (const w of [320, 390, 768, 1000, 1023]) assert.deepStrictEqual(plan(w, 1), { active: false, scale: 1, box: w, total: 1 });
});

test('the layout box never drops below 1024 CSS px while fit is active; up to 2304 px at 100 % it is at most 1440', () => {
  for (let w = MIN_WIDTH; w <= 6000; w += 7) {
    for (const z of STEPS) {
      const p = plan(Math.round(w / z), z);
      if (!p.active) continue;
      assert.ok(p.box >= MIN_WIDTH - 1, `${w}@${z} box ${p.box}`);
      if (z === 1 && w <= 2304) assert.ok(p.box <= DESIGN_WIDTH + 1, `${w} box ${p.box}`);
    }
  }
});

test('every browser zoom-in step enlarges the page (fit × zoom strictly increases)', () => {
  for (let w = MIN_WIDTH; w <= 6000; w += 13) {
    let prev = 0;
    for (const z of STEPS) {
      const css = Math.round(w / z);
      const t = plan(css, z).total;
      assert.ok(t > prev, `${w}px screen: ${Math.round(z * 100)}% gives ${t} after ${prev}`);
      prev = t;
    }
  }
});

test('fit is never below 0.889 while active, and only a CSS width below 1024 reflows', () => {
  // 1920 px screen: fit eases 1.333 → 1 as the CSS width falls towards 1024 px.
  const rows = STEPS.map((z) => plan(Math.round(1920 / z), z));
  assert.deepStrictEqual(rows.map((p) => p.active), [true, true, true, true, true, false, false, false, false, false]);
  assert.deepStrictEqual(rows.slice(0, 5).map((p) => p.scale), [1.333, 1.276, 1.204, 1.107, 1.032]);
  // 1280 px screen at 125 % is exactly 1024 CSS px: fit stays active at the floor (review finding on d555ba0).
  assert.strictEqual(plan(1024, 1.25).active, true);
  assert.strictEqual(plan(1024, 1.25).scale, MIN_FIT);
  for (let w = MIN_WIDTH; w <= 6000; w += 11) for (const z of STEPS) {
    const p = plan(Math.round(w / z), z);
    if (p.active) assert.ok(p.scale >= MIN_FIT && p.scale <= MAX_FIT, `${w}@${z} ${p.scale}`);
    else assert.strictEqual(p.scale, 1);
  }
});

test('CSS width below 1024 always reflows, whatever the zoom', () => {
  for (const z of STEPS) for (const css of [600, 900, 1023]) assert.strictEqual(plan(css, z).active, false);
});

test('fit never decreases as the window widens at a fixed browser zoom', () => {
  for (const z of [1, 1.1, 1.25]) {
    let prev = 0;
    for (let css = MIN_WIDTH; css <= 5000; css++) {
      const p = plan(css, z);
      if (!p.active) continue;
      assert.ok(p.scale >= prev - 0.001, `${css}@${z}`);
      prev = p.scale;
    }
  }
});

test('zooming out keeps the window-width fit', () => {
  assert.strictEqual(plan(Math.round(1920 / 0.9), 0.9).scale, fitFactor(1920));
  assert.strictEqual(plan(Math.round(1280 / 0.8), 0.8).scale, 0.889);
});

test('browser zoom estimate snaps to a zoom step and returns null when unexplained', () => {
  assert.strictEqual(browserZoom(1440, 1440), 1);
  assert.strictEqual(browserZoom(1456, 1440), 1); // window frame, not zoom
  assert.strictEqual(browserZoom(1920, 1745), 1.1);
  assert.strictEqual(browserZoom(1920, 1536), 1.25);
  assert.strictEqual(browserZoom(1920, 1280), 1.5);
  assert.strictEqual(browserZoom(1920, 1000), null); // e.g. side-docked devtools
  for (const [o, i] of [[0, 1440], [1440, 0], [undefined, 1440], ['1920', 1440], [NaN, 1]]) assert.strictEqual(browserZoom(o, i), null);
});

test('non-numeric input falls back to no scaling', () => {
  for (const w of [undefined, null, NaN, '2000', 0, -5]) assert.strictEqual(scaleFor(w), 1);
  assert.strictEqual(scaleFor(2000, 0), 1);
  assert.strictEqual(scaleFor(2000, NaN), 1);
  assert.strictEqual(plan(1920).scale, 1.333);
});

test('fit is active exactly when the CSS window is at least 1024 px, at every zoom (spec, not plan())', () => {
  for (const z of STEPS) for (let css = 600; css <= 6000; css += 17) {
    assert.strictEqual(plan(css, z).active, css >= MIN_WIDTH, `${css}@${z}`);
  }
  for (const z of STEPS) assert.strictEqual(plan(MIN_WIDTH, z).active, true, `1024@${z}`);
});

test('fit → reflow handoff: the display floor equals the last fit × zoom of the same window', () => {
  // [screen px, zoom, floor] — 1280 px window: 125 % is fit 0.889 (total 1.111), 150 % reflows.
  const want = [[1024, 1.1, 0.889], [1024, 1.25, 0.889], [1024, 1.5, 0.889], [1280, 1.5, 1.111], [1280, 1.75, 1.111], [1440, 1.5, 1.25], [1920, 2, 1.806]];
  for (const [W, z, f] of want) assert.ok(Math.abs(displayFloor(Math.round(W / z), z, W) - f) < 0.0006, `${W}@${z}`);
  // Fit active, or 100 % zoom: no floor (unzoomed reflow stays identical to the build without the script).
  for (const [W, z] of [[1280, 1.25], [1920, 1.5], [1440, 1]]) assert.strictEqual(displayFloor(Math.round(W / z), z, W), 0, `${W}@${z}`);
  for (const w of [320, 390, 768, 1000, 1023]) assert.strictEqual(displayFloor(w, 1), 0, String(w));
  // A window that was never fit at or above 100 % has no floor when zoomed in.
  assert.strictEqual(displayFloor(930, 1.1, 1023), 0);
});

test('display type never shrinks on a Ctrl+ step: on-screen total max(zoom×reflow, floor) or fit total is non-decreasing', () => {
  // On-screen size of design-sized display type relative to 1440 @ 100 %: fit total while active;
  // in reflow at least the floor (the CSS keeps max(window-relative size, design × floor)).
  for (let W = 900; W <= 6000; W += 11) {
    let prev = 0;
    for (const z of STEPS) {
      const inner = Math.round(W / z);
      const p = plan(inner, z);
      const t = p.active ? p.total : displayFloor(inner, z, W);
      if (p.active || t > 0) assert.ok(t >= prev - 1e-9, `${W}@${z}: ${prev} -> ${t}`);
      if (p.active || t > 0) prev = Math.max(prev, t);
    }
  }
});
