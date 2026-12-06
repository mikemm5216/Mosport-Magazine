/* The ET 2026-12-05 daily report and its social file were rebuilt once (Founder L2 decision, 2026-12-06 20:45
   Taipei). When they were first published the season catalogue stopped at 0022601204, so the report froze
   "Tonight: None listed" for ET 12/6 and the social file had no 今日賽程 column. The catalogue now holds that
   night's seven games (scripts/nba-season-catalog.js), and the report's slate has to say so or the public build
   refuses it (DAILY_SLATE_MISMATCH).

   The results column of that social file had already been posted. These tests prove, by hash, that it was not
   touched: what changed is the slate and what follows from it, and nothing else. */
'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const Report = require('../../scripts/nba-daily-report.js');
const Social = require('../../scripts/daily-social-columns.js');
const Poster = require('../../scripts/nba-daily-social.js');

const SITE = path.join(__dirname, '../../site');
const sha = bytes => crypto.createHash('sha256').update(bytes).digest('hex');
const bytes = rel => fs.readFileSync(path.join(SITE, rel));
const json = rel => JSON.parse(bytes(rel).toString('utf8'));
const file = doc => Buffer.from(JSON.stringify(doc, null, 2) + '\n');
// As published on main before the rebuild (commit 3ac49cd).
const PUBLISHED = {
  daily: '0af0cdc0e31f98610ac13bb90056a6348c39a2019984fed4b2e3cc14e794a5b2',
  social: 'd142903a936abcb5d767315ad77c50de6b5457e1c67d8477d9b2d40f8e4a51c1',
  resultsCard: '02ef3adcf22012db1f1a6a01b22239f3fd9af02a9eb5b5ffa86d9e4f0fef0495',
  dailyGeneratedAt: '2026-12-06T08:45:35.700Z',
  socialGeneratedAt: '2026-12-06T08:45:36.995Z',
  dailyCard: 'f4ce63177f8104ccafe388e10e4dc324214a4b3675baaebe70bb2f2780711c47'
};
const NIGHT = ['0022601205', '0022601206', '0022601207', '0022601208', '0022601209', '0022601210', '0022601211'];

test('the daily report differs from the published one only in its slate and what is derived from the slate', () => {
  const now = json('data/daily/2026-12-05.json');
  assert.equal(sha(file(now)), sha(bytes('data/daily/2026-12-05.json')), 'layout');
  assert.deepEqual([now.leagueDay, now.slateDay, now.finals.length], ['2026-12-05', '2026-12-06', 1]);
  assert.deepEqual(now.slate.map(g => g.nbaGameId), NIGHT);
  assert.equal(now.card.sha256, sha(bytes(now.card.file)));

  // Put the four slate-derived values back as they were and the published bytes come out again.
  const tonight = text => text.replace(/Tonight: [^\n]+/, 'Tonight: None listed.').replace(/Tonight \(ET\):\n(?:• [^\n]+\n)+/, 'Tonight (ET):\n• None listed.\n');
  const was = { ...now, generatedAt: PUBLISHED.dailyGeneratedAt, slate: [],
    copy: { ...now.copy, threads: tonight(now.copy.threads), instagram: tonight(now.copy.instagram), x: tonight(now.copy.x) },
    card: { ...now.card, sha256: PUBLISHED.dailyCard } };
  assert.deepEqual(Object.keys(was), Object.keys(now));
  assert.equal(sha(file(was)), PUBLISHED.daily);

  // The slate is the repository's slate for that night, and the copy is the generator's copy for it.
  Report.useSiteRoot(SITE);
  assert.equal(Report.slateDrift(now.slate, Report.tonightSlate('2026-12-06')), null);
  const copy = Report.buildCopy(now.leagueDay, now.finals, now.slate);
  assert.deepEqual([now.copy.threads, now.copy.instagram], [copy.threads, copy.instagram]);
});

test('the posted results column is unchanged: same text, same card, same posting hash', () => {
  const doc = json('data/social/2026-12-05.json');
  const daily = bytes('data/daily/2026-12-05.json');
  assert.deepEqual(Object.keys(doc.columns).sort(), ['results', 'schedule']);
  assert.deepEqual(Social.checkAgainstSource(doc, daily), []);

  // The card that was posted is the file in the repository, and the column still names it.
  assert.equal(sha(bytes('data/social/2026-12-05-results.jpg')), PUBLISHED.resultsCard);
  assert.equal(doc.columns.results.image.sha256, PUBLISHED.resultsCard);
  assert.equal(doc.columns.results.generatedAt, PUBLISHED.socialGeneratedAt);

  // Without the new column, and with the build time and the daily-file hash it pointed at, it is the published file.
  const was = JSON.parse(JSON.stringify(doc));
  delete was.columns.schedule;
  was.generatedAt = PUBLISHED.socialGeneratedAt;
  was.source.sha256 = was.columns.results.source.sha256 = PUBLISHED.daily;
  assert.equal(sha(file(was)), PUBLISHED.social);
  // The only value of the results column that moved is that pointer, which now names the rebuilt daily file.
  assert.equal(doc.columns.results.source.sha256, sha(daily));
  assert.equal(doc.source.sha256, sha(daily));

  // What the poster compares with its receipts: the column hash, then the text built for each platform when the
  // post goes out. The Instagram text is the one the 2026-12-06 18:11 Taipei receipt recorded (86f7f38f…).
  const entry = doc.columns.results;
  const base = sha(JSON.stringify(['results', entry.marker, entry.text, entry.facts_sha256]));
  assert.equal(base.slice(0, 16), '86b9874bd6c9559a');
  const copy = Poster.resultsCutover('results', JSON.parse(daily.toString('utf8')), entry);
  assert.equal(sha(copy.instagram).slice(0, 16), '86f7f38f2fddd880');
  assert.equal(sha(copy.threads).slice(0, 16), 'db69d4c60224c856');
  assert.equal(sha(JSON.stringify([base, copy.instagram, copy.threads])).slice(0, 16), '1bac1196f24ec80d');
});

test('the added column is the 今日賽程 of ET 12/6, built from the rebuilt report', () => {
  const doc = json('data/social/2026-12-05.json');
  const col = doc.columns.schedule;
  assert.deepEqual([col.column, col.leagueDay, col.slateDay, col.taipeiDate, col.firstTipoff], ['schedule', '2026-12-05', '2026-12-06', '2026-12-07', '2026-12-06T20:30:00Z']);
  assert.deepEqual(col.games, NIGHT);
  assert.equal(col.image.sha256, sha(bytes(col.image.file)));
  assert.equal(col.text, Social.planColumns(json('data/daily/2026-12-05.json')).columns.schedule.text);
  assert.match(col.text, /^MOSPORT Today's Games · Taipei 2026-12-07\nET Dec 6: 7 games \(Official NBA schedule\)\nFirst tipoff Dec 7 04:30 Taipei time\n/);
});
