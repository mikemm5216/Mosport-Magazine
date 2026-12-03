'use strict';

const fs = require('node:fs/promises');
const path = require('node:path');
const { defaultFinalsDay, etDate } = require('./nba-daily-report.js');
const { compileSeason } = require('./release-nba-season.js');

const ORIGIN = 'https://www.mosport.app';
const taipeiDate = new Intl.DateTimeFormat('sv-SE', { timeZone: 'Asia/Taipei', dateStyle: 'short' });
const CATALOG = 'data/nba-season-2026-27.json';

async function readFileOrNull(file) {
  try {
    return await fs.readFile(file);
  } catch (error) {
    if (error.code !== 'ENOENT') throw error;
    return null;
  }
}

async function checkReader({ phase, taskTime, siteRoot, fetchImpl = fetch }) {
  if (phase !== 'morning' && phase !== 'evening') throw new Error('READER_PHASE_INVALID');
  if (!taskTime || !Number.isFinite(Date.parse(taskTime))) throw new Error('READER_TASK_TIME_UNKNOWN');

  const date = taipeiDate.format(new Date(taskTime));
  const leagueDay = phase === 'evening' ? defaultFinalsDay(taskTime) : null;
  const catalog = JSON.parse(await fs.readFile(path.join(siteRoot, CATALOG), 'utf8'));
  if (catalog.schema !== 'mosport-b/nba-season-catalog@1' || !Array.isArray(catalog.games) ||
      catalog.games.some(row => !Array.isArray(row) || !/^\d{10}$/.test(row[0]) || !Number.isFinite(Date.parse(row[3])))) {
    throw new Error('READER_CATALOG_INVALID');
  }
  const games = catalog.games.filter(([, , , tip]) => leagueDay
    ? etDate(tip) === leagueDay
    : taipeiDate.format(new Date(tip)) === date);

  async function get(publicPath, expected = null) {
    const url = ORIGIN + publicPath;
    try {
      const response = await fetchImpl(url, { redirect: 'error', signal: AbortSignal.timeout(8000) });
      if (!response.ok) return { path: publicPath, status: 'HTTP_' + response.status };
      const bytes = Buffer.from(await response.arrayBuffer());
      if (expected) return { path: publicPath, status: bytes.equals(expected) ? 'OK' : 'VERSION_MISMATCH' };
      const html = bytes.toString('utf8');
      const ready = /<body[^>]*class="[^"]*\bpage-reader-v3\b/.test(html) &&
        html.includes('src="js/pages/reader-v3.js"');
      return { path: publicPath, status: ready ? 'OK' : 'READER_HTML_MISMATCH' };
    } catch {
      return { path: publicPath, status: 'FETCH_FAILED' };
    }
  }

  const dataChecks = games.map(([id]) => ({
    rel: 'data/' + (phase === 'morning' ? 'schedules' : 'results') + '/' + id + '.json',
    needsFinal: phase === 'evening'
  }));
  if (leagueDay && games.length) dataChecks.push({ rel: 'data/daily/' + leagueDay + '.json' });
  const checks = [await get('/')];
  let seasonSchedules;
  for (const { rel, needsFinal } of dataChecks) {
    let bytes = await readFileOrNull(path.join(siteRoot, rel));
    if (!bytes && phase === 'morning') {
      if (!seasonSchedules) {
        const registry = JSON.parse(await fs.readFile(path.join(siteRoot, 'data/asset-registry.json'), 'utf8'));
        const teams = new Set(Object.keys(registry.teamLogos.entries));
        seasonSchedules = compileSeason(catalog, [], teams, new Date().toISOString()).files;
      }
      bytes = seasonSchedules.get(rel);
    }
    if (!bytes || (needsFinal && JSON.parse(bytes.toString()).status !== 'FINAL')) {
      checks.push({ path: '/' + rel, status: 'SOURCE_NOT_READY' });
    } else {
      checks.push(await get('/' + rel, bytes));
    }
  }
  return { date, phase, leagueDay, checkedGames: games.length, checks };
}

async function main([phase, taskTime]) {
  const report = await checkReader({ phase, taskTime, siteRoot: path.join(__dirname, '../site') });
  console.log(JSON.stringify(report, null, 2));
  const missing = report.checks.filter(({ status }) => status !== 'OK');
  if (missing.length) {
    if (process.env.GITHUB_OUTPUT) {
      await fs.appendFile(process.env.GITHUB_OUTPUT, 'missing=' + report.date + ':' + report.phase + '\n');
    }
    process.exitCode = 1;
  }
}

if (require.main === module) {
  main(process.argv.slice(2)).catch(error => {
    console.error(error.message);
    process.exitCode = 1;
  });
}

module.exports = { checkReader };
