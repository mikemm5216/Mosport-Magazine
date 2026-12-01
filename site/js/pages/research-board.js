/*
 * Pregame research board ("option D", Founder-approved 2026-12-01; contract on Mosport-NBA #198).
 * Input: the verified view from js/data/research-display.js (view()). Nothing here computes a pick or a
 * value: numbers are printed at the precision A supplied, and a row without an approved card for its
 * feature is left out together with its channel.
 *
 * Never drawn: percent, win probability or betting wording, "abstain", lock times, digests, reasons.
 * Cards and channels are keyed by feature id; the seat only orders the rows.
 * c: page context (esc, lang, teamName).
 */
(function (root) {
  'use strict';
  function tr(c, en, zh) { return c.lang === 'zh' ? zh : en; }
  function teams() { return root.MOSPORT_TEAMS || null; }
  function colors(code) { var t = teams() && teams().get(code); return t ? t.colors : ['#0B1A3D', '#4D586A']; }
  function rgb(hex) { return [1, 3, 5].map(function (i) { return parseInt(hex.slice(i, i + 2), 16); }); }
  function near(a, b) {
    var x = rgb(a), y = rgb(b);
    return Math.sqrt(x.reduce(function (s, v, i) { return s + (v - y[i]) * (v - y[i]); }, 0)) < 90;
  }
  /* Home keeps its primary; the visitor switches to its secondary when the two primaries would read as one colour. */
  function palette(away, home) {
    var a = colors(away), h = colors(home);
    return { home: h[0], away: near(a[0], h[0]) ? a[1] : a[0] };
  }
  function fixed(v, precision) { return v.toFixed(precision); }
  function recordText(c, r) { return tr(c, r.wins + '–' + r.losses, r.wins + ' 勝 ' + r.losses + ' 敗'); }
  function valueText(c, x, side) {
    return x.unit === 'record' ? recordText(c, x.record[side]) : fixed(x[side + 'Value'], x.displayPrecision);
  }
  function nick(c, code) { return c.esc(c.teamName(code, 'nick')); }
  function logo(c, code, size) { return '<mo-team-logo code="' + c.esc(code) + '" size="' + size + '"></mo-team-logo>'; }

  var W = 398, H = 96, LANE = 40;
  function svg(label, body) {
    return '<svg class="rb-card" viewBox="0 0 ' + W + ' ' + H + '" role="img" aria-label="' + label + '" preserveAspectRatio="xMidYMid meet">' + body + '</svg>';
  }
  function lanes(draw) { return draw('away', 6) + draw('home', 6 + LANE + 4); }
  function laneLabel(text, y, fill) {
    return '<text x="8" y="' + (y + 25) + '" class="rb-card-team" fill="' + fill + '">' + text + '</text>';
  }
  /* Season record: one cell per game played, solid for a win and hollow for a loss. */
  function recordCard(c, x, g, pal) {
    return svg(c.esc(tr(c, 'Season record, one cell per game', '本季戰績，一格一場')), lanes(function (side, y) {
      var r = x.record[side], n = r.wins + r.losses, cell = Math.max(3, Math.min(13, Math.floor(304 / Math.max(n, 1)) - 2)), out = '';
      for (var i = 0; i < n; i++) {
        var px = 86 + i * (cell + 2), py = y + (LANE - cell) / 2;
        out += i < r.wins ? '<rect x="' + px + '" y="' + py + '" width="' + cell + '" height="' + cell + '" fill="' + pal[side] + '"/>'
          : '<rect x="' + (px + 0.75) + '" y="' + (py + 0.75) + '" width="' + (cell - 1.5) + '" height="' + (cell - 1.5) + '" fill="none" stroke="' + pal[side] + '" stroke-width="1.5"/>';
      }
      return laneLabel(c.esc(g[side]), y, pal[side]) + out;
    }));
  }
  /* Turnovers per game: a pass lane cut by one red cross per whole turnover, the ball flying off at the end. */
  function turnoverCard(c, x, g, pal) {
    return svg(c.esc(tr(c, 'Turnovers per game, one cross per turnover', '場均失誤，一個叉代表一次失誤')), lanes(function (side, y) {
      var v = x[side + 'Value'], n = Math.min(24, Math.floor(v)), mid = y + LANE / 2, out = '';
      var end = 86 + Math.max(n, 1) * 12;
      out += '<line x1="80" y1="' + mid + '" x2="' + end + '" y2="' + mid + '" stroke="' + pal[side] + '" stroke-width="2" stroke-dasharray="5 4"/>';
      for (var i = 0; i < n; i++) {
        var px = 90 + i * 12;
        out += '<path d="M' + (px - 3) + ' ' + (mid - 3) + 'l6 6m0-6l-6 6" stroke="#D7262E" stroke-width="2" fill="none"/>';
      }
      out += '<circle cx="' + (end + 14) + '" cy="' + (mid - 6) + '" r="5" fill="#F28A2E"/>' +
        '<path d="M' + (end + 2) + ' ' + (mid - 1) + 'l5-3M' + (end + 3) + ' ' + (mid + 4) + 'l4-2" stroke="#F28A2E" stroke-width="1.5" fill="none"/>';
      return laneLabel(c.esc(g[side]), y, pal[side]) + out;
    }));
  }

  /* Feature id -> approved card and channel. A feature absent here has no approved artwork yet, so its row is
     not drawn. English channel names are provisional (not yet confirmed by the Founder). */
  var FEATURES = {
    SEASON_WIN_RATIO: { card: recordCard, label: ['Season record', '本季戰績'], channel: ['@RecordNerd', '@戰績控'] },
    'chart.turnovers': { card: turnoverCard, label: ['Turnovers per game', '場均失誤'], channel: ['@BallSecurity', '@護球魔人'] }
  };
  function feature(id) { return Object.prototype.hasOwnProperty.call(FEATURES, id) ? FEATURES[id] : null; }

  /** What will be drawn and what is left out (for QA; the reasons never reach the page). */
  function plan(view) {
    var rows = [], omitted = [];
    (view && view.rows || []).forEach(function (r) {
      if (feature(r.featureId)) rows.push(r); else omitted.push({ featureId: r.featureId, reason: 'NO_APPROVED_CARD' });
    });
    var mosport = view && view.mosport && feature(view.mosport.featureId) ? view.mosport : null;
    if (view && view.mosport && !mosport) omitted.push({ featureId: view.mosport.featureId, reason: 'NO_APPROVED_CARD_OFFICIAL' });
    return { rows: rows, mosport: mosport, omitted: omitted };
  }

  function pickCode(g, x) { return x.pick === 'HOME' ? g.home : g.away; }
  function chip(c, text, color) { return '<span class="rb-chip" style="--team:' + color + '">' + text + '</span>'; }
  function rowHtml(c, x, g, pal, channel, official) {
    var f = feature(x.featureId), side = x.pick === 'HOME' ? 'home' : 'away';
    return '<article class="rb-row' + (official ? ' rb-official' : '') + '" data-feature="' + c.esc(x.featureId) + '">' + f.card(c, x, g, pal) +
      '<h3>' + c.esc(tr(c, f.label[0], f.label[1])) + '</h3>' +
      '<p class="rb-values"><span>' + nick(c, g.away) + ' ' + c.esc(valueText(c, x, 'away')) + '</span><span>' + nick(c, g.home) + ' ' + c.esc(valueText(c, x, 'home')) + '</span></p>' +
      '<p class="rb-by"><span class="rb-channel">' + c.esc(channel) + '</span><span class="rb-pick">' + tr(c, 'Picks ', '選 ') +
      chip(c, nick(c, pickCode(g, x)), pal[side]) + '</span></p></article>';
  }
  function sourceLinks(c, list) {
    var seen = {}, out = [];
    list.forEach(function (s) {
      var host = new URL(s.url).hostname, label = host === 'www.nba.com' ? tr(c, 'NBA.com game page', 'NBA.com 賽事頁') : 'ESPN';
      if (seen[s.url]) return;
      seen[s.url] = true;
      out.push('<a class="source" href="' + c.esc(s.url) + '" target="_blank" rel="noopener noreferrer">' + c.esc(label) + ' ↗</a>');
    });
    return out.join(' · ');
  }

  /** The board for one game, or '' when nothing may be drawn. */
  function render(c, view) {
    var p = plan(view);
    if (!p.rows.length && !p.mosport) return '';
    var g = { away: view.away, home: view.home }, pal = palette(g.away, g.home);
    var name = function (x) { var f = feature(x.featureId); return tr(c, f.channel[0], f.channel[1]); };
    var standing = function (side) {
      var here = p.rows.filter(function (r) { return (r.pick === 'HOME') === (side === 'home'); });
      var official = p.mosport && (p.mosport.pick === 'HOME') === (side === 'home');
      return '<div class="rb-side" style="--team:' + pal[side] + '">' + logo(c, g[side], 44) + '<strong>' + nick(c, g[side]) + '</strong><span class="rb-stand">' +
        (official ? '<b class="rb-who rb-who-official">Mosport</b>' : '') +
        here.map(function (r) { return '<b class="rb-who">' + c.esc(name(r)) + '</b>'; }).join('') + '</span></div>';
    };
    var all = [].concat.apply(p.mosport ? p.mosport.sources.slice() : [], p.rows.map(function (r) { return r.sources; }));
    return '<section class="rb" id="research-board" aria-label="' + tr(c, 'Pregame research', '賽前研究') + '">' +
      '<p class="rb-kicker">' + tr(c, 'Pregame research', '賽前研究') + '</p>' +
      '<div class="rb-standing">' + standing('away') + standing('home') + '</div>' +
      (p.mosport ? '<p class="rb-verdict">' + tr(c, 'Mosport picks the ' + nick(c, pickCode(g, p.mosport)) + '.', 'Mosport 選' + nick(c, pickCode(g, p.mosport)) + '。') + '</p>' : '') +
      (p.mosport ? rowHtml(c, p.mosport, g, pal, 'Mosport', true) : '') +
      p.rows.map(function (r) { return rowHtml(c, r, g, pal, name(r), false); }).join('') +
      '<p class="rb-sources">' + tr(c, 'Sources: ', '資料來源：') + sourceLinks(c, all) + '</p></section>';
  }

  var api = { render: render, plan: plan, palette: palette, FEATURES: FEATURES };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  root.MOSPORT_RESEARCH_BOARD = api;
})(typeof window !== 'undefined' ? window : globalThis);
