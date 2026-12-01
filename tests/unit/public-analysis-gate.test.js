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
/* Founder 2026-12-01: what the input looks like once B's own pick, Hit/Miss check, decisive quarter, largest
   lead and differentials are blanked. Written out here independently of the build's helper. */
const LEGACY_SENTENCE = /^(?:researchPrediction|predictionCheck|facts\.(?:decisiveQuarter|biggestLead|differentials))(?:\.|$)/;
function blankLegacyB(input) {
  const r = structuredClone(input);
  if (r.pregame) r.pregame.researchPrediction = null;
  if (r.postgame) {
    Object.assign(r.postgame.facts, { decisiveQuarter: null, biggestLead: null, differentials: [] });
    r.postgame.predictionCheck = { status: 'NO_PREGAME_PREDICTION', pick: null, winner: r.postgame.facts.final.winner, baseline: null };
    r.postgame.sentences = r.postgame.sentences.filter(x => !x.bindings.some(b => LEGACY_SENTENCE.test(b)));
  }
  return r;
}
const LEGACY_OUT = /researchPrediction"\s*:\s*\{|"decisiveQuarter"\s*:\s*\{|"biggestLead"\s*:\s*\{|"status"\s*:\s*"(?:HIT|MISS|ABSTAIN)"|"differentials"\s*:\s*\[\s*\{/;
const gate = (files, pins = loadPregamePins()) => withDir(files, d => analysisGate(games, finals, teams, NOW, d, boxes, { pregamePins: pins, catalog }));

test('rebuild: every real file is reproduced exactly from fixed code and verified records, minus legacy B fields; what ships is the rebuilt object', () => {
  // The daily capture appends real files, so count them instead of fixing a number, and judge them at the real
  // clock the release build uses (a fixed NOW would call tonight's frozen previews 'from the future').
  const dir = path.join(__dirname, '../../site/data/analysis');
  const real = fs.readdirSync(dir).filter(n => /^\d{10}\.json$/.test(n));
  assert.ok(real.length >= 17, 'the 17 files present at review time are still there');
  const out = analysisGate(games, finals, teams, new Date().toISOString(), dir, boxes, { pregamePins: loadPregamePins(), catalog });
  assert.equal(out.files.size, real.length);
  assert.deepEqual(out.withheld, {});
  for (const [rel, bytes] of out.files) {
    const shipped = JSON.parse(bytes), input = JSON.parse(fs.readFileSync(path.join(dir, path.basename(rel))));
    // generatedAt is never copied from the input: it is the latest observedAt of the verified sources.
    if (input.postgame) {
      assert.equal(shipped.postgame.generatedAt, new Date(Math.max(...shipped.postgame.sources.map(s => Date.parse(s.observedAt)))).toISOString(), rel);
      input.postgame.generatedAt = shipped.postgame.generatedAt;
    }
    assert.equal(C.canonical(shipped), C.canonical(blankLegacyB(input)), rel);
    assert.doesNotMatch(bytes.toString(), LEGACY_OUT, rel);
  }
});

const T = require('../../scripts/nba-analysis.js');
const PROSE_KEY = 'Philadelphia has an 80 in 100 shot at winning.';
/* Re-generate the postgame block with DATA's own functions after a pregame edit (Codex probe 2, re-review 4). */
function regeneratePostgame(r) {
  const block = { generatedAt: r.postgame.generatedAt, receiptRef: r.postgame.receiptRef, sources: r.postgame.sources,
    ...T.postgameFacts(boxes[r.nbaGameId], finals.get(r.nbaGameId), r.pregame) };
  r.postgame = { ...block, sentences: T.renderPostgameSentences({ ...block, away: r.away, home: r.home }) };
}

test('pin presence (re-review 4 #2): a committed pin with pregame nulled is withheld, even with the postgame regenerated', () => {
  const raw = fx('real-0022600274.json');
  raw.pregame = null; regeneratePostgame(raw);
  assert.equal(raw.postgame.predictionCheck.status, 'NO_PREGAME_PREDICTION');
  let out = gate({ '0022600274.json': raw });
  assert.equal(out.withheld['0022600274.json'], 'PREGAME_PIN_MISSING');
  assert.equal(out.files.size, 0);
  // A regenerated, non-matching pregame (away wins +1) is not pinned.
  const edited = fx('real-0022600274.json');
  edited.pregame.facts.away.wins += 1;
  if (edited.pregame.researchPrediction?.inputs.away) edited.pregame.researchPrediction.inputs.away.wins += 1;
  edited.pregame.sentences = T.renderPregameSentences({ ...edited.pregame, away: edited.away, home: edited.home });
  regeneratePostgame(edited);
  out = gate({ '0022600274.json': edited });
  assert.equal(out.withheld['0022600274.json'], 'PREGAME_NOT_PINNED');
});

test('generatedAt (re-review 4 #3): a changed input generatedAt does not change the published JSON', () => {
  const clean = gate({ '0022600301.json': fx('real-0022600301.json') });
  const moved = fx('real-0022600301.json'); moved.postgame.generatedAt = '2026-11-29T09:00:00.000Z';
  const out = gate({ '0022600301.json': moved });
  assert.deepEqual(out.withheld, {});
  assert.equal(out.files.get('data/analysis/0022600301.json').toString(), clean.files.get('data/analysis/0022600301.json').toString());
  assert.ok(!out.files.get('data/analysis/0022600301.json').toString().includes('2026-11-29T09:00:00'));
});

test('manifest reasons are fixed codes (re-review 4 #1): unknown key and value text never reach the reason or a file name key', () => {
  const key = fx('real-0022600301.json'); key.postgame[PROSE_KEY] = true;
  const value = fx('real-0022600301.json'); value.postgame.note = PROSE;
  const logged = [];
  const out = withDir({ '0022600301.json': key, '0022600300.json': Object.assign(fx('postgame-only-0022600300.json'), { [PROSE_KEY]: PROSE }),
    [PROSE_KEY + '.json']: value }, d => analysisGate(games, finals, teams, NOW, d, boxes, { pregamePins: loadPregamePins(), catalog, log: l => logged.push(l) }));
  const text = JSON.stringify(out.withheld);
  assert.ok(!/80 in 100|coach was fired|Philadelphia|note/.test(text), text);
  for (const reason of Object.values(out.withheld)) assert.match(reason, /^[A-Z][A-Z_]+$/);
  assert.ok(logged.some(l => l.includes(PROSE_KEY)), 'detailed diff stays in the local log');
});

test('pregame: a live-shaped file from DATA pregameDocument publishes only with its committed pin; unknown or changed fields are withheld', () => {
  const live = fx('live-pregame-evidence-before-lock-0022600301.json');
  let out = gate({ '0022600301.json': live }, { '0022600301': pinOf(live) });
  const textLines = block => block.sentences.map(({ id, en, zh }) => ({ id, en, zh }));
  // The legacy B pick in the frozen input is dropped: no pick in the index, researchPrediction null in the file.
  assert.ok(live.pregame.researchPrediction.pick);
  assert.deepEqual(out.index, { '0022600301': {
    pregame: true, postgame: false, pregameLines: textLines(live.pregame)
  } });
  assert.equal(C.canonical(JSON.parse(out.files.get('data/analysis/0022600301.json'))), C.canonical(blankLegacyB(live)));
  assert.equal(gate({ '0022600301.json': live }, {}).withheld['0022600301.json'], 'PREGAME_NOT_PINNED');
  // Pinned with an extra field: the whitelist drops it, so the rebuild differs and the file is withheld.
  const extra = fx('live-pregame-evidence-before-lock-0022600301.json'); extra.pregame.facts.away.note = PROSE;
  assert.equal(gate({ '0022600301.json': extra }, { '0022600301': pinOf(extra) }).withheld['0022600301.json'], 'NOT_REBUILDABLE');
  // A pinned source URL the builder would not produce for this game and kind.
  const swapped = fx('live-pregame-evidence-before-lock-0022600301.json');
  swapped.pregame.sources[0].url = 'https://www.nba.com/game/mia-vs-nyk-0022600064';
  // Keep the evidence equal to its source so DATA's pregameDigest accepts the block and the URL builder decides.
  if (swapped.pregame.researchPrediction) swapped.pregame.researchPrediction.evidence = { ...swapped.pregame.sources[0] };
  assert.equal(gate({ '0022600301.json': swapped }, { '0022600301': pinOf(swapped) }).withheld['0022600301.json'], 'SOURCE_URL_NOT_BUILT');
  // A synthetic full fixture with its own pin rebuilds too (pregame + postgame from the verified box).
  const full = fx('full-0022600301.json');
  assert.deepEqual(gate({ '0022600301.json': full }, { '0022600301': pinOf(full) }).index, { '0022600301': {
    pregame: true, postgame: true, pregameLines: textLines(full.pregame), postgameLines: textLines(blankLegacyB(full).postgame)
  } });
  assert.deepEqual(textLines(blankLegacyB(full).postgame).map(l => l.id), ['final']);
});

/* Founder 2026-12-01: B's legacy pick, check, quarter, lead and differentials are not published at all, so editing
   them in an input changes nothing that ships: the artifact is byte-identical to the clean input's, and the
   edited values never appear. (Before, these edits withheld the file; now the fields are simply not carried.) */
test('legacy B fields: edits to them never reach the artifact; the shipped file equals the clean one', () => {
  const clean = gate({ '0022600301.json': fx('real-0022600301.json') }).files.get('data/analysis/0022600301.json').toString();
  assert.doesNotMatch(clean, LEGACY_OUT);
  for (const [name, mutate] of [
    ['sentence ID swap among B lines', r => { const s = r.postgame.sentences; const a = s[3].id; s[3].id = s[4].id; s[4].id = a; }],
    ['biggestLead 999, sentence dropped', r => { r.postgame.facts.biggestLead.home = 999; r.postgame.sentences = r.postgame.sentences.filter(x => x.id !== 'biggest-lead'); }],
    ['differential dropped', r => { r.postgame.facts.differentials.pop(); r.postgame.sentences.pop(); }],
    ['decisive quarter dropped', r => { r.postgame.facts.decisiveQuarter = null; r.postgame.sentences = r.postgame.sentences.filter(x => x.id !== 'decisive-quarter'); }],
    ['check flipped to HIT', r => { r.postgame.predictionCheck = { status: 'HIT', pick: 'HOU', winner: r.postgame.facts.final.winner, baseline: null }; }]
  ]) {
    const raw = fx('real-0022600301.json');
    mutate(raw);
    const out = gate({ '0022600301.json': raw });
    assert.deepEqual(out.withheld, {}, name);
    assert.equal(out.files.get('data/analysis/0022600301.json').toString(), clean, name);
  }
  // A B-derived line with a non-B binding is not a legacy line: it must still match the rebuild or be withheld.
  const forged = fx('real-0022600301.json');
  forged.postgame.sentences.push({ id: 'biggest-lead', en: 'Final: HOU 131.', zh: '終場比分：HOU 131。', bindings: ['facts.final.home'] });
  assert.equal(gate({ '0022600301.json': forged }).withheld['0022600301.json'], 'NOT_REBUILDABLE');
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

/* Every Codex probe so far (reviews 7253927339, 7254652568, 7255181136; WORLD 7253886201, 7254653158, 7255181764).
   The four probes that only edited B-derived postgame fields moved to the legacy-B test above: those fields are no
   longer published, so their edits cannot reach the artifact. */
const sw = (arr, i, j) => { const t = arr[i]; arr[i] = arr[j]; arr[j] = t; };
const PROBES = [
  ['source label prose (en)', '0301', r => { r.postgame.sources[0].label = PROSE; }],
  ['source label prose (zh)', '0301', r => { r.postgame.sources[0].label = '教練被開除了。費城有八成勝算。'; }],
  ['source URL swapped to another game box', '0301', r => { r.postgame.sources[0].url = 'https://www.nba.com/game/0022600064/box-score'; }],
  ['source URL ?note= query injection', '0301', r => { r.postgame.sources[0].url += '?note=' + encodeURIComponent(PROSE); }],
  ['source URL #fragment injection', '0301', r => { r.postgame.sources[0].url += '#' + encodeURIComponent(PROSE); }],
  ['score swap in sentence', '0301', r => { r.postgame.sentences[0].en = 'Final: PHI 131, HOU 93.'; }],
  ['score swap in facts', '0301', r => { Object.assign(r.postgame.facts.final, { away: 131, home: 93, winner: 'PHI' });
    r.postgame.sentences[0] = { ...r.postgame.sentences[0], en: 'Final: PHI 131, HOU 93.', zh: '終場比分：PHI 131，HOU 93。' }; }],
  ['coach prose sentence', '0301', r => { r.postgame.sentences[0].en = 'The coach was fired.'; }],
  ['impossible source date 2026-09-31', '0301', r => { r.postgame.sources[0].observedAt = '2026-09-31T12:00:00Z'; }],
  ['full-width ｏｄｄｓ in a sentence', '0301', r => { r.postgame.sentences[0].en += ' ｏｄｄｓ'; }],
  ['generatedAt prose', '0301', r => { r.postgame.generatedAt = PROSE; }],
  ['unapproved EDITORIAL with per cent', '0301', r => { r.origin = 'EDITORIAL';
    r.editorial = { en: { title: 'x', body: ['Philadelphia is at 80 per cent to win.'] }, zh: { title: 'x', body: ['x'] }, sources: [], preparedAt: '2026-11-29T07:00:00Z' }; }],
  ['pinned pregame: evidence label prose', '0274', r => { r.pregame.researchPrediction.evidence.label = PROSE; }],
  ['pinned pregame: evidence URL ?note=', '0274', r => { r.pregame.researchPrediction.evidence.url += '?note=' + encodeURIComponent(PROSE); }],
  ['pinned pregame: source URL to another record', '0274', r => { r.pregame.sources[0].url = 'https://github.com/mikemm5216/Mosport-NBA/issues/176#issuecomment-7064230903'; }],
  ['pinned pregame: extra field', '0274', r => { r.pregame.note = PROSE; }],
  ['pinned pregame: sentence swap', '0274', r => { sw(r.pregame.sentences, 0, 1); }],
  /* Codex re-review 4 7255780997 / WORLD re-check 3 7255783681. */
  ['unknown postgame key with prose name', '0301', r => { r.postgame[PROSE_KEY] = true; }],
  ['unknown postgame value with prose', '0301', r => { r.postgame.note = PROSE; }],
  ['pinned pregame nulled, postgame regenerated', '0274', r => { r.pregame = null; regeneratePostgame(r); }]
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
      // Every shipped file and the public manifest itself carry no input canary.
      for (const f of [...Object.keys(rec.files).filter(f => /\.(json|js|html|css|txt)$/.test(f)), 'public-release-manifest.json']) {
        const body = fs.readFileSync(path.join(root, 'p' + i, f), 'utf8');
        assert.ok(!/coach was fired|80 in 100 shot/.test(body), name + ' ' + f);
      }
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
