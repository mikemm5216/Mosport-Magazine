/* Daily results social templates, Design D (Founder request 2026-12-01 18:26 Asia/Taipei;
 * layout revised to the Claude side-panel review spec relayed by CONTROL the same evening).
 *
 * Pure functions only: copy for X / Threads / Instagram and the card HTML. Rendering lives in
 * render-daily-social-d.js. Input is one verified `mosport-media/daily-report@1` JSON. Facts only:
 * teams, final scores, tipoffs and (only when the JSON carries one) a single per-game `highlight`.
 * The carousel is zh-TW; the two daily column cards are English (see LANGS below). The report's `copy`
 * field is never read, in either language. Nothing here posts, reads secrets or deploys.
 * Missing data removes its block (no 0, no placeholder).
 *
 * Cards load the site's own components from local files (no build, no network): <mo-team-logo>,
 * <mo-character> and <mo-brand-logo> resolve every image through the asset registry. Team colours come
 * from the research board's palette(). Each result is one row (away block, home block, score box). No colour bar on top of a
 * row (Founder 2026-12-03 21:30) and one team-block style per card (see BLOCK_STYLES).
 *
 * Team logos: Founder 2026-12-01 approved showing the 30 NBA marks for team identification only, same
 * as the website. Rights stay UNVERIFIED. Production mode uses the public editorial-identification
 * registry (not abbreviation badges).
 */
'use strict';
const path = require('node:path');
const fs = require('node:fs');
const { pathToFileURL } = require('node:url');
const { weightedLength } = require('./x-text.js');
const Report = require('./nba-daily-report.js');
const { resolveLogo } = require('../site/js/assets/registry.js');

const SITE = 'https://www.mosport.app';
const DEFAULT_SITE_ROOT = path.resolve(__dirname, '..', 'site');
const X_LIMIT = 280, THREADS_LIMIT = 500, IG_LIMIT = 2200;
const SOURCE_ZH = '官方 NBA 賽果，ESPN 交叉核對';
const SLATE_SOURCE_ZH = 'NBA 官方賽程';
const W = 1080, H = 1350;

/* Optional page 4 「今晚 Mosport 研究」 (research board from research-display, gate-passed only).
 * OFF and unwired: the daily JSON does not carry research, and connecting research-display / A handoff
 * here awaits a Founder decision (待 Founder 確認). cardPlan() refuses to build it. */
const RESEARCH_PAGE_ENABLED = false;

/* Never in any copy or card text (review spec list + CONTROL note 6). */
const FORBIDDEN_TERMS = [
  '%', '％', '勝率', '機率', '預測', '預估', '看好', '傾向', '偏向', '棄權', '鎖定', '重鎖', '原研究票', '不同調', '內部研究',
  '投注', '下注', '賭', '賠率', '盤口', '讓分', '大小分', '莊家',
  'winProb', 'probability', 'predict', 'odds', 'spread', 'betting', 'abstain', 'lock time', 'relock'
];
const FORBIDDEN = new RegExp(FORBIDDEN_TERMS.map(t => t.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).join('|'), 'i');

/* Characters (registry logos character-<name>) with the review-spec labels. */
const CAST = {
  anchor: 'Mosport Coach',
  reporter: '@戰績控',
  fan: '@護球魔人',
  streetballer: '@二波獵人'
};
/* The same characters' English handles, as the research board already names them (site/js/pages/research-board.js). */
const CAST_EN = {
  anchor: 'Mosport Coach',
  reporter: '@RecordNerd',
  fan: '@BallSecurity',
  streetballer: '@SecondChance'
};

/* Card language. The two daily social columns (daily-social-columns.js) are English (Founder L2, NBA #170
 * comment 7250825504 「語言: 英文」; Founder 2026-12-03 11:08). The carousel preview below keeps its zh-TW
 * wording; 'zh-TW' is the default so that nothing else changes. Times stay Taipei time in both. */
const LANGS = ['zh-TW', 'en'];
const SOURCE_EN = 'Official NBA results, cross-checked with ESPN';
const SLATE_SOURCE_EN = 'Official NBA schedule';
const MONTHS_EN = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
function langOf(lang) {
  const l = lang === undefined ? 'zh-TW' : lang;
  if (!LANGS.includes(l)) throw new Blocked('BAD_LANG', String(lang));
  return l;
}

class Blocked extends Error {
  constructor(code, detail) { super(code + (detail ? ': ' + detail : '')); this.code = code; }
}
const esc = s => String(s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

function forbiddenHits(text) {
  const m = String(text).match(new RegExp(FORBIDDEN.source, 'gi'));
  return m ? Array.from(new Set(m)) : [];
}

/* ---------- input ---------- */
const DAY_RE = /^\d{4}-\d{2}-\d{2}$/;
const isScore = v => Number.isInteger(v) && v >= 0 && v < 400;

function teamsApi() {
  if (!teamsApi.cached) teamsApi.cached = Report.loadTeams();
  return teamsApi.cached;
}

/** Validate the published daily JSON and return the facts this module may use. Throws Blocked.
 * opts.allowNoFinals (daily-social-columns.js only): an empty finals list yields facts without results,
 * so a column builder can drop the results column instead of failing. The carousel never sets it. */
function factsFrom(report, opts = {}) {
  if (!report || report.schema !== Report.SCHEMA) throw new Blocked('SCHEMA', report && report.schema);
  if (report.skip === true && !opts.allowNoFinals) throw new Blocked('REPORT_SKIPPED');
  if (!DAY_RE.test(report.leagueDay || '')) throw new Blocked('BAD_LEAGUE_DAY', report.leagueDay);
  if (!Array.isArray(report.finals) || (!report.finals.length && !opts.allowNoFinals)) throw new Blocked('NO_FINALS');
  const teams = teamsApi();
  const team = code => {
    const t = teams.get(code);
    if (!t || t.code !== code) throw new Blocked('UNKNOWN_TEAM', String(code));
    return code;
  };
  const time = iso => {
    if (typeof iso !== 'string' || !Number.isFinite(Date.parse(iso))) throw new Blocked('BAD_TIME', String(iso));
    return iso;
  };
  const finals = report.finals.map(g => {
    if (!isScore(g.awayScore) || !isScore(g.homeScore)) throw new Blocked('BAD_SCORE', g.nbaGameId);
    const out = {
      nbaGameId: String(g.nbaGameId), away: team(g.away), home: team(g.home),
      awayScore: g.awayScore, homeScore: g.homeScore, tipoff: time(g.tipoff)
    };
    // At most one factual highlight per game, and only when the verified JSON itself carries it.
    if (typeof g.highlight === 'string' && g.highlight.trim()) {
      const h = g.highlight.trim();
      if (forbiddenHits(h).length) throw new Blocked('HIGHLIGHT_FORBIDDEN', g.nbaGameId);
      out.highlight = h;
    }
    return out;
  });
  const slate = (Array.isArray(report.slate) ? report.slate : []).map(g => ({
    nbaGameId: String(g.nbaGameId), away: team(g.away), home: team(g.home), tipoff: time(g.tipoff)
  }));
  if (slate.length && !DAY_RE.test(report.slateDay || '')) throw new Blocked('BAD_SLATE_DAY', report.slateDay);
  return { leagueDay: report.leagueDay, slateDay: report.slateDay || null, finals, slate };
}

/* ---------- wording ---------- */
/** Team nickname: 「湖人」 or, for lang 'en', "Lakers". A missing name is an error, never a fallback. */
const nick = (code, lang) => {
  const n = teamsApi().get(code).name[langOf(lang) === 'en' ? 'en' : 'zh'];
  if (typeof n !== 'string' || !n.trim()) throw new Blocked('TEAM_NAME_MISSING', code + ' ' + langOf(lang));
  return n;
};
const md = day => Number(day.slice(5, 7)) + '/' + Number(day.slice(8, 10));
/** "Dec 3" for the English columns (a month name cannot be misread as day/month). */
const mdEn = day => MONTHS_EN[Number(day.slice(5, 7)) - 1] + ' ' + Number(day.slice(8, 10));
/** 「巫師 103–115 黃蜂」 in the given language: "Wizards 103–115 Hornets". */
function scoreLineIn(g, lang) { return nick(g.away, lang) + ' ' + g.awayScore + '–' + g.homeScore + ' ' + nick(g.home, lang); }
const fmt = (tz, iso) => new Intl.DateTimeFormat('en-GB', { timeZone: tz, hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).format(new Date(iso));
const twTime = iso => fmt('Asia/Taipei', iso);
const etTime = iso => fmt('America/New_York', iso);
const twDay = iso => new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Taipei' }).format(new Date(iso));

function marker(day) { return 'MOSPORT daily report · ' + day; }
/** Founder 2026-12-01 19:36: every card and caption link is www.mosport.app only (no daily.html path, no Link in bio). */
function publicUrl() { return 'www.mosport.app'; }
function canonicalUrl(day) { return publicUrl(); }
function shortUrl(day) { return publicUrl(); }
/** 「巫師 103–115 黃蜂」: away first, the review-spec score line. */
function scoreLine(g) { return nick(g.away) + ' ' + g.awayScore + '–' + g.homeScore + ' ' + nick(g.home); }
function countLine(f) {
  return '昨夜 ' + f.finals.length + ' 場終場' + (f.slate.length ? '、今晚 ' + f.slate.length + ' 場' : '');
}
function firstTip(f) {
  const g = f.slate.reduce((a, b) => (Date.parse(b.tipoff) < Date.parse(a.tipoff) ? b : a));
  return { day: twDay(g.tipoff), time: twTime(g.tipoff) };
}
function slateOneLine(f, withGames) {
  const t = firstTip(f);
  const head = '今晚（美東 ' + md(f.slateDay) + '）' + f.slate.length + ' 場，台灣時間 ' + md(t.day) + ' ' + t.time + ' 起';
  return withGames ? head + '：' + f.slate.map(g => nick(g.away) + '@' + nick(g.home)).join('、') : head;
}

function firstFit(cands, measure, limit, code) {
  for (const t of cands) if (measure(t) <= limit) return t;
  throw new Blocked(code);
}

/** X: marker + count line + at most two score lines + link. The weight decides 2, 1 or 0 scores. */
function xText(f, limit = X_LIMIT) {
  const day = f.leagueDay;
  return firstFit([2, 1, 0].map(n => [marker(day), countLine(f), ...f.finals.slice(0, n).map(scoreLine), canonicalUrl(day)].join('\n')),
    weightedLength, limit, 'X_TOO_LONG');
}

function buildCopy(facts) {
  const f = facts, day = f.leagueDay, url = publicUrl();
  const x = xText(f);
  const finalsLines = f.finals.map(g => scoreLine(g) + (g.highlight ? '（' + g.highlight + '）' : ''));
  const slateVariants = f.slate.length ? [[slateOneLine(f, true)], [slateOneLine(f, false)]] : [[]];
  const threadsCands = [];
  for (const s of slateVariants) threadsCands.push([marker(day), ...finalsLines, ...s, url].join('\n'));
  threadsCands.push([marker(day), countLine(f), url].join('\n'));
  const threads = firstFit(threadsCands, t => t.length, THREADS_LIMIT, 'THREADS_TOO_LONG');
  const instagram = firstFit([
    [marker(day), ...finalsLines, url, '#NBA #MOSPORT'].join('\n'),
    [marker(day), countLine(f), url, '#NBA #MOSPORT'].join('\n')
  ], t => t.length, IG_LIMIT, 'IG_TOO_LONG');
  const all = { x, threads, instagram };
  for (const [k, v] of Object.entries(all)) {
    if (!v.includes(marker(day))) throw new Blocked('MARKER_MISSING', k);
    const hits = forbiddenHits(v);
    if (hits.length) throw new Blocked('FORBIDDEN_WORDING', k + ' ' + hits.join(','));
  }
  return {
    x, threads, instagram, xUrl: url, threadsUrl: url,
    xScores: x.split('\n').length - 3,
    counts: {
      x: { weighted: weightedLength(x), limit: X_LIMIT },
      threads: { chars: threads.length, codePoints: [...threads].length, limit: THREADS_LIMIT },
      instagram: { chars: instagram.length, codePoints: [...instagram].length, limit: IG_LIMIT }
    }
  };
}

/* ---------- assets ---------- */
/** Every character a card uses must be an ACTIVE, OWNED, Founder-approved MOSPORT character. */
function assertCharacters(siteRoot, names) {
  const registry = JSON.parse(fs.readFileSync(path.join(siteRoot, 'data/asset-registry.json'), 'utf8'));
  for (const name of names) {
    const id = 'character-' + name;
    const res = resolveLogo(registry, id, { mode: 'production', theme: 'light' });
    const entry = registry.logos[id];
    const v = entry && entry.versions.find(x => x.id === res.version);
    if (res.state !== 'art' || res.status !== 'ACTIVE' || res.rights !== 'OWNED' || !v ||
        !(v.content && v.content.kinds || []).includes('mosport-character') || !(v.provenance && v.provenance.approvedBy))
      throw new Blocked('CHARACTER_INELIGIBLE', id);
  }
}

/* ---------- cards ---------- */
function palette(away, home) {
  // The research board's rule: home keeps its primary; the visitor switches to its secondary on a clash.
  globalThis.MOSPORT_TEAMS = teamsApi();
  return require('../site/js/pages/research-board.js').palette(away, home);
}
/* Same contrast rule as readableOn() in site/js/components.js (not exported there). */
function readableOn(hex) {
  const c = [1, 3, 5].map(i => { const v = parseInt(hex.slice(i, i + 2), 16) / 255; return v <= 0.03928 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4); });
  return 0.2126 * c[0] + 0.7152 * c[1] + 0.0722 * c[2] > 0.36 ? '#0B1220' : '#FFFFFF';
}

function chunk(list, n) {
  const out = [];
  for (let i = 0; i < list.length; i += n) out.push(list.slice(i, i + n));
  return out;
}
/** All of the day's finals go on one results card (Founder 2026-12-01 19:36). Kept as a helper for tests. */
function resultPages(finals) { return finals.length ? [finals] : []; }

/* Results use the same one-row layout as 「今晚賽程」: away left, home right, score on the right
 * where the slate shows tipoff. The winner's team block is filled with that team's colour. */
/* Team block style of a results card (Founder 2026-12-03 21:13 「輪換著用!!如果有節日可以特別」).
 * One card uses ONE style for every team block; a mix is never drawn and the renderer refuses one.
 *   'filled'   every block filled with its team colour (text colour by contrast, logo on a white disc)
 *   'outline'  every block white with a team-colour outline
 * The winner is marked in the score box (winner's score bright, the other dimmed), not by the block.
 * The style follows the ET league day and nothing else, so a rerun of the same day draws the same card:
 * HOLIDAY_BLOCKS[day] when that day has an entry, otherwise the two styles alternate day by day.
 * HOLIDAY_BLOCKS is the hook for holiday specials: 'YYYY-MM-DD' (ET) -> a style listed in BLOCK_STYLES.
 * A special look is added by registering its style here first; an unknown style is refused. Empty for now. */
const BLOCK_STYLES = ['filled', 'outline'];
const HOLIDAY_BLOCKS = Object.freeze({});
function blocksFor(leagueDay, holidays = HOLIDAY_BLOCKS) {
  if (!DAY_RE.test(leagueDay || '')) throw new Blocked('BAD_LEAGUE_DAY', String(leagueDay));
  const special = Object.hasOwn(holidays, leagueDay) ? holidays[leagueDay] : undefined;
  if (special !== undefined) {
    if (!BLOCK_STYLES.includes(special)) throw new Blocked('BAD_BLOCKS', String(special));
    return special;
  }
  const dayNumber = Date.UTC(Number(leagueDay.slice(0, 4)), Number(leagueDay.slice(5, 7)) - 1, Number(leagueDay.slice(8, 10))) / 864e5;
  return BLOCK_STYLES[dayNumber % 2];
}
function teamBlock(g, pal, side, won, lang, blocks) {
  const color = pal[side];
  const filled = blocks === 'filled';
  const style = filled
    ? `background:${color};color:${readableOn(color)}`
    : `background:#FFFFFF;color:#0B1426;box-shadow:inset 0 0 0 3px ${color}`;
  const logo = `<mo-team-logo code="${esc(g[side])}" size="md"></mo-team-logo>`;
  const name = `<b data-fit>${esc(nick(g[side], lang))}</b><i>${esc(g[side])}</i>`;
  // 'win': this team won (kept for the data, not drawn as a block style). Filled blocks: the small text takes the
  // block's text colour and the logo sits on a white disc, so a mark in the team's own colour stays visible.
  const cls = (won ? ' win' : '') + (filled ? ' fill disc' : '');
  if (side === 'home') {
    return `<span class="tm home${cls}" style="${style}"><i>${esc(g.home)}</i><b data-fit>${esc(nick(g.home, lang))}</b>${logo}</span>`;
  }
  return `<span class="tm${cls}" style="${style}">${logo}${name}</span>`;
}
/* Row tracks of a list: a game is 2 parts; a game with a highlight note is 3 (its line 2, the note 1), so every
 * game line has the same height whether or not a note sits under it. --n is the row count the compact layout
 * sizes its type from (a note counts as half a row). */
function listStyle(items) {
  const notes = items.filter(g => g.highlight).length;
  return `--n:${items.length + notes / 2};--rows:${items.map(g => (g.highlight ? '3fr' : '2fr')).join(' ')}`;
}
function resultCard(g, lang, blocks) {
  if (!BLOCK_STYLES.includes(blocks)) throw new Blocked('BAD_BLOCKS', String(blocks));
  const pal = palette(g.away, g.home);
  const awayWon = g.awayScore > g.homeScore, homeWon = g.homeScore > g.awayScore;
  const label = scoreLineIn(g, lang);
  return `<article class="sr rc${g.highlight ? ' noted' : ''}" data-blocks="${esc(blocks)}" data-game="${esc(g.nbaGameId)}" data-away="${esc(g.away)}" data-home="${esc(g.home)}" data-away-score="${esc(g.awayScore)}" data-home-score="${esc(g.homeScore)}" aria-label="${esc(label)}">` +
    `<div class="sr-in">` +
    teamBlock(g, pal, 'away', awayWon, lang, blocks) + `<span class="vs">@</span>` + teamBlock(g, pal, 'home', homeWon, lang, blocks) +
    `<span class="t score"><b><span class="${awayWon ? 'sw' : 'sl'}">${esc(g.awayScore)}</span>–<span class="${homeWon ? 'sw' : 'sl'}">${esc(g.homeScore)}</span></b></span></div>` +
    (g.highlight ? `<p class="hl" data-fit>${esc(g.highlight)}</p>` : '') + '</article>';
}
function slateRow(g, lang) {
  const et = langOf(lang) === 'en' ? '(ET ' + etTime(g.tipoff) + ')' : '（ET ' + etTime(g.tipoff) + '）';
  return `<article class="sr" data-game="${esc(g.nbaGameId)}"><div class="sr-in">` +
    `<span class="tm"><mo-team-logo code="${esc(g.away)}" size="md"></mo-team-logo><b data-fit>${esc(nick(g.away, lang))}</b><i>${esc(g.away)}</i></span>` +
    `<span class="vs">@</span>` +
    `<span class="tm home"><i>${esc(g.home)}</i><b data-fit>${esc(nick(g.home, lang))}</b><mo-team-logo code="${esc(g.home)}" size="md"></mo-team-logo></span>` +
    `<span class="t"><b>${esc(twTime(g.tipoff))}</b><small>${esc(et)}</small></span></div></article>`;
}
function host(name, line, lang) {
  return `<div class="host"><mo-character name="${name}"></mo-character><div class="say"><span class="chip">${esc((langOf(lang) === 'en' ? CAST_EN : CAST)[name])}</span>` +
    (line ? `<span class="bubble">${esc(line)}</span>` : '') + '</div></div>';
}

/* card.marker / card.title: a single-image column card (daily-social-columns.js) shows its own column marker, no page
 * count, the column title (今日賽程 / 昨日賽果) and an ET-dated host line instead of 今晚 / 昨夜. */
function pageHead(facts, card) {
  return `<header class="top"><mo-brand-logo tone="on-light"></mo-brand-logo><div class="meta"><span class="kicker">${langOf(card.lang) === 'en' ? 'MOSPORT DAILY' : 'MOSPORT 每日賽報'}</span>` +
    `<span class="mark">${esc(card.marker || marker(facts.leagueDay))}</span>` +
    (card.marker ? '' : `<span class="pg">${card.page} / ${card.pages}</span>`) + '</div></header>';
}
function foot(facts, src, lang) {
  return `<footer class="foot"><span class="url" data-fit>${esc(shortUrl(facts.leagueDay))}</span><span class="src" data-fit>${langOf(lang) === 'en' ? 'Source: ' : '資料來源：'}${esc(src)}</span></footer>`;
}

/* The English single-image column cards (今日賽程 / 昨日賽果 → Today's Games / Last Night's Results). Same
 * layout and facts as the zh-TW pages; only the words change. Tipoffs are Taipei time, ET in brackets. */
function pageBodyEn(facts, card) {
  if (!card.marker || !card.title) throw new Blocked('EN_CARD_NEEDS_COLUMN', String(card.kind));
  const plural = (n, one, many) => n + ' ' + (n === 1 ? one : many);
  if (card.kind === 'results') {
    return pageHead(facts, card) +
      `<h1>${esc(card.title)}<small>ET ${esc(mdEn(facts.leagueDay))}</small></h1>` +
      `<section class="list" style="${listStyle(card.items)}">${card.items.map(g => resultCard(g, 'en', card.blocks || blocksFor(facts.leagueDay))).join('')}</section>` +
      host('reporter', 'ET ' + mdEn(facts.leagueDay) + ' · ' + plural(facts.finals.length, 'final', 'finals'), 'en') + foot(facts, SOURCE_EN, 'en');
  }
  if (card.kind === 'slate') {
    return pageHead(facts, card) +
      `<h1>${esc(card.title)}<small>ET ${esc(mdEn(facts.slateDay))} · ${card.dense ? 'Taipei time' : 'Taipei time (ET in brackets)'} · Away left, home right</small></h1>` +
      `<section class="list" style="${listStyle(card.items)}">${card.items.map(g => slateRow(g, 'en')).join('')}</section>` +
      host('fan', 'ET ' + mdEn(facts.slateDay) + ' · ' + plural(facts.slate.length, 'game', 'games'), 'en') + foot(facts, SLATE_SOURCE_EN, 'en');
  }
  throw new Blocked('EN_CARD_KIND', String(card.kind));
}

function pageBody(facts, card) {
  if (langOf(card.lang) === 'en') return pageBodyEn(facts, card);
  if (card.kind === 'cover') {
    return pageHead(facts, card) +
      `<section class="cover"><p class="cv-day">美東 ${esc(facts.leagueDay)}</p><h1 class="cv-big">昨夜 ${facts.finals.length} 場終場</h1>` +
      (facts.slate.length ? `<p class="cv-sub">今晚 ${facts.slate.length} 場賽程・往後滑看比分</p>` : '<p class="cv-sub">往後滑看比分</p>') +
      `<div class="cv-anchor"><mo-character name="anchor"></mo-character><span class="chip">${esc(CAST.anchor)}</span></div></section>` +
      foot(facts, SOURCE_ZH);
  }
  if (card.kind === 'results') {
    return pageHead(facts, card) +
      `<h1>${esc(card.title || '昨夜終場')}<small>美東 ${esc(md(facts.leagueDay))}</small></h1>` +
      `<section class="list" style="${listStyle(card.items)}">${card.items.map(g => resultCard(g, undefined, card.blocks || blocksFor(facts.leagueDay))).join('')}</section>` +
      host('reporter', (card.title ? '美東 ' + md(facts.leagueDay) + ' ' : '昨夜 ') + facts.finals.length + ' 場終場') + foot(facts, SOURCE_ZH);
  }
  if (card.kind === 'slate') {
    return pageHead(facts, card) +
      `<h1>${esc(card.title || '今晚賽程')}<small>美東 ${esc(md(facts.slateDay))} · ${card.dense ? '台灣時間' : '台灣時間（括號 ET）'} · 左客右主</small></h1>` +
      `<section class="list" style="${listStyle(card.items)}">${card.items.map(g => slateRow(g)).join('')}</section>` +
      host('fan', (card.title ? '美東 ' + md(facts.slateDay) + ' ' : '今晚 ') + facts.slate.length + ' 場') + foot(facts, SLATE_SOURCE_ZH);
  }
  // closing
  return pageHead(facts, card) +
    `<section class="close"><p class="cl-big" data-fit>www.mosport.app</p><p class="cl-line">只呈現官方核對的事實</p>` +
    `<p class="cl-url">完整日報 ${esc(publicUrl())}</p>` +
    `<div class="cast">${Object.keys(CAST).map(n => `<figure><mo-character name="${n}"></mo-character><figcaption>${esc(CAST[n])}</figcaption></figure>`).join('')}</div></section>` +
    foot(facts, SOURCE_ZH);
}

function css() {
  return `@font-face{font-family:MoTC;font-weight:400;src:local('Noto Sans CJK TC'),local('Noto Sans CJK TC Regular'),local('NotoSansCJKtc-Regular')}
@font-face{font-family:MoTC;font-weight:700;src:local('Noto Sans CJK TC Bold'),local('NotoSansCJKtc-Bold')}
:root{--f-display:Anton,MoTC,sans-serif;--f-cond:'Barlow Condensed',MoTC,sans-serif;--f-text:Inter,MoTC,sans-serif;--f-tc:MoTC,sans-serif;--k:1}
*{margin:0;padding:0;box-sizing:border-box}
html,body{width:${W}px;height:${H}px}
body{background:var(--paper);color:var(--ink);font-family:var(--f-text);overflow:hidden}
.page{height:100%;display:flex;flex-direction:column;padding:calc(54px * var(--k)) 60px calc(44px * var(--k));gap:calc(24px * var(--k))}
.top{display:flex;justify-content:space-between;align-items:center}
.top mo-brand-logo{--mark:calc(112px * var(--k));background:var(--card);border:1px solid var(--rule);border-radius:14px;padding:6px}
.meta{display:grid;justify-items:end;gap:10px}
.kicker{background:var(--navy);color:var(--on);font:700 calc(32px * var(--k))/1 var(--f-cond);letter-spacing:.08em;padding:9px 16px;border-radius:4px}
.mark{font:800 calc(28px * var(--k))/1 var(--f-cond);letter-spacing:.04em;color:var(--ink2)}
.pg{font:800 calc(24px * var(--k))/1 var(--f-cond);color:var(--ink3);letter-spacing:.06em}
h1{font:700 calc(72px * var(--k))/1.05 var(--f-tc)}
h1 small{display:block;margin-top:calc(10px * var(--k));font:700 calc(30px * var(--k))/1.1 var(--f-cond);color:var(--ink2);letter-spacing:.03em}
.list{display:grid;gap:calc(18px * var(--k))}
.k-results .list{flex:1;align-content:center}
.rc,.sr{background:var(--card);border:1px solid var(--rule);border-radius:10px;overflow:hidden}
.hl{border-top:1px solid var(--rule);padding:8px 20px;font:500 calc(24px * var(--k))/1.3 var(--f-text);color:var(--ink2)}
.sr-in{display:grid;grid-template-columns:1fr auto 1fr calc(220px * var(--k));align-items:center;gap:12px;padding:calc(12px * var(--k)) 18px}
.tm{display:flex;align-items:center;gap:12px;min-width:0;padding:6px 10px;border-radius:8px}
.tm.home{justify-content:flex-end}
.tm mo-team-logo{--logo:calc(56px * var(--k))}
.tm b{font:700 calc(34px * var(--k))/1.1 var(--f-tc);white-space:nowrap;overflow:hidden}
.tm i{font:800 calc(24px * var(--k))/1 var(--f-cond);font-style:normal;color:var(--ink2);letter-spacing:.06em}
.tm.fill i{color:inherit;opacity:.8}
.tm.disc mo-team-logo{background:#FFFFFF;border-radius:50%;box-shadow:0 0 0 3px #FFFFFF}
.vs{font:800 calc(28px * var(--k))/1 var(--f-cond);color:var(--ink3)}
.t{display:grid;justify-items:end;background:var(--navy);color:var(--on);border-radius:6px;padding:8px 12px}
.t b{font:400 calc(44px * var(--k))/1 var(--f-display)}
.t small{font:700 calc(20px * var(--k))/1.2 var(--f-cond);color:var(--on2);letter-spacing:.04em}
.host{display:flex;align-items:center;gap:18px;margin-top:auto}
.host mo-character img{display:block;width:calc(132px * var(--k));height:calc(120px * var(--k));image-rendering:pixelated}
.say{display:grid;gap:8px;justify-items:start}
.chip{background:var(--navy);color:var(--on);font:700 calc(26px * var(--k))/1 var(--f-cond);letter-spacing:.04em;padding:8px 14px;border-radius:999px;outline:3px solid var(--orange);outline-offset:-3px}
.bubble{background:var(--card);border:1px solid var(--rule);border-radius:12px;padding:12px 18px;font:700 calc(30px * var(--k))/1.3 var(--f-tc)}
.cover{flex:1;display:grid;align-content:center;justify-items:center;text-align:center;gap:calc(18px * var(--k))}
.cv-day{font:800 calc(44px * var(--k))/1 var(--f-cond);letter-spacing:.06em;color:var(--ink2)}
.cv-big{font:700 calc(132px * var(--k))/1.05 var(--f-tc)}
.cv-sub{font:700 calc(36px * var(--k))/1.2 var(--f-tc);color:var(--ink2)}
.cv-anchor{display:grid;justify-items:center;gap:14px;margin-top:calc(16px * var(--k))}
.cv-anchor mo-character img{display:block;width:calc(396px * var(--k));height:calc(360px * var(--k));image-rendering:pixelated}
.close{flex:1;display:grid;align-content:center;justify-items:center;text-align:center;gap:calc(20px * var(--k))}
.cl-big{font:400 calc(96px * var(--k))/1 var(--f-display);letter-spacing:.01em;max-width:100%;white-space:nowrap;overflow:hidden}
.cl-line{font:700 calc(52px * var(--k))/1.2 var(--f-tc)}
.cl-url{font:800 calc(34px * var(--k))/1 var(--f-cond);color:var(--ink2);letter-spacing:.03em}
.cast{display:flex;gap:28px;margin-top:calc(30px * var(--k))}
.cast figure{display:grid;justify-items:center;gap:10px}
.cast mo-character img{display:block;width:calc(176px * var(--k));height:calc(160px * var(--k));image-rendering:pixelated}
.cast figcaption{font:700 calc(24px * var(--k))/1 var(--f-cond);background:var(--navy);color:var(--on);padding:7px 12px;border-radius:999px;white-space:nowrap}
.foot{display:flex;justify-content:space-between;align-items:flex-end;gap:20px;border-top:1px solid var(--rule);padding-top:calc(16px * var(--k))}
.url{flex:none;font:800 calc(30px * var(--k))/1 var(--f-cond);letter-spacing:.03em;white-space:nowrap;overflow:hidden}
.src{min-width:0;font:500 calc(20px * var(--k))/1.35 var(--f-text);color:var(--ink2);text-align:right;white-space:nowrap;overflow:hidden}
.dense .list{flex:1;grid-template-columns:1fr;grid-template-rows:var(--rows);gap:calc(8px * var(--k));align-content:stretch;--rh:calc(700px * var(--k) / var(--n))}
.dense .rc,.dense .sr{display:grid;grid-template-rows:minmax(0,1fr);min-height:0}
.dense .rc.noted{grid-template-rows:minmax(0,2fr) minmax(0,1fr)}
.dense .hl{display:flex;align-items:center;min-height:0;padding:0 24px;font-size:calc(min(22px,var(--rh) * .36));white-space:nowrap;overflow:hidden}
.dense .sr-in{min-height:0;grid-template-columns:minmax(0,1fr) auto minmax(0,1fr) calc(176px * var(--k));gap:10px;padding:0 14px}
.dense .tm{gap:10px;padding:calc(min(6px,var(--rh) * .07)) 10px}
.dense .tm mo-team-logo{--logo:calc(min(50px,var(--rh) - 24px))}
.dense .tm b{font-size:calc(min(34px,var(--rh) * .5))}
.dense .tm i{font-size:calc(min(22px,var(--rh) * .34))}
.dense .vs{font-size:calc(min(26px,var(--rh) * .38))}
.dense .t{justify-items:center;padding:calc(min(7px,var(--rh) * .08)) 10px}
.dense .t b{font-size:calc(min(40px,var(--rh) * .6))}
.dense .t small{display:none}
.t .sl{color:var(--on2);opacity:.72}
.en h1{font:400 calc(84px * var(--k))/1 var(--f-display);letter-spacing:.01em;text-transform:uppercase}
.en h1 small{text-transform:none}
.en .tm b{font:700 calc(38px * var(--k))/1.1 var(--f-cond);letter-spacing:.01em}
.en .bubble{font:700 calc(32px * var(--k))/1.3 var(--f-cond);letter-spacing:.02em}
.en.dense .tm b{font-size:calc(min(36px,var(--rh) * .54))}`;
}

/**
 * One IG carousel page (1080×1350). opt.logoMode: 'prototype' (draft preview) or 'production'
 * (same editorial team-identification path as the website: MOSPORT_PAGE=today). Team logos show in
 * both modes; registry rights stay UNVERIFIED. The page loads site CSS/JS from local files through
 * <base>; the renderer blocks any other request.
 */
function cardHtml(facts, opt) {
  const siteRoot = opt.siteRoot || DEFAULT_SITE_ROOT;
  const mode = opt.logoMode === 'production' ? 'production' : 'prototype';
  const base = pathToFileURL(siteRoot + path.sep).href;
  const scripts = ['js/teams.nba.js', 'data/asset-registry.js', 'js/assets/registry.js', 'js/assets/loader.js', 'js/components.js'];
  const en = langOf(opt.lang) === 'en';
  return `<!doctype html><html lang="${en ? 'en' : 'zh-Hant-TW'}" data-theme="light"><head><meta charset="utf-8"><base href="${esc(base)}">
<link rel="stylesheet" href="css/fonts.css"><link rel="stylesheet" href="css/tokens.css"><link rel="stylesheet" href="css/components.css">
<style>${css()}</style>
<script>window.MOSPORT_CONFIG={mode:${JSON.stringify(mode)},assetRegistryUrl:null};window.MOSPORT_PAGE={id:"today"};</script>
${scripts.map(s => `<script src="${s}"></script>`).join('\n')}
</head><body class="k-${esc(opt.kind)}${opt.dense ? ' dense' : ''}${en ? ' en' : ''}"><main class="page">${pageBody(facts, opt)}</main></body></html>`;
}

/** The IG carousel: cover, one results page with every final, slate (if any), [research: OFF], closing. */
function cardPlan(facts, opts = {}) {
  if (opts.researchPage) {
    if (!RESEARCH_PAGE_ENABLED) throw new Blocked('RESEARCH_PAGE_NOT_APPROVED', '待 Founder 確認');
  }
  const pages = [{ kind: 'cover', items: [] }];
  if (facts.finals.length) pages.push({ kind: 'results', items: facts.finals });
  chunk(facts.slate, 8).forEach(items => pages.push({ kind: 'slate', items }));
  pages.push({ kind: 'closing', items: [] });
  return pages.map((p, i) => Object.assign(p, {
    id: 'ig-card-' + String(i + 1).padStart(2, '0') + '-' + p.kind, page: i + 1, pages: pages.length, platform: 'instagram'
  }));
}
/** X and Threads attach the first results page (IG page 2). */
function attachmentFor(plan) { return plan.find(c => c.kind === 'results').id; }

/** Visible text of a card (tags, style and script removed), for wording checks without a browser. */
function cardText(htmlDoc) {
  // The two halves of a score are separate spans (winner bright, the other dimmed): read as one "124–107".
  return htmlDoc.replace(/<(style|script)[\s\S]*?<\/\1>/g, ' ').replace(/<span class="s[wl]">|<\/span>(?=–|<\/b>)/g, '').replace(/<[^>]+>/g, ' ')
    .replace(/&amp;/g, '&').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&#39;/g, "'")
    .replace(/\s+/g, ' ').trim();
}

module.exports = {
  factsFrom, buildCopy, xText, cardHtml, blocksFor, BLOCK_STYLES, HOLIDAY_BLOCKS, cardPlan, cardText, attachmentFor, forbiddenHits, assertCharacters, canonicalUrl, publicUrl, marker,
  scoreLine, scoreLineIn, nick, mdEn, LANGS, CAST_EN, SOURCE_EN, SLATE_SOURCE_EN,
  resultPages, slateOneLine, firstTip, twDay, md, SLATE_SOURCE_ZH, X_LIMIT, THREADS_LIMIT, IG_LIMIT, FORBIDDEN, FORBIDDEN_TERMS, CAST, RESEARCH_PAGE_ENABLED,
  Blocked, SOURCE_ZH, W, H
};
