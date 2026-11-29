/* Render a fact-only Instagram 4:5 score card for the daily report.
 * Uses only MOSPORT-owned brand mark and OFL fonts. No team logos (publication
 * record still marks thirdPartyRights UNVERIFIED) and no player imagery.
 * No network requests: any non-file URL aborts the render.
 */
'use strict';
const fs = require('node:fs');
const path = require('node:path');

const WIDTH = 1080, HEIGHT = 1350;
const defaultSite = path.resolve(__dirname, '..', 'site');
const esc = s => String(s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

function pngSize(buf) {
  if (buf.readUInt32BE(0) !== 0x89504e47) throw Error('NOT_PNG');
  return [buf.readUInt32BE(16), buf.readUInt32BE(20)];
}

function html(report, siteRoot) {
  const font = f => 'file://' + path.join(siteRoot, 'assets/fonts', f);
  const mark = fs.readFileSync(path.join(siteRoot, 'assets/brand/mosport-mark.svg'), 'utf8');
  const finals = (report.finals || []).map(g =>
    `<li><span class="m">${esc(g.away)}</span><b>${esc(g.awayScore + '–' + g.homeScore)}</b><span class="m">${esc(g.home)}</span></li>`
  ).join('');
  const slate = (report.slate || []).map(g => {
    const t = new Intl.DateTimeFormat('en-US', {
      timeZone: 'America/New_York', hour: 'numeric', minute: '2-digit', hour12: true
    }).format(new Date(g.tipoff));
    return `<li class="slate"><span>${esc(g.away + ' @ ' + g.home)}</span><span class="t">${esc(t)} ET</span></li>`;
  }).join('');
  const date = report.leagueDay;
  return `<!doctype html><html><head><meta charset="utf-8"><style>
@font-face{font-family:Anton;src:url('${font('anton-latin-400-normal.woff2')}')}
@font-face{font-family:Barlow;font-weight:700;src:url('${font('barlow-condensed-latin-700-normal.woff2')}')}
@font-face{font-family:Inter;font-weight:500;src:url('${font('inter-latin-500-normal.woff2')}')}
@font-face{font-family:Inter;font-weight:700;src:url('${font('inter-latin-700-normal.woff2')}')}
*{margin:0;padding:0;box-sizing:border-box}
html,body{width:${WIDTH}px;height:${HEIGHT}px}
body{background:#0B1A3D;color:#F3F1EB;font-family:Inter,sans-serif;position:relative;overflow:hidden;padding:72px 80px}
.grid{position:absolute;inset:0;background-image:linear-gradient(rgba(131,171,247,.07) 1px,transparent 1px),linear-gradient(90deg,rgba(131,171,247,.07) 1px,transparent 1px);background-size:60px 60px}
.wrap{position:relative;height:100%;display:flex;flex-direction:column}
.top{display:flex;justify-content:space-between;align-items:center}
.brand{display:flex;align-items:center;gap:16px;font-family:Anton;font-size:44px;letter-spacing:2px}
.brand svg{width:60px;height:60px}
.kicker{font-family:Barlow;font-weight:700;font-size:26px;letter-spacing:3px;color:#83ABF7;text-transform:uppercase;text-align:right}
h1{font-family:Anton;font-weight:400;font-size:88px;line-height:.95;letter-spacing:1px;margin-top:36px;text-transform:uppercase}
h1 em{font-style:normal;color:#4C7DFF;display:block;font-size:56px}
h2{font-family:Barlow;font-weight:700;font-size:28px;letter-spacing:2px;text-transform:uppercase;color:#DCEAFF;margin:28px 0 8px}
ol{list-style:none;border-top:3px solid #1F4FD0}
li{display:flex;justify-content:space-between;align-items:baseline;gap:16px;padding:10px 0;border-bottom:1px solid rgba(220,234,255,.22);font-size:36px;font-weight:700}
li b{font-family:Anton;font-weight:400;color:#F3F1EB;letter-spacing:1px;min-width:160px;text-align:center}
li .m{font-family:Barlow;letter-spacing:1px;min-width:80px}
li.slate{font-size:30px;font-weight:500}
li .t{color:#DCEAFF;font-family:Barlow;font-weight:700}
.note{margin-top:20px;font-size:24px;line-height:1.35;color:#E8EDF5;font-weight:500}
.foot{margin-top:auto;display:flex;justify-content:space-between;align-items:flex-end;font-size:22px;color:#A9B4C6;font-weight:500}
.url{font-family:Barlow;font-weight:700;font-size:34px;letter-spacing:2px;color:#F3F1EB}
</style></head><body><div class="grid"></div><div class="wrap">
<div class="top"><div class="brand">${mark}<span>MOSPORT</span></div><div class="kicker">Daily report<br>ET ${esc(date)}</div></div>
<h1>Official finals<em>Verified scores</em></h1>
<h2>Finals</h2>
<ol>${finals}</ol>
<h2>Tonight</h2>
<ol>${slate || '<li class="slate"><span>None listed</span><span></span></li>'}</ol>
<div class="note">Facts only. Official NBA result agreed by ESPN. No analysis.</div>
<div class="foot"><div class="url">mosport.app/daily</div><div>Source: NBA.com · ESPN</div></div>
</div></body></html>`;
}

async function renderCard(report, opts = {}) {
  const siteRoot = opts.siteRoot || defaultSite;
  const { chromium } = require('playwright');
  const browser = await chromium.launch();
  try {
    const page = await browser.newPage({ viewport: { width: WIDTH, height: HEIGHT }, deviceScaleFactor: 1 });
    const external = [];
    await page.route('**/*', r => {
      const u = r.request().url();
      if (u.startsWith('file://') || u.startsWith('data:')) r.continue();
      else { external.push(u); r.abort(); }
    });
    const dir = opts.tmpDir || require('node:os').tmpdir();
    const file = path.join(dir, 'mosport-daily-card-' + report.leagueDay + '.html');
    fs.writeFileSync(file, html(report, siteRoot));
    await page.goto('file://' + file);
    await page.evaluate(() => document.fonts.ready);
    if (external.length) throw Error('EXTERNAL_REQUEST: ' + external.join(','));
    const overflow = await page.evaluate(() => {
      const foot = document.querySelector('.foot').getBoundingClientRect();
      return foot.bottom > innerHeight - 24;
    });
    if (overflow) throw Error('LAYOUT_OVERFLOW');
    const png = await page.screenshot({ type: 'png', clip: { x: 0, y: 0, width: WIDTH, height: HEIGHT } });
    const [w, h] = pngSize(png);
    if (w !== WIDTH || h !== HEIGHT) throw Error('PNG_SIZE ' + w + 'x' + h);
    return png;
  } finally {
    await browser.close();
  }
}

module.exports = { renderCard, html, WIDTH, HEIGHT, pngSize };
