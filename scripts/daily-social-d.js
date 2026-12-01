/* Daily results social templates, Design D, zh-TW (Founder request 2026-12-01 18:26 Asia/Taipei).
 *
 * Pure functions only: copy for X / Threads / Instagram and the card HTML. Rendering lives in
 * render-daily-social-d.js. Input is one verified `mosport-media/daily-report@1` JSON. Facts only:
 * teams, final scores, tipoffs and (only when the JSON carries one) a single per-game `highlight`.
 * The report's English `copy` field is never read. Nothing here posts, reads secrets or deploys.
 *
 * Visual language is the pregame research board (Design D): paper ground, navy kicker, Barlow
 * Condensed, team-colour bars via the board's palette(), the active owned brand mark and approved
 * MOSPORT characters, both resolved through the asset registry. No team logos (rights UNVERIFIED).
 */
'use strict';
const fs = require('node:fs');
const path = require('node:path');
const { pathToFileURL } = require('node:url');
const { weightedLength, fitWeighted } = require('./x-text.js');
const Report = require('./nba-daily-report.js');
const { brandMarkUrl } = require('./card-brand-mark.js');
const { resolveLogo } = require('../site/js/assets/registry.js');

const SITE = 'https://www.mosport.app';
const DEFAULT_SITE_ROOT = path.resolve(__dirname, '..', 'site');
const X_LIMIT = 280, THREADS_LIMIT = 500, IG_LIMIT = 2200;
const SOURCE_ZH = '官方 NBA 賽果，ESPN 交叉核對。';
const SLATE_SOURCE_ZH = 'NBA 官方賽程';
// Never in any copy or card text: odds, probability, prediction or betting wording.
const FORBIDDEN = /%|％|勝率|機率|預測|預估|看好|winProb|probability|predict|odds|賠率|盤口|讓分|大小分|下注|投注|spread/i;
const SIZES = { square: [1080, 1080], portrait: [1080, 1350] };
const PER_PAGE = { square: 8, portrait: 6, slate: 10 };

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

/** Validate the published daily JSON and return the facts this module may use. Throws Blocked. */
function factsFrom(report) {
  if (!report || report.schema !== Report.SCHEMA) throw new Blocked('SCHEMA', report && report.schema);
  if (report.skip === true) throw new Blocked('REPORT_SKIPPED');
  if (!DAY_RE.test(report.leagueDay || '')) throw new Blocked('BAD_LEAGUE_DAY', report.leagueDay);
  if (!Array.isArray(report.finals) || !report.finals.length) throw new Blocked('NO_FINALS');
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
  return { leagueDay: report.leagueDay, slateDay: report.slateDay || null, timezone: report.timezone, finals, slate };
}

/* ---------- wording ---------- */
const nick = code => teamsApi().get(code).name.zh;
const full = code => { const t = teamsApi().get(code); return t.city.zh + t.name.zh; };
const md = day => Number(day.slice(5, 7)) + '/' + Number(day.slice(8, 10));
const score = g => g.awayScore + '–' + g.homeScore;
const twDate = iso => new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Taipei' }).format(new Date(iso));
const twTime = iso => new Intl.DateTimeFormat('en-GB', { timeZone: 'Asia/Taipei', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).format(new Date(iso));

function marker(day) { return 'MOSPORT daily report · ' + day; }
function canonicalUrl(day) { return SITE + '/daily.html?date=' + day; }
function shortUrl(day) { return 'mosport.app/daily.html?date=' + day; }
function finalsHead(f, short) { return (short ? 'NBA 終場' : 'NBA 終場比分') + '｜美東 ' + md(f.leagueDay) + '（客–主）'; }
/** Slate times are printed in Taipei time; both the ET league date and the Taipei date are named. */
function slateHead(f) {
  const tw = Array.from(new Set(f.slate.map(g => twDate(g.tipoff)))).map(md).join('–');
  return '下一輪賽程｜美東 ' + md(f.slateDay) + '（台北時間 ' + tw + '）';
}
function lineFull(g) { return full(g.away) + ' ' + g.away + ' ' + score(g) + ' ' + g.home + ' ' + full(g.home); }
function lineNick(g) { return nick(g.away) + ' ' + g.away + ' ' + score(g) + ' ' + g.home + ' ' + nick(g.home); }
function lineCode(g) { return g.away + ' ' + score(g) + ' ' + g.home; }
function slateLine(g) { return twTime(g.tipoff) + ' ' + nick(g.away) + ' ' + g.away + ' @ ' + g.home + ' ' + nick(g.home); }
const withHighlight = (line, g) => g.highlight ? line + '\n　· ' + g.highlight : line;

function fitChars(preferred, fallbacks, limit) {
  for (const t of [preferred].concat(fallbacks)) if (t.length <= limit) return t;
  throw new Blocked('COPY_TOO_LONG', String(limit));
}

function buildCopy(facts) {
  const f = facts, day = f.leagueDay, url = canonicalUrl(day);
  const count = '美東 ' + md(day) + ' 共 ' + f.finals.length + ' 場終場' + (f.slate.length ? '；下一輪 ' + f.slate.length + ' 場。' : '。');
  const x = fitWeighted(
    [marker(day), finalsHead(f, true), ...f.finals.map(lineNick), SOURCE_ZH, url].join('\n'),
    [
      [marker(day), finalsHead(f), ...f.finals.map(lineCode), SOURCE_ZH, url].join('\n'),
      [marker(day), count, SOURCE_ZH, url].join('\n')
    ],
    X_LIMIT
  );
  if (weightedLength(x) > X_LIMIT) throw new Blocked('X_TOO_LONG');
  const threadsUrl = Report.pageUrl(day, 'threads');
  const slateBlock = f.slate.length ? ['', slateHead(f), ...f.slate.map(slateLine)] : [];
  const threads = fitChars(
    [marker(day), finalsHead(f), ...f.finals.map(g => withHighlight(lineNick(g), g)), ...slateBlock, '', SOURCE_ZH, '完整日報 ' + threadsUrl].join('\n'),
    [
      [marker(day), finalsHead(f), ...f.finals.map(lineNick), ...slateBlock, '', SOURCE_ZH, '完整日報 ' + url].join('\n'),
      [marker(day), finalsHead(f), ...f.finals.map(lineNick), '', SOURCE_ZH, '完整日報 ' + url].join('\n'),
      [marker(day), finalsHead(f), ...f.finals.map(lineCode), '', SOURCE_ZH, url].join('\n'),
      [marker(day), count, SOURCE_ZH, url].join('\n')
    ],
    THREADS_LIMIT
  );
  // Instagram captions do not link; the daily page is reached from the profile (as in draft PR #84).
  const igTail = ['', SOURCE_ZH, '完整日報：個人檔案連結（Link in bio）', '', '#NBA #NBA賽果 #MOSPORT'];
  const instagram = fitChars(
    [marker(day), finalsHead(f), ...f.finals.map(g => withHighlight('• ' + lineFull(g), g)),
      ...(f.slate.length ? ['', slateHead(f), ...f.slate.map(g => '• ' + slateLine(g))] : []), ...igTail].join('\n'),
    [[marker(day), count, ...igTail].join('\n')],
    IG_LIMIT
  );
  const all = { x, threads, instagram };
  for (const [k, v] of Object.entries(all)) {
    if (!v.includes(marker(day))) throw new Blocked('MARKER_MISSING', k);
    const hits = forbiddenHits(v);
    if (hits.length) throw new Blocked('FORBIDDEN_WORDING', k + ' ' + hits.join(','));
  }
  return {
    x, threads, instagram, xUrl: url, threadsUrl,
    counts: {
      x: { weighted: weightedLength(x), limit: X_LIMIT },
      threads: { chars: threads.length, codePoints: [...threads].length, limit: THREADS_LIMIT },
      instagram: { chars: instagram.length, codePoints: [...instagram].length, limit: IG_LIMIT }
    }
  };
}

/* ---------- assets (registry-resolved, owned only) ---------- */
function characterUrl(siteRoot, name) {
  const registry = JSON.parse(fs.readFileSync(path.join(siteRoot, 'data/asset-registry.json'), 'utf8'));
  const id = 'character-' + name;
  const res = resolveLogo(registry, id, { mode: 'production', theme: 'light' });
  const entry = registry.logos[id];
  const v = entry && entry.versions.find(x => x.id === res.version);
  if (res.state !== 'art' || res.status !== 'ACTIVE' || res.rights !== 'OWNED' || !v ||
      !(v.content && v.content.kinds || []).includes('mosport-character') || !(v.provenance && v.provenance.approvedBy))
    throw new Blocked('CHARACTER_INELIGIBLE', id);
  const file = path.resolve(siteRoot, res.src);
  fs.accessSync(file, fs.constants.R_OK);
  return pathToFileURL(file).href;
}

/* ---------- cards ---------- */
function palette(away, home) {
  // Reuse the research board's rule (home keeps its primary; visitor switches when the two read as one).
  globalThis.MOSPORT_TEAMS = teamsApi();
  return require('../site/js/pages/research-board.js').palette(away, home);
}

function chunk(list, n) {
  const out = [];
  for (let i = 0; i < list.length; i += n) out.push(list.slice(i, i + n));
  return out;
}

function fontCss(siteRoot) {
  const font = f => pathToFileURL(path.join(siteRoot, 'assets/fonts', f)).href;
  return `@font-face{font-family:Anton;font-weight:400;src:url('${font('anton-latin-400-normal.woff2')}')}
@font-face{font-family:'Barlow Condensed';font-weight:700;src:url('${font('barlow-condensed-latin-700-normal.woff2')}')}
@font-face{font-family:'Barlow Condensed';font-weight:800;src:url('${font('barlow-condensed-latin-800-normal.woff2')}')}
@font-face{font-family:Inter;font-weight:500;src:url('${font('inter-latin-500-normal.woff2')}')}
@font-face{font-family:Inter;font-weight:700;src:url('${font('inter-latin-700-normal.woff2')}')}
@font-face{font-family:MoTC;font-weight:400;src:local('Noto Sans CJK TC Regular'),local('NotoSansCJKtc-Regular')}
@font-face{font-family:MoTC;font-weight:700;src:local('Noto Sans CJK TC Bold'),local('NotoSansCJKtc-Bold')}`;
}

/* Design D tokens (site/css/tokens.css, light theme) and research-board shapes, sized for 1080px cards. */
function baseCss(w, h) {
  return `*{margin:0;padding:0;box-sizing:border-box}
:root{--paper:#F3F1EB;--card:#FFFFFF;--ink:#0B1426;--ink2:#4D586A;--ink3:#7A8496;--rule:#D4D7DD;--navy:#0B1A3D;--orange:#F28A2E;--on:#FFFFFF;
--f-display:Anton,MoTC,sans-serif;--f-cond:'Barlow Condensed',MoTC,sans-serif;--f-text:Inter,MoTC,sans-serif;--f-tc:MoTC,sans-serif;--k:1}
html,body{width:${w}px;height:${h}px}
body{background:var(--paper);color:var(--ink);font-family:var(--f-text);overflow:hidden;font-variant-numeric:tabular-nums}
.page{height:100%;display:flex;flex-direction:column;padding:calc(56px * var(--k)) 60px calc(44px * var(--k));gap:calc(22px * var(--k))}
.top{display:flex;justify-content:space-between;align-items:center}
.brand{width:calc(118px * var(--k));height:calc(118px * var(--k));object-fit:contain;background:var(--card);border:1px solid var(--rule);border-radius:14px;padding:6px}
.meta{display:grid;justify-items:end;gap:10px}
.kicker{background:var(--navy);color:var(--on);font:700 calc(30px * var(--k))/1 var(--f-cond);letter-spacing:.08em;padding:9px 16px;border-radius:4px}
.date{font:800 calc(34px * var(--k))/1 var(--f-cond);letter-spacing:.04em;color:var(--ink2)}
h1{font:700 calc(76px * var(--k))/1.05 var(--f-tc);letter-spacing:.01em}
h1 small{display:block;margin-top:calc(10px * var(--k));font:700 calc(32px * var(--k))/1.1 var(--f-cond);color:var(--ink2);letter-spacing:.03em}
.grid{display:grid;gap:calc(14px * var(--k))}
.g{display:grid;grid-template-columns:1fr auto 1fr;background:var(--card);border:1px solid var(--rule);border-radius:10px;overflow:hidden}
.side{display:grid;grid-template-columns:1fr auto;align-items:center;gap:12px;padding:calc(14px * var(--k)) 22px;border-top:8px solid var(--team);min-width:0}
.side.home{grid-template-columns:auto 1fr;text-align:right}
.side.home .who{order:2}
.who{display:grid;gap:4px;min-width:0}
.who b{font:700 calc(36px * var(--k))/1.1 var(--f-tc);white-space:nowrap;overflow:hidden}
.who i{font:800 calc(28px * var(--k))/1 var(--f-cond);font-style:normal;letter-spacing:.06em;color:var(--ink2)}
.pts{font:400 calc(78px * var(--k))/1 var(--f-display);letter-spacing:.01em;color:var(--ink3)}
.won .pts{color:var(--ink)}
.mid{display:grid;place-items:center;padding:0 10px;border-inline:1px solid var(--rule);font:700 calc(24px * var(--k))/1.1 var(--f-tc);color:var(--ink2);writing-mode:vertical-rl;letter-spacing:.2em}
.hl{grid-column:1 / -1;border-top:1px solid var(--rule);padding:10px 22px;font:500 calc(26px * var(--k))/1.3 var(--f-text);color:var(--ink2)}
.sq .grid{grid-template-columns:1fr 1fr;align-items:start}
.sq .g{grid-template-columns:1fr 1fr}
.sq .mid{display:none}
.sq .side,.sq .side.home{grid-template-columns:1fr;justify-items:center;text-align:center;gap:6px;padding:calc(14px * var(--k)) 10px calc(12px * var(--k))}
.sq .side + .side{border-inline-start:1px solid var(--rule)}
.sq .side.home .who{order:0}
.sq .who{justify-items:center}
.sq .who b{font-size:calc(30px * var(--k))}
.sq .pts{font-size:calc(70px * var(--k))}
.slate .row{display:grid;grid-template-columns:calc(150px * var(--k)) 1fr auto 1fr;align-items:center;background:var(--card);border:1px solid var(--rule);border-radius:10px;overflow:hidden}
.slate .t{font:400 calc(46px * var(--k))/1 var(--f-display);padding:calc(14px * var(--k)) 18px;background:var(--navy);color:var(--on);height:100%;display:grid;place-items:center}
.slate .tm{display:flex;align-items:center;gap:12px;padding:calc(12px * var(--k)) 20px;border-top:8px solid var(--team);height:100%;min-width:0}
.slate .tm.home{justify-content:flex-end}
.slate .tm b{font:700 calc(32px * var(--k))/1.1 var(--f-tc);white-space:nowrap}
.slate .tm i{font:800 calc(26px * var(--k))/1 var(--f-cond);font-style:normal;color:var(--ink2);letter-spacing:.06em}
.slate .at{font:800 calc(30px * var(--k))/1 var(--f-cond);color:var(--ink3);padding:0 6px}
.host{display:flex;align-items:center;gap:18px;margin-top:auto}
.host img{width:calc(132px * var(--k));height:calc(120px * var(--k));image-rendering:pixelated;flex:none}
.say{display:grid;gap:8px;justify-items:start}
.chip{background:var(--navy);color:var(--on);font:700 calc(24px * var(--k))/1 var(--f-cond);letter-spacing:.06em;padding:7px 12px;border-radius:999px;outline:3px solid var(--orange);outline-offset:-3px}
.bubble{background:var(--card);border:1px solid var(--rule);border-radius:12px;padding:12px 18px;font:700 calc(30px * var(--k))/1.3 var(--f-tc)}
.foot{display:flex;justify-content:space-between;align-items:flex-end;gap:20px;border-top:1px solid var(--rule);padding-top:calc(16px * var(--k))}
.url{font:800 calc(32px * var(--k))/1 var(--f-cond);letter-spacing:.03em;white-space:nowrap;overflow:hidden}
.src{font:500 calc(22px * var(--k))/1.35 var(--f-text);color:var(--ink2);text-align:right;white-space:nowrap;overflow:hidden}
.pg{font:800 calc(24px * var(--k))/1 var(--f-cond);color:var(--ink3);letter-spacing:.06em}`;
}

function side(g, which, pal) {
  const code = g[which], won = g[which + 'Score'] > g[(which === 'away' ? 'home' : 'away') + 'Score'];
  return `<div class="side ${which}${won ? ' won' : ''}" style="--team:${pal[which]}"><span class="who"><b data-fit>${esc(full(code))}</b><i>${esc(code)}</i></span><span class="pts">${esc(g[which + 'Score'])}</span></div>`;
}
function gameCard(g, square) {
  const pal = palette(g.away, g.home);
  return `<article class="g" data-game="${esc(g.nbaGameId)}">${side(g, 'away', pal)}${square ? '' : '<span class="mid">終場</span>'}${side(g, 'home', pal)}` +
    (g.highlight ? `<p class="hl">${esc(g.highlight)}</p>` : '') + '</article>';
}
function slateRow(g) {
  const pal = palette(g.away, g.home);
  const tm = (which) => `<span class="tm ${which}" style="--team:${pal[which]}">${which === 'home' ? `<i>${esc(g.home)}</i><b data-fit>${esc(full(g.home))}</b>` : `<b data-fit>${esc(full(g.away))}</b><i>${esc(g.away)}</i>`}</span>`;
  return `<article class="row" data-game="${esc(g.nbaGameId)}"><span class="t">${esc(twTime(g.tipoff))}</span>${tm('away')}<span class="at">@</span>${tm('home')}</article>`;
}

/**
 * One card page. kind: 'finals' | 'slate'; format: 'square' | 'portrait'.
 * page/pages number the carousel; the URL and source line are on every page.
 */
function cardHtml(facts, opt) {
  const siteRoot = opt.siteRoot || DEFAULT_SITE_ROOT;
  const [w, h] = SIZES[opt.format];
  const square = opt.format === 'square';
  const mark = brandMarkUrl(siteRoot);
  const finals = opt.kind === 'finals';
  const host = characterUrl(siteRoot, finals ? 'anchor' : 'reporter');
  const items = opt.items;
  const body = finals ? items.map(g => gameCard(g, square)).join('') : items.map(slateRow).join('');
  const title = finals ? 'NBA 終場比分' : 'NBA 下一輪賽程';
  const sub = finals
    ? '美東 ' + facts.leagueDay + ' · 共 ' + facts.finals.length + ' 場 · 左客右主'
    : '美東 ' + facts.slateDay + ' · 時間為台北時間 · 左客右主';
  const say = finals
    ? '美東 ' + md(facts.leagueDay) + ' 共 ' + facts.finals.length + ' 場終場比分'
    : '美東 ' + md(facts.slateDay) + ' 共 ' + facts.slate.length + ' 場，開賽時間如上';
  const who = finals ? 'Mosport 主播' : 'Mosport 場邊記者';
  const pg = opt.pages > 1 ? `<span class="pg">${opt.page} / ${opt.pages}</span>` : '';
  return `<!doctype html><html lang="zh-Hant-TW"><head><meta charset="utf-8"><style>${fontCss(siteRoot)}
${baseCss(w, h)}</style></head><body class="${square ? 'sq' : 'pt'}${finals ? '' : ' slate'}"><main class="page">
<header class="top"><img class="brand" src="${esc(mark)}" alt="MOSPORT"><div class="meta"><span class="kicker">${finals ? '每日賽果' : '賽程預告'}</span><span class="date">${esc(marker(facts.leagueDay).replace('MOSPORT daily report · ', 'DAILY REPORT · '))}</span>${pg}</div></header>
<h1>${esc(title)}<small>${esc(sub)}</small></h1>
<section class="grid">${body}</section>
<div class="host"><img src="${esc(host)}" alt=""><div class="say"><span class="chip">${esc(who)}</span><span class="bubble">${esc(say)}</span></div></div>
<footer class="foot"><span class="url" data-fit>${esc(shortUrl(facts.leagueDay))}</span><span class="src" data-fit>資料來源：${esc(finals ? SOURCE_ZH.replace(/。$/, '') : SLATE_SOURCE_ZH)}</span></footer>
</main></body></html>`;
}

/** Every card this report produces: IG carousel (portrait), and a square card for X / Threads. */
function cardPlan(facts) {
  const cards = [];
  const fin = chunk(facts.finals, PER_PAGE.portrait);
  const sl = chunk(facts.slate, PER_PAGE.slate);
  const igPages = fin.length + sl.length;
  let n = 0;
  fin.forEach(items => cards.push({ id: 'ig-card-' + String(++n).padStart(2, '0'), platform: 'instagram', kind: 'finals', format: 'portrait', items, page: n, pages: igPages }));
  sl.forEach(items => cards.push({ id: 'ig-card-' + String(++n).padStart(2, '0'), platform: 'instagram', kind: 'slate', format: 'portrait', items, page: n, pages: igPages }));
  const sq = chunk(facts.finals, PER_PAGE.square);
  sq.forEach((items, i) => cards.push({ id: 'square-card-' + String(i + 1).padStart(2, '0'), platform: 'x+threads', kind: 'finals', format: 'square', items, page: i + 1, pages: sq.length }));
  return cards;
}

/** Visible text of a card (tags and style removed), for wording checks without a browser. */
function cardText(htmlDoc) {
  return htmlDoc.replace(/<style[\s\S]*?<\/style>/g, ' ').replace(/<[^>]+>/g, ' ')
    .replace(/&amp;/g, '&').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&#39;/g, "'")
    .replace(/\s+/g, ' ').trim();
}

module.exports = {
  factsFrom, buildCopy, cardHtml, cardPlan, cardText, forbiddenHits, characterUrl, canonicalUrl, marker,
  SIZES, PER_PAGE, X_LIMIT, THREADS_LIMIT, IG_LIMIT, FORBIDDEN, Blocked, SOURCE_ZH
};
