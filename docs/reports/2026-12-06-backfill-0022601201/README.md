# 2026-12-06 — BOS@DET 0022601201 賽前頁補發

Founder 決定（2026-12-06 12:30 台北）：這場的賽前頁照樣發布，加註說明。Control 裁定（13:28 台北）：照 04:16 的擷取原樣發布。

## 發生了什麼

| 台北時間 | 事件 |
|---|---|
| 12/5 16:44 | ET 12/4 日報發布，slate 凍結為 `season`（當時還沒有這兩場的賽前觀測） |
| 12/6 04:16 | `nba-daily-results.yml` 擷取並寫入 0022601201、0022601204 的賽前檔（run 47564454378） |
| 12/6 04:18 | 同一次 run 的 verify 以 `DAILY_SLATE_MISMATCH: 2026-12-04` 失敗，檔案沒有進 main |
| 12/6 08:30 | BOS@DET 開打 |
| 12/6 08:47 | #149 合併，修正閘門 |
| 12/6 08:56 | #150 只寫進 0022601204；0022601201 已過 tip，流程正確拒寫 |

## 這裡放的證據

- `data.patch`、`report.json`：run 47564454378 的 artifact `nba-daily-results`（id 15951208947）原檔，由 Control 下載後提供。sha256 記在 `site/data/late-publications.json`。
- `reader-note-*.png`：讀者頁備註的畫面。

## 發布的內容與限制

- `site/data/schedules/0022601201.json`：與 `data.patch` 內的檔案逐位元組相同。
- `site/data/analysis/0022601201.json`：同上；之後賽果流程只會加上 postgame，pregame 區塊由 pin 鎖住。
- pin：`data.patch` 內同一次 run 寫的值。
- 其中的選邊是 Magazine 自己的 `researchPrediction`（`season-record@1`），與同一次擷取的 0022601204 以及其他各場相同。**不是 MOSPORT 引擎的選邊**；引擎當時是 `NOT_ISSUED`。
- 沒有重算任何數字，沒有使用開打後的資訊。

## 不是新模式

賽前流程沒有改，過了 tip 仍然拒寫。`site/data/late-publications.json` 是逐場登記的例外名單，公開建置會逐項核對（檔案雜湊、pin、時間順序、備註文字）；測試鎖定名單只有這一場，再加一場需要新的決定與測試。
