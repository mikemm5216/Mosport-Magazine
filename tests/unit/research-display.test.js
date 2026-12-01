/* Pregame research board (option D, Mosport-NBA #198): the independent research gate, the browser view and
   the board markup. Every record here is a contract TEST SAMPLE built in this file (never shipped, never an
   acceptance record): the repo allowlist stays empty until A delivers a reviewed real record. */
'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const C = require('../../site/js/contracts/contracts.js');
const RD = require('../../site/js/data/research-display.js');
const { researchGate } = require('../../scripts/build-public-release.js');

const SITE = path.join(__dirname, '../../site');
const catalog = require('../../site/data/nba-season-2026-27.json');
const games = new Map(catalog.games.map(([id, away, home, tipoff]) => [id, { id, away, home, tipoff }]));
const ID = '0022600319', G = games.get(ID), NOW = '2026-12-01T23:50:00Z';
const NBA = 'https://www.nba.com/game/ind-vs-cle-' + ID;
const src = (observedAt = '2026-12-01T05:27:56.320Z') => [{ url: NBA, observedAt }];
const sample = () => ({
  schema: RD.SCHEMA, nbaGameId: ID, away: G.away, home: G.home, tipoffAt: G.tipoff,
  lockedAt: '2026-12-01T05:28:16.338Z', filedAt: '2026-12-01T06:00:00.000Z', analysisState: 'COMPLETE', publicationEligibility: 'PUBLIC',
  desks: [
    { seat: 1, featureId: 'SEASON_WIN_RATIO', awayValue: 0.5, homeValue: 0.6, unit: 'record', displayPrecision: 0,
      record: { away: { wins: 10, losses: 10 }, home: { wins: 12, losses: 8 } },
      formulaVersion: 'nba-pregame-compare@1/higher', direction: 'higher', pick: 'HOME', display: { state: 'SHOW' }, sources: src() },
    { seat: 2, featureId: 'chart.turnovers', awayValue: 13.4, homeValue: 16.9, unit: 'per-game', displayPrecision: 1,
      formulaVersion: 'nba-pregame-compare@1/lower', direction: 'lower', pick: 'AWAY', display: { state: 'SHOW' }, sources: src() },
    { seat: 3, featureId: 'chart.pointsSecondChance', awayValue: null, homeValue: null, unit: 'per-game', displayPrecision: 1,
      formulaVersion: 'nba-pregame-compare@1/higher', direction: 'higher', pick: null, display: { state: 'HIDE', reason: 'VALUE_MISSING_BOTH' }, sources: src() }
  ]
});
const ordered = raw => RD.rebuild(raw);
const code = (raw, game = G) => (RD.validate(raw, { now: NOW, game })[0] || {}).code;
function handoff(raw, { date = '2026-12-01', bytes } = {}) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'mosport-research-'));
  fs.mkdirSync(path.join(dir, date, ID), { recursive: true });
  fs.writeFileSync(path.join(dir, date, ID, 'research-display.json'), bytes || C.canonical(raw) + '\n');
  return dir;
}
function allowlist(dir, sha256, extra = {}) {
  const p = path.join(dir, 'allow.json');
  fs.writeFileSync(p, JSON.stringify({ schema: 'mosport-b/research-display-allowlist@1', entries: [{ nbaGameId: ID, date: '2026-12-01', sha256,
    aCommit: 'a'.repeat(40), approval: { by: 'TEST SAMPLE', at: '2026-12-01T06:10:00Z', ref: 'https://github.com/mikemm5216/Mosport-NBA/issues/198' }, ...extra }] }));
  return p;
}
const gate = (raw, opts = {}) => {
  const dir = handoff(raw, opts);
  try { return researchGate(games, NOW, dir, allowlist(dir, opts.pin || RD.digest(raw))); } finally { fs.rmSync(dir, { recursive: true, force: true }); }
};

test('the repo allowlist is empty: no research display is public until A delivers a reviewed real record', () => {
  const allow = JSON.parse(fs.readFileSync(path.join(SITE, 'data/research-display-allowlist.json'), 'utf8'));
  assert.deepEqual(allow.entries, []);
  const out = researchGate(games, NOW, path.join(__dirname, '../../data/a-handoff'), path.join(SITE, 'data/research-display-allowlist.json'));
  assert.equal(out.files.size, 0);
  assert.deepEqual(out.digests, {});
});

test('gate: a pinned canonical file for a released game ships as the whitelisted re-emit with its digest in the index', () => {
  const raw = sample(), out = gate(raw);
  assert.deepEqual(out.withheld, {});
  assert.deepEqual(out.digests, { [ID]: RD.digest(raw) });
  assert.deepEqual(JSON.parse(out.files.get('data/research/' + ID + '.json')), ordered(raw));
});

test('gate: pin, bytes, identity and time failures withhold the whole file with a fixed reason', () => {
  const only = (out, reason) => assert.deepEqual([out.files.size, out.withheld], [0, { [ID + '.json']: reason }]);
  only(gate(sample(), { pin: 'b'.repeat(64) }), 'RESEARCH_DIGEST_MISMATCH');
  const edited = sample(); edited.desks[1].awayValue = 12.4;
  only(gate(edited, { pin: RD.digest(sample()) }), 'RESEARCH_DIGEST_MISMATCH');
  only(gate(sample(), { bytes: JSON.stringify(sample(), null, 2) }), 'RESEARCH_NOT_CANONICAL');
  const alias = sample(); alias.away = 'WSH';
  only(gate(alias), 'RESEARCH_GAME_MISMATCH');
  const moved = sample(); moved.tipoffAt = '2026-12-03T00:00:00Z';
  only(gate(moved), 'RESEARCH_GAME_MISMATCH');
  const late = sample(); late.desks[0].sources = src('2026-12-01T05:29:00Z');
  only(gate(late), 'RESEARCH_DESK');
  const afterCutoff = sample(); afterCutoff.filedAt = new Date(Date.parse(G.tipoff) - 14 * 60000).toISOString();
  only(gate(afterCutoff), 'RESEARCH_FILED_LATE');
  const dir = handoff(sample());
  try {
    fs.rmSync(path.join(dir, '2026-12-01', ID, 'research-display.json'));
    only(researchGate(games, NOW, dir, allowlist(dir, RD.digest(sample()))), 'RESEARCH_FILE_MISSING');
    assert.throws(() => researchGate(games, NOW, dir, allowlist(dir, RD.digest(sample()), { note: 'x' })), /RESEARCH_ALLOWLIST_ENTRY_INVALID/);
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

test('validate: private or unknown fields, ineligible state and an unissued official block are refused', () => {
  assert.equal(code(sample()), undefined);
  const hyp = sample(); hyp.desks[0].hypothesis = 'private';
  assert.equal(code(hyp), 'RESEARCH_DESK');
  const extra = sample(); extra.rawPayload = {};
  assert.equal(code(extra), 'RESEARCH_SHAPE');
  const internal = sample(); internal.publicationEligibility = 'INTERNAL';
  assert.equal(code(internal), 'RESEARCH_NOT_ELIGIBLE');
  const pending = sample(); pending.analysisState = 'PENDING';
  assert.equal(code(pending), 'RESEARCH_NOT_ELIGIBLE');
  const noPick = sample(); noPick.mosport = { pick: null, featureId: 'chart.turnovers', awayValue: 13.4, homeValue: 16.9, unit: 'per-game', displayPrecision: 1, sources: src() };
  assert.equal(code(noPick), 'RESEARCH_OFFICIAL');
  const badUrl = sample(); badUrl.desks[0].sources = [{ url: 'https://example.com/x', observedAt: '2026-12-01T05:27:56.320Z' }];
  assert.equal(code(badUrl), 'RESEARCH_DESK');
  const otherGame = sample(); otherGame.desks[0].sources = [{ url: 'https://www.nba.com/game/ind-vs-cle-0022600320', observedAt: '2026-12-01T05:27:56.320Z' }];
  assert.equal(code(otherGame), 'RESEARCH_DESK');
});

test('view: needs the index digest; drops hidden, tied and one-sided rows; never exposes lock times', () => {
  const raw = sample(), pin = RD.digest(raw);
  assert.equal(RD.view(raw, 'c'.repeat(64), { now: NOW }), null);
  assert.equal(RD.view(raw, undefined, { now: NOW }), null);
  const v = RD.view(raw, pin, { now: NOW });
  assert.deepEqual(v.rows.map(r => r.featureId), ['SEASON_WIN_RATIO', 'chart.turnovers']);
  assert.equal(v.mosport, null);
  assert.ok(!/lockedAt|filedAt|formulaVersion|reason|"display"/.test(JSON.stringify(v)));
  const tie = sample(); tie.desks[1].homeValue = 13.4; tie.desks[1].pick = null;
  assert.deepEqual(RD.view(tie, RD.digest(tie), { now: NOW }).rows.map(r => r.featureId), ['SEASON_WIN_RATIO']);
  const none = sample(); none.desks = [none.desks[2]];
  assert.equal(RD.view(none, RD.digest(none), { now: NOW }), null);
});

function board(lang) {
  const root = { MOSPORT_TEAMS: null };
  const sandbox = { window: root };
  require('node:vm').runInNewContext(fs.readFileSync(path.join(SITE, 'js/teams.nba.js'), 'utf8'), sandbox);
  globalThis.MOSPORT_TEAMS = sandbox.window.MOSPORT_TEAMS;
  const B = require('../../site/js/pages/research-board.js');
  const esc = s => String(s).replace(/[&<>"']/g, ch => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[ch]));
  const c = { lang, esc, teamName: code => globalThis.MOSPORT_TEAMS.get(code).name[lang] };
  return { B, c };
}
const FORBIDDEN = /[%％‰]|勝率|機率|棄權|鎖定|偏向|預測傾向|內部研究|不同調|abstain|probab|odds|lock/i;

test('board: rows follow the feature id, a feature without an approved card is omitted, forbidden wording never appears', () => {
  for (const lang of ['zh', 'en']) {
    const { B, c } = board(lang);
    const raw = sample();
    raw.desks[2] = { ...raw.desks[1], seat: 3, featureId: 'chart.threePointersMade', awayValue: 25.1, homeValue: 27.3, direction: 'higher', formulaVersion: 'nba-pregame-compare@1/higher', pick: 'HOME' };
    const v = RD.view(raw, RD.digest(raw), { now: NOW });
    const plan = B.plan(v);
    assert.deepEqual(plan.rows.map(r => r.featureId), ['SEASON_WIN_RATIO', 'chart.turnovers']);
    assert.deepEqual(plan.omitted, [{ featureId: 'chart.threePointersMade', reason: 'NO_APPROVED_CARD' }]);
    const html = B.render(c, v);
    assert.equal((html.match(/class="rb-row/g) || []).length, 2);
    assert.ok(!FORBIDDEN.test(html.replace(/<[^>]+>/g, ' ')), lang);
    assert.ok(!/chart\.assists|NO_APPROVED_CARD|2026-12-01T/.test(html));
    assert.ok(!/rb-verdict|rb-who-official/.test(html), 'no official pick without A’s official block');
    assert.ok(html.includes('13.4') && html.includes('16.9'));
    assert.ok(html.includes(lang === 'zh' ? '10 勝 10 敗' : '10–10'));
    assert.ok(html.includes('<mo-team-logo code="IND"') && html.includes('<mo-team-logo code="CLE"'));
  }
});

test('board: the official line appears only with A’s official block, and nothing draws when no row has a card', () => {
  const { B, c } = board('zh');
  const raw = sample();
  raw.mosport = { pick: 'HOME', featureId: 'chart.turnovers', awayValue: 13.4, homeValue: 16.9, unit: 'per-game', displayPrecision: 1, sources: src() };
  const html = B.render(c, RD.view(raw, RD.digest(raw), { now: NOW }));
  assert.ok(html.includes('Mosport 選騎士。') && html.includes('rb-who-official'));
  const unknown = sample(); unknown.desks = [{ ...unknown.desks[1], featureId: 'chart.threePointersMade' }];
  assert.equal(B.render(c, RD.view(unknown, RD.digest(unknown), { now: NOW })), '');
  assert.equal(B.render(c, null), '');
});

test('board: the visitor switches to its secondary colour when both primaries read as one', () => {
  const { B } = board('zh');
  const t = code => globalThis.MOSPORT_TEAMS.get(code).colors;
  assert.deepEqual(B.palette('IND', 'CLE'), { home: t('CLE')[0], away: t('IND')[0] });
  assert.deepEqual(B.palette('WAS', 'WAS'), { home: t('WAS')[0], away: t('WAS')[1] });
});

test('characters: only an owned, approved MOSPORT original character may show a person, in any slot; athletes and other people stay refused', () => {
  const { cleanRegistry } = require('../../scripts/build-public-release.js');
  const reg = JSON.parse(fs.readFileSync(path.join(SITE, 'data/asset-registry.json'), 'utf8'));
  const publication = JSON.parse(fs.readFileSync(path.join(SITE, 'data/team-logo-publication.json'), 'utf8'));
  const ids = ['reporter', 'fan', 'streetballer', 'anchor'].map(n => 'character-' + n);
  const ok = cleanRegistry(reg, publication);
  for (const id of ids) assert.equal(ok.cleaned.logos[id].versions.length, 1, id);
  assert.ok(ids.every(id => ok.files.includes(reg.logos[id].versions[0].file)));
  const kept = mutate => { const r = JSON.parse(JSON.stringify(reg)); mutate(r.logos['character-fan'].versions[0]); return cleanRegistry(r, publication).cleaned.logos['character-fan'].versions.length; };
  assert.equal(kept(v => { v.provenance.approvedBy = null; }), 0);
  assert.equal(kept(v => { v.rights.status = 'UNVERIFIED'; }), 0);
  assert.equal(kept(v => { v.content.kinds = ['brand-mark']; }), 0);
  assert.equal(kept(v => { v.content.kinds.push('athlete'); }), 0);
  const art = JSON.parse(JSON.stringify(reg)), slot = Object.keys(art.slots)[0];
  art.slots[slot].versions = [{ ...JSON.parse(JSON.stringify(reg.logos['character-fan'].versions[0])), id: 'x' }]; art.slots[slot].activeVersion = 'x';
  assert.equal(cleanRegistry(art, publication).cleaned.slots[slot].versions.length, 1, 'an approved character may sit in artwork');
  art.slots[slot].versions[0].content.kinds = ['equipment'];
  assert.equal(cleanRegistry(art, publication).cleaned.slots[slot].versions.length, 0, 'any other person in artwork is refused');
  art.slots[slot].versions[0].content = { kinds: ['mosport-character'], containsPerson: true, containsLogo: true, containsText: false };
  assert.equal(cleanRegistry(art, publication).cleaned.slots[slot].versions.length, 0, 'a logo inside artwork is still refused');
  const R = require('../../site/js/assets/registry.js');
  const live = JSON.parse(JSON.stringify(reg)), version = { ...JSON.parse(JSON.stringify(reg.logos['character-fan'].versions[0])), id: 'x', format: reg.slots[slot].deliver.formats[0] };
  live.slots[slot].versions = [version]; live.slots[slot].activeVersion = 'x';
  assert.notEqual(R.resolveArt(live, slot, { mode: 'prototype' }).reason, 'ART_CONTENT_NOT_ALLOWED');
  version.rights = { ...version.rights, status: 'UNVERIFIED' };
  assert.equal(R.resolveArt(live, slot, { mode: 'prototype' }).reason, 'ART_CONTENT_NOT_ALLOWED');
});

test('board: every feature and channel points at an icon that exists; channels stand once per side', () => {
  const { B, c } = board('zh');
  const I = require('../../site/js/pages/research-icons.js');
  for (const f of Object.values(B.FEATURES)) assert.ok(I.has(f.icon) && B.CHANNELS[f.channel], f.icon);
  for (const ch of Object.values(B.CHANNELS)) assert.ok(I.has(ch.icon));
  const raw = sample();
  raw.desks[2] = { ...raw.desks[1], seat: 3, featureId: 'chart.steals', awayValue: 8.1, homeValue: 7.2, direction: 'higher', formulaVersion: 'nba-pregame-compare@1/higher', pick: 'AWAY' };
  const html = B.render(c, RD.view(raw, RD.digest(raw), { now: NOW }));
  assert.equal((html.match(/class="rb-row/g) || []).length, 3);
  assert.equal((html.match(/<b class="rb-who/g) || []).length, 2, 'the ball channel stands once although it has two rows');
  assert.ok(html.includes('<mo-character name="reporter">') && html.includes('<mo-character name="fan">'));
});
