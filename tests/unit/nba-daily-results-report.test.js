'use strict';
/* scripts/nba-daily-results-report.js: PR body records auto-merge after verify gates. */
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawnSync } = require('node:child_process');

const ROOT = path.join(__dirname, '../..');
const SCRIPT = path.join(ROOT, 'scripts/nba-daily-results-report.js');

function run(mode, report) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'mosport-daily-report-'));
  const file = path.join(dir, 'report.json');
  fs.writeFileSync(file, JSON.stringify(report));
  const out = spawnSync(process.execPath, [SCRIPT, mode, file], { encoding: 'utf8' });
  assert.equal(out.status, 0, out.stderr || out.stdout);
  return out.stdout;
}

const empty = { step: 'pregame', mode: 'write', days: [] };

test('daily results PR body records squash-merge after verify gates', () => {
  const body = run('pr', empty);
  assert.match(body, /本任務須遵守 Issue #170/);
  assert.match(body, /squash 合併本 PR/);
  assert.match(body, /若合併失敗，會開或更新告警 Issue/);
  assert.doesNotMatch(body, /不會自動合併/);
  assert.doesNotMatch(body, /需 Founder 驗收後手動合併/);
});

test('WAITING_PREGAME_MERGE stays a visible state label until the pregame PR lands on main', () => {
  const body = run('pr', {
    step: 'results',
    mode: 'write',
    days: [{ day: '2026-11-30', games: [{ gameId: '0022600300', matchup: 'AAA @ BBB', tipoff: '2026-11-30T05:00:00Z', state: 'WAITING_PREGAME_MERGE' }] }]
  });
  assert.match(body, /賽前觀測尚在待審 PR，合併後才發布/);
});
