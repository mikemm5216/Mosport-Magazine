/* Magazine's four articles for one game: MOSPORT overall + the desks MOSPORT delivered, before the game
 * (analysis) and after it (review). Input: one `mosport-media/game-package@1` view (magazine-game-package.js).
 *
 * Fixed sentences only (recorded as Elon's proposal, 2026-12-03): every sentence is a template whose blanks are
 * fields of the package, listed in `bindings`. Nothing is fetched, calculated, compared or inferred here:
 * no winner, no margin, no HIT / MISS. An item the package lists as missing is reported as missing
 * (`state: 'MISSING'` or a `missing` entry on the article); no sentence is written around the gap.
 * The text and its version (`TEMPLATE`) belong to Magazine. No AI and no schedule is involved.
 *
 * A desk's name follows the feature MOSPORT delivered for that seat in this game. A feature without a
 * known Magazine desk is reported as missing; it is not given a name here.
 */
'use strict';
const { forbiddenHits } = require('./daily-social-d.js');

const SCHEMA = 'mosport-media/four-articles@1';
const TEMPLATE = 'magazine-fixed-sentences@1';
const DESKS = Object.freeze({
  SEASON_WIN_RATIO: { id: 'desk.season-record', en: 'Record Desk', zh: '戰績觀察室' },
  'chart.turnovers': { id: 'desk.turnovers', en: 'Turnover Desk', zh: '球權保管室' },
  'chart.pointsSecondChance': { id: 'desk.second-chance', en: 'Second-Chance Desk', zh: '二波編輯台' }
});
const MAIN = { id: 'mosport.main', en: 'MOSPORT', zh: 'MOSPORT 總評' };

const reasonOf = (pkg, item) => (pkg.missing.find(m => m.item === item) || {}).reason || null;
const sentence = (id, en, zh, bindings) => ({ id, en, zh, bindings });

function deskLines(pkg, d, i) {
  const at = 'desks.' + i + '.';
  if (d.unit !== 'WIN_LOSS_RECORD') return null;   // the only unit MOSPORT has published
  return [
    sentence('away-record', `${pkg.away}: ${d.awayValue.wins} wins, ${d.awayValue.losses} losses.`, `${pkg.away}：${d.awayValue.wins} 勝 ${d.awayValue.losses} 敗。`,
      ['away', at + 'awayValue.wins', at + 'awayValue.losses']),
    sentence('home-record', `${pkg.home}: ${d.homeValue.wins} wins, ${d.homeValue.losses} losses.`, `${pkg.home}：${d.homeValue.wins} 勝 ${d.homeValue.losses} 敗。`,
      ['home', at + 'homeValue.wins', at + 'homeValue.losses'])
  ];
}

function article(slot, kind, body) {
  return { slot: slot.id, name: { en: slot.en, zh: slot.zh }, kind, sentences: [], missing: [], ...body };
}

/** One article per voice. `kind`: 'pregame' (analysis) or 'postgame' (review). */
function write(pkg, kind) {
  if (!pkg || pkg.schema !== 'mosport-media/game-package@1' || !['pregame', 'postgame'].includes(kind)) throw new Error('FOUR_ARTICLES_INPUT');
  const out = [];
  const final = kind === 'postgame' && pkg.result
    ? sentence('final', `Final: ${pkg.away} ${pkg.result.awayScore}, ${pkg.home} ${pkg.result.homeScore}.`, `終場：${pkg.away} ${pkg.result.awayScore}，${pkg.home} ${pkg.result.homeScore}。`,
      ['away', 'result.awayScore', 'home', 'result.homeScore'])
    : null;

  // MOSPORT overall: stands on the official pick of an issued World result. Without it there is no overall article.
  const pick = pkg.world && pkg.world.pick;
  if (!pick) out.push(article(MAIN, kind, { state: 'MISSING', missing: [{ item: 'world.pick', reason: reasonOf(pkg, 'world.pick') || reasonOf(pkg, 'world') }] }));
  else {
    const a = article(MAIN, kind, { state: 'WRITTEN' });
    a.sentences.push(sentence('pick', `MOSPORT picks ${pick}.`, `Mosport 選 ${pick}。`, ['world.pick']));
    if (kind === 'postgame') finish(a, pkg, final, 'settlement.overall', pkg.settlement && pkg.settlement.overall);
    out.push(a);
  }

  pkg.desks.forEach((d, i) => {
    const slot = DESKS[d.featureId];
    if (!slot) { out.push(article({ id: 'desk.seat-' + d.seat, en: 'Seat ' + d.seat, zh: '第 ' + d.seat + ' 席' }, kind, { state: 'MISSING', missing: [{ item: 'desk.' + d.seat, reason: 'NO_MAGAZINE_DESK_FOR_FEATURE' }] })); return; }
    if (d.state !== 'ELIGIBLE') { out.push(article(slot, kind, { state: 'MISSING', missing: [{ item: 'desk.' + d.seat, reason: d.reason }] })); return; }
    const lines = deskLines(pkg, d, i);
    if (!lines) { out.push(article(slot, kind, { state: 'MISSING', missing: [{ item: 'desk.' + d.seat, reason: 'NO_TEMPLATE_FOR_UNIT' }] })); return; }
    const a = article(slot, kind, { state: 'WRITTEN' });
    a.sentences.push(...lines, sentence('pick', `${slot.en} takes ${d.pick}.`, `${slot.zh}選 ${d.pick}。`, ['desks.' + i + '.pick']));
    if (kind === 'postgame') finish(a, pkg, final, 'settlement.desk.' + d.seat, pkg.settlement && pkg.settlement.desks && pkg.settlement.desks[d.seat]);
    out.push(a);
  });

  for (const a of out) for (const s of a.sentences) if (forbiddenHits(s.en + ' ' + s.zh).length) throw new Error('FOUR_ARTICLES_FORBIDDEN_WORDING: ' + a.slot + ' ' + s.id);
  return { schema: SCHEMA, template: TEMPLATE, ...(pkg.mode === 'DEMO' ? { mode: 'DEMO' } : {}), nbaGameId: pkg.nbaGameId, kind, articles: out };
}

/* A review adds the official final and MOSPORT's settlement to the same voice. Either one missing is listed. */
function finish(a, pkg, final, item, settled) {
  if (final) a.sentences.push(final); else a.missing.push({ item: 'result', reason: reasonOf(pkg, 'result') });
  if (['HIT', 'MISS', 'ABSTAIN'].includes(settled)) {
    const words = { HIT: ['Hit.', '命中。'], MISS: ['Miss.', '未命中。'], ABSTAIN: ['No pick was settled.', '本場未結算選邊。'] }[settled];
    a.sentences.push(sentence('settlement', words[0], words[1], [item]));
  } else a.missing.push({ item, reason: reasonOf(pkg, item) || 'NO_MOSPORT_SETTLEMENT_RECORD' });
  if (a.missing.length) a.state = 'PARTIAL';
}

module.exports = { SCHEMA, TEMPLATE, DESKS, write };
