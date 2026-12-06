# 2026-12-06 — 讀者頁不再列出來源與擷取時間清單

Founder 指示（2026-12-06 20:18 台北，經 Control 派工）：比賽頁面上的來源清單不要出現在前台，只記錄在後台。

## 改了什麼

`site/js/pages/analysis-view.js` 的兩個區塊不再畫這份清單：

| 區塊 | 出現在 | 原本畫的 |
|---|---|---|
| 賽前（`#analysis-pregame`） | `reader-v3.html?game=` | `pregame.sources` 每筆一行：來源名稱（部分有連結）· 擷取時間 |
| 賽後檢討（`#analysis-review`） | `review.html?game=` | 「Sources／資料來源」標題加 `postgame.sources` 每筆一行 |

對應的 `.pa-sources` 樣式一併移除。

## 沒有改的

- 資料檔：`site/data/analysis/<id>.json` 的 `pregame.sources`、`postgame.sources`（`label`、`url`、`observedAt`）原樣保留，本次沒有動任何已發布的資料檔。
- 驗證：`site/js/data/public-analysis.js` 的來源檢查（`PREGAME_SOURCES`、`POSTGAME_SOURCES`、固定種類表、URL 由建置端產生、擷取時間不得晚於凍結／產生時間）與 `scripts/build-public-release.js` 的 `analysisGate` 都沒有改，來源有問題的檔案照樣被擋下。
- 產生端：`scripts/nba-daily-results.js`、`scripts/nba-analysis.js` 沒有改。
- 收據、pin、`late-publications.json`、workflow、secrets、World 權重都沒有動。

## 清單為什麼看起來重複

不是重複資料，是四筆不同的紀錄用了相同的顯示名稱。

賽前檔的休息天數（Rest days、Back-to-back）要有兩樣佐證才會寫進去：這支球隊上一場在官方賽季賽程上的那一列，以及上一場已釘選的官方終場。客隊、主隊各一組，所以一場比賽有四筆。以 0022601201（BOS@DET）為例：

| `label` | `url` | `observedAt`（UTC） | 佐證的是 |
|---|---|---|---|
| NBA season schedule (prior game) | `https://www.nba.com/hornets/schedule` | 2026-11-28T06:03:52.569Z | BOS 的上一場 0022600329 |
| NBA pinned prior final | `https://www.nba.com/game/0022600329/box-score` | 2026-12-03T09:29:46.335Z | 同上 |
| NBA season schedule (prior game) | `https://www.nba.com/pistons/schedule` | 2026-11-28T06:03:47.625Z | DET 的上一場 0022600327 |
| NBA pinned prior final | `https://www.nba.com/game/0022600327/box-score` | 2026-12-03T09:29:45.241Z | 同上 |

產生端（`scripts/nba-daily-results.js` 的 `captureAnalysis`）加入前已用整筆相等比對去重；四筆的 `url` 與 `observedAt` 都不同，所以都保留，這是對的。

讀者頁把這兩種紀錄設成「只顯示固定名稱、不給連結」（`SOURCE_KINDS` 的 `noLink`），時間又只顯示到分鐘，於是兩組在畫面上變成一模一樣的兩行。問題在顯示層的名稱沒有帶球隊，不在資料，也不在產生端；清單移除後這個現象隨之消失，因此產生端與資料檔都沒有需要修的地方。

## 有沒有閘門或契約要求前台顯示來源

查過 `AGENTS.md`、`docs/adr/`、`docs/contracts/`、`docs/founder/2026-10-28-spec-lock/`、`docs/ROADMAP.md`、`docs/P2_CONTRACT_COMPATIBILITY.md`、`scripts/build-public-release.js`：沒有任何閘門或契約要求讀者頁必須畫出這份清單。相關的文字都是要求資料帶有來源、可查證（例如首頁資格規則第 3 點、ADR-B002 的 `sourceRef`），這些要求在資料層，沒有放寬。

原本鎖住「畫面上有這份清單」的只有 `tests/unit/public-analysis-browser.test.js` 的三個斷言，本次改成鎖住「畫面上沒有，資料檔裡還在」。

## 頁面上還留著、這次沒有動的來源文字

派工指的是那份清單。下列幾處不是清單，這次沒有動，是否一併拿掉由 Founder 決定：

1. 研究預測卡最後一行的單一依據連結：`Locked 6 Dec 04:17 Taipei · NBA game page ↗`（`analysis-view.js` 的 `predictionCard`）。
2. 單場頁頁尾右側：`NBA ↗ · 6 Dec 04:16 Taipei`（`reader-v3.js`）。
3. 已完賽單場頁技術統計下方：`Official NBA box score ↗ · <時間>`（`reader-v3.js`）。
4. 戰績側欄的 `NBA standings ↗ · <時間>`，以及賽程列表頁的 `Source: NBA · <時間>`（`reader-v3.js`）。
5. 區塊標題旁的 `Frozen <時間>`、`Final · Data observed <時間>`（只有時間，沒有來源名稱）。

## 截圖

修改前後，桌機 1440 用英文、手機 390 用中文；時鐘固定在 2026-12-06 20:30 台北，資料為 main `3ac49cd` 的正式資料。

| 頁面 | 修改前 | 修改後 |
|---|---|---|
| BOS@DET 0022601201 賽前頁，1440 | `pregame-0022601201-en-1440-before.png` | `pregame-0022601201-en-1440-after.png` |
| BOS@DET 0022601201 賽前頁，390 | `pregame-0022601201-zh-390-before.png` | `pregame-0022601201-zh-390-after.png` |
| PHI@ATL 0022601202 賽果頁，1440 | `result-0022601202-en-1440-before.png` | `result-0022601202-en-1440-after.png` |
| PHI@ATL 0022601202 賽果頁，390 | `result-0022601202-zh-390-before.png` | `result-0022601202-zh-390-after.png` |
