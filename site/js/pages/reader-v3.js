/* Reader v3 facts: pure functions over the validated public model and the
   standings file. Nothing here invents a value: a missing input yields no item. */
(function (root) {
  'use strict';
  const isCount = v => Number.isInteger(v) && v >= 0;
  const safeUrl = v => typeof v === 'string' && /^https:\/\/[^\s"<>]+$/.test(v);
  const instant = v => typeof v === 'string' && Number.isFinite(Date.parse(v));
  // zh reads periods as 第一節…第四節 / 延長賽, 第二延長賽 …; en keeps Q1…Q4 / OT, OT2 …
  const ZH_ORD = ['一', '二', '三', '四', '五', '六', '七', '八', '九'];
  const periodLabel = (i, lang) => lang === 'zh'
    ? (i < 4 ? '第' + ZH_ORD[i] + '節' : (i > 4 ? '第' + (ZH_ORD[i - 4] || i - 3) : '') + '延長賽')
    : i < 4 ? 'Q' + (i + 1) : 'OT' + (i > 4 ? i - 3 : '');
  // Highest value wins; every tied team is named, never one picked silently.
  function leaders(entries) {
    const usable = entries.filter(e => Number.isFinite(e.measure));
    if (!usable.length) return null;
    const top = Math.max(...usable.map(e => e.measure));
    const tied = usable.filter(e => e.measure === top);
    const seen = new Set();
    return tied.filter(e => !seen.has(e.team + '|' + (e.period ?? '')) && seen.add(e.team + '|' + (e.period ?? '')));
  }
  /** Team-level numbers across the day's games that have an official box. */
  function teamNumbers(boxes) {
    boxes = boxes.filter(b => b && b.away && b.home);
    if (!boxes.length) return null;
    const sides = boxes.flatMap(b => ['away', 'home'].map(side => b[side]));
    const items = [];
    const quarter = leaders(sides.flatMap(t => (t.periods || []).map((pts, i) => ({ team: t.team, measure: pts, period: i }))));
    if (quarter) items.push({ key: 'quarter', leaders: quarter, value: String(quarter[0].measure) });
    const points = leaders(sides.map(t => ({ team: t.team, measure: (t.periods || []).reduce((a, b) => a + b, 0) })));
    if (points) items.push({ key: 'points', leaders: points, value: String(points[0].measure) });
    const three = leaders(sides.filter(t => Array.isArray(t.threePointers) && t.threePointers[1] > 0)
      .map(t => ({ team: t.team, measure: t.threePointers[0] / t.threePointers[1], made: t.threePointers })));
    if (three) items.push({ key: 'three', leaders: three, value: Math.round(three[0].measure * 100) + '%' });
    const boards = leaders(sides.filter(t => isCount(t.rebounds)).map(t => ({ team: t.team, measure: t.rebounds })));
    if (boards) items.push({ key: 'rebounds', leaders: boards, value: String(boards[0].measure) });
    return items.length ? { games: boxes.length, items } : null;
  }
  /** Validated standings, or null. A conference with any malformed row is dropped whole. */
  function readStandings(raw, isTeam) {
    if (!raw || typeof raw !== 'object' || raw.schema !== 'mosport-b/standings@1' || !raw.conferences ||
        typeof raw.conferences !== 'object' || !instant(raw.observedAt)) return null;
    const source = (Array.isArray(raw.sources) ? raw.sources : []).find(x => x && safeUrl(x.url) && instant(x.observedAt));
    if (!source) return null;
    const rowOk = r => r && typeof r === 'object' && isTeam(r.team) && isCount(r.wins) && isCount(r.losses) &&
      (r.gamesBack === undefined || (Number.isFinite(r.gamesBack) && r.gamesBack >= 0)) &&
      (r.streak === undefined || (r.streak && ['W', 'L'].includes(r.streak.type) && Number.isInteger(r.streak.count) && r.streak.count > 0));
    const conferences = {};
    for (const conf of ['East', 'West']) {
      const rows = raw.conferences[conf];
      if (Array.isArray(rows) && rows.length && rows.every(rowOk)) conferences[conf] = rows;
    }
    if (!Object.keys(conferences).length) return null;
    // A table rebuilt from official finals (`basis`) has no official tiebreak: its row order inside a
    // group tied on win% is ESPN's, so those rows get no distinct seed (Founder L2 decision pending).
    return { conferences, observedAt: raw.observedAt, source: { url: source.url, observedAt: source.observedAt },
      officialSeeds: !Object.prototype.hasOwnProperty.call(raw, 'basis') };
  }
  const winPct = r => r.wins / (r.wins + r.losses || 1);
  /** One { seed, tied } per row. Official tables: the row position. Otherwise teams tied on win%
      share the group's first position and are marked tied (shown "T-5", never 5 and 6). */
  function seeds(rows, official) {
    let first = 0;
    const out = rows.map((r, i) => {
      if (i > 0 && (official || winPct(r) !== winPct(rows[i - 1]))) first = i;
      return { seed: first + 1, tied: false };
    });
    out.forEach((s, i) => { s.tied = !official && out.some((o, j) => j !== i && o.seed === s.seed); });
    return out;
  }
  /** The first `n` rows, extended so a tied group is never cut at the display cutoff. */
  function shownRows(rows, official, n = 6) {
    const s = seeds(rows, official);
    let end = Math.min(n, rows.length);
    while (end < rows.length && s[end].tied && s[end].seed === s[end - 1].seed) end++;
    return rows.slice(0, end).map((r, i) => ({ ...r, ...s[i] }));
  }
  const seedLabel = (r, zh) => r.tied ? (zh ? '並' : 'T-') + r.seed : String(r.seed);
  /** Active streaks of at least `min` games, longest first. */
  function streakWatch(standings, min = 3, limit = 5) {
    if (!standings) return [];
    return Object.entries(standings.conferences).flatMap(([conf, rows]) => {
      const s = seeds(rows, standings.officialSeeds !== false);
      return rows.map((r, i) => ({ ...r, conf, ...s[i] }));
    })
      .filter(r => r.streak && r.streak.count >= min)
      .sort((a, b) => b.streak.count - a.streak.count || (a.streak.type === b.streak.type ? 0 : a.streak.type === 'W' ? -1 : 1) ||
        a.conf.localeCompare(b.conf) || a.seed - b.seed)
      .slice(0, limit);
  }
  const record = (box, side) => {
    const r = box && box[side] && box[side].record;
    return r && isCount(r.wins) && isCount(r.losses) ? r.wins + '-' + r.losses : null;
  };
  const arena = box => {
    const a = box && box.arena;
    if (!a || typeof a.name !== 'string' || !a.name.trim()) return null;
    return { name: a.name.trim(), city: typeof a.city === 'string' && a.city.trim() ? a.city.trim() : null };
  };
  // Team totals the official box may carry. A row renders only with both sides present.
  const STAT_ROWS = [
    ['steals', 'Steals', '抄截'], ['blocks', 'Blocks', '阻攻'], ['turnovers', 'Turnovers', '失誤', true],
    ['pointsOffTurnovers', 'Points off turnovers', '失誤得分'], ['pointsInPaint', 'Points in the paint', '禁區得分'],
    ['fastBreakPoints', 'Fast-break points', '快攻得分'], ['biggestLead', 'Largest lead', '最大領先']
  ];
  const countRows = box => STAT_ROWS.filter(([key]) => box && box.away && box.home && isCount(box.away[key]) && isCount(box.home[key]));
  /** Each tied 3PT leader with its own makes–attempts, never another team's line. */
  const shootingLines = leaders => leaders.map(e => ({ team: e.team, line: e.made[0] + '–' + e.made[1] }));
  /** A made/attempted line that cannot be read as a W-L record: 3PT 19/35 (54%) · 三分 19/35（54%）. */
  const threeLine = (made, lang) => {
    const pct = Math.round(made[0] / made[1] * 100);
    return lang === 'zh' ? '三分 ' + made[0] + '/' + made[1] + '（' + pct + '%）' : '3PT ' + made[0] + '/' + made[1] + ' (' + pct + '%)';
  };
  /** Every verified official box in the published index, as an observation the standings can lag
      (only boxes already observed at `now`). */
  const boxSources = (boxes, now) => Object.values(boxes && typeof boxes === 'object' ? boxes : {})
    .filter(box => box && instant(box.observedAt) && Date.parse(box.observedAt) <= Date.parse(now))
    .map(box => ({ observedAt: box.observedAt }));
  /** Standings lag when a final shown here, or any verified official box, was observed after them. */
  const standingsLag = (standings, finals) => !!standings && finals.some(source => source && instant(source.observedAt) &&
    Date.parse(source.observedAt) > Date.parse(standings.observedAt));
  const api = { shootingLines, threeLine, standingsLag, boxSources, teamNumbers, readStandings, streakWatch, seeds, shownRows, seedLabel, record, arena, countRows, periodLabel, STAT_ROWS };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.MOSPORT_READER_FACTS = api;
})(typeof window !== 'undefined' ? window : globalThis);

/* Reader v3 preview. Read the release catalog and the same validated models as the other pages. */
(function (root) {
  'use strict';
  if (typeof document === 'undefined') return;
  const F = root.MOSPORT_READER_FACTS;
  const A = root.MOSPORT_ANALYSIS_VIEW;
  const p = new URLSearchParams(location.search);
  const requested = p.get('game');
  const config = root.MOSPORT_CONFIG;
  const social = root.MOSPORT_SOCIAL_CARD;
  const editions = [...(config.editions || []), ...(config.seasonEditions || [])];
  const taipeiDate = new Intl.DateTimeFormat('en-CA', { timeZone:'Asia/Taipei' });
  const dateKey = value => taipeiDate.format(new Date(value));
  const openedAt = Date.now();
  const viewedGame = editions.find(e => e.id === requested);
  const dateParam = p.get('date');
  const date = viewedGame ? dateKey(viewedGame.tipoff) : /^\d{4}-\d{2}-\d{2}$/.test(dateParam || '') &&
    Number.isFinite(Date.parse(dateParam)) ? dateParam : dateKey(openedAt);
  const dayEditions = social ? [] : editions.filter(e => dateKey(e.tipoff) === date);
  const defaultId = dayEditions.find(e => Date.parse(e.availableAt) <= openedAt)?.id;
  const activeId = p.get('schedule') || (viewedGame && Date.parse(viewedGame.availableAt) <= openedAt ? viewedGame.id : defaultId);
  const records = new Map();
  // ?view=schedule: the same day board, date picker first and no cover (nav: Schedule).
  const scheduleView = p.get('view') === 'schedule' && !requested;
  let filter = 'all';
  const zh = c => c.lang === 'zh';
  const tr = (c, en, tw) => zh(c) ? tw : en;
  const mark = (c, code, size) => '<mo-team-logo code="' + c.esc(code) + '" size="' + size + '"></mo-team-logo>';
  const route = 'reader-v3.html';
  const link = (c, params) => {
    const url = new URL(c.href(route,params), location.href);
    if (!params?.game) url.searchParams.delete('schedule');
    if (params?.game) url.searchParams.delete('view');
    return c.esc(route + url.search);
  };
  const pathTo = (c, id) => link(c, { game: id, schedule: id });
  const team = (c, code) => c.esc(c.teamName(code, 'nick'));
  const fmt = (c, at, opts) => new Intl.DateTimeFormat(zh(c) ? 'zh-TW' : 'en-GB',
    Object.assign({ timeZone: 'Asia/Taipei', hourCycle: 'h23' }, opts)).format(new Date(at));
  const clock = (c, at) => fmt(c, at, { hour: '2-digit', minute: '2-digit' });
  const day = (c, at) => c.dateLabel(at);
  // The shell owns the active game's fetch and timed recheck. The board reads
  // only the other editions released for the selected Taipei date.
  for (const {id, availableAt} of dayEditions) {
    if (id === activeId || Date.parse(availableAt) > openedAt || p.has('fixture') || p.has('issue')) continue;
    const select = root.MOSPORT_PROVIDERS.select('schedule=' + id, root.MOSPORT_CONFIG);
    root.MOSPORT_PROVIDERS.load(select, (raw, extra) => {
      records.set(id, { raw, result: extra?.result });
      root.MOSPORT_APP?.render();
    });
  }

  // Standings are optional: a 404, a network error, `conferences: null` or a
  // malformed file all mean the standings and STREAK WATCH blocks are absent.
  let standings = null;
  if (!social && !p.has('fixture') && !p.has('issue')) {
    fetch('data/nba-standings.json', { cache: 'no-store' })
      .then(res => res.ok ? res.json() : null)
      .then(raw => {
        standings = F.readStandings(raw, code => !!root.MOSPORT_TEAMS.get(code));
        if (standings) patchStandings();
      })
      .catch(() => {});
  }

  function record(model, id, finalSource) {
    const g = model.meta?.scheduleOnly && model.schedule[0];
    if (!g || g.gameId !== id) return null;
    return { g, source: finalSource || g.source, stale: model.status === 'STALE' };
  }

  function dayRecords(c, now) {
    return dayEditions.filter(e => Date.parse(e.availableAt) <= Date.parse(now))
      .map(({id}) => {
        if (id === activeId) return record(c.issue, id, c.finalSource);
        const capture = records.get(id);
        if (!capture) return null;
        const model = root.MOSPORT_PIPELINE.run(capture.raw, {
          mode: 'production', now, pins: root.MOSPORT_RESULT_PINS, result: capture.result, gameBoxes: config.gameBoxes
        }).model;
        const finalSource = model.reason === 'FINAL' ? {
          url: capture.result.officialUrl, observedAt: capture.result.confirmations.nba.observedAt
        } : null;
        return record(model, id, finalSource);
      }).filter(Boolean)
      .sort((a,b) => Date.parse(a.g.tipoff) - Date.parse(b.g.tipoff) || a.g.gameId.localeCompare(b.g.gameId));
  }

  // Readers see results and times, never the verification state behind them.
  function status(c, g, stale) {
    if (stale) return tr(c, 'Schedule awaiting confirmation', '賽程待確認');
    return c.isFinal(g) ? c.T('final') : '';
  }
  const etClock = new Intl.DateTimeFormat('en-GB', {
    timeZone: 'America/New_York', hourCycle: 'h23', hour: '2-digit', minute: '2-digit'
  });
  const tipTime = (c, g) => clock(c,g.tipoff) + ' ' + c.T('taipei') +
    (social ? ' (ET ' + etClock.format(new Date(g.tipoff)) + ')' : '');
  const other = side => side === 'away' ? 'home' : 'away';
  const periodName = i => i < 4 ? String(i+1) : 'OT' + (i > 4 ? i-3 : '');
  // The shared Reader V3 header (app.js). Match detail sits under Schedule.
  const nav = (c, detail) => c.readerNav(detail || scheduleView ? 'schedule' : 'today', { date });
  function boardRow(c, g, side) {
    const pts = c.isFinal(g) ? '<b class="pts ' + (g.score[side] > g.score[other(side)] ? 'winner' : '') + '">' + g.score[side] + '</b>' : '';
    return '<div class="team-row">' + mark(c, g[side], 'xs') + '<span>' + team(c, g[side]) + '</span>' + pts + '</div>';
  }
  function rail(c, games, current) {
    return c.scoreStrip(tr(c,'Game scores','本期賽事'), games.map(({g, stale}) =>
      '<a class="chip" href="' + pathTo(c, g.gameId) + '"' + (current === g.gameId ? ' aria-current="page"' : '') + '><span class="chip-status">' +
      c.esc(status(c,g,stale) || tipTime(c,g)) + '</span>' + boardRow(c,g,'away') + boardRow(c,g,'home') + '</a>').join(''));
  }
  // One score table for every surface. Period columns appear only with a box;
  // the highest single-period score of the game is marked.
  function scoreTable(c, g, opts) {
    const final = c.isFinal(g), box = final && !opts.totalsOnly && g.box;
    const top = box ? Math.max(...box.away.periods, ...box.home.periods) : null;
    const head = box ? '<thead><tr><td></td>' + box.away.periods.map((_, i) => '<th scope="col">' + periodName(i) + '</th>').join('') +
      '<th scope="col">' + tr(c,'T','總') + '</th></tr></thead>' : '';
    const rows = ['away','home'].map(side => '<tr><th scope="row">' + (opts.logos ? mark(c, g[side], 'sm') : '') + '<span>' + team(c, g[side]) +
      (opts.records && recordOf(g,side) ? '<small class="rec">' + recordOf(g,side) + '</small>' : '') + '</span></th>' + (box ? box[side].periods.map(points => '<td' + (points === top ? ' class="hot"' : '') + '>' + points + '</td>').join('') : '') +
      (final ? '<td class="total"><b class="' + (opts.pts ? 'pts ' : '') + (g.score[side] > g.score[other(side)] ? 'winner' : '') + '">' + g.score[side] + '</b></td>' : '') +
      '</tr>').join('');
    // --periods lets a narrow card stack names above numbers; .ot marks overtime.
    return '<div class="ls-wrap"><table class="ls' + (box ? ' has-periods' + (box.away.periods.length > 5 ? ' ot ot2' : box.away.periods.length > 4 ? ' ot' : '') + '" style="--periods:' + box.away.periods.length : '') +
      '"><caption class="sr-only">' +
      (box ? tr(c,'Quarter scores','逐節比分') : tr(c,'Matchup','對戰')) + '</caption>' + head + '<tbody>' + rows + '</tbody></table></div>';
  }
  const recordOf = (g, side) => F.record(
    g.status === 'FINAL' ? g.box : { [side]: { record: g.allowAnalysis === false ? null : A.flags(g.gameId)?.pregameRecords?.[side] } }, side
  );
  const venue = g => F.arena(g.box);
  function source(c, record, label) {
    return '<a class="source" href="' + c.esc(record.source.url) + '" target="_blank" rel="noopener noreferrer">' +
      c.esc(label || 'NBA') + ' ↗</a> · ' +
      '<time datetime="' + c.esc(record.source.observedAt) + '">' + c.esc(c.dateTime(record.source.observedAt)) +
      ' ' + c.T('taipei') + '</time>';
  }
  function footer(c, games, single) {
    const latest = games.map(r => r.source).filter(Boolean).sort((a,b) => Date.parse(b.observedAt) - Date.parse(a.observedAt))[0];
    const line = !latest ? '' : single ? source(c,{source:latest}) : tr(c,'Source: NBA','資料來源：NBA') + ' · <time datetime="' + c.esc(latest.observedAt) + '">' +
      c.esc(c.dateTime(latest.observedAt)) + ' ' + c.T('taipei') + '</time>';
    return '<footer><div class="foot-inner"><b>MOSPORT</b><div class="foot-source">' + line + '</div></div></footer>';
  }
  function duo(c, g) {
    const final = c.isFinal(g);
    const mid = final ? '<span class="' + (g.score.away>g.score.home?'win':'') + '">' + g.score.away + '</span><i>–</i><span class="' + (g.score.home>g.score.away?'win':'') + '">' + g.score.home + '</span>'
      : '<span>' + clock(c,g.tipoff) + '</span>';
    const label = (side, text) => '<small>' + (recordOf(g,side) ? recordOf(g,side) + ' · ' : '') + text + '</small>';
    return '<div class="duo"><div class="duo-team">' + mark(c,g.away,'lg') + '<b>' + team(c,g.away) + '</b>' + label('away',tr(c,'Away','客隊')) +
      '</div><div class="duo-mid"><strong>' + mid + '</strong><small>' + (final ? c.T('final') : tr(c,'Taipei tip-off','台北開球')) +
      '</small></div><div class="duo-team">' + mark(c,g.home,'lg') + '<b>' + team(c,g.home) + '</b>' + label('home',tr(c,'Home','主隊')) + '</div></div>';
  }
  function calendar(c, date, today, now) {
    const dates = [...new Set(editions.filter(e => Date.parse(e.availableAt) <= Date.parse(now)).map(e => dateKey(e.tipoff)))].sort();
    const prev = dates.filter(d => d < date).pop(), next = dates.find(d => d > date);
    const short = d => c.dateLabel(d);
    const keep = scheduleView ? { view: 'schedule' } : {};
    const step = (d, label, before) => d ? '<a href="' + link(c,{ ...keep, date:d }) + '" aria-label="' + label + ' ' + short(d) + '">' +
      (before ? '‹ ' + short(d) : short(d) + ' ›') + '</a>' : '';
    // The native picker shows the browser's own locale format, so it sits invisibly over a
    // label in the site's format; clicking anywhere on the label opens the picker.
    return '<nav class="season-nav" id="season-calendar" aria-label="' + tr(c,'Game date','比賽日期') + '">' +
      step(prev, tr(c,'Previous game day','前一個比賽日'), true) +
      '<label class="day-pick"><span class="sr-only">' + tr(c,'Game date (Taipei)','比賽日期（台北）') + '</span>' +
      '<span class="day-pick-text" aria-hidden="true">' + c.esc(short(date)) + '</span><input type="date" data-reader-day value="' + date + '"' +
      (dates.length ? ' min="' + dates[0] + '" max="' + dates[dates.length-1] + '"' : '') + '></label>' +
      step(next, tr(c,'Next game day','下一個比賽日'), false) +
      (date === today ? '' : '<a href="' + link(c, keep) + '">' + c.T('today') + '</a>') + '</nav>';
  }

  function cupSchedule(c, now) {
    const pending = (config.pendingSchedule || []).filter(game => Date.parse(game.availableAt) <= Date.parse(now));
    if (!pending.length) return '';
    const heading = tr(c, 'NBA Cup matchups to be determined', 'NBA 盃待定對戰');
    const cards = pending.map(game => {
      const stage = game.stage === 'Semifinal' ? tr(c,'Semifinal','準決賽') : tr(c,'Championship','冠軍賽');
      const time = game.tipoff ? day(c,game.tipoff) + ' · ' + clock(c,game.tipoff) + ' ' + c.T('taipei') :
        tr(c,'ET ','美東 ') + c.dateLabel(game.leagueDay) + ' · ' + tr(c,'Tip-off time to be determined','開球時間待定');
      return '<a class="card" href="' + c.esc(game.url) + '"><div class="card-meta"><b>' + stage + '</b>' +
        '<span>' + c.esc(time) + '</span></div><div class="card-foot">' + tr(c,'NBA schedule','NBA 官方賽程') + ' ↗</div></a>';
    }).join('');
    return '<section class="board" aria-labelledby="cup-pending"><div class="board-head"><h2 id="cup-pending">' +
      heading + '</h2></div><div class="cards">' + cards + '</div></section>';
  }

  const timeOf = (c, at) => '<time datetime="' + c.esc(at) + '">' + c.esc(c.dateTime(at)) + ' ' + c.T('taipei') + '</time>';
  const boxed = (c, games) => games.filter(r => c.isFinal(r.g) && r.g.box);

  // Side rail. Each block exists only when its data does; none means no rail.
  function teamNumbersBlock(c, games) {
    const facts = F.teamNumbers(boxed(c,games).map(r => r.g.box));
    if (!facts) return '';
    const names = list => list.map(e => team(c,e.team)).join(' / ');
    const text = {
      quarter: l => l.map(e => team(c,e.team) + ' ' + F.periodLabel(e.period, c.lang)).join(' / ') + ' · ' + tr(c,'best quarter','單節最高'),
      points: l => names(l) + ' · ' + tr(c,'most points','最多得分'),
      // A tie names each team with its own makes and attempts.
      three: l => l.map(e => team(c,e.team) + ' · ' + c.esc(F.threeLine(e.made, c.lang))).join(' / '),
      rebounds: l => names(l) + ' · ' + tr(c,'most rebounds','最多籃板')
    };
    return '<section class="side-block" aria-labelledby="side-numbers"><h2 id="side-numbers">' + tr(c,"Today's team numbers",'今日球隊數字') +
      '</h2><ul class="side-list">' + facts.items.map(item => '<li>' + mark(c,item.leaders[0].team,'xs') + '<span>' + text[item.key](item.leaders) +
      '</span>' + (item.key === 'three' ? '' : '<b>' + c.esc(item.value) + '</b>') + '</li>').join('') + '</ul><p class="side-note">' +
      tr(c,'From ' + facts.games + ' official NBA box ' + (facts.games === 1 ? 'score' : 'scores'), '取自 ' + facts.games + ' 場 NBA 官方技術統計') + '</p></section>';
  }
  // Standings observed before a final on this page, or before any verified official box this site
  // holds, are never shown as current: an "as of" mark with the observation time only (no claim
  // about which results they include).
  let lagging = false;
  const lagsBehind = (c, games) => F.standingsLag(standings, games.filter(r => c.isFinal(r.g)).map(r => r.source)
    .concat(F.boxSources(config.gameBoxes, new Date().toISOString())));
  const lagNote = c => lagging ? '<p class="as-of"><b>' + c.esc(tr(c,'Standings as of ' + c.dateTime(standings.observedAt), '戰績截至 ' + c.dateTime(standings.observedAt))) + '</b></p>' : '';
  function streakBlock(c) {
    const rows = F.streakWatch(standings);
    if (!rows.length) return '';
    return '<section class="side-block" aria-labelledby="side-streaks"><h2 id="side-streaks">STREAK WATCH</h2>' + lagNote(c) + '<ul class="side-list">' +
      rows.map(r => '<li>' + mark(c,r.team,'xs') + '<span>' + team(c,r.team) + '</span><b class="streak streak-' + r.streak.type.toLowerCase() + '">' +
        r.streak.type + r.streak.count + '</b></li>').join('') + '</ul><p class="side-note">' + standingsSource(c) + '</p></section>';
  }
  function standingsSource(c) {
    // Readers get a standings page, not the raw data endpoint the automation reads. A table rebuilt
    // without stats.nba.com names ESPN, the source it was read from.
    const espn = /^https:\/\/[^/]*espn\.com\//.test(standings.source.url);
    return '<a class="source" href="' + (espn ? 'https://www.espn.com/nba/standings' : 'https://www.nba.com/standings') + '" target="_blank" rel="noopener noreferrer">' +
      (espn ? tr(c,'ESPN standings','ESPN 戰績') : tr(c,'NBA standings','NBA 戰績')) + ' ↗</a> · ' + timeOf(c,standings.observedAt);
  }
  function standingsBlock(c) {
    if (!standings) return '';
    const confs = [['East', tr(c,'East','東區')], ['West', tr(c,'West','西區')]].filter(([k]) => standings.conferences[k]);
    const gb = r => r.gamesBack === undefined ? '' : r.gamesBack === 0 ? '–' : String(r.gamesBack);
    return '<section class="side-block" aria-labelledby="side-standings"><h2 id="side-standings">' + tr(c,'Standings','戰績') + '</h2>' + lagNote(c) +
      confs.map(([key, label]) => '<table class="standings"><caption>' + label + '</caption><thead><tr><th scope="col"><span class="sr-only">' +
        tr(c,'Seed','排名') + '</span></th><th scope="col"><span class="sr-only">' + tr(c,'Team','球隊') + '</span></th><th scope="col">' +
        tr(c,'W-L','勝-敗') + '</th><th scope="col">' + tr(c,'GB','勝差') + '</th></tr></thead><tbody>' +
        F.shownRows(standings.conferences[key], standings.officialSeeds !== false).map(r => '<tr><td' +
          (r.tied ? ' title="' + c.esc(tr(c,'Tied on win%: no official tiebreak yet','勝率相同：尚無官方排名')) + '"' : '') + '>' +
          F.seedLabel(r, zh(c)) + '</td><th scope="row"><div class="tm">' + mark(c,r.team,'xs') + '<span>' + team(c,r.team) +
          '</span></div></th><td>' + r.wins + '-' + r.losses + '</td><td>' + gb(r) + '</td></tr>').join('') + '</tbody></table>').join('') +
      '<p class="side-note">' + standingsSource(c) + '</p></section>';
  }
  function sideRail(c, games) {
    lagging = lagsBehind(c, games);
    const blocks = teamNumbersBlock(c,games) + streakBlock(c) + standingsBlock(c);
    return blocks ? '<aside class="side" aria-label="' + tr(c,'Numbers and standings','數字與戰績') + '">' + blocks + '</aside>' : '';
  }

  // Cover lines: facts only, at most three. A STREAK WATCH line from standings,
  // then the closest finals other than the featured game.
  function coverLines(c, games, lead) {
    const lines = [];
    const top = F.streakWatch(standings, 3, 1)[0];
    if (top) {
      const conf = top.conf === 'East' ? tr(c,'East','東區') : tr(c,'West','西區');
      lines.push({ label: 'STREAK WATCH', kind: 'streak',
        head: tr(c, team(c,top.team) + ': ' + top.streak.count + (top.streak.type === 'W' ? ' straight wins' : ' straight losses'),
          team(c,top.team) + ' ' + top.streak.count + (top.streak.type === 'W' ? ' 連勝' : ' 連敗')),
        deck: tr(c, top.wins + '-' + top.losses + ' · ' + conf + (top.tied ? ' T-' : ' No. ') + top.seed,
          top.wins + '-' + top.losses + '，' + conf + (top.tied ? '並列第 ' : '第 ') + top.seed) +
          (lagsBehind(c, games) ? tr(c, ' · standings as of ', '・戰績截至 ') + c.dateTime(standings.observedAt) : '') });
    }
    const finals = games.filter(r => c.isFinal(r.g) && r.g.gameId !== lead?.gameId && r.g.score.away !== r.g.score.home)
      .sort((a,b) => Math.abs(a.g.score.away - a.g.score.home) - Math.abs(b.g.score.away - b.g.score.home) || a.g.gameId.localeCompare(b.g.gameId));
    for (const {g} of finals) {
      if (lines.length >= 3) break;
      const win = g.score.away > g.score.home ? 'away' : 'home', lose = other(win);
      let deck = '';
      if (g.box) {
        const periods = g.box[win].periods, best = Math.max(...periods), at = periods.indexOf(best);
        deck = tr(c, team(c,g[win]) + ' scored ' + best + ' in ' + F.periodLabel(at, 'en') + '.', team(c,g[win]) + ' ' + F.periodLabel(at, 'zh') + '攻下 ' + best + ' 分。');
      }
      lines.push({ label: c.T('final'), kind: 'final', href: pathTo(c,g.gameId),
        head: team(c,g[win]) + ' ' + g.score[win] + '–' + g.score[lose] + ' ' + team(c,g[lose]), deck });
    }
    if (!lines.length) return '';
    return '<ul class="cover-lines">' + lines.map(l => '<li class="cl-' + l.kind + '">' + (l.href ? '<a href="' + l.href + '">' : '') +
      '<b class="cl-label">' + c.esc(l.label) + '</b><span class="cl-head">' + l.head + '</span>' + (l.deck ? '<span class="cl-deck">' + l.deck + '</span>' : '') +
      (l.href ? '</a>' : '') + '</li>').join('') + '</ul>';
  }

  // Standings arrive after the page is drawn. Replace only the side rail and
  // the cover lines so keyboard focus elsewhere on the page is kept.
  let shownToday = null;
  function swap(parent, selector, html, place) {
    const old = parent.querySelector(selector);
    const tpl = document.createElement('template');
    tpl.innerHTML = html;
    const next = tpl.content.firstElementChild;
    const focused = old && old.contains(document.activeElement) ? document.activeElement.getAttribute('href') : null;
    if (old && next) old.replaceWith(next);
    else if (old) old.remove();
    else if (next) place(next);
    if (next) root.MOSPORT_REFRESH_SLOTS?.(next);
    if (focused) {
      // The focused link survives: keep it. If it was pushed out, go to the same
      // game's board card, else to the replacing region itself.
      const same = el => [...el.querySelectorAll('a[href]')].find(x => x.getAttribute('href') === focused);
      const cardLink = same(document.querySelector('.cards') || document.createElement('i'));
      const cardToggle = cardLink?.closest('.card')?.querySelector('.card-toggle');
      const target = (next && same(next)) || cardToggle || next;
      if (target === next && next) next.setAttribute('tabindex', '-1');
      target?.focus();
    }
    return !!next;
  }
  function patchStandings() {
    const board = document.querySelector('section.board > .board-main')?.parentElement;
    const mastCol = document.querySelector('.cover .mast-col');
    if (!shownToday || !board || (!mastCol && !scheduleView)) return;
    const { c, games, lead } = shownToday;
    board.classList.toggle('has-side', swap(board, ':scope > aside.side', sideRail(c,games), el => board.append(el)));
    if (mastCol) swap(mastCol, ':scope > .cover-lines', coverLines(c,games,lead), el => mastCol.append(el));
  }

  function today(c, games, date, currentDay, now) {
    const lead = games[0]?.g;
    const categories = { all: tr(c,'All','全部'), live: c.T('live'), final: c.T('final') };
    const matches = (mode,r) => mode === 'all' || (mode === 'final' ? c.isFinal(r.g) : !r.stale && r.g.status === 'LIVE');
    const counts = Object.fromEntries(Object.keys(categories).map(key => [key, games.filter(r => matches(key,r)).length]));
    if (!counts[filter]) filter = 'all';
    const cards = games.filter(r => matches(filter,r));
    const updated = day(c,date + 'T12:00:00+08:00');
    const issueDate = social?.kind === 'results' ? 'ET ' + social.leagueDay : c.esc(updated) + ' · ' + c.T('taipei');
    const mast = '<div class="mast"><div class="issue"><b>NBA GAME DAY</b> · ' + issueDate + '</div><h1>MOSPORT</h1><p class="slogan">MORE THAN SPORT</p>' +
      '<p class="coach">BE YOUR OWN COACH</p></div>';
    const featured = lead ? '<a class="lead" href="' + pathTo(c,lead.gameId) + '"><div class="lead-top"><b>' + tr(c,'Featured matchup','本期焦點') +
      '</b><span>' + c.esc([status(c,lead,games[0].stale) || tipTime(c,lead), venue(lead)?.name].filter(Boolean).join(' · ')) + '</span></div>' + duo(c,lead) +
      (!social && lead.box ? scoreTable(c,lead,{}) : '') +
      (social ? '' : '<span class="action">' + (c.isFinal(lead) ? tr(c,'Game stats','看比賽數據') : tr(c,'Open matchup','進入比賽')) + ' →</span>') + '</a>' : '';
    const heading = '<h2>' + (scheduleView ? tr(c,'SCHEDULE','賽程') : date === currentDay ? 'TODAY' : 'GAME DAY') + (games.length ? ' <small>' +
      tr(c, games.length + (games.length === 1 ? ' game' : ' games'), (date === currentDay ? '今日 ' : '') + games.length + ' 場') + '</small>' : '') + '</h2>';
    // A filter that would show nothing is not offered.
    const shown = Object.keys(categories).filter(key => key === 'all' || counts[key]);
    const filters = shown.length > 1 ? '<div class="filters" aria-label="' + tr(c,'Game filter','篩選賽事') + '">' +
      shown.map(key => '<button type="button" data-act="filter" data-filter="' + key +
        '" aria-pressed="' + (filter === key) + '">' + categories[key] + ' ' + counts[key] + '</button>').join('') + '</div>' : '';
    const listing = cards.map(({g, stale}) => {
      const label = status(c,g,stale);
      const final = c.isFinal(g);
      const { summary, analysis, hasPick, hasCheck } = A.listCard(c, g, final);
      const id = c.esc(g.gameId);
      const panel = 'card-analysis-' + id;
      const matchup = [g.away, g.home].map(code => c.teamName(code, 'nick')).join(' · ');
      const upcoming = !stale && g.status === 'SCHEDULED' && Date.parse(g.tipoff) > Date.parse(now);
      const tip = (upcoming ? A.cardIcon('clock') : '') + c.esc(tipTime(c,g));
      const venueName = venue(g)?.name;
      return '<article class="card' + (final ? ' is-final' : '') + '" data-game="' + id + '"><div class="card-overview"><div class="card-meta">' +
        (label ? '<b>' + (final && !stale ? A.cardIcon('flag') : '') + c.esc(label) + '</b>' : '') +
        '<span>' + (venueName ? c.esc(venueName) + ' · ' : '') + tip + '</span></div>' +
        scoreTable(c,g,{logos:true,pts:true,records:true,totalsOnly:!!social}) + summary +
        // Social card: a missing pick or result is always worded "unavailable", never as a check status (Abstained).
        // allowPick false (no official engine pick exists for the card): the pick slot is removed, nothing is printed.
        (social ? ((g.allowPick !== false && (!hasPick || (final && !hasCheck))) ? '<p class="card-pick-status">' +
          (final ? 'Pick result unavailable' : 'Pregame pick unavailable') + '</p>' : '') +
          (['away','home'].every(side => recordOf(g,side)) ? '' : '<p class="card-pick-status">Team record unavailable</p>') +
          '</div></article>' : '<button class="card-toggle" type="button" data-act="card-analysis" aria-expanded="false" aria-controls="' + panel +
        '" aria-label="' + c.esc(tr(c,'Analysis','分析') + ' · ' + matchup) + '"><span aria-hidden="true"></span></button></div>' +
        '<div class="card-analysis" id="' + panel + '" inert aria-hidden="true"><div><div class="card-analysis-content">' + analysis +
        '<a class="action" href="' + pathTo(c,g.gameId) + '">' + A.cardIcon('article') + tr(c,'Read the full analysis','看完整分析') + ' →</a></div></div></div></article>');
    });
    // data-layout: the arrangement for this many games (reader-v3.css). Boxes keep their content height.
    const socialLayout = games.length <= 3 ? 'rows-l' : games.length <= 5 ? 'rows-m' : games.length <= 8 ? 'cols-2' : games.length <= 12 ? 'cols-3' : 'cols-4';
    if (social) return '<main class="social-card" data-games="' + games.length + '" data-layout="' + socialLayout + '"><section class="cover"><div class="cover-inner">' +
      mast + featured + '</div></section>' +
      '<section class="board"><div class="board-head"><h2>' + c.esc(social.title) +
      '</h2><span>' + games.length + (games.length === 1 ? ' GAME' : ' GAMES') +
      '</span></div><div class="cards">' + listing.join('') + '</div></section></main>' +
      '<footer><div class="foot-inner"><b>mosport.app</b><div class="foot-source">' +
      (social.kind === 'schedule' ? 'Source: Official NBA schedule' : 'Source: Official NBA results, cross-checked with ESPN') +
      '</div></div></footer>';
    const message = tr(c,'No games on this date.','這天沒有比賽。');
    const side = sideRail(c,games);
    shownToday = { c, games, lead };
    // Schedule view: no cover; the date picker opens the board.
    const cover = scheduleView ? '' : '<section class="cover"><div class="cover-inner">' +
      '<div class="mast-col">' + mast + coverLines(c,games,lead) + '</div>' + featured + '</div></section>';
    return nav(c,false) + (games.length ? rail(c,games) : '') + '<main' + (scheduleView ? ' class="schedule-view"' : '') + '>' + cover +
      '<section class="board' + (side ? ' has-side' : '') + '"><div class="board-main">' + (scheduleView ? calendar(c,date,currentDay,now) : '') + '<div class="board-head">' +
      heading + filters + '</div>' + (games.length ? '<p class="card-legend">' +
      tr(c,'Mosport picks a side using a fixed pregame rule. Open a game for the reasoning and postgame review.',
        'Mosport 依固定賽前規則選邊，點開比賽看依據與賽後檢討。') + '</p>' : '') + (scheduleView ? '' : calendar(c,date,currentDay,now)) + '<div class="cards">' + (cards.length ? listing.join('') : '<p role="status">' + message + '</p>') +
      '</div></div>' + side + '</section>' + (date === currentDay ? '' : cupSchedule(c,now)) + '</main>' + footer(c,games);
  }

  // Team totals as mirrored bars. Shooting rows compare by percentage, counts by value.
  function teamStats(c, game) {
    const box = game.box;
    if (!box) return '';
    // No attempts means no percentage: the figure is left out, never shown as 0%.
    const pct = ([made, attempted]) => attempted ? Math.round(made / attempted * 100) : null;
    const shooting = v => v[0] + '–' + v[1] + (pct(v) === null ? '' : ' · ' + pct(v) + '%');
    const metrics = [
      ['fieldGoals', tr(c,'Field goals','投籃'), shooting, pct],
      ['threePointers', tr(c,'3-pointers','三分球'), shooting, pct],
      ['freeThrows', tr(c,'Free throws','罰球'), shooting, pct],
      ['rebounds', tr(c,'Rebounds','籃板'), String, Number],
      ['assists', tr(c,'Assists','助攻'), String, Number],
      ...F.countRows(box).map(([key, en, zhLabel, lower]) => [key, tr(c,en,zhLabel), String, Number, lower])
    ];
    // Turnovers: fewer is better, so the lower side is the one emphasised.
    const rows = metrics.map(([key, label, format, measure, lower]) => ({ label, lower,
      away: { text: format(box.away[key]), value: measure(box.away[key]) }, home: { text: format(box.home[key]), value: measure(box.home[key]) } }));
    return '<section class="match-box" aria-labelledby="box-heading"><div class="box-head"><h2 id="box-heading">' +
      tr(c,'Team stats','球隊數據') + '</h2>' + A.teamsHead(c,game.away,game.home) + '</div>' + A.mirrorTable(c,box.away.team,box.home.team,rows) + '<p class="box-source">' +
      source(c,{source:{url:box.officialUrl,observedAt:box.observedAt}},tr(c,'Official NBA box score','NBA 官方技術統計')) + '</p></section>';
  }

  function match(c, entry, games, date) {
    const g = entry.g;
    const others = games.filter(r => r.g.gameId !== g.gameId);
    const stale = status(c,g,entry.stale);
    const hero = '<section class="match-hero"><div class="match-inner"><div class="match-meta"><a href="' +
      link(c,{date, view:'schedule'}) + '">‹ ' + c.T('schedule') + '</a><span>' + c.esc([venue(g) && [venue(g).name, venue(g).city].filter(Boolean).join(', '), c.T('taipei') + ' ' + c.dateTime(g.tipoff)].filter(Boolean).join(' · ')) + '</span></div><h1 class="sr-only">' +
      c.esc(c.teamName(g.away) + ' @ ' + c.teamName(g.home)) + '</h1>' + duo(c,g) +
      (g.box ? scoreTable(c,g,{}) : '') +
      (entry.stale ? '<p class="margin">' + c.esc(stale) + '</p>' : '') + '</div></section>';
    const side = others.length ? '<aside class="others"><h2>' + tr(c,'Other games','同日其他比賽') + '</h2>' +
      others.map(({g:o}) => '<a href="' + pathTo(c,o.gameId) + '">' + scoreTable(c,{ ...o, box:null },{logos:true}) +
        (c.isFinal(o) ? '' : '<span class="when">' + clock(c,o.tipoff) + '</span>') + '</a>').join('') + '</aside>' : '';
    // Public analysis: pregame stays as frozen; the postgame entry only with the same verified final.
    const vm = A.load(g.gameId, () => root.MOSPORT_APP?.render());
    const sameFinal = vm?.postgame && c.isFinal(g) && vm.postgame.final.away === g.score.away && vm.postgame.final.home === g.score.home;
    // Founder-approved originals (allowlisted, digest-checked) sit above the template facts and research card.
    const ed = A.loadEditorial(g.gameId, () => root.MOSPORT_APP?.render());
    // A's locked research rows (digest-checked) as the pregame research board; identity is re-checked against this game,
    // and a game whose schedule is stale (postponed, changed) hides the board.
    const rv = A.loadResearch(g.gameId, () => root.MOSPORT_APP?.render());
    const board = rv && !entry.stale && rv.away === g.away && rv.home === g.home && root.MOSPORT_RESEARCH_BOARD ? root.MOSPORT_RESEARCH_BOARD.render(c,rv) : '';
    const analysis = (vm && sameFinal ? A.postgameEntry(c,vm) : '') + board + A.editorialPregame(c,ed) + (vm ? A.pregame(c,vm) : '');
    const primary = analysis + teamStats(c,g);
    return nav(c,true) + rail(c,games,g.gameId) + '<main>' + hero + '<div class="match-content' + (primary ? '' : ' only-side') + '">' +
      (primary ? '<div class="match-primary">' + primary + '</div>' : '') + side +
      '</div></main>' + footer(c,[entry],true);
  }

  root.MOSPORT_PAGE = {
    id: 'today',
    defaultSchedule: () => activeId,
    render(c) {
      shownToday = null;
      const now = new Date().toISOString();
      const currentDay = dateKey(now);
      if (p.has('fixture') || p.has('issue')) return nav(c,false) + c.stateMessage(c.issue,{ scheduleLink:false });
      if (social) return today(c,social.games,social.taipeiDate,currentDay,now);
      const games = dayRecords(c,now);
      if (!requested) return today(c,games,date,currentDay,now);
      const entry = games.find(r => r.g.gameId === requested);
      return entry ? match(c,entry,games,date) : nav(c,true) + '<main class="board"><p role="status">' +
        tr(c,'This matchup is not available.','找不到這場比賽。') +
        '</p><a href="' + link(c) + '">‹ ' + c.T('today') + '</a></main>';
    },
    onAct(action, button, render) {
      if (action === 'card-analysis') {
        const expanded = button.getAttribute('aria-expanded') === 'true';
        button.setAttribute('aria-expanded', String(!expanded));
        const panel = document.getElementById(button.getAttribute('aria-controls'));
        panel.inert = expanded;
        panel.setAttribute('aria-hidden', String(expanded));
        return;
      }
      if (action !== 'filter') return;
      filter = button.dataset.filter;
      render();
      document.querySelector('[data-filter="' + filter + '"]')?.focus();
    }
  };

  // The visible date label opens the native picker (Chromium/Safari showPicker).
  document.addEventListener('click', e => {
    const input = e.target.closest && e.target.closest('.day-pick')?.querySelector('[data-reader-day]');
    if (input && typeof input.showPicker === 'function') { try { input.showPicker(); } catch (err) { /* not user-activated */ } }
  });
  document.addEventListener('change', e => {
    if (!e.target.matches('[data-reader-day]') || !/^\d{4}-\d{2}-\d{2}$/.test(e.target.value)) return;
    const next = new URLSearchParams(location.search);
    next.set('date',e.target.value);
    next.delete('game');
    next.delete('schedule');
    next.set('lang',root.MOSPORT_APP.state.lang);
    next.set('theme',root.MOSPORT_APP.state.theme);
    location.search = next.toString();
  });
})(typeof window !== "undefined" ? window : globalThis);
