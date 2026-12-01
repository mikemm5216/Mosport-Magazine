/* Render the Design D zh-TW daily social pack from one verified daily JSON.
 *
 *   node scripts/render-daily-social-d.js --input <daily.json> --out <dir> [--sha256 <hex>] [--jpeg]
 *   node scripts/render-daily-social-d.js --fetch 2026-11-30 --out <dir> [--sha256 <hex>] [--jpeg]
 *
 * --fetch reads https://www.mosport.app/data/daily/<date>.json (the only network use; rendering is
 * offline). Writes x-text.txt, threads-text.txt, ig-caption.txt, PNG cards (pixel size checked) and
 * manifest.json. Never posts, never reads social secrets, never writes into site/.
 */
'use strict';
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const { execFileSync } = require('node:child_process');
const { parseArgs } = require('node:util');
const D = require('./daily-social-d.js');
const { pngSize } = require('./render-social-card.js');
const { jpegSize } = require('./render-daily-card.js');

const sha256 = b => crypto.createHash('sha256').update(b).digest('hex');
const DAILY_BASE = 'https://www.mosport.app/data/daily/';

function generatorCommit() {
  try {
    const root = path.resolve(__dirname, '..');
    const head = execFileSync('git', ['rev-parse', 'HEAD'], { cwd: root }).toString().trim();
    const dirty = execFileSync('git', ['status', '--porcelain', '--', 'scripts', 'site'], { cwd: root }).toString().trim();
    return { commit: head, dirty: dirty.length > 0 };
  } catch { return { commit: 'UNKNOWN', dirty: null }; }
}

/** Render one card page; throws on external request, missing font, overflow or size mismatch. */
async function renderPage(browser, html, w, h, tmpFile, jpeg) {
  const page = await browser.newPage({ viewport: { width: w, height: h }, deviceScaleFactor: 1 });
  const external = [];
  await page.route('**/*', r => {
    const u = r.request().url();
    if (u.startsWith('file://') || u.startsWith('data:')) r.continue();
    else { external.push(u); r.abort(); }
  });
  try {
    let k = 1, check = null;
    for (let attempt = 0; attempt < 6; attempt++) {
      fs.writeFileSync(tmpFile, html.replace('--k:1}', '--k:' + k.toFixed(3) + '}'));
      await page.goto('file://' + tmpFile);
      await page.evaluate(() => document.fonts.ready);
      if (external.length) throw Error('EXTERNAL_REQUEST: ' + external.join(','));
      check = await page.evaluate(() => {
        const fonts = {};
        for (const f of document.fonts) fonts[f.family.replace(/["']/g, '') + ' ' + f.weight] = f.status;
        const imgs = [...document.images].map(i => ({ ok: i.complete && i.naturalWidth > 0, src: i.src }));
        const foot = document.querySelector('.foot').getBoundingClientRect();
        const host = document.querySelector('.host').getBoundingClientRect();
        const grid = document.querySelector('.grid').getBoundingClientRect();
        const clipped = [...document.querySelectorAll('[data-fit]')].filter(e => e.scrollWidth > e.clientWidth + 1).map(e => e.textContent);
        return {
          fonts, imgs, clipped, text: document.body.innerText,
          overflow: foot.bottom > innerHeight - 20 || host.top < grid.bottom - 1 || document.body.scrollHeight > innerHeight
        };
      });
      if (!check.overflow && !check.clipped.length) break;
      k *= 0.92;
    }
    if (check.overflow) throw Error('LAYOUT_OVERFLOW');
    if (check.clipped.length) throw Error('TEXT_CLIPPED: ' + check.clipped.join(','));
    const need = ['MoTC 700', 'Anton 400', 'Barlow Condensed 800'];
    for (const f of need) if (check.fonts[f] !== 'loaded') throw Error('FONT_NOT_LOADED: ' + f + '=' + check.fonts[f]);
    if (check.imgs.some(i => !i.ok)) throw Error('IMAGE_NOT_LOADED');
    const hits = D.forbiddenHits(check.text);
    if (hits.length) throw Error('FORBIDDEN_WORDING_ON_CARD: ' + hits.join(','));
    const png = await page.screenshot({ type: 'png', clip: { x: 0, y: 0, width: w, height: h } });
    const [pw, ph] = pngSize(png);
    if (pw !== w || ph !== h) throw Error(`PNG_SIZE ${pw}x${ph}`);
    let jpg = null;
    if (jpeg) {
      jpg = await page.screenshot({ type: 'jpeg', quality: 92, clip: { x: 0, y: 0, width: w, height: h } });
      const [jw, jh] = jpegSize(jpg);
      if (jw !== w || jh !== h) throw Error(`JPEG_SIZE ${jw}x${jh}`);
    }
    return { png, jpg, scale: k, text: check.text };
  } finally {
    await page.close();
  }
}

async function renderPack(report, opts) {
  const outDir = path.resolve(opts.out);
  fs.mkdirSync(outDir, { recursive: true });
  const facts = D.factsFrom(report);
  const copy = D.buildCopy(facts);
  const files = { x: 'x-text.txt', threads: 'threads-text.txt', instagram: 'ig-caption.txt' };
  for (const [k, f] of Object.entries(files)) fs.writeFileSync(path.join(outDir, f), copy[k] + '\n');
  const { chromium } = require('playwright');
  const browser = await chromium.launch();
  const cards = [];
  try {
    for (const card of D.cardPlan(facts)) {
      const [w, h] = D.SIZES[card.format];
      const html = D.cardHtml(facts, { ...card, siteRoot: opts.siteRoot });
      const tmp = path.join(outDir, '.' + card.id + '.html');
      const r = await renderPage(browser, html, w, h, tmp, opts.jpeg && card.platform === 'instagram');
      fs.unlinkSync(tmp);
      const name = card.id + '-' + w + 'x' + h + '.png';
      fs.writeFileSync(path.join(outDir, name), r.png);
      const entry = { id: card.id, platform: card.platform, kind: card.kind, page: card.page, pages: card.pages,
        file: name, width: w, height: h, format: 'png', sha256: sha256(r.png), layoutScale: Number(r.scale.toFixed(3)),
        games: card.items.map(g => g.nbaGameId) };
      if (r.jpg) {
        const jn = card.id + '-' + w + 'x' + h + '.jpg';
        fs.writeFileSync(path.join(outDir, jn), r.jpg);
        entry.jpeg = { file: jn, width: w, height: h, sha256: sha256(r.jpg) };
      }
      cards.push(entry);
    }
  } finally {
    await browser.close();
  }
  const gen = generatorCommit();
  const manifest = {
    schema: 'mosport-media/daily-social-d-preview@1',
    leagueDay: facts.leagueDay,
    slateDay: facts.slateDay,
    generatedAt: new Date().toISOString(),
    generator: { script: 'scripts/render-daily-social-d.js', commit: gen.commit, dirtyWorkingTree: gen.dirty },
    input: { source: opts.source, sha256: opts.inputSha256, schema: report.schema, finals: facts.finals.length, slate: facts.slate.length,
      highlights: facts.finals.filter(g => g.highlight).length },
    posting: 'NONE — preview only; nothing was posted and no social credential was read',
    copy: {
      x: { file: files.x, text: copy.x, weighted: copy.counts.x.weighted, limit: D.X_LIMIT, link: copy.xUrl },
      threads: { file: files.threads, text: copy.threads, chars: copy.counts.threads.chars, codePoints: copy.counts.threads.codePoints, limit: D.THREADS_LIMIT },
      instagram: { file: files.instagram, text: copy.instagram, chars: copy.counts.instagram.chars, limit: D.IG_LIMIT }
    },
    cards
  };
  fs.writeFileSync(path.join(outDir, 'manifest.json'), JSON.stringify(manifest, null, 2) + '\n');
  return manifest;
}

async function main(argv = process.argv.slice(2)) {
  const { values } = parseArgs({ args: argv, options: {
    input: { type: 'string' }, fetch: { type: 'string' }, out: { type: 'string' },
    sha256: { type: 'string' }, jpeg: { type: 'boolean', default: false }
  } });
  if (!values.out || (!values.input === !values.fetch)) throw Error('USAGE: --input <file> | --fetch <YYYY-MM-DD>, and --out <dir>');
  let bytes, source;
  if (values.fetch) {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(values.fetch)) throw Error('BAD_DATE');
    source = DAILY_BASE + values.fetch + '.json';
    const res = await fetch(source, { redirect: 'error' });
    if (res.status !== 200) throw Error('FETCH_HTTP_' + res.status);
    bytes = Buffer.from(await res.arrayBuffer());
  } else {
    source = path.resolve(values.input);
    bytes = fs.readFileSync(source);
  }
  const inputSha256 = sha256(bytes);
  if (values.sha256 && values.sha256.toLowerCase() !== inputSha256) throw Error('INPUT_SHA256_MISMATCH: ' + inputSha256);
  const report = JSON.parse(bytes.toString('utf8'));
  if (values.fetch && report.leagueDay !== values.fetch) throw Error('LEAGUE_DAY_MISMATCH');
  const m = await renderPack(report, { out: values.out, jpeg: values.jpeg, source, inputSha256 });
  console.log(JSON.stringify({ out: path.resolve(values.out), input: { source, sha256: inputSha256 },
    x: m.copy.x.weighted, threads: m.copy.threads.chars, instagram: m.copy.instagram.chars,
    cards: m.cards.map(c => c.file + ' ' + c.width + 'x' + c.height) }, null, 2));
}

if (require.main === module) {
  main().catch(e => { console.error('RENDER_BLOCKED: ' + (e && e.message)); process.exitCode = 1; });
}
module.exports = { renderPack, renderPage, main };
