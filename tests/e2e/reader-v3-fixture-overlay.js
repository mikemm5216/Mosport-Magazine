/* TEST ONLY. Overlay the Reader V3 fixtures onto a throw-away public build
   (never site/ and never a deploy directory) so the side rail, records, venue
   and the extra team-stat rows can be seen before DATA's game-box@2 lands.
   Usage: node tests/e2e/reader-v3-fixture-overlay.js /tmp/<build> */
'use strict';
const fs = require('node:fs');
const path = require('node:path');
const dir = path.resolve(process.argv[2] || '');
const site = path.resolve(__dirname, '../../site');
if (!dir.startsWith(require('node:os').tmpdir() + path.sep) || dir.startsWith(site))
  throw Error('FIXTURE_OVERLAY_ONLY_IN_TMP: ' + dir);
const fx = name => JSON.parse(fs.readFileSync(path.join(__dirname, '../fixtures/reader-v3', name)));
const standings = fx('standings.fixture.json');
delete standings._fixture;
fs.writeFileSync(path.join(dir, 'data/nba-standings.json'), JSON.stringify(standings));
const extras = fx('box-extras.fixture.json');
delete extras._fixture;
const cfgPath = path.join(dir, 'js/production-config.js');
let cfg = fs.readFileSync(cfgPath, 'utf8');
cfg += '\n/* TEST FIXTURE OVERLAY */\n(function(x){var b=window.MOSPORT_CONFIG.gameBoxes;Object.keys(x).forEach(function(id){if(!b[id])return;' +
  'if(x[id].arena)b[id].arena=x[id].arena;["away","home"].forEach(function(s){Object.assign(b[id][s],x[id][s]||{});});});})(' + JSON.stringify(extras) + ');\n';
fs.writeFileSync(cfgPath, cfg);
// Until DATA's contract lands, the closed @1 shape refuses the new fields; open it in this copy only.
const cPath = path.join(dir, 'js/contracts/contracts.js');
let c = fs.readFileSync(cPath, 'utf8');
const team = "rebounds: boxStat, assists: boxStat\n  } };";
if (c.includes(team)) {
  const opt = "{ t: 'int', min: 0, max: 400 }";
  c = c.replace(team, "rebounds: boxStat, assists: boxStat, record: { t: 'object' }, " +
    ['steals', 'blocks', 'turnovers', 'pointsOffTurnovers', 'pointsInPaint', 'fastBreakPoints', 'biggestLead'].map(k => k + ': ' + opt).join(', ') + "\n  } };");
  c = c.replace("away: boxTeam, home: boxTeam\n  };", "away: boxTeam, home: boxTeam, arena: { t: 'object' }\n  };");
}
fs.writeFileSync(cPath, c);
// DATA's pipeline will pass `arena` through to game.box; mirror that here only.
const pPath = path.join(dir, 'js/data/pipeline.js');
fs.writeFileSync(pPath, fs.readFileSync(pPath, 'utf8').replace("pick(box, ['away', 'home', 'officialUrl', 'observedAt'])",
  "pick(box, ['away', 'home', 'officialUrl', 'observedAt', 'arena'])"));
const daily = fx('daily.fixture.json');
delete daily._fixture;
fs.writeFileSync(path.join(dir, 'data/daily/' + daily.leagueDay + '.json'), JSON.stringify(daily));
fs.writeFileSync(path.join(dir, 'data/daily/index.json'), JSON.stringify({ schema: 'mosport-media/daily-index@1', latest: daily.leagueDay, days: [daily.leagueDay] }));
console.log('FIXTURE_OVERLAY_OK ' + dir);
