/* Desktop fit for the Reader V3 shell (Founder direction, 2026-11-30).
 *
 * At a window of 1024 CSS px or wider the page keeps its 1440 px composition
 * and scales with the window: wider windows enlarge it, narrower ones shrink it,
 * live as the window is resized. Below 1024 px nothing is scaled and the layout
 * reflows as before (tablet, phone). There is no reader control.
 *
 * The browser's own zoom (Ctrl/Cmd +/−) changes the window width in CSS px, so a
 * reader who zooms in past the threshold gets the reflowed layout at full size.
 * The scale is clamped so small labels stay legible and very wide screens do not
 * blow the page up without limit.
 */
(function (root) {
  'use strict';
  const DESIGN_WIDTH = 1440;
  const DESKTOP_MIN = 1024;
  const MIN_SCALE = 0.889; // 1280 / 1440
  const MAX_SCALE = 1.6;

  function scaleFor(width) {
    if (typeof width !== 'number' || !(width >= DESKTOP_MIN)) return 1;
    const s = Math.min(MAX_SCALE, Math.max(MIN_SCALE, width / DESIGN_WIDTH));
    return Math.round(s * 1000) / 1000;
  }

  const api = { scaleFor, DESIGN_WIDTH, DESKTOP_MIN, MIN_SCALE, MAX_SCALE };
  if (typeof module === 'object' && module.exports) module.exports = api;
  if (!root || !root.document) return;
  root.MOSPORT_VIEWPORT_FIT = api;

  const html = root.document.documentElement;
  if (!('zoom' in html.style)) return; // no CSS zoom: keep the reflowing layout
  let frame = 0;
  function apply() {
    frame = 0;
    const s = scaleFor(root.innerWidth);
    html.style.zoom = s === 1 ? '' : String(s);
    html.dataset.fit = String(s);
  }
  apply();
  root.addEventListener('resize', () => { if (!frame) frame = root.requestAnimationFrame(apply); });
})(typeof window !== 'undefined' ? window : null);
