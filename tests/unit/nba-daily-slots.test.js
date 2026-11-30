'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { scheduledStep, expectedSlots, observedSlots, missedProducts } = require('../../scripts/nba-daily-slots.js');

test('each declared cron is explicitly routed and unknown schedules fail', () => {
  const expected = {
    results: ['pregame', 'pregame', 'results', 'results', 'results'],
    report: ['report', 'report', 'social', 'social']
  };
  for (const [workflow, steps] of Object.entries(expected)) {
    const yaml = fs.readFileSync(path.join(__dirname, '../../.github/workflows', 'nba-daily-' + workflow + '.yml'), 'utf8');
    const crons = [...yaml.matchAll(/^\s+- cron: '([^']+)'/gm)].map(match => match[1]);
    assert.deepEqual(crons.map(cron => scheduledStep(workflow, cron)), steps);
    if (workflow === 'report') {
      for (const cron of crons) assert.ok(yaml.includes("github.event.schedule == '" + cron + "'"));
    }
    assert.throws(() => scheduledStep(workflow, '0 0 * * *'), /UNKNOWN_DAILY_CRON/);
  }
});

test('rolling slot history attributes arrivals to their own cron and reports unobserved slots', () => {
  const now = '2026-11-30T09:40:00Z';
  const runs = [{ databaseId: 42, displayTitle: 'NBA schedule: 57 8 * * *', createdAt: '2026-11-30T09:10:00Z' }];
  const expected = expectedSlots('report', now);
  assert.deepEqual(expected.map(slot => slot.at), [
    '2026-11-29T09:52:00Z', '2026-11-30T08:30:00Z', '2026-11-30T08:57:00Z', '2026-11-30T09:30:00Z'
  ]);
  assert.deepEqual(observedSlots('report', now, runs).map(slot => slot.run), [undefined, undefined, 42, undefined]);
});

test('deadlines check product evidence even if GitHub lists a successful slot', t => {
  const site = fs.mkdtempSync(path.join(os.tmpdir(), 'daily-slot-evidence-'));
  t.after(() => fs.rmSync(site, { recursive: true, force: true }));
  const game = ['0022600305', 'MIA', 'CLE', '2026-11-29T20:30:00Z'];
  const [id] = game;
  function write(rel, data) {
    const file = path.join(site, 'data', rel);
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, JSON.stringify(data));
  }
  const lateGame = ['0022600306', 'LAL', 'GSW', '2026-11-29T23:00:00Z'];
  write('nba-season-2026-27.json', { games: [game, lateGame] });
  const timelyForLateGame = '2026-11-29T21:30:00Z';
  write('schedules/' + lateGame[0] + '.json', { source: { observedAt: timelyForLateGame } });
  write('analysis/' + lateGame[0] + '.json', { pregame: { frozenAt: timelyForLateGame } });
  write('results/' + lateGame[0] + '.json', { status: 'FINAL' });
  write('schedules/' + id + '.json', { source: { observedAt: '2026-11-29T20:00:00Z' } });
  write('analysis/' + id + '.json', { pregame: { frozenAt: game[3] } });
  const now = '2026-11-30T09:30:00Z';
  assert.deepEqual(missedProducts('results', 'all', now, site).map(row => row.step), ['pregame', 'results']);
  assert.deepEqual(missedProducts('results', 'pregame', now, site), [{ step: 'pregame', day: '2026-11-29', count: 1 }]);
  const twoEtDatesLater = '2026-12-01T05:10:00Z';
  assert.deepEqual(missedProducts('results', 'all', twoEtDatesLater, site).map(row => row.step), ['results']);
  assert.deepEqual(missedProducts('report', 'all', now, site).map(row => row.step), ['report']);
  assert.deepEqual(missedProducts('report', 'all', '2026-12-01T09:30:01Z', site), []);
  write('analysis/' + id + '.json', { pregame: { frozenAt: '2026-11-29T20:00:00Z' } });
  write('results/' + id + '.json', { status: 'FINAL' });
  write('daily/index.json', { days: ['2026-11-29'] });
  assert.deepEqual(missedProducts('results', 'all', now, site), []);
  assert.deepEqual(missedProducts('report', 'all', now, site), []);
});
