'use strict';
/* Daily social columns 「今日賽程」 / 「昨日賽果」 (scripts/daily-social-columns.js, docs/contracts/DAILY_SOCIAL_V1.md).
 * Fixture: the published site/data/daily/2026-12-01.json, byte-identical (sha256 pinned). */
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const crypto = require('node:crypto');
const Social = require('../../scripts/daily-social-columns.js');
const D = require('../../scripts/daily-social-d.js');
const { weightedLength } = require('../../scripts/x-text.js');
const { socialGate } = require('../../scripts/build-public-release.js');

const FIXTURE = path.join(__dirname, '../fixtures/daily/2026-12-01.json');
const FIXTURE_SHA = 'af7bd6898cb185ca6051bb9c85d204ca967652fe2f2961321bfbc49ddaa8a7a5';
const bytes = fs.readFileSync(FIXTURE);
const load = () => JSON.parse(bytes.toString('utf8'));
const sha = b => crypto.createHash('sha256').update(b).digest('hex');
const JPEG = { results: Buffer.from([0xFF, 0xD8, 0xFF, 0xE0, 1]), schedule: Buffer.from([0xFF, 0xD8, 0xFF, 0xE0, 2]) };
const fakeImages = (cols = ['results', 'schedule']) =>
  Object.fromEntries(cols.map(c => [c, { bytes: JPEG[c], width: 1080, height: 1350 }]));
const GEN = '2026-12-02T08:31:00.000Z';
const doc = () => Social.buildDocument(load(), bytes, fakeImages(), GEN);
const CODES = ['ATL', 'BOS', 'BKN', 'CHA', 'CHI', 'CLE', 'DAL', 'DEN', 'DET', 'GSW', 'HOU', 'IND', 'LAC', 'LAL', 'MEM', 'MIA', 'MIL', 'MIN', 'NOP', 'NYK', 'OKC', 'ORL', 'PHI', 'PHX', 'POR', 'SAC', 'SAS', 'TOR', 'UTA', 'WAS'];
/** A full 15-final, 15-game night with the longest nicknames in play. */
function heavyNight() {
  const r = load();
  r.finals = Array.from({ length: 15 }, (_, i) => ({ nbaGameId: '0022600' + (900 + i), away: CODES[2 * i], home: CODES[2 * i + 1],
    awayScore: 99 + i, homeScore: 120 - i, tipoff: '2026-12-02T00:00:00Z', officialUrl: 'x', receiptRef: 'MAG-AUTO-x' }));
  r.slate = Array.from({ length: 15 }, (_, i) => ({ nbaGameId: '0022600' + (800 + i), away: CODES[29 - 2 * i], home: CODES[28 - 2 * i],
    tipoff: '2026-12-03T0' + (i % 4) + ':30:00Z' }));
  return r;
}

test('fixture is the published 2026-12-01 daily JSON (8 finals, 11 next games)', () => {
  assert.equal(sha(bytes), FIXTURE_SHA);
  const r = load();
  assert.equal(r.schema, 'mosport-media/daily-report@1');
  assert.equal(r.finals.length, 8);
  assert.equal(r.slate.length, 11);
});

test("Today's Games: marker, slate count and Taipei first tipoff, card note, link; exact English wording", () => {
  const d = doc();
  assert.equal(d.lang, 'en');
  const c = d.columns.schedule;
  assert.equal(c.title, "Today's Games");
  assert.equal(c.text, [
    "MOSPORT Today's Games · Taipei 2026-12-03",
    'ET Dec 2: 11 games (Official NBA schedule)',
    'First tipoff Dec 3 08:00 Taipei time',
    'Full schedule on the card (Taipei time, away left, home right)',
    'www.mosport.app',
    '#NBA #MOSPORT'
  ].join('\n'));
  assert.equal(c.marker, "MOSPORT Today's Games · Taipei 2026-12-03");
  assert.equal(c.taipeiDate, '2026-12-03');
  assert.equal(c.slateDay, '2026-12-02');
  assert.equal(c.leagueDay, '2026-12-01');
  assert.equal(c.firstTipoff, '2026-12-03T00:00:00Z');
  assert.equal(c.publishTargetTaipei, '2026-12-03T07:00:00+08:00');
  assert.deepEqual(c.games, load().slate.map(g => g.nbaGameId));
});

test("Last Night's Results: marker, count, the first three finals exactly as the source, remainder pointer, link", () => {
  const c = doc().columns.results;
  const r = load();
  const lines = c.text.split('\n');
  assert.equal(c.title, "Last Night's Results");
  assert.equal(lines[0], "MOSPORT Last Night's Results · ET 2026-12-01");
  assert.equal(lines[1], 'ET Dec 1: 8 finals (Official NBA results, cross-checked with ESPN)');
  assert.deepEqual(lines.slice(2, 5), ['Pacers 124–107 Cavaliers', 'Grizzlies 97–103 76ers', 'Hawks 100–105 Heat']);
  assert.deepEqual(lines.slice(2, 5), r.finals.slice(0, 3).map(g => D.scoreLineIn(g, 'en')));
  assert.equal(lines[5], '5 more finals on the card');
  assert.deepEqual(lines.slice(6), ['www.mosport.app', '#NBA #MOSPORT']);
  assert.equal(c.taipeiDate, '2026-12-02');
  assert.equal(c.publishTargetTaipei, '2026-12-02T17:30:00+08:00');
  assert.deepEqual(c.games, r.finals.map(g => g.nbaGameId));
});

test('scores come only from the source finals: every number in the text and on the card matches; no highlight invented', () => {
  const r = load();
  const text = doc().columns.results.text;
  for (const line of text.split('\n').filter(l => /\d+–\d+/.test(l))) {
    const g = r.finals.find(f => D.scoreLineIn(f, 'en') === line);
    assert.ok(g, 'score line not in source: ' + line);
  }
  const plan = Social.planColumns(r);
  const html = D.cardHtml(plan.facts, { ...plan.columns.results.card, marker: plan.columns.results.marker, title: plan.columns.results.title, lang: plan.lang, page: 1, pages: 1, logoMode: 'prototype' });
  const cards = [...html.matchAll(/data-game="(\d+)" data-away="(\w+)" data-home="(\w+)" data-away-score="(\d+)" data-home-score="(\d+)"/g)]
    .map(m => [m[1], m[2], m[3], Number(m[4]), Number(m[5])]);
  assert.deepEqual(cards, r.finals.map(g => [g.nbaGameId, g.away, g.home, g.awayScore, g.homeScore]));
  assert.doesNotMatch(html, /class="hl"/);
  assert.ok(D.cardText(html).includes("MOSPORT Last Night's Results · ET 2026-12-01"));
  assert.doesNotMatch(D.cardText(html), / 1 \/ 1/);
});

test('every column: one shared text within X (weighted, also when the bare link auto-links), Threads and IG limits; no banned words', () => {
  for (const report of [load(), heavyNight()]) {
    const d = Social.buildDocument(report, Buffer.from(JSON.stringify(report)), fakeImages(), GEN);
    for (const c of Object.values(d.columns)) {
      assert.equal(c.x_weighted_length, weightedLength(c.text));
      assert.equal(c.x_weighted_length_autolink, weightedLength(c.text.replace('www.mosport.app', 'https://www.mosport.app')));
      assert.ok(c.x_weighted_length <= 280 && c.x_weighted_length_autolink <= 280, c.column);
      assert.equal(c.threads_length, c.text.length);
      assert.ok(c.threads_length <= 500 && c.threads_code_points <= 500);
      assert.equal(c.ig_length, c.text.length);
      assert.ok(c.ig_length <= 2200);
      assert.deepEqual(D.forbiddenHits(c.text), []);
      assert.ok(c.text.startsWith(c.marker + '\n'));
      assert.ok(c.text.includes('\nwww.mosport.app\n'));
      assert.doesNotMatch(c.text, /https?:\/\/|daily\.html|Link in bio|MOSPORT daily report/);
    }
  }
});

test('over 280 fails the build with X_TOO_LONG instead of switching wording', () => {
  const marker = Social.columnMarker('results', '2026-12-01');
  const tooLong = marker + '\n' + '騎士'.repeat(70) + '\nwww.mosport.app';
  assert.ok(weightedLength(tooLong) > 280);
  assert.throws(() => Social.measure('results', tooLong), /X_TOO_LONG/);
  // Fits by the plain count, fails once X auto-links the bare domain (23 instead of 15).
  let edge = marker + '\n' + 'a'.repeat(280 - weightedLength(marker + '\n\nwww.mosport.app')) + '\nwww.mosport.app';
  assert.equal(weightedLength(edge), 280);
  assert.throws(() => Social.measure('results', edge), /X_TOO_LONG/);
  assert.throws(() => Social.measure('results', marker + '\n賭盤\nwww.mosport.app'), /FORBIDDEN_WORDING/);
  assert.throws(() => Social.measure('results', marker + '\nno link'), /LINK_MISSING/);
});

test('missing data removes the whole column; no finals and no slate means no file', async () => {
  const noSlate = { ...load(), slate: [] };
  assert.deepEqual(Object.keys(Social.planColumns(noSlate).columns), ['results']);
  const noFinals = { ...load(), finals: [] };
  assert.deepEqual(Object.keys(Social.planColumns(noFinals).columns), ['schedule']);
  const neither = { ...load(), finals: [], slate: [] };
  assert.deepEqual(Social.planColumns(neither).columns, {});
  assert.throws(() => Social.buildDocument(neither, bytes, {}, GEN), /NO_COLUMNS/);
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'social-none-'));
  try {
    const r = await Social.writeSocial(neither, bytes, { siteRoot: dir, images: {} });
    assert.deepEqual(r.files, []);
    assert.equal(fs.existsSync(path.join(dir, 'data/social')), false);
    const d = Social.buildDocument(noSlate, bytes, fakeImages(['results']), GEN);
    assert.deepEqual(Object.keys(d.columns), ['results']);
    assert.equal(/Today's Games|今日賽程/.test(JSON.stringify(d)), false);
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
  // Invalid source facts are refused, not filled in.
  assert.throws(() => Social.planColumns({ ...load(), finals: [{ ...load().finals[0], awayScore: null }] }), /BAD_SCORE/);
  assert.throws(() => Social.planColumns({ ...load(), slate: [{ ...load().slate[0], away: 'XXX' }] }), /UNKNOWN_TEAM/);
});

test('the document names the exact source bytes; the validator refuses every missing or altered required field', () => {
  const d = doc();
  assert.equal(d.schema, 'mosport-media/daily-social@1');
  assert.equal(d.day, '2026-12-01');
  assert.deepEqual(d.source, { kind: 'daily-report', path: 'data/daily/2026-12-01.json', sha256: FIXTURE_SHA, url: 'https://www.mosport.app/data/daily/2026-12-01.json' });
  for (const c of Object.values(d.columns)) {
    assert.deepEqual(c.source, { kind: 'daily-report', path: 'data/daily/2026-12-01.json', sha256: FIXTURE_SHA });
    assert.equal(c.generatedAt, GEN);
    assert.deepEqual(c.image, { url: 'https://www.mosport.app/data/social/2026-12-01-' + c.column + '.jpg',
      file: 'data/social/2026-12-01-' + c.column + '.jpg', sha256: sha(JPEG[c.column]), width: 1080, height: 1350, format: 'jpeg' });
  }
  assert.deepEqual(Social.validateDocument(d), []);
  assert.deepEqual(Social.validateDocument(d, { sourceSha256: FIXTURE_SHA }), []);
  assert.deepEqual(Social.validateDocument(d, { sourceSha256: '0'.repeat(64) }), ['SOURCE_SHA_MISMATCH']);
  const required = ['text', 'x_weighted_length', 'image', 'generatedAt', 'source', 'marker', 'taipeiDate', 'title', 'link', 'games',
    'threads_length', 'ig_length', 'publishTargetTaipei', 'x_weighted_length_autolink'];
  for (const column of ['results', 'schedule']) {
    for (const field of required) {
      const bad = doc();
      delete bad.columns[column][field];
      assert.ok(Social.validateDocument(bad).length, column + '.' + field);
    }
    for (const field of ['url', 'file', 'sha256', 'width', 'height', 'format']) {
      const bad = doc();
      delete bad.columns[column].image[field];
      assert.ok(Social.validateDocument(bad).length, column + '.image.' + field);
    }
  }
  for (const field of ['schema', 'day', 'generatedAt', 'source', 'columns']) {
    const bad = doc();
    delete bad[field];
    assert.ok(Social.validateDocument(bad).length, field);
  }
  const extra = doc();
  extra.columns.focus = { ...extra.columns.results, column: 'focus' };
  assert.ok(Social.validateDocument(extra).includes('COLUMN_FOCUS_UNKNOWN'));
  assert.deepEqual(Social.validateDocument(null), ['NOT_OBJECT']);
});

test('checkAgainstSource: hand edits, a dropped column or another source are refused', () => {
  assert.deepEqual(Social.checkAgainstSource(doc(), bytes), []);
  const edited = doc();
  const c = edited.columns.results;
  c.text = c.text.replace('124–107', '125–107');
  assert.deepEqual(Social.checkAgainstSource(edited, bytes), ['COLUMN_RESULTS_TEXT_MISMATCH']);
  const dropped = doc();
  delete dropped.columns.schedule;
  assert.deepEqual(Social.checkAgainstSource(dropped, bytes), ['COLUMN_SCHEDULE_MISSING']);
  const other = Buffer.from(JSON.stringify({ ...load(), generatedAt: 'x' }));
  assert.deepEqual(Social.checkAgainstSource(doc(), other), ['SOURCE_SHA_MISMATCH']);
});

test('markers: one per column, parsed back for dedupe; the legacy English marker is not a column', () => {
  const d = doc();
  assert.deepEqual(Social.parseMarker(d.columns.schedule.text), { column: 'schedule', day: '2026-12-03', marker: d.columns.schedule.marker, lang: 'en' });
  assert.deepEqual(Social.parseMarker('Correction [abc] · ' + d.columns.results.text), { column: 'results', day: '2026-12-01', marker: d.columns.results.marker, lang: 'en' });
  assert.equal(Social.parseMarker('MOSPORT daily report · 2026-12-01'), null);
  // The zh-TW posts already on the platforms are still recognised, as their own (different) markers.
  assert.deepEqual(Social.parseMarker('MOSPORT 今日賽程 · 台北 2026-12-03\n…'), { column: 'schedule', day: '2026-12-03', marker: 'MOSPORT 今日賽程 · 台北 2026-12-03', lang: 'zh-TW' });
  assert.deepEqual(Social.parseMarker('MOSPORT 昨日賽果 · 美東 2026-12-01\n…'), { column: 'results', day: '2026-12-01', marker: 'MOSPORT 昨日賽果 · 美東 2026-12-01', lang: 'zh-TW' });
  assert.notEqual(Social.parseMarker('MOSPORT 今日賽程 · 台北 2026-12-03').marker, d.columns.schedule.marker);
  // A platform that returns a typographic apostrophe still yields the canonical marker (dedupe keeps working).
  assert.equal(Social.parseMarker('MOSPORT Today’s Games · Taipei 2026-12-03\nx').marker, d.columns.schedule.marker);
  assert.equal(Social.parseMarker('MOSPORT Last Night’s Results · ET 2026-12-01\nx').marker, d.columns.results.marker);
  // A title in one language with the other language's zone label is not a marker.
  assert.equal(Social.parseMarker("MOSPORT Today's Games · 台北 2026-12-03"), null);
  assert.equal(Social.parseMarker('MOSPORT 昨日賽果 · ET 2026-12-01'), null);
  assert.notEqual(d.columns.schedule.marker, d.columns.results.marker);
});

test('public build gate: valid files publish; stray, unindexed, tampered or wrong-size files stop the build', async () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'social-gate-'));
  try {
    fs.mkdirSync(path.join(root, 'data/daily'), { recursive: true });
    fs.writeFileSync(path.join(root, 'data/daily/2026-12-01.json'), bytes);
    assert.deepEqual(socialGate(new Set(['2026-12-01']), root), []);
    const jpeg = (w, h) => {
      // Minimal JPEG header with an SOF0 segment carrying the size (enough for jpegSize).
      const b = Buffer.from([0xFF, 0xD8, 0xFF, 0xC0, 0x00, 0x11, 0x08, h >> 8, h & 255, w >> 8, w & 255, 3, 1, 0x22, 0, 2, 0x11, 1, 3, 0x11, 1, 0xFF, 0xD9]);
      return b;
    };
    const images = { results: { bytes: jpeg(1080, 1350), width: 1080, height: 1350 }, schedule: { bytes: jpeg(1080, 1350), width: 1080, height: 1350 } };
    images.schedule.bytes = Buffer.concat([images.schedule.bytes, Buffer.from([0])]);
    const out = await Social.writeSocial(load(), bytes, { siteRoot: root, images, generatedAt: GEN });
    assert.deepEqual(out.files, ['data/social/2026-12-01.json', 'data/social/2026-12-01-schedule.jpg', 'data/social/2026-12-01-results.jpg']);
    assert.deepEqual(socialGate(new Set(['2026-12-01']), root).sort(), [...out.files].sort());
    assert.throws(() => socialGate(new Set(['2026-11-30']), root), /SOCIAL_DAY_NOT_INDEXED/);
    fs.writeFileSync(path.join(root, 'data/social/notes.txt'), 'x');
    assert.throws(() => socialGate(new Set(['2026-12-01']), root), /SOCIAL_STRAY_FILE: notes.txt/);
    fs.rmSync(path.join(root, 'data/social/notes.txt'));
    const img = path.join(root, 'data/social/2026-12-01-results.jpg');
    const good = fs.readFileSync(img);
    fs.writeFileSync(img, Buffer.concat([good, Buffer.from([1])]));
    assert.throws(() => socialGate(new Set(['2026-12-01']), root), /SOCIAL_IMAGE_HASH/);
    fs.writeFileSync(img, good);
    const file = path.join(root, 'data/social/2026-12-01.json');
    const saved = JSON.parse(fs.readFileSync(file, 'utf8'));
    const wrongSize = jpeg(1080, 1080);
    saved.columns.results.image.sha256 = sha(wrongSize);
    fs.writeFileSync(img, wrongSize);
    fs.writeFileSync(file, JSON.stringify(saved));
    assert.throws(() => socialGate(new Set(['2026-12-01']), root), /SOCIAL_IMAGE_SIZE/);
    saved.columns.results.text += ' ';
    fs.writeFileSync(file, JSON.stringify(saved));
    assert.throws(() => socialGate(new Set(['2026-12-01']), root), /SOCIAL_INVALID/);
    // A changed daily JSON (e.g. a correction) without regenerated social columns is refused.
    await Social.writeSocial(load(), bytes, { siteRoot: root, images, generatedAt: GEN });
    fs.writeFileSync(path.join(root, 'data/daily/2026-12-01.json'), Buffer.concat([bytes, Buffer.from('\n')]));
    assert.throws(() => socialGate(new Set(['2026-12-01']), root), /SOURCE_SHA_MISMATCH/);
  } finally { fs.rmSync(root, { recursive: true, force: true }); }
});

test('renders both column cards offline as 1080×1350 JPEGs, also on a 15-game night', async () => {
  const { jpegSize } = require('../../scripts/render-daily-card.js');
  for (const report of [load(), heavyNight()]) {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'social-render-'));
    try {
      const daily = Buffer.from(JSON.stringify(report));
      const out = await Social.writeSocial(report, daily, { siteRoot: dir, generatedAt: GEN });
      const saved = JSON.parse(fs.readFileSync(path.join(dir, 'data/social', report.leagueDay + '.json'), 'utf8'));
      assert.deepEqual(Social.checkAgainstSource(saved, daily), []);
      for (const c of Object.values(saved.columns)) {
        const img = fs.readFileSync(path.join(dir, c.image.file));
        assert.equal(sha(img), c.image.sha256);
        assert.deepEqual(jpegSize(img), [1080, 1350]);
        assert.equal(img[0], 0xFF);
        assert.equal(img[1], 0xD8);
        assert.ok(out.images[c.column].teamLogos.every(t => /:art$/.test(t)), out.images[c.column].teamLogos.join(','));
      }
    } finally { fs.rmSync(dir, { recursive: true, force: true }); }
  }
});

const CJK = /[\u2E80-\u9FFF\uF900-\uFAFF\uFF00-\uFFEF\u3000-\u303F]/;
const enCard = (plan, k, extra = {}) => D.cardText(D.cardHtml(plan.facts, { ...plan.columns[k].card, marker: plan.columns[k].marker,
  title: plan.columns[k].title, lang: plan.lang, page: 1, pages: 1, dense: k === 'schedule', logoMode: 'prototype', ...extra }));

test('column wording: English only, no "tonight" in the shared text; each card is titled with its column name', () => {
  const plan = Social.planColumns(load());
  assert.equal(plan.lang, 'en');
  for (const c of Object.values(plan.columns)) {
    assert.doesNotMatch(c.text, /tonight|last night(?!'s Results)/i);
    assert.doesNotMatch(c.text, CJK);
  }
  const sched = enCard(plan, 'schedule'), res = enCard(plan, 'results');
  assert.match(sched, /Today's Games/);
  assert.match(sched, /Taipei time/);
  assert.match(sched, /Away left, home right/);
  assert.match(sched, /Source: Official NBA schedule/);
  assert.match(sched, /ET Dec 2 · 11 games/);
  assert.match(sched, /@BallSecurity/);
  assert.match(res, /Last Night's Results/);
  assert.match(res, /Source: Official NBA results, cross-checked with ESPN/);
  assert.match(res, /ET Dec 1 · 8 finals/);
  assert.match(res, /@RecordNerd/);
  assert.match(res, /Pacers IND @ CLE Cavaliers 124–107/);
  // Tipoffs on the card are Taipei time with ET in brackets (not dense), from the source tipoff.
  const open = enCard(plan, 'schedule', { dense: false });
  assert.match(open, /Taipei time \(ET in brackets\)/);
  assert.match(open, /08:00 \(ET 19:00\)/);
  for (const t of [sched, res, open]) assert.doesNotMatch(t, CJK);
  assert.match(D.cardHtml(plan.facts, { ...plan.columns.results.card, marker: 'm', title: 't', lang: 'en', page: 1, pages: 1, logoMode: 'prototype' }), /<html lang="en"/);
  assert.deepEqual(D.forbiddenHits(sched + ' ' + res), []);
  // The English card exists only for the two column cards, and an unknown language is refused.
  assert.throws(() => D.cardHtml(plan.facts, { kind: 'cover', items: [], lang: 'en', page: 1, pages: 4, logoMode: 'prototype' }), /EN_CARD_NEEDS_COLUMN/);
  assert.throws(() => D.cardHtml(plan.facts, { ...plan.columns.results.card, marker: 'm', title: 't', lang: 'fr', page: 1, pages: 1, logoMode: 'prototype' }), /BAD_LANG/);
  // The carousel (no column title) keeps its own wording.
  assert.match(D.cardText(D.cardHtml(plan.facts, { kind: 'slate', items: plan.facts.slate, page: 3, pages: 4, logoMode: 'prototype' })), /今晚賽程/);
});

/* ---------- 今日賽程 does not depend on last night's results (DOT review 2026-12-02, PR #123) ---------- */
const slate = () => load().slate;
const onlyDoc = (s = slate()) => Social.buildDocument(Social.scheduleOnlyReport('2026-12-01', s), null, fakeImages(['schedule']), GEN);

test('schedule-only document: built from the official schedule, 今日賽程 only, same text and facts hash as the daily-report build', () => {
  const d = onlyDoc();
  assert.deepEqual(Object.keys(d.columns), ['schedule']);
  assert.deepEqual(d.source, { kind: 'official-schedule', slateDay: '2026-12-02', sha256: Social.factsSha('schedule', load()) });
  const full = doc().columns.schedule;
  assert.equal(d.columns.schedule.text, full.text);
  assert.equal(d.columns.schedule.marker, full.marker);
  assert.equal(d.columns.schedule.facts_sha256, full.facts_sha256);
  assert.deepEqual(d.columns.schedule.games, full.games);
  assert.deepEqual(Social.validateDocument(d), []);
  assert.deepEqual(Social.checkAgainstSchedule(d, slate()), []);
  // A different official schedule (moved tipoff, dropped game) no longer matches.
  const moved = slate().map((g, i) => (i === 3 ? { ...g, tipoff: '2026-12-03T03:00:00Z' } : g));
  assert.ok(Social.checkAgainstSchedule(d, moved).length);
  assert.ok(Social.checkAgainstSchedule(d, slate().slice(1)).length);
  assert.deepEqual(Social.checkAgainstSchedule(doc(), slate()), ['SOURCE_KIND']);
  assert.deepEqual(Social.checkAgainstSource(d, bytes), ['SOURCE_KIND']);
  // It can never carry 昨日賽果: results need the verified daily report.
  const forged = JSON.parse(JSON.stringify(d));
  forged.columns.results = JSON.parse(JSON.stringify(doc().columns.results));
  assert.ok(Social.validateDocument(forged).includes('COLUMN_RESULTS_NEEDS_DAILY_REPORT'));
  assert.throws(() => Social.buildDocument({ ...load(), slate: slate() }, null, fakeImages(), GEN), /RESULTS_NEED_DAILY_REPORT/);
  // No games on the official schedule: no column, no file.
  assert.throws(() => onlyDoc([]), /NO_COLUMNS/);
});

test('scheduled 今日賽程 slot picks the file for today\'s ET slate; no finals last night does not matter; zero games skips; a missing file fails', async () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'social-sched-'));
  try {
    const now = '2026-12-02T22:30:00Z'; // 06:30 Taipei 12/3 = 17:30 ET 12/2
    const none = () => [];
    // Games on the schedule but no social file yet: a failure, never a quiet skip.
    assert.throws(() => Social.scheduledScheduleDay(now, { siteRoot: root, slateFor: slate }), /SCHEDULE_FILE_MISSING/);
    // No game that ET day: normal skip.
    assert.deepEqual(Social.scheduledScheduleDay(now, { siteRoot: root, slateFor: none }), { day: '', slateDay: '2026-12-02' });
    // A schedule-only file (no daily JSON anywhere in this tree, i.e. no finals last night) is enough.
    const out = await Social.writeSocial(Social.scheduleOnlyReport('2026-12-01', slate()), null, { siteRoot: root, images: fakeImages(['schedule']), generatedAt: GEN });
    assert.deepEqual(out.files, ['data/social/2026-12-01.json', 'data/social/2026-12-01-schedule.jpg']);
    assert.ok(!fs.existsSync(path.join(root, 'data/daily')));
    assert.deepEqual(Social.scheduledScheduleDay(now, { siteRoot: root, slateFor: () => { throw new Error('NOT_NEEDED'); } }), { day: '2026-12-01', slateDay: '2026-12-02' });
    // The next morning this file is yesterday's slate: it is not reused.
    assert.throws(() => Social.scheduledScheduleDay('2026-12-03T22:30:00Z', { siteRoot: root, slateFor: slate }), /SCHEDULE_FILE_MISSING/);
    assert.equal(Social.scheduledScheduleDay('2026-12-03T22:30:00Z', { siteRoot: root, slateFor: none }).day, '');
  } finally { fs.rmSync(root, { recursive: true, force: true }); }
});

test('public build gate: a schedule-only file ships without a daily report, is checked against the official schedule, and must give way once the daily report exists', async () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'social-gate-only-'));
  try {
    const out = await Social.writeSocial(Social.scheduleOnlyReport('2026-12-01', slate()), null, { siteRoot: root, images: fakeImages(['schedule']), generatedAt: GEN });
    // jpegSize needs a real SOF header; rewrite the card with one and refresh its hash.
    const jpeg = Buffer.from([0xFF, 0xD8, 0xFF, 0xC0, 0x00, 0x11, 0x08, 1350 >> 8, 1350 & 255, 1080 >> 8, 1080 & 255, 3, 1, 0x22, 0, 2, 0x11, 1, 3, 0x11, 1, 0xFF, 0xD9]);
    const made = await Social.writeSocial(Social.scheduleOnlyReport('2026-12-01', slate()), null, { siteRoot: root, images: { schedule: { bytes: jpeg, width: 1080, height: 1350 } }, generatedAt: GEN });
    assert.deepEqual(made.files, out.files);
    assert.deepEqual(socialGate(new Set(), root, slate).sort(), [...made.files].sort());
    assert.throws(() => socialGate(new Set(), root, () => slate().slice(2)), /SOCIAL_INVALID: 2026-12-01/);
    assert.throws(() => socialGate(new Set(['2026-12-01']), root, slate), /SOCIAL_SCHEDULE_ONLY_BUT_DAILY_EXISTS/);
  } finally { fs.rmSync(root, { recursive: true, force: true }); }
});

/* ---------- language: English from 2026-12-03 (Founder L2, NBA #170 comment 7250825504) ---------- */
test('every NBA team has an English name; text and cards for all 30 carry no CJK and no banned word; singular counts read correctly', () => {
  for (const code of CODES) {
    const n = D.nick(code, 'en');
    assert.match(n, /^[A-Za-z0-9 ]+$/, code);
    assert.deepEqual(D.forbiddenHits(n), []);
  }
  assert.equal(new Set(CODES.map(c => D.nick(c, 'en'))).size, 30);
  const heavy = Social.planColumns(heavyNight());
  for (const k of ['schedule', 'results']) {
    assert.doesNotMatch(heavy.columns[k].text, CJK);
    const card = enCard(heavy, k, { dense: true });
    assert.doesNotMatch(card, CJK);
    for (const code of CODES) assert.ok(card.includes(D.nick(code, 'en')), k + ' ' + code);
  }
  const one = load();
  one.finals = one.finals.slice(0, 1);
  one.slate = one.slate.slice(0, 1);
  const p = Social.planColumns(one);
  assert.match(p.columns.results.text, /\nET Dec 1: 1 final \(/);
  assert.doesNotMatch(p.columns.results.text, /more final/);
  assert.match(p.columns.schedule.text, /\nET Dec 2: 1 game \(/);
  const four = load();
  four.finals = four.finals.slice(0, 4);
  assert.match(Social.planColumns(four).columns.results.text, /\n1 more final on the card\n/);
});

test('the longest English text still fits X: 15 finals, the six longest team names in the three score lines, three-digit scores, two-digit dates', () => {
  const byLen = CODES.slice().sort((a, b) => D.nick(b, 'en').length - D.nick(a, 'en').length);
  const r = heavyNight();
  r.leagueDay = '2026-12-10';
  r.slateDay = '2026-12-11';
  const rest = CODES.filter(c => !byLen.slice(0, 6).includes(c));
  const order = [...byLen.slice(0, 6), ...rest];
  r.finals = r.finals.map((g, i) => ({ ...g, away: order[2 * i], home: order[2 * i + 1], awayScore: 130 + i, homeScore: 101 + i, tipoff: '2026-12-11T00:00:00Z' }));
  r.slate = r.slate.map((g, i) => ({ ...g, tipoff: '2026-12-12T0' + (i % 4) + ':30:00Z' }));
  const { columns } = Social.planColumns(r);
  const lines = columns.results.text.split('\n');
  assert.equal(lines[2], D.nick(byLen[0], 'en') + ' 130–101 ' + D.nick(byLen[1], 'en'));
  assert.equal(lines[5], '12 more finals on the card');
  assert.ok(columns.results.counts.x_weighted_length_autolink <= 280, String(columns.results.counts.x_weighted_length_autolink));
  assert.ok(columns.schedule.counts.x_weighted_length_autolink <= 280, String(columns.schedule.counts.x_weighted_length_autolink));
  assert.match(columns.schedule.text, /\nET Dec 11: 15 games \(/);
});

test('language contract: new files say lang "en"; a zh-TW file written before the change still verifies as it is; no other mix validates', () => {
  // The file posted on 12/2 and 12/3 is in the repository unchanged and still passes the build check.
  const publishedPath = path.join(__dirname, '../../site/data/social/2026-12-01.json');
  const publishedBytes = fs.readFileSync(publishedPath);
  assert.equal(sha(publishedBytes), '33eaacf7a9775cae1f2d4b3946b2dcdbc169de315111a8f51a17212848ab000f');
  const published = JSON.parse(publishedBytes.toString('utf8'));
  assert.equal('lang' in published, false);
  assert.equal(Social.docLang(published), 'zh-TW');
  assert.equal(published.columns.schedule.marker, 'MOSPORT 今日賽程 · 台北 2026-12-03');
  assert.deepEqual(Social.validateDocument(published), []);
  assert.deepEqual(Social.checkAgainstSource(published, bytes), []);
  // The same source now generates English; the zh-TW wording is only used to verify history.
  const fresh = doc();
  assert.equal(fresh.lang, 'en');
  assert.notEqual(fresh.columns.schedule.text, published.columns.schedule.text);
  assert.equal(fresh.columns.schedule.facts_sha256, published.columns.schedule.facts_sha256);
  assert.equal(fresh.columns.results.facts_sha256, published.columns.results.facts_sha256);
  assert.deepEqual(Social.checkAgainstSource(fresh, bytes), []);
  // lang is "en" or absent. An explicit zh-TW, another language or a non-string is refused.
  for (const bad of ['zh-TW', 'zh', 'EN', '', null, 1]) assert.deepEqual(Social.validateDocument({ ...fresh, lang: bad }), ['LANG'], String(bad));
  // English text without lang (i.e. claiming to be a pre-change file) does not validate, and vice versa.
  const stripped = JSON.parse(JSON.stringify(fresh));
  delete stripped.lang;
  const e1 = Social.validateDocument(stripped);
  assert.ok(e1.includes('COLUMN_SCHEDULE_TITLE') && e1.includes('COLUMN_SCHEDULE_MARKER') && e1.includes('COLUMN_RESULTS_MARKER'), e1.join(','));
  const relabelled = { ...JSON.parse(JSON.stringify(published)), lang: 'en' };
  const e2 = Social.validateDocument(relabelled);
  assert.ok(e2.includes('COLUMN_SCHEDULE_TITLE') && e2.includes('COLUMN_RESULTS_MARKER'), e2.join(','));
  // A consistent zh-TW shape whose text was edited is still caught against the source.
  const edited = JSON.parse(JSON.stringify(published));
  edited.columns.results.text = edited.columns.results.text.replace('溜馬', '騎士');
  assert.deepEqual(Social.checkAgainstSource(edited, bytes), ['COLUMN_RESULTS_TEXT_MISMATCH']);
  // The generator never writes zh-TW, whatever it is asked: buildDocument has no language input.
  assert.equal(Social.buildDocument.length, 4);
  assert.equal(Social.LANG, 'en');
  assert.throws(() => Social.planColumns(load(), 'fr'), /BAD_LANG/);
});

test('emoji series: ET 12/2 keeps every game on all platforms and observes platform budgets', () => {
  const { previewReport } = require('../../scripts/preview-daily-social-copy.js');
  const { results } = previewReport(path.join(__dirname, '../../site/data/daily/2026-12-02.json'));
  const lines = value => value.split('\n').filter(line => /\d+–\d+/.test(line) && !line.startsWith('📝'));
  assert.equal(lines(results.instagram).length, 11);
  assert.ok(results.threads.length > 1);
  assert.ok(results.x.length > 1);
  assert.deepEqual(lines(results.threads.join('\n')), lines(results.instagram));
  assert.deepEqual(lines(results.x.join('\n')), lines(results.instagram));
  assert.ok(results.threads.every(s => s.length <= 500));
  assert.ok(results.threads[0].includes('\n\n#NBA #MOSPORT'));
  assert.equal((results.threads[0].match(/#/g) || []).length, 2);
  assert.ok(results.threads.slice(1).every(s => !s.includes('#')));
  assert.ok(results.x.every((s, i) => s.startsWith((i + 1) + '/' + results.x.length + '\n') &&
    Social.xAutolinkLength(s) <= 280));
  assert.ok(results.x.slice(0, -1).every(s => !s.includes('#')));
  // Instagram: tags are in the caption (not only in a first comment nobody posts): 5 hashtags at most, then accounts.
  const igTags = results.instagram.split('\n').at(-1).split(' ');
  assert.equal(igTags.filter(tag => tag.startsWith('#')).length, 5);
  assert.ok(igTags.filter(tag => tag.startsWith('@')).length > 0 && igTags.filter(tag => tag.startsWith('@')).length <= 20);
  assert.ok(results.instagram.length <= 2200);
  assert.equal(results.instagramComment, igTags.join(' '));
  // Threads as the one post the publisher sends: all 11 games and scores, #NBA #MOSPORT, within 500.
  assert.ok(results.threadsSingle.length <= 500);
  assert.deepEqual(results.threadsSingle.match(/#\w+/g), ['#NBA', '#MOSPORT']);
  const scores = value => (value.match(/\d+–\d+/g) || []);
  assert.deepEqual(scores(results.threadsSingle), scores(lines(results.instagram).join('\n')));
  assert.equal(scores(results.threadsSingle).length, 11);
});

test('emoji series: notes quote published facts; no pick, HIT/MISS or picks total without an official engine pick', () => {
  const { previewReport } = require('../../scripts/preview-daily-social-copy.js');
  const reportPath = path.join(__dirname, '../../site/data/daily/2026-12-03.json');
  const { results, schedule } = previewReport(reportPath);
  assert.match(results.instagram, /\n\n🏀 Heat 125–121 Wizards\n📝 Quarter 4: WAS 33, MIA 42\./);
  assert.match(results.instagram, /🏀 Trail Blazers 118–109 Jazz\n📝 Quarter 2: UTA 29, POR 40\.\n\n🔗 Link in bio → @mosport\.app\n📲 https:\/\/www\.mosport\.app\n\n#NBA #MOSPORT #NBAResults /);
  // The published analysis of these three games carries Magazine's own researchPrediction with a pick and a HIT
  // check. That is not an official pick of the MOSPORT engine (Founder 2026-12-05: engine picks only), and the
  // engine issues none today, so no platform's copy shows a pick, a hit/miss mark or a picks total.
  const index = require('../../scripts/preview-daily-social-copy.js').buildCaptionEvidence().index;
  for (const game of require(reportPath).finals)
    assert.deepEqual([typeof index[game.nbaGameId].pick, index[game.nbaGameId].checkStatus], ['string', 'HIT']);
  for (const text of [results.instagram, results.instagramComment, results.threadsSingle, ...results.threads, ...results.x,
    schedule.instagram, schedule.threadsSingle, ...schedule.threads, ...schedule.x])
    assert.doesNotMatch(text, /🎯|✅|❌|🔥|[Pp]ick|HIT|MISS/);
  // A short slate keeps the full form on Threads: notes and the teams' accounts.
  assert.equal(results.threadsSingle, results.threads[0]);
  assert.match(results.threadsSingle, /📝 Quarter 4: WAS 33, MIA 42\.[\s\S]*\n\n📲 https:\/\/www\.mosport\.app\n\n#NBA #MOSPORT @washwizards/);
  assert.match(schedule.instagram, /🕗 \d\d:\d\d 76ers \(18-5\) @ Hawks \(13-8\)\n📝 PHI plays 2 calendar days after its previous game\./);
  // The results note is the quarter-score sentence only: any other published postgame sentence is never quoted.
  const evidence = require('../../scripts/preview-daily-social-copy.js').buildCaptionEvidence();
  const other = structuredClone(evidence.index);
  for (const flags of Object.values(other)) flags.postgameLines = (flags.postgameLines || []).filter(s => s.id !== 'decisive-quarter');
  assert.doesNotMatch(Social.previewPlatformCopy(require(reportPath), { ...evidence, index: other }).results.instagram, /📝/);
  // Old evidence shapes that still carry a researchPrediction pick change nothing: the builder does not read one.
  const legacy = new Map(Object.keys(evidence.index).map(id => [id, { pick: evidence.index[id].pick, inputs: evidence.records.get(id) }]));
  assert.deepEqual(Social.previewPlatformCopy(require(reportPath), { ...evidence, pregame: legacy }).results, results);
  const withoutEvidence = Social.previewPlatformCopy(require(reportPath));
  assert.doesNotMatch(withoutEvidence.results.instagram, /✅|❌|picks|📝/);
  assert.match(withoutEvidence.results.instagram, /🏀 Heat 125–121 Wizards\n🏀 Cavaliers 116–104 Bulls/);
  assert.doesNotMatch(withoutEvidence.schedule.instagram, /🎯|📝|\(18-5\)/);
});

test('emoji series: a clickable full URL on Threads and X, the bio line on Instagram, an icon on every paragraph, generous tags', () => {
  const { previewReport } = require('../../scripts/preview-daily-social-copy.js');
  const URL = 'https://www.mosport.app';
  for (const day of ['2026-12-02', '2026-12-03', '2026-12-04']) {
    const copies = previewReport(path.join(__dirname, '../../site/data/daily', day + '.json'));
    for (const [column, copy] of Object.entries(copies)) {
      const where = day + ' ' + column;
      const texts = { instagram: copy.instagram, threads: copy.threadsSingle, x: copy.x.join('\n\n') };
      for (const [platform, text] of Object.entries(texts)) {
        // The address appears once, as the full URL: never a bare domain, never without the scheme.
        assert.equal(text.split(URL).length - 1, 1, where + ' ' + platform);
        assert.doesNotMatch(text.replaceAll(URL, '').replaceAll('@mosport.app', ''), /mosport\.app/i, where + ' ' + platform);
        // Every paragraph that is not the tag line starts with an icon, and so does every line inside it.
        const paragraphs = text.split('\n\n').filter(part => !/^(\d+\/\d+\n)?[#@]/.test(part));
        for (const line of paragraphs.join('\n').split('\n').filter(line => !/^\d+\/\d+$/.test(line)))
          assert.match(line, /^(🏁|📅|🏀|🕗|📝|🔗|📲) /u, where + ' ' + platform + ': ' + line);
      }
      // Instagram cannot make a caption link clickable: it points to the bio, and still shows the address.
      assert.match(copy.instagram, /\n\n🔗 Link in bio → @mosport\.app\n📲 [^\n]*https:\/\/www\.mosport\.app\n\n#NBA #MOSPORT #NBA(Results|Schedule)/, where);
      assert.doesNotMatch(texts.threads + texts.x, /Link in bio/, where);
      // Tags: #NBA #MOSPORT everywhere; team hashtags and accounts from the sourced table.
      assert.match(texts.threads, /\n\n#NBA #MOSPORT( @[\w.]+)*$/, where);
      // (on a long slate the accounts and team hashtags give way to the games; the three fixed tags stay)
      assert.match(texts.x, /\n#NBA #MOSPORT #NBA(Results|Schedule)( @\w+)*( #\w+)*$/, where);
      if (copy.x.length === 1) assert.match(texts.x, /#NBA(Results|Schedule)( @\w+)+( #\w+)+$/, where);
      const igTags = copy.instagram.split('\n').at(-1).split(' ');
      assert.ok(igTags.filter(tag => tag.startsWith('#')).length <= 5 && igTags.some(tag => tag.startsWith('@')), where);
      // X counts a URL as 23 whatever its length; every draft post stays within 280 on that count.
      for (const post of copy.x) assert.ok(require('../../scripts/x-text.js').weightedLength(post) <= 280, where);
    }
  }
});

test('Instagram caption on a big night: the whole caption stays within 20 mentions and 30 hashtags, bio line included', () => {
  const { previewReport } = require('../../scripts/preview-daily-social-copy.js');
  const tags = require('../../scripts/nba-team-social-sources.json');
  const mentions = text => text.match(/@[\w.]+/g) || [];
  const hashtags = text => text.match(/#\w+/g) || [];
  const seen = [];
  // Real reports with 10 games or more in a column: ET 12/2 (11 finals, 22 teams) and ET 12/1 (11 on the slate).
  for (const day of ['2026-12-02', '2026-12-01', '2026-11-29']) {
    const report = require(path.join(__dirname, '../../site/data/daily', day + '.json'));
    const copies = previewReport(path.join(__dirname, '../../site/data/daily', day + '.json'));
    for (const [column, games] of [['results', report.finals], ['schedule', report.slate]]) {
      if (games.length < 10) continue;
      const teams = [...new Set(games.flatMap(game => [game.away, game.home]))];
      const withAccount = teams.filter(code => tags[code]?.instagram?.value);
      assert.ok(teams.length >= 20 && withAccount.length >= 20, day + ' ' + column + ': ' + teams.length + ' teams');
      const caption = copies[column].instagram, where = day + ' ' + column;
      seen.push(where);
      // The whole caption, not only its last line.
      assert.ok(caption.includes('🔗 Link in bio → @mosport.app\n'), where);
      assert.equal(mentions(caption).length, 20, where);                       // the account in the bio line + 19 teams
      assert.equal(mentions(caption).filter(m => m === '@mosport.app').length, 1, where);
      assert.equal(new Set(mentions(caption)).size, 20, where);
      assert.ok(hashtags(caption).length <= 30 && hashtags(caption).length <= 5, where);
      assert.ok(caption.length <= 2200, where);
      // Every game is still there; only team accounts past the limit are left out, from the end.
      assert.equal(caption.split('\n').filter(line => /^(🏀|🕗) /u.test(line)).length, games.length, where);
      const last = caption.split('\n').at(-1).split(' ').filter(tag => tag.startsWith('@'));
      assert.deepEqual(last, withAccount.map(code => tags[code].instagram.value).slice(0, 19), where);
      assert.equal(copies[column].instagramComment, caption.split('\n').at(-1), where);
    }
  }
  assert.ok(seen.length >= 2 && seen.includes('2026-12-02 results'), String(seen));

  // The room for teams is what the body leaves, whatever the body holds: a small night is not affected.
  const small = previewReport(path.join(__dirname, '../../site/data/daily/2026-12-03.json')).results.instagram;
  assert.equal(mentions(small).length, 1 + 6);
});

test('results note: the quarter-score line prints only when the published box adds up to the official final', () => {
  const { buildCaptionEvidence } = require('../../scripts/preview-daily-social-copy.js');
  const report = require(path.join(__dirname, '../../site/data/daily/2026-12-03.json'));
  const evidence = buildCaptionEvidence();
  const game = report.finals[0], id = game.nbaGameId;
  assert.deepEqual([game.away, game.awayScore, game.home, game.homeScore], ['WAS', 121, 'MIA', 125]);   // the official final
  const real = evidence.boxes[id];
  const total = (box, side) => box[side].periods.reduce((sum, n) => sum + n, 0);
  assert.deepEqual([real.away.team, total(real, 'away'), real.home.team, total(real, 'home')], ['WAS', 121, 'MIA', 125]);
  const ROW = '🏀 Heat 125–121 Wizards', NOTE = '📝 Quarter 4: WAS 33, MIA 42.', NEXT = '🏀 Cavaliers 116–104 Bulls';
  const texts = published => {
    const { results } = Social.previewPlatformCopy(report, published);
    return [results.instagram, results.threadsSingle, results.threads.join('\n'), results.x.join('\n')];
  };
  // Matching box: the note is under its game on every platform.
  for (const text of texts(evidence)) assert.ok(text.includes(ROW + '\n' + NOTE + '\n' + NEXT));

  const box = change => { const b = structuredClone(real); change(b); return b; };
  const cases = {
    'away total one point high': box(b => { b.away.periods[0] += 1; }),
    'away total one point low': box(b => { b.away.periods[3] -= 1; }),
    'home total one point high': box(b => { b.home.periods[0] += 1; }),
    'home total one point low': box(b => { b.home.periods[3] -= 1; }),
    'both totals off by the same amount (same margin)': box(b => { b.away.periods[1] += 2; b.home.periods[1] += 2; }),
    'totals swapped between the teams': box(b => { [b.away.periods, b.home.periods] = [b.home.periods, b.away.periods]; }),
    'home and away teams swapped': box(b => { [b.away, b.home] = [b.home, b.away]; }),
    'home and away codes swapped, periods in place': box(b => { [b.away.team, b.home.team] = [b.home.team, b.away.team]; }),
    'another team in the away slot': box(b => { b.away.team = 'CHI'; }),
    'no periods': box(b => { b.away.periods = []; b.home.periods = []; }),
    'no box for this game': undefined
  };
  for (const [name, changed] of Object.entries(cases)) {
    const boxes = structuredClone(evidence.boxes);
    if (changed) boxes[id] = changed; else delete boxes[id];
    for (const text of texts({ ...evidence, boxes })) {
      // No note for this game: its row is followed directly by the next game. The other two games keep theirs.
      assert.ok(text.includes(ROW + '\n' + NEXT), name);
      assert.ok(!text.includes('WAS 33'), name);
      assert.equal((text.match(/📝/g) || []).length, 2, name);
      // The score stays the official final of the report. No number of the unmatched box reaches the text.
      const row = text.split('\n').find(line => line.includes('Wizards'));
      assert.equal(row, ROW, name);
      if (changed) for (const side of ['away', 'home']) {
        const sum = total(changed, side);
        if (![121, 125].includes(sum)) assert.ok(!new RegExp('\\b' + sum + '\\b').test(text), name + ': box total ' + sum);
      }
    }
  }
  // No boxes at all: no note anywhere; scores are still the report's.
  for (const text of texts({ ...evidence, boxes: undefined })) {
    assert.doesNotMatch(text, /📝/);
    assert.ok(text.includes(ROW + '\n' + NEXT + '\n🏀 Trail Blazers 118–109 Jazz'));
  }
  // A matching box alone is not enough, and it is never turned into a sentence here: the published quarter-score
  // sentence must exist, the review must be published, and the analysis must belong to this exact fixture.
  const index = change => { const i = structuredClone(evidence.index); change(i[id]); return { ...evidence, index: i }; };
  const editions = change => { const m = new Map(evidence.editions); m.set(id, change({ ...m.get(id) })); return { ...evidence, editions: m }; };
  for (const [name, published] of Object.entries({
    'no quarter-score sentence, other postgame sentences present': index(f => { f.postgameLines = f.postgameLines.filter(s => s.id !== 'decisive-quarter'); assert.ok(f.postgameLines.length > 1); }),
    'no postgame sentences': index(f => { delete f.postgameLines; }),
    'review not published': index(f => { f.postgame = false; }),
    'analysis withheld for this game': index(f => { f.allowAnalysis = false; }),
    'published fixture has another tipoff': editions(e => ({ ...e, tipoff: '2026-12-04T01:00:00Z' })),
    'published fixture has the teams the other way round': editions(e => ({ ...e, away: e.home, home: e.away }))
  })) for (const text of texts(published)) {
    assert.ok(text.includes(ROW + '\n' + NEXT), name);
    assert.equal((text.match(/📝/g) || []).length, 2, name);
  }
});

test('posting statement: a file says truthfully whether its column text is what gets sent', () => {
  const S = require('../../scripts/nba-daily-social.js');
  // One start day for the new copy, shared by the generator and the publisher.
  assert.equal(Social.NEW_COPY_FROM, '2026-12-05');
  assert.equal(S.EMOJI_RESULTS_FROM, Social.NEW_COPY_FROM);
  assert.equal(Social.POSTING_STATEMENT_FROM, '2026-12-06');
  const OLD = 'Threads, Instagram and the manual X draft use each column text byte for byte';
  assert.equal(Social.POSTING_SHARED_TEXT, OLD);
  const NEW = Social.POSTING_PLATFORM_COPY;
  // The new sentence does not claim the column text is sent, and names the receipt fields that record what was.
  assert.doesNotMatch(NEW, /byte for byte/);
  assert.match(NEW, /^Each platform is sent its own copy, built from the published data when the post goes out\. /);
  assert.match(NEW, /publisher receipt records \(textSha256 of the sent text, readbackTextSha256, readbackRewrite\), not column text\./);
  assert.match(NEW, /Column text is the plain-text baseline recomputable from the source$/);
  // Those are the receipt's real field names.
  const publisher = fs.readFileSync(path.join(__dirname, '../../scripts/nba-daily-social.js'), 'utf8');
  for (const field of ['textSha256', 'readbackTextSha256', 'readbackRewrite']) assert.ok(publisher.includes(field + ':') || publisher.includes('.' + field + ' ='), field);
  for (const [day, want] of [['2026-11-29', OLD], ['2026-12-04', OLD], ['2026-12-05', OLD], ['2026-12-06', NEW], ['2026-12-07', NEW], ['2027-01-01', NEW]])
    assert.equal(Social.postingStatement(day), want, day);

  // What the generator writes: the sentence of the file's own league day; everything else about the file is as before.
  const build = day => { const report = { ...load(), leagueDay: day }; return Social.buildDocument(report, Buffer.from(JSON.stringify(report)), fakeImages(), GEN); };
  assert.equal(build('2026-12-04').posting, OLD);
  assert.equal(build('2026-12-06').posting, NEW);
  const before = build('2026-12-04'), after = build('2026-12-06');
  assert.deepEqual(Object.keys(after), Object.keys(before));
  for (const column of Object.keys(after.columns)) assert.deepEqual(Object.keys(after.columns[column]), Object.keys(before.columns[column]));
  // The column text stays the baseline recomputable from the source on a new-copy day: the source check passes.
  const report6 = { ...load(), leagueDay: '2026-12-06' };
  assert.deepEqual(Social.checkAgainstSource(after, Buffer.from(JSON.stringify(report6))), []);
  assert.equal(after.columns.results.text, Social.planColumns(report6).columns.results.text);
  // The gate does not recompute the statement: it describes, it is not a checked fact.
  assert.deepEqual(Social.checkAgainstSource({ ...after, posting: OLD }, Buffer.from(JSON.stringify(report6))), []);

  // Published files. A published file is never rewritten, so this must hold whenever this change is merged:
  // every file carries one of the two sentences; the new one never appears on a day before POSTING_STATEMENT_FROM;
  // and once a file carries the new sentence no later file goes back to the old one. The file of ET 2026-12-05
  // (a new-copy day, published before the new sentence existed) keeps the earlier sentence, byte for byte.
  const dir = path.join(__dirname, '../../site/data/social');
  const docs = fs.readdirSync(dir).filter(name => /^\d{4}-\d\d-\d\d\.json$/.test(name)).sort()
    .map(name => JSON.parse(fs.readFileSync(path.join(dir, name), 'utf8')));
  assert.ok(docs.length >= 4 && docs.some(doc => doc.day === '2026-12-05'));
  for (const doc of docs) {
    assert.ok([OLD, NEW].includes(doc.posting), doc.day);
    if (doc.day < Social.POSTING_STATEMENT_FROM) assert.equal(doc.posting, OLD, doc.day);
  }
  const firstNew = docs.find(doc => doc.posting === NEW);
  if (firstNew) for (const doc of docs) if (doc.day > firstNew.day) assert.equal(doc.posting, NEW, doc.day);
  assert.equal(docs.find(doc => doc.day === '2026-12-05').posting, OLD);
  // That file was rewritten once, by Founder L2 decision of 2026-12-06 20:45 Taipei, to add the 今日賽程 column the
  // season catalogue could not supply when the file was first made. Taking that column out again and putting the
  // earlier build time and daily-file hash back gives the file as it was published (sha256 d142903a…), byte for
  // byte: nothing else in it changed. tests/unit/daily-2026-12-05-slate-rebuild.test.js holds the full proof.
  const was = JSON.parse(fs.readFileSync(path.join(dir, '2026-12-05.json'), 'utf8'));
  delete was.columns.schedule;
  was.generatedAt = '2026-12-06T08:45:36.995Z';
  was.source.sha256 = was.columns.results.source.sha256 = '0af0cdc0e31f98610ac13bb90056a6348c39a2019984fed4b2e3cc14e794a5b2';
  assert.equal(Social.sha256(Buffer.from(JSON.stringify(was, null, 2) + '\n')), 'd142903a936abcb5d767315ad77c50de6b5457e1c67d8477d9b2d40f8e4a51c1');

  // The contract says the same.
  const contract = fs.readFileSync(path.join(__dirname, '../../docs/contracts/DAILY_SOCIAL_V1.md'), 'utf8');
  assert.ok(contract.includes('It is **not** the text that is\n    sent'));
  assert.ok(contract.includes('`textSha256` (sha256 of the text sent), `readbackTextSha256`'));
  assert.ok(contract.includes('`POSTING_STATEMENT_FROM`') && contract.includes('`POSTING_PLATFORM_COPY`'));
});

test('NBA tag table has 30 teams and every enabled tag has a source URL', () => {
  const table = require('../../scripts/nba-team-social-sources.json');
  assert.equal(Object.keys(table).length, 30);
  for (const team of Object.values(table)) {
    for (const [platform, record] of Object.entries(team)) {
      if (record === null) continue;
      assert.match(record.value, platform === 'hashtag' ? /^#[a-z0-9]+$/i : /^@[a-z0-9_.]+$/i);
      assert.ok(['www.nba.com', 'cdn.nba.com', 'www.threads.com', 'www.instagram.com', 'linktr.ee'].includes(new URL(record.source).hostname));
    }
  }
});
