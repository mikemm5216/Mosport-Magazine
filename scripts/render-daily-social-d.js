/* Render the Design D zh-TW daily social pack from one verified daily JSON.
 *
 *   node scripts/render-daily-social-d.js --input <daily.json> --out <dir> [--sha256 <hex>] [--jpeg] [--production-assets]
 *   node scripts/render-daily-social-d.js --fetch 2026-11-30 --out <dir> [--sha256 <hex>] [--jpeg] [--production-assets]
 *
 * --fetch reads https://www.mosport.app/data/daily/<date>.json (the only network use; rendering is
 * offline). Writes x-text.txt, threads-text.txt, ig-caption.txt, the IG carousel as 1080×1350 PNGs
 * (and JPEGs with --jpeg), and manifest.json. X and Threads attach the first results page.
 *
 * Team logos: both the default draft preview and --production-assets show the 30 NBA marks (Founder
 * 2026-12-01: team identification only, same as the website). Rights stay UNVERIFIED. Production
 * mode builds a temporary editorial registry (assets/marks/nba + editorialPublication) and sets
 * MOSPORT_PAGE=today so mo-team-logo follows the public identification path, not tricode badges.
 * Neither mode authorises publishing.
 * There is no research-page option: page 4 「今晚 Mosport 研究」 is OFF pending a Founder decision.
 * Never posts, never reads social secrets, never writes into site/.
 */
'use strict';
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const crypto = require('node:crypto');
const { execFileSync } = require('node:child_process');
const { parseArgs } = require('node:util');
const D = require('./daily-social-d.js');
const { pngSize } = require('./render-social-card.js');
const { jpegSize } = require('./render-daily-card.js');

const sha256 = b => crypto.createHash('sha256').update(b).digest('hex');
const DAILY_BASE = 'https://www.mosport.app/data/daily/';
const SITE_ROOT = path.resolve(__dirname, '..', 'site');

function generatorCommit() {
  try {
    const root = path.resolve(__dirname, '..');
    const head = execFileSync('git', ['rev-parse', 'HEAD'], { cwd: root }).toString().trim();
    const dirty = execFileSync('git', ['status', '--porcelain', '--', 'scripts', 'site'], { cwd: root }).toString().trim();
    return { commit: head, dirty: dirty.length > 0 };
  } catch { return { commit: 'UNKNOWN', dirty: null }; }
}

/** Temporary site tree with the public editorial team-identification registry and marks.
 * Never writes into site/. Caller must fs.rmSync the returned path. */
function prepareEditorialSite(srcRoot) {
  const { cleanRegistry } = require('./build-public-release.js');
  const registry = JSON.parse(fs.readFileSync(path.join(srcRoot, 'data/asset-registry.json'), 'utf8'));
  const publication = JSON.parse(fs.readFileSync(path.join(srcRoot, 'data/team-logo-publication.json'), 'utf8'));
  const { cleaned, teamMarkFiles } = cleanRegistry(registry, publication);
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'mo-social-editorial-'));
  const copyDir = (from, to) => {
    fs.mkdirSync(to, { recursive: true });
    for (const ent of fs.readdirSync(from, { withFileTypes: true })) {
      const a = path.join(from, ent.name), b = path.join(to, ent.name);
      if (ent.isDirectory()) copyDir(a, b);
      else if (ent.isFile()) fs.copyFileSync(a, b);
    }
  };
  for (const rel of ['css', 'js', 'data', 'assets']) copyDir(path.join(srcRoot, rel), path.join(tmp, rel));
  fs.writeFileSync(path.join(tmp, 'data/asset-registry.js'),
    '/* GENERATED for social production render. Do not edit. */\nwindow.MOSPORT_ASSET_REGISTRY = ' +
    JSON.stringify(cleaned, null, 2) + ';\n');
  for (const [rel, bytes] of teamMarkFiles) {
    const dest = path.join(tmp, rel);
    fs.mkdirSync(path.dirname(dest), { recursive: true });
    fs.writeFileSync(dest, bytes);
  }
  return tmp;
}

/** Render one 1080×1350 page; throws on external request, missing font/asset, overflow or size mismatch. */
async function renderPage(browser, html, tmpFile, jpeg) {
  const w = D.W, h = D.H;
  const page = await browser.newPage({ viewport: { width: w, height: h }, deviceScaleFactor: 1 });
  const external = [];
  await page.route('**/*', r => {
    const u = r.request().url();
    if (u.startsWith('file://') || u.startsWith('data:')) r.continue();
    else { external.push(u); r.abort(); }
  });
  const errors = [];
  page.on('pageerror', e => errors.push(e.message));
  try {
    let k = 1, check = null;
    for (let attempt = 0; attempt < 6; attempt++) {
      fs.writeFileSync(tmpFile, html.replace('--k:1}', '--k:' + k.toFixed(3) + '}'));
      await page.goto('file://' + tmpFile);
      if (external.length) throw Error('EXTERNAL_REQUEST: ' + external.join(','));
      try {
        await page.evaluate(() => Promise.all(['700 20px MoTC', '800 20px "Barlow Condensed"', '400 20px Anton'].map(f => document.fonts.load(f))).then(() => document.fonts.ready));
      } catch (e) {
        const msg = e && e.message ? e.message : String(e);
        throw Error('FONT_LOAD_FAILED: ' + msg + ' (MoTC needs a local Noto Sans CJK TC)');
      }
      await page.waitForFunction(() => [...document.images].every(i => i.complete), null, { timeout: 10000 });
      if (external.length) throw Error('EXTERNAL_REQUEST: ' + external.join(','));
      if (errors.length) throw Error('PAGE_ERROR: ' + errors.join(' | '));
      check = await page.evaluate(() => {
        const fonts = {};
        for (const f of document.fonts) if (f.style === 'normal') fonts[f.family.replace(/["']/g, '') + ' ' + f.weight] = f.status;
        const imgs = [...document.images].map(i => ({ ok: i.complete && i.naturalWidth > 0, src: i.src }));
        const slot = sel => [...document.querySelectorAll(sel)].map(e => ({ slot: e.dataset.slot, state: e.dataset.state, version: e.dataset.version, reason: e.dataset.reason }));
        const foot = document.querySelector('.foot').getBoundingClientRect();
        const clipped = [...document.querySelectorAll('[data-fit]')].filter(e => e.scrollWidth > e.clientWidth + 1).map(e => e.textContent)
          .concat([...document.querySelectorAll('text[data-max]')].filter(t => t.getComputedTextLength() > Number(t.dataset.max)).map(t => t.textContent));
        const blocks = [...document.querySelectorAll('.page > *')].map(e => e.getBoundingClientRect());
        const overlap = blocks.some((b, i) => i && b.top < blocks[i - 1].bottom - 1);
        // Game rows are one table: in every row the team blocks, the "@" and the score / time box start and
        // end at the same x (to the pixel), every game line is as tall as the others, and nothing in a row
        // leaves its card. A row whose columns follow its own content (the 2026-12-03 results card) fails here.
        // The height compared is the game line's (.sr-in), not the card's: a game may carry one highlight
        // note under its line, which makes that card taller without moving any column (QA 2026-12-03 on #134).
        const rows = [...document.querySelectorAll('.list > article')].map(card => {
          const c = card.getBoundingClientRect();
          const cells = [...card.querySelectorAll('.sr-in > *')].map(e => e.getBoundingClientRect());
          const line = card.querySelector('.sr-in').getBoundingClientRect();
          const within = r => r.left >= c.left - 0.5 && r.right <= c.right + 0.5 && r.top >= c.top - 0.5 && r.bottom <= c.bottom + 0.5;
          return { x: cells.flatMap(r => [r.left - c.left, r.right - c.left]), w: c.width, h: line.height,
            inside: within(line) && [...card.querySelectorAll('.hl')].every(e => within(e.getBoundingClientRect())) && cells.every(r => r.left >= c.left - 0.5 && r.right <= c.right + 0.5 && r.top >= c.top - 0.5 && r.bottom <= c.bottom + 0.5) &&
              [...card.querySelectorAll('.t b')].every(b => { const r = b.getBoundingClientRect(), t = b.parentElement.getBoundingClientRect(); return r.left >= t.left - 0.5 && r.right <= t.right + 0.5; }) };
        });
        // One team-block style per card (Founder 2026-12-03 21:13): every block of every result row is filled, or
        // every block is outlined. Read from what is drawn (the block's own style), not from a label.
        const blockKinds = [...new Set([...document.querySelectorAll('.rc .tm')].map(e => (/box-shadow\s*:\s*inset/.test(e.getAttribute('style') || '') ? 'outline' : 'filled')))];
        const declared = [...new Set([...document.querySelectorAll('.rc')].map(e => e.dataset.blocks))];
        const mixedBlocks = blockKinds.length > 1 || declared.length > 1 || (blockKinds.length === 1 && declared[0] !== blockKinds[0]);
        const same = (a, b) => Math.abs(a - b) <= 1;
        const misaligned = rows.some(r => !r.inside || !same(r.w, rows[0].w) || !same(r.h, rows[0].h) ||
          r.x.length !== rows[0].x.length || r.x.some((v, i) => !same(v, rows[0].x[i])));
        return {
          fonts, imgs, clipped, overlap, misaligned, mixedBlocks, blocks: blockKinds[0] || null, rows: rows.length,
          teamLogos: slot('mo-team-logo'), characters: slot('mo-character'), brand: slot('mo-brand-logo'),
          text: document.body.innerText + ' ' + [...document.querySelectorAll('svg text, [aria-label]')].map(e => e.textContent + ' ' + (e.getAttribute('aria-label') || '')).join(' '),
          overflow: foot.bottom > innerHeight - 20 || document.body.scrollHeight > innerHeight
        };
      });
      if (!check.overflow && !check.clipped.length && !check.overlap) break;
      k *= 0.92;
    }
    if (check.overflow || check.overlap) throw Error('LAYOUT_OVERFLOW');
    if (check.clipped.length) throw Error('TEXT_CLIPPED: ' + check.clipped.join(','));
    if (check.misaligned) throw Error('LAYOUT_MISALIGNED');
    if (check.mixedBlocks) throw Error('BLOCK_STYLE_MIXED');
    for (const f of ['MoTC 700', 'Barlow Condensed 800', 'Anton 400']) if (check.fonts[f] !== 'loaded') throw Error('FONT_NOT_LOADED: ' + f + '=' + check.fonts[f]);
    if (check.imgs.some(i => !i.ok)) throw Error('IMAGE_NOT_LOADED: ' + check.imgs.filter(i => !i.ok).map(i => i.src).join(','));
    if (check.characters.some(c => c.state !== 'art') || check.brand.some(c => c.state !== 'art')) throw Error('OWNED_ASSET_FALLBACK');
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
    return { png, jpg, scale: k, rows: check.rows, blocks: check.blocks, teamLogos: check.teamLogos, characters: check.characters, fonts: check.fonts };
  } finally {
    await page.close();
  }
}

async function renderPack(report, opts) {
  const outDir = path.resolve(opts.out);
  fs.mkdirSync(outDir, { recursive: true });
  const logoMode = opts.productionAssets ? 'production' : 'prototype';
  const facts = D.factsFrom(report);
  const copy = D.buildCopy(facts);
  const plan = D.cardPlan(facts);
  D.assertCharacters(SITE_ROOT, Object.keys(D.CAST));
  const siteRoot = logoMode === 'production' ? prepareEditorialSite(SITE_ROOT) : SITE_ROOT;
  // Remove an earlier run's card files so the folder matches this manifest.
  for (const f of fs.readdirSync(outDir)) if (/^(ig-card-|square-card-|x-card|threads-card).*\.(png|jpg)$/.test(f)) fs.unlinkSync(path.join(outDir, f));
  const files = { x: 'x-text.txt', threads: 'threads-text.txt', instagram: 'ig-caption.txt' };
  for (const [k, f] of Object.entries(files)) fs.writeFileSync(path.join(outDir, f), copy[k] + '\n');
  const { chromium } = require('playwright');
  const browser = await chromium.launch();
  const cards = [];
  try {
    for (const card of plan) {
      const html = D.cardHtml(facts, { ...card, logoMode, siteRoot });
      const tmp = path.join(outDir, '.' + card.id + '.html');
      const r = await renderPage(browser, html, tmp, opts.jpeg);
      fs.unlinkSync(tmp);
      const name = card.id + '-' + D.W + 'x' + D.H + '.png';
      fs.writeFileSync(path.join(outDir, name), r.png);
      const entry = { id: card.id, kind: card.kind, page: card.page, pages: card.pages, file: name, width: D.W, height: D.H,
        format: 'png', sha256: sha256(r.png), layoutScale: Number(r.scale.toFixed(3)), games: card.items.map(g => g.nbaGameId),
        teamLogos: r.teamLogos.map(t => t.slot.replace('team-logo:', '') + ':' + t.state + (t.state === 'art' ? '' : ':' + t.reason)),
        characters: r.characters.map(c => c.slot) };
      if (r.jpg) {
        const jn = card.id + '-' + D.W + 'x' + D.H + '.jpg';
        fs.writeFileSync(path.join(outDir, jn), r.jpg);
        entry.jpeg = { file: jn, width: D.W, height: D.H, sha256: sha256(r.jpg) };
      }
      cards.push(entry);
    }
  } finally {
    await browser.close();
    if (siteRoot !== SITE_ROOT) fs.rmSync(siteRoot, { recursive: true, force: true });
  }
  const attach = cards.find(c => c.id === D.attachmentFor(plan));
  const gen = generatorCommit();
  const manifest = {
    schema: 'mosport-media/daily-social-d-preview@2',
    leagueDay: facts.leagueDay,
    slateDay: facts.slateDay,
    generatedAt: new Date().toISOString(),
    generator: { script: 'scripts/render-daily-social-d.js', commit: gen.commit, dirtyWorkingTree: gen.dirty },
    input: { source: opts.source, sha256: opts.inputSha256, schema: report.schema, finals: facts.finals.length, slate: facts.slate.length,
      highlights: facts.finals.filter(g => g.highlight).length },
    posting: 'NONE — preview only; nothing was posted and no social credential was read',
    teamLogos: {
      policy: logoMode,
      rights: 'UNVERIFIED',
      note: 'Founder 2026-12-01 approved showing the 30 NBA team marks for team identification only, same as the website. Registry rights remain UNVERIFIED. ' +
        (logoMode === 'prototype'
          ? 'Draft preview uses the prototype registry policy.'
          : 'Production uses the public editorial-identification registry (MOSPORT_PAGE=today), not abbreviation badges.')
    },
    researchPage: { enabled: D.RESEARCH_PAGE_ENABLED, status: 'OFF — not wired to research-display; 待 Founder 確認' },
    copy: {
      x: { file: files.x, text: copy.x, weighted: copy.counts.x.weighted, limit: D.X_LIMIT, scoresShown: copy.xScores, link: copy.xUrl, image: attach.file },
      threads: { file: files.threads, text: copy.threads, chars: copy.counts.threads.chars, codePoints: copy.counts.threads.codePoints, limit: D.THREADS_LIMIT, image: attach.file },
      instagram: { file: files.instagram, text: copy.instagram, chars: copy.counts.instagram.chars, limit: D.IG_LIMIT, carousel: cards.map(c => c.file) }
    },
    forbiddenTerms: D.FORBIDDEN_TERMS,
    cards
  };
  fs.writeFileSync(path.join(outDir, 'manifest.json'), JSON.stringify(manifest, null, 2) + '\n');
  return manifest;
}

async function main(argv = process.argv.slice(2)) {
  const { values } = parseArgs({ args: argv, options: {
    input: { type: 'string' }, fetch: { type: 'string' }, out: { type: 'string' },
    sha256: { type: 'string' }, jpeg: { type: 'boolean', default: false },
    'production-assets': { type: 'boolean', default: false }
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
  const m = await renderPack(report, { out: values.out, jpeg: values.jpeg, productionAssets: values['production-assets'], source, inputSha256 });
  console.log(JSON.stringify({ out: path.resolve(values.out), input: { source, sha256: inputSha256 },
    x: m.copy.x.weighted, xScores: m.copy.x.scoresShown, threads: m.copy.threads.chars, instagram: m.copy.instagram.chars,
    attach: m.copy.x.image, teamLogoPolicy: m.teamLogos.policy, cards: m.cards.map(c => c.file + ' ' + c.width + 'x' + c.height) }, null, 2));
}

if (require.main === module) {
  main().catch(e => { console.error('RENDER_BLOCKED: ' + (e && e.message)); process.exitCode = 1; });
}
module.exports = { renderPack, renderPage, prepareEditorialSite, main };
