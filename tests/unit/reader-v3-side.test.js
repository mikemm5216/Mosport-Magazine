/* Reader V3 side rail, records, venue, extra team stats and the daily V3 nav.
   Fixtures under tests/fixtures/reader-v3 are TEST ONLY and are overlaid on a
   throw-away /tmp build; they never enter site/data or a public build. */
'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { execFileSync } = require('node:child_process');
const F = require('../../site/js/pages/reader-v3.js');
const gameBoxes = require('../../site/data/nba-game-boxes.json');
const standingsFixture = require('../fixtures/reader-v3/standings.fixture.json');
const extras = require('../fixtures/reader-v3/box-extras.fixture.json');
const teams = new Set(Object.keys(require('../../site/data/asset-registry.json').teamLogos.entries));
const isTeam = code => teams.has(code);
const clone = x => JSON.parse(JSON.stringify(x));

test('team numbers come only from official boxes and name every tied team', () => {
  assert.equal(F.teamNumbers([]), null);
  const facts = F.teamNumbers(Object.values(gameBoxes));
  assert.equal(facts.games, Object.keys(gameBoxes).length);
  assert.deepEqual(facts.items.map(i => i.key), ['quarter', 'points', 'three', 'rebounds']);
  const sides = Object.values(gameBoxes).flatMap(b => [b.away, b.home]);
  const best = Math.max(...sides.flatMap(t => t.periods));
  assert.equal(facts.items[0].value, String(best));
  const rebounds = Math.max(...sides.map(t => t.rebounds));
  assert.deepEqual(facts.items[3].leaders.map(l => l.team), sides.filter(t => t.rebounds === rebounds).map(t => t.team));
  // A tie names both teams.
  const tie = clone(Object.values(gameBoxes)[0]);
  tie.home.rebounds = tie.away.rebounds;
  assert.equal(F.teamNumbers([tie]).items.find(i => i.key === 'rebounds').leaders.length, 2);
  // No attempts means no 3PT% item, never 0%.
  const none = clone(tie); none.away.threePointers = [0, 0]; none.home.threePointers = [0, 0];
  assert.equal(F.teamNumbers([none]).items.some(i => i.key === 'three'), false);
});

test('standings are read only from a valid file with a source; anything else hides the blocks', () => {
  const good = F.readStandings(standingsFixture, isTeam);
  assert.deepEqual(Object.keys(good.conferences), ['East', 'West']);
  assert.equal(good.source.url, 'https://www.nba.com/standings');
  for (const bad of [null, {}, { ...standingsFixture, conferences: null }, { ...standingsFixture, schema: 'x' },
    { ...standingsFixture, sources: [] }, { ...standingsFixture, sources: [{ url: 'javascript:1', observedAt: standingsFixture.observedAt }] }])
    assert.equal(F.readStandings(bad, isTeam), null);
  // A malformed row drops its whole conference, not one row.
  const partial = clone(standingsFixture); partial.conferences.West[2].wins = -1;
  assert.deepEqual(Object.keys(F.readStandings(partial, isTeam).conferences), ['East']);
  const unknown = clone(standingsFixture); unknown.conferences.East[0].team = 'XXX';
  assert.deepEqual(Object.keys(F.readStandings(unknown, isTeam).conferences), ['West']);
});

test('STREAK WATCH lists active streaks of three or more, longest first', () => {
  const rows = F.streakWatch(F.readStandings(standingsFixture, isTeam));
  assert.deepEqual(rows.map(r => r.streak.type + r.streak.count + ' ' + r.team), ['L6 MIL', 'W5 ATL', 'W4 POR', 'W3 MEM']);
  assert.deepEqual(F.streakWatch(null), []);
  const quiet = clone(standingsFixture);
  for (const conf of Object.values(quiet.conferences)) for (const r of conf) delete r.streak;
  assert.deepEqual(F.streakWatch(F.readStandings(quiet, isTeam)), []);
});

test('records, venue and the extra stat rows appear only when the box carries them', () => {
  const plain = gameBoxes['0022600064'];
  assert.equal(F.record(plain, 'away'), null);
  assert.equal(F.arena(plain), null);
  assert.deepEqual(F.countRows(plain), []);
  const rich = clone(plain);
  rich.arena = extras['0022600064'].arena;
  Object.assign(rich.away, extras['0022600064'].away);
  Object.assign(rich.home, extras['0022600064'].home);
  assert.equal(F.record(rich, 'away'), '11-7');
  assert.deepEqual(F.arena(rich), { name: 'Madison Square Garden', city: 'New York' });
  assert.deepEqual(F.countRows(rich).map(r => r[0]),
    ['steals', 'blocks', 'turnovers', 'pointsOffTurnovers', 'pointsInPaint', 'fastBreakPoints', 'biggestLead']);
  // One side missing a stat drops that row only.
  delete rich.home.blocks;
  assert.equal(F.countRows(rich).some(r => r[0] === 'blocks'), false);
  assert.equal(F.countRows(rich).length, 6);
});

test('Reader V3 side rail, cover lines, records and stat rows in a browser; daily uses the V3 nav', async () => {
  const { chromium } = require('playwright');
  const http = require('node:http');
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'mosport-v3-side-'));
  const plain = path.join(dir, 'plain');
  const fixture = path.join(dir, 'fixture');
  const builder = path.resolve(__dirname, '../../scripts/build-public-release.js');
  execFileSync(process.execPath, [builder, plain, '--reader-v3-home']);
  execFileSync(process.execPath, [builder, fixture, '--reader-v3-home']);
  execFileSync(process.execPath, [path.resolve(__dirname, '../e2e/reader-v3-fixture-overlay.js'), fixture]);
  const types = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript', '.css': 'text/css', '.json': 'application/json', '.svg': 'image/svg+xml', '.woff2': 'font/woff2' };
  const serve = root => http.createServer((req, res) => {
    const rel = decodeURIComponent(new URL(req.url, 'http://x').pathname).replace(/^\/+/, '') || 'index.html';
    const file = path.join(root, rel);
    if (!file.startsWith(root + path.sep) || !fs.existsSync(file) || !fs.statSync(file).isFile()) { res.writeHead(404); return res.end(); }
    res.writeHead(200, { 'content-type': types[path.extname(file)] || 'application/octet-stream' });
    res.end(fs.readFileSync(file));
  });
  const servers = [serve(plain), serve(fixture)];
  await Promise.all(servers.map(s => new Promise(r => s.listen(0, '127.0.0.1', r))));
  const [plainBase, fxBase] = servers.map(s => 'http://127.0.0.1:' + s.address().port + '/');
  const browser = await chromium.launch();
  try {
    for (const width of [1440, 390]) for (const theme of ['light', 'dark']) {
      const ctx = await browser.newContext({ viewport: { width, height: 900 } });
      const page = await ctx.newPage();
      const errors = [];
      page.on('pageerror', e => errors.push(e.message));
      await page.clock.setFixedTime(new Date('2026-11-28T12:00:00Z'));
      const day = 'index.html?lang=en&date=2026-11-28&theme=' + theme;

      // No standings file (404): team numbers only, no STREAK WATCH, no standings, no streak cover line.
      await page.goto(plainBase + day);
      await page.waitForFunction(() => document.querySelectorAll('.cards .pts').length === 6);
      assert.deepEqual(await page.locator('.side-block h2').allTextContents(), ["Today's team numbers"]);
      assert.equal(await page.locator('.cl-streak').count(), 0);
      assert.equal(await page.locator('.cover-lines li').count(), 2); // finals other than the featured game
      assert.equal(await page.locator('.cards .rec').count(), 0); // no record in the @1 boxes
      assert.equal(await page.getByText(/verified|win prob|%.*win/i).count(), 0);
      // `conferences: null` also hides both blocks.
      await page.route('**/data/nba-standings.json', r => r.fulfill({ contentType: 'application/json',
        body: JSON.stringify({ ...standingsFixture, conferences: null }) }));
      await page.reload();
      await page.waitForFunction(() => document.querySelectorAll('.cards .pts').length === 6);
      assert.deepEqual(await page.locator('.side-block h2').allTextContents(), ["Today's team numbers"]);
      await page.unroute('**/data/nba-standings.json');
      // A day without finals: no team numbers and, without standings, no side rail at all.
      await page.goto(plainBase + 'index.html?lang=en&date=2026-12-20&theme=' + theme);
      await page.locator('.cards .card').first().waitFor();
      assert.equal(await page.locator('aside.side').count(), 0);
      assert.equal(await page.locator('.cover-lines').count(), 0);

      // Fixture build: all three blocks, records, venue, 12 stat rows.
      await page.goto(fxBase + day);
      await page.waitForFunction(() => document.querySelectorAll('.side-block').length === 3);
      assert.deepEqual(await page.locator('.side-block h2').allTextContents(), ["Today's team numbers", 'STREAK WATCH', 'Standings']);
      assert.equal(await page.locator('.standings').count(), 2);
      assert.equal(await page.locator('.standings tbody tr').count(), 12);
      assert.deepEqual(await page.locator('#side-streaks ~ ul b').allTextContents(), ['L6', 'W5', 'W4', 'W3']);
      assert.equal(await page.locator('.cover-lines li').count(), 3);
      assert.equal(await page.locator('.cl-streak .cl-head').innerText(), 'Bucks: 6 straight losses');
      assert.equal(await page.locator('.cards a[href*="0022600064"] .rec').count(), 2);
      assert.match(await page.locator('.cards a[href*="0022600064"] .card-meta').innerText(), /Madison Square Garden/);
      assert.match(await page.locator('.lead .duo').innerText(), /11-7 · Away/);
      assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true);
      await page.goto(fxBase + 'reader-v3.html?lang=en&schedule=0022600064&game=0022600064&theme=' + theme);
      await page.locator('.match-box').waitFor();
      assert.deepEqual(await page.locator('.match-box tbody th').allTextContents(), ['Field goals', '3-pointers', 'Free throws', 'Rebounds',
        'Assists', 'Steals', 'Blocks', 'Turnovers', 'Points off turnovers', 'Points in the paint', 'Fast-break points', 'Largest lead']);
      // Fewer turnovers is the emphasised side.
      assert.equal(await page.locator('.match-box tbody tr', { has: page.getByRole('rowheader', { name: 'Turnovers', exact: true }) }).locator('td.val.ahead').innerText(), '10');
      assert.match(await page.locator('.match-meta span').innerText(), /^Madison Square Garden, New York · /);
      assert.equal(await page.locator('.nav nav a[aria-current="page"]').innerText(), 'Schedule');
      assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true);
      // The game without the extra fields keeps the five rows.
      await page.goto(fxBase + 'reader-v3.html?lang=en&schedule=0022600071&game=0022600071&theme=' + theme);
      await page.locator('.match-box').waitFor();
      assert.equal(await page.locator('.match-box tbody tr').count(), 5);

      // Daily: Reader V3 nav, Daily active, no old topbar.
      await page.goto(plainBase + 'daily.html?lang=en&theme=' + theme);
      await page.locator('header.nav').waitFor();
      assert.equal(await page.locator('.topbar').count(), 0);
      assert.deepEqual(await page.locator('header.nav nav a').allTextContents(), ['Today', 'Schedule', 'Daily', 'Review']);
      assert.equal(await page.locator('header.nav nav a[aria-current="page"]').innerText(), 'Daily');
      assert.equal(await page.getByText(/Almanac|Soccer|zoom/i).count(), 0);
      await page.locator('#daily-root h1, #daily-root .empty').first().waitFor();
      assert.equal(await page.evaluate(() => document.documentElement.dataset.theme), theme);
      assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true);
      assert.deepEqual(errors, []);
      await ctx.close();
    }
  } finally {
    await browser.close();
    servers.forEach(s => s.close());
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
