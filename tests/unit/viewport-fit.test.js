'use strict';
const test = require('node:test');
const assert = require('node:assert');
const { scaleFor, browserZoom, DESIGN_WIDTH } = require('../../site/js/viewport-fit.js');

test('windows up to the design width are never scaled (layout reflows, text keeps its size)', () => {
  for (const w of [320, 390, 768, 1024, 1280, 1439, DESIGN_WIDTH]) assert.strictEqual(scaleFor(w), 1);
});

test('wider windows enlarge the page and keep a 1440 px layout box', () => {
  for (const w of [1442, 1680, 1920, 2560, 3840]) {
    const s = scaleFor(w);
    assert.ok(s > 1, w + ' -> ' + s);
    const box = w / s;
    assert.ok(box >= DESIGN_WIDTH && box < DESIGN_WIDTH + 2, w + ' box ' + box);
  }
  assert.strictEqual(scaleFor(1920), 1.333);
  assert.strictEqual(scaleFor(2560), 1.777);
});

test('scale never decreases as the window widens', () => {
  let prev = 0;
  for (let w = 300; w <= 4000; w += 1) {
    const s = scaleFor(w);
    assert.ok(s >= prev, w);
    prev = s;
  }
});

test('browser zoom is honoured: zooming in still enlarges the page', () => {
  // 1920 px screen at 110 %: the window is 1745 CSS px wide.
  const inner = 1920 / 1.1;
  const s = scaleFor(inner, 1.1);
  assert.ok(1.1 * s > scaleFor(1920, 1) * 1.05, 'zoom-in must be visible: ' + s);
  // Past the limit the script steps aside and the browser's zoom applies alone.
  assert.strictEqual(scaleFor(1920 / 1.25, 1.25), 1);
  assert.strictEqual(scaleFor(1440 / 1.1, 1.1), 1.0);
});

test('browser zoom estimate snaps to a zoom step and falls back to 1', () => {
  assert.strictEqual(browserZoom(1440, 1440), 1);
  assert.strictEqual(browserZoom(1456, 1440), 1); // window frame, not zoom
  assert.strictEqual(browserZoom(1920, 1745), 1.1);
  assert.strictEqual(browserZoom(1920, 1280), 1.5);
  assert.strictEqual(browserZoom(1920, 1000), 1); // no step close enough
  for (const [o, i] of [[0, 1440], [1440, 0], [undefined, 1440], ['1920', 1440]]) assert.strictEqual(browserZoom(o, i), 1);
});

test('non-numeric widths fall back to no scaling', () => {
  for (const w of [undefined, null, NaN, '2000', 0, -5]) assert.strictEqual(scaleFor(w), 1);
  assert.strictEqual(scaleFor(2000, 0), 1);
});
