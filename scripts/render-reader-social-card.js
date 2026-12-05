'use strict';

const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const vm = require('node:vm');
const { build } = require('./build-public-release.js');
const { jpegSize } = require('./render-daily-card.js');

const WIDTH = 1080;
const HEIGHT = 1350;
const ORIGIN = 'http://mosport-card.local';
// Card layouts from roomiest to densest (site/css/reader-v3.css, .social-card[data-layout]).
const LAYOUTS = ['rows-l', 'rows-m', 'cols-2', 'cols-3', 'cols-4'];
const MIME = { '.html': 'text/html', '.css': 'text/css', '.js': 'text/javascript', '.json': 'application/json',
  '.woff2': 'font/woff2', '.svg': 'image/svg+xml', '.png': 'image/png', '.jpg': 'image/jpeg', '.webp': 'image/webp' };

function cardModel(column, config) {
  const final = column.column === 'results';
  const editions = new Map([...config.editions, ...config.seasonEditions].map(e => [e.id, e]));
  // Preserve the official report's fixtures even when their public analysis is absent.
  const games = column.card.items.map(item => {
    const { nbaGameId: gameId, away, home, tipoff, awayScore, homeScore } = item;
    const edition = editions.get(gameId);
    const matchingEdition = edition && edition.tipoff === tipoff && edition.away === away && edition.home === home;
    const candidate = matchingEdition ? config.gameBoxes[gameId] : undefined;
    const box = final && candidate?.away.team === away && candidate?.home.team === home &&
      candidate.away.periods.reduce((sum, n) => sum + n, 0) === awayScore &&
      candidate.home.periods.reduce((sum, n) => sum + n, 0) === homeScore ? candidate : undefined;
    // allowPick: a pick under the Mosport name must be the MOSPORT engine's official pick, with its official
    // settlement for HIT/MISS (Founder 2026-12-05). The engine issues none today (NOT_ISSUED) and this build's public
    // data carries none; Magazine's own researchPrediction is not shown in its place. So the card has no pick slot.
    // Turning it on needs an A contract field for the official pick and settlement first (L1).
    // allowCheck: HIT/MISS may print only when the published box matches this official final (same rule as the caption).
    return { g: { gameId, away, home, tipoff, box, allowAnalysis: Boolean(matchingEdition), allowPick: false, allowCheck: Boolean(box),
      status: final ? 'FINAL' : 'SCHEDULED',
      ...(final ? { score: { away: awayScore, home: homeScore }, source: { kind: 'OFFICIAL_FACT' } } : {}) } };
  }).sort((a,b) => Date.parse(a.g.tipoff) - Date.parse(b.g.tipoff) || a.g.gameId.localeCompare(b.g.gameId));
  return { kind: column.column, title: column.title, taipeiDate: column.taipeiDate, leagueDay: column.leagueDay, games };
}

async function renderColumn(browser, site, card, lang) {
  const page = await browser.newPage({ viewport: { width: WIDTH, height: HEIGHT }, deviceScaleFactor: 1 });
  try {
    await page.route('**/*', async route => {
      const url = new URL(route.request().url());
      const file = path.resolve(site, '.' + decodeURIComponent(url.pathname));
      if (url.origin !== ORIGIN || !file.startsWith(site + path.sep) || !fs.statSync(file, { throwIfNoEntry: false })?.isFile())
        return route.abort();
      return route.fulfill({ path: file, contentType: MIME[path.extname(file)] || 'application/octet-stream' });
    });
    await page.addInitScript(model => { window.MOSPORT_SOCIAL_CARD = model; }, card);
    await page.goto(ORIGIN + '/index.html?theme=dark&lang=' + lang, { waitUntil: 'load' });
    await page.waitForSelector('.social-card', { timeout: 10000 });
    await page.evaluate(() => document.fonts.ready);
    const measure = () => page.evaluate(async () => {
      const logos = [...document.querySelectorAll('.social-card mo-team-logo')];
      await Promise.all([...document.images].map(img => img.decode()));
      const cards = [...document.querySelectorAll('.social-card [data-game]')];
      const footer = document.querySelector('footer');
      return {
        games: cards.map(row => row.dataset.game),
        layout: document.querySelector('.social-card').dataset.layout,
        // Measured, for the layout checks: each box's height, and the free space above and below the group.
        boxHeights: cards.map(row => Math.round(row.getBoundingClientRect().height)),
        space: cards.length ? [Math.round(Math.min(...cards.map(row => row.getBoundingClientRect().top)) - document.querySelector('.board-head').getBoundingClientRect().bottom),
          Math.round(document.querySelector('.board').getBoundingClientRect().bottom - Math.max(...cards.map(row => row.getBoundingClientRect().bottom)))] : null,
        clipped: document.documentElement.scrollWidth > innerWidth || footer.getBoundingClientRect().bottom > innerHeight + 1 ||
          cards.some(row => row.getBoundingClientRect().bottom > footer.getBoundingClientRect().top),
        teamLogos: logos.map(logo => logo.getAttribute('code') + ':' + (logo.querySelector('img') ? 'art' : 'fallback'))
      };
    });
    // Game boxes keep their content height. When the page's layout for this many games does not fit (long
    // venue names, editorial lines), move to the next denser layout; nothing is scaled and nothing is cut.
    let state = await measure();
    while (state.clipped) {
      const next = await page.evaluate(order => {
        const card = document.querySelector('.social-card');
        const at = order.indexOf(card.dataset.layout);
        if (at < 0 || at === order.length - 1) return null;
        return (card.dataset.layout = order[at + 1]);
      }, LAYOUTS);
      if (!next) break;
      state = await measure();
    }
    if (state.clipped || state.games.join(',') !== card.games.map(row => row.g.gameId).join(','))
      throw Error('READER_CARD_LAYOUT_OR_GAME_MISMATCH: ' + card.kind);
    const jpg = await page.screenshot({ type: 'jpeg', quality: 92 });
    const [width, height] = jpegSize(jpg);
    if (width !== WIDTH || height !== HEIGHT) throw Error('READER_CARD_SIZE: ' + card.kind);
    const png = await page.screenshot({ type: 'png' });
    return { bytes: jpg, png, width, height, layoutScale: 1, layout: state.layout, boxHeights: state.boxHeights, space: state.space,
      rows: state.games.length, teamLogos: state.teamLogos };
  } finally {
    await page.close();
  }
}

async function renderImages(plan, { launchOptions } = {}) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'mo-reader-social-'));
  let browser;
  try {
    const site = path.join(root, 'site');
    build(site, { readerV3Home: true, cardRender: true });
    const config = { window: {} };
    vm.runInNewContext(fs.readFileSync(path.join(site, 'js/production-config.js'), 'utf8'), config);
    browser = await require('playwright').chromium.launch(launchOptions);
    const out = {};
    for (const column of Object.values(plan.columns)) {
      out[column.column] = await renderColumn(browser, site, cardModel(column, config.window.MOSPORT_CONFIG), plan.lang);
    }
    return out;
  } finally {
    try {
      if (browser) await browser.close();
    } finally {
      fs.rmSync(root, { recursive: true, force: true });
    }
  }
}

module.exports = { renderImages, cardModel, LAYOUTS };
