/* M6: build an explicitly allowlisted, production-only Vercel artifact.
 * The repository's site/ contains demo fixtures, internal QA and rights-unknown
 * assets. Never publish site/ directly and never consume an owner edition. */
'use strict';
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const { parseArgs } = require('node:util');
const { compileSeason } = require('./release-nba-season.js');
const { FILE: STANDINGS_FILE, validateStandings } = require('./nba-standings.js');
const root = path.resolve(__dirname, '..');
const sourceRoot = path.join(root, 'site');
const GAME_ID = '0022600051';
/* Founder L2 2026-11-29 16:28 Taipei (Magazine #50 7253143563, NBA #170 7253144076):
   template pregame analysis, research prediction and postgame review publish automatically.
   This is the one switch: false ships no analysis file and no analysis index. */
const PUBLIC_ANALYSIS = true;
const ANALYSIS_DIR = path.join(sourceRoot, 'data/analysis');
/* Founder-approved originals (EDITORIAL). Only games and article digests listed in the allowlist publish. */
const EDITORIAL_DIR = path.join(sourceRoot, 'data/editorial');
const EDITORIAL_ALLOWLIST = path.join(sourceRoot, 'data/editorial-allowlist.json');
const RESEARCH_HANDOFF_DIR = path.join(root, 'data/a-handoff');
const RESEARCH_ALLOWLIST = path.join(sourceRoot, 'data/research-display-allowlist.json');
/* Local preview only: A files marked PREVIEW_ONLY, pinned here from A's delivery record. Never read by the public
   (Vercel) build, never copied into any output, and refused when the build runs on Vercel. */
const RESEARCH_PREVIEW_ALLOWLIST = path.join(root, 'data/research-preview-allowlist.json');
/* Every saved per-game schedule observation beyond the first release game, in id order.
   Each one still passes the same schedule, result-pin and box gates below; a new game is
   published by its reviewed data files and pin alone, without editing this script. */
const FOLLOW_UP_GAME_IDS = fs.readdirSync(path.join(sourceRoot, 'data/schedules'))
  .map(name => /^(\d{10})\.json$/.exec(name))
  .filter(Boolean).map(m => m[1]).filter(id => id !== GAME_ID).sort();
const ALLOW = [
  'index.html', 'schedule.html', 'match.html', 'review.html', 'reader-v3.html', 'daily.html',
  'css/fonts.css', 'css/tokens.css', 'css/components.css', 'css/home.css', 'css/pages.css', 'css/reader-v3.css', 'css/daily.css',
  'js/viewport-fit.js', 'js/legacy-redirect.js', 'js/teams.nba.js', 'js/assets/registry.js', 'js/assets/loader.js',
  'js/components.js', 'js/i18n.js', 'js/contracts/contracts.js',
  'js/editorial/eligibility.js', 'js/reader.js',
  'js/pages/home.js', 'js/pages/schedule.js', 'js/pages/match.js', 'js/pages/review.js', 'js/pages/reader-v3.js', 'js/pages/daily.js',
  'js/data/result-pins.js', 'js/data/pipeline.js', 'js/data/pregame-edition.js', 'js/data/public-analysis.js',
  'js/pages/analysis-view.js', 'css/analysis.css',
  'js/data/research-display.js', 'js/pages/research-icons.js', 'js/pages/research-board.js', 'css/research-board.css',
  'js/data/providers.js', 'js/app.js', STANDINGS_FILE,
  `data/schedules/${GAME_ID}.json`, `data/results/${GAME_ID}.json`
];
const LEGACY_REDIRECTS = new Set(['schedule.html', 'match.html']);
const APPROVED_RIGHTS = new Set(['OWNED', 'LICENSED']);
const hash = data => crypto.createHash('sha256').update(data).digest('hex');
const read = rel => {
  if (!/^[a-zA-Z0-9._/-]+$/.test(rel) || rel.split('/').includes('..')) throw Error('INVALID_SOURCE_PATH');
  const p = path.join(sourceRoot, rel);
  if (!fs.statSync(p).isFile() || fs.lstatSync(p).isSymbolicLink()) throw Error('NOT_REGULAR_SOURCE: '+rel);
  return fs.readFileSync(p);
};
/* Founder decisions 2026-12-01 (Michael Mo, 「像素人物要進…改規則」, then 「美術底圖應該也要開放」): a MOSPORT-owned
   original character may show a person in any slot, artwork included. It must be kind mosport-character, OWNED,
   with a recorded approval. Any other person, every athlete, and a logo or text inside artwork stay refused. */
function ownCharacter(v) {
  return !!v.content && Array.isArray(v.content.kinds) && v.content.kinds.includes('mosport-character') &&
    !v.content.kinds.includes('athlete') && v.rights && v.rights.status === 'OWNED' && !!(v.provenance && v.provenance.approvedBy);
}
function approved(v, art) {
  return !!v && v.status === 'ACTIVE' && APPROVED_RIGHTS.has(v.rights && v.rights.status) &&
    !(v.content && ((v.content.containsPerson && !ownCharacter(v)) || (art && (v.content.containsLogo || v.content.containsText))));
}
function cleanSlot(slot, art, assets) {
  const selected = (slot.versions || []).find(v => v.id === slot.activeVersion && approved(v, art));
  const kept = selected ? [selected] : [];
  if (selected) assets.add(selected.file);
  if (selected && selected.darkFile) assets.add(selected.darkFile);
  return { ...slot, activeVersion: selected ? selected.id : null, versions: kept };
}
function stripPrivateSourceLinks(value) {
  if (!value || typeof value !== 'object') return;
  if (Array.isArray(value)) { value.forEach(stripPrivateSourceLinks); return; }
  delete value.sourceUrl;
  for (const child of Object.values(value)) stripPrivateSourceLinks(child);
}
// The public pages are tiny HTML shells we author; the renderer builds the
// rest in JS from allowlisted files. So the shells are held to a strict grammar
// instead of being parsed generally: only the tags and attributes they use, only
// <!doctype html> and unambiguous comments, end tags exactly '</name>', no stray
// '<', raw-text bodies without '<', <link> limited to icon/stylesheet, <script>
// only with src and an empty body. Every src/href must be an allowlisted
// same-site relative file. Anything else fails the build (linear time; 64 KiB cap).
const MAX_PUBLIC_HTML = 64 * 1024;
const PUBLIC_TAGS = {
  html: ['lang', 'data-theme'], head: [], meta: ['charset', 'name', 'content'], title: [],
  link: ['rel', 'href'], body: ['class'], div: ['id', 'class'], script: ['src']
};
const PUBLIC_LINK_RELS = new Set(['icon', 'stylesheet']);
const PUBLIC_RAW_TEXT = new Set(['title', 'script']);
function parsePublicHtml(html) {
  if (html.length > MAX_PUBLIC_HTML) throw Error('PUBLIC_HTML_TOO_LARGE: ' + html.length);
  // Control bytes (e.g. ESC for ISO-2022-JP) let a non-UTF-8 decoder see different markup.
  if (/[\x00-\x08\x0b\x0e-\x1f\x7f]/.test(html)) throw Error('PUBLIC_HTML_CONTROL_CHARACTER');
  const tags = [], n = html.length, ws = c => c === ' ' || c === '\t' || c === '\n' || c === '\f' || c === '\r';
  const fail = (code, at) => { throw Error(code + ' at ' + at); };
  const own = (o, k) => Object.prototype.hasOwnProperty.call(o, k);
  let i = 0;
  while (i < n) {
    const lt = html.indexOf('<', i);
    if (lt < 0) break;
    i = lt + 1;
    if (/^!doctype html>/i.test(html.slice(i, i + 14))) { i += 14; continue; }
    if (html.startsWith('!--', i)) {
      // Browsers also end a comment at '<!-->', '<!--->' and '--!>'; those forms fail closed.
      const end = html.indexOf('-->', i + 3);
      if (end < 0 || html[i + 3] === '>' || html.startsWith('->', i + 3) || html.slice(i + 3, end).includes('--!>')) fail('PUBLIC_HTML_UNPARSEABLE: ambiguous comment', lt);
      i = end + 3; continue;
    }
    const endTag = /^\/([A-Za-z]+)>/.exec(html.slice(i, i + 16));
    if (endTag) {
      if (!own(PUBLIC_TAGS, endTag[1].toLowerCase())) fail('PUBLIC_HTML_TAG_NOT_ALLOWED: /' + endTag[1], lt);
      i += endTag[0].length; continue;
    }
    if (!/[A-Za-z]/.test(html[i] || '')) fail('PUBLIC_HTML_UNPARSEABLE: stray <', lt);
    let j = i; while (j < n && !ws(html[j]) && html[j] !== '/' && html[j] !== '>') j++;
    const name = html.slice(i, j).toLowerCase();
    if (!own(PUBLIC_TAGS, name)) fail('PUBLIC_HTML_TAG_NOT_ALLOWED: ' + name, lt);
    const tag = { name, attrs: new Map(), body: '' };
    i = j;
    for (;;) {
      while (i < n && (ws(html[i]) || html[i] === '/')) i++;
      if (i >= n) fail('PUBLIC_HTML_UNPARSEABLE: unterminated <' + name + '>', lt);
      if (html[i] === '>') { i++; break; }
      let k = i + 1; // the first character, even '=' or a quote, belongs to the name
      while (k < n && !ws(html[k]) && html[k] !== '/' && html[k] !== '>' && html[k] !== '=') k++;
      const attr = html.slice(i, k).toLowerCase();
      if (!PUBLIC_TAGS[name].includes(attr)) fail('PUBLIC_HTML_ATTRIBUTE_NOT_ALLOWED: ' + name + ' ' + attr, i);
      if (tag.attrs.has(attr)) fail('PUBLIC_HTML_ATTRIBUTE_DUPLICATED: ' + name + ' ' + attr, i);
      i = k; while (i < n && ws(html[i])) i++;
      let value = '';
      if (html[i] === '=') {
        i++; while (i < n && ws(html[i])) i++;
        const q = html[i];
        if (q === '"' || q === "'") { const end = html.indexOf(q, i + 1); if (end < 0) fail('PUBLIC_HTML_UNPARSEABLE: unterminated value', i); value = html.slice(i + 1, end); i = end + 1; }
        else { let e = i; while (e < n && !ws(html[e]) && html[e] !== '>') e++; value = html.slice(i, e); i = e; }
      }
      tag.attrs.set(attr, value);
    }
    if (PUBLIC_RAW_TEXT.has(name)) {
      // Search the original string (no case-mapped copy, whose indexes can shift).
      const close = new RegExp('</' + name + '[\\t\\n\\f\\r />]', 'gi');
      close.lastIndex = i;
      const m = close.exec(html);
      if (!m) fail('PUBLIC_HTML_UNPARSEABLE: unterminated <' + name + '> content', lt);
      tag.body = html.slice(i, m.index);
      if (tag.body.includes('<')) fail('PUBLIC_HTML_UNPARSEABLE: markup inside <' + name + '>', i);
      i = m.index;
    }
    tags.push(tag);
  }
  return tags;
}
function publicUrl(raw, eligible) {
  // Browsers strip only ASCII whitespace around a URL; anything else (NBSP, BOM, U+2028)
  // stays in the path, so only those five characters are trimmed here.
  const v = raw.replace(/^[\t\n\f\r ]+|[\t\n\f\r ]+$/g, ''), rel = v.replace(/[?#].*$/, '');
  if (!rel || !/^[A-Za-z0-9._\/-]+$/.test(rel) || rel.startsWith('/') || rel.split('/').includes('..') || !eligible.has(rel)) {
    throw Error('PUBLIC_DEPENDENCY_MISSING: ' + raw);
  }
}
function validatePublicDependencies(html, eligible) {
  for (const tag of parsePublicHtml(html)) {
    if (tag.name === 'meta' && tag.attrs.has('charset') && tag.attrs.get('charset').trim().toLowerCase() !== 'utf-8') throw Error('PUBLIC_HTML_CHARSET');
    if (tag.name === 'link') {
      if (!PUBLIC_LINK_RELS.has((tag.attrs.get('rel') || '').trim().toLowerCase())) throw Error('PUBLIC_DEPENDENCY_LINK_REL');
      publicUrl(tag.attrs.get('href') || '', eligible);
    }
    if (tag.name === 'script') {
      if (tag.body.trim() || !tag.attrs.has('src')) throw Error('PUBLIC_INLINE_SCRIPT');
      publicUrl(tag.attrs.get('src'), eligible);
    }
  }
}
function publicTeamMarks(reg, publication) {
  if (publication.schema !== 'mosport-nba-team-mark-publication@1' || typeof publication.enabled !== 'boolean' ||
      publication.approvedBy !== 'MOSPORT Founder' || publication.decision !== '核准公開只作球隊識別' ||
      publication.scope !== 'PUBLIC_MATCHUP_AND_SCHEDULE_IDENTIFICATION' || publication.thirdPartyRights !== 'UNVERIFIED' ||
      !/^Mosport-Terminal@[0-9a-f]{40}$/.test(publication.sourceRevision) ||
      !publication.teams || typeof publication.teams !== 'object' || Array.isArray(publication.teams)) {
    throw Error('TEAM_MARK_PUBLICATION_INVALID');
  }
  const entries = {};
  const files = new Map();
  const digests = {};
  if (!publication.enabled) return { entries, files, digests };
  for (const [code, pin] of Object.entries(publication.teams)) {
    if (!/^[A-Z]{3}$/.test(code)) throw Error('TEAM_MARK_CODE_INVALID: ' + code);
    const slot = reg.teamLogos.entries[code];
    const version = slot?.versions.find(v => v.id === slot.activeVersion);
    const name = code.toLowerCase() + '.png';
    const source = 'https://github.com/mikemm5216/' + publication.sourceRevision.replace('@','/blob/') + '/frontend/public/logos/nba/' + name;
    if (!version || version.id !== 'normalized-80-v1' || version.status !== 'ACTIVE' || version.darkFile ||
        version.width !== 80 || version.height !== 80 || version.format !== 'png' || version.rights.status !== 'UNVERIFIED' ||
        version.content.containsPerson || !version.content.kinds.includes('team-logo') || version.content.kinds.includes('athlete') ||
        version.file !== 'assets/teams/normalized/nba/' + name || version.normalization.sourceFile !== 'assets/teams/nba/' + name ||
        version.sha256 !== pin.imageSha256 || version.normalization.sourceSha256 !== pin.sourceSha256 ||
        version.rights.source !== source) {
      throw Error('TEAM_MARK_PIN_MISMATCH: ' + code);
    }
    const bytes = read(version.file);
    if (hash(bytes) !== pin.imageSha256 || hash(read(version.normalization.sourceFile)) !== pin.sourceSha256 ||
        bytes.subarray(0, 8).toString('hex') !== '89504e470d0a1a0a' || bytes.readUInt32BE(16) !== 80 || bytes.readUInt32BE(20) !== 80) {
      throw Error('TEAM_MARK_BYTES_MISMATCH: ' + code);
    }
    const file = 'assets/marks/nba/' + name;
    const id = 'editorial-identification-v1';
    files.set(file, bytes);
    digests[code] = pin.imageSha256;
    entries[code] = { activeVersion: id, versions: [{
      id, status: 'ACTIVE', file, format: 'png', width: 80, height: 80, sha256: pin.imageSha256,
      content: { kinds: ['team-logo'], containsLogo: true, containsPerson: false },
      rights: { status: 'UNVERIFIED' }, provenance: { publication: publication.schema }
    }] };
  }
  return { entries, files, digests };
}

function cleanRegistry(reg, publication) {
  const assets = new Set();
  const cleaned = JSON.parse(JSON.stringify(reg));
  for (const [key,slot] of Object.entries(reg.slots || {})) cleaned.slots[key] = cleanSlot(slot, true, assets);
  for (const [key,slot] of Object.entries(reg.logos || {})) cleaned.logos[key] = cleanSlot(slot, false, assets);
  const marks = publicTeamMarks(reg, publication);
  cleaned.teamLogos.entries = marks.entries;
  cleaned.teamLogos.editorialPublication = { scope: publication.scope, digests: marks.digests };
  cleaned.teamLogos.note = 'Only the roster in the reviewed editorial identification publication can display.';
  // The public registry must not expose founder-owned Drive/source URLs.
  stripPrivateSourceLinks(cleaned);
  const files = [...assets].sort();
  for (const rel of files) {
    if (!/^assets\/(art|brand|characters)\/[a-zA-Z0-9._-]+\.(webp|png|svg)$/.test(rel))
      throw Error('ASSET_NOT_ALLOWLISTED: '+rel);
    read(rel); // fail before writing any stage file if a selected asset is absent
  }
  return { cleaned, files, teamMarkFiles: marks.files };
}
// Fetched from Vercel at runtime, never shipped in the artifact or its manifest.
const VERCEL_ANALYTICS_SCRIPT = '_vercel/insights/script.js';
function publicHtml(bytes, brandIcon) {
  let html = bytes.toString('utf8');
  html = html.replace(/<script\s+src="js\/fixtures\/[^"]+"><\/script>\s*/g, '');
  if (/js\/fixtures\//.test(html) || /owner-edition\.js/.test(html)) throw Error('UNSAFE_HTML_SCRIPT');
  const anchor = '<script src="js/assets/loader.js"></script>';
  if (html.split(anchor).length !== 2) throw Error('PRODUCTION_CONFIG_ANCHOR_MISSING');
  if (!html.includes('<html lang="zh-Hant"')) throw Error('HTML_LANGUAGE_BASE_NOT_FOUND');
  html = html.replace('<html lang="zh-Hant"', '<html lang="en"');
  // Vercel Web Analytics (basic, cookieless; Founder decision 2026-11-24/25, Hobby plan).
  // Served by Vercel at /_vercel/insights/script.js; the shells sit at the site root,
  // so the relative form passes the strict dependency gate unchanged. Production only.
  const bodyEnd = '</body>';
  if (html.split(bodyEnd).length !== 2) throw Error('PUBLIC_HTML_BODY_END_MISSING');
  if (brandIcon) {
    const icon = '<link rel="icon" href="assets/brand/mosport-mark.svg">';
    if (html.split(icon).length !== 2) throw Error('PUBLIC_BRAND_ICON_ANCHOR_MISSING');
    html = html.replace(icon, '<link rel="icon" href="' + brandIcon + '">');
  }
  html = html.replace(bodyEnd, '<script src="' + VERCEL_ANALYTICS_SCRIPT + '"></script>\n' + bodyEnd);
  return html.replace(anchor, '<script src="js/production-config.js"></script>\n' + anchor);
}

function dailyGate() {
  const files = [];
  const index = JSON.parse(read('data/daily/index.json'));
  if (index.schema !== 'mosport-media/daily-index@1' || !Array.isArray(index.days) ||
      (index.latest == null && index.days.length !== 0) ||
      (index.latest != null && (typeof index.latest !== 'string' || !index.days.includes(index.latest))))
    throw Error('DAILY_INDEX_INVALID');
  const unique = new Set(index.days);
  if (unique.size !== index.days.length) throw Error('DAILY_INDEX_DUPLICATE');
  files.push('data/daily/index.json');
  const dayRe = /^\d{4}-\d{2}-\d{2}$/;
  for (const day of index.days) {
    if (!dayRe.test(day)) throw Error('DAILY_DAY_INVALID: ' + day);
    const rel = 'data/daily/' + day + '.json';
    const report = JSON.parse(read(rel));
    if (report.schema !== 'mosport-media/daily-report@1' || report.leagueDay !== day ||
        report.skip === true || !Array.isArray(report.finals) || !report.finals.length ||
        !report.copy || !report.card)
      throw Error('DAILY_REPORT_INVALID: ' + day);
    if (!report.finals.every(g => String(g.receiptRef || '').startsWith('MAG-AUTO-')))
      throw Error('DAILY_REPORT_NOT_MAG_AUTO: ' + day);
    const pins = require(path.join(sourceRoot, 'js/data/result-pins.js'));
    const C = require(path.join(sourceRoot, 'js/contracts/contracts.js'));
    const now = report.generatedAt || new Date().toISOString();
    for (const g of report.finals) {
      const resultPath = 'data/results/' + g.nbaGameId + '.json';
      const schedulePath = 'data/schedules/' + g.nbaGameId + '.json';
      let result, schedule;
      try { result = JSON.parse(read(resultPath)); } catch { throw Error('DAILY_RESULT_MISSING: ' + g.nbaGameId); }
      try { schedule = JSON.parse(read(schedulePath)); } catch { throw Error('DAILY_SCHEDULE_MISSING: ' + g.nbaGameId); }
      const pin = pins[g.nbaGameId];
      if (!pin) throw Error('DAILY_PIN_MISSING: ' + g.nbaGameId);
      const errors = C.validateGameResult(result, schedule, pin, now);
      if (errors.length) throw Error('DAILY_RESULT_INVALID: ' + g.nbaGameId + ':' + errors[0].code);
      if (!String(result.receiptRef || '').startsWith('MAG-AUTO-'))
        throw Error('DAILY_RESULT_NOT_MAG_AUTO: ' + g.nbaGameId);
      if (result.receiptRef !== g.receiptRef) throw Error('DAILY_RECEIPT_MISMATCH: ' + g.nbaGameId);
      if (result.nbaGameId !== g.nbaGameId || result.away !== g.away || result.home !== g.home)
        throw Error('DAILY_TEAMS_MISMATCH: ' + g.nbaGameId);
      if (result.awayScore !== g.awayScore || result.homeScore !== g.homeScore)
        throw Error('DAILY_SCORE_MISMATCH: ' + g.nbaGameId);
      if (result.officialUrl !== g.officialUrl) throw Error('DAILY_URL_MISMATCH: ' + g.nbaGameId);
    }
    const Report = require(path.join(__dirname, 'nba-daily-report.js'));
    Report.useSiteRoot(sourceRoot);
    // The frozen slate must still be the repository's slate for that day. The only tolerated difference is a game
    // frozen from the season catalogue that has since received its pregame observation (Report.slateDrift).
    if (Report.slateDrift(report.slate, Report.tonightSlate(report.slateDay)))
      throw Error('DAILY_SLATE_MISMATCH: ' + day);
    const expectedCopy = Report.buildCopy(report.leagueDay, report.finals, report.slate);
    if (!report.copy || report.copy.threads !== expectedCopy.threads ||
        report.copy.instagram !== expectedCopy.instagram)
      throw Error('DAILY_COPY_MISMATCH: ' + day);
    if (report.copy.x != null && report.copy.x !== expectedCopy.x)
      throw Error('DAILY_COPY_X_MISMATCH: ' + day);
    files.push(rel);
    const cardRel = report.card.file;
    if (cardRel !== 'data/daily/' + day + '-ig.jpg') throw Error('DAILY_CARD_PATH: ' + day);
    const bytes = read(cardRel);
    if (hash(bytes) !== report.card.sha256) throw Error('DAILY_CARD_HASH: ' + day);
    if (bytes[0] !== 0xFF || bytes[1] !== 0xD8 || bytes[2] !== 0xFF)
      throw Error('DAILY_CARD_NOT_JPEG: ' + day);
    if (report.card.width !== 1080 || report.card.height !== 1350 || report.card.format !== 'jpeg')
      throw Error('DAILY_CARD_META: ' + day);
    files.push(cardRel);
  }
  const dir = path.join(sourceRoot, 'data/daily');
  for (const name of fs.readdirSync(dir)) {
    if (name === 'index.json') continue;
    const m = /^(\d{4}-\d{2}-\d{2})(\.json|-ig\.jpg)$/.exec(name);
    if (!m) throw Error('DAILY_STRAY_FILE: ' + name);
    if (!unique.has(m[1])) throw Error('DAILY_FILE_NOT_INDEXED: ' + name);
  }
  return files;
}

/* zh-TW social columns (docs/contracts/DAILY_SOCIAL_V1.md). Optional per indexed daily day: a day without
   data/social/<day>.json simply publishes none. A present file must satisfy mosport-media/daily-social@1, name
   the exact bytes of its daily JSON, carry the texts the generator produces from those bytes, and point at
   JPEGs whose hash and size match. Anything else in data/social stops the build. */
function socialGate(dailyDays, from = sourceRoot, slateFor = null) {
  const read = rel => {
    if (!/^[a-zA-Z0-9._/-]+$/.test(rel) || rel.split('/').includes('..')) throw Error('INVALID_SOURCE_PATH');
    const p = path.join(from, rel);
    if (!fs.statSync(p).isFile() || fs.lstatSync(p).isSymbolicLink()) throw Error('NOT_REGULAR_SOURCE: ' + rel);
    return fs.readFileSync(p);
  };
  const dir = path.join(from, 'data/social');
  if (!fs.existsSync(dir)) return [];
  const Social = require(path.join(__dirname, 'daily-social-columns.js'));
  const { jpegSize } = require(path.join(__dirname, 'render-daily-card.js'));
  const files = [];
  const expected = new Set();
  for (const name of fs.readdirSync(dir).sort()) {
    if (name === 'README.md') continue;
    const m = /^(\d{4}-\d{2}-\d{2})\.json$/.exec(name);
    if (!m) continue;
    const day = m[1];
    const rel = Social.socialRel(day);
    let doc;
    try { doc = JSON.parse(read(rel).toString('utf8')); } catch { throw Error('SOCIAL_JSON_INVALID: ' + day); }
    let errors;
    if (doc && doc.source && doc.source.kind === Social.KIND_SCHEDULE) {
      // 今日賽程 only, built from the verified official schedule because no daily report exists for this ET day.
      // Once that day's daily report is published the file must be rebuilt from it (both columns).
      if (dailyDays.has(day)) throw Error('SOCIAL_SCHEDULE_ONLY_BUT_DAILY_EXISTS: ' + day);
      const slate = (slateFor || require(path.join(__dirname, 'nba-daily-report.js')).tonightSlate)(doc.source.slateDay);
      errors = Social.checkAgainstSchedule(doc, slate);
    } else {
      if (!dailyDays.has(day)) throw Error('SOCIAL_DAY_NOT_INDEXED: ' + day);
      errors = Social.checkAgainstSource(doc, read('data/daily/' + day + '.json'));
    }
    if (errors.length) throw Error('SOCIAL_INVALID: ' + day + ':' + errors.join(','));
    files.push(rel);
    expected.add(name);
    for (const c of Object.values(doc.columns)) {
      const bytes = read(c.image.file);
      if (hash(bytes) !== c.image.sha256) throw Error('SOCIAL_IMAGE_HASH: ' + c.image.file);
      if (bytes[0] !== 0xFF || bytes[1] !== 0xD8 || bytes[2] !== 0xFF) throw Error('SOCIAL_IMAGE_NOT_JPEG: ' + c.image.file);
      const [w, h] = jpegSize(bytes);
      if (w !== c.image.width || h !== c.image.height) throw Error('SOCIAL_IMAGE_SIZE: ' + c.image.file);
      files.push(c.image.file);
      expected.add(path.basename(c.image.file));
    }
  }
  for (const name of fs.readdirSync(dir)) {
    if (name !== 'README.md' && !expected.has(name)) throw Error('SOCIAL_STRAY_FILE: ' + name);
  }
  return files;
}

function officialGate(catalog, teams) {
  const C = require(path.join(sourceRoot, 'js/contracts/contracts.js'));
  // A saved per-game file must be a pregame observation valid exactly until tip-off, never a season row.
  const isPerGamePregame = entry => entry.schema === C.SCHEMAS.schedule && entry.game.status === 'SCHEDULED' &&
    C.parseInstant(entry.source.observedAt) < C.parseInstant(entry.game.tipoff) &&
    C.parseInstant(entry.validUntil) === C.parseInstant(entry.game.tipoff);
  const pins = require(path.join(sourceRoot, 'js/data/result-pins.js'));
  const schedule = JSON.parse(read(`data/schedules/${GAME_ID}.json`));
  const result = JSON.parse(read(`data/results/${GAME_ID}.json`));
  const now = new Date().toISOString();
  if (C.validateSchedule(schedule, { now }).length) throw Error('OFFICIAL_SCHEDULE_REJECTED');
  if (!isPerGamePregame(schedule)) throw Error('NOT_A_PER_GAME_PREGAME_SCHEDULE: ' + GAME_ID);
  if (C.validateGameResult(result, schedule, pins[GAME_ID], now).length) throw Error('OFFICIAL_FINAL_REJECTED');
  if (schedule.contextSnapshot != null) throw Error('PRIVATE_SNAPSHOT_MUST_NOT_SHIP');
  if (result.receiptRef !== 'NBA-0022600051-R1' || result.awayScore !== 104 || result.homeScore !== 106)
    throw Error('UNEXPECTED_RESULT_RELEASE');
  function navigationEntry(entry) {
    const { gameId: id, away, home, tipoff } = entry.game;
    return { id, away, home, tipoff, availableAt: entry.source.observedAt };
  }
  const editions = [navigationEntry(schedule)];
  const verifiedFinals = new Map([[GAME_ID, result]]);
  const files = [];
  for (const id of FOLLOW_UP_GAME_IDS) {
    const schedulePath = `data/schedules/${id}.json`;
    const resultPath = `data/results/${id}.json`;
    const hasSchedule = !!fs.lstatSync(path.join(sourceRoot, schedulePath), { throwIfNoEntry: false });
    const hasResult = !!fs.lstatSync(path.join(sourceRoot, resultPath), { throwIfNoEntry: false });
    const hasPin = Object.prototype.hasOwnProperty.call(pins, id);
    if (!hasSchedule) {
      if (hasResult || hasPin) throw Error('OFFICIAL_SCHEDULE_MISSING: ' + id);
      continue;
    }
    const entry = JSON.parse(read(schedulePath));
    if (C.validateSchedule(entry, { now }).length || entry.game.gameId !== id)
      throw Error('OFFICIAL_SCHEDULE_REJECTED: ' + id);
    if (!isPerGamePregame(entry)) throw Error('NOT_A_PER_GAME_PREGAME_SCHEDULE: ' + id);
    if (entry.contextSnapshot != null) throw Error('PRIVATE_SNAPSHOT_MUST_NOT_SHIP: ' + id);
    if (entry.editorial != null || entry.source.rightsStatus !== 'LINK_ONLY' ||
        Object.keys(entry).some(key => !['schema', 'mode', 'validUntil', 'game', 'source', 'editorial', 'contextSnapshot', 'provenance'].includes(key)) ||
        Object.keys(entry.game).some(key => !['gameId', 'away', 'home', 'status', 'tipoff'].includes(key)) ||
        Object.keys(entry.source).some(key => !['schema', 'id', 'kind', 'originalUrl', 'publisher', 'observedAt', 'rightsStatus', 'accessMethod', 'contentFingerprint', 'language', 'verificationState', 'demo'].includes(key)))
      throw Error('NON_PUBLIC_SCHEDULE_FIELDS: ' + id);
    files.push(schedulePath);
    editions.push(navigationEntry(entry));
    if (!hasResult && !hasPin) continue;
    if (!hasResult) throw Error('OFFICIAL_FINAL_MISSING: ' + id);
    const final = JSON.parse(read(resultPath));
    if (C.validateGameResult(final, entry, pins[id], now).length)
      throw Error('OFFICIAL_FINAL_REJECTED: ' + id);
    verifiedFinals.set(id, final);
    files.push(resultPath);
  }
  // Only the Founder-authorized historical slate can pair a final with a season entry.
  const season = compileSeason(catalog, editions, teams, now);
  const leagueDay = new Intl.DateTimeFormat('en-CA', { timeZone: 'America/New_York' });
  const resultIds = fs.readdirSync(path.join(sourceRoot, 'data/results'))
    .map(name => /^(\d{10})\.json$/.exec(name)).filter(Boolean).map(m => m[1]);
  for (const id of new Set([...Object.keys(pins), ...resultIds])) {
    if (verifiedFinals.has(id)) continue;
    const scheduleBytes = season.files.get(`data/schedules/${id}.json`);
    if (!scheduleBytes) throw Error('OFFICIAL_SCHEDULE_MISSING: ' + id);
    const entry = JSON.parse(scheduleBytes);
    if (!['2026-11-27', '2026-11-28'].includes(leagueDay.format(new Date(entry.game.tipoff))))
      throw Error('OFFICIAL_SCHEDULE_MISSING: ' + id);
    const resultPath = `data/results/${id}.json`;
    const final = JSON.parse(read(resultPath));
    if (!final.confirmations?.nba?.url || !final.confirmations?.espn?.url ||
        C.validateGameResult(final, entry, pins[id], now).length)
      throw Error('OFFICIAL_FINAL_REJECTED: ' + id);
    verifiedFinals.set(id, final);
    files.push(resultPath);
  }
  const gameBoxes = JSON.parse(read('data/nba-game-boxes.json'));
  if (!gameBoxes || typeof gameBoxes !== 'object' || Array.isArray(gameBoxes)) throw Error('NBA_GAME_BOX_INDEX_INVALID');
  for (const [id, box] of Object.entries(gameBoxes)) {
    if (C.validateGameBox(box, verifiedFinals.get(id), now).length) throw Error('NBA_GAME_BOX_REJECTED: ' + id);
  }
  for (const [id, final] of verifiedFinals) {
    if (final.receiptRef.startsWith('MAG-AUTO-') && !Object.hasOwn(gameBoxes, id))
      throw Error('NBA_GAME_BOX_MISSING: ' + id);
  }
  validateStandings(JSON.parse(read(STANDINGS_FILE)), teams, now);
  return { files, editions, gameBoxes, season, verifiedFinals };
}

/* Public analysis (mosport-b/public-analysis@1): REBUILD, never copy (controller design decision after
   Codex re-review 3 BLOCK 7255181136 / WORLD 7255181764). The input file supplies only its game id and, when
   present, the frozen pregame block whose digest equals the committed pregame pin (js/data/result-pins.js
   pregamePins, DATA's pregameDigest). Everything published is re-emitted from fixed code and verified records:
   - envelope: from the released schedule (teams, tip-off) and fixed constants;
   - pregame: re-emitted field by field from a whitelist of the pinned block (unknown fields dropped); the
     research pick is recomputed (Season Record v1); every source is rebuilt by the fixed builder in
     js/data/public-analysis.js from its kind and the game (a recorded URL the builder would not produce
     withholds the file); sentences are re-rendered by DATA's renderPregameSentences;
   - postgame: receipt, sources, facts and predictionCheck from the verified result, the official box and
     DATA's postgameFacts; sentences from renderPostgameSentences; generatedAt from the verified sources;
   - the canonical hash of the rebuilt object must equal the input's, or the file is withheld whole.
   Codex re-review 4 BLOCK 7255780997 / WORLD re-check 3 7255783681:
   - the public manifest carries only fixed reason codes (PUBLIC_REASONS); diff paths, input keys, values
     and odd file names go to the local build log (stderr) only;
   - pin presence mirrors DATA's checkPregamePins: a committed pin with pregame null is PREGAME_PIN_MISSING,
     a non-matching pregame is PREGAME_NOT_PINNED (digest by DATA's exported pregameDigest);
   - postgame.generatedAt is never taken from the input: the input value must be a valid instant, and the
     published value is the latest observedAt of the rebuilt verified sources (rendered as "Data observed").
   The rebuilt object (not the input bytes) is what ships. The owner edition is never read here. */
/* Late publications (site/data/late-publications.json): the one explicit path for a pregame page that was captured
 * before tip-off but could only be published after it. It is a register of single Founder exceptions, not a mode of
 * the pregame flow: nba-daily-results.js still refuses to capture or write anything once a game is within its
 * margin of tip-off. An entry adds nothing to the page except a note saying when it was captured and that it was
 * published late. Every entry must be backed by the files it names, or the build is blocked:
 *   the saved schedule is byte for byte the captured one (sha256) and was observed at `observedAt`;
 *   the pregame block is the pinned one (pregameDigest == the pregame pin) and was frozen at `capturedAt`;
 *   observedAt <= capturedAt < tipoffAt < backfilledAt, and the game has no result older than its tip-off;
 *   the note is the fixed sentence with the Taipei time of `observedAt`. */
const LATE_SCHEMA = 'mosport-b/late-publication@1';
const LATE_NOTE = /^Note: published after tip-off because of a pipeline delay\. This pregame page was captured before tip-off, at (\d\d:\d\d) Taipei on ([A-Z][a-z]{2} \d{1,2})\.$/;
function taipeiStamp(iso) {
  const parts = Object.fromEntries(new Intl.DateTimeFormat('en-US', { timeZone: 'Asia/Taipei', month: 'short', day: 'numeric',
    hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).formatToParts(new Date(iso)).map(p => [p.type, p.value]));
  return { time: parts.hour + ':' + parts.minute, day: parts.month + ' ' + parts.day };
}
function latePublications(siteRoot = sourceRoot, pregamePins = loadPregamePins()) {
  const file = path.join(siteRoot, 'data/late-publications.json');
  if (!fs.existsSync(file)) return {};
  const fail = (id, reason) => { throw Error('LATE_PUBLICATION_INVALID: ' + id + ' ' + reason); };
  let doc;
  try { doc = JSON.parse(fs.readFileSync(file, 'utf8')); } catch { fail('-', 'JSON'); }
  if (!doc || doc.schema !== LATE_SCHEMA || !doc.games || typeof doc.games !== 'object' || Array.isArray(doc.games)) fail('-', 'SHAPE');
  const iso = value => typeof value === 'string' && /^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(\.\d{3})?Z$/.test(value) && !Number.isNaN(Date.parse(value));
  const notes = {};
  for (const [id, entry] of Object.entries(doc.games)) {
    if (!/^00226\d{5}$/.test(id) || !entry || typeof entry !== 'object') fail(id, 'SHAPE');
    for (const key of ['tipoffAt', 'observedAt', 'capturedAt', 'backfilledAt']) if (!iso(entry[key])) fail(id, 'TIME ' + key);
    const [observed, captured, tipoff, backfilled] = ['observedAt', 'capturedAt', 'tipoffAt', 'backfilledAt'].map(key => Date.parse(entry[key]));
    if (!(observed <= captured && captured < tipoff)) fail(id, 'NOT_CAPTURED_BEFORE_TIPOFF');
    if (!(tipoff < backfilled)) fail(id, 'NOT_LATE');
    if (entry.reason !== 'PIPELINE_DELAY' || typeof entry.authority !== 'string' || !entry.authority.trim()) fail(id, 'AUTHORITY');
    const scheduleFile = path.join(siteRoot, 'data/schedules', id + '.json'), analysisFile = path.join(siteRoot, 'data/analysis', id + '.json');
    if (!fs.existsSync(scheduleFile) || !fs.existsSync(analysisFile)) fail(id, 'FILES_MISSING');
    const scheduleBytes = fs.readFileSync(scheduleFile);
    if (crypto.createHash('sha256').update(scheduleBytes).digest('hex') !== entry.scheduleSha256) fail(id, 'SCHEDULE_NOT_THE_CAPTURED_ONE');
    const schedule = JSON.parse(scheduleBytes), analysis = JSON.parse(fs.readFileSync(analysisFile, 'utf8'));
    if (schedule.game?.gameId !== id || schedule.game.tipoff !== entry.tipoffAt || schedule.source?.observedAt !== entry.observedAt) fail(id, 'SCHEDULE_MISMATCH');
    if (analysis.nbaGameId !== id || analysis.tipoffAt !== entry.tipoffAt || analysis.pregame?.frozenAt !== entry.capturedAt ||
        (analysis.pregame.researchPrediction && analysis.pregame.researchPrediction.lockedAt !== entry.capturedAt)) fail(id, 'ANALYSIS_MISMATCH');
    let digest = null;
    try { digest = require('./nba-daily-results.js').pregameDigest(analysis); } catch { /* not pinnable */ }
    if (!digest || digest !== entry.pregameDigest || pregamePins[id] !== entry.pregameDigest) fail(id, 'PREGAME_NOT_THE_PINNED_ONE');
    const note = entry.note && Object.keys(entry.note).join() === 'en' ? LATE_NOTE.exec(entry.note.en) : null;
    const stamp = taipeiStamp(entry.observedAt);
    if (!note || note[1] !== stamp.time || note[2] !== stamp.day) fail(id, 'NOTE');
    notes[id] = entry.note.en;
  }
  return notes;
}

function loadPregamePins() {
  const vm = require('node:vm');
  const sandbox = { window: {} };
  vm.runInNewContext(fs.readFileSync(path.join(sourceRoot, 'js/data/result-pins.js'), 'utf8'), sandbox, { timeout: 1000 });
  return { ...(sandbox.window.MOSPORT_PREGAME_PINS || {}) };
}
const PUBLIC_REASONS = new Set(['NOT_AN_ANALYSIS_FILE', 'NOT_REGULAR_FILE', 'JSON', 'SHAPE', 'EDITORIAL_NOT_PUBLIC',
  'GAME_MISMATCH', 'PREGAME_NOT_PINNED', 'PREGAME_PIN_MISSING', 'FINAL_OR_BOX_MISSING', 'SOURCE_URL_NOT_BUILT', 'NOT_REBUILDABLE',
  'AUTHORITY', 'EMPTY', 'GAME_ID', 'NO_CLOCK', 'ORIGIN', 'SCHEMA', 'TEAMS', 'TIPOFF',
  'POSTGAME_CHECK', 'POSTGAME_CHECK_BASELINE', 'POSTGAME_CHECK_WITHOUT_PREDICTION', 'POSTGAME_DIFFERENTIALS', 'POSTGAME_FACTS',
  'POSTGAME_FINAL', 'POSTGAME_FROM_THE_FUTURE', 'POSTGAME_LEAD', 'POSTGAME_QUARTER', 'POSTGAME_RECEIPT', 'POSTGAME_SENTENCE',
  'POSTGAME_SHAPE', 'POSTGAME_SOURCES', 'POSTGAME_TIME', 'PREGAME_FACTS', 'PREGAME_FROM_THE_FUTURE', 'PREGAME_NOT_BEFORE_TIPOFF',
  'PREGAME_PREDICTION', 'PREGAME_SENTENCE', 'PREGAME_SHAPE', 'PREGAME_SOURCES', 'PREGAME_TIME', 'PREGAME_VENUE']);
const publicReason = code => (PUBLIC_REASONS.has(code) ? code : 'NOT_PUBLISHABLE');
function firstDifference(a, b, at = '') {
  if (Object.is(a, b)) return null;
  if (!a || !b || typeof a !== 'object' || typeof b !== 'object' || Array.isArray(a) !== Array.isArray(b)) return at || '(root)';
  for (const k of new Set([...Object.keys(a), ...Object.keys(b)])) {
    const d = firstDifference(a[k], b[k], at ? at + '.' + k : k);
    if (d) return d;
  }
  return null;
}
function rebuildAnalysis(raw, game, { final, box, pin, catalog, verifiedFinals }) {
  const PA = require(path.join(sourceRoot, 'js/data/public-analysis.js'));
  const C = require(path.join(sourceRoot, 'js/contracts/contracts.js'));
  const T = require('./nba-analysis.js');
  const fail = reason => ({ reason });
  const env = { schema: PA.SCHEMA, nbaGameId: game.id, away: game.away, home: game.home, tipoffAt: game.tipoff,
    origin: 'TEMPLATE_V1', authority: PA.AUTHORITY, pregame: null, postgame: null };
  const g = { nbaGameId: game.id, away: game.away, home: game.home, tipoffAt: game.tipoff };
  const prior = ['away', 'home'].map(side => T.previousScheduledGame({ tipoff: game.tipoff }, game[side], catalog.games)).filter(Boolean);
  const ctx = {
    scheduleUrls: catalog.sources.map(x => x.url),
    priorFinalUrls: prior.map(row => verifiedFinals.get(row[0])).filter(Boolean).flatMap(f => [f.confirmations && f.confirmations.nba && f.confirmations.nba.url, f.officialUrl].filter(Boolean))
  };
  const src = s => {
    const url = s && typeof s === 'object' ? PA.builtUrl(s, g, ctx) : null;
    if (!url) throw Object.assign(Error('SOURCE_URL_NOT_BUILT'), { code: 'SOURCE_URL_NOT_BUILT' });
    return { label: s.label, url, observedAt: String(s.observedAt) };
  };
  const int = v => Number.isSafeInteger(v) && v >= 0;
  const wl = r => (r && int(r.wins) && int(r.losses) ? { wins: r.wins, losses: r.losses } : undefined);
  function teamFacts(f) {
    const o = {};
    if (!f || typeof f !== 'object') return o;
    for (const k of ['wins', 'losses', 'confRank', 'restDays']) if (int(f[k])) o[k] = f[k];
    if (typeof f.gamesBack === 'number' && Number.isFinite(f.gamesBack)) o.gamesBack = f.gamesBack;
    if (f.conference === 'East' || f.conference === 'West') o.conference = f.conference;
    if (f.streak && (f.streak.type === 'W' || f.streak.type === 'L') && int(f.streak.count)) o.streak = { type: f.streak.type, count: f.streak.count };
    for (const k of ['lastTen', 'homeRecord', 'roadRecord']) if (wl(f[k])) o[k] = wl(f[k]);
    if (typeof f.backToBack === 'boolean') o.backToBack = f.backToBack;
    return o;
  }
  try {
    // DATA's pin invariant (scripts/nba-daily-results.js checkPregamePins): a pinned game cannot drop its pregame.
    if (raw.pregame === null && pin) return fail('PREGAME_PIN_MISSING');
    if (raw.pregame !== null) {
      let digest = null;
      try { digest = require('./nba-daily-results.js').pregameDigest(raw); } catch { /* not pinnable */ }
      if (!pin || pin !== digest) return fail('PREGAME_NOT_PINNED');
      const P = raw.pregame;
      const facts = { away: teamFacts(P.facts && P.facts.away), home: teamFacts(P.facts && P.facts.home) };
      if (P.facts && P.facts.venue && typeof P.facts.venue.name === 'string' && typeof P.facts.venue.city === 'string')
        facts.venue = { name: P.facts.venue.name, city: P.facts.venue.city };
      let prediction = null;
      const R = P.researchPrediction;
      if (R) {
        const inputs = { away: R.inputs && R.inputs.away === null ? null : wl(R.inputs && R.inputs.away) || null,
          home: R.inputs && R.inputs.home === null ? null : wl(R.inputs && R.inputs.home) || null };
        const pick = R.abstainReason === 'SOURCE_CONFLICT' ? { pick: null, reason: 'SOURCE_CONFLICT' } : PA.seasonRecordPick(inputs.away, inputs.home, g);
        prediction = { label: { en: 'Research prediction', zh: '研究預測' }, rule: 'season-record@1', pick: pick.pick, abstainReason: pick.reason, inputs,
          baseline: { rule: 'home-court@1', pick: R.baseline && R.baseline.pick === game.home ? game.home : null },
          lockedAt: String(R.lockedAt), evidence: src(R.evidence) };
      }
      const block = { frozenAt: String(P.frozenAt), sources: (Array.isArray(P.sources) ? P.sources : []).map(src), facts, researchPrediction: prediction };
      env.pregame = { ...block, sentences: T.renderPregameSentences({ ...block, away: game.away, home: game.home }) };
    }
    if (raw.postgame !== null) {
      if (!final || !box) return fail('FINAL_OR_BOX_MISSING');
      const boxSrc = { label: 'NBA box score', url: box.officialUrl, observedAt: box.observedAt };
      const sources = [src(boxSrc)];
      const espn = final.confirmations && final.confirmations.espn;
      if (espn && espn.url) sources.push(src({ label: 'ESPN scoreboard', url: espn.url, observedAt: espn.observedAt }));
      // The input's generatedAt is never published; it only has to be a valid instant after tip-off.
      const given = raw.postgame && typeof raw.postgame.generatedAt === 'string' ? Date.parse(raw.postgame.generatedAt) : NaN;
      const iso = Number.isFinite(given) && /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d{3})?Z$/.test(raw.postgame.generatedAt);
      if (!iso || new Date(given).toISOString().slice(0, 19) !== raw.postgame.generatedAt.slice(0, 19) || !(given > Date.parse(game.tipoff)))
        return fail('POSTGAME_TIME');
      const observed = new Date(Math.max(...sources.map(s => Date.parse(s.observedAt)))).toISOString();
      const block = { generatedAt: observed, receiptRef: final.receiptRef, sources,
        ...T.postgameFacts(box, final, env.pregame) };
      env.postgame = { ...block, sentences: T.renderPostgameSentences({ ...block, away: game.away, home: game.home }) };
    }
  } catch (e) { return fail(e.code || 'NOT_REBUILDABLE'); }
  const given = JSON.parse(C.canonical(raw));
  if (given.postgame && env.postgame) given.postgame.generatedAt = env.postgame.generatedAt; // replaced, never compared
  const diff = firstDifference(JSON.parse(C.canonical(env)), given);
  if (diff) return { reason: 'NOT_REBUILDABLE', detail: diff }; // detail stays in the local build log
  return { doc: env };
}
function analysisGate(games, verifiedFinals, teams, now, dir, gameBoxes = {}, { pregamePins = loadPregamePins(), catalog, log = null, lateNotes = {} } = {}) {
  const PA = require(path.join(sourceRoot, 'js/data/public-analysis.js'));
  catalog = catalog || JSON.parse(read('data/nba-season-2026-27.json'));
  const files = new Map(), index = {}, withheld = {};
  if (!fs.existsSync(dir)) return { files, index, withheld };
  const opts = { now, isTeam: code => teams.has(code) };
  let other = 0;
  for (const name of fs.readdirSync(dir).sort()) {
    const m = /^(\d{10})\.json$/.exec(name);
    // An arbitrary file name is input text: it never reaches the public manifest.
    if (!m) { withheld['other-file-' + (++other)] = 'NOT_AN_ANALYSIS_FILE'; continue; }
    const id = m[1], p = path.join(dir, name);
    const stat = fs.lstatSync(p);
    if (!stat.isFile() || stat.isSymbolicLink() || stat.size > 256 * 1024) { withheld[name] = 'NOT_REGULAR_FILE'; continue; }
    let raw;
    try { raw = JSON.parse(fs.readFileSync(p, 'utf8')); } catch { withheld[name] = 'JSON'; continue; }
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) { withheld[name] = 'SHAPE'; continue; }
    if (raw.origin === 'EDITORIAL') { withheld[name] = 'EDITORIAL_NOT_PUBLIC'; continue; }
    const game = games.get(id);
    if (raw.nbaGameId !== id || !game) { withheld[name] = 'GAME_MISMATCH'; continue; }
    if (!('pregame' in raw) || !('postgame' in raw)) { withheld[name] = 'SHAPE'; continue; }
    const out = rebuildAnalysis(raw, game, { final: verifiedFinals.get(id), box: gameBoxes[id], pin: pregamePins[id], catalog, verifiedFinals });
    if (!out.doc) {
      withheld[name] = publicReason(out.reason);
      if (out.detail && log) log('public analysis ' + name + ' withheld ' + out.reason + ' at ' + JSON.stringify(out.detail));
      continue;
    }
    // The rebuilt object must also pass every public check (timing, wording, links).
    const v = PA.validate(out.doc, opts);
    const problems = [...v.envelope, ...v.pregame, ...v.postgame];
    if (problems.length) { withheld[name] = publicReason(problems[0].code); continue; }
    files.set('data/analysis/' + name, Buffer.from(JSON.stringify(out.doc, null, 2) + '\n'));
    const { pregame, postgame } = out.doc;
    const prediction = pregame?.researchPrediction;
    const listLines = block => block.sentences.map(({ id, en, zh }) => ({ id, en, zh }));
    index[id] = {
      pregame: pregame !== null,
      postgame: postgame !== null,
      ...(prediction?.pick ? { pick: prediction.pick } : {}),
      ...(prediction?.abstainReason ? { abstained: true } : {}),
      ...(pregame?.sentences.length ? { pregameLines: listLines(pregame) } : {}),
      ...(postgame ? { checkStatus: postgame.predictionCheck.status } : {}),
      ...(postgame?.sentences.length ? { postgameLines: listLines(postgame) } : {}),
      ...(pregame !== null && lateNotes[id] ? { lateNote: lateNotes[id] } : {})
    };
  }
  return { files, index, withheld };
}
/* EDITORIAL originals (mosport-b/public-editorial@1): a file ships only when its game is released, it has an
   entry in site/data/editorial-allowlist.json (the one place: approval record, source refs, sha256 per
   article), the set of articles equals the entry's set and every article's canonical sha256 matches, and
   js/data/public-analysis.js accepts it (no win probability or percent chance). Otherwise it is withheld whole.
   Text is never edited here. */
/* Public editorial withheld reasons are fixed codes; no article key, input text or rejected file name reaches the manifest. */
const EDITORIAL_REASONS = new Set(['NO_CLOCK', 'EDITORIAL_SHAPE', 'GAME_ID', 'EDITORIAL_PREGAME', 'EDITORIAL_POSTGAME']);
function editorialGate(games, now, dir, allowlistPath) {
  const PA = require(path.join(sourceRoot, 'js/data/public-analysis.js'));
  const C = require(path.join(sourceRoot, 'js/contracts/contracts.js'));
  const files = new Map(), digests = {}, titles = {}, approvalDates = {}, withheld = {};
  let other = 0;
  if (!fs.existsSync(dir)) return { files, digests, titles, approvalDates, withheld };
  const allow = JSON.parse(fs.readFileSync(allowlistPath, 'utf8'));
  if (!allow || allow.schema !== 'mosport-b/editorial-allowlist@1' || !Array.isArray(allow.entries)) throw Error('EDITORIAL_ALLOWLIST_INVALID');
  const entries = new Map();
  for (const e of allow.entries) {
    if (!e || !/^\d{10}$/.test(e.nbaGameId) || entries.has(e.nbaGameId) || !e.approval || !/^https:\/\/github\.com\/mikemm5216\//.test(e.approval.ref || '') ||
        !e.approval.by || !Number.isFinite(Date.parse(e.approval.at)) || !e.articles || typeof e.articles !== 'object' ||
        !Object.values(e.articles).every(d => /^[0-9a-f]{64}$/.test(d))) throw Error('EDITORIAL_ALLOWLIST_ENTRY_INVALID');
    entries.set(e.nbaGameId, e);
  }
  for (const name of fs.readdirSync(dir).sort()) {
    const m = /^(\d{10})\.json$/.exec(name);
    if (!m) { withheld['other-file-' + (++other)] = 'NOT_AN_EDITORIAL_FILE'; continue; }
    const id = m[1], p = path.join(dir, name), stat = fs.lstatSync(p);
    if (!stat.isFile() || stat.isSymbolicLink() || stat.size > 512 * 1024) { withheld[name] = 'NOT_REGULAR_FILE'; continue; }
    let raw;
    try { raw = JSON.parse(fs.readFileSync(p, 'utf8')); } catch { withheld[name] = 'JSON'; continue; }
    const entry = entries.get(id);
    if (!entry) { withheld[name] = 'EDITORIAL_NOT_ALLOWLISTED'; continue; }
    if (!raw || raw.nbaGameId !== id || !games.has(id)) { withheld[name] = 'GAME_MISMATCH'; continue; }
    const problems = PA.validateEditorial(raw, { now });
    if (problems.length) { withheld[name] = EDITORIAL_REASONS.has(problems[0].code) ? problems[0].code : 'EDITORIAL_NOT_PUBLISHABLE'; continue; }
    const list = PA.editorialArticles(raw);
    const expected = Object.keys(entry.articles).sort().join('|'), actual = list.map(([k]) => k).sort().join('|');
    if (expected !== actual) { withheld[name] = 'EDITORIAL_ARTICLE_SET_MISMATCH'; continue; }
    const bad = list.find(([k, a]) => C.sha256(C.canonical(a)) !== entry.articles[k]);
    if (bad) { withheld[name] = 'EDITORIAL_DIGEST_MISMATCH'; continue; }
    // Re-emit from a whitelist (title, paragraphs, preparedAt, desk id) and ship the rebuilt object only if it is
    // canonically identical to the input; no other field, label or link ever comes from the file.
    const art = a => ({ ...(a.id ? { id: a.id } : {}), zh: { title: a.zh.title, body: a.zh.body.slice() }, en: { title: a.en.title, body: a.en.body.slice() },
      ...(a.preparedAt ? { preparedAt: a.preparedAt } : {}) });
    const e = raw.editorial;
    const rebuilt = { schema: PA.EDITORIAL_SCHEMA, nbaGameId: id, editorial: {
      pregame: e.pregame ? { main: art(e.pregame.main), desks: e.pregame.desks.map(art) } : null,
      postgame: e.postgame ? { overall: art(e.postgame.overall), desks: e.postgame.desks.map(art) } : null } };
    if (C.canonical(rebuilt) !== C.canonical(raw)) { withheld[name] = 'EDITORIAL_NOT_REBUILDABLE'; continue; }
    files.set('data/editorial/' + name, Buffer.from(JSON.stringify(rebuilt, null, 2) + '\n'));
    digests[id] = { ...entry.articles };
    approvalDates[id] = new Date(entry.approval.at).toISOString();
    const article = rebuilt.editorial.postgame?.overall || rebuilt.editorial.pregame?.main;
    if (article) titles[id] = { zh: article.zh.title, en: article.en.title };
  }
  return { files, digests, titles, approvalDates, withheld };
}
/* A's research display (mosport-a/research-display@1, Mosport-NBA #198): a file ships only when the allowlist
   (site/data/research-display-allowlist.json) names its game with the canonical sha256 from A's separately
   reviewed delivery record, the file is canonical JSON whose digest equals that pin, its game, teams and tip-off
   equal the released schedule (no alias is converted here), js/data/research-display.js accepts it, and the
   whitelisted re-emit is canonically identical. The public-analysis@1 files, their pregame pins, the daily writer
   and the postgame append are not read or changed by this gate. Nothing is computed or back-filled. */
const RESEARCH_REASONS = new Set(['NO_CLOCK', 'RESEARCH_SHAPE', 'GAME_ID', 'RESEARCH_TEAMS', 'RESEARCH_TIME', 'RESEARCH_FILED_LATE',
  'RESEARCH_FROM_THE_FUTURE', 'RESEARCH_NOT_ELIGIBLE', 'RESEARCH_PREVIEW_ONLY', 'RESEARCH_GAME_MISMATCH', 'RESEARCH_DESK']);
/* preview: the local preview build (build({ researchPreview: true })) reads the separate preview allowlist and also
   accepts A's PREVIEW_ONLY state; the public build never sets it, so a PREVIEW_ONLY file is withheld there. */
function researchGate(games, now, handoffDir, allowlistPath, { preview = false } = {}) {
  const RD = require(path.join(sourceRoot, 'js/data/research-display.js'));
  const C = require(path.join(sourceRoot, 'js/contracts/contracts.js'));
  const files = new Map(), digests = {}, withheld = {};
  if (!fs.existsSync(allowlistPath)) return { files, digests, withheld };
  const allow = JSON.parse(fs.readFileSync(allowlistPath, 'utf8'));
  const schema = preview ? 'mosport-b/research-display-preview-allowlist@1' : 'mosport-b/research-display-allowlist@1';
  if (!allow || allow.schema !== schema || !Array.isArray(allow.entries)) throw Error('RESEARCH_ALLOWLIST_INVALID');
  const seen = new Set();
  for (const e of allow.entries) {
    if (!e || Object.keys(e).sort().join('|') !== 'aCommit|approval|date|nbaGameId|sha256' ||
        !/^\d{10}$/.test(e.nbaGameId) || seen.has(e.nbaGameId) || !/^\d{4}-\d{2}-\d{2}$/.test(e.date) ||
        !/^[0-9a-f]{64}$/.test(e.sha256) || !/^[0-9a-f]{40}$/.test(e.aCommit) || !e.approval || !e.approval.by ||
        !Number.isFinite(Date.parse(e.approval.at)) || !/^https:\/\/github\.com\/mikemm5216\//.test(e.approval.ref || '')) throw Error('RESEARCH_ALLOWLIST_ENTRY_INVALID');
    seen.add(e.nbaGameId);
    const id = e.nbaGameId, name = id + '.json', p = path.join(handoffDir, e.date, id, 'research-display.json');
    let stat;
    try { stat = fs.lstatSync(p); } catch { withheld[name] = 'RESEARCH_FILE_MISSING'; continue; }
    if (!stat.isFile() || stat.isSymbolicLink() || stat.size > 64 * 1024) { withheld[name] = 'NOT_REGULAR_FILE'; continue; }
    const bytes = fs.readFileSync(p);
    let raw;
    try { raw = JSON.parse(bytes); } catch { withheld[name] = 'JSON'; continue; }
    // A writes canonical JSON followed by a newline (same rule as a-handoff-readback loadTransfer).
    if (!bytes.equals(Buffer.from(C.canonical(raw) + '\n'))) { withheld[name] = 'RESEARCH_NOT_CANONICAL'; continue; }
    if (C.sha256(C.canonical(raw)) !== e.sha256) { withheld[name] = 'RESEARCH_DIGEST_MISMATCH'; continue; }
    const game = games.get(id);
    if (!raw || raw.nbaGameId !== id || !game) { withheld[name] = 'GAME_MISMATCH'; continue; }
    const problems = RD.validate(raw, { now, preview, game: { id: game.id, away: game.away, home: game.home, tipoff: game.tipoff } });
    if (problems.length) { withheld[name] = RESEARCH_REASONS.has(problems[0].code) ? problems[0].code : 'RESEARCH_NOT_PUBLISHABLE'; continue; }
    const rebuilt = RD.rebuild(raw);
    if (C.canonical(rebuilt) !== C.canonical(raw)) { withheld[name] = 'RESEARCH_NOT_REBUILDABLE'; continue; }
    files.set('data/research/' + name, Buffer.from(JSON.stringify(rebuilt, null, 2) + '\n'));
    digests[id] = e.sha256;
  }
  return { files, digests, withheld };
}
function build(outDir, { readerV3Home = false, publicAnalysis = PUBLIC_ANALYSIS, analysisDir = ANALYSIS_DIR, pregamePins = null, editorialDir = EDITORIAL_DIR, editorialAllowlist = EDITORIAL_ALLOWLIST, researchDir = RESEARCH_HANDOFF_DIR, researchAllowlist = RESEARCH_ALLOWLIST,
  researchPreview = false, researchPreviewAllowlist = RESEARCH_PREVIEW_ALLOWLIST, log = null } = {}) {
  // A PREVIEW_ONLY research file is for a local preview of this branch and must never reach a deployment.
  if (researchPreview && (process.env.VERCEL || process.env.CI)) throw Error('RESEARCH_PREVIEW_NOT_DEPLOYABLE');
  const destination = path.resolve(outDir);
  if (destination === sourceRoot || destination === root || destination.startsWith(sourceRoot+path.sep))
    throw Error('UNSAFE_OUTPUT');
  if (fs.existsSync(destination)) throw Error('OUTPUT_MUST_NOT_EXIST');
  const registry = JSON.parse(read('data/asset-registry.json'));
  const publication = JSON.parse(read('data/team-logo-publication.json'));
  const { cleaned, files: activeAssets, teamMarkFiles } = cleanRegistry(registry, publication);
  const { files: followUpFiles, editions, gameBoxes, season, verifiedFinals } = officialGate(
    JSON.parse(read('data/nba-season-2026-27.json')), new Set(Object.keys(registry.teamLogos.entries)));
  const fonts = fs.readdirSync(path.join(sourceRoot, 'assets/fonts'))
    .filter(name => /^([a-z0-9-]+\.woff2|LICENSE-[A-Za-z0-9-]+\.txt)$/.test(name))
    .map(name => 'assets/fonts/'+name).sort();
  const dailyFiles = dailyGate();
  // The reader lists Daily only when at least one report shipped.
  const dailyIndex = JSON.parse(read('data/daily/index.json'));
  const socialFiles = socialGate(new Set(dailyIndex.days));
  const releasedGames = new Map([...editions, ...season.seasonEditions].map(e => [e.id, e]));
  const analysis = publicAnalysis ? analysisGate(releasedGames, verifiedFinals,
    new Set(Object.keys(registry.teamLogos.entries)), new Date().toISOString(), analysisDir, gameBoxes,
    { pregamePins: pregamePins || loadPregamePins(), log, lateNotes: latePublications() }) : { files: new Map(), index: null, withheld: {} };
  // The same switch covers the editorial originals; the index carries their digests for the browser to re-check.
  const editorial = publicAnalysis ? editorialGate(releasedGames, new Date().toISOString(), editorialDir, editorialAllowlist) : { files: new Map(), digests: {}, withheld: {} };
  for (const [id, articles] of Object.entries(editorial.digests))
    analysis.index[id] = { ...(analysis.index[id] || { pregame: false, postgame: false }), editorial: articles, editorialTitle: editorial.titles[id],
      editorialApprovalAt: editorial.approvalDates[id] };
  // Same switch again for A's research display; the index carries one digest per game for the browser to re-check.
  // researchPreview swaps in the preview allowlist and marks each entry so the browser accepts PREVIEW_ONLY and labels it.
  const research = publicAnalysis ? researchGate(releasedGames, new Date().toISOString(), researchDir,
    researchPreview ? researchPreviewAllowlist : researchAllowlist, { preview: researchPreview }) : { files: new Map(), digests: {}, withheld: {} };
  for (const [id, digest] of Object.entries(research.digests))
    analysis.index[id] = { ...(analysis.index[id] || { pregame: false, postgame: false }), research: digest, ...(researchPreview ? { researchPreview: true } : {}) };
  const sourceFiles = [...ALLOW, ...followUpFiles, ...dailyFiles, ...socialFiles, ...fonts, ...activeAssets];
  if (new Set(sourceFiles).size !== sourceFiles.length) throw Error('DUPLICATED_ALLOWLIST_PATH');
  sourceFiles.forEach(read); // fail closed before creating output
  const eligible = new Set([...sourceFiles, 'data/asset-registry.json',
    'data/asset-registry.js', 'js/production-config.js', VERCEL_ANALYTICS_SCRIPT]);
  // A typo or injected HTML dependency must fail the Vercel build itself,
  // not merely a test the Vercel build may never run.
  const publicPages = new Map();
  const brandIcon = cleaned.logos['brand-mark']?.versions[0]?.file;
  for (const file of sourceFiles.filter(rel => rel.endsWith('.html'))) {
    // Reader V3 home: index.html is the V3 page, and the retired schedule/match shells forward
    // to the V3 schedule view / game page with their query (site/js/legacy-redirect.js).
    const source = !readerV3Home ? file : file === 'index.html' ? 'reader-v3.html' :
      LEGACY_REDIRECTS.has(file) ? 'legacy-redirect.html' : file;
    const html = publicHtml(read(source), brandIcon);
    validatePublicDependencies(html, eligible);
    publicPages.set(file, Buffer.from(html));
  }
  fs.mkdirSync(path.dirname(destination), { recursive: true });
  const stage = fs.mkdtempSync(path.join(path.dirname(destination), '.mosport-public-'));
  const inventory = {};
  try {
    function put(rel, bytes) {
      const p = path.join(stage, rel);
      fs.mkdirSync(path.dirname(p), { recursive: true });
      fs.writeFileSync(p, bytes, { flag: 'wx', mode: 0o644 });
      inventory[rel] = hash(bytes);
    }
    for (const rel of sourceFiles) {
      put(rel, publicPages.get(rel) ?? read(rel));
    }
    for (const [rel, bytes] of season.files) put(rel, bytes);
    for (const [rel, bytes] of teamMarkFiles) put(rel, bytes);
    for (const [rel, bytes] of analysis.files) put(rel, bytes);
    for (const [rel, bytes] of editorial.files) put(rel, bytes);
    for (const [rel, bytes] of research.files) put(rel, bytes);
    put('data/asset-registry.json', Buffer.from(JSON.stringify(cleaned, null, 2)+'\n'));
    put('data/asset-registry.js', Buffer.from('/* M6 public-only registry (source: reviewed asset-registry.json) */\nwindow.MOSPORT_ASSET_REGISTRY = '+JSON.stringify(cleaned, null, 2)+';\n'));
    put('js/production-config.js', Buffer.from('/* Static public build; no private owner manifest and no DEMO providers. */\nwindow.MOSPORT_CONFIG = { mode: "production", defaultLanguage: "en", assetRegistryUrl: null, editions: ' + JSON.stringify(editions) +
      ', seasonEditions: ' + JSON.stringify(season.seasonEditions) + ', pendingSchedule: ' + JSON.stringify(season.pending) +
      ', gameBoxes: ' + JSON.stringify(gameBoxes) + ', daily: ' + JSON.stringify({ latest: dailyIndex.latest, days: dailyIndex.days }) +
      ', publicAnalysis: ' + JSON.stringify(analysis.index) + ' };\n'));
    put('.nojekyll', Buffer.alloc(0));
    const release = {
      schema: 'mosport-public-static@1',
      sourceCommit: process.env.VERCEL_GIT_COMMIT_SHA || process.env.GITHUB_SHA || 'UNPINNED_LOCAL_BUILD',
      publicGameId: GAME_ID,
      resultReceipt: 'NBA-0022600051-R1',
      gameMode: 'production',
      ...(researchPreview ? { researchPreview: 'LOCAL_PREVIEW_ONLY_NOT_FOR_DEPLOYMENT' } : {}),
      teamLogos: 'editorial-team-identification',
      teamLogoCount: teamMarkFiles.size,
      publicAnalysis: analysis.index ? { published: analysis.files.size, withheld: analysis.withheld,
        editorial: { published: editorial.files.size, withheld: editorial.withheld },
        research: { published: research.files.size, withheld: research.withheld } } : 'DISABLED',
      files: Object.fromEntries(Object.entries(inventory).sort(([a],[b]) => a.localeCompare(b)))
    };
    put('public-release-manifest.json', Buffer.from(JSON.stringify(release,null,2)+'\n'));
    fs.renameSync(stage, destination);
    return release;
  } catch(err) { fs.rmSync(stage,{recursive:true,force:true}); throw err; }
}
if (require.main === module) {
  try {
    const { positionals, values } = parseArgs({
      allowPositionals: true,
      options: { 'reader-v3-home': { type: 'boolean' }, 'analysis-dir': { type: 'string' }, 'research-preview': { type: 'boolean' } }
    });
    if (positionals.length > 1) throw Error('EXPECTED_ONE_OUTPUT_DIRECTORY');
    const out = positionals[0] || path.join(root, 'dist-public');
    const x = build(out, { readerV3Home: values['reader-v3-home'], researchPreview: !!values['research-preview'], log: line => console.error(line),
      ...(values['analysis-dir'] ? { analysisDir: path.resolve(values['analysis-dir']) } : {}) });
    console.log('PUBLIC_VERCEL_CANDIDATE_OK files='+Object.keys(x.files).length+' sha='+x.sourceCommit);
  } catch(e) { console.error('PUBLIC_VERCEL_BLOCKED: '+e.message); process.exitCode=1; }
}
module.exports = { LEGACY_REDIRECTS, build, cleanRegistry, socialGate, publicHtml, validatePublicDependencies, analysisGate, rebuildAnalysis, loadPregamePins, latePublications, editorialGate, researchGate, ALLOW, GAME_ID, PUBLIC_ANALYSIS };
