/*
 * Public analysis markup (mosport-b/public-analysis@1 view model from
 * js/data/public-analysis.js). One renderer for the Reader V3 match view and
 * review.html. Every block, row and line exists only with its data: nothing here
 * fills a gap. The research prediction is a fixed rule over frozen season
 * records, labelled 研究預測 / Research prediction, never a probability or percent,
 * and drawn apart from any World slot.
 * c: page context (esc, lang, teamName, href, T).
 */
(function (root) {
  'use strict';
  function tr(c, en, zh) { return c.lang === 'zh' ? zh : en; }
  function nick(c, code) { return c.esc(c.teamName(code, 'nick')); }
  function mark(c, code, size) { return '<mo-team-logo code="' + c.esc(code) + '" size="' + size + '"></mo-team-logo>'; }
  function time(c, iso) {
    var value = c.dateTime ? c.dateTime(iso) : new Intl.DateTimeFormat(c.lang === 'zh' ? 'zh-TW' : 'en-GB', { timeZone: 'Asia/Taipei', hourCycle: 'h23',
      month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit' }).format(new Date(iso));
    return '<time datetime="' + c.esc(iso) + '">' + c.esc(value) + ' ' + c.esc(c.T('taipei')) + '</time>';
  }
  /* github.com/mikemm5216/Mosport-NBA is a private repository: a reader's link would be dead, so the
     record is named in plain text with its time, never linked. */
  /* Display text comes only from the canonical table in public-analysis.js (never the raw label).
     A source the table does not know renders nothing. Private Mosport-NBA records are plain text. */
  /* game = the view model (nbaGameId, away, home, tipoffAt). The href is the fixed builder's URL for this kind and
     game (public-analysis.js sourceKind/builtUrl), never the recorded string; a source the builder does not
     reproduce is not shown. Display text comes only from the kind table. */
  function kind(s, game) { return root.MOSPORT_PUBLIC_ANALYSIS.sourceKind(s, game); }
  function internal(s, game) { var k = kind(s, game); return !!(k && k.internal); }
  function sourceRef(c, s, game) {
    var k = kind(s, game);
    if (!k) return '';
    var label = c.esc(k[c.lang === 'zh' ? 'zh' : 'en']);
    if (!k.href) return '<span class="pa-internal">' + label + '</span>';
    return '<a class="source" href="' + c.esc(k.href) + '" target="_blank" rel="noopener noreferrer">' + label + ' ↗</a>';
  }
  function sourceLinks(c, list, game) {
    return list.filter(function (s) { return kind(s, game); }).map(function (s) { return sourceRef(c, s, game) + ' · ' + time(c, s.observedAt); }).join('<br>');
  }
  const CARD_ICONS = {
    target: 'M12 3a9 9 0 1 0 0 18 9 9 0 0 0 0-18Zm0 5a4 4 0 1 0 0 8 4 4 0 0 0 0-8Z',
    hit: 'm5 12 4 4L19 6',
    miss: 'm6 6 12 12M18 6 6 18',
    clock: 'M12 3a9 9 0 1 0 0 18 9 9 0 0 0 0-18Zm0 4v5l3 2',
    flag: 'M5 21V4c5-4 9 4 14 0v10c-5 4-9-4-14 0',
    record: 'M5 20V11m7 9V4m7 16V8',
    rest: 'M20 15A8 8 0 0 1 9 4a8.5 8.5 0 1 0 11 11Z',
    venue: 'M19 10c0 5-7 11-7 11S5 15 5 10a7 7 0 0 1 14 0Zm-7-2a2 2 0 1 0 0 4 2 2 0 0 0 0-4Z',
    score: 'M3 5h18v14H3zM12 5v14M6 12h3m6 0h3',
    quarter: 'M4 4h16v16H4zM12 4v16M4 12h16',
    lead: 'm4 18 6-6 4 4 6-9m-6 0h6v6',
    assists: 'M4 17c3-6 7-9 15-9m-5-5 5 5-5 5',
    turnovers: 'M4 8h15m-4-4 4 4-4 4m5 4H5m4-4-4 4 4 4',
    rebounds: 'm4 8 6 10L19 5m-6 0h6v6',
    article: 'M11 20H5V4h9l4 4v3m-8 5h11m-4-4 4 4-4 4'
  };
  const SENTENCE_ICONS = new Map([
    ['venue', 'venue'], ['final', 'score'], ['decisive-quarter', 'quarter'],
    ['biggest-lead', 'lead'], ['assists', 'assists'], ['rebounds', 'rebounds']
  ]);
  function cardIcon(type) {
    return '<svg class="card-icon" data-icon="' + type + '" aria-hidden="true" focusable="false" viewBox="0 0 24 24" ' +
      'fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">' +
      '<path d="' + CARD_ICONS[type] + '"/></svg>';
  }
  function sentenceIcon(id) {
    const type = id.endsWith('-record') ? 'record' : id.endsWith('-rest') ? 'rest'
      : id.includes('turnover') ? 'turnovers' : SENTENCE_ICONS.get(id);
    return type ? cardIcon(type) : '';
  }
  function lines(c, list, id, card = false) {
    if (!list.length) return '';
    return '<ul class="pa-lines" id="' + id + '"' + (card ? ' role="list"' : '') + '>' + list.map(function (s) {
      const text = c.esc(s[c.lang]);
      const content = card
        ? (sentenceIcon(s.id) || '<span class="card-line-dot" aria-hidden="true"></span>') + '<span>' + text + '</span>'
        : text;
      return '<li data-sentence="' + c.esc(s.id) + '">' + content + '</li>';
    }).join('') + '</ul>';
  }
  function period(c, n) { return tr(c, 'Q' + n, '第 ' + n + ' 節'); }

  /* Mirrored bars, shared with the Reader V3 team stats.
     rows: [{ label, away:{ text, value }, home:{ text, value }, lower }] */
  function mirrorRows(rows) {
    return rows.map(function (r) {
      var a = r.away.value, h = r.home.value, max = Math.max(a || 0, h || 0) || 1;
      var both = a !== null && h !== null;
      var aLead = both && (r.lower ? a < h : a > h), hLead = both && (r.lower ? h < a : h > a);
      var cell = function (v, lead) { return '<td class="val' + (lead ? ' ahead' : '') + '">' + v.text + '</td>'; };
      var bar = function (v, lead, side) { return '<td class="bar bar-' + side + (lead ? ' ahead' : '') + '" aria-hidden="true"><i style="width:' + Math.round((v || 0) / max * 100) + '%"></i></td>'; };
      return '<tr>' + cell(r.away, aLead) + bar(a, aLead, 'away') + '<th scope="row">' + r.label + '</th>' + bar(h, hLead, 'home') + cell(r.home, hLead) + '</tr>';
    }).join('');
  }
  function mirrorTable(c, away, home, rows) {
    return '<table class="mirror"><thead class="sr-only"><tr><th scope="col">' + c.esc(away) + '</th><td></td><th scope="col">' +
      tr(c, 'Stat', '統計') + '</th><td></td><th scope="col">' + c.esc(home) + '</th></tr></thead><tbody>' + mirrorRows(rows) + '</tbody></table>';
  }
  function teamsHead(c, away, home) {
    return '<div class="box-teams" aria-hidden="true"><span>' + mark(c, away, 'xs') + nick(c, away) + '</span><span>' + mark(c, home, 'xs') + nick(c, home) + '</span></div>';
  }

  /* Pregame facts: a row only when both teams carry the verified value. */
  function factRows(c, f) {
    var a = f.away, h = f.home, rows = [];
    function both(k) { return a[k] !== undefined && h[k] !== undefined; }
    function wl(r) { return r.wins + '-' + r.losses; }
    function add(label, fmt, keyOk) { if (keyOk) rows.push('<tr><td>' + c.esc(fmt(a)) + '</td><th scope="row">' + label + '</th><td>' + c.esc(fmt(h)) + '</td></tr>'); }
    add(tr(c, 'Record', '戰績'), function (x) { return wl(x); }, both('wins'));
    add(tr(c, 'Conference rank', '分區排名'), function (x) {
      var conf = x.conference === 'East' ? tr(c, 'East', '東區') : tr(c, 'West', '西區');
      return tr(c, conf + ' No. ' + x.confRank, conf + '第 ' + x.confRank);
    }, both('confRank') && both('conference'));
    add(tr(c, 'Games back', '勝差'), function (x) { return x.gamesBack === 0 ? '–' : String(x.gamesBack); }, both('gamesBack'));
    add(tr(c, 'Streak', '連勝敗'), function (x) { return x.streak.type + x.streak.count; }, both('streak'));
    add(tr(c, 'Last 10', '近 10 場'), function (x) { return wl(x.lastTen); }, both('lastTen'));
    add(tr(c, 'Home', '主場'), function (x) { return wl(x.homeRecord); }, both('homeRecord'));
    add(tr(c, 'Road', '客場'), function (x) { return wl(x.roadRecord); }, both('roadRecord'));
    add(tr(c, 'Rest days', '休息天數'), function (x) { return String(x.restDays); }, both('restDays'));
    add(tr(c, 'Back-to-back', '背靠背'), function (x) { return x.backToBack ? tr(c, 'Yes', '是') : tr(c, 'No', '否'); }, both('backToBack'));
    return rows;
  }

  var REASONS = {
    TIE: ['Season records are level.', '兩隊本季戰績相同。'],
    MISSING_RECORD: ['A season record was not available.', '缺少一隊的本季戰績。'],
    ZERO_GAMES: ['A team had not played a game yet.', '有一隊本季尚未出賽。'],
    SOURCE_CONFLICT: ['The NBA and ESPN records did not agree.', 'NBA 與 ESPN 的戰績不一致。']
  };
  function baselineText(c, pick) {
    return tr(c, 'Home-court baseline: ', '主場基準：') + (pick ? nick(c, pick) : tr(c, 'no pick', '不選'));
  }
  function predictionCard(c, vm) {
    var p = vm.pregame.prediction;
    if (!p) return '';
    var title = p.pick ? tr(c, 'Season record v1 picks the ' + nick(c, p.pick), 'Season record v1 選' + nick(c, p.pick)) :
      tr(c, 'Season record v1 abstains', 'Season record v1 本場棄權');
    var inputs = ['away', 'home'].filter(function (s) { return p.inputs[s]; }).map(function (s) {
      return c.esc(vm[s]) + ' ' + p.inputs[s].wins + '-' + p.inputs[s].losses;
    }).join(' · ');
    return '<aside class="pa-card pa-predict" id="research-prediction" aria-labelledby="pa-predict-h"><p class="pa-badge">' + c.esc(p.label[c.lang]) + '</p>' +
      '<h3 id="pa-predict-h">' + title + '</h3>' +
      (p.pick ? '' : '<p class="pa-reason">' + tr(c, REASONS[p.abstainReason][0], REASONS[p.abstainReason][1]) + '</p>') +
      (inputs ? '<p>' + tr(c, 'Frozen season records: ', '凍結的本季戰績：') + inputs + '</p>' : '') +
      '<p class="pa-rule">' + tr(c, 'Rule: the team with the better season record gets the pick. Level or missing records abstain.',
        '規則：本季戰績較佳的一隊得到這一票；戰績相同或缺漏則棄權。') + '</p>' +
      '<p class="pa-baseline">' + baselineText(c, p.baseline.pick) + '</p>' +
      '<p class="pa-meta">' + tr(c, 'Locked ', '鎖定 ') + time(c, p.lockedAt) + ' · ' + sourceRef(c, p.evidence, vm) +
        (internal(p.evidence, vm) ? ' · ' + time(c, p.evidence.observedAt) : '') + '</p>' +
      '<p class="pa-meta">' + tr(c, 'A fixed research rule, kept apart from the MOSPORT World read.', '固定研究規則，與 MOSPORT World 判讀分開。') + '</p></aside>';
  }

  function pregame(c, vm) {
    var pre = vm.pregame;
    if (!pre) return '';
    var rows = factRows(c, pre.facts);
    var venue = pre.facts.venue ? '<p class="pa-meta">' + c.esc(c.T('venue')) + ' · ' + c.esc(pre.facts.venue.name + ', ' + pre.facts.venue.city) + '</p>' : '';
    var facts = rows.length ? '<div class="pa-facts-wrap"><table class="pa-facts"><thead><tr><th scope="col">' + mark(c, vm.away, 'xs') + nick(c, vm.away) +
      '</th><td></td><th scope="col">' + mark(c, vm.home, 'xs') + nick(c, vm.home) + '</th></tr></thead><tbody>' + rows.join('') + '</tbody></table></div>' : '';
    return '<section class="pa-card pa-pregame" id="analysis-pregame" aria-labelledby="pa-pre-h"><div class="pa-head"><h2 id="pa-pre-h">' +
      tr(c, 'Pregame', '賽前看點') + '</h2><p class="pa-meta">' + tr(c, 'Frozen ', '凍結於 ') + time(c, pre.frozenAt) + '</p></div>' +
      facts + venue + lines(c, pre.sentences, 'pa-pre-lines') + predictionCard(c, vm) +
      '<p class="pa-sources">' + sourceLinks(c, pre.sources, vm) + '</p></section>';
  }

  var CHECK = {
    HIT: ['Hit', '命中'], MISS: ['Miss', '未命中'], ABSTAIN: ['Abstained', '棄權'], NO_PREGAME_PREDICTION: ['No pregame prediction', '無賽前研究預測']
  };
  function checkBadge(c, status) { return '<span class="pa-status pa-' + status.toLowerCase().replace(/_/g, '-') + '">' + tr(c, CHECK[status][0], CHECK[status][1]) + '</span>'; }
  function finalLine(c, vm) {
    var f = vm.postgame.final, win = f.winner, lose = win === vm.away ? vm.home : vm.away;
    var side = function (code) { return code === vm.away ? f.away : f.home; };
    return nick(c, win) + ' ' + side(win) + '–' + side(lose) + ' ' + nick(c, lose);
  }
  function checkBlock(c, vm) {
    var k = vm.postgame.check;
    if (k.status === 'NO_PREGAME_PREDICTION') {
      return '<section class="pa-card pa-check" id="prediction-check"><p class="pa-badge">' + tr(c, 'Research prediction', '研究預測') + '</p><p>' +
        checkBadge(c, k.status) + ' ' + tr(c, 'No research prediction was frozen before this game.', '本場開賽前沒有凍結的研究預測。') + '</p></section>';
    }
    return '<section class="pa-card pa-check" id="prediction-check"><p class="pa-badge">' + tr(c, 'Research prediction', '研究預測') + '</p>' +
      '<p>' + tr(c, 'Season record v1: ', 'Season record v1：') + (k.pick ? nick(c, k.pick) : tr(c, 'abstained', '棄權')) + ' · ' + checkBadge(c, k.status) + '</p>' +
      '<p class="pa-baseline">' + baselineText(c, k.baseline.pick) + ' · ' + checkBadge(c, k.baseline.status) + '</p>' +
      '<p class="pa-meta">' + tr(c, 'Winner: ', '勝隊：') + nick(c, k.winner) + '</p></section>';
  }
  function postgameEntry(c, vm) {
    if (!vm.postgame) return '';
    return '<aside class="pa-card pa-entry" id="analysis-postgame-entry"><p class="pa-kicker">' + tr(c, 'Postgame review', '賽後檢討') + '</p>' +
      '<h2>' + finalLine(c, vm) + '</h2><p>' + tr(c, 'Research prediction', '研究預測') + ' · ' + checkBadge(c, vm.postgame.check.status) + '</p>' +
      '<p><a class="action pa-cta" href="' + c.esc(c.href('review.html', { game: vm.nbaGameId })) + '">' + tr(c, 'Read the postgame review', '閱讀賽後檢討') + ' →</a></p></aside>';
  }
  function postgameReview(c, vm, links) {
    var post = vm.postgame;
    if (!post) return '';
    var facts = [];
    var q = post.decisiveQuarter, lead = post.biggestLead;
    if (q) facts.push('<div><dt>' + tr(c, 'Decisive quarter', '關鍵單節') + '</dt><dd>' + period(c, q.period) + ' · ' + c.esc(vm.away) + ' ' + q.away + ' – ' + q.home + ' ' + c.esc(vm.home) +
      ' · ' + nick(c, q.team) + ' +' + q.margin + '</dd></div>');
    if (lead) facts.push('<div><dt>' + tr(c, 'Largest lead', '最大領先') + '</dt><dd>' + c.esc(vm.away) + ' ' + lead.away + ' · ' + c.esc(vm.home) + ' ' + lead.home + '</dd></div>');
    var LABELS = { rebounds: ['Rebounds', '籃板'], assists: ['Assists', '助攻'], steals: ['Steals', '抄截'], blocks: ['Blocks', '阻攻'], turnovers: ['Turnovers', '失誤'],
      pointsOffTurnovers: ['Points off turnovers', '失誤得分'], pointsInPaint: ['Points in the paint', '禁區得分'], fastBreakPoints: ['Fast-break points', '快攻得分'] };
    var diffs = post.differentials.length ? '<section class="match-box pa-diffs" aria-labelledby="pa-diff-h"><div class="box-head"><h2 id="pa-diff-h">' +
      tr(c, 'Biggest team-stat gaps', '差距最大的球隊數據') + '</h2>' + teamsHead(c, vm.away, vm.home) + '</div>' +
      mirrorTable(c, vm.away, vm.home, post.differentials.map(function (d) {
        return { label: tr(c, LABELS[d.stat][0], LABELS[d.stat][1]), away: { text: String(d.away), value: d.away }, home: { text: String(d.home), value: d.home }, lower: d.stat === 'turnovers' };
      })) + '</section>' : '';
    return '<article class="pa-review" id="analysis-review" aria-labelledby="pa-rv-h"><header class="pa-card pa-review-head"><div class="rv-top">' + mark(c, vm.away, 'md') + mark(c, vm.home, 'md') +
      '<p class="rv-codes">' + c.esc(vm.away) + ' @ ' + c.esc(vm.home) + '</p></div><p class="pa-kicker">' + tr(c, 'MOSPORT postgame review', 'MOSPORT 賽後檢討') + '</p>' +
      '<h2 id="pa-rv-h">' + finalLine(c, vm) + '</h2><p class="pa-meta">' + c.T('final') + ' · ' + tr(c, 'Data observed ', '數據擷取 ') + time(c, post.generatedAt) + '</p>' +
      (facts.length ? '<dl class="pa-dl">' + facts.join('') + '</dl>' : '') + lines(c, post.sentences, 'pa-post-lines') + '</header>' +
      diffs + checkBlock(c, vm) + (links || '') +
      '<footer class="pa-sources">' + tr(c, 'Sources', '資料來源') + '<br>' + sourceLinks(c, post.sources, vm) + '</footer></article>';
  }
  function listCard(c, game, final) {
    const entry = game.allowAnalysis === false ? null : flags(game.gameId);
    if (!entry) return { summary: '', analysis: '' };
    // A social card (scripts/render-reader-social-card.js) sets allowPick and allowCheck; the reader pages set
    // neither and are unchanged. allowPick false: no pick under the Mosport name and no result for it (the card
    // has no official engine pick to show). allowCheck: a result prints only when the published box matches the
    // official final, there is a pick, the review is published and the check is HIT or MISS.
    const strict = typeof game.allowCheck === 'boolean';
    const pickAllowed = game.allowPick !== false;
    const settled = !strict || (game.allowCheck && Boolean(entry.pick) && entry.postgame === true &&
      (entry.checkStatus === 'HIT' || entry.checkStatus === 'MISS'));
    const check = final && pickAllowed && settled && entry.checkStatus;
    const result = CHECK[check];
    const label = result ? tr(c, result[0], result[1]) : '';
    const pick = pickAllowed && entry.pick ? tr(c, 'Mosport: ', 'Mosport：') + c.teamName(entry.pick, 'nick') : '';
    const pickLine = pick && label ? pick + ' · ' + label : pick;
    const title = entry.editorial && entry.editorialTitle?.[c.lang];
    const score = final ? game.score.away + '–' + game.score.home : '';
    const hook = title?.trim() && ![pick, pickLine, score].includes(title.trim()) ? title : '';
    const resultIcon = check === 'HIT' ? cardIcon('hit') : check === 'MISS' ? cardIcon('miss') : '';
    const pickText = label ? c.esc(pick) + ' · ' + resultIcon + c.esc(label) : c.esc(pick);
    const summary = (pickLine ? '<p class="card-pick">' + cardIcon('target') + pickText + '</p>' : '') +
      (hook ? '<p class="card-hook">' + c.esc(hook) + '</p>' : '');
    const status = pick ? '' : check === 'NO_PREGAME_PREDICTION'
      ? tr(c, 'No pregame pick', '無賽前選隊')
      : label || (entry.abstained ? tr(c, CHECK.ABSTAIN[0], CHECK.ABSTAIN[1]) : '');
    const id = c.esc(game.gameId);
    const analysis = lines(c, entry.pregameLines || [], 'card-pre-' + id, true) +
      (final ? lines(c, entry.postgameLines || [], 'card-post-' + id, true) : '') +
      (status ? '<p class="card-pick-status">' + c.esc(status) + '</p>' : '');
    return { summary, analysis, hasPick: Boolean(pick), pickStatus: status, hasCheck: Boolean(result) };
  }

  /* One fetch per game id, only for ids the build listed; the answer is validated here again. */
  var cache = {};
  function load(id, onDone) {
    var cfg = root.MOSPORT_CONFIG || {}, index = cfg.publicAnalysis;
    if (!index || !/^\d{10}$/.test(id || '') || !Object.prototype.hasOwnProperty.call(index, id) || typeof fetch !== 'function') return null;
    if (!index[id].pregame && !index[id].postgame) return null;
    if (cache[id]) return cache[id].vm;
    cache[id] = { vm: null, state: 'loading' };
    // A missing, unreadable or invalid file ends the wait as 'missing' (re-render once), never "loading" forever.
    function missing() { cache[id].state = 'missing'; onDone(); }
    fetch('data/analysis/' + id + '.json', { credentials: 'same-origin', cache: 'no-store' })
      .then(function (r) { return r.ok ? r.json() : null; })
      .then(function (raw) {
        var vm = raw && root.MOSPORT_PUBLIC_ANALYSIS.view(raw, { now: new Date().toISOString() });
        if (vm && vm.nbaGameId === id) { cache[id].vm = vm; cache[id].state = 'ready'; onDone(); }
        else missing();
      }, missing);
    return null;
  }
  /** 'loading' | 'ready' | 'missing' for a game load() was asked for; null before that. */
  function loadState(id) { return cache[id] ? cache[id].state : null; }
  /* Founder-approved originals for one game: fetched only when the build listed their digests, and shown only
     when every article still matches them (public-analysis.js editorialView). Text is escaped, never edited. */
  var edCache = {};
  function loadEditorial(id, onDone) {
    var f = flags(id);
    if (!f || !f.editorial || typeof fetch !== 'function') return null;
    if (edCache[id]) return edCache[id].ed;
    edCache[id] = { ed: null };
    fetch('data/editorial/' + id + '.json', { credentials: 'same-origin', cache: 'no-store' })
      .then(function (r) { return r.ok ? r.json() : null; })
      .then(function (raw) {
        var ed = raw && raw.nbaGameId === id && root.MOSPORT_PUBLIC_ANALYSIS.editorialView(raw, f.editorial, { now: new Date().toISOString() });
        if (ed) { edCache[id].ed = { ...ed, approvalAt: f.editorialApprovalAt }; onDone(); }
      }, function () {});
    return null;
  }
  /* A's locked research rows for one game (js/data/research-display.js): fetched only when the build listed
     a digest, and shown only when the file still matches it. The board itself is js/pages/research-board.js. */
  var rbCache = {};
  function loadResearch(id, onDone) {
    var f = flags(id), R = root.MOSPORT_RESEARCH_DISPLAY;
    if (!f || !f.research || !R || typeof fetch !== 'function') return null;
    if (rbCache[id]) return rbCache[id].view;
    rbCache[id] = { view: null };
    fetch('data/research/' + id + '.json', { credentials: 'same-origin', cache: 'no-store' })
      .then(function (r) { return r.ok ? r.json() : null; })
      .then(function (raw) {
        // researchPreview is set only by the local preview build (A's PREVIEW_ONLY state); the public build never sets it.
        var view = raw && raw.nbaGameId === id && R.view(raw, f.research, { now: new Date().toISOString(), preview: f.researchPreview === true });
        if (view) { rbCache[id].view = view; onDone(); }
      }, function () {});
    return null;
  }
  var DESK = { 'season-record': ['Record Desk', '戰績觀察室'], turnovers: ['Turnover Desk', '球權保管室'], 'second-chance': ['Second-Chance Desk', '二波編輯台'] };
  /* System emoji in front of each column's kicker (Founder, 2026-12-01: emoji in the articles, own-drawn icons on
     the board). Decorative and outside the approved text, whose digests are unchanged. */
  var ED_EMOJI = { main: '\uD83C\uDFC0', 'season-record': '\uD83D\uDCCA', turnovers: '\u274C', 'second-chance': '\uD83D\uDD01' };
  function emoji(key) { return '<span class="pa-emoji" aria-hidden="true">' + ED_EMOJI[key] + '</span> '; }
  function edArticle(c, a, opts) {
    var copy = a[c.lang === 'zh' ? 'zh' : 'en'];
    return '<article class="pa-card pa-ed' + (opts.desk ? ' pa-ed-desk' : '') + '" id="' + opts.id + '"><p class="pa-kicker">' + opts.kicker + '</p>' +
      '<h2>' + c.esc(copy.title) + '</h2>' + copy.body.map(function (p, i) { return '<p' + (i === 0 && opts.dek ? ' class="pa-dek"' : '') + '>' + c.esc(p) + '</p>'; }).join('') +
      (a.preparedAt ? '<p class="pa-meta">' + tr(c, 'Filed ', '定稿 ') + time(c, a.preparedAt) + '</p>' : '') + '</article>';
  }
  function edNote(c, approvalAt) {
    var approved = new Date(approvalAt);
    if (!approvalAt || !Number.isFinite(approved.getTime())) return '';
    var date = c.dateLabel ? c.dateLabel(approvalAt) : new Intl.DateTimeFormat('sv-SE', { timeZone: 'Asia/Taipei', year: 'numeric',
      month: '2-digit', day: '2-digit' }).format(approved);
    return '<p class="pa-meta pa-ed-note">' + tr(c, 'Original MOSPORT columns for this game, published unchanged with the Founder’s approval (' + date + ').',
      '本場 MOSPORT 原稿，經 Founder 核准（' + date + '）原文公開。') + '</p>';
  }
  function deskKicker(c, id, post) {
    return emoji(id) + tr(c, 'MOSPORT Research Column · ' + DESK[id][0] + (post ? ' · Postgame review' : ''), 'MOSPORT 研究專欄 · ' + DESK[id][1] + (post ? ' · 賽後檢討' : ''));
  }
  function editorialPregame(c, ed) {
    if (!ed || !ed.pregame) return '';
    return '<section class="pa-ed-group" id="editorial-pregame" aria-label="' + tr(c, 'Pregame columns', '賽前專欄') + '">' +
      edArticle(c, ed.pregame.main, { id: 'pregame-column', kicker: emoji('main') + tr(c, 'MOSPORT Pregame Column', 'MOSPORT 賽前專欄') }) +
      ed.pregame.desks.map(function (d) { return edArticle(c, d, { id: 'desk-' + d.id, desk: true, kicker: deskKicker(c, d.id, false) }); }).join('') +
      edNote(c, ed.approvalAt) + '</section>';
  }
  function editorialPostgame(c, ed) {
    if (!ed || !ed.postgame) return '';
    return '<section class="pa-ed-group" id="editorial-postgame" aria-label="' + tr(c, 'Postgame reviews', '賽後檢討') + '">' +
      edArticle(c, ed.postgame.overall, { id: 'postgame-review', dek: true, kicker: emoji('main') + tr(c, 'MOSPORT Postgame Review', 'MOSPORT 賽後總評') }) +
      ed.postgame.desks.map(function (d) { return edArticle(c, d, { id: 'desk-review-' + d.id, desk: true, dek: true, kicker: deskKicker(c, d.id, true) }); }).join('') +
      edNote(c, ed.approvalAt) + '</section>';
  }
  function flags(id) {
    var index = (root.MOSPORT_CONFIG || {}).publicAnalysis;
    return index && Object.prototype.hasOwnProperty.call(index, id) ? index[id] : null;
  }

  /* Review index: every postgame review this build published (index entry postgame: true, written
     under the Founder's L2 2026-11-29 16:28 template publication decision and its build gate), for a
     game the build released. Newest first. Text comes only from the index: the review's own final line
     and its check status. Nothing is listed that the per-game review page would not render. */
  function reviewList(c, now) {
    var cfg = root.MOSPORT_CONFIG || {}, index = cfg.publicAnalysis || {};
    var games = {};
    (cfg.editions || []).concat(cfg.seasonEditions || []).forEach(function (e) {
      if (e && /^\d{10}$/.test(e.id) && Date.parse(e.availableAt) <= now) games[e.id] = e;
    });
    var ids = Object.keys(index).filter(function (id) { return index[id] && index[id].postgame === true && games[id] && Date.parse(games[id].tipoff) <= now; })
      .sort(function (a, b) { return Date.parse(games[b].tipoff) - Date.parse(games[a].tipoff) || b.localeCompare(a); });
    if (!ids.length) return '';
    var byDay = [];
    ids.forEach(function (id) {
      var day = c.dateLabel ? c.dateLabel(games[id].tipoff) : games[id].tipoff.slice(0, 10);
      if (!byDay.length || byDay[byDay.length - 1].day !== day) byDay.push({ day: day, ids: [] });
      byDay[byDay.length - 1].ids.push(id);
    });
    return '<section class="rv-index" aria-labelledby="rv-index-h"><h2 id="rv-index-h" class="sr-only">' + tr(c, 'Published postgame reviews', '已刊出的賽後檢討') + '</h2>' +
      byDay.map(function (group) {
        return '<h3 class="rv-day">' + c.esc(group.day) + '</h3><ul class="rv-list">' + group.ids.map(function (id) {
          var g = games[id], f = index[id];
          var line = (f.postgameLines || []).filter(function (l) { return l && l.id === 'final' && typeof l[c.lang] === 'string'; })[0];
          return '<li><a class="pa-card rv-item" href="' + c.esc(c.href('review.html', { game: id })) + '" data-review="' + c.esc(id) + '">' +
            '<span class="rv-teams">' + mark(c, g.away, 'sm') + mark(c, g.home, 'sm') + '<b>' + nick(c, g.away) + ' @ ' + nick(c, g.home) + '</b></span>' +
            (line ? '<span class="rv-final">' + c.esc(line[c.lang]) + '</span>' : '') +
            (f.checkStatus && CHECK[f.checkStatus] ? '<span class="rv-check">' + tr(c, 'Research prediction', '研究預測') + ' · ' + checkBadge(c, f.checkStatus) + '</span>' : '') +
            '<span class="rv-go">' + tr(c, 'Read the review', '閱讀檢討') + ' →</span></a></li>';
        }).join('') + '</ul>';
      }).join('') + '</section>';
  }

  root.MOSPORT_ANALYSIS_VIEW = { reviewList: reviewList, loadState: loadState, mirrorRows: mirrorRows, mirrorTable: mirrorTable, teamsHead: teamsHead, pregame: pregame,
    postgameEntry: postgameEntry, postgameReview: postgameReview, listCard: listCard, cardIcon: cardIcon, load: load, flags: flags,
    loadEditorial: loadEditorial, loadResearch: loadResearch, editorialPregame: editorialPregame, editorialPostgame: editorialPostgame };
})(typeof window !== 'undefined' ? window : globalThis);
