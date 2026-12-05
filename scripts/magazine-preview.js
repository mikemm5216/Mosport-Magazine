/* Local preview and dry run of one game's four articles from MOSPORT's delivered records (ALLOW-4, Founder
 * 2026-12-04 22:15, Mosport-NBA #200 comment 7414081071). Nothing here is published, posted or written into site/:
 *
 *   node scripts/magazine-preview.js --pregame <pregame-data.json> [--postgame <postgame-data.json>]
 *        [--out <dir>] [--site --a-commit <40 hex: the a= value in the a-handoff-records commit subject>]
 *
 * It reads the two files from local paths (copies a person with access took from Mosport-NBA's private
 * a-handoff-records branch; they are never committed to this public repository), runs the same
 * intake and writer every later surface will use, and writes under --out (default artifacts/magazine-preview/<id>):
 *   package.json            the intake view (mosport-media/game-package@1)
 *   articles-pregame.json   four-articles output; articles-postgame.json when --postgame is given
 *   preview.md              the same text for reading, zh-TW and English, with everything missing listed
 *   social-dry-run.txt      the English lines a single-game post would carry, marked as not posted
 * --site also builds the existing local reader preview (build-public-release researchPreview) into <out>/site with
 * this game's research board, from a temporary handoff directory and a temporary preview allowlist. That build
 * refuses to run on Vercel or CI. A PREVIEW_ONLY display is accepted here and only here.
 */
'use strict';
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { parseArgs } = require('node:util');
const C = require('../site/js/contracts/contracts.js');
const P = require('./magazine-game-package.js');
const W = require('./magazine-four-articles.js');

const NOT_PUBLISHED = { en: 'DRY RUN — not published', zh: 'DRY RUN — 未發布' };
const ALLOW_REF = 'https://github.com/mikemm5216/Mosport-NBA/issues/200#issuecomment-7414081071';
const readJson = file => JSON.parse(fs.readFileSync(file, 'utf8'));

/** Everything the preview shows, as data. Pure apart from reading the two files. */
function preview({ pregame, postgame, now = new Date().toISOString() }) {
  const out = P.assemble({ pregame, postgame, preview: true, now });
  if (!out.ok) return out;
  const kinds = postgame === undefined ? ['pregame'] : ['pregame', 'postgame'];
  return { ok: true, package: out.package, articles: Object.fromEntries(kinds.map(k => [k, W.write(out.package, k)])) };
}

function markdown(p) {
  const pkg = p.package, lines = [`# ${NOT_PUBLISHED.zh}｜${pkg.away} @ ${pkg.home}｜${pkg.nbaGameId}`, '',
    `- Tipoff: ${pkg.tipoffAt}`, `- MOSPORT pregame record: \`${pkg.pregame.dataSha256}\``, `- World data version: \`${pkg.world.dataVersion}\` (${pkg.world.state})`,
    `- Research display: ${pkg.research ? pkg.research.publicationEligibility + ' `' + pkg.research.digest + '`' : 'not delivered'}`, ''];
  for (const [kind, set] of Object.entries(p.articles)) {
    lines.push(`## ${kind === 'pregame' ? '賽前分析 Pregame' : '賽後檢討 Postgame'}（${set.template}）`, '');
    for (const a of set.articles) {
      lines.push(`### ${a.name.zh} / ${a.name.en} — ${a.state}`, '');
      if (a.sentences.length) lines.push(a.sentences.map(s => s.zh).join(''), '', a.sentences.map(s => s.en).join(' '), '');
      for (const m of a.missing) lines.push(`- 缺 missing: \`${m.item}\` — \`${m.reason}\``);
      if (a.missing.length) lines.push('');
    }
  }
  lines.push('## MOSPORT 標缺的項目 Missing as delivered', '', ...pkg.missing.map(m => `- \`${m.item}\` — \`${m.reason}\``), '');
  return lines.join('\n');
}

/** One block per written article: the English copy the daily social posts use, never posted from here. */
function socialDryRun(p) {
  const pkg = p.package, blocks = [];
  for (const [kind, set] of Object.entries(p.articles)) for (const a of set.articles) {
    if (a.state === 'MISSING') { blocks.push(`[${NOT_PUBLISHED.en}] ${kind} · ${a.name.en}: nothing to post (${a.missing.map(m => m.item + ' ' + m.reason).join('; ')})`); continue; }
    blocks.push([`[${NOT_PUBLISHED.en}] ${kind} · ${pkg.away} at ${pkg.home} · ${a.name.en}`, a.sentences.map(s => s.en).join(' '),
      ...(a.missing.length ? ['missing: ' + a.missing.map(m => m.item + ' ' + m.reason).join('; ')] : [])].join('\n'));
  }
  return blocks.join('\n\n') + '\n';
}

/** The existing local reader preview with this game's board. Temporary inputs only; nothing under data/ is touched. */
function buildSite(pregame, aCommit, outDir) {
  if (pregame.analysis.status !== 'A_ISSUED') throw Error('NO_RESEARCH_DISPLAY_TO_PREVIEW');
  if (!/^[0-9a-f]{40}$/.test(aCommit || '')) throw Error('A_COMMIT_REQUIRED');
  const { build } = require('./build-public-release.js');
  const temp = fs.mkdtempSync(path.join(os.tmpdir(), 'magazine-preview-'));
  try {
    const dir = path.join(temp, 'a-handoff', pregame.leagueDate, pregame.nbaGameId);
    fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync(path.join(dir, 'research-display.json'), C.canonical(pregame.analysis.display) + '\n');
    const allowlist = path.join(temp, 'preview-allowlist.json');
    fs.writeFileSync(allowlist, JSON.stringify({ schema: 'mosport-b/research-display-preview-allowlist@1',
      note: 'TEMPORARY. Written by scripts/magazine-preview.js for one local preview build and deleted afterwards.',
      entries: [{ nbaGameId: pregame.nbaGameId, date: pregame.leagueDate, sha256: pregame.analysis.projectionDigest, aCommit,
        approval: { by: 'Founder ALLOW-4: local preview of PREVIEW_ONLY data, not a publication approval', at: new Date().toISOString(), ref: ALLOW_REF } }] }));
    const built = build(outDir, { readerV3Home: true, researchPreview: true, researchDir: path.join(temp, 'a-handoff'), researchPreviewAllowlist: allowlist });
    const withheld = built.publicAnalysis && built.publicAnalysis.research ? built.publicAnalysis.research.withheld : {};
    return { files: Object.keys(built.files).length, withheld };
  } finally { fs.rmSync(temp, { recursive: true, force: true }); }
}

function main(argv = process.argv.slice(2)) {
  const { values: v } = parseArgs({ args: argv, options: { pregame: { type: 'string' }, postgame: { type: 'string' }, out: { type: 'string' },
    site: { type: 'boolean' }, 'a-commit': { type: 'string' } } });
  if (!v.pregame) throw Error('Usage: magazine-preview.js --pregame <pregame-data.json> [--postgame <postgame-data.json>] [--out <dir>] [--site --a-commit <sha>]');
  const pregame = readJson(v.pregame), postgame = v.postgame ? readJson(v.postgame) : undefined;
  const p = preview({ pregame, postgame });
  if (!p.ok) { console.error('MAGAZINE_PREVIEW_REFUSED: ' + p.errors.join(',')); return 1; }
  const out = path.resolve(v.out || path.join(__dirname, '..', 'artifacts', 'magazine-preview', p.package.nbaGameId));
  fs.mkdirSync(out, { recursive: true });
  fs.writeFileSync(path.join(out, 'package.json'), JSON.stringify(p.package, null, 2) + '\n');
  for (const [kind, set] of Object.entries(p.articles)) fs.writeFileSync(path.join(out, `articles-${kind}.json`), JSON.stringify(set, null, 2) + '\n');
  fs.writeFileSync(path.join(out, 'preview.md'), markdown(p));
  fs.writeFileSync(path.join(out, 'social-dry-run.txt'), socialDryRun(p));
  const states = Object.entries(p.articles).map(([k, s]) => k + ': ' + s.articles.map(a => a.slot + '=' + a.state).join(' ')).join(' | ');
  console.log(`MAGAZINE_PREVIEW_OK ${p.package.nbaGameId} ${out}\n${states}`);
  if (v.site) {
    const site = buildSite(pregame, v['a-commit'], path.join(out, 'site'));
    console.log(`MAGAZINE_PREVIEW_SITE files=${site.files} ${path.join(out, 'site')} withheld=${JSON.stringify(site.withheld)}`);
  }
  return 0;
}

if (require.main === module) {
  try { process.exitCode = main(); } catch (e) { console.error('MAGAZINE_PREVIEW_BLOCKED: ' + e.message); process.exitCode = 1; }
}
module.exports = { preview, markdown, socialDryRun, buildSite, NOT_PUBLISHED };
