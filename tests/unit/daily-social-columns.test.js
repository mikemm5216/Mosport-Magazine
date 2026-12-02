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

test('今日賽程: marker, slate count and Taipei first tipoff, card note, link; exact 12/3 wording', () => {
  const c = doc().columns.schedule;
  assert.equal(c.text, [
    'MOSPORT 今日賽程 · 台北 2026-12-03',
    '美東 12/2 共 11 場（NBA 官方賽程）',
    '台灣時間 12/3 08:00 首場開打',
    '完整賽程見圖（台灣時間，左客右主）',
    'www.mosport.app',
    '#NBA #MOSPORT'
  ].join('\n'));
  assert.equal(c.marker, 'MOSPORT 今日賽程 · 台北 2026-12-03');
  assert.equal(c.taipeiDate, '2026-12-03');
  assert.equal(c.slateDay, '2026-12-02');
  assert.equal(c.leagueDay, '2026-12-01');
  assert.equal(c.firstTipoff, '2026-12-03T00:00:00Z');
  assert.equal(c.publishTargetTaipei, '2026-12-03T07:00:00+08:00');
  assert.deepEqual(c.games, load().slate.map(g => g.nbaGameId));
});

test('昨日賽果: marker, count, the first three finals exactly as the source, remainder pointer, link', () => {
  const c = doc().columns.results;
  const r = load();
  const lines = c.text.split('\n');
  assert.equal(lines[0], 'MOSPORT 昨日賽果 · 美東 2026-12-01');
  assert.equal(lines[1], '美東 12/1 共 8 場終場（官方 NBA 賽果，ESPN 交叉核對）');
  assert.deepEqual(lines.slice(2, 5), ['溜馬 124–107 騎士', '灰熊 97–103 76人', '老鷹 100–105 熱火']);
  assert.deepEqual(lines.slice(2, 5), r.finals.slice(0, 3).map(D.scoreLine));
  assert.equal(lines[5], '其餘 5 場比分見圖');
  assert.deepEqual(lines.slice(6), ['www.mosport.app', '#NBA #MOSPORT']);
  assert.equal(c.taipeiDate, '2026-12-02');
  assert.equal(c.publishTargetTaipei, '2026-12-02T17:30:00+08:00');
  assert.deepEqual(c.games, r.finals.map(g => g.nbaGameId));
});

test('scores come only from the source finals: every number in the text and on the card matches; no highlight invented', () => {
  const r = load();
  const text = doc().columns.results.text;
  for (const line of text.split('\n').filter(l => /\d+–\d+/.test(l))) {
    const g = r.finals.find(f => D.scoreLine(f) === line);
    assert.ok(g, 'score line not in source: ' + line);
  }
  const plan = Social.planColumns(r);
  const html = D.cardHtml(plan.facts, { ...plan.columns.results.card, marker: plan.columns.results.marker, page: 1, pages: 1, logoMode: 'prototype' });
  const cards = [...html.matchAll(/data-game="(\d+)" data-away="(\w+)" data-home="(\w+)" data-away-score="(\d+)" data-home-score="(\d+)"/g)]
    .map(m => [m[1], m[2], m[3], Number(m[4]), Number(m[5])]);
  assert.deepEqual(cards, r.finals.map(g => [g.nbaGameId, g.away, g.home, g.awayScore, g.homeScore]));
  assert.doesNotMatch(html, /class="hl"/);
  assert.ok(html.includes('MOSPORT 昨日賽果 · 美東 2026-12-01'));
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
    assert.equal(JSON.stringify(d).includes('今日賽程'), false);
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
  assert.deepEqual(Social.parseMarker(d.columns.schedule.text), { column: 'schedule', day: '2026-12-03', marker: d.columns.schedule.marker });
  assert.deepEqual(Social.parseMarker('Correction [abc] · ' + d.columns.results.text), { column: 'results', day: '2026-12-01', marker: d.columns.results.marker });
  assert.equal(Social.parseMarker('MOSPORT daily report · 2026-12-01'), null);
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

test('column wording: no 今晚 / 昨夜 in the shared text; each card is titled with its column name', () => {
  const plan = Social.planColumns(load());
  for (const c of Object.values(plan.columns)) assert.doesNotMatch(c.text, /今晚|昨夜|今夜/);
  const card = k => D.cardText(D.cardHtml(plan.facts, { ...plan.columns[k].card, marker: plan.columns[k].marker, title: plan.columns[k].title, page: 1, pages: 1, dense: k === 'schedule', logoMode: 'prototype' }));
  const sched = card('schedule'), res = card('results');
  assert.match(sched, /今日賽程/);
  assert.doesNotMatch(sched, /今晚/);
  assert.match(res, /昨日賽果/);
  assert.doesNotMatch(res, /昨夜/);
  assert.deepEqual(D.forbiddenHits(sched + ' ' + res), []);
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
