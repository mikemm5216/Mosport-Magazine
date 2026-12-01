/* Desktop fit (Founder decision 2026-11-30, 「兩者混合」): the page follows the
 * window, with no reader control.
 *
 * - CSS window width >= 1024 px: the page keeps its 1440 px composition and
 *   scales with the window, live on resize. Fit = window width / 1440,
 *   clamped to 0.889..1.6. While fit is active <html> carries data-fit and the
 *   CSS holds the desktop composition (no width breakpoint fires inside a
 *   scaled page); beyond 1440 CSS px of layout box the 1440 layout is centred.
 * - CSS window width < 1024 px: nothing is scaled; the layout reflows as before.
 * - Browser zoom (Ctrl/Cmd +/−) is never defeated. The fit is taken from the
 *   window's screen width (CSS width × estimated browser zoom), and browser
 *   zoom multiplies on top of it. Each zoom-in step therefore enlarges the
 *   page; the fit part eases towards 1 as the CSS window approaches 1024 px,
 *   so fit stays active at every CSS width >= 1024 and the layout box never
 *   drops below 1024 CSS px. Below that the page reflows at full size.
 * - Fit → reflow handoff: when a Ctrl+ step takes the CSS window below 1024 px,
 *   display type (masthead, slogan, scores) would fall back to its
 *   window-relative reflow size and shrink on screen. displayFloor() returns
 *   the largest fit × zoom the same physical window reached at an earlier
 *   zoom step; the CSS keeps display type at least at its 1440 design size ×
 *   that total, so it never shrinks at the handoff. At 100 % browser zoom
 *   there is no floor, so a window narrower than 1024 px reflows exactly as
 *   without this script.
 * - Printing uses the unscaled layout.
 */
(function (root) {
  'use strict';
  const DESIGN_WIDTH = 1440;
  const MIN_WIDTH = 1024;      // CSS px; below this the layout reflows
  const MIN_FIT = 0.889;
  const MAX_FIT = 1.6;
  const MIN_BOX = MIN_WIDTH / MIN_FIT; // ≈ 1152 CSS px: narrowest layout box that holds the 1440 composition
  const ZOOM_STEPS = [0.25, 0.33, 0.5, 0.67, 0.75, 0.8, 0.9, 1, 1.1, 1.25, 1.5, 1.75, 2, 2.5, 3, 4, 5];

  const num = (v) => typeof v === 'number' && Number.isFinite(v) && v > 0;
  const round3 = (v) => Math.round(v * 1000) / 1000;

  /** Fit for a window of `screenWidth` px at 100 % browser zoom. */
  function fitFactor(screenWidth) {
    if (!num(screenWidth)) return 1;
    return round3(Math.min(MAX_FIT, Math.max(MIN_FIT, screenWidth / DESIGN_WIDTH)));
  }

  /** Browser zoom from outer (screen) and inner (CSS) window widths, snapped to a zoom step; null when unexplained. */
  function browserZoom(outerWidth, innerWidth) {
    if (!num(outerWidth) || !num(innerWidth)) return null;
    const ratio = outerWidth / innerWidth;
    let best = 1;
    for (const z of ZOOM_STEPS) if (Math.abs(z - ratio) < Math.abs(best - ratio)) best = z;
    return Math.abs(best - ratio) / best <= 0.04 ? best : null;
  }

  /**
   * Scaling plan for a window `innerWidth` CSS px wide at browser zoom `zoom`.
   * Returns { active, scale, box, total }: `scale` is the CSS zoom to put on
   * <html>, `box` the layout width in CSS px, `total` = zoom × scale, the size
   * the reader sees relative to the 1440 design at 100 %.
   */
  function plan(innerWidth, zoom) {
    if (zoom === undefined || zoom === null) zoom = 1;
    if (!num(innerWidth) || !num(zoom)) return { active: false, scale: 1, box: num(innerWidth) ? innerWidth : 0, total: num(zoom) ? zoom : 1 };
    const off = { active: false, scale: 1, box: innerWidth, total: zoom };
    if (innerWidth < MIN_WIDTH) return off;
    const screen = innerWidth * zoom;
    const fit = fitFactor(screen);
    let scale = fit;
    if (zoom > 1) {
      // Fit eases from `fit` (at 100 %) to 1 at zStar, the zoom at which the CSS
      // window reaches MIN_WIDTH. Fit therefore stays active for every CSS width
      // >= MIN_WIDTH. log(total) is linear in log(zoom) with slope
      // 1 - log(fit) / log(zStar) > 0 (zStar = screen / 1024 > screen / 1440),
      // so every zoom-in step enlarges the page.
      // At fit <= 1 the fit is kept as is: the box is innerWidth / fit >= MIN_BOX
      // and the visible size zoom × fit grows with every step.
      const zStar = screen / MIN_WIDTH; // >= zoom here, since innerWidth >= MIN_WIDTH
      if (fit > 1) scale = zoom >= zStar ? 1 : round3(Math.pow(fit, 1 - Math.log(zoom) / Math.log(zStar)));
    }
    return { active: true, scale, box: innerWidth / scale, total: zoom * scale };
  }

  /**
   * Display-type floor for the reflow layout, as a fit × zoom total: the
   * largest total the same physical window reached while fit was active at a
   * smaller browser-zoom step. `screenWidth` is the window's screen width
   * (outerWidth); without it the upper bound of innerWidth × zoom is used, so
   * an earlier fit step is never missed through rounding. Steps below 100 %
   * count only when zooming below 100 %, so 100 % never carries a floor.
   * 0 when fit is active, at 100 %, or when no earlier step had fit.
   */
  function displayFloor(innerWidth, zoom, screenWidth) {
    if (zoom === undefined || zoom === null) zoom = 1;
    if (!num(innerWidth) || !num(zoom) || zoom === 1 || plan(innerWidth, zoom).active) return 0;
    const screen = num(screenWidth) ? screenWidth : (innerWidth + 0.5) * zoom;
    const lo = zoom > 1 ? 1 : 0;
    let best = 0;
    for (const z of ZOOM_STEPS) {
      if (z < lo || z >= zoom - 1e-6) continue;
      const p = plan(Math.round(screen / z), z); // CSS windows are whole pixels
      if (p.active && p.total > best) best = p.total;
    }
    return best; // unrounded: rounding down could put the floor below the last fit size
  }

  /** Backwards-compatible: CSS zoom only. */
  function scaleFor(innerWidth, zoom) { return plan(innerWidth, zoom).scale; }

  const api = { plan, displayFloor, scaleFor, fitFactor, browserZoom, DESIGN_WIDTH, MIN_WIDTH, MIN_FIT, MAX_FIT, MIN_BOX };
  if (typeof module === 'object' && module.exports) module.exports = api;
  if (!root || !root.document) return;
  root.MOSPORT_VIEWPORT_FIT = api;

  const html = root.document.documentElement;
  if (!('zoom' in html.style)) return; // no CSS zoom: keep the reflowing layout

  // Browser zoom estimate: outerWidth / innerWidth snapped to a zoom step.
  // When that ratio is unexplained (side-docked devtools, odd window frame),
  // fall back to devicePixelRatio relative to the device's native ratio,
  // learnt from the last good estimate (or assumed 100 % at load).
  let nativeDpr = num(root.devicePixelRatio) ? root.devicePixelRatio : 1;
  let learnt = false;
  function currentZoom() {
    const dpr = num(root.devicePixelRatio) ? root.devicePixelRatio : 1;
    const z = browserZoom(root.outerWidth, root.innerWidth);
    if (z !== null) {
      if (!learnt || Math.abs(dpr / z - nativeDpr) > 0.01) { nativeDpr = dpr / z; learnt = true; }
      return z;
    }
    return round3(dpr / nativeDpr);
  }

  let frame = 0;
  let printing = false;
  function apply() {
    frame = 0;
    const zoom = currentZoom();
    const p = printing ? { active: false, scale: 1 } : plan(root.innerWidth, zoom);
    const outer = browserZoom(root.outerWidth, root.innerWidth) === zoom ? root.outerWidth : undefined;
    const floor = printing ? 0 : displayFloor(root.innerWidth, zoom, outer);
    // Display type in CSS px = 1440 design size × --disp-k (effective = × zoom).
    if (floor > 0) html.style.setProperty('--disp-k', (Math.ceil(floor / zoom * 1e6) / 1e6).toFixed(6)); // round up: never below the floor
    else html.style.removeProperty('--disp-k');
    if (p.active) {
      html.style.zoom = p.scale === 1 ? '' : String(p.scale);
      html.style.setProperty('--fit-box', Math.min(p.box, DESIGN_WIDTH).toFixed(2) + 'px');
      html.style.setProperty('--fit-k', (Math.min(p.box, DESIGN_WIDTH) / DESIGN_WIDTH).toFixed(4));
      html.style.setProperty('--fit-vh', (root.innerHeight / p.scale / 100).toFixed(3) + 'px');
      // Text floor: below 1:1 the CSS lifts every size under 16 px so nothing
      // renders smaller than min(its design size, 14 px).
      html.style.setProperty('--fit-up', String(Math.max(1, Math.ceil(10000 / p.scale) / 10000)));
      html.dataset.fit = String(p.scale);
    } else {
      html.style.zoom = '';
      html.style.removeProperty('--fit-box');
      html.style.removeProperty('--fit-k');
      html.style.removeProperty('--fit-vh');
      html.style.removeProperty('--fit-up');
      delete html.dataset.fit;
    }
    html.dataset.fitZoom = String(zoom);
  }
  apply();
  root.addEventListener('resize', () => { if (!frame) frame = root.requestAnimationFrame(apply); });
  root.addEventListener('beforeprint', () => { printing = true; apply(); });
  root.addEventListener('afterprint', () => { printing = false; apply(); });
})(typeof window !== 'undefined' ? window : null);
