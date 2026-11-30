/*
 * Public daily report in the Reader V3 layout: shared header, a score strip of the report's
 * official finals, the report body and the V3 footer. Facts only: official NBA finals + the
 * next slate. Reader copy never states verification status (Issue #50 D3).
 * Does not use the World / issue pipeline (skipPipeline). The finals shown are the report's own,
 * which the public build checks against the pinned two-source results (build-public-release dailyGate).
 */
(function (root) {
  function fetchJson(url) {
    return fetch(url, { cache: 'no-cache' }).then(function (res) {
      if (res.status !== 200) throw new Error('HTTP_' + res.status);
      return res.json();
    });
  }
  function tr(c, en, zh) { return c.lang === 'zh' ? zh : en; }
  function nick(c, code) { return c.esc(c.teamName(code, 'nick')); }
  function full(c, code) { return c.esc(c.teamName(code)); }
  /* No team marks here: the editorial team-identification publication covers the Today, Schedule,
     Match and Review pages only (components.js); widening it to Daily is a Founder rights decision. */
  function hrefWithout(c, path, extra, drop) {
    var k = new URLSearchParams(c.keepQuery().slice(1));
    (drop || []).forEach(function (key) { k.delete(key); });
    Object.keys(extra || {}).forEach(function (key) { k.set(key, extra[key]); });
    var s = k.toString();
    return path + (s ? '?' + s : '');
  }
  function link(c, extra) { return hrefWithout(c, 'daily.html', extra || {}, ['schedule', 'game']); }
  // The game page's day is the Taipei date of its tip-off.
  var taipeiDay = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Taipei' });
  function matchHref(c, g) {
    var extra = { game: g.nbaGameId, schedule: g.nbaGameId };
    if (typeof g.tipoff === 'string' && Number.isFinite(Date.parse(g.tipoff))) extra.date = taipeiDay.format(new Date(g.tipoff));
    return hrefWithout(c, 'reader-v3.html', extra, []);
  }
  var count = function (n) { return typeof n === 'number' && Number.isInteger(n) && n >= 0; };

  var easternDay = new Intl.DateTimeFormat('en-CA', { timeZone: 'America/New_York' });
  function editionPending(latest, now) {
    var previous = new Date(easternDay.format(now) + 'T12:00:00Z');
    previous.setUTCDate(previous.getUTCDate() - 1);
    return !latest || latest < previous.toISOString().slice(0, 10);
  }

  function partialCoverage(config, leagueDay, finals) {
    // https://pr.nba.com/2026-27-nba-regular-season-schedule
    // The NBA lists unassigned games for Dec 4–10 ET and the Cup final on Dec 11 ET.
    if (!config?.seasonEditions?.length || (leagueDay >= '2026-12-04' && leagueDay <= '2026-12-11')) return null;
    var scheduled = new Set([...(config.editions || []), ...config.seasonEditions]
      .filter(g => Number.isFinite(Date.parse(g.tipoff)) && easternDay.format(new Date(g.tipoff)) === leagueDay).map(g => g.id));
    var included = new Set(finals.map(g => g.nbaGameId));
    if (included.size >= scheduled.size || [...included].some(id => !scheduled.has(id))) return null;
    return { included: included.size, scheduled: scheduled.size };
  }

  function pending(c) {
    return tr(c, 'The next daily report is pending.', '下一期日報尚待發布。');
  }

  if (typeof module !== 'undefined' && module.exports) {
    module.exports = { editionPending, partialCoverage };
    return;
  }

  function strip(c, finals) {
    if (!finals.length) return '';
    return c.scoreStrip(tr(c, 'Final scores', '終場比分'), finals.map(function (g) {
      function row(side) {
        var pts = side === 'away' ? g.awayScore : g.homeScore, other = side === 'away' ? g.homeScore : g.awayScore;
        return '<div class="team-row"><span>' + nick(c, g[side]) + '</span><b class="pts' + (pts > other ? ' winner' : '') + '">' + pts + '</b></div>';
      }
      return '<a class="chip" href="' + c.esc(matchHref(c, g)) + '"><span class="chip-status">' + c.esc(c.T('final')) + '</span>' + row('away') + row('home') + '</a>';
    }).join(''));
  }
  function footer(c, report) {
    var first = report && report.finals && report.finals[0];
    var line = first ? '<a class="source" href="' + c.esc(first.officialUrl) + '" target="_blank" rel="noopener noreferrer">' +
      tr(c, 'Source: NBA', '資料來源：NBA') + ' ↗</a>' : '';
    return '<footer><div class="foot-inner"><b>MOSPORT</b><div class="foot-source">' + line + '</div></div></footer>';
  }
  function days(c, idx, day) {
    var list = (idx && idx.days) || [];
    if (list.length < 2) return '';
    return '<nav class="days" aria-label="' + tr(c, 'Report dates', '日報日期') + '">' + list.slice().sort().reverse().map(function (d) {
      return '<a href="' + c.esc(link(c, { date: d })) + '"' + (d === day ? ' aria-current="page"' : '') + '>' + c.esc(c.dateLabel(d)) + '</a>';
    }).join('') + '</nav>';
  }
  function body(c, idx, report, awaitingEdition) {
    var finals = report.finals.filter(function (g) { return count(g.awayScore) && count(g.homeScore); });
    var etDay = c.dateLabel(report.leagueDay);
    var coverage = partialCoverage(root.MOSPORT_CONFIG, report.leagueDay, finals);
    return '<main class="daily-v3"><section class="board"><div class="daily">' + days(c, idx, report.leagueDay) +
      '<header class="daily-head"><p class="issue">' + tr(c, 'DAILY REPORT', '每日日報') + ' · ' + c.esc(tr(c, 'ET ', '美東 ') + etDay) + '</p>' +
      '<h1>' + tr(c, 'Daily report', '日報') + ' · ' + c.esc(etDay) + '</h1>' +
      '<p class="lede">' + tr(c, 'Official NBA finals for ' + c.esc(etDay) + ' (ET), plus the next slate. Facts only.',
        '美東 ' + c.esc(etDay) + ' 的 NBA 官方終場比分，以及下一個比賽日的賽程。只列事實。') + '</p></header>' +
      (awaitingEdition ? '<p class="empty" role="status">' + pending(c) + '</p>' : '') +
      '<h2>' + tr(c, 'Official finals', '官方終場') + '</h2>' +
      (coverage ? '<p class="lede">' + tr(c, coverage.included + '/' + coverage.scheduled + ' games included',
        '已收錄 ' + coverage.included + '／' + coverage.scheduled + ' 場') + '</p>' : '') + '<ul>' + finals.map(function (g) {
        return '<li><a href="' + c.esc(matchHref(c, g)) + '">' + full(c, g.away) + ' @ ' + full(c, g.home) + '</a>' +
          '<span class="score">' + g.awayScore + '–' + g.homeScore + '</span></li>';
      }).join('') + '</ul>' +
      '<h2>' + tr(c, 'Next slate · ET ', '下一個比賽日 · 美東 ') + c.esc(c.dateLabel(report.slateDay)) + '</h2><ul>' +
      (report.slate.length ? report.slate.map(function (g) {
        return '<li><a href="' + c.esc(matchHref(c, g)) + '">' + full(c, g.away) + ' @ ' + full(c, g.home) + '</a>' +
          '<span class="time"><time datetime="' + c.esc(g.tipoff) + '">' + c.esc(c.dateTime(g.tipoff)) + ' ' + c.esc(c.T('taipei')) + '</time></span></li>';
      }).join('') : '<li>' + tr(c, 'None listed.', '尚無賽程。') + '</li>') + '</ul>' +
      '<p class="src">' + tr(c, 'Source: official NBA result pages. MOSPORT does not invent scores.', '資料來源：NBA 官方賽果頁面。MOSPORT 不編造比分。') + '</p>' +
      '</div></section></main>';
  }

  root.MOSPORT_PAGE = {
    id: 'daily',
    skipPipeline: true,
    readerNav: true,
    defaultSchedule: function () { return null; },
    render: function (c) {
      return '<div id="daily-root">' + c.readerNav('daily') + '<main class="daily-v3"><section class="board"><div class="daily"><p>' +
        c.esc(c.T('loading')) + '</p></div></section></main>' + footer(c, null) + '</div>';
    },
    after: function (c) {
      var rootEl = document.getElementById('daily-root');
      if (!rootEl) return;
      var wanted = new URLSearchParams(location.search).get('date');
      var nav = c.readerNav('daily');
      function done(html) { rootEl.innerHTML = html; if (root.MOSPORT_REFRESH_SLOTS) root.MOSPORT_REFRESH_SLOTS(); if (root.MOSPORT_APP && root.MOSPORT_APP.railHint) root.MOSPORT_APP.railHint(); }
      function empty(text) {
        return nav + '<main class="daily-v3"><section class="board"><div class="daily"><h1>' + tr(c, 'Daily report', '日報') + '</h1><p class="empty">' + text + '</p></div></section></main>' + footer(c, null);
      }
      fetchJson('data/daily/index.json').then(function (idx) {
        var explicitDay = wanted && /^\d{4}-\d{2}-\d{2}$/.test(wanted);
        var day = explicitDay ? wanted : idx.latest;
        var now = new Date();
        var missing = explicitDay && day < easternDay.format(now)
          ? tr(c, 'No daily report for this date.', '這天沒有日報。')
          : tr(c, 'No daily report has been published for this date.', '這天的日報尚未發布。');
        if (!Array.isArray(idx.days) || !idx.days.length) {
          // Nothing published: Daily leaves its own nav too, matching every other page.
          nav = c.readerNav('daily', { noDaily: true });
          done(empty(explicitDay ? missing : pending(c)));
          return;
        }
        if (!day || idx.days.indexOf(day) < 0) {
          done(empty(missing +
            (idx.latest ? ' <a href="' + c.esc(link(c, { date: idx.latest })) + '">' + tr(c, 'Latest report', '最新日報') + ' →</a>' : '')));
          return;
        }
        return fetchJson('data/daily/' + day + '.json').then(function (report) {
          if (report.schema !== 'mosport-media/daily-report@1' || report.leagueDay !== day || !Array.isArray(report.finals) || !Array.isArray(report.slate))
            throw new Error('SCHEMA');
          done(nav + strip(c, report.finals) + body(c, idx, report, !explicitDay && editionPending(day, now)) + footer(c, report));
        });
      }).catch(function () {
        done(empty(tr(c, 'The daily report could not be loaded.', '日報暫時無法載入。')));
      });
    }
  };
})(typeof window !== 'undefined' ? window : globalThis);
