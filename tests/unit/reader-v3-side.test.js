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
  // A tied 3PT% keeps each team's own makes and attempts (10–20 and 15–30 are both 50%).
  const tied3 = clone(tie); tied3.away.threePointers = [10, 20]; tied3.home.threePointers = [15, 30];
  const three = F.teamNumbers([tied3]).items.find(i => i.key === 'three');
  assert.deepEqual(F.shootingLines(three.leaders), [{ team: tied3.away.team, line: '10–20' }, { team: tied3.home.team, line: '15–30' }]);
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

// Standings rebuilt from official finals (`basis`) carry no official tiebreak: teams tied on win% get
// no distinct seed in the table or STREAK WATCH, and a tie is never cut at the display cutoff.
// Default pending the Founder's L2 decision (Codex #77 review).
const ESPN_STANDINGS = 'https://site.api.espn.com/apis/v2/sports/basketball/nba/standings?season=2027';
const basisFixture = () => ({ ...clone(standingsFixture), sources: [{ url: ESPN_STANDINGS, observedAt: standingsFixture.observedAt }],
  basis: { previousObservedAt: '2026-11-27T04:31:00Z', boxes: ['0022600064'] } });
test('standings without an official tiebreak show tied teams as tied, in both surfaces', () => {
  const official = F.readStandings(standingsFixture, isTeam), basis = F.readStandings(basisFixture(), isTeam);
  assert.equal(official.officialSeeds, true);
  assert.equal(basis.officialSeeds, false);
  const label = (rows, zh) => rows.map(r => F.seedLabel(r, zh));
  // Official table: the row position is the official seed.
  assert.deepEqual(label(F.shownRows(official.conferences.East, true)), ['1', '2', '3', '4', '5', '6']);
  // ATL/DET 12-6 and BOS/NYK 12-7 are tied on win%.
  assert.deepEqual(label(F.shownRows(basis.conferences.East, false)), ['1', 'T-2', 'T-2', 'T-4', 'T-4', '6']);
  assert.deepEqual(label(F.shownRows(basis.conferences.East, false), true), ['1', '並2', '並2', '並4', '並4', '6']);
  assert.deepEqual(label(F.shownRows(basis.conferences.West, false)), ['1', '2', '3', '4', '5', '6']);
  // A tie across the cutoff (6th and 7th) keeps both teams.
  const cut = basisFixture(); Object.assign(cut.conferences.East[6], { wins: 11, losses: 7 });
  const rows = F.shownRows(F.readStandings(cut, isTeam).conferences.East, false);
  assert.deepEqual(rows.map(r => r.team + ' ' + F.seedLabel(r)), ['PHI 1', 'ATL T-2', 'DET T-2', 'BOS T-4', 'NYK T-4', 'MIA T-6', 'MIL T-6']);
  assert.equal(F.shownRows(F.readStandings({ ...cut, basis: undefined }, isTeam).conferences.East, true).length, 6);
  // STREAK WATCH carries the same seed and tie flag (ATL W5 is tied for 2nd).
  const atl = F.streakWatch(basis).find(r => r.team === 'ATL');
  assert.deepEqual([atl.seed, atl.tied], [2, true]);
  assert.deepEqual((({ seed, tied }) => [seed, tied])(F.streakWatch(official).find(r => r.team === 'ATL')), [2, false]);
  assert.deepEqual((({ seed, tied }) => [seed, tied])(F.streakWatch(basis).find(r => r.team === 'MIL')), [7, false]);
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

// Real standings may or may not be in this tree (DATA's #57 adds them). The
// missing-data cases intercept the request; the real-data case reads what the
// build actually ships, so the test holds both standalone and merged.
const standingsPath = path.join(__dirname, '../../site/data/nba-standings.json');
const realStandings = fs.existsSync(standingsPath) ? F.readStandings(JSON.parse(fs.readFileSync(standingsPath, 'utf8')), isTeam) : null;
const CLOCK = new Date('2026-11-29T08:00:00Z');
const DAY = date => 'index.html?lang=en&date=' + date;

// Every score cell, name and total stays inside its card. A synthetic card with
// the widest names, two overtimes and 3-digit totals is added to the real ones.
async function cardOverflow(page) {
  return page.evaluate(() => {
    const card = document.querySelector('.cards .card.is-final');
    if (card) {
      const t = card.querySelector('table');
      t.classList.add('ot', 'ot2');
      t.style.setProperty('--periods', String(t.querySelectorAll('thead th').length + 1));
      const head = t.querySelectorAll('thead th');
      head[head.length - 1].insertAdjacentHTML('beforebegin', '<th scope="col">OT2</th>');
      t.querySelectorAll('tbody tr').forEach((tr, i) => {
        tr.querySelector('th span').firstChild.textContent = ['Timberwolves', 'Trail Blazers'][i];
        tr.querySelector('td.total').insertAdjacentHTML('beforebegin', '<td>12</td>');
        tr.querySelector('td.total b').textContent = ['128', '131'][i];
      });
    }
    const bad = [];
    for (const c of document.querySelectorAll('.cards .card')) {
      const box = c.getBoundingClientRect();
      for (const wrap of c.querySelectorAll('.ls-wrap')) if (wrap.scrollWidth > wrap.clientWidth + 1) bad.push('scroll ' + c.dataset.game);
      for (const el of c.querySelectorAll('.ls th, .ls td, .ls b')) {
        const r = el.getBoundingClientRect();
        if (r.width && (r.right > box.right + 0.5 || r.left < box.left - 0.5)) bad.push('edge ' + el.textContent.trim());
      }
      for (const name of c.querySelectorAll('.ls th[scope="row"] span')) if (name.scrollWidth > name.clientWidth + 1) bad.push('name ' + name.textContent);
    }
    return { cards: document.querySelectorAll('.cards .card').length, bad };
  });
}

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
  const open = async (page, url) => { await page.goto(url, { waitUntil: 'networkidle' }); await page.locator('.cards .card').first().waitFor(); };
  try {
    for (const width of [1440, 390]) for (const theme of ['light', 'dark']) {
      const ctx = await browser.newContext({ viewport: { width, height: 900 } });
      const page = await ctx.newPage();
      const errors = [];
      page.on('pageerror', e => errors.push(e.message));
      await page.clock.setFixedTime(CLOCK);
      const day = DAY('2026-11-28') + '&theme=' + theme;

      // Missing standings (404): team numbers only, no STREAK WATCH, no standings, no streak cover line.
      await page.route('**/data/nba-standings.json', r => r.fulfill({ status: 404, body: '' }));
      await open(page, plainBase + day);
      const finals = await page.locator('.cards .card.is-final').count();
      assert.ok(finals >= 3, 'the 2026-11-28 board has finals');
      assert.deepEqual(await page.locator('.side-block h2').allTextContents(), ["Today's team numbers"]);
      assert.equal(await page.locator('.cl-streak').count(), 0);
      assert.equal(await page.locator('.cover-lines li').count(), Math.min(3, finals - 1)); // finals other than the featured game
      // A record appears exactly where the official box carries one.
      for (const card of await page.locator('.cards .card.is-final').all()) {
        const id = await card.getAttribute('data-game');
        assert.equal(await card.locator('.rec').count(), F.record(gameBoxes[id], 'away') ? 2 : 0, id);
      }
      assert.equal(await page.getByText(/verified|win prob|%.*win/i).count(), 0);
      // `conferences: null` also hides both blocks.
      await page.unroute('**/data/nba-standings.json');
      await page.route('**/data/nba-standings.json', r => r.fulfill({ contentType: 'application/json',
        body: JSON.stringify({ ...standingsFixture, conferences: null }) }));
      await open(page, plainBase + day);
      assert.deepEqual(await page.locator('.side-block h2').allTextContents(), ["Today's team numbers"]);
      // A day without finals and without standings: no side rail at all.
      await page.unroute('**/data/nba-standings.json');
      await page.route('**/data/nba-standings.json', r => r.fulfill({ status: 404, body: '' }));
      await open(page, plainBase + DAY('2026-12-20') + '&theme=' + theme);
      assert.equal(await page.locator('aside.side').count(), 0);
      assert.equal(await page.locator('.cover-lines').count(), 0);
      await page.unroute('**/data/nba-standings.json');

      // Whatever standings this build really ships (none standalone, DATA's file when merged).
      await open(page, plainBase + day);
      if (realStandings) {
        await page.locator('#side-standings').waitFor();
        const rows = Object.values(realStandings.conferences).reduce((n, conf) => n + F.shownRows(conf, realStandings.officialSeeds).length, 0);
        assert.equal(await page.locator('.standings tbody tr').count(), rows);
        assert.equal(await page.locator('#side-streaks').count(), F.streakWatch(realStandings).length ? 1 : 0);
        assert.equal(await page.locator('.cl-streak').count(), F.streakWatch(realStandings).length ? 1 : 0);
      } else {
        assert.deepEqual(await page.locator('.side-block h2').allTextContents(), ["Today's team numbers"]);
      }
      assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true);

      // Fixture build: all three blocks, records, venue, 12 stat rows.
      await open(page, fxBase + day);
      await page.waitForFunction(() => document.querySelectorAll('.side-block').length === 3);
      assert.deepEqual(await page.locator('.side-block h2').allTextContents(), ["Today's team numbers", 'STREAK WATCH', 'Standings']);
      assert.equal(await page.locator('.standings').count(), 2);
      assert.equal(await page.locator('.standings tbody tr').count(), 12);
      assert.deepEqual(await page.locator('#side-streaks ~ ul b').allTextContents(), ['L6', 'W5', 'W4', 'W3']);
      assert.equal(await page.locator('.cover-lines li').count(), 3);
      assert.equal(await page.locator('.cl-streak .cl-head').innerText(), 'Bucks: 6 straight losses');
      assert.equal(await page.locator('.cards [data-game="0022600064"] .rec').count(), 2);
      assert.match(await page.locator('.cards [data-game="0022600064"] .card-meta').innerText(), /Madison Square Garden/);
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
      // A game without the extra fields renders exactly the rows its box carries.
      await page.goto(fxBase + 'reader-v3.html?lang=en&schedule=0022600071&game=0022600071&theme=' + theme);
      await page.locator('.match-box').waitFor();
      assert.equal(await page.locator('.match-box tbody tr').count(), 5 + F.countRows(gameBoxes['0022600071']).length);

      // A table rebuilt from official finals: tied teams show as tied (en and zh), the source link names ESPN.
      const tied = basisFixture(); tied.conferences.East[0] = { ...tied.conferences.East[0], streak: { type: 'W', count: 9 } };
      await page.route('**/data/nba-standings.json', r => r.fulfill({ contentType: 'application/json', body: JSON.stringify(tied) }));
      await open(page, plainBase + day);
      await page.locator('#side-standings').waitFor();
      assert.deepEqual(await page.locator('.standings').first().locator('tbody td:first-child').allTextContents(), ['1', 'T-2', 'T-2', 'T-4', 'T-4', '6']);
      assert.equal(await page.locator('.standings').first().locator('tbody td[title]').count(), 4);
      assert.deepEqual(await page.locator('.side-note .source').allTextContents(), ['ESPN standings ↗', 'ESPN standings ↗']);
      assert.equal(await page.getByText('NBA standings').count(), 0);
      assert.match(await page.locator('.cl-streak .cl-deck').innerText(), /16-4 · East No\. 1 · standings as of 28 Nov 12:31$/);
      tied.conferences.East[1].streak = { type: 'W', count: 12 };
      await page.unroute('**/data/nba-standings.json');
      await page.route('**/data/nba-standings.json', r => r.fulfill({ contentType: 'application/json', body: JSON.stringify(tied) }));
      await open(page, plainBase + day);
      await page.locator('.cl-streak').waitFor();
      assert.match(await page.locator('.cl-streak .cl-deck').innerText(), /12-6 · East T-2 · standings as of 28 Nov 12:31$/);
      await open(page, plainBase + day.replace('lang=en', 'lang=zh'));
      await page.locator('#side-standings').waitFor();
      assert.deepEqual(await page.locator('.standings').first().locator('tbody td:first-child').allTextContents(), ['1', '並2', '並2', '並4', '並4', '6']);
      assert.match(await page.locator('.cl-streak .cl-deck').innerText(), /12-6，東區並列第 2・戰績截至 /);
      assert.match(await page.locator('.side-note .source').first().innerText(), /^ESPN 戰績/);
      await page.unroute('**/data/nba-standings.json');
      assert.deepEqual(errors, []);

      // Daily: Reader V3 layout (nav, score strip, footer), Daily active, no old topbar, no verification
      // wording, reader language for the page chrome, the shipped report with every one of its finals.
      for (const base of [plainBase, fxBase]) {
        const dailyIndex = await (await fetch(base + 'data/daily/index.json')).json();
        const latest = dailyIndex.latest && await (await fetch(base + 'data/daily/' + dailyIndex.latest + '.json')).json();
        await page.goto(base + 'daily.html?lang=zh&theme=' + theme);
        await page.locator('header.nav').waitFor();
        await page.locator('#daily-root h1').waitFor();
        assert.equal(await page.locator('.topbar').count(), 0);
        assert.deepEqual(await page.locator('header.nav nav a').allTextContents(), dailyIndex.days.length ? ['今日', '賽程', '日報', '檢討'] : ['今日', '賽程', '檢討']);
        // With no report Daily leaves its own nav (nothing is marked current); otherwise Daily is current.
        if (dailyIndex.days.length) assert.equal(await page.locator('header.nav nav a[aria-current="page"]').innerText(), '日報');
        else assert.equal(await page.locator('header.nav nav a[aria-current="page"]').count(), 0);
        assert.equal(await page.locator('footer .foot-inner').count(), 1);
        if (latest) {
          assert.match(await page.locator('#daily-root h1').innerText(), /^日報 · \d{1,2}月\d{1,2}日$/);
          assert.equal(await page.locator('.rail .chip:not([data-rail-clone])').count(), latest.finals.length);
          assert.deepEqual(await page.locator('.daily ul').first().locator('.score').allTextContents(), latest.finals.map(g => g.awayScore + '–' + g.homeScore));
          assert.equal(await page.locator('.daily mo-team-logo, .rail mo-team-logo').count(), 0);
          for (const href of await page.locator('.rail .chip:not([data-rail-clone])').evaluateAll(as => as.map(a => a.getAttribute('href'))))
            assert.match(href, /^reader-v3\.html\?.*game=\d{10}/);
        }
        assert.equal(await page.evaluate(() => document.documentElement.lang), 'zh-Hant');
        assert.equal(await page.getByText(/verif|confirmed|Almanac|Soccer|zoom/i).count(), 0);
        assert.doesNotMatch(await page.locator('meta[name="description"]').getAttribute('content'), /verif/i);
        assert.equal(await page.evaluate(() => document.documentElement.dataset.theme), theme);
        assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true);
      }
      assert.deepEqual(errors, []);
      await ctx.close();
    }

    // Standings arriving late replace only the rail and cover lines; focus stays put.
    {
      const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 } });
      const page = await ctx.newPage();
      await page.clock.setFixedTime(CLOCK);
      let release;
      const held = new Promise(r => { release = r; });
      await page.route('**/data/nba-standings.json', async r => { await held; await r.fulfill({ contentType: 'application/json', body: JSON.stringify(standingsFixture) }); });
      await page.goto(plainBase + DAY('2026-11-28'));
      await page.locator('.cards .card.is-final').first().waitFor();
      await page.waitForLoadState('networkidle').catch(() => {});
      const schedule = page.locator('header.nav nav a', { hasText: 'Schedule' });
      await schedule.focus();
      const marker = await page.evaluate(() => { document.activeElement.dataset.probe = '1'; return document.activeElement.textContent; });
      assert.equal(marker, 'Schedule');
      release();
      await page.locator('#side-standings').waitFor();
      await page.locator('.cl-streak').waitFor();
      assert.equal(await page.evaluate(() => document.activeElement?.dataset.probe), '1');
      await ctx.close();
    }

    // A focused cover link that late standings push out of the cover list hands
    // focus to the same game's board card, never to BODY.
    {
      const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 } });
      const page = await ctx.newPage();
      await page.clock.setFixedTime(CLOCK);
      let release;
      const held = new Promise(r => { release = r; });
      await page.route('**/data/nba-standings.json', async r => { await held; await r.fulfill({ contentType: 'application/json', body: JSON.stringify(standingsFixture) }); });
      await page.goto(plainBase + DAY('2026-11-28'));
      await page.locator('.cards .card.is-final').first().waitFor();
      await page.waitForLoadState('networkidle').catch(() => {});
      // With four or more finals (DATA's #57 boxes) the list is full and the third
      // link is displaced; the standalone tree has three finals, so its last
      // link stays in the list and must simply keep focus.
      const links = page.locator('.cover-lines li a');
      const full = (await links.count()) === 3;
      const target = full ? links.nth(2) : links.last();
      const href = await target.getAttribute('href');
      await target.focus();
      release();
      await page.locator('.cl-streak').waitFor();
      const active = await page.evaluate(() => ({ tag: document.activeElement.tagName, href: document.activeElement.getAttribute('href'),
        game: document.activeElement.closest('.card')?.dataset.game || null }));
      assert.notEqual(active.tag, 'BODY');
      if (full) {
        assert.equal(await page.locator('.cover-lines a[href="' + href + '"]').count(), 0);
        assert.deepEqual(active, { tag: 'BUTTON', href: null, game: new URL(href, page.url()).searchParams.get('game') });
      } else {
        assert.deepEqual(active, { tag: 'A', href, game: null });
      }
      await ctx.close();
    }

    // No card clips a total, period or name, with a synthetic two-overtime, long-name card.
    for (const width of [1920, 1440, 1400, 1280, 1024, 390, 320]) for (const lang of ['en', 'zh']) {
      const ctx = await browser.newContext({ viewport: { width, height: 900 } });
      const page = await ctx.newPage();
      await page.clock.setFixedTime(CLOCK);
      await open(page, plainBase + 'index.html?lang=' + lang + '&date=2026-11-28');
      await page.locator('.cards .card.is-final').first().waitFor();
      const result = await cardOverflow(page);
      assert.ok(result.cards >= 3);
      assert.deepEqual(result.bad, [], width + ' ' + lang);
      assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true);
      await ctx.close();
    }
  } finally {
    await browser.close();
    servers.forEach(s => s.close());
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
