/*
 * Public English daily report. Facts only: MAG-AUTO verified finals + tonight's slate.
 * Does not use the World / issue pipeline (skipPipeline).
 */
(function (root) {
  function fetchJson(url) {
    return fetch(url, { cache: 'no-cache' }).then(function (res) {
      if (res.status !== 200) throw new Error('HTTP_' + res.status);
      return res.json();
    });
  }
  function etTime(iso) {
    return new Intl.DateTimeFormat('en-US', {
      timeZone: 'America/New_York', hour: 'numeric', minute: '2-digit', hour12: true
    }).format(new Date(iso));
  }
  function etLong(day) {
    var p = day.split('-').map(Number);
    return new Intl.DateTimeFormat('en-US', {
      timeZone: 'America/New_York', weekday: 'long', month: 'long', day: 'numeric', year: 'numeric'
    }).format(new Date(Date.UTC(p[0], p[1] - 1, p[2], 16)));
  }
  function team(c, code) {
    var t = root.MOSPORT_TEAMS && root.MOSPORT_TEAMS.get(code);
    return t ? t.city.en + ' ' + t.name.en : code;
  }
  function hrefWithout(c, path, extra, drop) {
    var k = new URLSearchParams(c.keepQuery().slice(1));
    (drop || []).forEach(function (key) { k.delete(key); });
    Object.keys(extra || {}).forEach(function (key) { k.set(key, extra[key]); });
    var s = k.toString();
    return path + (s ? '?' + s : '');
  }
  function link(c, extra) { return hrefWithout(c, 'daily.html', extra || {}, ['schedule', 'game']); }
  function matchHref(c, date, game) { return hrefWithout(c, 'reader-v3.html', { date: date, game: game }, ['schedule']); }

  root.MOSPORT_PAGE = {
    id: 'daily',
    skipPipeline: true,
    readerNav: true,
    defaultSchedule: function () { return null; },
    render: function (c) {
      return c.readerNav('daily') + '<main class="daily" id="daily-root"><p>' + c.esc(c.T('loading')) + '</p></main>';
    },
    after: function (c) {
      var rootEl = document.getElementById('daily-root');
      if (!rootEl) return;
      var wanted = new URLSearchParams(location.search).get('date');
      fetchJson('data/daily/index.json').then(function (idx) {
        var day = wanted || idx.latest;
        if (!day || !idx.days || idx.days.indexOf(day) < 0) {
          rootEl.innerHTML = heading(c, idx, day) + '<p class="empty">No daily report is available for this date. A report is published only when at least one official final has been two-source verified.</p>';
          return;
        }
        return fetchJson('data/daily/' + day + '.json').then(function (report) {
          if (report.schema !== 'mosport-media/daily-report@1' || report.leagueDay !== day)
            throw new Error('SCHEMA');
          rootEl.innerHTML = heading(c, idx, day) +
            '<p class="lede">Official verified NBA finals for ' + c.esc(etLong(day)) + ' (ET), plus tonight\'s slate. Facts only.</p>' +
            '<h2>Official finals</h2><ul>' + report.finals.map(function (g) {
              return '<li><a href="' + c.esc(matchHref(c, report.leagueDay, g.nbaGameId)) + '">' +
                c.esc(team(c, g.away)) + ' @ ' + c.esc(team(c, g.home)) + '</a>' +
                '<span class="score">' + c.esc(String(g.awayScore)) + '–' + c.esc(String(g.homeScore)) + '</span></li>';
            }).join('') + '</ul>' +
            '<h2>Tonight (ET ' + c.esc(report.slateDay) + ')</h2><ul>' +
            (report.slate.length ? report.slate.map(function (g) {
              return '<li><a href="' + c.esc(matchHref(c, report.slateDay, g.nbaGameId)) + '">' +
                c.esc(team(c, g.away)) + ' @ ' + c.esc(team(c, g.home)) + '</a>' +
                '<span class="time">' + c.esc(etTime(g.tipoff)) + ' ET</span></li>';
            }).join('') : '<li>None listed.</li>') + '</ul>' +
            '<p class="src">Sources: official NBA result pages, confirmed by ESPN. MOSPORT does not invent scores. ' +
            (report.finals[0] ? '<a href="' + c.esc(report.finals[0].officialUrl) + '" rel="noopener noreferrer">NBA.com</a>' : '') +
            '</p>';
        });
      }).catch(function () {
        rootEl.innerHTML = '<h1>Daily report</h1><p class="empty">The daily report could not be loaded.</p>';
      });
    }
  };

  function heading(c, idx, day) {
    var days = (idx && idx.days) || [];
    var nav = days.map(function (d) {
      var on = d === day ? ' is-on' : '';
      return '<a class="' + on + '" href="' + c.esc(link(c, { date: d })) + '"' + (d === day ? ' aria-current="page"' : '') + '>' + c.esc(d) + '</a>';
    }).join('');
    return '<nav class="days" aria-label="Report dates">' + nav + '</nav><h1>Daily report</h1>';
  }
})(typeof window !== 'undefined' ? window : globalThis);
