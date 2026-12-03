/* Text for the daily results workflow: job summary, commit title, PR body, issue body, alert key.
 * Reads only the public report written by scripts/nba-daily-results.js (no source bodies). */
'use strict';
const fs = require('node:fs');
const crypto = require('node:crypto');

const PREAMBLE = '本任務須遵守 Issue #170 的 Capacity / Boundary / Level 規則與 Beta-0 範圍。';
const STATE = {
  CAPTURED: '已保存賽前觀測', ALREADY_SAVED: '已有賽前觀測', SKIPPED_NOT_SCHEDULED: '已開賽／非賽前，略過',
  VERIFIED: '兩源一致，已產生結果', RECHECKED: '分支既有結果，本次重新兩源驗證通過', PENDING_IN_OPEN_PR: '已在待審的 bot PR 中，本次不重複產生', WAITING_PREGAME_MERGE: '賽前觀測尚在待審 PR，合併後才發布', BEFORE_AUTOMATION_START: '自動化啟用前的比賽，維持只有賽程（不回補）', SKIPPED_RECHECK_ONLY: '（重驗時略過）', ALREADY_PINNED: '已發布', NOT_FINAL_YET: '尚未終場', BLOCKED: '未通過，未發布'
};
// Every report-derived value is reduced to a plain character set before it reaches Markdown (no links,
// HTML, code fences, table breaks or @mentions can be produced from report text).
const safe = v => String(v == null ? '' : v).replace(/[^A-Za-z0-9 _:.,()=+\-\/–?&%#@]/g, '?').replace(/@(?! )/g, '?').slice(0, 300);
const tpe = iso => new Date(iso).toLocaleString('zh-TW', { timeZone: 'Asia/Taipei', hour12: false }) + '（台北）';

function rows(report) { return report.days.flatMap(d => d.games.map(g => Object.assign({ day: d.day }, g))); }
function table(report) {
  const out = ['| 聯盟日 (ET) | 比賽 | 開賽 | 狀態 | 說明 |', '|---|---|---|---|---|'];
  for (const g of rows(report)) {
    out.push('| ' + [safe(g.day), safe(g.gameId + ' ' + g.matchup), tpe(g.tipoff), STATE[g.state] || safe(g.state),
      safe((g.verification && g.verification.score) || g.reason || '')].join(' | ') + ' |');
  }
  return out.join('\n');
}
function evidenceLines(report, writtenOnly) {
  const out = [];
  for (const d of report.days) {
    if (writtenOnly && !d.games.some(g => g.state === 'VERIFIED' || g.state === 'CAPTURED')) continue;
    for (const [k, e] of [['NBA 當日列表', d.listing], ['ESPN 記分板', d.espn]]) {
      if (e) out.push('- ' + safe(d.day) + ' ' + k + '：' + safe(e.url) + ' · ' + safe(e.observedAt) + ' · sha256 `' + safe(e.sha256) + '`');
    }
    for (const g of d.games) {
      const e = g.box || g.page;
      if (e && (g.state === 'VERIFIED' || g.state === 'CAPTURED')) out.push('- ' + safe(g.gameId) + '：' + safe(e.url) + ' · ' + safe(e.observedAt) + ' · sha256 `' + safe(e.sha256) + '`');
      if (g.write && g.write.pin) out.push('  - pin `' + safe(g.write.pin.digest) + '` · ' + safe(g.write.pin.receiptRef));
    }
  }
  return out.join('\n');
}

/* The standings refresh's own sources (when this run writes the standings file): address, read time and
   SHA-256 of each body read. A standings-only refresh (its finals already on main) is thereby still a
   commit with recorded source evidence. */
const STANDINGS_SOURCE = { 'https://stats.nba.com/stats/leaguestandingsv3?LeagueID=00&Season=2026-27&SeasonType=Regular%20Season': 'NBA 官方排名',
  'https://site.api.espn.com/apis/v2/sports/basketball/nba/standings?season=2027': 'ESPN 排名' };
function standingsEvidenceLines(report) {
  const st = report.standings;
  if (!report.written?.includes('data/nba-standings.json') || !st || !Array.isArray(st.evidence)) return '';
  const out = st.evidence.map(e => '- ' + (STANDINGS_SOURCE[e.url] || '排名來源') + '：' + safe(e.url) + ' · ' + safe(e.observedAt) + ' · sha256 `' + safe(e.sha256) + '`');
  if (st.data && st.data.basis) out.push('  - 官方側重建：前一份官方排名 ' + safe(st.data.basis.previousObservedAt) + ' + 已發布 NBA box ' + st.data.basis.boxes.map(safe).join(', '));
  return out.join('\n');
}

/* Stale standings (report.standingsStale): one fixed-shape line, built only from validated dates. */
function staleLine(report) {
  const st = report.standingsStale;
  if (!st || !/^\d{4}-\d\d-\d\d$/.test(st.leagueDay) || !/^\d{4}-\d\d-\d\d$/.test(st.currentLeagueDay) || !Number.isFinite(Date.parse(st.observedAt))) return '';
  return '**戰績未更新**：stats.nba.com 逾時（NBA TIMEOUT），本次沒有更新戰績。站上戰績觀測於 ' + safe(st.observedAt) + '（聯盟日 ' + st.leagueDay +
    '），本次執行為聯盟日 ' + st.currentLeagueDay + '，已落後超過一個聯盟日。讀者端顯示「Standings as of …」。';
}

function main() {
  const [mode, file] = process.argv.slice(2);
  const report = JSON.parse(fs.readFileSync(file, 'utf8'));
  const verified = rows(report).filter(g => g.state === 'VERIFIED');
  const captured = rows(report).filter(g => g.state === 'CAPTURED');
  const blocked = rows(report).filter(g => g.state === 'BLOCKED');
  const st = report.standings;
  const primary = st && st.primaryReason ? ' stats.nba.com: ' + safe(st.primaryReason) + '.' : '';
  const standings = st && (st.reason ?
    'Standings refresh skipped or unsuccessful (' + safe(st.reason) + ').' + primary + ' The published standings keep their earlier observation time.' :
    st.data && st.data.basis ? 'Standings rebuilt from the previous official NBA table and ' + st.data.basis.boxes.length +
      ' published NBA box scores; ESPN agreed on every team’s W-L, streak and games back.' + primary :
    'Standings win–loss records verified against NBA and ESPN.');
  if (mode === 'summary') {
    console.log('### NBA daily ' + report.step + ' · ' + report.mode + '\n\n' + table(report) + '\n' + (standings ? '\n' + standings + '\n' : ''));
  } else if (mode === 'title' || mode === 'commit') {
    const parts = [];
    if (captured.length) parts.push('保存 ' + captured.length + ' 場賽前觀測');
    if (verified.length) parts.push('發布 ' + verified.length + ' 場兩源驗證賽果');
    if (report.written?.includes('data/nba-standings.json')) parts.push('更新排名');
    const title = 'NBA 每日自動：' + (parts.join('、') || '無變更') + '（美東 ' + report.days.map(d => d.day).join('、') + '）';
    if (mode === 'title') console.log(title);
    else {
      const lines = [...captured, ...verified].map(g => '- ' + safe(g.gameId + ' ' + g.matchup) + '：' +
        (g.verification ? safe(g.verification.score) + '（NBA OFFICIAL_FINAL_VERIFIED + ESPN SCORE_MATCH）' : '賽前觀測'));
      console.log(title + '\n\n' + lines.join('\n') + '\n\n' + [evidenceLines(report, true), standingsEvidenceLines(report)].filter(Boolean).join('\n') + '\n');
    }
  } else if (mode === 'pr') {
    console.log([
      PREAMBLE, '',
      '自動流程（`.github/workflows/nba-daily-results.yml`）產生的資料更新。通過全部 verify 閘門後，同一 publish job 會 squash 合併本 PR；合併後 Vercel 部署到 www.mosport.app。若合併失敗，會開或更新告警 Issue。', '',
      '## 本次結果', table(report), standings || '', '',
      '## 驗證關卡（全部通過才寫入）',
      '- 賽前：NBA 官方當日列表與單場頁面同一場、同隊、同開賽時刻；與季賽程一致；觀測時間為真實讀取時間且至少早於開賽 10 分鐘；`validateSchedule` 通過。',
      '- 賽後：NBA 官方 FINAL（列表與 box score 頁一致）＋ ESPN `STATUS_FINAL`，同隊同開賽時刻、比分完全一致（SCORE_MATCH）；三份讀取都晚於開賽且不晚於產出時間，box 晚於列表；節分加總與投籃恆等式成立；`validateGameResult`／`validateGameBox` 與 pin 驗證通過。',
      '- 排名：NBA 官方排名＋ESPN 全 30 隊勝敗一致；若 stats.nba.com 無回應，改以前一份官方排名＋其後已發布的 NBA box score 戰績（連續、與比分一致）重建，ESPN 勝敗、連勝敗與勝差須全數一致，否則保留舊檔（讀者端標示「截至」）。發布前再核對：檔案路徑須與報告宣稱一致（NBA 失敗只接受重建表；兩源表須有兩源 SHA-256 紀錄），兩源表另驗勝敗總數、勝差、排序且不低於前一份官方排名與已發布 box 戰績。來源原始回應隨執行 artifact 保存 14 天；發布前逐檔重算 SHA-256，並以同一個 parser 從原始回應重建整張表，必須與要發布的檔案逐列完全一致。',
      '- 寫入後：完整 `npm test` 與公開建置 `build-public-release.js` 通過。', '',
      '## 來源（只記錄網址、讀取時間與 SHA-256；原始內容不入庫）', [evidenceLines(report), standingsEvidenceLines(report)].filter(Boolean).join('\n') || '- （無）', '',
      'receiptRef 為 `MAG-AUTO-<id>-R1`：Magazine 端兩源驗證，不是 NBA A 端私有收據。'
    ].join('\n'));
  } else if (mode === 'blocked') {
    console.log(blocked.length ? '未通過的比賽：\n' + blocked.map(g => '- ' + safe(g.day) + ' ' + safe(g.gameId + ' ' + g.matchup) + '：`' + safe(g.reason) + '`').join('\n') : '（沒有未通過的比賽）');
  } else if (mode === 'alert-key') {
    const key = crypto.createHash('sha256').update(JSON.stringify(blocked.map(g => [g.day, g.gameId, String(g.reason).split(':')[0]]))).digest('hex').slice(0, 16);
    // One stale-standings comment per league day while the table stays stuck.
    console.log('<!-- mosport-daily-blocked:' + key + ' -->' + (staleLine(report) ? '<!-- standings-stale:' + report.standingsStale.currentLeagueDay + ' -->' : ''));
  } else if (mode === 'standings-stale') {
    const line = staleLine(report);
    if (line) console.log(line);
  } else {
    throw new Error('Usage: summary|title|commit|pr|blocked|alert-key|standings-stale <report.json>');
  }
}
main();
