/* Magazine's four articles for one game: MOSPORT overall + the desks MOSPORT delivered, before the game
 * (analysis) and after it (review). Input: one `mosport-media/game-package@1` view (magazine-game-package.js).
 *
 * Fixed sentences only (recorded as Elon's proposal, 2026-12-03, pending the Founder's decision): every sentence
 * is a template whose blanks are fields of the package, listed in `bindings`. Nothing is fetched, calculated,
 * compared or inferred here: no winner, no margin, no HIT / MISS of its own. An item the package lists as missing
 * is reported as missing (`state: 'MISSING'` or a `missing` entry on the article); no sentence is written around
 * the gap. The text and its version (`TEMPLATE`) belong to Magazine. No AI and no schedule is involved.
 *
 * A desk speaks as the channel the reader page already shows for that feature, with the feature label the reader
 * page already shows (site/js/pages/research-board.js FEATURES / CHANNELS, the approved on-screen names). A feature
 * without an approved card there is reported as missing here too: this file introduces no on-screen name.
 */
'use strict';
const { forbiddenHits, nick } = require('./daily-social-d.js');
const Board = require('../site/js/pages/research-board.js');

const SCHEMA = 'mosport-media/four-articles@1';
const TEMPLATE = 'magazine-fixed-sentences@2';
const MAIN = { id: 'mosport.main', en: 'MOSPORT', zh: 'MOSPORT 總評' };
const OUTCOME = { HIT: ['Hit.', '命中。'], MISS: ['Miss.', '未命中。'], ABSTAIN: ['No pick was settled.', '本場未結算選邊。'] };

const reasonOf = (pkg, ...items) => { for (const item of items) { const m = pkg.missing.find(x => x.item === item); if (m) return m.reason; } return null; };
const sentence = (id, en, zh, bindings) => ({ id, en, zh, bindings });
const name = code => ({ en: nick(code, 'en'), zh: nick(code, 'zh-TW') });

/** The approved channel and label for a delivered feature, or null. */
function voice(d) {
  const f = Object.hasOwn(Board.FEATURES, d.featureId) ? Board.FEATURES[d.featureId] : null;
  if (!f) return null;
  const ch = Board.CHANNELS[f.channel];
  return { id: 'desk.seat-' + d.seat, channel: f.channel, en: ch.name[0], zh: ch.name[1], label: { en: f.label[0], zh: f.label[1] } };
}

/** The values sentence for a unit MOSPORT has published, or null when Magazine has no sentence for it. */
function valueLine(pkg, d, i, v) {
  const at = 'desks.' + i + '.', away = name(pkg.away), home = name(pkg.home);
  if (d.unit === 'WIN_LOSS_RECORD') {
    const a = d.awayValue, h = d.homeValue;
    return sentence('values', `${v.label.en}: ${away.en} ${a.wins}–${a.losses}, ${home.en} ${h.wins}–${h.losses}.`,
      `${v.label.zh}：${away.zh} ${a.wins} 勝 ${a.losses} 敗，${home.zh} ${h.wins} 勝 ${h.losses} 敗。`,
      ['away', at + 'awayValue.wins', at + 'awayValue.losses', 'home', at + 'homeValue.wins', at + 'homeValue.losses']);
  }
  if (d.unit === 'PER_GAME_SEASON_AVERAGE' && d.displayPrecision === 1) {
    // MOSPORT's number at MOSPORT's precision. Nothing is rounded beyond it, averaged or converted.
    const a = d.awayValue.toFixed(1), h = d.homeValue.toFixed(1);
    return sentence('values', `${v.label.en}: ${away.en} ${a}, ${home.en} ${h}.`, `${v.label.zh}：${away.zh} ${a}，${home.zh} ${h}。`,
      ['away', at + 'awayValue', 'home', at + 'homeValue']);
  }
  return null;   // SEASON_MADE_OVER_ATTEMPTED: how a shooting fraction is shown to readers is not decided yet
}

function article(slot, kind, body) {
  return { slot: slot.id, name: { en: slot.en, zh: slot.zh }, kind, sentences: [], missing: [], ...body };
}

/** One article per voice. `kind`: 'pregame' (analysis) or 'postgame' (review). */
function write(pkg, kind) {
  if (!pkg || pkg.schema !== 'mosport-media/game-package@1' || !['pregame', 'postgame'].includes(kind)) throw new Error('FOUR_ARTICLES_INPUT');
  const out = [];
  const final = kind === 'postgame' && pkg.result
    ? sentence('final', `Final: ${name(pkg.away).en} ${pkg.result.awayScore}, ${name(pkg.home).en} ${pkg.result.homeScore}.`,
      `終場：${name(pkg.away).zh} ${pkg.result.awayScore}，${name(pkg.home).zh} ${pkg.result.homeScore}。`,
      ['away', 'result.awayScore', 'home', 'result.homeScore'])
    : null;

  // MOSPORT overall: stands on the official pick of an issued World result. Without it there is no overall article.
  const pick = pkg.world && pkg.world.pick;
  if (!pick) out.push(article(MAIN, kind, { state: 'MISSING', missing: [{ item: 'official.pick', reason: reasonOf(pkg, 'official.pick') || 'OFFICIAL_PICK_ABSENT' }] }));
  else {
    const a = article(MAIN, kind, { state: 'WRITTEN' });
    a.sentences.push(sentence('pick', `Mosport picks the ${name(pick).en}.`, `Mosport 選${name(pick).zh}。`, ['world.pick']));
    if (kind === 'postgame') finish(a, pkg, final, pkg.settlement && pkg.settlement.overall, 'settlement.overall', 'settlement.official');
    out.push(a);
  }

  if (!pkg.desks.length) {
    // MOSPORT delivered no desks for this game: one entry says so, with MOSPORT's reason.
    out.push(article({ id: 'desks', en: 'Desks', zh: '三席' }, kind, { state: 'MISSING', missing: [{ item: 'analysis.desks', reason: reasonOf(pkg, 'analysis.desks') || 'DESKS_ABSENT' }] }));
  }
  pkg.desks.forEach((d, i) => {
    const seat = { id: 'desk.seat-' + d.seat, en: 'Seat ' + d.seat, zh: '第 ' + d.seat + ' 席' };
    if (d.state !== 'ELIGIBLE') { out.push(article(seat, kind, { state: 'MISSING', missing: [{ item: 'analysis.desk-' + d.seat, reason: d.reason }] })); return; }
    const v = voice(d);
    if (!v) { out.push(article(seat, kind, { state: 'MISSING', missing: [{ item: 'analysis.desk-' + d.seat, reason: 'NO_APPROVED_CARD' }] })); return; }
    const values = valueLine(pkg, d, i, v);
    if (!values) { out.push(article(v, kind, { state: 'MISSING', missing: [{ item: 'analysis.desk-' + d.seat, reason: 'NO_TEMPLATE_FOR_UNIT' }] })); return; }
    const a = article(v, kind, { state: 'WRITTEN', featureId: d.featureId });
    a.sentences.push(values, sentence('pick', `${v.en} picks the ${name(d.pick).en}.`, `${v.zh} 選${name(d.pick).zh}。`, ['desks.' + i + '.pick']));
    if (kind === 'postgame') finish(a, pkg, final, pkg.settlement && pkg.settlement.desks[d.seat], 'settlement.desks.' + d.seat, 'settlement.desk-' + d.seat);
    out.push(a);
  });

  for (const a of out) for (const s of a.sentences) if (forbiddenHits(s.en + ' ' + s.zh).length) throw new Error('FOUR_ARTICLES_FORBIDDEN_WORDING: ' + a.slot + ' ' + s.id);
  return { schema: SCHEMA, template: TEMPLATE, ...(pkg.mode === 'DEMO' ? { mode: 'DEMO' } : {}), ...(pkg.preview ? { preview: true } : {}),
    nbaGameId: pkg.nbaGameId, kind, articles: out };
}

/* A review adds the official final and MOSPORT's settlement to the same voice. Either one missing is listed. */
function finish(a, pkg, final, settled, binding, item) {
  if (final) a.sentences.push(final); else a.missing.push({ item: 'result', reason: reasonOf(pkg, 'result') || 'RESULT_ABSENT' });
  if (Object.hasOwn(OUTCOME, settled || '')) a.sentences.push(sentence('settlement', OUTCOME[settled][0], OUTCOME[settled][1], [binding]));
  else a.missing.push({ item, reason: reasonOf(pkg, item, 'settlement') || 'SETTLEMENT_ABSENT' });
  if (a.missing.length) a.state = 'PARTIAL';
}

module.exports = { SCHEMA, TEMPLATE, write, voice };
