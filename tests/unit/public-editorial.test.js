/* Founder-approved 0274 originals (EDITORIAL): one allowlist, per-article sha256, no win probability or
   percent chance, escaped in the browser. Founder: Michael Mo 2026-11-29 16:28 Taipei 「0274 私人稿公開當範例」. */
'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const http = require('node:http');
const C = require('../../site/js/contracts/contracts.js');
const PA = require('../../site/js/data/public-analysis.js');
const { build, editorialGate } = require('../../scripts/build-public-release.js');

const SITE = path.join(__dirname, '../../site');
const ALLOW = path.join(SITE, 'data/editorial-allowlist.json');
const EXAMPLE_ID = '0022600274';
const readEditorial = id => JSON.parse(fs.readFileSync(path.join(SITE, 'data/editorial', id + '.json'), 'utf8'));
const ED = () => readEditorial(EXAMPLE_ID);
const NOW = '2026-11-29T12:00:00Z';
const catalog = require('../../site/data/nba-season-2026-27.json');
const games = new Map(catalog.games.map(([id, away, home, tipoff]) => [id, { id, away, home, tipoff }]));
const digest = a => C.sha256(C.canonical(a));
function tmp(files, fn) {
  const d = fs.mkdtempSync(path.join(os.tmpdir(), 'mosport-editorial-'));
  try {
    for (const [name, v] of Object.entries(files)) {
      fs.mkdirSync(path.dirname(path.join(d, name)), { recursive: true });
      fs.writeFileSync(path.join(d, name), typeof v === 'string' ? v : JSON.stringify(v));
    }
    return fn(d);
  } finally { fs.rmSync(d, { recursive: true, force: true }); }
}
const readAllow = () => JSON.parse(fs.readFileSync(ALLOW, 'utf8'));
const exampleEntry = allow => allow.entries.find(entry => entry.nbaGameId === EXAMPLE_ID);
const allowWith = mutate => { const a = readAllow(); mutate(exampleEntry(a)); return a; };

test('0274 preserves its approval record and original articles', () => {
  const e = exampleEntry(readAllow());
  assert.equal(e.nbaGameId, '0022600274');
  // The live text is the v2 wording the Founder approved on 2026-12-02; the first approval stays on record.
  assert.deepEqual(e.approval, { by: 'Michael Mo (Founder)', at: '2026-12-01T16:43:00Z',
    decision: '改寫版核准：刪 World 判讀、鎖定改分析、寫分析者頻道名、刪博彩用語、樣本改比賽、勝率改戰績（對照表第 2 版）',
    ref: 'https://github.com/mikemm5216/Mosport-Magazine/pull/107#issuecomment-7318377252' });
  assert.deepEqual(e.previousApprovals, [{ by: 'Michael Mo (Founder)', at: '2026-11-29T08:28:00Z', decision: '0274 私人稿公開當範例',
    ref: 'https://github.com/mikemm5216/Mosport-Magazine/issues/50#issuecomment-7253143563' }]);
  assert.ok(e.sourceRefs['postgame.overall'].includes('https://github.com/mikemm5216/Mosport-NBA/issues/178#issuecomment-7077239314'));
  const raw = ED();
  assert.deepEqual(PA.validateEditorial(raw, { now: NOW }), []);
  const list = PA.editorialArticles(raw);
  assert.deepEqual(list.map(([k]) => k), ['pregame.main', 'pregame.desks.season-record', 'pregame.desks.turnovers', 'pregame.desks.second-chance',
    'postgame.overall', 'postgame.desks.season-record', 'postgame.desks.turnovers', 'postgame.desks.second-chance']);
  for (const [k, a] of list) assert.equal(digest(a), e.articles[k], k);
  // Only title + paragraphs: no ChatGPT markup, numbering, links or percent figures survived.
  const text = JSON.stringify(raw.editorial);
  assert.doesNotMatch(text, /\*\*|｜|^#|https?:|images\.openai|[%％‰]|中文版：|English: |原稿交付|6\.25|81\.25/m);
  // M4 is the canonical #178 7077239314 text: title and dek unchanged.
  assert.equal(raw.editorial.postgame.overall.en.title, 'Ware got the putback. Why did Milwaukee still finish three points short?');
  assert.equal(raw.editorial.postgame.overall.preparedAt, '2026-11-22T09:34:50.634Z');
});

test('public release includes every allowlisted editorial and verifies every article digest', () => tmp({}, d => {
  const out = path.join(d, 'public');
  const rec = build(out, { readerV3Home: true });
  const entries = readAllow().entries;
  assert.deepEqual(rec.publicAnalysis.editorial, { published: entries.length, withheld: {
    '0022600312.json': 'EDITORIAL_NOT_ALLOWLISTED',
    '0022600313.json': 'EDITORIAL_NOT_ALLOWLISTED'
  } });
  assert.deepEqual(fs.readdirSync(path.join(out, 'data/editorial')).sort(), entries.map(e => e.nbaGameId + '.json').sort());
  const cfg = fs.readFileSync(path.join(out, 'js/production-config.js'), 'utf8');
  const index = JSON.parse(cfg.slice(cfg.indexOf('publicAnalysis: ') + 16, cfg.lastIndexOf(' };')));
  for (const { nbaGameId: id, approval, articles } of entries) {
    const published = JSON.parse(fs.readFileSync(path.join(out, 'data/editorial', id + '.json'), 'utf8'));
    assert.deepEqual(published, readEditorial(id), id);
    assert.deepEqual(Object.fromEntries(PA.editorialArticles(published).map(([key, article]) => [key, digest(article)])), articles, id);
    assert.deepEqual(index[id].editorial, articles, id);
    assert.equal(index[id].editorialApprovalAt, new Date(approval.at).toISOString(), id);
  }
  assert.deepEqual(Object.keys(index).filter(id => index[id].editorial).sort(), entries.map(e => e.nbaGameId).sort());
}));

test('editorial approval dates use Taipei calendar days', () => {
  require('../../site/js/pages/analysis-view.js');
  const c = { lang: 'en', esc: value => value, T: key => key };
  const render = globalThis.MOSPORT_ANALYSIS_VIEW.editorialPregame;
  const ed = ED().editorial;
  assert.match(render(c, { ...ed, approvalAt: '2026-11-29T08:28:00Z' }), /Founder’s approval \(2026-11-29\)/);
  assert.match(render({ ...c, lang: 'zh' }, { ...ed, approvalAt: '2026-11-30T18:08:00Z' }), /Founder 核准（2026-12-01）/);
});

test('gate: another game, a changed character, a missing article or a percent chance are withheld', () => {
  // Same content filed under another (released) game: not allowlisted.
  const other = { ...ED(), nbaGameId: '0022600301' };
  tmp({ '0022600301.json': other }, d => assert.equal(editorialGate(games, NOW, d, ALLOW).withheld['0022600301.json'], 'EDITORIAL_NOT_ALLOWLISTED'));
  // One character changed in a body paragraph.
  let raw = ED(); raw.editorial.pregame.main.en.body[0] = raw.editorial.pregame.main.en.body[0].replace('127–116', '127–115');
  tmp({ '0022600274.json': raw }, d => assert.equal(editorialGate(games, NOW, d, ALLOW).withheld['0022600274.json'], 'EDITORIAL_DIGEST_MISMATCH'));
  // Codex #60 review: a rejected file name or article key never reaches the public manifest; reasons are fixed codes.
  tmp({ 'Philadelphia 80 per cent to win.json': ED() }, d => assert.deepEqual(editorialGate(games, NOW, d, ALLOW).withheld, { 'other-file-1': 'NOT_AN_EDITORIAL_FILE' }));
  // A whole block removed.
  raw = ED(); raw.editorial.pregame = null;
  tmp({ '0022600274.json': raw }, d => assert.equal(editorialGate(games, NOW, d, ALLOW).withheld['0022600274.json'], 'EDITORIAL_ARTICLE_SET_MISMATCH'));
  // A percent chance is refused even when the allowlist digest is updated to match it.
  raw = ED(); raw.editorial.postgame.overall.en.body.push('Philadelphia was at 80 per cent to win.');
  const allow = allowWith(e => { e.articles['postgame.overall'] = digest(raw.editorial.postgame.overall); });
  tmp({ 'ed/0022600274.json': raw, 'allow.json': allow }, d => assert.equal(editorialGate(games, NOW, path.join(d, 'ed'), path.join(d, 'allow.json')).withheld['0022600274.json'], 'EDITORIAL_POSTGAME'));
  for (const s of ['80%', '８０％', 'a 60 percent... no: odds of 3-1', 'win probability 0.8', 'chance to win', '獲勝機率八成', '勝算很高', '賠率'])
    assert.ok(PA.EDITORIAL_FORBIDDEN.test(s.normalize('NFKC')), s);
  for (const s of ['season win rate', '當季勝率', 'higher season win percentage', 'second-chance points'])
    assert.ok(!PA.EDITORIAL_FORBIDDEN.test(s), s);
  // Unknown keys or a desk out of order are refused.
  raw = ED(); raw.editorial.postgame.desks.reverse();
  assert.equal(PA.validateEditorial(raw, { now: NOW })[0].code, 'EDITORIAL_POSTGAME');
  raw = ED(); raw.editorial.pregame.main.approvedBy = 'x';
  assert.equal(PA.validateEditorial(raw, { now: NOW })[0].code, 'EDITORIAL_PREGAME');
  // The browser view also re-checks every digest.
  assert.ok(PA.editorialView(ED(), exampleEntry(readAllow()).articles, { now: NOW }));
  raw = ED(); raw.editorial.postgame.desks[1].zh.body[0] += '。';
  assert.equal(PA.editorialView(raw, exampleEntry(readAllow()).articles, { now: NOW }), null);
});

test('an EDITORIAL analysis file (the old path) and any non-allowlisted editorial never reach the artifact', () => tmp({
  'ed/0022600301.json': { ...ED(), nbaGameId: '0022600301' }, 'ed/0022600274.json': ED()
}, d => {
  const out = path.join(d, 'public');
  const rec = build(out, { editorialDir: path.join(d, 'ed') });
  assert.deepEqual(rec.publicAnalysis.editorial, { published: 1, withheld: { '0022600301.json': 'EDITORIAL_NOT_ALLOWLISTED' } });
  assert.ok(rec.files['data/editorial/0022600274.json'] && !rec.files['data/editorial/0022600301.json']);
  const cfg = fs.readFileSync(path.join(out, 'js/production-config.js'), 'utf8');
  const index = JSON.parse(cfg.slice(cfg.indexOf('publicAnalysis: ') + 16, cfg.lastIndexOf(' };')));
  assert.deepEqual(index['0022600274'].editorial, exampleEntry(readAllow()).articles);
  assert.equal(index['0022600301'].editorial, undefined);
  // The editorial switch is the analysis switch.
  const off = build(path.join(d, 'off'), { editorialDir: path.join(d, 'ed'), publicAnalysis: false });
  assert.ok(!Object.keys(off.files).some(f => f.startsWith('data/editorial/')));
}));

test('browser: 0274 originals render escaped on the match and review pages, English default, 繁中 toggle; a tampered file renders nothing', async () => {
  const { chromium } = require('playwright');
  const raw = ED();
  const HOSTILE = '<img src=x onerror="window.__ed=1"><script>window.__ed=2</script>';
  raw.editorial.pregame.desks[0].en.body[0] = HOSTILE + ' ' + raw.editorial.pregame.desks[0].en.body[0];
  const allow = allowWith(e => { e.articles['pregame.desks.season-record'] = digest(raw.editorial.pregame.desks[0]); });
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'mosport-editorial-ui-'));
  fs.mkdirSync(path.join(dir, 'ed'));
  fs.writeFileSync(path.join(dir, 'ed/0022600274.json'), JSON.stringify(raw));
  fs.writeFileSync(path.join(dir, 'allow.json'), JSON.stringify(allow));
  const out = path.join(dir, 'public');
  build(out, { readerV3Home: true, editorialDir: path.join(dir, 'ed'), editorialAllowlist: path.join(dir, 'allow.json') });
  const types = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript', '.css': 'text/css', '.json': 'application/json', '.svg': 'image/svg+xml', '.woff2': 'font/woff2', '.png': 'image/png' };
  const server = http.createServer((req, res) => {
    const rel = decodeURIComponent(new URL(req.url, 'http://x').pathname).replace(/^\/+/, '') || 'index.html';
    const file = path.join(out, rel);
    if (!file.startsWith(out + path.sep) || !fs.existsSync(file) || !fs.statSync(file).isFile()) { res.writeHead(404); return res.end(); }
    res.writeHead(200, { 'content-type': types[path.extname(file)] || 'application/octet-stream' });
    res.end(fs.readFileSync(file));
  });
  await new Promise(r => server.listen(0, '127.0.0.1', r));
  const base = 'http://127.0.0.1:' + server.address().port + '/';
  const browser = await chromium.launch();
  try {
    const ctx = await browser.newContext({ viewport: { width: 390, height: 900 } });
    const page = await ctx.newPage();
    const errors = [];
    page.on('pageerror', e => errors.push(e.message));
    await page.clock.setFixedTime(new Date('2026-11-29T12:00:00Z'));
    await page.goto(base + 'reader-v3.html?game=0022600274', { waitUntil: 'networkidle' });
    await page.locator('#editorial-pregame').waitFor();
    assert.equal(await page.evaluate(() => document.documentElement.lang), 'en');
    assert.equal(await page.locator('#pregame-column h2').innerText(), 'When Milwaukee misses, has Philadelphia really made a stop?');
    assert.equal(await page.locator('#editorial-pregame .pa-ed').count(), 4);
    assert.match(await page.locator('#editorial-pregame .pa-ed-note').innerText(), /2 Dec/);
    assert.match(await page.locator('#desk-season-record').innerText(), /<img src=x onerror="window.__ed=1"><script>window.__ed=2<\/script>/);
    assert.equal(await page.evaluate(() => window.__ed), undefined);
    assert.equal(await page.locator('#editorial-pregame img, #editorial-pregame script').count(), 0);
    assert.equal(await page.locator('#research-prediction').count(), 1, 'template research card kept');
    await page.click('[data-act="lang"][data-lang="zh"]');
    assert.equal(await page.locator('#pregame-column h2').innerText(), '公鹿投丟的球，費城就算守住了嗎？');
    await page.goto(base + 'review.html?game=0022600274&lang=en', { waitUntil: 'networkidle' });
    await page.locator('#editorial-postgame').waitFor();
    assert.equal(await page.locator('#postgame-review h2').innerText(), 'Ware got the putback. Why did Milwaukee still finish three points short?');
    assert.deepEqual(await page.locator('#editorial-postgame .pa-ed').evaluateAll(n => n.map(x => x.id)),
      ['postgame-review', 'desk-review-season-record', 'desk-review-turnovers', 'desk-review-second-chance']);
    assert.equal(await page.locator('#analysis-review').count(), 1, 'template review kept');
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true);
    assert.doesNotMatch(await page.locator('#editorial-postgame').innerText(), /[%％]/);
    // A file changed after the build: the digest check in the browser drops all editorial copy.
    const tampered = JSON.parse(fs.readFileSync(path.join(out, 'data/editorial/0022600274.json'), 'utf8'));
    tampered.editorial.postgame.overall.en.body[1] += ' Extra.';
    await page.route('**/data/editorial/0022600274.json', r => r.fulfill({ contentType: 'application/json', body: JSON.stringify(tampered) }));
    await page.goto(base + 'review.html?game=0022600274&lang=en', { waitUntil: 'networkidle' });
    await page.locator('#analysis-review').waitFor();
    assert.equal(await page.locator('#editorial-postgame').count(), 0);
    assert.deepEqual(errors, []);
    await ctx.close();
  } finally {
    await browser.close();
    server.close();
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
