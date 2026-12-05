/* Social card (reader components): what prints for a pick and its result. No browser: the card model
   (scripts/render-reader-social-card.js) and the card's pick line (site/js/pages/analysis-view.js listCard). */
'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const { cardModel } = require('../../scripts/render-reader-social-card.js');

const ID = '0022609999', TIP = '2026-12-05T00:00:00Z';
const column = final => ({ column: final ? 'results' : 'schedule', title: 't', taipeiDate: '2026-12-05', leagueDay: '2026-12-04',
  card: { items: [{ nbaGameId: ID, away: 'PHI', home: 'ATL', tipoff: TIP, ...(final ? { awayScore: 101, homeScore: 110 } : {}) }] } });
const config = box => ({ editions: [{ id: ID, tipoff: TIP, away: 'PHI', home: 'ATL' }], seasonEditions: [], gameBoxes: box ? { [ID]: box } : {} });
const box = (away, home) => ({ away: { team: 'PHI', periods: away }, home: { team: 'ATL', periods: home } });

function view(index) {
  const root = { MOSPORT_CONFIG: { publicAnalysis: index } };
  vm.runInNewContext(fs.readFileSync(path.join(__dirname, '../../site/js/pages/analysis-view.js'), 'utf8'), { window: root });
  return root.MOSPORT_ANALYSIS_VIEW;
}
const c = { lang: 'en', esc: s => String(s), teamName: code => ({ PHI: '76ers', ATL: 'Hawks' })[code], T: k => k };
const card = (entry, game) => view({ [ID]: entry }).listCard(c, game, game.status === 'FINAL');

test('card model: HIT/MISS is allowed only when the published box adds up to the official final', () => {
  const allow = b => cardModel(column(true), config(b)).games[0].g.allowCheck;
  assert.equal(allow(box([25, 25, 25, 26], [30, 30, 25, 25])), true);
  assert.equal(allow(box([25, 25, 25, 27], [30, 30, 25, 25])), false);   // box says 102, the official final says 101
  assert.equal(allow({ away: { team: 'ATL', periods: [30, 30, 25, 25] }, home: { team: 'PHI', periods: [25, 25, 25, 26] } }), false);
  assert.equal(allow(undefined), false);
  assert.equal(cardModel(column(false), config()).games[0].g.allowCheck, false);
});

test('card model: no engine pick exists, so every social card is built without a pick slot', () => {
  for (const final of [true, false])
    assert.equal(cardModel(column(final), config(final ? box([25, 25, 25, 26], [30, 30, 25, 25]) : undefined)).games[0].g.allowPick, false);
});

test('social card: engine NOT_ISSUED prints no pick and no HIT/MISS, whatever the published researchPrediction says', () => {
  const final = extra => ({ gameId: ID, away: 'PHI', home: 'ATL', status: 'FINAL', score: { away: 101, home: 110 }, ...extra });
  const entry = { pick: 'ATL', postgame: true, checkStatus: 'HIT' };
  // The card as built today: the published analysis has a pick and a HIT, the box matches, and still nothing prints.
  const built = cardModel(column(true), config(box([25, 25, 25, 26], [30, 30, 25, 25]))).games[0].g;
  for (const e of [entry, { ...entry, checkStatus: 'MISS' }, { abstained: true, postgame: true, checkStatus: 'ABSTAIN' }, { pick: 'PHI', pregame: true }]) {
    for (const lang of ['en', 'zh']) {
      const r = view({ [ID]: e }).listCard({ ...c, lang }, built, true);
      assert.equal(r.summary, '');
      assert.deepEqual([r.hasPick, r.hasCheck], [false, false]);
      assert.doesNotMatch(r.summary + r.analysis, /Mosport|Hit|Miss|命中/);
    }
  }
  const upcoming = cardModel(column(false), config()).games[0].g;
  assert.equal(card({ pick: 'ATL', pregame: true }, upcoming).summary, '');
  // The gates themselves: with a pick allowed, a result still needs the matching box, a published review and HIT/MISS.
  const ok = card(entry, final({ allowPick: true, allowCheck: true }));
  assert.match(ok.summary, /Mosport: Hawks · .*Hit/);
  for (const [e, allowCheck] of [[entry, false], [{ ...entry, postgame: false }, true], [{ ...entry, checkStatus: 'NO_PREGAME_PREDICTION' }, true]]) {
    const r = card(e, final({ allowPick: true, allowCheck }));
    assert.match(r.summary, /Mosport: Hawks/);
    assert.doesNotMatch(r.summary, /Hit|Miss|No pregame/);
    assert.equal(r.hasCheck, false);
  }
  // Reader pages set neither flag and keep their existing behaviour (out of this change's scope).
  assert.match(card(entry, final({})).summary, /Mosport: Hawks · .*Hit/);
});

test('social card markup never prints a check status as the missing-pick line', () => {
  const src = fs.readFileSync(path.join(__dirname, '../../site/js/pages/reader-v3.js'), 'utf8');
  const branch = src.slice(src.indexOf('(social ? ((g.allowPick'), src.indexOf("'</div></article>' : '<button class=\"card-toggle\""));
  assert.match(branch, /final \? 'Pick result unavailable' : 'Pregame pick unavailable'/);
  assert.doesNotMatch(branch, /pickStatus|Abstain|棄權/);
  // ...and the whole pick slot is skipped when the card model says there is no engine pick to show.
  assert.match(branch, /^\(social \? \(\(g\.allowPick !== false && \(!hasPick \|\| \(final && !hasCheck\)\)\) \?/);
});

test('social card layout: boxes keep their content height and the group is centred, for 2 to 11 games', async () => {
  const Social = require('../../scripts/daily-social-columns.js');
  const daily = name => JSON.parse(fs.readFileSync(path.join(__dirname, '../../site/data/daily', name + '.json'), 'utf8'));
  const render = async report => { const plan = Social.planColumns(report); return Social.renderImages(plan); };
  const seen = {};
  // Real published reports: 2 and 3 games (12/3), 7 and 10 (11/29, with editorial lines), 8 and 11 (12/1).
  for (const name of ['2026-12-03', '2026-11-29', '2026-12-01']) {
    const imgs = await render(daily(name));
    for (const [column, img] of Object.entries(imgs)) {
      const n = img.rows, where = name + ' ' + column + ' (' + n + ' games, ' + img.layout + ')';
      seen[n] = img.layout;
      assert.deepEqual([img.width, img.height, img.layoutScale], [1080, 1350, 1], where);
      assert.equal(img.boxHeights.length, n, where);
      // Not stretched: no box is taller than a third of the board even on a two-game day, where filling
      // the canvas would make each box about 400px tall.
      assert.ok(Math.max(...img.boxHeights) <= 260, where + ' tallest box ' + Math.max(...img.boxHeights));
      // The group is centred between the heading and the end of the board (the heading's own margin aside).
      assert.ok(Math.abs(img.space[0] - img.space[1]) <= 40, where + ' space ' + img.space);
      assert.ok(img.space[0] >= 0 && img.space[1] >= 0, where);
    }
  }
  // The arrangement follows the number of games; 7 games with editorial lines do not fit two columns and
  // move to three, rather than being scaled or cut.
  assert.deepEqual(seen, { 2: 'rows-l', 3: 'rows-l', 7: 'cols-3', 8: 'cols-2', 10: 'cols-3', 11: 'cols-3' });
});
