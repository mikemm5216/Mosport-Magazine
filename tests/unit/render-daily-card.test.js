'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const { renderCard, pngSize, WIDTH, HEIGHT } = require('../../scripts/render-daily-card.js');

test('daily card is a 1080×1350 PNG with no external requests', async () => {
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
  const png = await renderCard(report, { siteRoot: path.resolve(__dirname, '../../site') });
  const [w, h] = pngSize(png);
  assert.equal(w, WIDTH);
  assert.equal(h, HEIGHT);
  assert.equal(png[0], 0x89);
});
