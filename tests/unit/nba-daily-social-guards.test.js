'use strict';
/* Two operational guards of .github/workflows/nba-daily-report.yml (EOD review 2026-12-04):
 *  1. TOO_LATE_SLOT: a scheduled social slot that GitHub starts too late posts nothing and raises no alert.
 *     Counter-examples: runs 47321413954 (cron 15 22, created 2026-12-04T11:01:51Z = 19:01 Taipei) and
 *     47323559005 (cron 40 22, created 2026-12-04T11:15:28Z = 19:15 Taipei), which selected the next Taipei
 *     day's 今日賽程 and failed with SCHEDULE_FILE_MISSING; the 19:29 monitor run 47325616507 did the same.
 *  2. DRY RUN label: a manual run with dry_run=true says 「DRY RUN — 未發布」 in its run name and on the first
 *     line of its job summary, with step / date / column. Counter-example: run 47317602632 (18:37 Taipei).
 *     QA of ebf8f23 (PR #143): a run created on time that reaches the posting step after the window (queued in
 *     the concurrency group, or after the wait for Vercel) must be skipped too: the guard also judges the real
 *     time of the check, before any file is selected and again before the publisher.
 * The workflow steps are executed here with bash from the YAML text, so the test follows the file itself. */
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { spawnSync } = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const S = require('../../scripts/nba-daily-social.js');
const Social = require('../../scripts/daily-social-columns.js');

const ROOT = path.join(__dirname, '../..');
const yaml = fs.readFileSync(path.join(ROOT, '.github/workflows/nba-daily-report.yml'), 'utf8');
const DRY_LABEL = 'DRY RUN — 未發布';

function job(name) {
  const start = yaml.indexOf('\n  ' + name + ':\n');
  assert.ok(start > 0, name);
  const next = yaml.slice(start + 1).search(/\n  [a-z_]+:\n/);
  return yaml.slice(start, next < 0 ? undefined : start + 1 + next);
}
/** The steps of a job, each as its YAML text (from "      - " to the next step). */
function steps(name) {
  const body = job(name);
  const from = body.indexOf('\n    steps:\n');
  assert.ok(from > 0, name + ' steps');
  return body.slice(from + '\n    steps:\n'.length).replace(/^ {6}#.*\n/gm, '').split(/\n(?=      - )/);
}
function step(jobName, stepName) {
  const found = steps(jobName).filter(s => s.startsWith('      - name: ' + stepName + '\n'));
  assert.equal(found.length, 1, jobName + ' / ' + stepName);
  return found[0];
}
/** The shell script of a `run: |` step, dedented as the runner writes it to a file. */
function runScript(stepText) {
  const at = stepText.indexOf('        run: |\n');
  assert.ok(at > 0, 'run block');
  const lines = stepText.slice(at + '        run: |\n'.length).split('\n');
  const body = [];
  for (const line of lines) {
    if (line.trim() && !line.startsWith('          ')) break;
    body.push(line.slice(10));
  }
  return body.join('\n');
}
/**
 * Run a step's script the way the runner does (bash -e), in the repository, with only the given env.
 * Nothing real can happen: `date` and `sleep` are a fake clock (`now`; sleep N moves it N seconds forward), `curl`
 * always fails (the page is never "live", so the wait for Vercel runs its full 6 x 150 s on the fake clock), the
 * day selection answers `day` ('' = nothing to post) and the publisher is only recorded. Every other node call,
 * the guard included, is the real one.
 */
function runStep(t, script, env, { now, day = '' } = {}) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'wf-step-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const bin = path.join(dir, 'bin');
  fs.mkdirSync(bin);
  const file = name => path.join(dir, name);
  const sh = (name, body) => fs.writeFileSync(path.join(bin, name), '#!/bin/sh\n' + body + '\n', { mode: 0o755 });
  const node = process.execPath;
  if (now) fs.writeFileSync(file('clock'), now);
  sh('date', 'cat "' + file('clock') + '"');
  sh('sleep', 'echo "$1" >> "' + file('sleeps') + '"\n"' + node + '" -e \'const fs = require("fs"); const [f, s] = process.argv.slice(1); ' +
    'fs.writeFileSync(f, new Date(Date.parse(fs.readFileSync(f, "utf8")) + Number(s) * 1000).toISOString().replace(".000Z", "Z"))\' "' + file('clock') + '" "$1"');
  sh('curl', 'echo "$*" >> "' + file('network-calls') + '"\nexit 1');
  sh('node', 'case " $* " in\n' +
    '  *" --scheduled-day "*) echo "$*" >> "' + file('day-selections') + '"; printf "%s" "' + day + '"; exit 0 ;;\n' +
    '  *" --social-sha "*) echo "$*" >> "' + file('publisher-calls') + '"; echo "{}"; exit 0 ;;\n' +
    'esac\nexec "' + node + '" "$@"');
  fs.writeFileSync(file('step.sh'), script);
  fs.writeFileSync(file('output'), '');
  fs.writeFileSync(file('summary'), '');
  const r = spawnSync('bash', ['-e', file('step.sh')], {
    cwd: ROOT, encoding: 'utf8',
    env: { PATH: bin + ':' + process.env.PATH, HOME: dir, RUNNER_TEMP: dir, GITHUB_OUTPUT: file('output'), GITHUB_STEP_SUMMARY: file('summary'), ...env }
  });
  const read = name => (fs.existsSync(file(name)) ? fs.readFileSync(file(name), 'utf8') : '');
  return {
    status: r.status, stdout: r.stdout, stderr: r.stderr, output: read('output'), summary: read('summary'),
    networkCalls: read('network-calls'), daySelections: read('day-selections'), publisherCalls: read('publisher-calls'),
    sleeps: read('sleeps').trim().split('\n').filter(Boolean), clock: read('clock')
  };
}

/* ---------- 1. TOO_LATE_SLOT ---------- */

test('late slot: the two 2026-12-04 runs (19:01 and 19:15 Taipei) are TOO_LATE_SLOT, for both reasons', () => {
  for (const [id, cron, createdAt, due, late] of [
    [47321413954, '15 22 * * *', '2026-12-04T11:01:51Z', '2026-12-03T22:15:00Z', 766],
    [47323559005, '40 22 * * *', '2026-12-04T11:15:28Z', '2026-12-03T22:40:00Z', 755]
  ]) {
    const r = S.slotLateness('schedule', cron, createdAt);
    assert.equal(r.tooLate, true, String(id));
    assert.equal(r.code, 'TOO_LATE_SLOT');
    assert.equal(r.code, S.TOO_LATE_SLOT);
    assert.deepEqual(r.reasons, ['PAST_PUBLISH_WINDOW', 'NEXT_TAIPEI_DAY']);
    assert.equal(r.nominalSlot, due);
    assert.equal(r.lateMinutes, late);
    // The slot's own task is the Taipei 12/4 column; the late run would have selected 12/5 (the false alert key).
    assert.equal(r.targetTaipeiDate, '2026-12-04');
    assert.equal(r.selectsTaipeiDate, '2026-12-05');
    assert.equal(r.publishTargetTaipei, '2026-12-04T07:00:00+08:00');
    assert.equal(r.graceMinutes, 60);
    assert.equal(r.deadlineTaipei, '2026-12-04T08:00:00+08:00');
    assert.match(r.message, /^TOO_LATE_SLOT: schedule slot /);
    assert.match(r.message, /Nothing is posted and no alert is opened/);
    assert.match(r.summary[0], /^### SKIP — TOO_LATE_SLOT（未發布，不開警示）$/);
    assert.ok(r.summary.join('\n').includes('現在選檔會改抓台北 2026-12-05 的欄目，不是這個時段的 2026-12-04'));
  }
});

test('late slot: on-time and normally delayed slots still post; the window ends at publish target + grace', () => {
  assert.deepEqual(S.SLOT_GRACE_MIN, { schedule: 60, results: 360 });
  const late = (column, cron, at) => S.slotLateness(column, cron, at);
  // 今日賽程: primary 06:15 and backup 06:40 Taipei, target 07:00, deadline 08:00 Taipei (00:00Z).
  for (const [cron, at] of [['15 22 * * *', '2026-12-03T22:15:30Z'], ['40 22 * * *', '2026-12-03T22:40:30Z'], ['15 22 * * *', '2026-12-03T23:40:00Z'], ['40 22 * * *', '2026-12-04T00:00:00Z']]) {
    const r = late('schedule', cron, at);
    assert.equal(r.tooLate, false, cron + ' ' + at);
    assert.equal(r.code, undefined);
    assert.equal(r.targetTaipeiDate, '2026-12-04');
    assert.equal(r.selectsTaipeiDate, '2026-12-04');
  }
  // One second past the deadline: too late, still the same Taipei day (only the publish window).
  let r = late('schedule', '15 22 * * *', '2026-12-04T00:00:01Z');
  assert.equal(r.tooLate, true);
  assert.deepEqual(r.reasons, ['PAST_PUBLISH_WINDOW']);
  assert.equal(r.selectsTaipeiDate, '2026-12-04');
  // 昨日賽果: 17:30 / 17:52 Taipei, target 17:30, deadline 23:30 Taipei (15:30Z).
  // The 2026-12-03 slots GitHub started at 19:57 and 20:05 Taipei are inside the window.
  for (const [cron, at] of [['30 9 * * *', '2026-12-03T09:30:20Z'], ['52 9 * * *', '2026-12-03T09:52:20Z'], ['30 9 * * *', '2026-12-03T11:57:31Z'], ['52 9 * * *', '2026-12-03T12:05:10Z'], ['30 9 * * *', '2026-12-03T15:30:00Z']]) {
    r = late('results', cron, at);
    assert.equal(r.tooLate, false, cron + ' ' + at);
    assert.equal(r.publishTargetTaipei, '2026-12-03T17:30:00+08:00');
    assert.equal(r.deadlineTaipei, '2026-12-03T23:30:00+08:00');
  }
  r = late('results', '30 9 * * *', '2026-12-03T15:30:01Z');
  assert.deepEqual(r.reasons, ['PAST_PUBLISH_WINDOW']);
  // After Taipei midnight the run is on the next Taipei day even though the ET day has not changed yet.
  r = late('results', '52 9 * * *', '2026-12-03T16:00:00Z');
  assert.deepEqual(r.reasons, ['PAST_PUBLISH_WINDOW', 'NEXT_TAIPEI_DAY']);
  assert.match(r.message, /it is no longer on Taipei 2026-12-03/);
  // The 2026-12-02 15:10 Taipei run of the 12/1 17:30 slot (run 46830497374): 21h40m late, next day's column.
  r = late('results', '30 9 * * *', '2026-12-02T07:10:30Z');
  assert.equal(r.nominalSlot, '2026-12-01T09:30:00Z');
  assert.equal(r.lateMinutes, 1300);
  assert.deepEqual(r.reasons, ['PAST_PUBLISH_WINDOW', 'NEXT_TAIPEI_DAY']);
  assert.equal(r.targetTaipeiDate, '2026-12-01');
  assert.equal(r.selectsTaipeiDate, '2026-12-02');
});

test('late slot: created on time but executed after the window is TOO_LATE_SLOT too; identity still comes from the creation time', () => {
  const late = (column, cron, createdAt, now) => S.slotLateness(column, cron, createdAt, { now });
  // 今日賽程 12/5: created 06:15:30 Taipei, reaches the posting step 08:01 Taipei (QA replay of ebf8f23).
  let r = late('schedule', '15 22 * * *', '2026-12-04T22:15:30Z', '2026-12-05T00:01:00Z');
  assert.equal(r.tooLate, true);
  assert.deepEqual(r.reasons, ['PAST_PUBLISH_WINDOW']);
  // The slot, its task and what it would select are still named by the creation time.
  assert.equal(r.nominalSlot, '2026-12-04T22:15:00Z');
  assert.equal(r.lateMinutes, 0);
  assert.equal(r.taskTime, '2026-12-04T22:15:30.000Z');
  assert.equal(r.targetTaipeiDate, '2026-12-05');
  assert.equal(r.selectsTaipeiDate, '2026-12-05');
  assert.equal(r.checkedTaipei, '2026-12-05T08:01:00+08:00');
  assert.match(r.message, /created 2026-12-05 06:15 Taipei \(0 min late\) and reached this check at 2026-12-05 08:01 Taipei/);
  assert.ok(r.summary.includes('- 實際執行到發文檢查的時間：台北 2026-12-05 08:01（排隊或等待上線之後）'));
  // Exactly at the deadline is still inside; the backup slot behaves the same.
  assert.equal(late('schedule', '15 22 * * *', '2026-12-04T22:15:30Z', '2026-12-05T00:00:00Z').tooLate, false);
  assert.equal(late('schedule', '40 22 * * *', '2026-12-04T22:40:30Z', '2026-12-04T23:10:00Z').tooLate, false);
  assert.deepEqual(late('schedule', '40 22 * * *', '2026-12-04T22:40:30Z', '2026-12-05T00:00:01Z').reasons, ['PAST_PUBLISH_WINDOW']);
  // 昨日賽果 12/5: created 17:30 Taipei, queued until 23:31 Taipei; and until after Taipei midnight.
  r = late('results', '30 9 * * *', '2026-12-05T09:30:20Z', '2026-12-05T15:31:00Z');
  assert.deepEqual(r.reasons, ['PAST_PUBLISH_WINDOW']);
  assert.equal(r.deadlineTaipei, '2026-12-05T23:30:00+08:00');
  assert.equal(late('results', '30 9 * * *', '2026-12-05T09:30:20Z', '2026-12-05T15:30:00Z').tooLate, false);
  r = late('results', '52 9 * * *', '2026-12-05T09:52:20Z', '2026-12-05T16:05:00Z');
  assert.deepEqual(r.reasons, ['PAST_PUBLISH_WINDOW', 'NEXT_TAIPEI_DAY']);
  assert.equal(r.selectsTaipeiDate, '2026-12-05');
  assert.match(r.message, /it is no longer on Taipei 2026-12-05/);
  // A run created late stays late whatever the check time says; a clock behind the creation time changes nothing.
  assert.deepEqual(late('schedule', '15 22 * * *', '2026-12-04T11:01:51Z', '2026-12-04T11:02:02Z').reasons, ['PAST_PUBLISH_WINDOW', 'NEXT_TAIPEI_DAY']);
  assert.deepEqual(late('schedule', '15 22 * * *', '2026-12-04T11:01:51Z', '2026-12-03T22:16:00Z').reasons, ['PAST_PUBLISH_WINDOW', 'NEXT_TAIPEI_DAY']);
  assert.equal(late('schedule', '15 22 * * *', '2026-12-04T22:15:30Z', '2026-12-04T22:00:00Z').checkedAt, '2026-12-04T22:15:30.000Z');
  // The monitor keeps watching the receipts of its own slot however late it executes: only its creation time counts.
  const monitor = S.slotLateness('schedule', '0 23 * * *', '2026-12-04T23:00:20Z', { now: '2026-12-05T09:00:00Z' });
  assert.equal(monitor.tooLate, false);
  assert.deepEqual(monitor, S.slotLateness('schedule', '0 23 * * *', '2026-12-04T23:00:20Z'));
  // An unusable check time fails; it is never read as "on time".
  for (const now of ['', 'soon', 5, null]) assert.throws(() => S.slotLateness('schedule', '15 22 * * *', '2026-12-04T22:15:30Z', { now }), /EXECUTION_TIME_UNKNOWN/);
});

test('late slot: the same inputs give the same answer and no file is read; bad input fails instead of posting', () => {
  assert.deepEqual(S.slotLateness('schedule', '15 22 * * *', '2026-12-04T11:01:51Z'), S.slotLateness('schedule', '15 22 * * *', '2026-12-04T11:01:51Z'));
  assert.throws(() => S.slotLateness('schedule', '30 8 * * *', '2026-12-04T08:31:00Z'), /NOT_A_SOCIAL_SLOT/);
  assert.throws(() => S.slotLateness('schedule', '30 22 * * *', '2026-12-04T22:31:00Z'), /UNKNOWN_DAILY_CRON/);
  assert.throws(() => S.slotLateness('schedule', undefined, '2026-12-04T22:31:00Z'), /UNKNOWN_DAILY_CRON/);
  assert.throws(() => S.slotLateness('schedule', '15 22 * * *', ''), /TASK_TIME_UNKNOWN/);
  assert.throws(() => S.slotLateness('schedule', '15 22 * * *', 'yesterday'), /TASK_TIME_UNKNOWN/);
  assert.throws(() => S.slotLateness('all', '15 22 * * *', '2026-12-03T22:15:30Z'), /BAD_COLUMN/);
  assert.throws(() => S.slotLateness('results', '0 23 * * *', '2026-12-03T23:00:30Z'), /BAD_COLUMN/);
});

test('late slot: the publish target is the one written into the social files, and the target date is the alert key date', t => {
  const dir = path.join(ROOT, 'site/data/social');
  const empty = fs.mkdtempSync(path.join(os.tmpdir(), 'no-social-'));
  t.after(() => fs.rmSync(empty, { recursive: true, force: true }));
  let checked = 0;
  for (const name of fs.readdirSync(dir).filter(f => /^\d{4}-\d{2}-\d{2}\.json$/.test(f))) {
    const doc = JSON.parse(fs.readFileSync(path.join(dir, name), 'utf8'));
    for (const [column, c] of Object.entries(doc.columns)) {
      // An on-time primary slot of this column's Taipei date.
      const cron = column === 'schedule' ? '15 22 * * *' : '30 9 * * *';
      const prev = new Date(Date.parse(c.taipeiDate + 'T00:00:00Z') - 24 * 3600e3).toISOString().slice(0, 10);
      const createdAt = column === 'schedule' ? prev + 'T22:15:30Z' : c.taipeiDate + 'T09:30:30Z';
      const r = S.slotLateness(column, cron, createdAt);
      assert.equal(r.tooLate, false, name + ' ' + column);
      assert.equal(r.targetTaipeiDate, c.taipeiDate, name + ' ' + column);
      assert.equal(r.publishTargetTaipei, c.publishTargetTaipei, name + ' ' + column);
      assert.equal(S.alertKey(column, { runCreatedAt: createdAt, siteRoot: empty }), 'mosport-daily-social-failure:' + r.targetTaipeiDate + ':' + column);
      checked++;
    }
  }
  assert.ok(checked >= 4, 'social files checked: ' + checked);
  assert.equal(Social.TARGET_TAIPEI.schedule, '07:00');
  assert.equal(Social.TARGET_TAIPEI.results, '17:30');
});

const plus = (iso, seconds) => new Date(Date.parse(iso) + seconds * 1000).toISOString().replace('.000Z', 'Z');
const tooLateSkip = (r, label) => {
  assert.equal(r.status, 0, label + ': ' + r.stdout + r.stderr);
  assert.match(r.stdout, /^TOO_LATE_SLOT: /m, label);
  assert.match(r.summary, /^### SKIP — TOO_LATE_SLOT（未發布，不開警示）\n/, label);
  assert.doesNotMatch(r.stdout + r.stderr + r.summary + r.output, /SCHEDULE_FILE_MISSING|SOCIAL_FILE_MISSING|failed=true/, label);
  assert.equal(r.publisherCalls, '', label);
};

test('workflow: a scheduled slot created too late is skipped before any file is selected; it posts nothing and the job succeeds', t => {
  const post = step('social', 'Post or skip');
  // The slot's cron reaches the step; the guard takes the creation time and the runner's time of the check.
  assert.ok(post.includes('          SCHEDULE: ${{ github.event.schedule }}\n'));
  assert.ok(post.includes('--slot-check --column "$column" --cron "$SCHEDULE" --run-created-at "$TASK_TIME" --now "$(date -u +%Y-%m-%dT%H:%M:%SZ)"'));
  // It is called before the day selection, and again between the wait for Vercel and the publisher.
  const calls = [...post.matchAll(/^ +(?:if \[ "\$EVENT_NAME" = schedule \]; then )?late_slot_guard(?:; fi)?$/gm)].map(m => m.index);
  assert.equal(calls.length, 2);
  const select = post.indexOf('--scheduled-day --column "$column" --run-created-at "$TASK_TIME"');
  const wait = post.indexOf('sleep 150'), publisher = post.indexOf('nba-daily-social.js "${args[@]}"');
  assert.ok(post.indexOf('if [ "$EVENT_NAME" = schedule ]; then\n') < calls[0] && calls[0] < select);
  assert.ok(select < wait && wait < calls[1] && calls[1] < publisher);
  const script = runScript(post);
  const base = { EVENT_NAME: 'schedule', CORRECTION: 'false', DATE: '' };
  for (const [cron, createdAt, column] of [
    ['15 22 * * *', '2026-12-04T11:01:51Z', 'schedule'], // run 47321413954
    ['40 22 * * *', '2026-12-04T11:15:28Z', 'schedule'], // run 47323559005
    ['30 9 * * *', '2026-12-02T07:10:30Z', 'results']
  ]) {
    const r = runStep(t, script, { ...base, SCHEDULE: cron, TASK_TIME: createdAt, COLUMN: column }, { now: plus(createdAt, 11), day: '2026-12-03' });
    tooLateSkip(r, cron);
    assert.deepEqual(r.output.trim().split('\n'), ['skipped=true', 'skip_reason=TOO_LATE_SLOT']);
    assert.ok(r.summary.includes('排程 `' + cron + '`'));
    assert.equal(r.daySelections, '');
    assert.equal(r.networkCalls, '');
  }
  // The social job's result decides the alert: social_alert needs a failed social job (or the monitor).
  assert.match(job('social_alert'), /needs\.social\.result == 'failure' \|\| needs\.slot_check\.outputs\.social_missing != ''/);
  // The check cannot run (a cron that is not a social slot, no cron, no usable clock): the slot fails. It never posts.
  for (const [cron, now] of [['30 8 * * *', '2026-12-03T22:15:40Z'], ['', '2026-12-03T22:15:40Z'], ['15 22 * * *', 'not a time'], ['15 22 * * *', undefined]]) {
    const r = runStep(t, script, { ...base, SCHEDULE: cron, TASK_TIME: '2026-12-03T22:15:30Z', COLUMN: 'schedule' }, { now, day: '2026-12-03' });
    assert.equal(r.status, 1, cron + ' / ' + now);
    assert.match(r.stdout, /SLOT_CHECK_FAILED/);
    assert.deepEqual(r.output.trim().split('\n'), ['failed=true']);
    assert.equal(r.daySelections + r.networkCalls + r.publisherCalls, '');
  }
  // On-time slots, and the 昨日賽果 slots GitHub started two hours late on 2026-12-03, pass the guard and go on
  // to the day selection exactly as before (here it answers "nothing to post").
  for (const [cron, createdAt, column] of [
    ['15 22 * * *', '2026-12-03T22:15:30Z', 'schedule'], ['40 22 * * *', '2026-12-03T22:40:30Z', 'schedule'],
    ['30 9 * * *', '2026-12-04T09:30:20Z', 'results'], ['30 9 * * *', '2026-12-03T11:57:31Z', 'results']
  ]) {
    const r = runStep(t, script, { ...base, SCHEDULE: cron, TASK_TIME: createdAt, COLUMN: column }, { now: plus(createdAt, 11) });
    assert.equal(r.status, 0, r.stdout + r.stderr);
    assert.doesNotMatch(r.stdout + r.summary, /TOO_LATE_SLOT|SLOT_CHECK_FAILED/);
    assert.deepEqual(r.output.trim().split('\n'), ['skipped=true']);
    assert.equal(r.daySelections, 'scripts/nba-daily-social.js --scheduled-day --column ' + column + ' --run-created-at ' + createdAt + '\n');
    assert.equal(r.networkCalls + r.publisherCalls, '');
  }
});

test('workflow: a slot created on time but executed after its window selects no file, starts no publisher and raises no alert', t => {
  const script = runScript(step('social', 'Post or skip'));
  const base = { EVENT_NAME: 'schedule', CORRECTION: 'false', DATE: '' };
  // The ET day file both columns would post from (it exists in the repository, so nothing else stops the step).
  const day = '2026-12-03';
  assert.ok(fs.existsSync(path.join(ROOT, 'site/data/social', day + '.json')));
  const run = (cron, column, createdAt, now) => runStep(t, script, { ...base, SCHEDULE: cron, TASK_TIME: createdAt, COLUMN: column }, { now, day });

  // 1) Queued behind another run of the posting group: the step starts after the deadline.
  //    今日賽程 12/5 created 06:15:30 Taipei, executed 08:01; 昨日賽果 12/5 created 17:30:20 Taipei, executed 23:31.
  for (const [cron, column, createdAt, now] of [
    ['15 22 * * *', 'schedule', '2026-12-04T22:15:30Z', '2026-12-05T00:01:00Z'],
    ['40 22 * * *', 'schedule', '2026-12-04T22:40:30Z', '2026-12-05T00:01:00Z'],
    ['30 9 * * *', 'results', '2026-12-05T09:30:20Z', '2026-12-05T15:31:00Z'],
    ['52 9 * * *', 'results', '2026-12-05T09:52:20Z', '2026-12-05T16:05:00Z']
  ]) {
    const r = run(cron, column, createdAt, now);
    tooLateSkip(r, cron + ' queued');
    assert.deepEqual(r.output.trim().split('\n'), ['skipped=true', 'skip_reason=TOO_LATE_SLOT']);
    assert.equal(r.daySelections, '', cron);
    assert.equal(r.networkCalls, '', cron);
    assert.match(r.summary, /實際執行到發文檢查的時間/);
  }

  // 2) Inside the window when the step starts, past it after the 15-minute wait for Vercel: the file was
  //    selected, but the second check stops the run before the publisher.
  for (const [cron, column, createdAt, now, after] of [
    ['40 22 * * *', 'schedule', '2026-12-04T22:40:30Z', '2026-12-04T23:50:00Z', '2026-12-05T00:05:00Z'],
    ['52 9 * * *', 'results', '2026-12-05T09:52:20Z', '2026-12-05T15:20:00Z', '2026-12-05T15:35:00Z']
  ]) {
    const r = run(cron, column, createdAt, now);
    tooLateSkip(r, cron + ' after the wait');
    assert.equal(r.daySelections.trim().split('\n').length, 1);
    assert.deepEqual(r.sleeps, ['150', '150', '150', '150', '150', '150']);
    assert.equal(r.clock, after);
    assert.deepEqual(r.output.trim().split('\n').filter(l => !l.startsWith('alert_key=')), ['skipped=true', 'skip_reason=TOO_LATE_SLOT']);
  }

  // 3) Control: the same slots with time to spare pass both checks and start the publisher exactly once.
  for (const [cron, column, createdAt, now] of [
    ['15 22 * * *', 'schedule', '2026-12-04T22:15:30Z', '2026-12-04T22:15:41Z'],
    ['30 9 * * *', 'results', '2026-12-05T09:30:20Z', '2026-12-05T09:30:31Z']
  ]) {
    const r = run(cron, column, createdAt, now);
    assert.equal(r.status, 0, r.stdout + r.stderr);
    assert.doesNotMatch(r.stdout + r.summary + r.output, /TOO_LATE_SLOT|SLOT_CHECK_FAILED/);
    const calls = r.publisherCalls.trim().split('\n');
    assert.equal(calls.length, 1);
    assert.match(calls[0], new RegExp('^scripts/nba-daily-social\\.js --date ' + day + ' --social-sha [0-9a-f]{64} --column ' + column + ' '));
    assert.deepEqual(r.output.trim().split('\n').filter(l => !l.startsWith('alert_key=')), ['skipped=false']);
  }
});

test('07:00 monitor started late checks the column of its own slot, not the next Taipei day', t => {
  const site = fs.mkdtempSync(path.join(os.tmpdir(), 'late-monitor-'));
  t.after(() => fs.rmSync(site, { recursive: true, force: true }));
  fs.mkdirSync(path.join(site, 'data/social'), { recursive: true });
  // The Taipei 12/4 今日賽程 (ET slate 12/3) lives in 2026-12-02.json. Nothing exists yet for Taipei 12/5.
  const real = JSON.parse(fs.readFileSync(path.join(ROOT, 'site/data/social/2026-12-02.json'), 'utf8'));
  assert.equal(real.columns.schedule.taipeiDate, '2026-12-04');
  fs.writeFileSync(path.join(site, 'data/social/2026-12-02.json'), JSON.stringify(real));
  const hash = S.columnContentHash('schedule', real.columns.schedule);
  const receipts = accounts => {
    const file = path.join(site, 'r-' + Math.random().toString(36).slice(2) + '.json');
    fs.writeFileSync(file, JSON.stringify({ days: { '2026-12-02': { accounts } } }));
    return file;
  };
  const good = (platform, id) => ({ platform, column: 'schedule', id, contentHash: hash, readbackPending: false });
  const runs = [
    { databaseId: 47321413954, displayTitle: 'NBA schedule: 15 22 * * *', createdAt: '2026-12-04T11:01:51Z', status: 'completed', conclusion: 'success' },
    { databaseId: 47323559005, displayTitle: 'NBA schedule: 40 22 * * *', createdAt: '2026-12-04T11:15:28Z', status: 'completed', conclusion: 'success' }
  ];
  const games = () => [{ nbaGameId: 'a' }, { nbaGameId: 'b' }];
  const createdAt = '2026-12-04T11:29:00Z'; // run 47325616507: the 07:00 Taipei 12/4 monitor, started 19:29 Taipei
  const mon = extra => S.socialMonitor({ taskTime: createdAt, siteRoot: site, slateFor: games, runs, ...extra });
  // Before (no cron given): it looks at ET 12/4 = Taipei 12/5 and reports a file that is not due yet.
  let r = mon({ receiptsFile: receipts({}) });
  assert.equal(r.status, 'MISSING');
  assert.equal(r.missing[0].reason, 'SCHEDULE_FILE_MISSING');
  assert.equal(r.alertKey, 'mosport-daily-social-failure:2026-12-05:schedule');
  // With its cron: the task of its own slot. Delivered → OK, no alert key for 12/5 anywhere.
  r = mon({ cron: '0 23 * * *', receiptsFile: receipts({ 'threads:1:schedule': good('threads', 't1'), 'instagram:2:schedule': good('instagram', 'i1') }) });
  assert.equal(r.status, 'OK');
  assert.equal(r.day, '2026-12-02');
  assert.equal(r.alertKey, 'mosport-daily-social-failure:2026-12-04:schedule');
  assert.equal(r.lateSlot.code, 'TOO_LATE_SLOT');
  assert.deepEqual(r.lateSlot.reasons, ['NEXT_TAIPEI_DAY']);
  assert.equal(r.lateSlot.lateMinutes, 749);
  assert.match(r.lateSlot.summary[0], /^### 07:00 監控時段過晚啟動（TOO_LATE_SLOT）$/);
  assert.deepEqual([r.runs.primary.id, r.runs.backup.id], [47321413954, 47323559005]);
  // Not delivered → the alert is for the right Taipei day and says what is really missing.
  r = mon({ cron: '0 23 * * *', receiptsFile: receipts({}) });
  assert.equal(r.status, 'MISSING');
  assert.equal(r.alertKey, 'mosport-daily-social-failure:2026-12-04:schedule');
  assert.deepEqual(r.missing, [{ platform: 'threads', reason: 'NO_RECEIPT' }, { platform: 'instagram', reason: 'NO_RECEIPT' }]);
  // An on-time monitor is unchanged by the cron argument.
  const onTime = { taskTime: '2026-12-03T23:00:20Z', siteRoot: site, slateFor: games, runs: [], receiptsFile: receipts({}) };
  const withCron = S.socialMonitor({ ...onTime, cron: '0 23 * * *' });
  assert.equal(withCron.lateSlot, undefined);
  assert.deepEqual(withCron, S.socialMonitor(onTime));
  // The workflow passes the cron to the monitor and prints the late-slot note in the summary.
  const monitorStep = step('slot_check', 'Check that 今日賽程 was delivered \\(monitor\\)'.replace(/\\/g, ''));
  assert.ok(monitorStep.includes('          SCHEDULE: ${{ github.event.schedule }}\n'));
  assert.ok(monitorStep.includes('--monitor --run-created-at "$created" --cron "$SCHEDULE"'));
  assert.ok(monitorStep.includes('if (r.lateSlot) lines.push("", ...r.lateSlot.summary, "");'));
});

/* ---------- 2. DRY RUN label ---------- */

/** Evaluate the workflow's run-name expression. The operators it uses (==, &&, ||, format) behave the same in JS. */
function runName(github, inputs) {
  const m = yaml.match(/^run-name: >-\n {2}\$\{\{ (.+) \}\}\n/m);
  assert.ok(m, 'run-name expression');
  assert.doesNotMatch(m[1], /[`$\\;]|=>|\bfunction\b/);
  const format = (tpl, ...args) => tpl.replace(/\{(\d+)\}/g, (_, i) => String(args[Number(i)]));
  return new Function('github', 'inputs', 'format', 'return (' + m[1] + ');')(github, inputs, format);
}

test('run name: a manual dry run is labelled 「DRY RUN — 未發布」 with its step / date / column; other titles are unchanged', () => {
  const manual = inputs => runName({ event_name: 'workflow_dispatch', event: {} }, inputs);
  // Run 47317602632 (18:37 Taipei): step=report with the default dry_run=true and no date.
  assert.equal(manual({ step: 'report', date: '', dry_run: true, correction: false, column: 'all' }),
    DRY_LABEL + ' · step=report · date=預設（昨日 ET） · column=-');
  assert.equal(manual({ step: 'social', date: '2026-12-03', dry_run: true, correction: false, column: 'schedule' }),
    DRY_LABEL + ' · step=social · date=2026-12-03 · column=schedule');
  assert.equal(manual({ step: 'social', date: '', dry_run: true, correction: false, column: 'all' }),
    DRY_LABEL + ' · step=social · date=預設（昨日 ET） · column=all');
  assert.equal(manual({ step: 'token', date: '', dry_run: true, correction: false, column: 'all' }),
    DRY_LABEL + ' · step=token · date=預設（昨日 ET） · column=-');
  // A real manual run keeps its title and never carries the label.
  for (const step of ['report', 'social', 'token']) {
    assert.equal(manual({ step, date: '2026-12-03', dry_run: false, correction: false, column: 'results' }), 'NBA daily manual run');
  }
  // Scheduled runs keep the exact title the slot summary and the monitor match on (no inputs on a schedule event).
  const crons = [...yaml.matchAll(/^\s+- cron: '([^']+)'/gm)].map(c => c[1]);
  assert.equal(crons.length, 7);
  for (const cron of crons) assert.equal(runName({ event_name: 'schedule', event: { schedule: cron } }, {}), 'NBA schedule: ' + cron);
  // dry_run is still a required boolean that defaults to true.
  assert.match(yaml, /\n {6}dry_run:\n {8}description: [^\n]+\n {8}required: true\n {8}default: true\n {8}type: boolean\n/);
});

test('job summary: on a manual dry run every entry job starts by writing the DRY RUN banner with step / date / column', t => {
  const name = 'Label a manual dry run (' + DRY_LABEL + ')';
  const banners = ['report_verify', 'social', 'token_check'].map(j => {
    const all = steps(j);
    // First step of the job, so nothing can write to the summary before it.
    assert.ok(all[0].startsWith('      - name: ' + name + '\n'), j);
    assert.ok(all[0].includes("\n        if: github.event_name == 'workflow_dispatch' && inputs.dry_run\n"), j);
    assert.ok(all.slice(1).every(s => !s.includes(DRY_LABEL)), j);
    return all[0];
  });
  assert.equal(new Set(banners).size, 1);
  // Shell only: no checkout and no repository script, so it does not depend on the ref a job checks out.
  const script = runScript(banners[0]);
  assert.doesNotMatch(script, /node |scripts\//);
  // These are the only jobs a manual run can start with; the other jobs need one of them or a schedule.
  for (const j of ['report_verify', 'social', 'token_check']) assert.match(job(j), /github\.event_name == 'workflow_dispatch' && inputs\.step == '(report|social|token)'/);
  const banner = env => {
    const r = runStep(t, script, env);
    assert.equal(r.status, 0, r.stderr);
    assert.equal(r.output, '');
    return r.summary.split('\n');
  };
  let lines = banner({ IN_STEP: 'social', IN_DATE: '2026-12-03', IN_COLUMN: 'schedule' });
  assert.equal(lines[0], '## ' + DRY_LABEL);
  assert.equal(lines[2], '- step=`social` · date=`2026-12-03` · column=`schedule`');
  assert.match(lines[3], /沒有寫入 repo、沒有開 PR、沒有發任何社群貼文/);
  assert.match(lines[4], /取消勾選 `dry_run`/);
  // Run 47317602632: step=report, no date; the column input does not apply to that step.
  lines = banner({ IN_STEP: 'report', IN_DATE: '', IN_COLUMN: 'all' });
  assert.equal(lines[0], '## ' + DRY_LABEL);
  assert.equal(lines[2], '- step=`report` · date=`預設（昨日 ET）` · column=`-`');
  lines = banner({ IN_STEP: 'social', IN_DATE: '', IN_COLUMN: '' });
  assert.equal(lines[2], '- step=`social` · date=`預設（昨日 ET）` · column=`all`');
  // The dry-run and posting steps of the social job stay mutually exclusive.
  assert.ok(step('social', 'Dry run \\(no secrets, no network\\)'.replace(/\\/g, '')).includes("\n        if: github.event_name == 'workflow_dispatch' && inputs.dry_run\n"));
  assert.ok(step('social', 'Post or skip').includes("\n        if: ${{ !(github.event_name == 'workflow_dispatch' && inputs.dry_run) }}\n"));
});
