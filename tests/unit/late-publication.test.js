/* Late publication of one pregame page (Founder decision 2026-12-06 12:30 Asia/Taipei).
   BOS@DET 0022601201 was captured by the 04:16 Taipei run, four hours before tip-off, but verify failed on
   DAILY_SLATE_MISMATCH (fixed by #149 after tip-off), so the capture never reached main. The two files of that
   capture are published as they were, with a note. This is a register of single exceptions, not a new mode of
   the pregame flow. */
'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const http = require('node:http');

const root = path.resolve(__dirname, '../..');
const Build = require('../../scripts/build-public-release.js');
const Results = require('../../scripts/nba-daily-results.js');
const Report = require('../../scripts/nba-daily-report.js');

const ID = '0022601201';
const NOTE = 'Note: published after tip-off because of a pipeline delay. This pregame page was captured before tip-off, at 04:16 Taipei on Dec 6.';
const EVIDENCE = path.join(root, 'docs/reports/2026-12-06-backfill-0022601201');
const sha = bytes => crypto.createHash('sha256').update(bytes).digest('hex');
const read = rel => fs.readFileSync(path.join(root, 'site', rel));
const json = rel => JSON.parse(read(rel));
const register = () => json('data/late-publications.json');

/** The content the 04:16 run wrote for one new file, taken from its data.patch. */
function fromPatch(file) {
  const patch = fs.readFileSync(path.join(EVIDENCE, 'data.patch'), 'utf8');
  const start = patch.indexOf('diff --git a/' + file + ' b/' + file + '\n');
  assert.ok(start >= 0, file);
  const next = patch.indexOf('\ndiff --git ', start + 1);
  const body = patch.slice(start, next < 0 ? undefined : next + 1).split('\n');
  assert.ok(body.includes('new file mode 100644') && body.includes('--- /dev/null'), file + ' is a new file in the patch');
  return body.slice(body.findIndex(line => line.startsWith('@@ ')) + 1).filter(line => line.startsWith('+')).map(line => line.slice(1)).join('\n') + '\n';
}

test('the register holds exactly this one game: every further late publication needs its own decision and test', () => {
  const doc = register();
  assert.equal(doc.schema, 'mosport-b/late-publication@1');
  assert.deepEqual(Object.keys(doc.games), [ID]);
  assert.equal(doc.games[ID].note.en, NOTE);
  assert.equal(doc.games[ID].reason, 'PIPELINE_DELAY');
  assert.match(doc.games[ID].authority, /Founder decision 2026-12-06 12:30 Asia\/Taipei/);
});

test('what is published is the 04:16 capture, not a recomputation: schedule byte for byte, pregame block and pick unchanged', () => {
  const entry = register().games[ID];
  // The evidence kept in the repository is the run's own artifact.
  assert.equal(sha(fs.readFileSync(path.join(EVIDENCE, 'data.patch'))), entry.evidence.dataPatchSha256);
  assert.equal(sha(fs.readFileSync(path.join(EVIDENCE, 'report.json'))), entry.evidence.reportSha256);
  const run = JSON.parse(fs.readFileSync(path.join(EVIDENCE, 'report.json'), 'utf8'));
  const captured = run.days.flatMap(day => day.games).find(game => game.gameId === ID);
  assert.deepEqual([run.step, run.mode, run.startedAt, captured.state, captured.page.observedAt],
    ['pregame', 'WRITE', '2026-12-05T20:16:54.567Z', 'CAPTURED', entry.observedAt]);

  // Schedule: the file on the site is the patch's file, byte for byte (a schedule file never changes afterwards).
  const schedule = fromPatch('site/data/schedules/' + ID + '.json');
  assert.equal(read('data/schedules/' + ID + '.json').toString('utf8'), schedule);
  assert.equal(sha(Buffer.from(schedule)), entry.scheduleSha256);

  // Analysis: its pregame block is the patch's, whatever a later result adds to the file's postgame block.
  const then = JSON.parse(fromPatch('site/data/analysis/' + ID + '.json')), now = json('data/analysis/' + ID + '.json');
  assert.deepEqual(now.pregame, then.pregame);
  assert.deepEqual([now.nbaGameId, now.away, now.home, now.tipoffAt], [ID, 'BOS', 'DET', '2026-12-06T00:30:00Z']);
  assert.deepEqual(then.pregame, captured.analysis.pregame);
  const prediction = now.pregame.researchPrediction;
  assert.deepEqual([prediction.rule, prediction.pick, prediction.lockedAt], ['season-record@1', 'DET', '2026-12-05T20:17:15.283Z']);
  // ...and it is the pinned one, with the pin the same run wrote.
  const pin = Build.loadPregamePins()[ID];
  assert.equal(pin, '58424379683d532f876aa2ff3b04bbf09f8e9baa484a3cda33fb9cb70dface7a');
  assert.equal(Results.pregameDigest(now), pin);
  assert.match(fs.readFileSync(path.join(EVIDENCE, 'data.patch'), 'utf8'), new RegExp("\\+    '" + ID + "': '" + pin + "'"));
  // Everything in it predates tip-off; the backfill itself is after it and says so.
  const tip = Date.parse(entry.tipoffAt);
  for (const at of [entry.observedAt, entry.capturedAt, now.pregame.frozenAt, prediction.lockedAt, ...now.pregame.sources.map(s => s.observedAt)])
    assert.ok(Date.parse(at) < tip, at);
  assert.ok(Date.parse(entry.backfilledAt) > tip);
});

test('the public build reads the register and gives the reader the note for this game only', () => {
  assert.deepEqual(Build.latePublications(), { [ID]: NOTE });
  const out = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'mosport-late-')), 'public');
  Build.build(out, { readerV3Home: true });
  const config = fs.readFileSync(path.join(out, 'js/production-config.js'), 'utf8');
  assert.equal(config.split('"lateNote"').length - 1, 1);
  assert.ok(config.includes('"lateNote":' + JSON.stringify(NOTE)));
  assert.ok(fs.existsSync(path.join(out, 'data/analysis', ID + '.json')));
  fs.rmSync(path.dirname(out), { recursive: true, force: true });
});

/** A scratch site with only what the register check reads; files are written fresh (writable in the workflow). */
function scratch(t, edit = {}) {
  const site = fs.mkdtempSync(path.join(os.tmpdir(), 'mosport-late-site-'));
  t.after(() => fs.rmSync(site, { recursive: true, force: true }));
  const files = { 'data/late-publications.json': register(), ['data/schedules/' + ID + '.json']: json('data/schedules/' + ID + '.json'),
    ['data/analysis/' + ID + '.json']: JSON.parse(fromPatch('site/data/analysis/' + ID + '.json')) };
  for (const [rel, value] of Object.entries(files)) {
    fs.mkdirSync(path.dirname(path.join(site, rel)), { recursive: true });
    const bytes = rel.includes('schedules') ? read(rel) : Buffer.from(JSON.stringify(value, null, 2) + '\n');
    fs.writeFileSync(path.join(site, rel), bytes);
  }
  for (const [rel, change] of Object.entries(edit)) {
    const file = path.join(site, rel);
    if (change === null) { fs.rmSync(file); continue; }
    const value = JSON.parse(fs.readFileSync(file, 'utf8'));
    change(value);
    fs.writeFileSync(file, JSON.stringify(value, null, 2) + '\n');
  }
  return site;
}

test('a register entry that its files do not back blocks the build', t => {
  assert.deepEqual(Build.latePublications(scratch(t)), { [ID]: NOTE });
  const REG = 'data/late-publications.json', SCHED = 'data/schedules/' + ID + '.json', AN = 'data/analysis/' + ID + '.json';
  const game = change => ({ [REG]: doc => change(doc.games[ID]) });
  const refused = {
    'captured after tip-off': [game(g => { g.capturedAt = '2026-12-06T00:31:00.000Z'; }), 'NOT_CAPTURED_BEFORE_TIPOFF'],
    'captured exactly at tip-off': [game(g => { g.capturedAt = '2026-12-06T00:30:00.000Z'; }), 'NOT_CAPTURED_BEFORE_TIPOFF'],
    'observation after the capture': [game(g => { g.observedAt = '2026-12-05T20:18:00.000Z'; }), 'NOT_CAPTURED_BEFORE_TIPOFF'],
    'backfill dated before tip-off (it would pass as an ordinary pregame)': [game(g => { g.backfilledAt = '2026-12-05T23:00:00Z'; }), 'NOT_LATE'],
    'no authority': [game(g => { g.authority = ' '; }), 'AUTHORITY'],
    'another reason': [game(g => { g.reason = 'EDITORIAL_CHOICE'; }), 'AUTHORITY'],
    'the note claims another time': [game(g => { g.note.en = NOTE.replace('04:16', '07:24'); }), 'NOTE'],
    'the note claims another day': [game(g => { g.note.en = NOTE.replace('Dec 6', 'Dec 5'); }), 'NOTE'],
    'the note says something else': [game(g => { g.note.en = 'Note: the pick was recorded before tip-off at 07:24 Taipei (record 6042a6e).'; }), 'NOTE'],
    'the note has extra text': [game(g => { g.note.en = NOTE + ' Trust us.'; }), 'NOTE'],
    'a second language slips in': [game(g => { g.note.zh = '備註'; }), 'NOTE'],
    'another pregame digest': [game(g => { g.pregameDigest = 'f'.repeat(64); }), 'PREGAME_NOT_THE_PINNED_ONE'],
    'a schedule edited after the capture (observation time moved)': [{ [SCHED]: s => { s.source.observedAt = '2026-12-06T05:00:00.000Z'; } }, 'SCHEDULE_NOT_THE_CAPTURED_ONE'],
    'a schedule edited after the capture (one byte)': [{ [SCHED]: s => { s.source.language = 'EN'; } }, 'SCHEDULE_NOT_THE_CAPTURED_ONE'],
    'the pick flipped after the fact': [{ [AN]: a => { a.pregame.researchPrediction.pick = 'BOS'; } }, 'PREGAME_NOT_THE_PINNED_ONE'],
    'a record changed after the fact': [{ [AN]: a => { a.pregame.facts.away.wins = 15; } }, 'PREGAME_NOT_THE_PINNED_ONE'],
    'the pregame refrozen later': [{ [AN]: a => { a.pregame.frozenAt = '2026-12-06T05:00:00.000Z'; } }, 'ANALYSIS_MISMATCH'],
    'the pick relocked later': [{ [AN]: a => { a.pregame.researchPrediction.lockedAt = '2026-12-06T05:00:00.000Z'; } }, 'ANALYSIS_MISMATCH'],
    'no analysis file': [{ [AN]: null }, 'FILES_MISSING'],
    'no schedule file': [{ [SCHED]: null }, 'FILES_MISSING'],
    'a game that is not in the season': [{ [REG]: doc => { doc.games.x = doc.games[ID]; } }, 'SHAPE'],
    'another schema': [{ [REG]: doc => { doc.schema = 'mosport-b/late-publication@2'; } }, 'SHAPE']
  };
  for (const [name, [edit, reason]] of Object.entries(refused))
    assert.throws(() => Build.latePublications(scratch(t, edit)), new RegExp('^Error: LATE_PUBLICATION_INVALID: \\S+ ' + reason), name);
  // A game added to the register without its captured files does not get a note; it stops the build.
  assert.throws(() => Build.latePublications(scratch(t, { [REG]: doc => { doc.games['0022601204'] = { ...doc.games[ID] }; } })),
    /^Error: LATE_PUBLICATION_INVALID: 0022601204 FILES_MISSING/);
});

test('the pregame flow is unchanged: this game could not have been captured by it after tip-off, and the results step accepts the saved capture', () => {
  const schedule = json('data/schedules/' + ID + '.json');
  // The results step's own check on a saved pregame, at times after tip-off (tonight's final and later).
  for (const now of ['2026-12-06T03:30:00.000Z', '2026-12-06T08:40:00.000Z', '2026-12-07T08:40:00.000Z'])
    assert.doesNotThrow(() => Results.assertSavedPregame(schedule, now), now);
  // A schedule "observed" after tip-off, which is what a capture run at backfill time would have produced, is
  // not a saved pregame for the results step: the late path cannot be used to make one.
  const after = { ...schedule, source: { ...schedule.source, observedAt: '2026-12-06T05:30:00.000Z' } };
  assert.throws(() => Results.assertSavedPregame(after, '2026-12-06T08:40:00.000Z'), /PREGAME_SCHEDULE_NOT_PER_GAME_PREGAME/);
  // The capture step still stops inside its margin of tip-off (nba-daily-results.js; behaviour covered in
  // tests/unit/nba-daily-results.test.js "TOO_CLOSE_TO_TIPOFF"): nothing in this change touches that file.
  const source = fs.readFileSync(path.join(root, 'scripts/nba-daily-results.js'), 'utf8');
  assert.ok(source.includes("if (instant(page.observedAt) + PREGAME_MARGIN_MS > instant(card.tipoff)) throw new Blocked('TOO_CLOSE_TO_TIPOFF');"));
  assert.ok(!/late-publications|latePublication/.test(source));
  // The daily gate: the ET 12/4 report froze this game from the season catalogue; with its capture saved, the
  // repository's slate still matches the frozen one.
  const report = json('data/daily/2026-12-04.json');
  assert.deepEqual(report.slate.map(g => g.nbaGameId), [ID, '0022601204']);
  assert.equal(Report.slateDrift(report.slate, Report.tonightSlate(report.slateDay)), null);
  assert.deepEqual(Report.tonightSlate(report.slateDay).map(g => g.scheduleSource), ['pregame', 'pregame']);
});

test('reader: the note is shown on this game\'s pregame page and card, and on no other game', async () => {
  const { chromium } = require('playwright');
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'mosport-late-ui-')), out = path.join(dir, 'public');
  Build.build(out, { readerV3Home: true });
  const types = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript', '.css': 'text/css', '.json': 'application/json', '.svg': 'image/svg+xml', '.woff2': 'font/woff2' };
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
    for (const [width, lang] of [[1440, 'en'], [390, 'zh']]) {
      const page = await (await browser.newContext({ viewport: { width, height: 900 } })).newPage();
      const errors = [];
      page.on('pageerror', e => errors.push(e.message));
      await page.clock.setFixedTime(new Date('2026-12-06T06:00:00Z'));
      await page.goto(base + 'reader-v3.html?lang=' + lang + '&game=' + ID, { waitUntil: 'networkidle' });
      const note = page.locator('#analysis-pregame [data-late-note]');
      await note.waitFor();
      assert.equal(await note.count(), 1);
      assert.equal((await note.textContent()).trim(), NOTE);
      assert.ok(await note.isVisible());
      assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), 'no horizontal overflow at ' + width);
      // The capture itself is on the page as it was: frozen time, both records, the research prediction.
      const text = await page.locator('#analysis-pregame').innerText();
      assert.match(text, /14/);
      assert.match(text, lang === 'en' ? /Pistons/ : /活塞|Pistons/);
      if (process.env.LATE_NOTE_SHOT) await page.locator('#analysis-pregame').screenshot({ path: process.env.LATE_NOTE_SHOT + '-' + lang + '-' + width + '.png' });
      // Another game of the same night, captured and published in time, has no note.
      await page.goto(base + 'reader-v3.html?lang=' + lang + '&game=0022601204', { waitUntil: 'networkidle' });
      await page.locator('#analysis-pregame').waitFor();
      assert.equal(await page.locator('[data-late-note]').count(), 0);
      assert.deepEqual(errors, []);
      await page.context().close();
    }
  } finally {
    await browser.close();
    server.close();
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
