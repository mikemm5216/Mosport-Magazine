/* Pregame research board (option D, Mosport-NBA #198 / #199): the independent research gate, the browser view and
   the board markup.
   - sample(): a contract TEST SAMPLE built in this file in A's published shape (never shipped, never an acceptance
     record, values invented for the test and marked PUBLIC only to exercise the public path).
   - REAL: A's real 0319 delivery, byte-identical to Mosport-NBA #199 at adfd97c (data/a-handoff/2026-12-01/0022600319/),
     PREVIEW_ONLY. It is pinned only in the local preview allowlist; the public allowlist stays empty. */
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
const REPO = path.join(__dirname, '../..');
const catalog = require('../../site/data/nba-season-2026-27.json');
const games = new Map(catalog.games.map(([id, away, home, tipoff]) => [id, { id, away, home, tipoff }]));
const ID = '0022600319', G = games.get(ID), NOW = '2026-12-01T23:50:00Z';
const NBA = 'https://www.nba.com/game/ind-vs-cle-' + ID;
const ESPN = 'https://site.api.espn.com/apis/site/v2/sports/basketball/nba/scoreboard?dates=20261201&limit=200';
const src = (observedAt = '2026-12-01T05:27:56.320Z') => [{ kind: 'NBA_GAME_PAGE', url: NBA, observedAt }, { kind: 'ESPN_SCOREBOARD', url: ESPN, observedAt }];
const held = (seat, featureId, direction, reason) => ({ seat, featureId, formulaVersion: 'nba-pregame-compare@1/' + direction, direction,
  awayValue: null, homeValue: null, unit: null, displayPrecision: null, pick: null, displayEligible: false, reason, sources: [] });
/* TEST SAMPLE (not A's delivery): record values invented for the test. */
const sample = () => ({
  schema: RD.SCHEMA, nbaGameId: ID, away: G.away, home: G.home, tipoffAt: G.tipoff,
  lockedAt: '2026-12-01T05:28:16.338Z', filedAt: '2026-12-01T06:00:00.000Z', analysisState: 'COMPLETE', publicationEligibility: 'PUBLIC',
  desks: [
    { seat: 1, featureId: 'SEASON_WIN_RATIO', formulaVersion: 'nba-pregame-compare@1/higher', direction: 'higher',
      awayValue: { wins: 10, losses: 10 }, homeValue: { wins: 12, losses: 8 }, unit: 'WIN_LOSS_RECORD', displayPrecision: 0,
      pick: 'HOME', displayEligible: true, reason: null, sources: src() },
    held(2, 'chart.turnovers', 'lower', 'TIED'),
    held(3, 'chart.pointsSecondChance', 'higher', 'UNVERIFIED_DISPLAY_UNIT')
  ]
});
const REAL_DIR = path.join(REPO, 'data/a-handoff/2026-12-01', ID);
const REAL_BYTES = fs.readFileSync(path.join(REAL_DIR, 'research-display.json'));
const REAL = () => JSON.parse(REAL_BYTES);
const DELIVERY = JSON.parse(fs.readFileSync(path.join(REAL_DIR, 'delivery-record.json'), 'utf8'));
const PREVIEW_ALLOW = path.join(REPO, 'data/research-preview-allowlist.json');
const REAL_NOW = '2026-12-01T09:00:00Z';
const ordered = raw => RD.rebuild(raw);
const code = (raw, game = G, opts = {}) => (RD.validate(raw, { now: NOW, game, ...opts })[0] || {}).code;
function handoff(raw, { date = '2026-12-01', bytes } = {}) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'mosport-research-'));
  fs.mkdirSync(path.join(dir, date, ID), { recursive: true });
  fs.writeFileSync(path.join(dir, date, ID, 'research-display.json'), bytes || C.canonical(raw) + '\n');
  return dir;
}
function allowlist(dir, sha256, extra = {}, schema = 'mosport-b/research-display-allowlist@1') {
  const p = path.join(dir, 'allow.json');
  fs.writeFileSync(p, JSON.stringify({ schema, entries: [{ nbaGameId: ID, date: '2026-12-01', sha256,
    aCommit: 'a'.repeat(40), approval: { by: 'TEST SAMPLE', at: '2026-12-01T06:10:00Z', ref: 'https://github.com/mikemm5216/Mosport-NBA/issues/198' }, ...extra }] }));
  return p;
}
const gate = (raw, opts = {}) => {
  const dir = handoff(raw, opts);
  try { return researchGate(games, NOW, dir, allowlist(dir, opts.pin || RD.digest(raw))); } finally { fs.rmSync(dir, { recursive: true, force: true }); }
};

test('the public allowlist is empty: no research display is public, and the real 0319 file never enters a public build', () => {
  const allow = JSON.parse(fs.readFileSync(path.join(SITE, 'data/research-display-allowlist.json'), 'utf8'));
  assert.deepEqual(allow.entries, []);
  const out = researchGate(games, REAL_NOW, path.join(REPO, 'data/a-handoff'), path.join(SITE, 'data/research-display-allowlist.json'));
  assert.equal(out.files.size, 0);
  assert.deepEqual(out.digests, {});
  // Even pinned in a public-schema allowlist, A's PREVIEW_ONLY state withholds it from the public gate.
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'mosport-research-'));
  try {
    const pub = researchGate(games, REAL_NOW, path.join(REPO, 'data/a-handoff'), allowlist(dir, DELIVERY.deliveryReceipt.projectionDigest));
    assert.deepEqual([pub.files.size, pub.withheld], [0, { [ID + '.json']: 'RESEARCH_PREVIEW_ONLY' }]);
    // The preview allowlist cannot be passed off as the public one, nor the other way round.
    assert.throws(() => researchGate(games, REAL_NOW, path.join(REPO, 'data/a-handoff'), PREVIEW_ALLOW), /RESEARCH_ALLOWLIST_INVALID/);
    assert.throws(() => researchGate(games, REAL_NOW, path.join(REPO, 'data/a-handoff'), allowlist(dir, 'a'.repeat(64)), { preview: true }), /RESEARCH_ALLOWLIST_INVALID/);
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

test('real 0319 (Mosport-NBA #199 adfd97c): canonical bytes, digest = delivery projectionDigest, preview pin = delivery record', () => {
  const raw = REAL();
  assert.ok(REAL_BYTES.equals(Buffer.from(C.canonical(raw) + '\n')), 'A wrote canonical JSON + one newline');
  assert.equal(RD.digest(raw), 'c7735353b4234360bb35eb4ded36a81765544f322deb63155246b98db4713eab');
  assert.equal(RD.digest(raw), DELIVERY.deliveryReceipt.projectionDigest);
  assert.equal(DELIVERY.aCommit, '3b6cc73bec21294a7334363ec7fd0a3ecfa13270');
  assert.equal(DELIVERY.publicationEligibility, 'PREVIEW_ONLY');
  const allow = JSON.parse(fs.readFileSync(PREVIEW_ALLOW, 'utf8'));
  assert.equal(allow.schema, 'mosport-b/research-display-preview-allowlist@1');
  assert.deepEqual(allow.entries.map(e => [e.nbaGameId, e.date, e.sha256, e.aCommit]),
    [[ID, '2026-12-01', DELIVERY.deliveryReceipt.projectionDigest, DELIVERY.aCommit]]);
  assert.equal(raw.publicationEligibility, 'PREVIEW_ONLY');
});

test('real 0319: refused by the public path, accepted only as preview, rebuilt byte-for-byte, held seats never drawn', () => {
  const raw = REAL();
  assert.equal(code(raw, G, { now: REAL_NOW }), 'RESEARCH_PREVIEW_ONLY');
  assert.equal(RD.view(raw, RD.digest(raw), { now: REAL_NOW }), null, 'the public browser path refuses PREVIEW_ONLY');
  assert.deepEqual(RD.validate(raw, { now: REAL_NOW, game: G, preview: true }), []);
  assert.equal(C.canonical(RD.rebuild(raw)), C.canonical(raw));
  const out = researchGate(games, REAL_NOW, path.join(REPO, 'data/a-handoff'), PREVIEW_ALLOW, { preview: true });
  assert.deepEqual(out.withheld, {});
  assert.deepEqual(out.digests, { [ID]: DELIVERY.deliveryReceipt.projectionDigest });
  const shipped = JSON.parse(out.files.get('data/research/' + ID + '.json'));
  assert.equal(C.canonical(shipped), C.canonical(raw));
  assert.equal(shipped.publicationEligibility, 'PREVIEW_ONLY', 'never rewritten to PUBLIC');
  const v = RD.view(raw, RD.digest(raw), { now: REAL_NOW, preview: true });
  assert.equal(v.preview, true);
  assert.deepEqual(v.rows.map(r => [r.featureId, r.awayValue, r.homeValue, r.pick]),
    [['SEASON_WIN_RATIO', { wins: 6, losses: 14 }, { wins: 9, losses: 11 }, 'HOME']]);
  assert.ok(!/chart\.turnovers|chart\.pointsSecondChance|TIED|UNVERIFIED_DISPLAY_UNIT|lockedAt|filedAt|formulaVersion|reason/.test(JSON.stringify(v)));
});

test('gate: a pinned canonical file for a released game ships as the whitelisted re-emit with its digest in the index', () => {
  const raw = sample(), out = gate(raw);
  assert.deepEqual(out.withheld, {});
  assert.deepEqual(out.digests, { [ID]: RD.digest(raw) });
  assert.deepEqual(JSON.parse(out.files.get('data/research/' + ID + '.json')), ordered(raw));
  assert.equal(C.canonical(ordered(raw)), C.canonical(raw));
});

test('gate: pin, bytes, identity and time failures withhold the whole file with a fixed reason', () => {
  const only = (out, reason) => assert.deepEqual([out.files.size, out.withheld], [0, { [ID + '.json']: reason }]);
  only(gate(sample(), { pin: 'b'.repeat(64) }), 'RESEARCH_DIGEST_MISMATCH');
  const edited = sample(); edited.desks[0].awayValue.wins = 11;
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
  const preview = sample(); preview.publicationEligibility = 'PREVIEW_ONLY';
  only(gate(preview), 'RESEARCH_PREVIEW_ONLY');
  const dir = handoff(sample());
  try {
    fs.rmSync(path.join(dir, '2026-12-01', ID, 'research-display.json'));
    only(researchGate(games, NOW, dir, allowlist(dir, RD.digest(sample()))), 'RESEARCH_FILE_MISSING');
    assert.throws(() => researchGate(games, NOW, dir, allowlist(dir, RD.digest(sample()), { note: 'x' })), /RESEARCH_ALLOWLIST_ENTRY_INVALID/);
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

test('validate: A’s published shape only; private, unknown or draft fields, a value on a held seat and unpublished units are refused', () => {
  assert.equal(code(sample()), undefined);
  const hyp = sample(); hyp.desks[0].hypothesis = 'private';
  assert.equal(code(hyp), 'RESEARCH_DESK');
  const extra = sample(); extra.rawPayload = {};
  assert.equal(code(extra), 'RESEARCH_SHAPE');
  const official = sample(); official.mosport = { pick: 'HOME' };
  assert.equal(code(official), 'RESEARCH_SHAPE', 'A has published no official block');
  const internal = sample(); internal.publicationEligibility = 'INTERNAL';
  assert.equal(code(internal), 'RESEARCH_NOT_ELIGIBLE');
  assert.equal(code(internal, G, { preview: true }), 'RESEARCH_NOT_ELIGIBLE');
  const pending = sample(); pending.analysisState = 'PENDING';
  assert.equal(code(pending), 'RESEARCH_NOT_ELIGIBLE');
  // The #198 draft shape (display:{state}, record:{…}, unit 'record', sources without kind) is not A's contract.
  const draft = sample(); draft.desks[0] = { ...draft.desks[0], display: { state: 'SHOW' } }; delete draft.desks[0].displayEligible;
  assert.equal(code(draft), 'RESEARCH_DESK');
  const oldUnit = sample(); oldUnit.desks[0].unit = 'record';
  assert.equal(code(oldUnit), 'RESEARCH_DESK');
  const numeric = sample(); numeric.desks[1] = { ...numeric.desks[1], awayValue: 13.4, homeValue: 16.9, unit: 'per-game', displayPrecision: 1, pick: 'AWAY', displayEligible: true, reason: null, sources: src() };
  assert.equal(code(numeric), 'RESEARCH_DESK', 'no numeric display unit is published by A');
  const leak = sample(); leak.desks[1].awayValue = { wins: 1, losses: 1 };
  assert.equal(code(leak), 'RESEARCH_DESK');
  const heldPick = sample(); heldPick.desks[1].pick = 'HOME';
  assert.equal(code(heldPick), 'RESEARCH_DESK');
  const noReason = sample(); noReason.desks[1].reason = null;
  assert.equal(code(noReason), 'RESEARCH_DESK');
  const shownReason = sample(); shownReason.desks[0].reason = 'HIGHER_WIN_RATIO';
  assert.equal(code(shownReason), 'RESEARCH_DESK');
  const noSource = sample(); noSource.desks[0].sources = [];
  assert.equal(code(noSource), 'RESEARCH_DESK');
  const noKind = sample(); noKind.desks[0].sources = [{ url: NBA, observedAt: '2026-12-01T05:27:56.320Z' }];
  assert.equal(code(noKind), 'RESEARCH_DESK');
  const wrongKind = sample(); wrongKind.desks[0].sources = [{ kind: 'ESPN_SCOREBOARD', url: NBA, observedAt: '2026-12-01T05:27:56.320Z' }];
  assert.equal(code(wrongKind), 'RESEARCH_DESK');
  const badUrl = sample(); badUrl.desks[0].sources = [{ kind: 'NBA_GAME_PAGE', url: 'https://example.com/x', observedAt: '2026-12-01T05:27:56.320Z' }];
  assert.equal(code(badUrl), 'RESEARCH_DESK');
  const otherGame = sample(); otherGame.desks[0].sources = [{ kind: 'NBA_GAME_PAGE', url: 'https://www.nba.com/game/ind-vs-cle-0022600320', observedAt: '2026-12-01T05:27:56.320Z' }];
  assert.equal(code(otherGame), 'RESEARCH_DESK');
});

test('view: needs the index digest; drops held seats; never exposes lock times or reasons', () => {
  const raw = sample(), pin = RD.digest(raw);
  assert.equal(RD.view(raw, 'c'.repeat(64), { now: NOW }), null);
  assert.equal(RD.view(raw, undefined, { now: NOW }), null);
  const v = RD.view(raw, pin, { now: NOW });
  assert.deepEqual(v.rows.map(r => r.featureId), ['SEASON_WIN_RATIO']);
  assert.equal(v.mosport, null);
  assert.equal(v.preview, false);
  assert.ok(!/lockedAt|filedAt|formulaVersion|reason|displayEligible/.test(JSON.stringify(v)));
  const none = sample(); none.desks = [none.desks[1], none.desks[2]];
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

test('board (real 0319 preview): one record row, PREVIEW mark, held turnovers / second-chance seats absent, forbidden wording never appears', () => {
  for (const lang of ['zh', 'en']) {
    const { B, c } = board(lang);
    const raw = REAL(), v = RD.view(raw, RD.digest(raw), { now: REAL_NOW, preview: true });
    const html = B.render(c, v);
    assert.equal((html.match(/class="rb-row/g) || []).length, 1);
    assert.ok(html.includes('data-feature="SEASON_WIN_RATIO"'));
    assert.ok(html.includes(lang === 'zh' ? '6 勝 14 敗' : '6–14') && html.includes(lang === 'zh' ? '9 勝 11 敗' : '9–11'));
    assert.ok(html.includes(lang === 'zh' ? '僅供預覽 · 尚未公開' : 'Preview only · not published'));
    assert.ok(!/chart\.turnovers|chart\.pointsSecondChance|TIED|UNVERIFIED_DISPLAY_UNIT|2026-12-01T/.test(html));
    assert.ok(!(lang === 'zh' ? /失誤|二次進攻|二波/ : /Turnover|Second-chance/i).test(html.replace(/<[^>]+>/g, ' ')));
    assert.ok(!FORBIDDEN.test(html.replace(/<[^>]+>/g, ' ')), lang);
    assert.ok(!/rb-verdict|rb-who-official/.test(html));
    assert.ok(html.includes('<mo-team-logo code="IND"') && html.includes('<mo-team-logo code="CLE"'));
  }
});

test('board (TEST SAMPLE): a public view carries no PREVIEW mark; a feature without an approved card is omitted', () => {
  const { B, c } = board('en');
  const raw = sample(), v = RD.view(raw, RD.digest(raw), { now: NOW });
  const html = B.render(c, v);
  assert.ok(!/rb-preview|Preview only/.test(html));
  assert.ok(html.includes('10–10') && html.includes('12–8'));
  const unknown = { ...v, rows: [{ ...v.rows[0], featureId: 'chart.threePointersMade' }] };
  assert.deepEqual(B.plan(unknown).omitted, [{ featureId: 'chart.threePointersMade', reason: 'NO_APPROVED_CARD' }]);
  assert.equal(B.render(c, unknown), '');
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
  const ids = ['reporter', 'fan', 'streetballer', 'anchor', 'offense', 'defense', 'player'].map(n => 'character-' + n);
  const ok = cleanRegistry(reg, publication);
  const active = id => reg.logos[id].versions.find(v => v.id === reg.logos[id].activeVersion);
  for (const id of ids) assert.deepEqual(ok.cleaned.logos[id].versions.map(v => v.id), [reg.logos[id].activeVersion], id + ': the public build ships the active version only');
  assert.ok(ids.every(id => ok.files.includes(active(id).file)));
  const all = 1;
  const kept = mutate => { const r = JSON.parse(JSON.stringify(reg)); mutate(r.logos['character-fan'].versions.find(v => v.id === r.logos['character-fan'].activeVersion)); return cleanRegistry(r, publication).cleaned.logos['character-fan'].versions.length; };
  assert.equal(kept(v => { v.provenance.approvedBy = null; }), all - 1);
  assert.equal(kept(v => { v.rights.status = 'UNVERIFIED'; }), all - 1);
  assert.equal(kept(v => { v.content.kinds = ['brand-mark']; }), all - 1);
  assert.equal(kept(v => { v.content.kinds.push('athlete'); }), all - 1);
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

test('board: every feature and channel points at an icon that exists; the record channel stands on the side it picks', () => {
  const { B, c } = board('zh');
  const I = require('../../site/js/pages/research-icons.js');
  for (const f of Object.values(B.FEATURES)) assert.ok(I.has(f.icon) && B.CHANNELS[f.channel], f.icon);
  for (const ch of Object.values(B.CHANNELS)) assert.ok(I.has(ch.icon));
  const raw = sample();
  const html = B.render(c, RD.view(raw, RD.digest(raw), { now: NOW }));
  assert.equal((html.match(/<b class="rb-who/g) || []).length, 1);
  assert.ok(/<mo-character name="reporter" jersey="#[0-9A-F]{6}" trim="#[0-9A-F]{6}">/i.test(html));
});

test('preview build: refused on Vercel or CI, so a PREVIEW_ONLY file cannot reach a deployment', () => {
  const { build } = require('../../scripts/build-public-release.js');
  const out = path.join(os.tmpdir(), 'mosport-preview-refused-' + process.pid);
  for (const key of ['VERCEL', 'CI']) {
    const before = process.env[key];
    process.env[key] = '1';
    try { assert.throws(() => build(out, { researchPreview: true }), /RESEARCH_PREVIEW_NOT_DEPLOYABLE/); }
    finally { if (before === undefined) delete process.env[key]; else process.env[key] = before; }
  }
  assert.ok(!fs.existsSync(out));
});

test('characters v5: the recolourable data draws exactly the registered file in MOSPORT colours, and recolours only jersey and trim', () => {
  const CH = require('../../site/js/pages/mosport-characters.js');
  const reg = JSON.parse(fs.readFileSync(path.join(SITE, 'data/asset-registry.json'), 'utf8'));
  const rects = s => s.match(/<rect [^>]+\/>/g);
  assert.deepEqual(CH.names.slice().sort(), ['anchor', 'defense', 'fan', 'offense', 'player', 'reporter', 'streetballer']);
  for (const name of CH.names) {
    const entry = reg.logos['character-' + name];
    assert.equal(entry.activeVersion, CH.VERSION, name);
    const file = fs.readFileSync(path.join(SITE, entry.versions.find(v => v.id === entry.activeVersion).file), 'utf8');
    assert.deepEqual(rects(CH.svg(name, '#0B1A3D', '#F28A2E')), rects(file), name + ' data equals the registered file');
    const team = rects(CH.svg(name, '#860038', '#FDBB30'));
    assert.equal(team.length, rects(file).length);
    const changed = team.filter((r, i) => r !== rects(file)[i]).length;
    assert.ok(changed > 0 && changed < team.length / 2, name + ' recolours part of the figure, not all of it');
    assert.doesNotMatch(CH.svg(name, 'red; x', '<b>'), /red; x|<b>/, 'colours are validated');
  }
  assert.equal(CH.svg('lebron', '#000000', '#FFFFFF'), '');
});

test('board: each character wears the colours of the team it picks', () => {
  const { B, c } = board('zh');
  const raw = sample();
  const v = RD.view(raw, RD.digest(raw), { now: NOW });
  const html = B.render(c, v);
  const pal = B.palette(v.away, v.home);
  for (const r of v.rows) {
    const code = r.pick === 'HOME' ? v.home : v.away, k = B.kit(code, pal[r.pick === 'HOME' ? 'home' : 'away']);
    assert.ok(html.includes('jersey="' + k.jersey + '" trim="' + k.trim + '"'), r.featureId);
  }
});

test('jersey number (Founder exception 2026-12-01): only on the generic player avatar, digits only', () => {
  const CH = require('../../site/js/pages/mosport-characters.js');
  const base = CH.svg('player', '#002D62', '#FDBB30');
  const n23 = CH.svg('player', '#002D62', '#FDBB30', '23');
  assert.ok(n23.length > base.length && n23.startsWith(base.slice(0, -6)), 'the number is drawn on top of the same figure');
  assert.notEqual(CH.svg('player', '#002D62', '#FDBB30', '00'), base);
  for (const bad of ['100', '-1', '2a', '<b>', ' 7']) assert.equal(CH.svg('player', '#002D62', '#FDBB30', bad), base, bad);
  for (const name of CH.names.filter(n => n !== 'player')) assert.equal(CH.svg(name, '#002D62', '#FDBB30', '23'), CH.svg(name, '#002D62', '#FDBB30'), name);
});

test('player avatar look (Founder 2026-12-01 22:53): fixed by player ID, varied across IDs, default without an ID', () => {
  const CH = require('../../site/js/pages/mosport-characters.js');
  assert.deepEqual(CH.look('1630178'), CH.look('1630178'));
  assert.equal(CH.svg('player', '#002D62', '#FDBB30', '7', 'a1'), CH.svg('player', '#002D62', '#FDBB30', '7', 'a1'));
  assert.deepEqual(CH.look(), { pose: 0, hair: 0, hairColour: 0, skin: 0 });
  assert.deepEqual(CH.look('<script>'), CH.look());
  const looks = new Set(Array.from({ length: 300 }, (_, i) => JSON.stringify(CH.look('p' + i))));
  assert.ok(looks.size > 150, 'many different looks: ' + looks.size);
  for (const k of ['pose', 'hair', 'hairColour', 'skin']) assert.ok(new Set(Array.from({ length: 300 }, (_, i) => CH.look('p' + i)[k])).size > 2, k);
});

test('characters v5 keep pixel-v3 for rollback: own paths, unchanged bytes and digests, switchable activeVersion', () => {
  const crypto = require('node:crypto');
  const R = require('../../site/js/assets/registry.js');
  const reg = JSON.parse(fs.readFileSync(path.join(SITE, 'data/asset-registry.json'), 'utf8'));
  assert.equal(reg.registryVersion, '2026-12-01-characters-v5');
  for (const name of ['reporter', 'fan', 'streetballer', 'anchor']) {
    const entry = reg.logos['character-' + name], v3 = entry.versions.find(v => v.id === 'pixel-v3'), v5 = entry.versions.find(v => v.id === 'pixel-v5');
    assert.ok(v3 && v5 && v3.file !== v5.file, name);
    for (const v of [v3, v5]) assert.equal(crypto.createHash('sha256').update(fs.readFileSync(path.join(SITE, v.file))).digest('hex'), v.sha256, name + ' ' + v.id);
    const back = JSON.parse(JSON.stringify(reg)); back.logos['character-' + name].activeVersion = 'pixel-v3';
    const res = R.resolveLogo(back, 'character-' + name, { mode: 'production' });
    assert.deepEqual([res.state, res.version, res.src], ['art', 'pixel-v3', v3.file], name + ' rolls back to v3');
    assert.equal(R.resolveLogo(reg, 'character-' + name, { mode: 'production' }).src, v5.file);
  }
  const { cleanRegistry } = require('../../scripts/build-public-release.js');
  const publication = JSON.parse(fs.readFileSync(path.join(SITE, 'data/team-logo-publication.json'), 'utf8'));
  const out = cleanRegistry(reg, publication);
  assert.ok(out.files.includes('assets/characters/v5/player.svg') && out.files.includes('assets/characters/v5/fan.svg'));
  const back = JSON.parse(JSON.stringify(reg)); back.logos['character-fan'].activeVersion = 'pixel-v3';
  assert.ok(cleanRegistry(back, publication).files.includes('assets/characters/fan.svg'), 'a rollback ships the v3 file');
});
