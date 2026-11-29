'use strict';

const { isDeepStrictEqual } = require('node:util');

const PREGAME_MARGIN_MS = 10 * 60 * 1000;
const AUTHORITY = 'https://github.com/mikemm5216/Mosport-Magazine/issues/50#issuecomment-7253143563';
const SIDES = ['away', 'home'];
const dayET = new Intl.DateTimeFormat('en-CA', { timeZone: 'America/New_York' });
const count = n => Number.isSafeInteger(n) && n >= 0;
const source = (label, { url, observedAt }) => ({ label, url, observedAt });
const record = (wins, losses) => count(wins) && count(losses) && wins <= 1000 && losses <= 1000 ? { wins, losses } : null;

function parseRecord(summary) {
  const parts = typeof summary === 'string' && /^(\d{1,4})-(\d{1,4})$/.exec(summary);
  return parts ? record(Number(parts[1]), Number(parts[2])) : null;
}

// NBA #177, docs/operations/NBA-RESEARCH-PICK.md:5 and
// src/serving/researchForecast.ts:67-102, 409-417. Compare integer cross-products.
function research(game, nba, espn, lockedAt, evidence) {
  const inputs = {};
  let conflict = false;
  for (const side of SIDES) {
    const team = nba[side + 'Team'];
    const official = record(team?.teamWins, team?.teamLosses);
    const totals = espn?.[side + 'Records']?.filter(r => r.name === 'overall' && r.type === 'total') || [];
    const secondary = parseRecord(totals[0]?.summary);
    const agrees = official && secondary && isDeepStrictEqual(official, secondary);
    conflict ||= totals.length > 1 || !!(official && totals[0]?.summary && !agrees);
    inputs[side] = agrees && totals.length === 1 ? official : null;
  }
  const { away, home } = inputs;
  const aGames = away && away.wins + away.losses;
  const hGames = home && home.wins + home.losses;
  const delta = away && home ? away.wins * hGames - home.wins * aGames : 0;
  const abstainReason = conflict ? 'SOURCE_CONFLICT' : !away || !home ? 'MISSING_RECORD' :
    !aGames || !hGames ? 'ZERO_GAMES' : delta === 0 ? 'TIE' : null;
  return {
    label: { en: 'Research prediction', zh: '研究預測' }, rule: 'season-record@1',
    pick: abstainReason ? null : delta > 0 ? game.away : game.home, abstainReason, inputs,
    // NBA also checks its captured NBA.G.HOME_COURT feature (researchForecast.ts:413-416).
    // Magazine's venue baseline uses only the two providers' explicit venue assertions.
    baseline: { rule: 'home-court@1', pick: nba.isNeutral === false && espn?.neutralSite === false ? game.home : null },
    lockedAt, evidence
  };
}

const forbidden = /\b(?:probabilit(?:y|ies)|odds|chances?|percent(?:age)?s?|per[\s-]+cent|pct|likelihood|probable|underdogs?|projected|projections?|certainty|certain|assured|predict(?:ed|ing)\s+to\s+win|expected\s+to\s+win|crush(?:ed|es|ing)?|elite|confidence|confident|dominant|dominat(?:e|es|ed|ing)|struggl(?:e|es|ed|ing)|favou?rites?|favou?red|guaranteed?|likely|unlikely|lock of the|outclass(?:ed|es)?|overwhelm(?:ed|ing)?|bets?|betting)\b|[%‰‱]|看好|被看好|預期獲勝|有望獲勝|可能|機率|概率|勝率|賠率|勝算|百分[比之]|信心|碾壓|壓倒|掙扎|低迷|必勝|穩贏/i;

const publicText = text => typeof text === 'string' && !!text.trim() && text.length <= 500 && !forbidden.test(text.normalize('NFKC'));

function validSentence(block, sentence) {
  if (!/^[a-z0-9-]{1,40}$/.test(sentence?.id) || !Array.isArray(sentence.bindings) ||
      !sentence.bindings.length || sentence.bindings.length > 12) return false;
  const values = sentence.bindings.map(binding => {
    if (typeof binding !== 'string' || !/^(?:facts|researchPrediction|predictionCheck)\.(?:\w+\.)*\w+$/.test(binding)) return undefined;
    return binding.split('.').reduce((node, key) => node != null && Object.hasOwn(node, key) ? node[key] : undefined, block);
  });
  if (!values.every(value => (typeof value === 'number' && Number.isFinite(value)) ||
      typeof value === 'boolean' || publicText(value))) return false;
  const digits = values.filter(value => typeof value === 'number').map(String);
  return ['en', 'zh'].every(lang => {
    const text = sentence[lang];
    return publicText(text) &&
      isDeepStrictEqual(text.normalize('NFKC').match(/\p{Nd}+/gu) || [], digits) &&
      isDeepStrictEqual(text.match(/\p{Nd}+/gu) || [], digits);
  });
}

function appendSentence(block, sentences, id, en, zh, bindings) {
  const sentence = { id, en, zh, bindings };
  if (validSentence(block, sentence)) sentences.push(sentence);
}

function envelope(game) {
  return {
    schema: 'mosport-b/public-analysis@1', nbaGameId: game.gameId, away: game.away, home: game.home,
    tipoffAt: game.tipoff, origin: 'TEMPLATE_V1', authority: AUTHORITY, pregame: null, postgame: null
  };
}

function assertPregameChronology(tipoffAt, block) {
  const tip = Date.parse(tipoffAt), frozen = Date.parse(block.frozenAt);
  const prediction = block.researchPrediction;
  if (!(frozen <= tip - PREGAME_MARGIN_MS) ||
      !block.sources.every(s => Date.parse(s.observedAt) <= frozen) ||
      (prediction && (!(Date.parse(prediction.lockedAt) <= frozen) ||
        !(Date.parse(prediction.evidence.observedAt) <= frozen) ||
        !block.sources.some(s => isDeepStrictEqual(s, prediction.evidence)))))
    throw new Error('ANALYSIS_PREGAME_CHRONOLOGY');
}

const quantity = (n, singular, plural = singular + 's') => `${n} ${n === 1 ? singular : plural}`;

// Team codes are supplied from the envelope alongside the block's facts.
function renderPregameSentences(pregame) {
  const { facts } = pregame;
  const sentences = [];
  for (const side of SIDES) {
    const { wins, losses, confRank, streak, restDays } = facts[side];
    if (count(wins) && count(losses)) appendSentence(pregame, sentences, side + '-record',
      `${pregame[side]} season record: ${quantity(wins, 'win')}, ${quantity(losses, 'loss', 'losses')}.`,
      `${pregame[side]} 本季戰績為 ${wins} 勝 ${losses} 敗。`,
      [`facts.${side}.wins`, `facts.${side}.losses`]);
    if (count(confRank)) appendSentence(pregame, sentences, side + '-rank',
      `${pregame[side]} conference rank: ${confRank}.`, `${pregame[side]} 分區排名第 ${confRank}。`,
      [`facts.${side}.confRank`]);
    if (streak) appendSentence(pregame, sentences, side + '-streak',
      `${pregame[side]} current streak: ${streak.count} consecutive ${streak.type === 'W' ? (streak.count === 1 ? 'win' : 'wins') : (streak.count === 1 ? 'loss' : 'losses')}.`,
      `${pregame[side]} 目前 ${streak.count} 連${streak.type === 'W' ? '勝' : '敗'}。`,
      [`facts.${side}.streak.count`, `facts.${side}.streak.type`]);
    if (count(restDays)) appendSentence(pregame, sentences, side + '-rest',
      `${pregame[side]} plays ${quantity(restDays, 'calendar day')} after its previous game.`,
      `${pregame[side]} 本場與上一場比賽日期相隔 ${restDays} 天。`, [`facts.${side}.restDays`]);
    for (const [key, en, zh] of [
      ['lastTen', 'recent record', '近期戰績'], ['homeRecord', 'home record', '主場戰績'],
      ['roadRecord', 'road record', '客場戰績']
    ]) {
      const split = facts[side][key];
      if (split) appendSentence(pregame, sentences, side + '-' + key.replace(/[A-Z]/g, letter => '-' + letter.toLowerCase()),
        `${pregame[side]} ${en}: ${quantity(split.wins, 'win')}, ${quantity(split.losses, 'loss', 'losses')}.`,
        `${pregame[side]} ${zh}為 ${split.wins} 勝 ${split.losses} 敗。`,
        [`facts.${side}.${key}.wins`, `facts.${side}.${key}.losses`]);
    }
  }
  if (facts.venue) appendSentence(pregame, sentences, 'venue',
    `Venue: ${facts.venue.name}, ${facts.venue.city}.`, `場館：${facts.venue.city}，${facts.venue.name}。`,
    ['facts.venue.name', 'facts.venue.city']);
  return sentences;
}

function pregameDocument(game, { now, sources, facts, prediction }) {
  const document = envelope(game);
  const block = { frozenAt: now, sources, facts, researchPrediction: prediction };
  assertPregameChronology(game.tipoff, block);
  document.pregame = { ...block, sentences: renderPregameSentences({ ...block, away: game.away, home: game.home }) };
  return document;
}

function previousScheduledGame(game, team, schedule) {
  const tip = Date.parse(game.tipoff);
  const prior = schedule.filter(row => (row[1] === team || row[2] === team) && Date.parse(row[3]) < tip)
    .sort((a, b) => Date.parse(b[3]) - Date.parse(a[3]));
  return Date.parse(prior[0]?.[3]) === Date.parse(prior[1]?.[3]) ? undefined : prior[0];
}

function scheduleRest(game, team, schedule, verified) {
  const prior = previousScheduledGame(game, team, schedule);
  if (!prior || !verified.has(prior[0])) return {};
  const tip = Date.parse(game.tipoff);
  const days = (Date.parse(dayET.format(tip)) - Date.parse(dayET.format(new Date(prior[3])))) / 86400000;
  return { restDays: days, backToBack: days === 1 };
}

const STATS = {
  rebounds: ['rebounds', '籃板'], assists: ['assists', '助攻'], steals: ['steals', '抄截'],
  blocks: ['blocks', '阻攻'], turnovers: ['turnovers', '失誤'],
  pointsOffTurnovers: ['points off turnovers', '利用失誤得分'],
  pointsInPaint: ['points in the paint', '禁區得分'], fastBreakPoints: ['fast-break points', '快攻得分']
};

// NBA #179, src/serving/researchForecast.ts:582-583, 586ff: settle the
// frozen pick and baseline independently against the verified same-game winner.
const settle = (pick, winner) => pick === null ? 'ABSTAIN' : pick === winner ? 'HIT' : 'MISS';

function postgameFacts(box, result, pregame) {
  const winnerSide = result.awayScore > result.homeScore ? 'away' : 'home';
  const winner = result[winnerSide];
  let decisiveQuarter = null;
  for (let i = 0; i < 4; i++) {
    const away = box.away.periods[i], home = box.home.periods[i];
    const margin = winnerSide === 'away' ? away - home : home - away;
    if (margin > (decisiveQuarter?.margin ?? 0))
      decisiveQuarter = { period: i + 1, away, home, team: winner, margin };
  }
  const biggestLead = SIDES.every(side => count(box[side].biggestLead)) ?
    { away: box.away.biggestLead, home: box.home.biggestLead } : null;
  const differentials = Object.keys(STATS).flatMap(stat => {
    const away = box.away[stat], home = box.home[stat];
    if (!count(away) || !count(home) || away === home) return [];
    return [{ stat, away, home, leader: away > home ? result.away : result.home, diff: Math.abs(away - home) }];
  }).sort((a, b) => b.diff - a.diff).slice(0, 3);
  const prediction = pregame?.researchPrediction;
  const baselinePick = prediction?.baseline.pick ?? null;
  return {
    facts: { final: { away: result.awayScore, home: result.homeScore, winner }, decisiveQuarter, biggestLead, differentials },
    predictionCheck: prediction ? { status: settle(prediction.pick, winner), pick: prediction.pick, winner,
      baseline: { pick: baselinePick, status: settle(baselinePick, winner) } } :
      { status: 'NO_PREGAME_PREDICTION', pick: null, winner, baseline: null }
  };
}

function renderPostgameSentences(postgame) {
  const { final, decisiveQuarter, biggestLead, differentials } = postgame.facts;
  const game = { away: postgame.away, home: postgame.home };
  const sentences = [];
  appendSentence(postgame, sentences, 'final', `Final: ${game.away} ${final.away}, ${game.home} ${final.home}.`,
    `終場比分：${game.away} ${final.away}，${game.home} ${final.home}。`, ['facts.final.away', 'facts.final.home']);
  if (decisiveQuarter) {
    const { period, away, home } = decisiveQuarter;
    appendSentence(postgame, sentences, 'decisive-quarter', `Quarter ${period}: ${game.away} ${away}, ${game.home} ${home}.`,
      `第 ${period} 節：${game.away} ${away}，${game.home} ${home}。`,
      ['facts.decisiveQuarter.period', 'facts.decisiveQuarter.away', 'facts.decisiveQuarter.home']);
  }
  if (biggestLead) appendSentence(postgame, sentences, 'biggest-lead',
    `Largest leads: ${game.away} ${biggestLead.away}, ${game.home} ${biggestLead.home}.`,
    `最大領先：${game.away} ${biggestLead.away}，${game.home} ${biggestLead.home}。`,
    ['facts.biggestLead.away', 'facts.biggestLead.home']);
  differentials.forEach(({ stat, away, home }, i) => {
    const [en, zh] = STATS[stat];
    // English sentences start with a capital (MEDIA, at the controller's request); the stat names stay lowercase mid-sentence elsewhere.
    appendSentence(postgame, sentences, stat.replace(/[A-Z]/g, letter => '-' + letter.toLowerCase()), `${en[0].toUpperCase() + en.slice(1)}: ${game.away} ${away}, ${game.home} ${home}.`,
      `${zh}：${game.away} ${away}，${game.home} ${home}。`,
      [`facts.differentials.${i}.away`, `facts.differentials.${i}.home`]);
  });
  return sentences;
}

function postgameDocument(game, previous, result, box, now) {
  const document = envelope(game);
  if (previous && !isDeepStrictEqual({ ...previous, pregame: null, postgame: null }, document))
    throw new Error('ANALYSIS_GAME_MISMATCH');
  if (previous?.postgame) throw new Error('ANALYSIS_POSTGAME_EXISTS');
  if (!Object.values(result.confirmations).every(s => Date.parse(s.observedAt) <= Date.parse(now)))
    throw new Error('ANALYSIS_POSTGAME_CHRONOLOGY');
  document.pregame = previous?.pregame ?? null;
  if (document.pregame) assertPregameChronology(game.tipoff, document.pregame);
  const sources = [source('NBA box score', { url: box.officialUrl, observedAt: box.observedAt })];
  if (result.confirmations.espn.url) sources.push(source('ESPN scoreboard', result.confirmations.espn));
  const block = {
    generatedAt: now, receiptRef: result.receiptRef, sources,
    ...postgameFacts(box, result, document.pregame)
  };
  document.postgame = { ...block, sentences: renderPostgameSentences({ ...block, away: game.away, home: game.home }) };
  return document;
}

function assertAnalysisAppend(previous, next) {
  if (!previous || previous.postgame !== null || !next?.postgame ||
      !isDeepStrictEqual(previous, { ...next, postgame: null }))
    throw new Error('ANALYSIS_PREGAME_CHANGED');
}

module.exports = { renderPregameSentences, renderPostgameSentences, postgameFacts, PREGAME_MARGIN_MS, assertPregameChronology, research, source, parseRecord, publicText, validSentence, pregameDocument, postgameDocument, previousScheduledGame, scheduleRest, assertAnalysisAppend };
