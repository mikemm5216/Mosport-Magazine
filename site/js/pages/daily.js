/*
 * Public daily report with official NBA finals, tonight's slate and research settlement.
 * Reader copy never states verification status (Issue #50 D3).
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

  function tr(c, en, zh) { return c.lang === 'zh' ? zh : en; }

  function researchSettlement(c, settlement) {
    var title = tr(c, 'Research prediction settlement', '研究預測結算');
    var html = '<section class="daily-settlement" lang="' + (c.lang === 'zh' ? 'zh-Hant' : 'en') +
      '" aria-labelledby="daily-settlement-title"><h2 id="daily-settlement-title">' + title + '</h2>';
    var labels = {
      HIT: tr(c, 'Hit', '命中'),
      MISS: tr(c, 'Miss', '未中'),
      ABSTAIN: tr(c, 'Abstained', '棄權'),
      NO_PREGAME_PREDICTION: tr(c, 'No pregame prediction', '無賽前預測'),
      MISSING: tr(c, 'Unavailable', '資料缺漏')
    };
    var tallyLabels = {
      HIT: tr(c, 'hits', '命中'), MISS: tr(c, 'misses', '未中'),
      ABSTAIN: tr(c, 'abstentions', '棄權'),
      NO_PREGAME_PREDICTION: tr(c, 'without a pregame prediction', '無賽前預測'),
      MISSING: tr(c, 'unavailable', '資料缺漏')
    };
    if (!validSettlement(settlement, labels)) {
      return html + '<p>' + tr(c, 'Settlement unavailable for this report.', '這份日報尚無結算資料。') + '</p></section>';
    }
    var tally = Object.keys(tallyLabels).filter(function (status) {
      return status === 'HIT' || status === 'MISS' || settlement.tally[status] > 0;
    }).map(function (status) {
      return c.esc(String(settlement.tally[status])) + ' ' + tallyLabels[status];
    }).join(' · ');
    return html + '<p class="settlement-rule">' +
      tr(c, 'Season record rule · Team picks only', '當季戰績規則 · 僅顯示球隊選擇') +
      '</p><p class="settlement-tally">' + tally + '</p><ul>' +
      settlement.games.map(function (game) {
        var result = game.status === null ? labels.MISSING : labels[game.status];
        if (game.missing === 'ANALYSIS_MISSING') result = tr(c, 'Analysis missing', '缺少分析');
        if (game.missing === 'CHECK_MISSING') result = tr(c, 'Settlement missing', '缺少結算');
        return '<li><span class="settlement-matchup">' + c.esc(game.away) + ' @ ' + c.esc(game.home) +
          '</span><span class="settlement-result">' +
          (game.pick ? tr(c, 'Pick ', '研究預測 ') + c.esc(game.pick) + ' · ' : '') +
          (game.status ? tr(c, 'Result ', '結果 ') : '') + result + '</span></li>';
      }).join('') + '</ul></section>';
  }

  function validSettlement(settlement, labels) {
    if (!Array.isArray(settlement?.games) || !settlement.games.length ||
        !settlement.tally || typeof settlement.tally !== 'object' || Array.isArray(settlement.tally)) return false;
    var statuses = Object.keys(labels);
    var counts = Object.fromEntries(statuses.map(function (status) { return [status, 0]; }));
    var validGames = settlement.games.every(function (game) {
      if (!game || typeof game.away !== 'string' || !/^[A-Z]{3}$/.test(game.away) ||
          typeof game.home !== 'string' || !/^[A-Z]{3}$/.test(game.home) ||
          (game.pick !== null && game.pick !== game.away && game.pick !== game.home)) return false;
      var status = game.status;
      if (status === null) {
        if (!['ANALYSIS_MISSING', 'ANALYSIS_INVALID', 'CHECK_MISSING', 'CHECK_INVALID'].includes(game.missing)) return false;
        status = 'MISSING';
      } else if (typeof status !== 'string' || status === 'MISSING' ||
                 !Object.prototype.hasOwnProperty.call(labels, status)) return false;
      counts[status]++;
      return true;
    });
    return validGames && statuses.every(function (status) {
      return Object.prototype.hasOwnProperty.call(settlement.tally, status) && settlement.tally[status] === counts[status];
    });
  }

  root.MOSPORT_PAGE = {
    id: 'daily',
    skipPipeline: true,
    readerNav: true,
    defaultSchedule: function () { return null; },
    render: function (c) {
      return c.readerNav('daily') + '<main class="daily" id="daily-root" lang="en"><p>Loading…</p></main>';
    },
    after: function (c) {
      var rootEl = document.getElementById('daily-root');
      if (!rootEl) return;
      var wanted = new URLSearchParams(location.search).get('date');
      fetchJson('data/daily/index.json').then(function (idx) {
        var day = wanted || idx.latest;
        if (!day || !idx.days || idx.days.indexOf(day) < 0) {
          rootEl.innerHTML = heading(c, idx, day) + '<p class="empty">No daily report yet for this date.</p>';
          return;
        }
        return fetchJson('data/daily/' + day + '.json').then(function (report) {
          if (report.schema !== 'mosport-media/daily-report@1' || report.leagueDay !== day)
            throw new Error('SCHEMA');
          rootEl.innerHTML = heading(c, idx, day) +
            '<p class="lede">Official NBA finals for ' + c.esc(etLong(day)) + ' (ET), plus tonight\'s slate.</p>' +
            researchSettlement(c, report.settlement) +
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
            '<p class="src">Source: official NBA result pages. MOSPORT does not invent scores. ' +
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
