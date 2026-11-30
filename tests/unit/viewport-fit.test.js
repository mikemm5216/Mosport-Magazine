'use strict';
const test = require('node:test');
const assert = require('node:assert');
const { scaleFor, DESIGN_WIDTH, DESKTOP_MIN, MIN_SCALE, MAX_SCALE } = require('../../site/js/viewport-fit.js');

test('below the desktop threshold nothing is scaled (layout reflows)', () => {
  for (const w of [320, 390, 768, 1023]) assert.strictEqual(scaleFor(w), 1);
});

test('the design width is shown at 1:1', () => {
  assert.strictEqual(scaleFor(DESIGN_WIDTH), 1);
});

test('desktop widths scale with the window, within the clamp', () => {
  assert.strictEqual(scaleFor(1920), 1.333);
  assert.strictEqual(scaleFor(2304), 1.6);
  assert.strictEqual(scaleFor(DESKTOP_MIN), MIN_SCALE);
  assert.strictEqual(scaleFor(1280), MIN_SCALE);
  assert.strictEqual(scaleFor(5120), MAX_SCALE);
  for (let w = DESKTOP_MIN; w <= 4000; w += 37) {
    const s = scaleFor(w);
    assert.ok(s >= MIN_SCALE && s <= MAX_SCALE, w + ' -> ' + s);
  }
});

test('scale never decreases as the window widens', () => {
  let prev = 0;
  for (let w = DESKTOP_MIN; w <= 3000; w += 1) {
    const s = scaleFor(w);
    assert.ok(s >= prev, w);
    prev = s;
  }
});

test('non-numeric widths fall back to no scaling', () => {
  for (const w of [undefined, null, NaN, '2000']) assert.strictEqual(scaleFor(w), 1);
});
