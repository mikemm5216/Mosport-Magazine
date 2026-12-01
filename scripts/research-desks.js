'use strict';

const deskIds = ['desk-1', 'desk-2', 'desk-3'];

function validateAssignments(rows) {
  if (!Array.isArray(rows) || rows.length !== deskIds.length ||
      !rows.every(row => row && deskIds.includes(row.id)) ||
      new Set(rows.map(row => row.id)).size !== deskIds.length ||
      new Set(rows.map(row => row.feature)).size !== deskIds.length) return false;
  return rows.every(row => {
    const { feature, direction, formulaVersion, awayValue, homeValue, pick, hypothesis } = row;
    if (typeof feature !== 'string' || !/^(SEASON_WIN_RATIO|chart\.[a-z][A-Za-z0-9]{0,63})$/.test(feature) ||
        !['higher', 'lower'].includes(direction) || formulaVersion !== 'nba-pregame-compare@1/' + direction ||
        typeof hypothesis !== 'string' || !hypothesis.trim() || hypothesis.length > 500 ||
        ![awayValue, homeValue].every(n => n === null || Number.isFinite(n))) return false;
    if (awayValue === null || homeValue === null || awayValue === homeValue) return pick === null;
    const homePreferred = direction === 'higher' ? homeValue > awayValue : homeValue < awayValue;
    return pick === (homePreferred ? 'HOME' : 'AWAY');
  });
}

module.exports = { deskIds, validateAssignments };
