/* Top up the NBA season catalogue (site/data/nba-season-2026-27.json) from the official day listings.
 *
 * The catalogue was compiled once, on 2026-11-28. Games the league fixes later (the NBA Cup make-up games,
 * 0022601205 onwards) are not in it, so every reader of the catalogue treats them as unknown: the pregame
 * step answers SEASON_CATALOG_MISSING, the missed-slot check never counts them, and the A-side slate builder
 * finds no match. This tool reads https://www.nba.com/games?date=<league day> with the same reader the
 * daily pregame step uses (fetchSource, the __NEXT_DATA__ cards) and adds what the league has fixed.
 *
 * What it does, per card on a listing:
 *   - still scheduled (gameStatus 1), two known teams, a real tip-off instant on that league day, not marked
 *     TBD or postponed, and not in the catalogue
 *       -> one row in games, pointing at a new source {url, observedAt, sha256} for that listing
 *          (observedAt is when the response was fully received, sha256 is of the exact bytes);
 *   - the same, for an id that was waiting in pending -> moved from pending to games;
 *   - teams or time not fixed yet, or the game is no longer a scheduled one (live, final, postponed)
 *       -> nothing is added, a pending row stays as it is. The catalogue row says SCHEDULED to the public
 *          build, so only a card the league still lists as scheduled may become one;
 *   - an id the catalogue already has -> must agree on teams and tip-off, or the whole run fails and
 *     nothing is written. A row is never overwritten. (Its status is not compared: a catalogue game that
 *     has since been played is still the same game.)
 *
 * Append only: existing sources and game rows keep their bytes and their indexes. No comparison rule
 * anywhere is changed by this file; the catalogue only gains rows.
 *
 * Default is a dry run that prints the report. --write writes the catalogue file; nothing here commits,
 * pushes, merges or deploys. Raw page bodies are never written into the repository (--raw-dir saves them
 * elsewhere, named by their sha256, for an auditor).
 *
 *   node scripts/nba-season-catalog.js --days 2026-12-06,2026-12-07 [--write] [--raw-dir <dir outside the repo>]
 */
'use strict';
const fs = require('node:fs');
const path = require('node:path');
const { parseArgs } = require('node:util');
const D = require('./nba-daily-results.js');
const { compileSeason } = require('./release-nba-season.js');

const root = path.resolve(__dirname, '..');
const CATALOG = 'data/nba-season-2026-27.json';
const SCHEMA = 'mosport-b/nba-season-catalog@1';
const ID = /^00[26]26\d{5}$/; // the ids compileSeason accepts
const MAX_DAYS = 14;
const etDay = new Intl.DateTimeFormat('en-CA', { timeZone: 'America/New_York' });
const instant = s => (typeof s === 'string' ? Date.parse(s) : NaN);
const isDay = s => typeof s === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(s) && Number.isFinite(Date.parse(s + 'T00:00:00Z')) &&
  new Date(s + 'T00:00:00Z').toISOString().slice(0, 10) === s;
/* The catalogue writes whole seconds as 2026-12-06T20:30:00Z. */
const stamp = s => new Date(s).toISOString().replace(/\.000Z$/, 'Z');

/* The file's own layout: one source, game or pending row per line. serialize(JSON.parse(file)) is the file. */
function serialize(catalog) {
  const block = rows => (rows.length ? '[\n' + rows.map(r => '    ' + JSON.stringify(r)).join(',\n') + '\n  ]' : '[]');
  return '{\n  "schema": ' + JSON.stringify(catalog.schema) + ',\n  "sources": ' + block(catalog.sources) +
    ',\n  "games": ' + block(catalog.games) + ',\n  "pending": ' + block(catalog.pending) + '\n}\n';
}

/* A card whose identity the league has fixed (teams and tip-off): returns { card } or { reason }. */
function settled(d, day, teams) {
  if (!ID.test(d.gameId)) return { reason: 'ID_OUTSIDE_CATALOG' };
  const text = typeof d.gameStatusText === 'string' ? d.gameStatusText : '';
  if (/\bTBD\b/i.test(text)) return { reason: 'TIPOFF_TBD' };
  if (/\bPPD\b|postpone|cancel/i.test(text)) return { reason: 'POSTPONED_OR_CANCELLED' };
  try { return { card: D.listingCard(d, day, teams) }; } catch (e) {
    if (!(e instanceof D.Blocked)) throw e;
    return { reason: e.code };
  }
}

/* listings: [{ day, source }] where source is fetchSource's { url, observedAt, sha256, bytes, body }.
   Returns the next catalogue and a report; throws Blocked without changing anything. */
function topUp(catalog, listings, teams, now) {
  if (!catalog || catalog.schema !== SCHEMA || ![catalog.sources, catalog.games, catalog.pending].every(Array.isArray))
    throw new D.Blocked('SEASON_CATALOG_UNREADABLE');
  const games = new Map(catalog.games.map(row => [row[0], row]));
  const pending = new Map(catalog.pending.map(row => [row[0], row]));
  const sources = catalog.sources.slice();
  const seen = new Set(), days = new Set();
  const report = { now, days: [] };

  for (const { day, source } of listings) {
    if (!isDay(day) || days.has(day)) throw new D.Blocked('SEASON_TOP_UP_DAY_INVALID', String(day));
    days.add(day);
    if (!source || source.url !== D.listingUrl(day) || !/^[0-9a-f]{64}$/.test(source.sha256) ||
        !Number.isFinite(instant(source.observedAt)) || instant(source.observedAt) > instant(now))
      throw new D.Blocked('SEASON_TOP_UP_SOURCE_INVALID', day);
    const out = { day, url: source.url, observedAt: source.observedAt, sha256: source.sha256, bytes: source.bytes, cards: [] };
    let index = null;
    for (const d of D.listingCardData(source, day)) {
      if (seen.has(d.gameId)) throw new D.Blocked('LISTING_DUPLICATE_CARD', d.gameId);
      seen.add(d.gameId);
      const row = { gameId: d.gameId, ...(typeof d.gameStatusText === 'string' ? { statusText: d.gameStatusText } : {}) };
      out.cards.push(row);
      const have = games.get(d.gameId);
      const { card, reason } = settled(d, day, teams);
      if (!card) {
        // A row the catalogue already publishes that the league no longer shows as fixed is not ours to drop.
        if (have) throw new D.Blocked('SEASON_CATALOG_CONFLICT', d.gameId + ' listed as ' + reason);
        Object.assign(row, { state: pending.has(d.gameId) ? 'STILL_PENDING' : 'NOT_SETTLED', reason });
        continue;
      }
      Object.assign(row, { away: card.away, home: card.home, tipoff: stamp(card.tipoff), status: card.status });
      if (have) {
        if (have[1] !== card.away || have[2] !== card.home || instant(have[3]) !== instant(card.tipoff))
          throw new D.Blocked('SEASON_CATALOG_CONFLICT', d.gameId + ' catalogue ' + have.slice(1, 4).join(' ') +
            ', listing ' + [card.away, card.home, row.tipoff].join(' '));
        row.state = 'ALREADY_IN_CATALOG';
        continue;
      }
      // A new row is published as SCHEDULED: only a card the listing itself still shows as scheduled becomes one.
      if (card.status !== 1) {
        Object.assign(row, { state: pending.has(d.gameId) ? 'STILL_PENDING' : 'NOT_SETTLED', reason: 'NOT_SCHEDULED' });
        continue;
      }
      if (index === null) { index = sources.length; sources.push({ url: source.url, observedAt: source.observedAt, sha256: source.sha256 }); }
      games.set(d.gameId, [d.gameId, card.away, card.home, row.tipoff, index]);
      row.state = pending.delete(d.gameId) ? 'PROMOTED_FROM_PENDING' : 'ADDED';
    }
    report.days.push(out);
  }

  const next = {
    schema: catalog.schema, sources,
    // The file's order: by tip-off, then id. Rows already there keep their relative order.
    games: [...games.values()].sort((a, b) => instant(a[3]) - instant(b[3]) || (a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : 0)),
    pending: catalog.pending.filter(row => pending.has(row[0]))
  };
  // The public build's own reading of the catalogue must accept the result.
  try { compileSeason(next, [], teams, now); } catch (e) { throw new D.Blocked('SEASON_TOP_UP_REJECTED', e.message); }
  const count = state => report.days.reduce((n, d) => n + d.cards.filter(c => c.state === state).length, 0);
  report.added = count('ADDED');
  report.promoted = count('PROMOTED_FROM_PENDING');
  report.notSettled = count('NOT_SETTLED') + count('STILL_PENDING');
  report.catalog = { sources: next.sources.length, games: next.games.length, pending: next.pending.length };
  report.changed = report.added + report.promoted > 0;
  return { catalog: next, report };
}

async function run({ days, write = false, rawDir = null, siteRoot = path.join(root, 'site'), fetchImpl, clock } = {}) {
  if (!Array.isArray(days) || !days.length || days.length > MAX_DAYS || !days.every(isDay))
    throw new D.Blocked('SEASON_TOP_UP_DAY_INVALID');
  if (rawDir && !path.relative(root, path.resolve(rawDir)).startsWith('..')) throw new D.Blocked('RAW_DIR_INSIDE_REPOSITORY');
  const file = path.join(siteRoot, CATALOG);
  const text = fs.readFileSync(file, 'utf8');
  const catalog = JSON.parse(text);
  if (serialize(catalog) !== text) throw new D.Blocked('SEASON_CATALOG_LAYOUT_CHANGED');
  D.useSiteRoot(siteRoot);
  const teams = D.teamCodes();
  const listings = [];
  for (const day of days) listings.push({ day, source: await D.fetchSource(D.listingUrl(day), fetchImpl, clock) });
  const now = (clock || (() => new Date().toISOString()))();
  const { catalog: next, report } = topUp(catalog, listings, teams, now);
  report.written = false;
  if (rawDir) {
    fs.mkdirSync(rawDir, { recursive: true });
    for (const { source } of listings) fs.writeFileSync(path.join(rawDir, source.sha256 + '.bin'), source.body);
  }
  if (write && report.changed) { fs.writeFileSync(file, serialize(next)); report.written = true; }
  return report;
}

if (require.main === module) {
  (async () => {
    const { values } = parseArgs({ options: { days: { type: 'string' }, write: { type: 'boolean' }, 'raw-dir': { type: 'string' } } });
    const days = String(values.days || '').split(',').map(s => s.trim()).filter(Boolean);
    const report = await run({ days, write: !!values.write, rawDir: values['raw-dir'] || null });
    console.log(JSON.stringify(report, null, 2));
  })().catch(e => {
    console.error('SEASON_CATALOG_TOP_UP_BLOCKED: ' + (e instanceof D.Blocked ? e.message : (e && e.stack) || e));
    process.exitCode = 1;
  });
}

module.exports = { topUp, run, serialize, settled, CATALOG };
