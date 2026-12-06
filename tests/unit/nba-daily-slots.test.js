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
    report: ['report', 'report', 'social', 'social', 'social', 'social', 'monitor', 'monitor']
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
    '2026-11-29T09:52:00Z', '2026-11-29T10:30:00Z', '2026-11-29T22:15:00Z', '2026-11-29T22:40:00Z', '2026-11-29T23:00:00Z',
    '2026-11-30T08:30:00Z', '2026-11-30T08:57:00Z', '2026-11-30T09:30:00Z'
  ]);
  assert.deepEqual(observedSlots('report', now, runs).map(slot => slot.run), [undefined, undefined, undefined, undefined, undefined, undefined, 42, undefined]);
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

test('every scheduled social slot, both 「今日賽程」 slots included, stays behind both repository switches', () => {
  const yaml = fs.readFileSync(path.join(__dirname, '../../.github/workflows/nba-daily-report.yml'), 'utf8');
  const job = name => {
    const start = yaml.indexOf('\n  ' + name + ':\n');
    assert.ok(start > 0, name);
    const next = yaml.slice(start + 1).search(/\n  [a-z_]+:\n/);
    return yaml.slice(start, next < 0 ? undefined : start + 1 + next);
  };
  const socialIf = job('social').match(/if: >-\n([\s\S]*?)\n    runs-on/)[1].replace(/\s+/g, ' ').trim();
  const [manual, scheduled, ...rest] = socialIf.split(' || github.event_name');
  assert.equal(rest.length, 0);
  assert.equal(manual, "github.event_name == 'workflow_dispatch' && inputs.step == 'social'");
  assert.equal(scheduled, " == 'schedule' && (github.event.schedule == '30 9 * * *' || github.event.schedule == '52 9 * * *' || " +
    "github.event.schedule == '15 22 * * *' || github.event.schedule == '40 22 * * *') && vars.MOSPORT_DAILY_REPORT_ENABLED == 'all' && vars.MOSPORT_SOCIAL_ENABLED == 'on'");
  // Every cron routed to social is in that gated condition; no other job posts.
  const crons = [...yaml.matchAll(/^\s+- cron: '([^']+)'/gm)].map(m => m[1]).filter(c => scheduledStep('report', c) === 'social');
  assert.deepEqual(crons, ['30 9 * * *', '52 9 * * *', '15 22 * * *', '40 22 * * *']);
  // The retired single 06:30 slot is gone everywhere; the 07:00 slot is the monitor, not a posting slot.
  assert.doesNotMatch(yaml, /30 22 \* \* \*/);
  assert.equal(scheduledStep('report', '0 23 * * *'), 'monitor');
  assert.throws(() => scheduledStep('report', '30 22 * * *'), /UNKNOWN_DAILY_CRON/);
  assert.ok(!scheduled.includes("'0 23 * * *'"));
  for (const c of crons) assert.ok(scheduled.includes("github.event.schedule == '" + c + "'"));
  // Only the social job runs the publisher: once in the secret-free dry-run step (--dry-run), once in the posting step.
  assert.equal(yaml.match(/nba-daily-social\.js "\$\{args\[@\]\}"/g).length, 2);
  assert.equal(job('social').match(/nba-daily-social\.js "\$\{args\[@\]\}"/g).length, 2);
  const dryStep = job('social').slice(job('social').indexOf('- name: Dry run (no secrets, no network)'), job('social').indexOf('- name: Summarize Meta credential expiry'));
  assert.match(dryStep, /args=\(.*--dry-run\)/);
  assert.equal(dryStep.match(/nba-daily-social\.js "\$\{args\[@\]\}"/g).length, 1);
  // The primary (06:15) and backup (06:40) slots post only 「今日賽程」; the afternoon slots only 「昨日賽果」;
  // any other schedule reaching this job is refused instead of being guessed as a column.
  assert.ok(job('social').includes("'schedule:15 22 * * *'|'schedule:40 22 * * *') column=schedule ;;"));
  assert.ok(job('social').includes("'schedule:30 9 * * *'|'schedule:52 9 * * *') column=results ;;"));
  assert.ok(job('social').includes('schedule:*) echo "This schedule is not a social slot: $SCHEDULE"; exit 1 ;;'));
  assert.match(job('social'), /--column "\$column"/);
  // The token check and the report keep their own slots.
  assert.doesNotMatch(job('token_check'), /15 22|40 22|0 23/);
  assert.doesNotMatch(job('report_verify'), /15 22|40 22|0 23/);
});

test('nominalSlot: a scheduled run belongs to the latest occurrence of its cron at or before its creation time', () => {
  const { nominalSlot } = require('../../scripts/nba-daily-slots.js');
  // On time, a few seconds or minutes after the cron.
  assert.equal(nominalSlot('report', '15 22 * * *', '2026-12-03T22:15:00Z'), '2026-12-03T22:15:00Z');
  assert.equal(nominalSlot('report', '15 22 * * *', '2026-12-03T22:15:30Z'), '2026-12-03T22:15:00Z');
  assert.equal(nominalSlot('report', '0 23 * * *', '2026-12-03T23:41:00Z'), '2026-12-03T23:00:00Z');
  // GitHub started the 2026-12-03 22:15 / 22:40 UTC slots at 11:01 / 11:15 UTC the next day (runs 47321413954, 47323559005).
  assert.equal(nominalSlot('report', '15 22 * * *', '2026-12-04T11:01:51Z'), '2026-12-03T22:15:00Z');
  assert.equal(nominalSlot('report', '40 22 * * *', '2026-12-04T11:15:28Z'), '2026-12-03T22:40:00Z');
  assert.equal(nominalSlot('report', '30 9 * * *', '2026-12-02T07:10:30Z'), '2026-12-01T09:30:00Z');
  // Hour lists and ranges of the results workflow.
  assert.equal(nominalSlot('results', '23 0-8,22,23 * * *', '2026-12-02T07:10:30Z'), '2026-12-02T06:23:00Z');
  assert.equal(nominalSlot('results', '23 0-8,22,23 * * *', '2026-12-02T00:10:00Z'), '2026-12-01T23:23:00Z');
  assert.throws(() => nominalSlot('report', '30 22 * * *', '2026-12-03T22:31:00Z'), /UNKNOWN_DAILY_CRON/);
  assert.throws(() => nominalSlot('report', '15 22 * * *', 'not a time'), /BAD_RUN_TIME/);
  assert.throws(() => nominalSlot('report', '15 22 * * *', undefined), /BAD_RUN_TIME/);
});
