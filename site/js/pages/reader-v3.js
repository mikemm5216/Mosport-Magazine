/* Reader v3 preview. Read the release catalog and the same validated models as the other pages. */
(function (root) {
  'use strict';
  const p = new URLSearchParams(location.search);
  const requested = p.get('game');
  const config = root.MOSPORT_CONFIG;
  const editions = [...(config.editions || []), ...(config.seasonEditions || [])];
  const taipeiDate = new Intl.DateTimeFormat('en-CA', { timeZone:'Asia/Taipei' });
  const dateKey = value => taipeiDate.format(new Date(value));
  const openedAt = Date.now();
  const viewedGame = editions.find(e => e.id === requested);
  const dateParam = p.get('date');
  const date = viewedGame ? dateKey(viewedGame.tipoff) : /^\d{4}-\d{2}-\d{2}$/.test(dateParam || '') &&
    Number.isFinite(Date.parse(dateParam)) ? dateParam : dateKey(openedAt);
  const dayEditions = editions.filter(e => dateKey(e.tipoff) === date);
  const defaultId = dayEditions.find(e => Date.parse(e.availableAt) <= openedAt)?.id;
  const activeId = p.get('schedule') || (viewedGame && Date.parse(viewedGame.availableAt) <= openedAt ? viewedGame.id : defaultId);
  const records = new Map();
  let filter = 'all';
  const zh = c => c.lang === 'zh';
  const tr = (c, en, tw) => zh(c) ? tw : en;
  const mark = (c, code, size) => '<mo-team-logo code="' + c.esc(code) + '" size="' + size + '"></mo-team-logo>';
  const route = 'reader-v3.html';
  const link = (c, params) => {
    const url = new URL(c.href(route,params), location.href);
    if (!params?.game) url.searchParams.delete('schedule');
    return c.esc(route + url.search);
  };
  const pathTo = (c, id) => link(c, { game: id, schedule: id });
  const team = (c, code) => c.esc(c.teamName(code, 'nick'));
  const fmt = (c, at, opts) => new Intl.DateTimeFormat(zh(c) ? 'zh-TW' : 'en-GB',
    Object.assign({ timeZone: 'Asia/Taipei', hourCycle: 'h23' }, opts)).format(new Date(at));
  const clock = (c, at) => fmt(c, at, { hour: '2-digit', minute: '2-digit' });
  const day = (c, at) => fmt(c, at, { month: 'short', day: 'numeric', year: 'numeric' });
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
  const tipTime = (c, g) => clock(c,g.tipoff) + ' ' + c.T('taipei');
  const other = side => side === 'away' ? 'home' : 'away';
  const periodName = i => i < 4 ? String(i+1) : 'OT' + (i > 4 ? i-3 : '');
  function nav(c, detail) {
    return '<header class="nav"><div class="nav-inner"><a href="' + link(c) + '" class="brand">' +
      '<mo-brand-logo tone="on-dark"></mo-brand-logo>MOSPORT</a><nav aria-label="' + c.esc(c.T('navLabel')) +
      '"><a href="' + link(c) + '"' + (detail ? '' : ' aria-current="page"') + '>' + c.T('today') +
      '</a><a href="' + link(c,{date}) + '#season-calendar">' + c.T('schedule') +
      '</a><a href="' + c.esc(c.href('daily.html')) + '">' + c.T('daily') + '</a>' +
      '<a href="' + c.esc(c.href('review.html')) + '">' + c.T('review') + '</a></nav>' +
      '<div class="sports"><span>NBA</span><button type="button" data-act="note" data-note="note_sport">MLB <small>' + c.T('comingSoon') +
      '</small></button><button type="button" data-act="note" data-note="note_sport">CPBL <small>' + c.T('comingSoon') +
      '</small></button></div>' + c.utilButtons() + '</div></header>';
  }
  function boardRow(c, g, side) {
    const pts = c.isFinal(g) ? '<b class="pts ' + (g.score[side] > g.score[other(side)] ? 'winner' : '') + '">' + g.score[side] + '</b>' : '';
    return '<div class="team-row">' + mark(c, g[side], 'xs') + '<span>' + team(c, g[side]) + '</span>' + pts + '</div>';
  }
  function rail(c, games, current) {
    return '<div class="rail" aria-label="' + tr(c,'Game scores','本期賽事') + '"><div class="rail-inner">' + games.map(({g, stale}) =>
      '<a class="chip" href="' + pathTo(c, g.gameId) + '"' + (current === g.gameId ? ' aria-current="page"' : '') + '><span class="chip-status">' +
      c.esc(status(c,g,stale) || tipTime(c,g)) + '</span>' + boardRow(c,g,'away') + boardRow(c,g,'home') + '</a>').join('') + '</div></div>';
  }
  // One score table for every surface. Period columns appear only with a box;
  // the highest single-period score of the game is marked.
  function scoreTable(c, g, opts) {
    const final = c.isFinal(g), box = final && g.box;
    const top = box ? Math.max(...box.away.periods, ...box.home.periods) : null;
    const head = box ? '<thead><tr><td></td>' + box.away.periods.map((_, i) => '<th scope="col">' + periodName(i) + '</th>').join('') +
      '<th scope="col">' + tr(c,'T','總') + '</th></tr></thead>' : '';
    const rows = ['away','home'].map(side => '<tr><th scope="row">' + (opts.logos ? mark(c, g[side], 'sm') : '') + '<span>' + team(c, g[side]) +
      '</span></th>' + (box ? box[side].periods.map(points => '<td' + (points === top ? ' class="hot"' : '') + '>' + points + '</td>').join('') : '') +
      (final ? '<td class="total"><b class="' + (opts.pts ? 'pts ' : '') + (g.score[side] > g.score[other(side)] ? 'winner' : '') + '">' + g.score[side] + '</b></td>' : '') +
      '</tr>').join('');
    return '<div class="ls-wrap"><table class="ls' + (box ? ' has-periods' : '') + '"><caption class="sr-only">' +
      (box ? tr(c,'Quarter scores','逐節比分') : tr(c,'Matchup','對戰')) + '</caption>' + head + '<tbody>' + rows + '</tbody></table></div>';
  }
  function source(c, record, label) {
    return '<a class="source" href="' + c.esc(record.source.url) + '" target="_blank" rel="noopener noreferrer">' +
      c.esc(label || 'NBA') + ' ↗</a> · ' +
      '<time datetime="' + c.esc(record.source.observedAt) + '">' + c.esc(fmt(c,record.source.observedAt,{month:'2-digit',day:'2-digit',hour:'2-digit',minute:'2-digit'})) +
      ' ' + c.T('taipei') + '</time>';
  }
  function footer(c, games, single) {
    const latest = games.map(r => r.source).filter(Boolean).sort((a,b) => Date.parse(b.observedAt) - Date.parse(a.observedAt))[0];
    const line = !latest ? '' : single ? source(c,{source:latest}) : tr(c,'Source: NBA','資料來源：NBA') + ' · <time datetime="' + c.esc(latest.observedAt) + '">' +
      c.esc(fmt(c,latest.observedAt,{month:'2-digit',day:'2-digit',hour:'2-digit',minute:'2-digit'})) + ' ' + c.T('taipei') + '</time>';
    return '<footer><div class="foot-inner"><b>MOSPORT</b><div class="foot-source">' + line + '</div></div></footer>';
  }
  function duo(c, g) {
    const final = c.isFinal(g);
    const mid = final ? '<span class="' + (g.score.away>g.score.home?'win':'') + '">' + g.score.away + '</span><i>–</i><span class="' + (g.score.home>g.score.away?'win':'') + '">' + g.score.home + '</span>'
      : '<span>' + clock(c,g.tipoff) + '</span>';
    return '<div class="duo"><div class="duo-team">' + mark(c,g.away,'lg') + '<b>' + team(c,g.away) + '</b><small>' + tr(c,'Away','客隊') +
      '</small></div><div class="duo-mid"><strong>' + mid + '</strong><small>' + (final ? c.T('final') : tr(c,'Taipei tip-off','台北開球')) +
      '</small></div><div class="duo-team">' + mark(c,g.home,'lg') + '<b>' + team(c,g.home) + '</b><small>' + tr(c,'Home','主隊') + '</small></div></div>';
  }
  function calendar(c, date, today, now) {
    const dates = [...new Set(editions.filter(e => Date.parse(e.availableAt) <= Date.parse(now)).map(e => dateKey(e.tipoff)))].sort();
    const prev = dates.filter(d => d < date).pop(), next = dates.find(d => d > date);
    const short = d => fmt(c, d + 'T12:00:00+08:00', { month: 'numeric', day: 'numeric' });
    const step = (d, label, before) => d ? '<a href="' + link(c,{date:d}) + '" aria-label="' + label + ' ' + d + '">' +
      (before ? '‹ ' + short(d) : short(d) + ' ›') + '</a>' : '';
    return '<nav class="season-nav" id="season-calendar" aria-label="' + tr(c,'Game date','比賽日期') + '">' +
      step(prev, tr(c,'Previous game day','前一個比賽日'), true) +
      '<label><span class="sr-only">' + tr(c,'Game date (Taipei)','比賽日期（台北）') + '</span><input type="date" data-reader-day value="' + date + '"' +
      (dates.length ? ' min="' + dates[0] + '" max="' + dates[dates.length-1] + '"' : '') + '></label>' +
      step(next, tr(c,'Next game day','下一個比賽日'), false) +
      (date === today ? '' : '<a href="' + link(c) + '">' + c.T('today') + '</a>') + '</nav>';
  }

  function cupSchedule(c, now) {
    const pending = (config.pendingSchedule || []).filter(game => Date.parse(game.availableAt) <= Date.parse(now));
    if (!pending.length) return '';
    const heading = tr(c, 'NBA Cup matchups to be determined', 'NBA 盃待定對戰');
    const cards = pending.map(game => {
      const stage = game.stage === 'Semifinal' ? tr(c,'Semifinal','準決賽') : tr(c,'Championship','冠軍賽');
      const time = game.tipoff ? day(c,game.tipoff) + ' · ' + clock(c,game.tipoff) + ' ' + c.T('taipei') :
        game.leagueDay + ' ET · ' + tr(c,'Tip-off time to be determined','開球時間待定');
      return '<a class="card" href="' + c.esc(game.url) + '"><div class="card-meta"><b>' + stage + '</b>' +
        '<span>' + c.esc(time) + '</span></div><div class="card-foot">' + tr(c,'NBA schedule','NBA 官方賽程') + ' ↗</div></a>';
    }).join('');
    return '<section class="board" aria-labelledby="cup-pending"><div class="board-head"><h2 id="cup-pending">' +
      heading + '</h2></div><div class="cards">' + cards + '</div></section>';
  }

  function today(c, games, date, currentDay, now) {
    const lead = games[0]?.g;
    const categories = { all: tr(c,'All','全部'), live: c.T('live'), final: c.T('final') };
    const matches = (mode,r) => mode === 'all' || (mode === 'final' ? c.isFinal(r.g) : !r.stale && r.g.status === 'LIVE');
    const counts = Object.fromEntries(Object.keys(categories).map(key => [key, games.filter(r => matches(key,r)).length]));
    if (!counts[filter]) filter = 'all';
    const cards = games.filter(r => matches(filter,r));
    const updated = day(c,date + 'T12:00:00+08:00');
    const mast = '<div class="mast"><div class="issue"><b>NBA GAME DAY</b> · ' + c.esc(updated) +
      ' · ' + c.T('taipei') + '</div><h1>MOSPORT</h1><p class="slogan">MORE THAN SPORT</p>' +
      '<p class="coach">BE YOUR OWN COACH</p></div>';
    const featured = lead ? '<a class="lead" href="' + pathTo(c,lead.gameId) + '"><div class="lead-top"><b>' + tr(c,'Featured matchup','本期焦點') +
      '</b><span>' + c.esc(status(c,lead,games[0].stale) || tipTime(c,lead)) + '</span></div>' + duo(c,lead) +
      (lead.box ? scoreTable(c,lead,{}) : '') +
      '<span class="action">' + (c.isFinal(lead) ? tr(c,'Game stats','看比賽數據') : tr(c,'Open matchup','進入比賽')) + ' →</span></a>' : '';
    const heading = '<h2>' + (date === currentDay ? 'TODAY' : 'GAME DAY') + (games.length ? ' <small>' +
      tr(c, games.length + (games.length === 1 ? ' game' : ' games'), (date === currentDay ? '今日 ' : '') + games.length + ' 場') + '</small>' : '') + '</h2>';
    // A filter that would show nothing is not offered.
    const shown = Object.keys(categories).filter(key => key === 'all' || counts[key]);
    const filters = shown.length > 1 ? '<div class="filters" aria-label="' + tr(c,'Game filter','篩選賽事') + '">' +
      shown.map(key => '<button type="button" data-act="filter" data-filter="' + key +
        '" aria-pressed="' + (filter === key) + '">' + categories[key] + ' ' + counts[key] + '</button>').join('') + '</div>' : '';
    const listing = cards.map(({g, stale}) => {
      const label = status(c,g,stale);
      return '<a class="card' + (c.isFinal(g) ? ' is-final' : '') + '" href="' + pathTo(c,g.gameId) + '"><div class="card-meta">' +
        (label ? '<b>' + c.esc(label) + '</b>' : '') + '<span>' + tipTime(c,g) + '</span></div>' + scoreTable(c,g,{logos:true,pts:true}) +
        (c.isFinal(g) ? '<div class="card-foot">' + tr(c,'Game stats','比賽數據') + ' →</div>' : '') + '</a>';
    });
    const message = tr(c,'No games on this date.','這天沒有比賽。');
    return nav(c,false) + (games.length ? rail(c,games) : '') + '<main><section class="cover"><div class="cover-inner">' +
      mast + featured + '</div></section><section class="board"><div class="board-head">' +
      heading + filters + '</div>' + calendar(c,date,currentDay,now) + '<div class="cards">' + (cards.length ? listing.join('') : '<p role="status">' + message + '</p>') +
      '</div></section>' + (date === currentDay ? '' : cupSchedule(c,now)) + '</main>' + footer(c,games);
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
      ['assists', tr(c,'Assists','助攻'), String, Number]
    ];
    const rows = metrics.map(([key, label, format, measure]) => {
      const a = measure(box.away[key]), h = measure(box.home[key]), max = Math.max(a || 0, h || 0) || 1;
      const both = a !== null && h !== null;
      const cell = (side, v, lead) => '<td class="val' + (lead ? ' ahead' : '') + '">' + format(box[side][key]) + '</td>';
      const bar = (v, lead, side) => '<td class="bar bar-' + side + (lead ? ' ahead' : '') + '" aria-hidden="true"><i style="width:' + Math.round((v || 0) / max * 100) + '%"></i></td>';
      return '<tr>' + cell('away',a,both && a>h) + bar(a,both && a>h,'away') + '<th scope="row">' + label + '</th>' + bar(h,both && h>a,'home') + cell('home',h,both && h>a) + '</tr>';
    }).join('');
    return '<section class="match-box" aria-labelledby="box-heading"><div class="box-head"><h2 id="box-heading">' +
      tr(c,'Team stats','球隊數據') + '</h2><div class="box-teams" aria-hidden="true"><span>' + mark(c,game.away,'xs') + team(c,game.away) +
      '</span><span>' + mark(c,game.home,'xs') + team(c,game.home) + '</span></div></div><table><thead class="sr-only"><tr><th scope="col">' +
      c.esc(box.away.team) + '</th><td></td><th scope="col">' + tr(c,'Stat','統計') + '</th><td></td><th scope="col">' + c.esc(box.home.team) +
      '</th></tr></thead><tbody>' + rows + '</tbody></table><p class="box-source">' +
      source(c,{source:{url:box.officialUrl,observedAt:box.observedAt}},tr(c,'Official NBA box score','NBA 官方技術統計')) + '</p></section>';
  }

  function match(c, entry, games, date) {
    const g = entry.g;
    const others = games.filter(r => r.g.gameId !== g.gameId);
    const stale = status(c,g,entry.stale);
    const hero = '<section class="match-hero"><div class="match-inner"><div class="match-meta"><a href="' +
      link(c,{date}) + '">‹ ' + c.T('schedule') + '</a><span>' + c.esc(c.tipLine(g)) + '</span></div><h1 class="sr-only">' +
      c.esc(c.teamName(g.away) + ' @ ' + c.teamName(g.home)) + '</h1>' + duo(c,g) +
      (g.box ? scoreTable(c,g,{}) : '') +
      (entry.stale ? '<p class="margin">' + c.esc(stale) + '</p>' : '') + '</div></section>';
    const side = others.length ? '<aside class="others"><h2>' + tr(c,'Other games','同日其他比賽') + '</h2>' +
      others.map(({g:o}) => '<a href="' + pathTo(c,o.gameId) + '">' + scoreTable(c,{ ...o, box:null },{logos:true}) +
        (c.isFinal(o) ? '' : '<span class="when">' + clock(c,o.tipoff) + '</span>') + '</a>').join('') + '</aside>' : '';
    const primary = teamStats(c,g);
    return nav(c,true) + rail(c,games,g.gameId) + '<main>' + hero + '<div class="match-content' + (primary ? '' : ' only-side') + '">' +
      (primary ? '<div class="match-primary">' + primary + '</div>' : '') + side +
      '</div></main>' + footer(c,[entry],true);
  }

  root.MOSPORT_PAGE = {
    id: 'today',
    defaultSchedule: () => activeId,
    render(c) {
      const now = new Date().toISOString();
      const currentDay = dateKey(now);
      if (p.has('fixture') || p.has('issue')) return nav(c,false) + c.stateMessage(c.issue,{ scheduleLink:false });
      const games = dayRecords(c,now);
      if (!requested) return today(c,games,date,currentDay,now);
      const entry = games.find(r => r.g.gameId === requested);
      return entry ? match(c,entry,games,date) : nav(c,true) + '<main class="board"><p role="status">' +
        tr(c,'This matchup is not available.','找不到這場比賽。') +
        '</p><a href="' + link(c) + '">‹ ' + c.T('today') + '</a></main>';
    },
    onAct(action, button, render) {
      if (action !== 'filter') return;
      filter = button.dataset.filter;
      render();
      document.querySelector('[data-filter="' + filter + '"]')?.focus();
    }
  };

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
})(window);
