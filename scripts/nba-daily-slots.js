/* GitHub's run history exposes creation time, but no nominal schedule timestamp. */
const fs = require('node:fs');
const path = require('node:path');
const { RESULTS_FROM_DAY } = require('./nba-daily-results.js');
const { etDate, addEtDays, resultsDeadline } = require('./nba-daily-report.js');

const DAY_MS = 24 * 60 * 60 * 1000;

const slots = {
  results: {
    '7 12,15,18,21,23 * * *': 'pregame',
    '37 12,15,18,21,23 * * *': 'pregame',
    '23 0-8,22,23 * * *': 'results',
    '37 0-8,22 * * *': 'results',
    '52 23 * * *': 'results'
  },
  report: {
    '30 8 * * *': 'report',
    '57 8 * * *': 'report',
    '30 9 * * *': 'social',
    '52 9 * * *': 'social',
    // 「今日賽程」 column (scripts/daily-social-columns.js): 06:15 Asia/Taipei primary slot and 06:40 backup slot,
    // gated like the other social slots; 07:00 monitor that checks the column's receipts (slot_check).
    '15 22 * * *': 'social',
    '40 22 * * *': 'social',
    '0 23 * * *': 'monitor',
    '30 10 * * *': 'monitor'
  }
};

function scheduledStep(workflow, cron) {
  const entries = slots[workflow];
  if (!entries || !Object.hasOwn(entries, cron)) throw new Error('UNKNOWN_DAILY_CRON');
  return entries[cron];
}

/** Every UTC occurrence of a daily cron ('M H[,H|H-H] * * *') on the UTC day of `now` and the day before. */
function occurrences(cron, now) {
  const utcDay = now.slice(0, 10);
  const [minute, hours] = cron.split(' ');
  const expanded = hours.split(',').flatMap(part => {
    const [start, end = start] = part.split('-').map(Number);
    return Array.from({ length: end - start + 1 }, (_, i) => start + i);
  });
  return [addEtDays(utcDay, -1), utcDay].flatMap(day => expanded.map(hour =>
    day + 'T' + String(hour).padStart(2, '0') + ':' + minute.padStart(2, '0') + ':00Z'));
}

function expectedSlots(workflow, now) {
  const cutoff = Date.parse(now) - DAY_MS;
  return Object.entries(slots[workflow]).flatMap(([cron, step]) =>
    occurrences(cron, now).map(at => ({ at, cron, step }))
      .filter(({ at }) => Date.parse(at) >= cutoff && Date.parse(at) <= Date.parse(now))
  ).sort((a, b) => a.at.localeCompare(b.at));
}

/**
 * The nominal UTC time of the slot a scheduled run belongs to: the latest occurrence of its cron at or before
 * the run's creation time. GitHub starts a scheduled run late, never early, and exposes no nominal timestamp,
 * so this is the same attribution observedSlots uses. A run delivered more than a day late is attributed to
 * the later occurrence of the same cron and cannot be told apart from it.
 */
function nominalSlot(workflow, cron, createdAt) {
  scheduledStep(workflow, cron);
  const t = Date.parse(createdAt);
  if (typeof createdAt !== 'string' || !Number.isFinite(t)) throw new Error('BAD_RUN_TIME');
  const at = occurrences(cron, new Date(t).toISOString()).filter(o => Date.parse(o) <= t).sort().at(-1);
  if (!at) throw new Error('NO_SLOT_BEFORE_RUN');
  return at;
}

function observedSlots(workflow, now, runs) {
  const expected = expectedSlots(workflow, now);
  const latestFirst = [...expected].reverse();
  for (const run of runs) {
    const slot = latestFirst.find(({ at, cron }) =>
      run.displayTitle === 'NBA schedule: ' + cron && Date.parse(at) <= Date.parse(run.createdAt));
    if (slot) slot.run = run.databaseId;
  }
  return expected;
}

function missedProducts(workflow, enabled, now, siteRoot) {
  if (enabled === 'off') return [];
  const read = rel => {
    const file = path.join(siteRoot, rel);
    return fs.existsSync(file) ? JSON.parse(fs.readFileSync(file, 'utf8')) : null;
  };
  const today = etDate(now);
  const byDay = new Map();
  for (const row of read('data/nba-season-2026-27.json').games) {
    const day = etDate(row[3]);
    if (!byDay.has(day)) byDay.set(day, []);
    byDay.get(day).push(row);
  }
  const index = workflow === 'report' ? read('data/daily/index.json') : null;
  const cutoff = Date.parse(now);
  const inWindow = deadline => deadline <= cutoff && deadline >= cutoff - DAY_MS;
  const missing = [];
  for (const [day, games] of byDay) {
    if (day < RESULTS_FROM_DAY || day > today) continue;
    const next = addEtDays(day, 1);
    if (workflow === 'report') {
      if (inWindow(Date.parse(next + 'T09:30:00Z')) && !index?.days.includes(day)) {
        missing.push({ step: 'report', day, count: games.length });
      }
      continue;
    }
    const missingPregame = games.filter(([id, , , tipoff]) => {
      const deadline = Date.parse(tipoff);
      if (!inWindow(deadline)) return false;
      const schedule = read('data/schedules/' + id + '.json');
      const analysis = read('data/analysis/' + id + '.json');
      return !(Date.parse(schedule?.source?.observedAt) < deadline &&
        Date.parse(analysis?.pregame?.frozenAt) < deadline);
    }).length;
    if (missingPregame) missing.push({ step: 'pregame', day, count: missingPregame });
    if (enabled === 'all' && inWindow(resultsDeadline(day))) {
      const count = games.filter(([id]) => read('data/results/' + id + '.json')?.status !== 'FINAL').length;
      if (count) missing.push({ step: 'results', day, count });
    }
  }
  return missing;
}

if (require.main === module) {
  const [command, workflow, arg, history, cron] = process.argv.slice(2);
  if (command === 'step') {
    console.log(scheduledStep(workflow, arg));
  } else if (command === 'summary') {
    scheduledStep(workflow, cron);
    const now = new Date().toISOString();
    console.log('### Scheduled slots (UTC, past 24 hours)');
    console.log('Runs are attributed by cron and creation time. A delayed run can appear under a later occurrence of the same cron.');
    const runs = history ? JSON.parse(fs.readFileSync(history, 'utf8')) : [];
    if (!history) console.log('Scheduled run history unavailable.');
    for (const slot of observedSlots(workflow, now, runs)) {
      const status = slot.run ? 'run ' + slot.run : history ? 'unobserved' : 'unknown';
      console.log(`- ${slot.at} ${slot.step} — ${status}`);
    }
    const missing = missedProducts(workflow, arg, now, path.resolve(__dirname, '../site'));
    for (const { step, day, count } of missing) console.log(`- Overdue ${step} for ET ${day} (${count} games)`);
    fs.appendFileSync(process.env.GITHUB_OUTPUT, 'missing=' + missing.map(({ step, day }) => step + ':' + day).join(',') + '\n');
  }
}

module.exports = { scheduledStep, expectedSlots, observedSlots, missedProducts, nominalSlot };
