/* Desktop fit (Founder direction, 2026-11-30): the page follows the window,
 * with no reader control.
 *
 * - Window at least 1440 px wide (measured at the browser's own zoom level):
 *   the page keeps its 1440 px composition and is enlarged to fill the window,
 *   live as the window is resized. The layout box is always 1440 / browserZoom
 *   CSS px wide, so the composition and its breakpoints do not change.
 * - Narrower windows: nothing is scaled and the layout reflows (tablet, phone,
 *   small laptop). The page is never shrunk, so text never drops below its
 *   designed size.
 * - Browser zoom (Ctrl/Cmd +/−) keeps working: the scale is derived from the
 *   window's screen width, so zooming in still enlarges the page, and past
 *   MAX_BROWSER_ZOOM the script steps aside and the layout reflows.
 * - Printing uses the unscaled layout.
 */
(function (root) {
  'use strict';
  const DESIGN_WIDTH = 1440;
  const MAX_BROWSER_ZOOM = 1.2; // above this the scaled layout box would cross the 1180 px breakpoint
  const ZOOM_STEPS = [0.25, 0.33, 0.5, 0.67, 0.75, 0.8, 0.9, 1, 1.1, 1.25, 1.5, 1.75, 2, 2.5, 3, 4, 5];

  /** Browser zoom from outer (screen) and inner (CSS) window widths, snapped to a zoom step; 1 when unknown. */
  function browserZoom(outerWidth, innerWidth) {
    if (typeof outerWidth !== 'number' || typeof innerWidth !== 'number' || !(outerWidth > 0) || !(innerWidth > 0)) return 1;
    const ratio = outerWidth / innerWidth;
    let best = 1;
    for (const z of ZOOM_STEPS) if (Math.abs(z - ratio) < Math.abs(best - ratio)) best = z;
    return Math.abs(best - ratio) / best <= 0.04 ? best : 1;
  }

  /** CSS zoom to apply for a window of innerWidth CSS px at the given browser zoom. */
  function scaleFor(innerWidth, zoom) {
    if (zoom === undefined) zoom = 1;
    if (typeof innerWidth !== 'number' || !(innerWidth > 0) || typeof zoom !== 'number' || !(zoom > 0)) return 1;
    if (zoom > MAX_BROWSER_ZOOM) return 1;
    const s = (innerWidth * zoom) / DESIGN_WIDTH;
    if (!(s > 1)) return 1;
    return Math.floor(s * 1000) / 1000;
  }

  const api = { scaleFor, browserZoom, DESIGN_WIDTH, MAX_BROWSER_ZOOM };
  if (typeof module === 'object' && module.exports) module.exports = api;
  if (!root || !root.document) return;
  root.MOSPORT_VIEWPORT_FIT = api;

  const html = root.document.documentElement;
  if (!('zoom' in html.style)) return; // no CSS zoom: keep the reflowing layout
  let frame = 0;
  let printing = false;
  function apply() {
    frame = 0;
    const s = printing ? 1 : scaleFor(root.innerWidth, browserZoom(root.outerWidth, root.innerWidth));
    html.style.zoom = s === 1 ? '' : String(s);
    html.dataset.fit = String(s);
  }
  apply();
  root.addEventListener('resize', () => { if (!frame) frame = root.requestAnimationFrame(apply); });
  root.addEventListener('beforeprint', () => { printing = true; apply(); });
  root.addEventListener('afterprint', () => { printing = false; apply(); });
})(typeof window !== 'undefined' ? window : null);
