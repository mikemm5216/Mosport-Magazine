'use strict';
/* Single-game social posts (scripts/focus-social.js, docs/contracts/FOCUS_SOCIAL_V1.md) and the read-only checks
 * of A's editorial handoff (scripts/a-editorial-handoff.js; A contract Mosport-NBA #201).
 *
 * Fixtures. REAL: A's real 0022600319 research-display delivery in data/a-handoff (PREVIEW_ONLY).
 * SYNTHETIC, test only, never a delivery and never to be published: the same file with publicationEligibility
 * set to PUBLIC, every postgame review, every focus list and every approval entry below. A has delivered no
 * focus.json, no postgame-review.json and no PUBLIC research-display at the time of writing. */
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const crypto = require('node:crypto');
const Focus = require('../../scripts/focus-social.js');
const A = require('../../scripts/a-editorial-handoff.js');
const Social = require('../../scripts/daily-social-columns.js');
const S = require('../../scripts/nba-daily-social.js');
const C = require('../../site/js/contracts/contracts.js');
const { weightedLength } = require('../../scripts/x-text.js');
const { focusSocialGate, socialGate } = require('../../scripts/build-public-release.js');

const REPO = path.join(__dirname, '../..');
const ID = '0022600319', DATE = '2026-12-01';
const GAME = { id: ID, away: 'IND', home: 'CLE', tipoff: '2026-12-02T00:00:00.000Z' };
const REAL = JSON.parse(fs.readFileSync(path.join(REPO, 'data/a-handoff', DATE, ID, 'research-display.json'), 'utf8'));
const NOW = '2026-12-01T09:00:00.000Z'; // after A filed (08:32:57Z), before tipoff
const sha = b => crypto.createHash('sha256').update(b).digest('hex');
const aBytes = raw => Buffer.from(C.canonical(raw) + '\n');
const digest = raw => C.sha256(C.canonical(raw));
// Minimal JPEG header with an SOF0 segment carrying 1080x1350 (enough for jpegSize).
const JPEG = Buffer.from([0xFF, 0xD8, 0xFF, 0xC0, 0x00, 0x11, 0x08, 1350 >> 8, 1350 & 255, 1080 >> 8, 1080 & 255, 3, 1, 0x22, 0, 2, 0x11, 1, 3, 0x11, 1, 0xFF, 0xD9]);
const image = { bytes: JPEG, width: 1080, height: 1350 };
const APPROVAL = { by: 'media-desk (synthetic)', at: '2026-12-01T08:50:00.000Z', ref: 'https://github.com/mikemm5216/Mosport-Magazine/issues/35' };
const A_COMMIT = '3b6cc73bec21294a7334363ec7fd0a3ecfa13270';

const publicResearch = (edit = r => r) => edit({ ...structuredClone(REAL), publicationEligibility: 'PUBLIC' });
const entryFor = (kind, raw, extra = {}) => ({ nbaGameId: ID, date: DATE, kind, sha256: digest(raw), aCommit: A_COMMIT, approval: APPROVAL, ...extra });
function pregameInput(raw = publicResearch(), extra = {}) {
  return { kind: 'pregame', game: GAME, entry: entryFor('pregame', raw), aBytes: aBytes(raw), now: NOW, ...extra };
}
const FINAL = { schema: 'mosport-b/game-result@1', nbaGameId: ID, away: 'IND', home: 'CLE', awayScore: 124, homeScore: 107, status: 'FINAL' };
const REVIEW_NOW = '2026-12-02T08:00:00.000Z';
const REVIEW_APPROVAL = { ...APPROVAL, at: '2026-12-02T07:30:00.000Z' };
const BODY = 'Indiana led after every quarter. The record desk had Cleveland.';
function review(edit = r => r) {
  return edit({
    schema: 'mosport-a/postgame-review@1', leagueDate: DATE, nbaGameId: ID, tipoffAt: GAME.tipoff, draftedAt: '2026-12-02T04:00:00.000Z',
    result: { schema: 'mosport-a/nba-official-result@1', receiptSha256: sha('synthetic result receipt'), producedAt: '2026-12-02T03:00:00.000Z' },
    analysis: { status: 'UNAVAILABLE' }, body: BODY
  });
}
const issued = r => ({ ...r, pregame: { schema: 'mosport-a/handoff-projection@1', projectionSha256: sha('synthetic projection'), savedAt: '2026-12-01T08:30:00.000Z' },
  analysis: { status: 'A_ISSUED', schema: 'mosport-a/research-display@1', projectionDigest: digest(publicResearch()) } });
const publication = (at = '2026-12-01T09:10:00.000Z', projectionDigest = digest(publicResearch())) => ({ pregamePublication: { projectionDigest,
  posts: [{ platform: 'threads', permalink: 'https://www.threads.net/@mosport.app/post/synthetic', publishedAt: at }] } });
function reviewInput(raw = review(), entryExtra = {}, extra = {}) {
  return { kind: 'review', game: GAME, final: FINAL, entry: { ...entryFor('review', raw, entryExtra), approval: REVIEW_APPROVAL }, aBytes: aBytes(raw), now: REVIEW_NOW, ...extra };
}
const blocked = (fn, code) => assert.throws(fn, err => { assert.equal(err.code, code, err.message); return true; });

/* ---------- pregame ---------- */
test('pregame: exact English text from A\'s shown desks only; nothing is derived', () => {
  const p = Focus.planPost(pregameInput());
  assert.equal(p.text, [
    'MOSPORT Focus Game · IND at CLE · ET 2026-12-01',
    'Pacers at Cavaliers, tipoff Dec 2 08:00 Taipei time',
    '@RecordNerd picks Cavaliers. Season record: Pacers 6–14, Cavaliers 9–11',
    'www.mosport.app',
    '#NBA #MOSPORT'
  ].join('\n'));
  assert.equal(p.column, 'focus-pregame-0022600319');
  assert.equal(p.title, 'Focus Game');
  assert.equal(p.leagueDate, DATE);
  assert.equal(p.taipeiDate, '2026-12-02');
  assert.equal(p.postBefore, GAME.tipoff);
  assert.ok(p.counts.x_weighted_length <= 280 && p.counts.x_weighted_length_autolink <= 280);
  // The two withheld desks (TIED, UNVERIFIED_DISPLAY_UNIT) and their reasons never reach the text.
  assert.doesNotMatch(p.text, /TIED|UNVERIFIED|turnover|second/i);
  // No official pick line: B has no verified public issuance to read, and never writes one itself.
  assert.doesNotMatch(p.text, /Mosport picks/i);
});

test('pregame: the desk handle is the one the research board uses for the season-record desk', () => {
  const board = fs.readFileSync(path.join(REPO, 'site/js/pages/research-board.js'), 'utf8');
  assert.match(board, /record: \{ name: \['@RecordNerd'/);
  assert.match(board, /SEASON_WIN_RATIO: \{[^}]*label: \['Season record'[^}]*channel: 'record'/);
  assert.deepEqual(Focus.DESKS.SEASON_WIN_RATIO, { handle: '@RecordNerd', label: 'Season record' });
});

test('pregame: A\'s real delivery is PREVIEW_ONLY, so the analysis is unavailable and nothing is planned', () => {
  blocked(() => Focus.planPost(pregameInput(REAL)), 'ANALYSIS_UNAVAILABLE');
  assert.match((() => { try { Focus.planPost(pregameInput(REAL)); } catch (e) { return e.message; } })(), /RESEARCH_PREVIEW_ONLY/);
});

test('pregame: every missing qualification blocks; there is no fallback text', () => {
  const raw = publicResearch();
  // No approval entry, an entry for the other kind, or for another game.
  blocked(() => Focus.planPost(pregameInput(raw, { entry: undefined })), 'NOT_APPROVED');
  blocked(() => Focus.planPost(pregameInput(raw, { entry: entryFor('review', raw) })), 'NOT_APPROVED');
  blocked(() => Focus.planPost(pregameInput(raw, { entry: { ...entryFor('pregame', raw), nbaGameId: '0022600320' } })), 'NOT_APPROVED');
  blocked(() => Focus.planPost(pregameInput(raw, { entry: { ...entryFor('pregame', raw), date: '2026-12-02' } })), 'APPROVAL_DATE_MISMATCH');
  // The approval pins A's bytes: another edition, or bytes that are not A's canonical form, do not qualify.
  blocked(() => Focus.planPost(pregameInput(raw, { entry: { ...entryFor('pregame', raw), sha256: 'a'.repeat(64) } })), 'A_FILE_DIGEST_MISMATCH');
  blocked(() => Focus.planPost(pregameInput(raw, { aBytes: Buffer.from(JSON.stringify(raw, null, 2)) })), 'A_FILE_NOT_CANONICAL');
  blocked(() => Focus.planPost(pregameInput(raw, { aBytes: Buffer.from('{') })), 'A_FILE_NOT_JSON');
  // A first publication must precede tipoff; the approval must exist when the post is generated.
  blocked(() => Focus.planPost(pregameInput(raw, { now: GAME.tipoff })), 'PREGAME_AFTER_TIPOFF');
  blocked(() => Focus.planPost(pregameInput(raw, { now: '2026-12-01T08:40:00.000Z' })), 'APPROVAL_AFTER_GENERATION');
  // The game must be the released schedule's game.
  blocked(() => Focus.planPost(pregameInput(raw, { game: { ...GAME, home: 'BOS' } })), 'ANALYSIS_UNAVAILABLE');
  blocked(() => Focus.planPost(pregameInput(raw, { game: { ...GAME, home: 'XXX' } })), 'UNKNOWN_TEAM');
  // Not complete, or no desk A marks as shown.
  const incomplete = publicResearch(r => ({ ...r, analysisState: 'PARTIAL' }));
  blocked(() => Focus.planPost(pregameInput(incomplete)), 'ANALYSIS_UNAVAILABLE');
  const noneShown = publicResearch(r => ({ ...r, desks: r.desks.slice(1) }));
  blocked(() => Focus.planPost(pregameInput(noneShown)), 'ANALYSIS_UNAVAILABLE');
});

test('pregame: a shown desk this generator has no approved wording for blocks the post', () => {
  const raw = publicResearch(r => {
    const d = r.desks[1];
    // A numeric desk in A's published unit (#199 / #209). The validator accepts it; this generator has no wording for it yet.
    Object.assign(d, { displayEligible: true, unit: 'PER_GAME_SEASON_AVERAGE', displayPrecision: 1, awayValue: 13.2, homeValue: 14.8,
      pick: 'AWAY', reason: null, sources: [r.desks[0].sources[0]] });
    return r;
  });
  blocked(() => Focus.planPost(pregameInput(raw)), 'DESK_NOT_SUPPORTED');
});

test('pregame: the version follows A\'s edition (T-15: same edition = same post, new edition = new version)', () => {
  const v1 = Focus.buildDocument(pregameInput(), image, NOW);
  const again = Focus.buildDocument(pregameInput(), image, '2026-12-01T23:45:00.000Z');
  const hash = d => S.columnContentHash(d.post.column, d.post);
  assert.equal(hash(again), hash(v1), 'regenerating from the same A edition is not a new version');
  // A later A edition with the same visible rows (only filedAt moved) is still another edition.
  const edition2 = publicResearch(r => ({ ...r, filedAt: '2026-12-01T08:33:57.213Z' }));
  const v2 = Focus.buildDocument(pregameInput(edition2), image, NOW);
  assert.equal(v2.post.text, v1.post.text);
  assert.notEqual(v2.post.facts_sha256, v1.post.facts_sha256);
  assert.notEqual(hash(v2), hash(v1));
  // A changed call changes the text as well.
  const flipped = publicResearch(r => { r.desks[0].awayValue = { wins: 12, losses: 8 }; r.desks[0].pick = 'AWAY'; return r; });
  assert.match(Focus.buildDocument(pregameInput(flipped), image, NOW).post.text, /@RecordNerd picks Pacers\. Season record: Pacers 12–8, Cavaliers 9–11/);
});

/* ---------- review ---------- */
test('review: marker, B\'s verified final, A\'s body as written, link, hashtags', () => {
  const p = Focus.planPost(reviewInput());
  assert.equal(p.text, [
    'MOSPORT Game Review · IND at CLE · ET 2026-12-01',
    'Final: Pacers 124–107 Cavaliers',
    BODY,
    'www.mosport.app',
    '#NBA #MOSPORT'
  ].join('\n'));
  assert.equal(p.column, 'focus-review-0022600319');
  assert.equal(p.postBefore, undefined);
  assert.equal(p.taipeiDate, '2026-12-02');
});

test('review: an A_ISSUED analysis needs proof that this pregame edition was public before tipoff', () => {
  const raw = review(issued);
  blocked(() => Focus.planPost(reviewInput(raw)), 'REVIEW_PUBLICATION_UNPROVEN');
  // Published after tipoff, or another edition: not proof.
  blocked(() => Focus.planPost(reviewInput(raw, publication(GAME.tipoff))), 'REVIEW_PUBLICATION_UNPROVEN');
  blocked(() => Focus.planPost(reviewInput(raw, publication(undefined, 'b'.repeat(64)))), 'REVIEW_PUBLICATION_UNPROVEN');
  assert.match(Focus.planPost(reviewInput(raw, publication())).text, /^MOSPORT Game Review · IND at CLE · ET 2026-12-01\nFinal: /);
  // A fact-only review carries no publication claim.
  blocked(() => Focus.planPost(reviewInput(review(), publication())), 'REVIEW_PUBLICATION_NOT_APPLICABLE');
});

test('review: blocks instead of editing A\'s text or filling in a result', () => {
  blocked(() => Focus.planPost(reviewInput(review(), {}, { final: null })), 'FINAL_NOT_VERIFIED');
  blocked(() => Focus.planPost(reviewInput(review(), {}, { final: { ...FINAL, status: 'LIVE' } })), 'FINAL_NOT_VERIFIED');
  blocked(() => Focus.planPost(reviewInput(review(), {}, { final: { ...FINAL, nbaGameId: '0022600320' } })), 'FINAL_NOT_VERIFIED');
  blocked(() => Focus.planPost(reviewInput(review(r => ({ ...r, body: '待補' })))), 'REVIEW_NOT_DELIVERED');
  blocked(() => Focus.planPost(reviewInput(review(r => ({ ...r, body: '溜馬全場領先。' })))), 'REVIEW_BODY_NOT_ENGLISH');
  blocked(() => Focus.planPost(reviewInput(review(r => ({ ...r, body: BODY + '\n' })))), 'REVIEW_BODY_WHITESPACE');
  blocked(() => Focus.planPost(reviewInput(review(r => ({ ...r, body: "MOSPORT Today's Games · Taipei 2026-12-03 was fun" })))), 'REVIEW_BODY_HAS_MARKER');
  blocked(() => Focus.planPost(reviewInput(review(r => ({ ...r, nbaGameId: '0022600320' })))), 'REVIEW_GAME_MISMATCH');
  blocked(() => Focus.planPost(reviewInput(review(r => ({ ...r, leagueDate: '2026-12-02' })))), 'REVIEW_GAME_MISMATCH');
  blocked(() => Focus.planPost(reviewInput(review(), {}, { now: '2026-12-02T03:30:00.000Z' })), 'APPROVAL_AFTER_GENERATION');
  // The shared text must fit X: a long body blocks, it is never shortened.
  blocked(() => Focus.planPost(reviewInput(review(r => ({ ...r, body: 'Indiana led. '.repeat(20).trim() })))), 'X_TOO_LONG');
  // The daily columns' forbidden terms apply to A's text too.
  blocked(() => Focus.planPost(reviewInput(review(r => ({ ...r, body: 'Indiana beat the spread.' })))), 'FORBIDDEN_WORDING');
});

/* ---------- A's schemas ---------- */
function focusList(edit = f => f) {
  const g = (id, away, home, tipoffAt, selection, n) => ({ nbaGameId: id, away, home, tipoffAt, selection,
    pregame: { schema: 'mosport-a/handoff-projection@1', projectionSha256: sha('synthetic projection ' + n), savedAt: '2026-12-01T22:00:00.000Z' } });
  const body = edit({ schema: 'mosport-a/focus@1', leagueDate: DATE, taipeiPublicationDate: '2026-12-02', lockedAt: '2026-12-01T22:55:00.000Z',
    games: [g('0022600321', 'BOS', 'NYK', '2026-12-02T00:30:00.000Z', 'A_SELECTED', 1), g(ID, 'IND', 'CLE', GAME.tipoff, 'A_FILL_IN', 2),
      g('0022600320', 'MIA', 'ATL', '2026-12-02T00:30:00.000Z', 'A_FILL_IN', 3)] });
  return { ...body, focusSha256: A.digest(body) };
}
test('focus@1: accepted only as A\'s schema accepts it (shape, order, chronology, digest)', () => {
  assert.deepEqual(A.validateFocus(focusList()), []);
  assert.deepEqual(A.validateFocus({ ...focusList(), games: [] }), ['FOCUS_GAMES']);
  assert.deepEqual(A.validateFocus({ ...focusList(), extra: 1 }), ['FOCUS_SHAPE']);
  // A hand-edited list no longer matches its digest.
  const edited = focusList();
  edited.games.reverse();
  assert.ok(A.validateFocus(edited).includes('FOCUS_DIGEST'));
  // Selections first, then fill-ins by tipoff and game id; one Taipei slate; saved before the lock; locked before tipoff.
  assert.ok(A.validateFocus(focusList(f => ({ ...f, games: [f.games[1], f.games[0], f.games[2]] }))).includes('FOCUS_ORDER'));
  assert.ok(A.validateFocus(focusList(f => ({ ...f, games: [f.games[0], f.games[2], f.games[1]] }))).includes('FOCUS_ORDER'));
  assert.ok(A.validateFocus(focusList(f => ({ ...f, taipeiPublicationDate: '2026-12-01' }))).includes('FOCUS_CHRONOLOGY'));
  assert.ok(A.validateFocus(focusList(f => ({ ...f, lockedAt: '2026-12-02T00:00:00.000Z' }))).includes('FOCUS_CHRONOLOGY'));
  assert.ok(A.validateFocus(focusList(f => ({ ...f, lockedAt: '2026-12-01T21:00:00.000Z' }))).includes('FOCUS_CHRONOLOGY'));
  assert.ok(A.validateFocus(focusList(f => ({ ...f, games: [f.games[0], { ...f.games[1], nbaGameId: f.games[0].nbaGameId }] }))).includes('FOCUS_GAMES_NOT_DISTINCT'));
  assert.deepEqual(A.validateFocus(focusList(f => ({ ...f, lockedAt: '2026-12-01T22:55:00Z' }))), ['FOCUS_LOCK', 'FOCUS_CHRONOLOGY']);
});

test('postgame-review@1: accepted only as A\'s schema accepts it', () => {
  assert.deepEqual(A.validateReview(review()), []);
  assert.deepEqual(A.validateReview(review(issued)), []);
  assert.deepEqual(A.validateReview({ ...review(), extra: 1 }), ['REVIEW_SHAPE']);
  assert.deepEqual(A.validateReview(review(r => ({ ...r, analysis: { status: 'A_ISSUED' } }))), ['REVIEW_ANALYSIS']);
  assert.ok(A.validateReview(review(r => ({ ...issued(r), pregame: undefined }))).length > 0);
  const noPregame = review(issued);
  delete noPregame.pregame;
  assert.deepEqual(A.validateReview(noPregame), ['REVIEW_PREGAME_REQUIRED']);
  assert.deepEqual(A.validateReview(review(r => ({ ...r, body: 'TBD' }))), ['REVIEW_BODY']);
  assert.deepEqual(A.validateReview(review(r => ({ ...r, body: 'placeholder: later' }))), ['REVIEW_BODY']);
  // Tipoff, then the official result, then the draft.
  assert.deepEqual(A.validateReview(review(r => ({ ...r, draftedAt: '2026-12-02T02:00:00.000Z' }))), ['REVIEW_CHRONOLOGY']);
  assert.deepEqual(A.validateReview(review(r => ({ ...r, result: { ...r.result, producedAt: '2026-12-01T23:00:00.000Z' } }))), ['REVIEW_CHRONOLOGY']);
  assert.deepEqual(A.validateReview(review(r => ({ ...r, result: { ...r.result, receiptSha256: '0'.repeat(64) } }))), ['REVIEW_RESULT']);
});

/* ---------- document ---------- */
test('document: validates, and is exactly what the generator produces from its sources', () => {
  const input = pregameInput();
  const doc = Focus.buildDocument(input, image, NOW);
  assert.equal(doc.schema, 'mosport-media/focus-social@1');
  assert.equal(doc.lang, 'en');
  assert.deepEqual(doc.source, { kind: 'a-research-display', path: 'data/a-handoff/2026-12-01/0022600319/research-display.json', sha256: input.entry.sha256 });
  assert.equal(doc.post.image.file, 'data/social/focus/0022600319-pregame.jpg');
  assert.equal(doc.post.image.url, 'https://www.mosport.app/data/social/focus/0022600319-pregame.jpg');
  assert.equal(doc.post.x_weighted_length, weightedLength(doc.post.text));
  assert.deepEqual(Focus.validateDocument(doc), []);
  assert.deepEqual(Focus.checkAgainstSources(doc, input), []);
  // Internal evidence stays out of the public file: no approval names, lock or filing times, or withheld-desk reasons.
  assert.doesNotMatch(JSON.stringify(doc), /approval|lockedAt|filedAt|TIED|UNVERIFIED_DISPLAY_UNIT|media-desk/);
  // A hand edit of the text is refused, with its lengths corrected or not.
  const edited = structuredClone(doc);
  edited.post.text = edited.post.text.replace('picks Cavaliers', 'picks Pacers');
  assert.deepEqual(Focus.checkAgainstSources(edited, input), ['POST_X_LENGTH_MISMATCH', 'POST_THREADS_LENGTH', 'POST_IG_LENGTH']);
  Object.assign(edited.post, Social.measure(edited.post.column, edited.post.text));
  assert.deepEqual(Focus.checkAgainstSources(edited, input), ['POST_TEXT_MISMATCH']);
  // The stored file must come from the approved edition.
  assert.deepEqual(Focus.checkAgainstSources(doc, { ...input, entry: { ...input.entry, sha256: 'c'.repeat(64) } }), ['SOURCE_UNUSABLE:A_FILE_DIGEST_MISMATCH']);
  assert.deepEqual(Focus.validateDocument({ ...doc, lang: 'zh-TW' }), ['LANG']);
  assert.ok(Focus.validateDocument({ ...doc, post: { ...doc.post, postBefore: undefined } }).includes('POST_BEFORE'));
  const r = Focus.buildDocument(reviewInput(), image, REVIEW_NOW);
  assert.deepEqual(Focus.validateDocument(r), []);
  assert.equal('postBefore' in r.post, false);
  assert.deepEqual(Focus.checkAgainstSources(r, reviewInput()), []);
  // The final is part of the version: another verified score is another text.
  assert.deepEqual(Focus.checkAgainstSources(r, reviewInput(review(), {}, { final: { ...FINAL, awayScore: 125 } })), ['POST_TEXT_MISMATCH']);
});

test('markers: single-game and daily column markers never match each other', () => {
  const m = 'MOSPORT Focus Game · IND at CLE · ET 2026-12-01';
  assert.deepEqual(Focus.parseMarker(m + '\nmore'), { kind: 'pregame', away: 'IND', home: 'CLE', day: '2026-12-01', marker: m });
  assert.equal(Focus.parseMarker('MOSPORT Game Review · IND at CLE · ET 2026-12-01').kind, 'review');
  assert.equal(Social.parseMarker(m), null);
  assert.equal(Focus.parseMarker("MOSPORT Today's Games · Taipei 2026-12-03"), null);
  assert.equal(S.markerIn('Correction [0123456789abcdef] · ' + m), m);
  assert.equal(S.markerIn("MOSPORT Last Night's Results · ET 2026-12-01\n…"), "MOSPORT Last Night's Results · ET 2026-12-01");
  assert.equal(S.markerIn('MOSPORT Focus Game · IND at CLE · ET 2026-12-02'), 'MOSPORT Focus Game · IND at CLE · ET 2026-12-02');
});

test('approval entries: strict shape; duplicates and malformed lists fail closed', () => {
  const raw = publicResearch();
  assert.equal(Focus.validEntry(entryFor('pregame', raw)), true);
  assert.equal(Focus.validEntry({ ...entryFor('pregame', raw), note: 'x' }), false);
  assert.equal(Focus.validEntry({ ...entryFor('pregame', raw), approval: { ...APPROVAL, ref: 'https://example.com/x' } }), false);
  assert.equal(Focus.validEntry({ ...entryFor('pregame', raw), approval: { ...APPROVAL, by: ' ' } }), false);
  assert.equal(Focus.validEntry(entryFor('pregame', raw, publication())), false, 'only a review records a pregame publication');
  assert.equal(Focus.validEntry(entryFor('review', raw, publication())), true);
  const list = entries => ({ schema: 'mosport-b/focus-social-allowlist@1', entries });
  assert.equal(Focus.readAllowlist(list([entryFor('pregame', raw), entryFor('review', raw)])).size, 2);
  blocked(() => Focus.readAllowlist(list([entryFor('pregame', raw), entryFor('pregame', raw)])), 'FOCUS_ALLOWLIST_ENTRY_DUPLICATED');
  blocked(() => Focus.readAllowlist(list([{}])), 'FOCUS_ALLOWLIST_ENTRY_INVALID');
  blocked(() => Focus.readAllowlist({ schema: 'other', entries: [] }), 'FOCUS_ALLOWLIST_INVALID');
  // The repository's allowlist is valid and approves nothing yet.
  const repo = JSON.parse(fs.readFileSync(path.join(REPO, 'site/data/focus-social-allowlist.json'), 'utf8'));
  assert.equal(Focus.readAllowlist(repo).size, 0);
  assert.equal(fs.existsSync(path.join(REPO, 'site/data/social/focus')), false, 'no single-game post exists in the repository');
});

/* ---------- repository tree: loader, build gate, publisher ---------- */
/** A temporary repository: data/a-handoff with SYNTHETIC A files, site/data with the allowlist and the written posts. */
async function tree(t, { kinds = ['pregame', 'review'], focus = null } = {}) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'focus-social-'));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const siteRoot = path.join(root, 'site');
  const dir = path.join(root, 'data/a-handoff', DATE, ID);
  fs.mkdirSync(dir, { recursive: true });
  fs.mkdirSync(path.join(siteRoot, 'data'), { recursive: true });
  const research = publicResearch(), rev = review(issued);
  fs.writeFileSync(path.join(dir, 'research-display.json'), aBytes(research));
  fs.writeFileSync(path.join(dir, 'postgame-review.json'), aBytes(rev));
  if (focus) fs.writeFileSync(path.join(root, 'data/a-handoff', DATE, 'focus.json'), aBytes(focus));
  const entries = [entryFor('pregame', research), { ...entryFor('review', rev, publication()), approval: REVIEW_APPROVAL }];
  fs.writeFileSync(path.join(siteRoot, 'data/focus-social-allowlist.json'), JSON.stringify({ schema: 'mosport-b/focus-social-allowlist@1', entries }));
  const opts = { root, siteRoot, gameFor: id => (id === ID ? GAME : null), finalFor: id => (id === ID ? FINAL : null) };
  const docs = {};
  for (const kind of kinds)
    docs[kind] = (await Focus.writePost(kind, ID, { ...opts, outRoot: siteRoot, image, generatedAt: kind === 'pregame' ? NOW : REVIEW_NOW })).doc;
  return { root, siteRoot, opts, docs };
}
const gateOpts = fx => [new Map([[ID, { ...GAME, availableAt: '2026-11-30T00:00:00Z' }]]), new Map([[ID, FINAL]]), { from: fx.siteRoot, handoffRoot: fx.root }];

test('loader: reads the approval, A\'s file and the schedule; reports the locked focus list without requiring it', async t => {
  const fx = await tree(t, { focus: focusList() });
  const { input, focus } = Focus.loadInput('pregame', ID, fx.opts);
  assert.equal(input.entry.kind, 'pregame');
  assert.deepEqual(focus, { delivered: true, onList: true });
  assert.deepEqual(Focus.loadInput('review', ID, fx.opts).input.final, FINAL);
  // No focus file: the single-game route still works (A contract: evaluated on its own issuance).
  fs.rmSync(path.join(fx.root, 'data/a-handoff', DATE, 'focus.json'));
  assert.deepEqual(Focus.loadInput('pregame', ID, fx.opts).focus, { delivered: false });
  // A focus file that A's schema would refuse stops the post instead of being ignored.
  const bad = focusList();
  bad.games.reverse();
  fs.writeFileSync(path.join(fx.root, 'data/a-handoff', DATE, 'focus.json'), aBytes(bad));
  blocked(() => Focus.loadInput('pregame', ID, fx.opts), 'FOCUS_INVALID');
  fs.rmSync(path.join(fx.root, 'data/a-handoff', DATE, 'focus.json'));
  blocked(() => Focus.loadInput('pregame', '0022600320', fx.opts), 'NOT_APPROVED');
  blocked(() => Focus.loadInput('pregame', ID, { ...fx.opts, gameFor: () => null }), 'GAME_NOT_ON_SCHEDULE');
  fs.rmSync(path.join(fx.root, 'data/a-handoff', DATE, ID, 'research-display.json'));
  blocked(() => Focus.loadInput('pregame', ID, fx.opts), 'ANALYSIS_UNAVAILABLE');
  fs.rmSync(path.join(fx.root, 'data/a-handoff', DATE, ID, 'postgame-review.json'));
  blocked(() => Focus.loadInput('review', ID, fx.opts), 'REVIEW_NOT_DELIVERED');
});

test('public build: ships a post only with its approval and sources; anything else stops the build', async t => {
  const fx = await tree(t);
  assert.deepEqual(focusSocialGate(...gateOpts(fx)), [
    'data/social/focus/0022600319-pregame.json', 'data/social/focus/0022600319-pregame.jpg',
    'data/social/focus/0022600319-review.json', 'data/social/focus/0022600319-review.jpg']);
  // The daily columns' gate leaves the focus directory to this gate, and still refuses any other stray entry.
  assert.deepEqual(socialGate(new Set(), fx.siteRoot), []);
  const focusDir = path.join(fx.siteRoot, 'data/social/focus');
  fs.writeFileSync(path.join(focusDir, 'note.txt'), 'x');
  assert.throws(() => focusSocialGate(...gateOpts(fx)), /FOCUS_SOCIAL_STRAY_FILE: note\.txt/);
  fs.rmSync(path.join(focusDir, 'note.txt'));
  // The review's final must be this build's verified result.
  const [games, , o] = gateOpts(fx);
  assert.throws(() => focusSocialGate(games, new Map(), o), /FOCUS_SOCIAL_INVALID: 0022600319-review\.json:SOURCE_UNUSABLE:FINAL_NOT_VERIFIED/);
  assert.throws(() => focusSocialGate(new Map(), new Map([[ID, FINAL]]), o), /FOCUS_SOCIAL_INVALID: 0022600319-pregame\.json:GAME_NOT_ON_SCHEDULE/);
  // A changed card, a hand-edited text, a replaced A file or a withdrawn approval: each stops the build.
  const jpg = path.join(focusDir, ID + '-pregame.jpg');
  fs.writeFileSync(jpg, Buffer.concat([JPEG, Buffer.from([0])]));
  assert.throws(() => focusSocialGate(...gateOpts(fx)), /FOCUS_SOCIAL_IMAGE_HASH/);
  fs.writeFileSync(jpg, JPEG);
  const file = path.join(focusDir, ID + '-pregame.json');
  const good = fs.readFileSync(file);
  const edited = JSON.parse(good);
  edited.post.text = edited.post.text.replace('picks Cavaliers', 'picks Pacers');
  Object.assign(edited.post, Social.measure(edited.post.column, edited.post.text));
  fs.writeFileSync(file, JSON.stringify(edited));
  assert.throws(() => focusSocialGate(...gateOpts(fx)), /FOCUS_SOCIAL_INVALID: 0022600319-pregame\.json:POST_TEXT_MISMATCH/);
  fs.writeFileSync(file, good);
  const aFile = path.join(fx.root, 'data/a-handoff', DATE, ID, 'research-display.json');
  fs.writeFileSync(aFile, aBytes(REAL));
  assert.throws(() => focusSocialGate(...gateOpts(fx)), /FOCUS_SOCIAL_INVALID: 0022600319-pregame\.json:SOURCE_UNUSABLE:A_FILE_DIGEST_MISMATCH/);
  fs.writeFileSync(aFile, aBytes(publicResearch()));
  assert.equal(focusSocialGate(...gateOpts(fx)).length, 4);
  fs.writeFileSync(path.join(fx.siteRoot, 'data/focus-social-allowlist.json'), JSON.stringify({ schema: 'mosport-b/focus-social-allowlist@1', entries: [] }));
  assert.throws(() => focusSocialGate(...gateOpts(fx)), /FOCUS_SOCIAL_INVALID: 0022600319-pregame\.json:NOT_APPROVED/);
});

test('publisher dry run: checkout only, no secret, no network; one text for every platform', async t => {
  const fx = await tree(t);
  const env = new Proxy({}, { get(_, k) { if (typeof k === 'string' && /TOKEN|SECRET|API_KEY|USER_ID/.test(k)) throw new Error('SECRET_READ ' + k); } });
  const dry = kind => S.run({ focus: kind, game: ID, dryRun: true, ...fx.opts, env, now: NOW, fetch: async () => { throw new Error('NETWORK_SHOULD_NOT_RUN'); } });
  const out = await dry('pregame');
  assert.equal(out.reason, 'DRY_RUN');
  assert.equal(out.secretsRead, false);
  assert.equal(out.network, false);
  const w = out.wouldPost['focus-pregame-0022600319'];
  assert.equal(w.text, fx.docs.pregame.post.text);
  assert.equal(w.identicalAcrossPlatforms, true);
  assert.equal(w.threads.sha256, sha(Buffer.from(w.text, 'utf8')));
  assert.equal(w.instagram.sha256, w.threads.sha256);
  assert.equal(w.x.sha256, w.threads.sha256);
  assert.equal(w.x.mode, 'MANUAL_DRAFT');
  assert.equal(w.liveWouldSkip, undefined);
  assert.match(w.ifCorrection.text, /^Correction \[[0-9a-f]{16}\] · MOSPORT Focus Game · IND at CLE · ET 2026-12-01\n/);
  assert.equal((await S.run({ focus: 'pregame', game: ID, dryRun: true, ...fx.opts, env, now: GAME.tipoff })).wouldPost['focus-pregame-0022600319'].liveWouldSkip, 'GAME_ALREADY_STARTED');
  assert.equal((await dry('review')).wouldPost['focus-review-0022600319'].text, fx.docs.review.post.text);
  // A file that no longer matches its sources is refused in the dry run too.
  fs.writeFileSync(path.join(fx.root, 'data/a-handoff', DATE, ID, 'research-display.json'), aBytes(REAL));
  await assert.rejects(dry('pregame'), err => err.result.reason === 'SOCIAL_COLUMN_INVALID' && /A_FILE_DIGEST_MISMATCH/.test(err.result.detail));
  await assert.rejects(S.run({ focus: 'pregame', game: 'x', dryRun: true }), err => err.result.reason === 'BAD_FOCUS_POST');
  await assert.rejects(S.run({ focus: 'other', game: ID, dryRun: true }), err => err.result.reason === 'BAD_FOCUS_POST');
});

/* A minimal Threads + Instagram double: account checks, quota, timelines, container → publish, and readback. */
function fakeMeta(files, opts = {}) {
  const state = { posts: { threads: [], instagram: [] }, published: [], requests: [] };
  const json = (obj, status = 200) => ({ status, text: async () => JSON.stringify(obj), arrayBuffer: async () => Buffer.from(JSON.stringify(obj)) });
  const buf = (b, status = 200) => ({ status, arrayBuffer: async () => b, text: async () => b.toString() });
  let n = 0;
  const pending = new Map();
  state.fetch = async (url, o = {}) => {
    const u = new URL(String(url));
    const method = o.method || 'GET';
    state.requests.push(method + ' ' + u.hostname + u.pathname);
    if (u.hostname === 'www.mosport.app') return files[u.pathname] ? buf(files[u.pathname]) : buf(Buffer.from('not found'), 404);
    const platform = u.hostname === 'graph.threads.net' ? 'threads' : 'instagram';
    const p = u.pathname.replace(/^\/v[\d.]+/, '');
    const form = method === 'POST' ? new URLSearchParams(o.body) : null;
    if (method === 'GET' && p === '/me') return json({ id: '1', username: 'mosport.app' });
    if (method === 'GET' && p === '/2' && u.searchParams.get('fields') === 'username') return json({ id: '2', username: 'mosport.app' });
    if (method === 'GET' && /publishing_limit$/.test(p)) return json({ data: [{ quota_usage: 0, config: { quota_total: 50 } }] });
    if (method === 'GET' && (p === '/1/threads' || p === '/2/media')) return json({ data: state.posts[platform] });
    if (method === 'POST' && (p === '/1/threads' || p === '/2/media')) {
      const id = 'c' + (++n);
      pending.set(id, { text: form.get('text') ?? form.get('caption'), image: form.get('image_url') });
      return json({ id });
    }
    if (method === 'POST' && /_publish$/.test(p)) {
      const c = pending.get(form.get('creation_id'));
      const id = 'p' + (++n);
      const text = opts.mangle ? opts.mangle(platform, c.text) : c.text;
      const post = { id, username: 'mosport.app', permalink: 'https://example.test/' + platform + '/' + id, timestamp: opts.publishedAt || '2026-12-01T09:05:00+0000',
        ...(platform === 'threads' ? { text } : { caption: text }) };
      state.posts[platform].unshift(post);
      state.published.push({ platform, id, text: c.text, image: c.image });
      return json({ id });
    }
    if (method === 'GET') {
      const id = p.slice(1);
      if (pending.has(id)) return json({ id, status: 'FINISHED', status_code: 'FINISHED' });
      const post = state.posts[platform].find(x => x.id === id);
      if (post) return json(post);
    }
    throw new Error('UNEXPECTED_REQUEST ' + method + ' ' + url);
  };
  return state;
}
const META_ENV = { THREADS_USER_ID: '1', THREADS_ACCESS_TOKEN: 't', IG_USER_ID: '2', IG_ACCESS_TOKEN: 'i' };
function liveFiles(fx, kind) {
  const rel = Focus.socialRel(ID, kind);
  const bytes = fs.readFileSync(path.join(fx.siteRoot, rel));
  return { files: { ['/' + rel]: bytes, ['/' + Focus.imageRel(ID, kind)]: JPEG }, sha: sha(bytes) };
}

test('publisher: first publication before tipoff, read back in full; a rerun (T-15, same edition) posts nothing', async t => {
  const fx = await tree(t);
  const live = liveFiles(fx, 'pregame');
  const meta = fakeMeta(live.files);
  const receipts = path.join(fx.root, 'receipts.json');
  const run = (extra = {}) => S.run({ focus: 'pregame', game: ID, expectedSocialSha: live.sha, now: NOW, fetch: meta.fetch,
    env: { ...META_ENV, SOCIAL_POST_RECEIPTS_FILE: receipts }, ...extra });
  const out = await run();
  const col = out.columns['focus-pregame-0022600319'];
  const text = fx.docs.pregame.post.text;
  assert.equal(out.reason, 'OK');
  for (const p of ['threads', 'instagram']) {
    assert.equal(col[p].state, 'PUBLISHED');
    assert.equal(col[p].textSha256, sha(Buffer.from(text, 'utf8')));
    assert.equal(col[p].readbackPending, false);
  }
  assert.deepEqual(meta.published.map(p => [p.platform, p.text, p.image]), [
    ['threads', text, 'https://www.mosport.app/data/social/focus/0022600319-pregame.jpg'],
    ['instagram', text, 'https://www.mosport.app/data/social/focus/0022600319-pregame.jpg']]);
  assert.equal(col.x.state, 'MANUAL_DRAFT');
  assert.equal(col.x.text, text);
  assert.equal(col.version.identicalOnPlatforms, true);
  // Receipts are kept under the ET league date, one key per platform, game and kind.
  const saved = JSON.parse(fs.readFileSync(receipts, 'utf8'));
  assert.deepEqual(Object.keys(saved.days[DATE].accounts).sort(), ['instagram:2:focus-pregame-0022600319', 'threads:1:focus-pregame-0022600319']);
  // Same edition again: receipts answer; with the receipts lost, the platform timelines answer. Nothing is posted twice.
  const again = await run({ now: '2026-12-01T23:45:00.000Z' });
  assert.equal(again.columns['focus-pregame-0022600319'].threads.state, 'ALREADY_POSTED');
  fs.rmSync(receipts);
  const recovered = await run({ now: '2026-12-01T23:45:00.000Z' });
  for (const p of ['threads', 'instagram']) assert.equal(recovered.columns['focus-pregame-0022600319'][p].state, 'ALREADY_POSTED');
  assert.equal(meta.published.length, 2);
});

test('publisher: never at or after tipoff; the file must be the checked-out revision', async t => {
  const fx = await tree(t);
  const live = liveFiles(fx, 'pregame');
  const meta = fakeMeta(live.files);
  const env = { ...META_ENV, SOCIAL_POST_RECEIPTS_FILE: path.join(fx.root, 'receipts.json') };
  await assert.rejects(S.run({ focus: 'pregame', game: ID, expectedSocialSha: live.sha, now: GAME.tipoff, fetch: meta.fetch, env }), err => {
    assert.deepEqual(err.result.columns['focus-pregame-0022600319'], { state: 'SKIPPED_STALE', reason: 'GAME_ALREADY_STARTED' });
    assert.deepEqual(err.result.errors, ['focus-pregame-0022600319:GAME_ALREADY_STARTED']);
    return true;
  });
  // Without the sha of the checked-out file nothing is fetched or posted: the public file alone cannot be re-checked against A.
  await assert.rejects(S.run({ focus: 'pregame', game: ID, now: NOW, fetch: meta.fetch, env }), err => err.result.reason === 'FOCUS_SHA_REQUIRED');
  await assert.rejects(S.run({ focus: 'pregame', game: ID, expectedSocialSha: 'd'.repeat(64), now: NOW, fetch: meta.fetch, env }), err => err.result.reason === 'PAGE_SHA_MISMATCH');
  await assert.rejects(S.run({ focus: 'review', game: ID, expectedSocialSha: live.sha, now: NOW, fetch: meta.fetch, env }), err => err.result.reason === 'SOCIAL_COLUMN_MISSING');
  assert.equal(meta.published.length, 0);
});

test('publisher: a new A edition is not posted over the earlier post without the explicit correction', async t => {
  const fx = await tree(t, { kinds: ['pregame'] });
  const first = liveFiles(fx, 'pregame');
  const meta = fakeMeta(first.files);
  const env = { ...META_ENV, SOCIAL_POST_RECEIPTS_FILE: path.join(fx.root, 'receipts.json') };
  await S.run({ focus: 'pregame', game: ID, expectedSocialSha: first.sha, now: NOW, fetch: meta.fetch, env });
  // T-15: A files a changed edition; media approves it; the file is regenerated and deployed.
  const edition2 = publicResearch(r => { r.desks[0].awayValue = { wins: 12, losses: 8 }; r.desks[0].pick = 'AWAY'; r.filedAt = '2026-12-01T08:40:00.000Z'; return r; });
  fs.writeFileSync(path.join(fx.root, 'data/a-handoff', DATE, ID, 'research-display.json'), aBytes(edition2));
  fs.writeFileSync(path.join(fx.siteRoot, 'data/focus-social-allowlist.json'), JSON.stringify({ schema: 'mosport-b/focus-social-allowlist@1', entries: [entryFor('pregame', edition2)] }));
  await Focus.writePost('pregame', ID, { ...fx.opts, outRoot: fx.siteRoot, image, generatedAt: '2026-12-01T23:40:00.000Z' });
  const second = liveFiles(fx, 'pregame');
  Object.assign(first.files, second.files);
  const at = '2026-12-01T23:45:00.000Z';
  await assert.rejects(S.run({ focus: 'pregame', game: ID, expectedSocialSha: second.sha, now: at, fetch: meta.fetch, env }), err => {
    for (const p of ['threads', 'instagram']) assert.equal(err.result.columns['focus-pregame-0022600319'][p].state, 'OLD_POST_FOUND_VERSION_UNCONFIRMED');
    return true;
  });
  assert.equal(meta.published.length, 2);
  const out = await S.run({ focus: 'pregame', game: ID, expectedSocialSha: second.sha, now: at, correction: true, fetch: meta.fetch, env });
  for (const p of ['threads', 'instagram']) assert.equal(out.columns['focus-pregame-0022600319'][p].state, 'CORRECTION_PUBLISHED');
  assert.match(meta.published[2].text, /^Correction \[[0-9a-f]{16}\] · MOSPORT Focus Game · IND at CLE · ET 2026-12-01\n[^\n]+\n@RecordNerd picks Pacers\./);
  assert.equal(meta.published[3].text, meta.published[2].text);
});

test('publisher: a platform that returns another text is not delivered and is never reposted', async t => {
  const fx = await tree(t, { kinds: ['pregame'] });
  const live = liveFiles(fx, 'pregame');
  // Not the hashtag rewrite main accepts since #133 (threadsTagRewrite): a word of the post itself is altered.
  const meta = fakeMeta(live.files, { mangle: (platform, text) => (platform === 'threads' ? text.replace(' picks ', ' pick ') : text) });
  const env = { ...META_ENV, SOCIAL_POST_RECEIPTS_FILE: path.join(fx.root, 'receipts.json') };
  const run = () => S.run({ focus: 'pregame', game: ID, expectedSocialSha: live.sha, now: NOW, fetch: meta.fetch, env });
  await assert.rejects(run(), err => {
    const col = err.result.columns['focus-pregame-0022600319'];
    assert.equal(col.threads.state, 'PUBLISHED_TEXT_MISMATCH');
    assert.equal(col.threads.readbackDiff.kind, 'MISSING');
    assert.equal(col.instagram.state, 'PUBLISHED');
    assert.deepEqual(col.delivered, ['instagram']);
    return true;
  });
  await assert.rejects(run());
  assert.equal(meta.published.length, 2, 'the rerun reads again and does not post again');
});

test('publisher: the review post goes out with A\'s body and B\'s verified final', async t => {
  const fx = await tree(t);
  const live = liveFiles(fx, 'review');
  const meta = fakeMeta(live.files, { publishedAt: '2026-12-02T08:05:00+0000' });
  const out = await S.run({ focus: 'review', game: ID, expectedSocialSha: live.sha, now: REVIEW_NOW, fetch: meta.fetch,
    env: { ...META_ENV, SOCIAL_POST_RECEIPTS_FILE: path.join(fx.root, 'receipts.json') } });
  assert.equal(out.reason, 'OK');
  assert.equal(meta.published[0].text, ['MOSPORT Game Review · IND at CLE · ET 2026-12-01', 'Final: Pacers 124–107 Cavaliers', BODY, 'www.mosport.app', '#NBA #MOSPORT'].join('\n'));
  assert.equal(meta.published[1].text, meta.published[0].text);
});

test('the daily columns are untouched: their validator still refuses any other column key', () => {
  const doc = { schema: Social.SCHEMA, lang: 'en', day: DATE, generatedAt: NOW, source: {}, columns: { 'focus-pregame-0022600319': {} } };
  assert.ok(Social.validateDocument(doc).includes('COLUMN_FOCUS-PREGAME-0022600319_UNKNOWN'));
});
