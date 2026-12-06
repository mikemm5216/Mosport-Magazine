# 2026-12-06 — 賽季目錄補上 NBA Cup 之後定案的場次，並重建 ET 12/5 日報的今晚賽程

## 發生了什麼

`site/data/nba-season-2026-27.json` 是 2026-11-28 一次編成的，當時 NBA Cup 淘汰賽之後的補排賽對戰還沒定，目錄停在 `0022601204`。聯盟之後定案的場次不在目錄裡，所有讀目錄的地方都把它們當成不存在：

| 位置 | 目錄沒有這場時 |
|---|---|
| A 線 `ops/box-runner/build-slate.sh` | `UNMATCHED … (season catalog)`，整天 `NO_GAMES` |
| `scripts/nba-daily-results.js` 賽前步驟 | `SEASON_CATALOG_MISSING`，不寫賽前檔 |
| `scripts/nba-daily-slots.js` 漏發檢查 | 照目錄逐場計算，所以不會算成漏發，沒有紅燈 |
| `scripts/nba-daily-report.js` 日報 | ET 12/5 日報凍結成「Tonight: None listed.」 |

## 這次做的三件事

### 1. 目錄補場工具（`scripts/nba-season-catalog.js`）

用賽前流程本來就在用的官方列表讀法（`fetchSource`、`__NEXT_DATA__` 卡片），讀 `https://www.nba.com/games?date=<ET 日>`：

- 官方仍列為未開賽（`gameStatus` 1）、兩隊確定、開賽時間確定、未標 TBD 或延期、目錄沒有 → 加進 `games`，來源記 `url / observedAt / sha256`（時間與雜湊都是程式量到的）。
- `pending` 裡的場次官方已定案 → 轉成正式場次。
- 對戰或時間未定，或已不是未開賽狀態（進行中、已結束、延期）→ 不加，`pending` 原樣保留。目錄的列在公開建置裡一律是 `SCHEDULED`，所以只有官方仍列為未開賽的卡片可以變成一列。
- 目錄已有的場次與官方不一致 → 整次失敗，不寫入、不覆寫。
- 只增不改：既有來源與場次的位元組和索引都不變。

沒有改任何比對規則。`parseListing` 拆成 `listingCardData` + `listingCard`，檢查項目與順序不變。

### 2. 目錄資料（由 Control 在 box-runner 上執行）

2026-12-06 20:46 台北，`--days 2026-12-06,2026-12-07,2026-12-08,2026-12-09 --write`，rc=0。

| ET 日 | 來源 `observedAt`（UTC） | sha256 | 結果 |
|---|---|---|---|
| 12/6 | 2026-12-06T12:46:45.107Z | `edf52a943097932aa7c3ebbe9708fa33fc49c60dc042289bd3367c83d71333db` | 1205–1211 共 7 場 ADDED |
| 12/7 | 2026-12-06T12:46:45.256Z | `cabd115d480539948f57f96903edb9edd6219a82ed42c85410658fb870d3a79d` | 1212–1215 共 4 場 ADDED |
| 12/8 | 2026-12-06T12:46:45.416Z | `6fe6556860181d49dc6dcf97a51a32ca92240aec32df4e8337ee1db4f97d7c69` | 1229 BOS@ATL、1230 SAS@MEM 由 pending 轉正 |
| 12/9 | 不在目錄裡 | 不在目錄裡 | **UNKNOWN**。工具回報這一頁 0 張卡，但目錄只為有新增的列表留來源，所以 repo 裡沒有這一頁的收據，不主張「已驗證為 0 場」 |

目錄：來源 102 → 105，場次 1,204 → 1,217，pending 3 → 1（剩冠軍賽 `0062600001`）。四個官方頁原始檔留在 box 的 `/tmp/nba-season-raw`（檔名即 sha256），不進 repo；12/9 那一頁的雜湊 Control 回報為 `62fd431f…`，完整值在 box 的執行報告裡，不在這個 repo。

這三個雜湊是 box 上的程式量到的。repo 裡沒有原始頁面，所以審查者無法從 repo 重算；能在 repo 內驗證的是機制（測試用合成頁面證明雜湊就是回應位元組的 sha256、時間是收完回應的時刻）。

`0022601216`–`0022601228` 不在這四天的官方列表上，這次沒有補。

### 3. 重建 ET 12/5 日報的今晚賽程（Founder L2，2026-12-06 20:45 台北親自核准）

目錄補上 ET 12/6 的七場之後，已發布的 `site/data/daily/2026-12-05.json` 凍結的空 slate 與 repo 的賽程不符，公開建置會以 `DAILY_SLATE_MISMATCH: 2026-12-05` 擋下。所以目錄資料不能單獨合併，必須和這份重建在同一次合併裡。

用既有產生器 `node scripts/nba-daily-report.js --date 2026-12-05 --write` 重建，然後把已發出的賽果卡與賽果欄放回發布時的內容。

| 檔案 | 發布時 sha256 | 現在 | 差異 |
|---|---|---|---|
| `site/data/daily/2026-12-05.json` | `0af0cdc0…794a5b2` | 重建 | `slate` 0 → 7 場；`copy` 的「Tonight」一段；`generatedAt`；`card.sha256`。其餘（`finals` 等）不變 |
| `site/data/daily/2026-12-05-ig.jpg` | `f4ce6317…711c47` | 重畫 | 「TONIGHT」區塊由無變成七場 |
| `site/data/social/2026-12-05.json` | `d142903a…4a51c1` | 重建 | 新增 `columns.schedule`；`generatedAt`；`source.sha256` 與 `columns.results.source.sha256` 改指重建後的日報檔。賽果欄其餘欄位不變 |
| `site/data/social/2026-12-05-results.jpg` | `02ef3adc…ef0495` | **沒有動** | 已發出的賽果卡，位元組相同 |
| `site/data/social/2026-12-05-schedule.jpg` | — | 新增 | 今日賽程卡 |

**賽果欄逐字不變的證明**（`tests/unit/daily-2026-12-05-slate-rebuild.test.js`）：

- 把新檔的 `columns.schedule` 拿掉，並把 `generatedAt` 與兩處日報檔雜湊放回原值，得到的位元組雜湊就是發布時的 `d142903a…4a51c1`。
- 發文程式拿來和收據比對的值全部相同：欄位雜湊 `86b9874b…`、Instagram 文字 `86f7f38f…`（就是 12/6 18:11 那張收據記的值）、Threads 文字 `db69d4c6…`、`contentHash` `1bac1196…`。所以發文流程會判定賽果欄 `ALREADY_POSTED`，不會重發。
- 日報檔同理：把 slate、copy 的 Tonight 段、`generatedAt`、`card.sha256` 放回原值，得到發布時的 `0af0cdc0…794a5b2`。

## 今晚的賽前流程接不接得上

`tests/unit/pregame-catalog-top-up.test.js` 用 repo 裡現在這份目錄，跑真正的賽前步驟（`analysis: true`，和 workflow 相同）：官方列表與七場的官方單場頁以記憶體回應代替，內容就是目錄記的隊伍與開賽時間。

- 02:07 台北那一輪：七場全部 `CAPTURED`，各寫出賽前賽程檔與凍結分析檔，通過賽程契約與賽果步驟之後要用的 `assertSavedPregame`；休息天數由目錄與已驗證終場算出。
- 把目錄還原成補場之前：同樣的官方頁面，七場全部 `SEASON_CATALOG_MISSING`。
- 既有的把關沒有變：開賽前十分鐘內 `TOO_CLOSE_TO_TIPOFF`；列表與目錄不一致 `SEASON_CATALOG_CONFLICT`；單場頁時間不符 `GAME_PAGE_TIPOFF_MISMATCH`；單場頁已非未開賽 `GAME_PAGE_NOT_SCHEDULED`。

這是程式路徑的證明，不是線上實跑：ESPN 與戰績來源在測試裡沒有回應，所以測試裡的分析檔只有賽程事實。A 線 `build-slate` 讀的是 Magazine main，合併前無法在這個 repo 內證明，需要 Control 在 box 上實跑並附上輸出。

## 還沒處理、需要知道的

- 該檔的 `posting` 說明仍是舊句（依 #156 的規則以日期決定，12/5 是舊句）。這次只核准加賽程欄，所以沒有改它；今日賽程欄實際發出的文字仍以各平台收據為準。
- 1229、1230 轉正後不再帶「Semifinal」階段標示，讀者頁的 Cup 待定區只剩冠軍賽。
- 今日賽程貼文的排程時段是 06:15／06:40 台北，晚於今晚首場 04:30，須在首場開打前手動觸發。
- 目錄沒有自動跟上的機制；這支工具目前只能手動執行。
