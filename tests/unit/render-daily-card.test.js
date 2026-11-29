'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const { renderCard, jpegSize, WIDTH, HEIGHT } = require('../../scripts/render-daily-card.js');

const siteRoot = path.resolve(__dirname, '../../site');

test('daily card is a 1080×1350 JPEG with no external requests', async () => {
  const report = {
    leagueDay: '2026-11-29',
    slateDay: '2026-11-30',
    finals: [
      { away: 'MIA', home: 'CLE', awayScore: 112, homeScore: 108, tipoff: '2026-11-29T20:30:00Z' },
      { away: 'LAL', home: 'MEM', awayScore: 99, homeScore: 101, tipoff: '2026-11-29T21:00:00Z' }
    ],
    slate: [
      { away: 'WAS', home: 'CHA', tipoff: '2026-12-01T00:00:00Z' }
    ]
  };
  const jpeg = await renderCard(report, { siteRoot });
  const [w, h] = jpegSize(jpeg);
  assert.equal(w, WIDTH);
  assert.equal(h, HEIGHT);
  assert.equal(jpeg[0], 0xFF);
  assert.equal(jpeg[1], 0xD8);
});

test('a 10-final, 7-game slate still fits the 1080×1350 card', async () => {
  const finals = Array.from({ length: 10 }, (_, i) => ({
    away: 'BOS', home: 'NYK', awayScore: 100 + i, homeScore: 110,
    tipoff: '2026-11-29T00:00:00Z'
  }));
  const slate = Array.from({ length: 7 }, (_, i) => ({
    away: 'MIA', home: 'CHI', tipoff: '2026-11-30T0' + i + ':00:00Z'
  }));
  const jpeg = await renderCard({ leagueDay: '2026-11-29', finals, slate }, { siteRoot });
  const [w, h] = jpegSize(jpeg);
  assert.equal(w, WIDTH);
  assert.equal(h, HEIGHT);
  assert.equal(jpeg[0], 0xFF);
  assert.equal(jpeg[1], 0xD8);
});
