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

test('social card: the result prints under the caption rule; otherwise nothing is claimed', () => {
  const final = allowCheck => ({ gameId: ID, away: 'PHI', home: 'ATL', status: 'FINAL', score: { away: 101, home: 110 }, allowCheck });
  const entry = { pick: 'ATL', postgame: true, checkStatus: 'HIT' };
  const ok = card(entry, final(true));
  assert.match(ok.summary, /Mosport: Hawks · .*Hit/);
  assert.equal(ok.hasCheck, true);
  // Box does not match, no published review, or a status that is not HIT/MISS: the pick stays, no result.
  for (const [e, allow] of [[entry, false], [{ ...entry, postgame: false }, true], [{ ...entry, checkStatus: 'NO_PREGAME_PREDICTION' }, true]]) {
    const r = card(e, final(allow));
    assert.match(r.summary, /Mosport: Hawks/);
    assert.doesNotMatch(r.summary, /Hit|Miss|No pregame/);
    assert.equal(r.hasCheck, false);
  }
  // No pick: never a result, and never counted as checked (the card then prints its fixed "unavailable" line).
  const none = card({ abstained: true, postgame: true, checkStatus: 'ABSTAIN' }, final(true));
  assert.equal(none.summary, '');
  assert.equal(none.hasPick, false);
  assert.equal(none.hasCheck, false);
  // Reader pages do not set allowCheck and keep their existing behaviour.
  const reader = card(entry, { ...final(undefined) });
  assert.match(reader.summary, /Hit/);
});

test('social card markup never prints a check status as the missing-pick line', () => {
  const src = fs.readFileSync(path.join(__dirname, '../../site/js/pages/reader-v3.js'), 'utf8');
  const branch = src.slice(src.indexOf('(social ? ((!hasPick'), src.indexOf("'</div></article>' : '<button class=\"card-toggle\""));
  assert.match(branch, /final \? 'Pick result unavailable' : 'Pregame pick unavailable'/);
  assert.doesNotMatch(branch, /pickStatus|Abstain|棄權/);
});
