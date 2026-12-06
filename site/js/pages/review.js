/*
 * Review: only human-approved public reviews (Founder C-4). Internal audit, the
 * approver's identity and the source payload are never shown; the reader sees that
 * the editorial review date. Receipt references remain in the data model.
 */
var requestedDeskReview = typeof location !== 'undefined' ? (location.hash || '').slice(1) : '';
window.MOSPORT_PAGE = {
  id: 'review',
  /* Reader V3 shell: the shared V3 header (app.js readerNav) and reader-v3.css. */
  readerNav: true,
  after: function () {
    // The schedule arrives after the browser's own fragment scroll: go to the desk review once it exists.
    if (!/^desk-review-(season-record|turnovers|second-chance)$/.test(requestedDeskReview)) return;
    var target = document.getElementById(requestedDeskReview);
    if (target && typeof target.scrollIntoView === 'function') { target.scrollIntoView(); requestedDeskReview = ''; }
  },
  render: function (c) {
    var T = c.T, esc = c.esc, L = c.lang, R = c.issue;
    /* Public template review (mosport-b/public-analysis@1, L2 2026-11-29): its own validated file,
       independent of the issue model; it renders only when every postgame check passed. */
    var A = window.MOSPORT_ANALYSIS_VIEW, publicId = new URLSearchParams(location.search).get('game');
    var pub = A && publicId ? A.load(publicId, function () { window.MOSPORT_APP.render(); }) : null;
    if (pub && pub.postgame) {
      var back = '<p class="edition-index pa-links"><a class="pill" href="' + esc('reader-v3.html?' + new URLSearchParams({ lang: L, theme: c.theme, game: publicId }).toString()) + '">' +
        (pub.pregame ? (L === 'zh' ? '賽前看點與研究預測' : 'Pregame and research prediction') : esc(T('gameDetails'))) + ' <span aria-hidden="true">→</span></a></p>';
      var ed = A.loadEditorial(publicId, function () { window.MOSPORT_APP.render(); });
      return c.readerNav('review') + '<main class="sheet">' + '<header class="sheet-head"><p class="kicker">MOSPORT</p><h1>' + T('reviewTitle') + '</h1></header>' +
        A.editorialPostgame(c, ed) + A.postgameReview(c, pub, back) + '</main><footer><div class="foot-inner"><b>MOSPORT</b></div></footer>';
    }
    var foot = '</main><footer><div class="foot-inner"><b>MOSPORT</b></div></footer>';
    var head = '<header class="sheet-head"><p class="kicker">MOSPORT</p><h1>' + T('reviewTitle') + '</h1>';
    var index = (window.MOSPORT_CONFIG || {}).publicAnalysis || {};
    /* A listed review that is still loading is not "not out yet"; one that could not be loaded says
       so (aria-busy off) and offers the list of reviews that did publish. */
    if (publicId && index[publicId] && index[publicId].postgame === true && A && !pub) {
      if (A.loadState && A.loadState(publicId) === 'missing')
        return c.readerNav('review') + '<main class="sheet" aria-busy="false">' + head + '</header><p role="status" class="rv-missing">' +
          (L === 'zh' ? '這場的賽後檢討目前無法載入。' : 'This postgame review could not be loaded.') + ' <a href="' + esc(c.href('review.html', {})) + '">' +
          (L === 'zh' ? '看全部賽後檢討' : 'All postgame reviews') + ' →</a></p>' + foot;
      return c.readerNav('review') + '<main class="sheet" aria-busy="true">' + head + '</header><p>' + esc(T('loading')) + '</p>' + foot;
    }
    /* Without a reviewable ?game=: every published postgame review, newest first (see analysis-view reviewList). */
    var list = A && A.reviewList ? A.reviewList(c, Date.now()) : '';
    if (list) return c.readerNav('review') + '<main class="sheet">' + head + '<p class="muted">' + T('reviewIntro') + '</p></header>' + list + foot;
    if (R.status !== 'OK' && R.status !== 'SCHEDULE_ONLY') return c.readerNav('review') + '<main class="sheet">' + c.stateMessage(R) + '</main><footer><div class="foot-inner"><b>MOSPORT</b></div></footer>';
    var reviews = R.stories.filter(function (s) { return s.type === 'REVIEW' && s.approvalMode === 'HUMAN'; });
    var deskSection = '';
    /* Owner edition only: the pinned postgame review for ?game=, a separate article from the
       pregame column (which stays as filed on the matchup page). Public C-4 reviews below are
       unchanged; with no owner review the page offers the pregame preview instead. */
    var gameId = new URLSearchParams(location.search).get('game');
    function anyDesk(x) { var d = x && x.analysis && x.analysis.deskReviews; return !!d && Object.keys(d).some(function (k) { return !!d[k]; }); }
    var g = (R.schedule || []).filter(function (x) { return gameId ? x.gameId === gameId : !!(x.analysis && x.analysis.postgameReview) || anyDesk(x); })[0];
    var own = g && g.analysis && g.analysis.postgameReview, owned = '';
    var pregame = g && g.analysis && g.analysis.article ? '<a class="pill" href="' + esc(c.href('match.html', { game: g.gameId })) + '#pregame-column">' +
      (L === 'zh' ? '閱讀賽前專欄' : 'Read the pregame preview') + ' <span aria-hidden="true">→</span></a>' : '';
    /* Film guide: game-clock moments (time remaining in the period) with an optional
       link out to this game's NBA.com video. No embed, no fetch, no player seek. */
    function film(f) {
      if (!f) return '';
      function period(n) { return n <= 4 ? (L === 'zh' ? '第 ' + n + ' 節' : 'Q' + n) : (L === 'zh' ? '延長賽 ' + (n - 4) : 'OT' + (n - 4)); }
      return '<section class="edition-film" id="film-guide"><h3>' + (L === 'zh' ? '比賽關鍵時刻' : 'Key moments') + '</h3><ol>' + f.moments.map(function (m) {
        return '<li><p><b>' + esc(period(m.period)) + ' · ' + (L === 'zh' ? '比賽鐘（比賽剩餘時間）' : 'Game clock (time remaining)') + ' ' + esc(m.clock) + '</b></p><p>' + esc(m[L]) + '</p>' +
          (m.video ? '<p><a href="' + esc(m.video.url) + '" rel="noopener noreferrer">' + (L === 'zh' ? 'NBA 官網影片：' : 'NBA.com video: ') + esc(m.video[L]) + '</a> <span class="pv">' +
            (L === 'zh' ? '片長 ' : 'Length ') + esc(m.video.duration) + '</span></p>' : '') + '</li>';
      }).join('') + '</ol><p class="pv">' + (L === 'zh' ? '比賽鐘為該節剩餘時間；影片連到 NBA 官網本場影片頁，本站不嵌入、不下載。' :
        'Game clock is the time remaining in the period. Videos open this game\'s page on NBA.com; nothing is embedded or downloaded here.') + '</p></section>';
    }
    if (own) {
      var copy = own[L], filed = c.dateTime(own.preparedAt);
      owned = '<article class="card edition-article rv-article" id="postgame-review"><div class="rv-top"><mo-team-logo code="' + esc(g.away) + '" size="md"></mo-team-logo><mo-team-logo code="' + esc(g.home) + '" size="md"></mo-team-logo><p class="rv-codes">' + esc(g.away) + ' @ ' + esc(g.home) + '</p></div>' +
        '<p class="lbl lbl-brand">' + (L === 'zh' ? 'MOSPORT 賽後檢討' : 'MOSPORT Postgame Review') + '</p><h2>' + esc(copy.title) + '</h2><p class="lede"><b>' + esc(copy.dek) + '</b></p>' +
        '<p class="result-note">' + esc(c.finalLine(g)) + '</p>' +
        copy.body.split(/\r?\n\s*\n/).filter(function (p) { return p.trim(); }).map(function (p) { return '<p>' + esc(p.trim()) + '</p>'; }).join('') +
        '<p class="pv">' + (L === 'zh' ? '檢討定稿 ' : 'Review filed ') + '<time datetime="' + esc(own.preparedAt) + '">' + esc(filed) + ' ' + T('taipei') + '</time></p>' +
        film(g.analysis.filmGuide) +
        '<p class="edition-index">' + pregame + '<a class="pill" href="' + esc(c.href('match.html', { game: g.gameId })) + '">' + esc(T('gameDetails')) + '</a></p></article>';
    } else if (pregame) {
      owned = '<section class="card" id="postgame-missing"><p>' + (anyDesk(g) ? (L === 'zh' ? '本場 MOSPORT 總評尚未刊出。' : 'The MOSPORT editor’s review for this game is not out yet.') :
        (L === 'zh' ? '這場的賽後檢討尚未刊出。' : 'The postgame review for this game is not out yet.')) + '</p><p>' + pregame + '</p></section>';
    }
    /* M5: each research desk's own postgame review, separately pinned, beside (not inside)
       the editor's review. One game, one sample, however many desks wrote about it. */
    var deskReviews = g && g.analysis && g.analysis.deskReviews;
    var deskIds = ['season-record', 'turnovers', 'second-chance'].filter(function (id) { return deskReviews && deskReviews[id]; });
    if (deskIds.length) {
      /* Credited to the channel that wrote it (Founder, 2026-12-02 00:39); the research board's CHANNELS names. */
      var names = L === 'zh' ? { 'season-record': '@戰績控', turnovers: '@護球魔人', 'second-chance': '@二波獵人' } :
        { 'season-record': '@RecordNerd', turnovers: '@BallSecurity', 'second-chance': '@SecondChance' };
      var a = g.analysis, hasInitial = a.stages && a.stages.some(function (s) { return s.stage === 'INITIAL'; });
      var hasCard = { 'season-record': hasInitial, turnovers: hasInitial && !!a.desks, 'second-chance': hasInitial && !!a.desks };
      var when = function (iso) { return c.dateTime(iso); };
      deskSection = '<nav class="edition-index" id="desk-reviews" aria-label="' + (L === 'zh' ? '各頻道賽後檢討' : 'Channel postgame reviews') + '">' + deskIds.map(function (id) {
          return '<a class="pill" href="#desk-review-' + id + '">' + esc(names[id]) + '</a>';
        }).join('') + '</nav><p class="pv edition-sample">' + (L === 'zh' ? '各頻道檢討同一場比賽。' : 'Each channel reviews the same game.') + '</p>' +
        (own ? '' : '<p class="result-note">' + esc(c.finalLine(g)) + '</p>') +
        deskIds.map(function (id) {
          var r = deskReviews[id], copy = r[L];
          var pick = c.teamName(r.originalPick === 'HOME' ? g.home : g.away, 'nick');
          var kind = r.originalVoteKind === 'INITIAL' ? (L === 'zh' ? '最初的賽前分析' : 'original pregame analysis') : (L === 'zh' ? '探索分析' : 'exploratory analysis');
          return '<article class="card edition-article rv-article" id="desk-review-' + id + '" data-desk-review="' + id + '"><p class="lbl lbl-brand">' +
            (L === 'zh' ? 'MOSPORT 研究專欄 · ' : 'MOSPORT Research Column · ') + esc(names[id]) + (L === 'zh' ? ' · 賽後檢討' : ' · Postgame review') + '</p>' +
            '<h2>' + esc(copy.title) + '</h2><p class="lede"><b>' + esc(copy.dek) + '</b></p>' +
            '<p class="pv">' + (L === 'zh' ? '賽前原票：' + esc(pick) + '（' + kind + '）' : 'Original pregame pick: ' + esc(pick) + ' (' + kind + ')') + '</p>' +
            copy.body.split(/\r?\n\s*\n/).filter(function (p) { return p.trim(); }).map(function (p) { return '<p>' + esc(p.trim()) + '</p>'; }).join('') +
            '<p class="pv">' + (L === 'zh' ? '檢討定稿 ' : 'Review filed ') + '<time datetime="' + esc(r.preparedAt) + '">' + esc(when(r.preparedAt)) + ' ' + T('taipei') + '</time></p>' +
            (hasCard[id] ? '<p><a class="pill" href="' + esc(c.href('match.html', { game: g.gameId })) + '#desk-' + id + '">' + (L === 'zh' ? '閱讀這個頻道的賽前專欄' : 'Read this channel’s pregame column') + ' <span aria-hidden="true">→</span></a></p>' : '') +
            '</article>';
        }).join('');
    }
    var body = reviews.length ? reviews.map(function (r) {
      return '<article class="rv-article"><div class="rv-top"><mo-team-logo code="' + esc(r.teams[0]) + '" size="md"></mo-team-logo><mo-team-logo code="' + esc(r.teams[1]) + '" size="md"></mo-team-logo><p class="rv-codes">' + esc(r.teams[0]) + ' @ ' + esc(r.teams[1]) + '</p></div>' +
        '<h2>' + esc(r[L].headline) + '</h2>' + (r[L].summary ? '<p>' + esc(r[L].summary) + '</p>' : '') + (r[L].meta ? '<p class="pv">' + esc(r[L].meta) + '</p>' : '') +
        '<p class="pv">' + esc(T('humanApproved', { at: c.dateLabel(r.approvedOn.slice(0, 10)), ref: r.receiptRef })) + '</p></article>';
    }).join('') : own || deskSection ? '' : '<p class="today-empty">' + T('reviewEmpty') + '</p>';
    return c.readerNav('review') + '<main class="sheet">' +
      '<header class="sheet-head"><p class="kicker">MOSPORT' + (R.demo ? ' <span class="demo-badge">DEMO</span>' : '') + '</p><h1>' + T('reviewTitle') + '</h1><p class="muted">' + T('reviewIntro') + '</p></header>' + owned + deskSection + body + '</main><footer><div class="foot-inner"><b>MOSPORT</b></div></footer>';
  }
};
