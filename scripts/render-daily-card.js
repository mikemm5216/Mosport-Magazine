/* Render a fact-only Instagram 4:5 score card for the daily report.
 * Uses only MOSPORT-owned brand mark and OFL fonts. No team logos (publication
 * record still marks thirdPartyRights UNVERIFIED) and no player imagery.
 * No network requests: any non-file URL aborts the render.
 * Instagram's content publishing API accepts JPEG only, so the card is JPEG.
 */
'use strict';
const fs = require('node:fs');
const path = require('node:path');
const { brandMarkUrl } = require('./card-brand-mark');

const WIDTH = 1080, HEIGHT = 1350;
const defaultSite = path.resolve(__dirname, '..', 'site');
const esc = s => String(s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

function jpegSize(buf) {
  if (buf[0] !== 0xFF || buf[1] !== 0xD8) throw Error('NOT_JPEG');
  let i = 2;
  while (i + 8 < buf.length) {
    if (buf[i] !== 0xFF) { i += 1; continue; }
    const marker = buf[i + 1];
    if (marker === 0xD8 || marker === 0xD9 || (marker >= 0xD0 && marker <= 0xD7) || marker === 0x01) {
      i += 2;
      continue;
    }
    const len = buf.readUInt16BE(i + 2);
    if (marker === 0xC0 || marker === 0xC1 || marker === 0xC2) {
      return [buf.readUInt16BE(i + 7), buf.readUInt16BE(i + 5)];
    }
    i += 2 + len;
  }
  throw Error('JPEG_SIZE');
}

function html(report, siteRoot, opts = {}) {
  const s = opts.scale || 1;
  const px = n => Math.max(8, Math.round(n * s));
  const font = f => 'file://' + path.join(siteRoot, 'assets/fonts', f);
  const mark = brandMarkUrl(siteRoot);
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
body{background:#0B1A3D;color:#F3F1EB;font-family:Inter,sans-serif;position:relative;overflow:hidden;padding:${px(72)}px ${px(80)}px}
.grid{position:absolute;inset:0;background-image:linear-gradient(rgba(131,171,247,.07) 1px,transparent 1px),linear-gradient(90deg,rgba(131,171,247,.07) 1px,transparent 1px);background-size:60px 60px}
.wrap{position:relative;height:100%;display:flex;flex-direction:column}
.top{display:flex;justify-content:space-between;align-items:center}
.brand{display:flex;align-items:center;gap:${px(16)}px;font-family:Anton;font-size:${px(44)}px;letter-spacing:2px}
.brand img{object-fit:contain;width:${px(60)}px;height:${px(60)}px}
.kicker{font-family:Barlow;font-weight:700;font-size:${px(26)}px;letter-spacing:3px;color:#83ABF7;text-transform:uppercase;text-align:right}
h1{font-family:Anton;font-weight:400;font-size:${px(88)}px;line-height:.95;letter-spacing:1px;margin-top:${px(36)}px;text-transform:uppercase}
h1 em{font-style:normal;color:#4C7DFF;display:block;font-size:${px(56)}px}
h2{font-family:Barlow;font-weight:700;font-size:${px(28)}px;letter-spacing:2px;text-transform:uppercase;color:#DCEAFF;margin:${px(28)}px 0 ${px(8)}px}
ol{list-style:none;border-top:3px solid #1F4FD0}
li{display:flex;justify-content:space-between;align-items:baseline;gap:${px(16)}px;padding:${px(10)}px 0;border-bottom:1px solid rgba(220,234,255,.22);font-size:${px(36)}px;font-weight:700}
li b{font-family:Anton;font-weight:400;color:#F3F1EB;letter-spacing:1px;min-width:${px(160)}px;text-align:center}
li .m{font-family:Barlow;letter-spacing:1px;min-width:${px(80)}px}
li.slate{font-size:${px(30)}px;font-weight:500}
li .t{color:#DCEAFF;font-family:Barlow;font-weight:700}
.note{margin-top:${px(20)}px;font-size:${px(24)}px;line-height:1.35;color:#E8EDF5;font-weight:500}
.foot{margin-top:auto;display:flex;justify-content:space-between;align-items:flex-end;font-size:${px(22)}px;color:#A9B4C6;font-weight:500}
.url{font-family:Barlow;font-weight:700;font-size:${px(34)}px;letter-spacing:2px;color:#F3F1EB}
</style></head><body><div class="grid"></div><div class="wrap">
<div class="top"><div class="brand"><img src="${esc(mark)}" alt=""><span>MOSPORT</span></div><div class="kicker">Daily report<br>ET ${esc(date)}</div></div>
<h1>Official finals<em>Verified scores</em></h1>
<h2>Finals</h2>
<ol>${finals}</ol>
<h2>Tonight</h2>
<ol>${slate || '<li class="slate"><span>None listed</span><span></span></li>'}</ol>
<div class="note">Official NBA results, cross-checked against ESPN.</div>
<div class="foot"><div class="url">mosport.app/daily.html</div><div>Source: NBA.com · ESPN</div></div>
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
    let scale = 1;
    let overflow = true;
    for (let attempt = 0; attempt < 6; attempt++) {
      fs.writeFileSync(file, html(report, siteRoot, { scale }));
      await page.goto('file://' + file);
      await page.evaluate(() => document.fonts.ready);
      if (external.length) throw Error('EXTERNAL_REQUEST: ' + external.join(','));
      overflow = await page.evaluate(() => {
        const foot = document.querySelector('.foot').getBoundingClientRect();
        return foot.bottom > innerHeight - 24;
      });
      if (!overflow) break;
      scale *= 0.82;
    }
    if (overflow) throw Error('LAYOUT_OVERFLOW');
    const jpeg = await page.screenshot({ type: 'jpeg', quality: 92, clip: { x: 0, y: 0, width: WIDTH, height: HEIGHT } });
    const [w, h] = jpegSize(jpeg);
    if (w !== WIDTH || h !== HEIGHT) throw Error('JPEG_SIZE ' + w + 'x' + h);
    return jpeg;
  } finally {
    await browser.close();
  }
}

module.exports = { renderCard, html, WIDTH, HEIGHT, jpegSize };
