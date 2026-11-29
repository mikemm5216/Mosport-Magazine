'use strict';
const { describe, it, before, after, test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { execFileSync } = require('node:child_process');
const C = require('../../site/js/contracts/contracts.js');
const R = require('../../scripts/nba-daily-report.js');

const root = path.resolve(__dirname, '../..');
const NOW = '2026-11-30T08:30:00Z'; // 16:30 Taipei, 03:30 ET on 2026-11-30

function copySite(tmp) {
  const site = path.join(tmp, 'site');
  fs.cpSync(path.join(root, 'site'), site, { recursive: true });
  return site;
}

function fingerprint(entry) {
  entry.source.contentFingerprint = C.sha256(C.canonical({
    game: entry.game,
    originalUrl: entry.source.originalUrl,
    observedAt: entry.source.observedAt
  }));
  return entry;
}

function fixtureGame(site, id, away, home, tipoff, awayScore, homeScore) {
  const officialUrl = R.officialUrl(away, home, id);
  const observedAt = '2026-11-30T02:15:00.000Z';
  const schedule = fingerprint({
    schema: 'mosport-b/schedule-entry@1',
    mode: 'LIVE',
    validUntil: tipoff,
    game: { gameId: id, away, home, status: 'SCHEDULED', tipoff },
    source: {
      schema: 'mosport-b/source-receipt@1',
      id: 'NBA-SCHEDULE-' + id + '-TEST',
      kind: 'OFFICIAL_FACT',
      originalUrl: officialUrl,
      publisher: 'NBA',
      observedAt: '2026-11-29T08:00:00.000Z',
      rightsStatus: 'LINK_ONLY',
      accessMethod: 'OFFICIAL_PAGE',
      contentFingerprint: '',
      language: 'en',
      verificationState: 'CONFIRMED',
      demo: false
    },
    contextSnapshot: null
  });
  const result = {
    schema: 'mosport-b/game-result@1',
    nbaGameId: id,
    espnGameId: '401000000',
    away, home, awayScore, homeScore,
    status: 'FINAL',
    officialUrl,
    confirmations: { nba: { observedAt }, espn: { observedAt } },
    receiptRef: 'MAG-AUTO-' + id + '-R1'
  };
  const pin = { digest: C.sha256(C.canonical(result)), receiptRef: result.receiptRef };
  assert.equal(C.validateGameResult(result, schedule, pin, NOW).length, 0);
  fs.writeFileSync(path.join(site, 'data/schedules', id + '.json'), JSON.stringify(schedule, null, 2) + '\n');
  fs.writeFileSync(path.join(site, 'data/results', id + '.json'), JSON.stringify(result, null, 2) + '\n');
  return pin;
}

function writePins(site, extra) {
  const pins = { ...require(path.join(root, 'site/js/data/result-pins.js')), ...extra };
  const lines = Object.entries(pins).map(([id, p]) =>
    "    '" + id + "': Object.freeze({ digest: '" + p.digest + "', receiptRef: '" + p.receiptRef + "' })"
  );
  fs.writeFileSync(path.join(site, 'js/data/result-pins.js'),
    "(function (root) {\n  'use strict';\n  var pins = Object.freeze({\n" +
    lines.join(',\n') + "\n  });\n  if (typeof module !== 'undefined' && module.exports) module.exports = pins;\n  else root.MOSPORT_RESULT_PINS = pins;\n})(typeof window !== 'undefined' ? window : globalThis);\n");
  delete require.cache[require.resolve(path.join(site, 'js/data/result-pins.js'))];
}

test('ET 11-29 dry run on current main data skips: no MAG-AUTO finals yet', async () => {
  R.useSiteRoot(path.join(root, 'site'));
  const built = await R.buildReport({ date: '2026-11-29', now: NOW });
  assert.equal(built.report.skip, true);
  assert.equal(built.reason, 'NO_QUALIFYING_FINALS');
  assert.equal(built.report.slate.length, 7); // ET 11-30 slate from the published season
  assert.equal(built.report.finals.length, 0);
});

test('a MAG-AUTO pin on ET 11-29 produces a fact-only English report', async () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'daily-report-'));
  try {
    const site = copySite(tmp);
    const pin = fixtureGame(site, '0022600305', 'MIA', 'CLE', '2026-11-29T20:30:00Z', 112, 108);
    writePins(site, { '0022600305': pin });
    R.useSiteRoot(site);
    const built = await R.buildReport({ date: '2026-11-29', now: NOW });
    assert.equal(built.reason, 'READY');
    assert.equal(built.report.finals.length, 1);
    assert.equal(built.report.finals[0].awayScore, 112);
    assert.equal(built.report.finals[0].receiptRef, 'MAG-AUTO-0022600305-R1');
    assert.match(built.report.copy.threads, /MOSPORT daily report · 2026-11-29/);
    assert.match(built.report.copy.threads, /MIA 112–108 CLE/);
    assert.match(built.report.copy.threads, /utm_source=threads/);
    assert.match(built.report.copy.instagram, /utm_source=instagram/);
    assert.ok(built.report.copy.threads.length <= 500);
    assert.doesNotMatch(built.report.copy.threads, /win probability|I think|exclusive/i);
    const written = await R.writeReport(built.report, { skipCard: true });
    assert.equal(written.wrote, true);
    const saved = JSON.parse(fs.readFileSync(path.join(site, 'data/daily/2026-11-29.json'), 'utf8'));
    assert.equal(saved.finals[0].home, 'CLE');
    const idx = JSON.parse(fs.readFileSync(path.join(site, 'data/daily/index.json'), 'utf8'));
    assert.deepEqual(idx.days, ['2026-11-29']);
    assert.equal(idx.latest, '2026-11-29');
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
    R.useSiteRoot(path.join(root, 'site'));
  }
});

test('existing NBA-R1 pins are not treated as MAG-AUTO finals', async () => {
  R.useSiteRoot(path.join(root, 'site'));
  const { finals, blocked } = R.qualifyingFinals('2026-11-27', '2026-11-28T20:00:00Z');
  assert.equal(finals.length, 0);
  assert.ok(blocked.some(b => b.code === 'NOT_MAG_AUTO' || b.code === 'SCHEDULE_MISSING' || b.code === 'RESULT_CHRONOLOGY' || b.code === 'NOT_MAG_AUTO'));
});
