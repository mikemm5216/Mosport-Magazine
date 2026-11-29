/* Public analysis release gate: REBUILD, never copy (controller design decision after Codex re-review 3
   BLOCK #59 7255181136 / WORLD 7255181764). One suite runs every Codex probe so far and asserts both the
   published artifact and the rendered DOM. */
'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const http = require('node:http');
const C = require('../../site/js/contracts/contracts.js');
const { build, analysisGate, loadPregamePins } = require('../../scripts/build-public-release.js');

const FX = path.join(__dirname, '../fixtures/public-analysis');
const fx = name => { const raw = JSON.parse(fs.readFileSync(path.join(FX, name))); delete raw._fixture; return raw; };
const NOW = '2026-11-29T12:00:00Z';
const teams = new Set(Object.keys(require('../../site/data/asset-registry.json').teamLogos.entries));
const catalog = require('../../site/data/nba-season-2026-27.json');
const games = new Map(catalog.games.map(([id, away, home, tipoff]) => [id, { id, away, home, tipoff }]));
const boxes = require('../../site/data/nba-game-boxes.json');
const finals = new Map(fs.readdirSync(path.join(__dirname, '../../site/data/results')).map(n => [n.slice(0, 10), require('../../site/data/results/' + n)]));
const pinOf = raw => C.sha256(C.canonical({ ...raw, postgame: null })); // DATA's pregameDigest
const PROSE = 'The coach was fired. Philadelphia has an 80 in 100 shot at winning.';
function withDir(files, fn) {
  const d = fs.mkdtempSync(path.join(os.tmpdir(), 'mosport-gate-'));
  try { for (const [n, raw] of Object.entries(files)) fs.writeFileSync(path.join(d, n), JSON.stringify(raw)); return fn(d); }
  finally { fs.rmSync(d, { recursive: true, force: true }); }
}
const gate = (files, pins = loadPregamePins()) => withDir(files, d => analysisGate(games, finals, teams, NOW, d, boxes, { pregamePins: pins, catalog }));

test('rebuild: all 17 real files are reproduced exactly from fixed code and verified records; what ships is the rebuilt object', () => {
  const dir = path.join(__dirname, '../../site/data/analysis');
  const out = analysisGate(games, finals, teams, NOW, dir, boxes, { pregamePins: loadPregamePins(), catalog });
  assert.equal(out.files.size, 17);
  assert.deepEqual(out.withheld, {});
  for (const [rel, bytes] of out.files)
    assert.equal(C.canonical(JSON.parse(bytes)), C.canonical(JSON.parse(fs.readFileSync(path.join(dir, path.basename(rel))))), rel);
});

test('pregame: a live-shaped file from DATA pregameDocument publishes only with its committed pin; unknown or changed fields are withheld', () => {
  const live = fx('live-pregame-evidence-before-lock-0022600301.json');
  let out = gate({ '0022600301.json': live }, { '0022600301': pinOf(live) });
  assert.deepEqual(out.index, { '0022600301': { pregame: true, postgame: false } });
  assert.equal(C.canonical(JSON.parse(out.files.get('data/analysis/0022600301.json'))), C.canonical(live));
  assert.equal(gate({ '0022600301.json': live }, {}).withheld['0022600301.json'], 'PREGAME_NOT_PINNED');
  // Pinned with an extra field: the whitelist drops it, so the rebuild differs and the file is withheld.
  const extra = fx('live-pregame-evidence-before-lock-0022600301.json'); extra.pregame.facts.away.note = PROSE;
  assert.match(gate({ '0022600301.json': extra }, { '0022600301': pinOf(extra) }).withheld['0022600301.json'], /^NOT_REBUILDABLE: pregame\.facts\.away\.note$/);
  // A pinned source URL the builder would not produce for this game and kind.
  const swapped = fx('live-pregame-evidence-before-lock-0022600301.json');
  swapped.pregame.sources[0].url = 'https://www.nba.com/game/mia-vs-nyk-0022600064';
  assert.equal(gate({ '0022600301.json': swapped }, { '0022600301': pinOf(swapped) }).withheld['0022600301.json'], 'SOURCE_URL_NOT_BUILT');
  // A synthetic full fixture with its own pin rebuilds too (pregame + postgame from the verified box).
  const full = fx('full-0022600301.json');
  assert.deepEqual(gate({ '0022600301.json': full }, { '0022600301': pinOf(full) }).index, { '0022600301': { pregame: true, postgame: true } });
});

test('switch: off ships no analysis file and a null index', () => withDir({ '0022600300.json': fx('postgame-only-0022600300.json') }, d => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'mosport-switch-'));
  try {
    const on = build(path.join(tmp, 'on'), { analysisDir: d });
    assert.ok(on.files['data/analysis/0022600300.json']);
    const off = build(path.join(tmp, 'off'), { analysisDir: d, publicAnalysis: false });
    assert.ok(!Object.keys(off.files).some(f => f.startsWith('data/analysis/')));
    assert.equal(off.publicAnalysis, 'DISABLED');
    assert.match(fs.readFileSync(path.join(tmp, 'off/js/production-config.js'), 'utf8'), /publicAnalysis: null/);
  } finally { fs.rmSync(tmp, { recursive: true, force: true }); }
}));

/* Every Codex probe so far (reviews 7253927339, 7254652568, 7255181136; WORLD 7253886201, 7254653158, 7255181764). */
const sw = (arr, i, j) => { const t = arr[i]; arr[i] = arr[j]; arr[j] = t; };
const PROBES = [
  ['source label prose (en)', '0301', r => { r.postgame.sources[0].label = PROSE; }],
  ['source label prose (zh)', '0301', r => { r.postgame.sources[0].label = '教練被開除了。費城有八成勝算。'; }],
  ['source URL swapped to another game box', '0301', r => { r.postgame.sources[0].url = 'https://www.nba.com/game/0022600064/box-score'; }],
  ['source URL ?note= query injection', '0301', r => { r.postgame.sources[0].url += '?note=' + encodeURIComponent(PROSE); }],
  ['source URL #fragment injection', '0301', r => { r.postgame.sources[0].url += '#' + encodeURIComponent(PROSE); }],
  ['sentence ID swap', '0301', r => { const s = r.postgame.sentences; const a = s[3].id; s[3].id = s[4].id; s[4].id = a; }],
  ['score swap in sentence', '0301', r => { r.postgame.sentences[0].en = 'Final: PHI 131, HOU 93.'; }],
  ['score swap in facts', '0301', r => { Object.assign(r.postgame.facts.final, { away: 131, home: 93, winner: 'PHI' });
    r.postgame.sentences[0] = { ...r.postgame.sentences[0], en: 'Final: PHI 131, HOU 93.', zh: '終場比分：PHI 131，HOU 93。' }; }],
  ['coach prose sentence', '0301', r => { r.postgame.sentences[0].en = 'The coach was fired.'; }],
  ['biggestLead 999, sentence dropped', '0301', r => { r.postgame.facts.biggestLead.home = 999; r.postgame.sentences = r.postgame.sentences.filter(x => x.id !== 'biggest-lead'); }],
  ['differential dropped', '0301', r => { r.postgame.facts.differentials.pop(); r.postgame.sentences.pop(); }],
  ['decisive quarter dropped', '0301', r => { r.postgame.facts.decisiveQuarter = null; r.postgame.sentences = r.postgame.sentences.filter(x => x.id !== 'decisive-quarter'); }],
  ['impossible source date 2026-09-31', '0301', r => { r.postgame.sources[0].observedAt = '2026-09-31T12:00:00Z'; }],
  ['full-width ｏｄｄｓ in a sentence', '0301', r => { r.postgame.sentences[0].en += ' ｏｄｄｓ'; }],
  ['generatedAt prose', '0301', r => { r.postgame.generatedAt = PROSE; }],
  ['unapproved EDITORIAL with per cent', '0301', r => { r.origin = 'EDITORIAL';
    r.editorial = { en: { title: 'x', body: ['Philadelphia is at 80 per cent to win.'] }, zh: { title: 'x', body: ['x'] }, sources: [], preparedAt: '2026-11-29T07:00:00Z' }; }],
  ['pinned pregame: evidence label prose', '0274', r => { r.pregame.researchPrediction.evidence.label = PROSE; }],
  ['pinned pregame: evidence URL ?note=', '0274', r => { r.pregame.researchPrediction.evidence.url += '?note=' + encodeURIComponent(PROSE); }],
  ['pinned pregame: source URL to another record', '0274', r => { r.pregame.sources[0].url = 'https://github.com/mikemm5216/Mosport-NBA/issues/176#issuecomment-7064230903'; }],
  ['pinned pregame: extra field', '0274', r => { r.pregame.note = PROSE; }],
  ['pinned pregame: sentence swap', '0274', r => { sw(r.pregame.sentences, 0, 1); }]
];

test('probes: every Codex mutation is withheld from the artifact and absent from the DOM; no prose, no foreign href', async () => {
  const { chromium } = require('playwright');
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'mosport-probes-'));
  const table = [];
  try {
    PROBES.forEach(([name, base, mutate], i) => {
      const id = '002260' + base;
      const raw = fx('real-' + id + '.json');
      mutate(raw);
      const src = path.join(root, 'src' + i);
      fs.mkdirSync(src);
      fs.writeFileSync(path.join(src, id + '.json'), JSON.stringify(raw));
      const rec = build(path.join(root, 'p' + i), { readerV3Home: true, analysisDir: src });
      const reason = rec.publicAnalysis.withheld[id + '.json'];
      table.push({ name, id, reason, shipped: !!rec.files['data/analysis/' + id + '.json'] });
      // Published JSON: the mutated file is not in the artifact, and no artifact file carries the prose.
      assert.ok(reason && !table[i].shipped, name + ': withheld from the artifact');
      for (const f of Object.keys(rec.files).filter(f => /\.(json|js)$/.test(f)))
        assert.ok(!fs.readFileSync(path.join(root, 'p' + i, f), 'utf8').includes('coach was fired'), name + ' ' + f);
    });
    const types = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript', '.css': 'text/css', '.json': 'application/json', '.svg': 'image/svg+xml', '.woff2': 'font/woff2', '.png': 'image/png' };
    const server = http.createServer((req, res) => {
      const rel = decodeURIComponent(new URL(req.url, 'http://x').pathname).replace(/^\/+/, '');
      const file = path.join(root, rel);
      if (!file.startsWith(root + path.sep) || !fs.existsSync(file) || !fs.statSync(file).isFile()) { res.writeHead(404); return res.end(); }
      res.writeHead(200, { 'content-type': types[path.extname(file)] || 'application/octet-stream' });
      res.end(fs.readFileSync(file));
    });
    await new Promise(r => server.listen(0, '127.0.0.1', r));
    const base = 'http://127.0.0.1:' + server.address().port + '/';
    const browser = await chromium.launch();
    try {
      const page = await (await browser.newContext({ viewport: { width: 390, height: 900 } })).newPage();
      await page.clock.setFixedTime(new Date(NOW));
      for (let i = 0; i < PROBES.length; i++) {
        const { id } = table[i];
        for (const url of ['p' + i + '/review.html?lang=en&game=' + id, 'p' + i + '/reader-v3.html?lang=en&game=' + id]) {
          await page.goto(base + url, { waitUntil: 'networkidle' });
          const dom = await page.evaluate(() => ({
            blocks: document.querySelectorAll('#analysis-review, #analysis-pregame, #analysis-postgame-entry, #research-prediction').length,
            text: document.body.innerText,
            hrefs: [...document.querySelectorAll('a[href]')].map(a => a.href)
          }));
          table[i].dom = dom.blocks === 0 ? 'absent' : 'PRESENT';
          assert.equal(dom.blocks, 0, PROBES[i][0] + ' ' + url);
          assert.doesNotMatch(dom.text, /coach was fired|80 in 100|教練被開除|per cent/, PROBES[i][0]);
          assert.ok(!dom.hrefs.some(h => /note=|0022600064\/box-score|example\.com|7064230903/.test(h)), PROBES[i][0] + ' href');
        }
      }
      // The renderer itself builds hrefs only through the fixed builder, even when handed a hostile URL directly.
      await page.goto(base + 'p0/review.html?lang=en&game=0022600301', { waitUntil: 'networkidle' });
      const direct = await page.evaluate(([prose, real]) => {
        const V = window.MOSPORT_ANALYSIS_VIEW, PA = window.MOSPORT_PUBLIC_ANALYSIS;
        const vm = PA.view(real, { now: new Date().toISOString() });
        vm.postgame.sources[0].url = 'https://www.nba.com/game/0022600301/box-score?note=' + encodeURIComponent(prose);
        vm.postgame.sources[1].url = 'https://site.api.espn.com/apis/site/v2/sports/basketball/nba/scoreboard?dates=20261121&limit=200';
        const c = { lang: 'en', esc: s => String(s).replace(/[&<>"]/g, ch => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[ch]),
          teamName: x => x, href: (p, q) => p + '?game=' + q.game, T: k => k };
        const html = V.postgameReview(c, vm, '');
        return { note: html.includes('note='), otherDay: html.includes('20261121'), links: (html.match(/href="https:[^"]+"/g) || []) };
      }, [PROSE, fx('real-0022600301.json')]);
      assert.deepEqual(direct, { note: false, otherDay: false, links: [] });
    } finally { await browser.close(); server.close(); }
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
    console.log('PROBES\n' + table.map(r => `${r.name} | ${r.id} | ${r.reason} | shipped=${r.shipped} | dom=${r.dom}`).join('\n'));
  }
});
