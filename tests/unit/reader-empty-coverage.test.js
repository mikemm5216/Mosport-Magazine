'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { emptyDayMessage, failedSchedule } = require('../../site/js/pages/reader-v3.js');
const { editionPending, partialCoverage } = require('../../site/js/pages/daily.js');

const season = ['2026-10-21', '2027-04-12'];

test('covered dates with no fixtures show the bilingual no-games state', () => {
  assert.equal(emptyDayMessage('en', '2026-11-27', false, false, season), 'No games on this date.');
  assert.equal(emptyDayMessage('zh', '2026-11-27', false, false, season), '這天沒有比賽。');
});

test('unavailable fixtures and unconfirmed schedule days show distinct pending copy', () => {
  assert.equal(emptyDayMessage('en', '2026-11-28', true, false, season),
    'Games are scheduled for this date. Game data is pending.');
  assert.equal(emptyDayMessage('zh', '2026-11-28', true, false, season), '這天有安排比賽，資料尚未提供。');
  assert.match(emptyDayMessage('en', '2026-12-10', false, false, season), /pending confirmation/);
  assert.match(emptyDayMessage('zh', '2027-05-01', false, false, season), /尚待確認/);
  assert.match(emptyDayMessage('en', '2026-11-27', false, false, []), /pending confirmation/);
});

test('failed or unusable schedule data shows a bilingual load error', () => {
  assert.equal(failedSchedule({ status: 'LOAD_FAILED' }), true);
  assert.equal(failedSchedule({ status: 'INVALID' }), true);
  assert.equal(failedSchedule({ status: 'STALE' }), false);
  assert.equal(emptyDayMessage('en', '2026-11-28', true, true, season),
    'Game data for this date could not be loaded.');
  assert.equal(emptyDayMessage('zh', '2026-11-28', true, true, season), '無法載入這天的比賽資料。');
});

test('daily coverage counts unique games on the ET league day', () => {
  const first = { id: 'a', tipoff: '2026-11-30T00:30:00Z' };
  const second = { id: 'b', tipoff: '2026-11-30T03:30:00Z' };
  const next = { id: 'c', tipoff: '2026-11-30T23:30:00Z' };
  const cfg = { editions: [first], seasonEditions: [first, second, next] };
  const finals = [{ nbaGameId: 'a' }];
  assert.deepEqual(partialCoverage(cfg, '2026-11-29', finals), { included: 1, scheduled: 2 });
  assert.equal(partialCoverage(cfg, '2026-11-29', [...finals, { nbaGameId: 'b' }]), null);
  assert.equal(partialCoverage(cfg, '2026-11-29', [{ nbaGameId: 'unknown' }]), null);
  assert.equal(partialCoverage({}, '2026-11-29', finals), null);
  assert.equal(partialCoverage(cfg, '2026-12-08', finals), null);
});

test('daily freshness uses yesterday in Eastern Time and handles an empty index', () => {
  const now = new Date('2026-12-01T02:00:00Z');
  assert.equal(editionPending(null, now), true);
  assert.equal(editionPending('2026-11-28', now), true);
  assert.equal(editionPending('2026-11-29', now), false);
});
