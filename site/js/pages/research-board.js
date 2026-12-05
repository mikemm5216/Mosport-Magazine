/*
 * Pregame research board ("option D", Founder-approved 2026-12-01; contract on Mosport-NBA #198).
 * Input: the verified view from js/data/research-display.js (view()). Nothing here computes a pick or a
 * value: numbers are printed at the precision A supplied, and a row without an approved card for its
 * feature is left out together with its channel.
 *
 * Never drawn: percent, win probability or betting wording, "abstain", lock times, digests, reasons.
 * Icons, cards and channels are keyed by feature id; the seat only orders the rows.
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
  /* Jersey and trim for a character standing with a side: the side's board colour and the team's other colour. */
  function kit(code, color) {
    var k = colors(code), trim = k[0] === color ? k[1] : k[0];
    return { jersey: color, trim: near(trim, color) ? '#FFFFFF' : trim };
  }
  function fixed(v, precision) { return v.toFixed(precision); }
  function recordText(c, r) { return tr(c, r.wins + '–' + r.losses, r.wins + ' 勝 ' + r.losses + ' 敗'); }
  /* A's WIN_LOSS_RECORD rows carry { wins, losses } per side. A has published no other display unit yet; a numeric
     unit would be printed at A's precision. */
  function valueText(c, x, side) {
    return x.unit === 'WIN_LOSS_RECORD' ? recordText(c, x[side + 'Value']) : fixed(x[side + 'Value'], x.displayPrecision);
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
      var r = x[side + 'Value'], n = r.wins + r.losses, cell = Math.max(3, Math.min(13, Math.floor(304 / Math.max(n, 1)) - 2)), out = '';
      for (var i = 0; i < n; i++) {
        var px = 86 + i * (cell + 2), py = y + (LANE - cell) / 2;
        out += i < r.wins ? '<rect x="' + px + '" y="' + py + '" width="' + cell + '" height="' + cell + '" fill="' + pal[side] + '"/>'
          : '<rect x="' + (px + 0.75) + '" y="' + (py + 0.75) + '" width="' + (cell - 1.5) + '" height="' + (cell - 1.5) + '" fill="none" stroke="' + pal[side] + '" stroke-width="1.5"/>';
      }
      return laneLabel(c.esc(g[side]), y, pal[side]) + out;
    }));
  }
  function icons() { return root.MOSPORT_RESEARCH_ICONS || (typeof require === 'function' ? require('./research-icons.js') : null); }
  /* Per-game counts: one of the feature's own icons per whole unit of A's value (drawing only; the printed number
     keeps A's precision). The row count is capped so the lane never overflows. */
  function pictogramCard(icon) {
    return function (c, x, g, pal, label) {
      return svg(c.esc(label), lanes(function (side, y) {
        // Both lanes share one icon size, chosen from the larger side, so the two rows compare by eye.
        var most = Math.min(60, Math.floor(Math.max(x.awayValue, x.homeValue))), size = most > 32 ? 11 : most > 13 ? 17 : 20;
        var n = Math.min(60, Math.floor(x[side + 'Value'])), perRow = Math.floor(304 / (size + 2));
        var rows = Math.max(1, Math.ceil(n / perRow)), top = y + (LANE - rows * (size + 1)) / 2, out = '';
        for (var i = 0; i < n; i++) out += icons().svg(icon, size, 86 + (i % perRow) * (size + 2), top + Math.floor(i / perRow) * (size + 1));
        return laneLabel(c.esc(g[side]), y, pal[side]) + out;
      }));
    };
  }

  /* Channels follow the feature's family; a channel may have an approved MOSPORT character (registry logos
     character-<name>). Names were delegated to the implementer by the Founder on 2026-12-01 and stay editable here. */
  var CHANNELS = {
    record: { name: ['@RecordNerd', '@戰績控'], icon: 'mic', character: 'reporter' },
    ball: { name: ['@BallSecurity', '@護球魔人'], icon: 'megaphone', character: 'fan' },
    glass: { name: ['@SecondChance', '@二波獵人'], icon: 'cap', character: 'streetballer' },
    offense: { name: ['@BucketNotes', '@進攻筆記'], icon: 'megaphone', character: 'offense' },
    defense: { name: ['@LockdownLog', '@鐵壁日記'], icon: 'cap', character: 'defense' },
    official: { name: ['Mosport', 'Mosport'], icon: 'headset', character: 'anchor' }
  };
  /* Feature id -> icon, card, label and channel. A feature absent here has no approved artwork, so its row is not
     drawn. chart.* keys beyond turnovers / assists / pointsSecondChance await A's candidate list on Mosport-NBA #198. */
  function count(icon, en, zh, channel) { return { icon: icon, card: pictogramCard(icon), label: [en, zh], channel: channel }; }
  var FEATURES = {
    SEASON_WIN_RATIO: { icon: 'record', card: recordCard, label: ['Season record', '本季戰績'], channel: 'record' },
    'chart.turnovers': count('turnovers', 'Turnovers per game', '場均失誤', 'ball'),
    'chart.steals': count('steals', 'Steals per game', '場均抄截', 'ball'),
    'chart.pointsFromTurnovers': count('pointsFromTurnovers', 'Points off turnovers', '失誤後得分', 'ball'),
    'chart.reboundsOffensive': count('offRebound', 'Offensive rebounds per game', '場均進攻籃板', 'glass'),
    'chart.reboundsDefensive': count('reboundsDefensive', 'Defensive rebounds per game', '場均防守籃板', 'glass'),
    'chart.reboundsTotal': count('reboundsTotal', 'Rebounds per game', '場均籃板', 'glass'),
    'chart.pointsSecondChance': count('secondChance', 'Second-chance points', '二次進攻得分', 'glass'),
    'chart.assists': count('assists', 'Assists per game', '場均助攻', 'offense'),
    'chart.pointsInThePaint': count('pointsInThePaint', 'Points in the paint', '禁區得分', 'offense'),
    'chart.pointsFastBreak': count('pointsFastBreak', 'Fast-break points', '快攻得分', 'offense'),
    'chart.biggestLead': count('biggestLead', 'Biggest lead', '最大領先', 'offense'),
    'chart.blocks': count('blocks', 'Blocks per game', '場均阻攻', 'defense'),
    'chart.foulsPersonal': count('foulsPersonal', 'Fouls per game', '場均犯規', 'defense')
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
  function channelOf(x, official) { return CHANNELS[official ? 'official' : feature(x.featureId).channel]; }
  /* Founder 2026-12-01: a character wears the colours of the team it picks (no name, no number on the shirt). */
  function character(ch, k) {
    return ch.character ? '<mo-character name="' + ch.character + '"' + (k ? ' jersey="' + k.jersey + '" trim="' + k.trim + '"' : '') + '></mo-character>' : icons().svg(ch.icon, 28);
  }
  function rowHtml(c, x, g, pal, official) {
    var f = feature(x.featureId), side = x.pick === 'HOME' ? 'home' : 'away', ch = channelOf(x, official), label = tr(c, f.label[0], f.label[1]);
    return '<article class="rb-row' + (official ? ' rb-official' : '') + '" data-feature="' + c.esc(x.featureId) + '">' + f.card(c, x, g, pal, label) +
      '<h3>' + icons().svg(f.icon, 24) + c.esc(label) + '</h3>' +
      '<p class="rb-values"><span>' + nick(c, g.away) + ' ' + c.esc(valueText(c, x, 'away')) + '</span><span>' + nick(c, g.home) + ' ' + c.esc(valueText(c, x, 'home')) + '</span></p>' +
      '<p class="rb-by"><span class="rb-channel">' + character(ch, kit(pickCode(g, x), pal[side])) + c.esc(tr(c, ch.name[0], ch.name[1])) + '</span><span class="rb-pick">' + tr(c, 'Picks ', '選 ') +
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
    /* Each channel stands once on the side it picks; a channel whose rows split sides stands on both. */
    var standing = function (side) {
      var seen = {}, who = [];
      if (p.mosport && (p.mosport.pick === 'HOME') === (side === 'home')) who.push(CHANNELS.official);
      p.rows.forEach(function (r) {
        var ch = channelOf(r, false);
        if ((r.pick === 'HOME') === (side === 'home') && !seen[ch.name[1]]) { seen[ch.name[1]] = true; who.push(ch); }
      });
      return '<div class="rb-side" style="--team:' + pal[side] + '">' + logo(c, g[side], 44) + '<strong>' + nick(c, g[side]) + '</strong><span class="rb-stand">' +
        who.map(function (ch) {
          return '<b class="rb-who' + (ch === CHANNELS.official ? ' rb-who-official' : '') + '">' + character(ch, kit(g[side], pal[side])) + '<i>' + c.esc(tr(c, ch.name[0], ch.name[1])) + '</i></b>';
        }).join('') + '</span></div>';
    };
    var all = [].concat.apply(p.mosport ? p.mosport.sources.slice() : [], p.rows.map(function (r) { return r.sources; }));
    return '<section class="rb' + (view.preview ? ' rb-is-preview' : '') + '" id="research-board" aria-label="' + tr(c, 'Pregame research', '賽前研究') + '">' +
      '<p class="rb-kicker">' + tr(c, 'Pregame research', '賽前研究') + '</p>' +
      // A's PREVIEW_ONLY file (local preview build only) is always labelled; it is not a publication.
      (view.preview ? '<p class="rb-preview">' + tr(c, 'Preview only · not published', '僅供預覽 · 尚未公開') + '</p>' : '') +
      '<div class="rb-standing">' + standing('away') + standing('home') + '</div>' +
      (p.mosport ? '<p class="rb-verdict">' + tr(c, 'Mosport picks the ' + nick(c, pickCode(g, p.mosport)) + '.', 'Mosport 選' + nick(c, pickCode(g, p.mosport)) + '。') + '</p>' : '') +
      (p.mosport ? rowHtml(c, p.mosport, g, pal, true) : '') +
      p.rows.map(function (r) { return rowHtml(c, r, g, pal, false); }).join('') +
      '<p class="rb-sources">' + tr(c, 'Sources: ', '資料來源：') + sourceLinks(c, all) + '</p></section>';
  }

  var api = { render: render, plan: plan, palette: palette, kit: kit, FEATURES: FEATURES, CHANNELS: CHANNELS };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  root.MOSPORT_RESEARCH_BOARD = api;
})(typeof window !== 'undefined' ? window : globalThis);
