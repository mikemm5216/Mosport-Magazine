# MOSPORT Magazine Roadmap：持續資料、模板、結算與社群

本任務須遵守 Issue #170 的 Capacity / Boundary / Level 規則與 Beta-0 範圍。

## 12/2 自動化驗收（12/1 22:25 台北盤點）

台北 12/2 對應美東聯盟日 12/1。0319–0326 共八場，08:00 首場、12:00 最後一場。控制工作由 ChatGPT／Codex 接手，A 線負責封存、World、選邊和檢討，Magazine 讀取 A 的版本並呈現，DOT 做獨立 QA。每小時主管查核與產品執行各有自己的紀錄。[主控交接](https://github.com/mikemm5216/Mosport-NBA/issues/170#issuecomment-7311724654) · [八場賽程](https://github.com/mikemm5216/Mosport-Magazine/tree/274b1648/site/data/schedules)

| 台北時間 | 現況與當日驗收 |
|---|---|
| 06:45–10:45 預定封存 | 既有備援執行器已獲條件授權，當日觸發待查。22:25 查核時首個時段尚未到，A 正式封存 0/8，本批 B 備援交接 0/8。按場保存觸發來源、開始時間、A 封存時間／版本與摘要、B 呼叫及退出結果、同版讀回時間。0319 人工私人預覽另計。[啟動條件](https://github.com/mikemm5216/Mosport-NBA/issues/170#issuecomment-7305311764) · [A→B 查核](https://github.com/mikemm5216/Mosport-NBA/issues/170#issuecomment-7311891909) |
| 06:55 焦點鎖定提案／約 07:00 賽前篇 | B 已凍結八份舊制 `TEMPLATE_V1`。焦點三場、正式選邊與三席內容要等 A 合格交付；要趕上 07:00，優先驗證 06:55 前已有三場合格交付；不足時記明缺件與時間，保留歷史檔的來源。#201 有跨場共用摘要及補位排序兩項阻擋；#104 首頁仍待整合與驗收。[A 編輯契約](https://github.com/mikemm5216/Mosport-NBA/issues/200) · [#201 審查](https://github.com/mikemm5216/Mosport-NBA/pull/201#issuecomment-7312595503) · [B 首頁](https://github.com/mikemm5216/Mosport-Magazine/pull/104) |
| 各場終場後／16:30 日報主排程 | 用同一 game ID 核對官方 FINAL，再回接該場凍結的 A 賽前版本，取得 A 賽後稿並核對 B。日報列出當次已核定場數／當日總場數，缺場要追到補齊。上一批最終有七場官方結果、A 賽後稿 0/7，已存日報只有六場。賽果及日報兩個 GitHub repo 開關皆為 `all`；排程有延遲先例。[結果收據](https://github.com/mikemm5216/Mosport-Magazine/pull/100) · [日報快照](https://github.com/mikemm5216/Mosport-Magazine/blob/274b1648/site/data/daily/2026-11-30.json) |
| 社群 | 目前 repo 沒有設定 `MOSPORT_SOCIAL_ENABLED`。現行 workflow 需要值為 `on` 才會進入排程發文工作。社群獨立驗收，網站與日報的成功分開計數。[現行排程](https://github.com/mikemm5216/Mosport-Magazine/blob/274b1648/.github/workflows/nba-daily-report.yml) |

每場 DATA 封存、MEDIA 收件；三席各自讀同一版 World、搭配可更換的 feature 鎖定判讀，MOSPORT 主文與三席文同次刊出。保存每篇稿的 World 版本、feature、鎖定時間與發布證據。上一批已有六場共 24 篇上線，逐篇對應的來源及鎖時仍有缺口。正式交接的 World 尚為 `NOT_ISSUED`，D 版研究公開名單目前為空。既有獨立研究票按原來源保存。[四篇合刊決定](https://github.com/mikemm5216/Mosport-NBA/issues/170#issuecomment-7281502573) · [逐篇版本缺口](https://github.com/mikemm5216/Mosport-NBA/issues/170#issuecomment-7291673236) · [公開名單](https://github.com/mikemm5216/Mosport-Magazine/blob/274b1648/site/data/research-display-allowlist.json)

交付順序維持「先跑通一場 → 下一場無人交接 → 同場賽後結算 → 社群」。12/2 先逐場回報八場的進度；即使八場都完成，連續三個有比賽日的可靠性驗收仍須累積。既有程式與公式負責逐場執行，模型用於開發、審查與需要推理的編輯工作。

## 11/30 交接原文（歷史紀錄）

以下保留當日工作包、角色分配與 PR 狀態，供回溯 11/30 的決策。12/2 的執行依上節。

更新：2026-11-30（Asia/Taipei）。本次為 Founder 指示的 Roadmap 與交接紀錄更新；狀態是**持續運行接線待驗收**，不宣稱本文件已啟動任何 worker、排程或部署。

### 現行決策與證據邊界

Founder 本輪原文：「Roadmap呢?第一筆驗證完了也沒接上自動化阿!!! 我們討論完我貼給他」「好!!重新寫進github!!!讓gork抓!另外要提醒他的也放進去」。
因此，當前最高優先是把已驗證成果接到下一場自動執行，不能在單筆驗證或 UI 修補後停止。沿用既有部門、工作包與 Control，不新增第二套系統。

- [#170 現行政策](https://github.com/mikemm5216/Mosport-NBA/issues/170#current-execution-policy)與其後續明確 Founder 決定共同適用；本次讀取 2026-11-30 20:50–20:52 台北，issue updated_at 為 2026-11-29T08:30:04Z。不能只讀 11/19 issue 本文而漏掉後續決定。
- [11/29 每日 bot PR 自動合併](https://github.com/mikemm5216/Mosport-NBA/issues/170#issuecomment-7250651916)：只適用已通過全部 verify 的指定每日工作流 bot PR，不推廣成全庫無條件合併。
- [11/29 每日英文日報與 Meta 事實社群文](https://github.com/mikemm5216/Mosport-NBA/issues/170#issuecomment-7250825504)：使用官方 API；合格事實文可自動發布。X、自動發布預測／分析、新付費不在該次授權內；新帳號移轉須核對實際帳號與既有授權。
- [11/29 W2 公開與 v3](https://github.com/mikemm5216/Mosport-Magazine/issues/50#issuecomment-7251660420)、[正式站 QA](https://github.com/mikemm5216/Mosport-Magazine/issues/50#issuecomment-7252981635)：已有上線證據，不能再把整站寫成未上線。
- [11/29 模板自動上線與研究預測](https://github.com/mikemm5216/Mosport-NBA/issues/170#issuecomment-7253144076)：每句綁定已驗證數字的模板賽前／賽後內容可自動發布；Season Record v1 可公開方向型研究預測並賽後結算。自由撰稿、敏感／重大新聞等仍依原人工規則。World 勝率不公開，也不為文章補機率。
- 第一筆成功必須分清「身分／snapshot」「研究預測／模板」「PMV／TMV／World 候選」「官方結果／結算」各自的 receipt、版本、執行環境與時間。單項 PASS 不等於整條鏈已通。

### 當前狀態：哪些已有、哪些仍須接通

| 項目 | 已有證據 | 尚待驗收 |
|---|---|---|
| 每日官方賽程／T−15 覆蓋查核 | [NBA #192](https://github.com/mikemm5216/Mosport-NBA/pull/192) 已在 11/30 20:37:33 台北合併；main commit `81e92b28e4f89b04f43330355ea4c75a0b207c70`，受審 HEAD `9ad7aab5408a22ec817d0869629ee7af1539f165`；Founder 回報新 HEAD CI 綠、[Claude PASS WITH NOTES](https://github.com/mikemm5216/Mosport-NBA/pull/192#pullrequestreview-6112286700) | 已解除合併衝突，不再列卡點；此功能是唯讀覆蓋報告，不能視為定時抓取或 T−15 FINAL 已啟動 |
| Magazine 每日自動化 | main 有 `.github/workflows/nba-daily-results.yml` 與 `scripts/nba-daily-results.js`，包含賽前／賽後、verify、bot PR 與發布路徑 | 現行開關、排程實跑、同場資料與產品輸出要讀回；程式存在不等於啟用成功 |
| 上游與下游資料責任 | 既有決定為 A 統一產出、B 讀取；目前 B 每日腳本實際直接抓 NBA／ESPN，並呼叫 `nba-analysis.js` | Grok 查明後續授權、實際 call site 與資料 lineage；確認這是已核准實作或尚待收斂的接線，避免第二套來源／預測權威；本文件不命令立即搬移或停掉已運作流程 |
| 持久保存 | [NBA #102](https://github.com/mikemm5216/Mosport-NBA/issues/102) 留有本機離線重播及 Railway SQLite 跨部署持久性證據 | 正式 writer、來源取得、連續定時寫入、備份還原及完整球員回補各自驗收，不能用 volume probe 代替 |
| 正式站與資料新鮮度 | v3／W2 已有 production QA；[Magazine #76](https://github.com/mikemm5216/Mosport-Magazine/pull/76) 提供導覽、版面與戰績 freshness 修補候選 | #76 截至本次檢查仍 draft、待獨立審查與 Founder 預覽；戰績備援接受來源的 Gate 變更另外列 L2，未視作已批准；已查出 API 逾時可能沿用舊資料仍綠燈 |
| 社群 | 已有日報／官方 API 工作及新帳號設定交接 | 新帳號憑證、目標帳號、實際平台 post URL／ID／時間、去重、token 到期告警與更正；缺 secrets 的合規跳過不能報成已發文 |

### 接續 Roadmap 與責任

以下是當前執行順序，沿用既有 WP，不另建 M 編號、queue 或 registry。工作者欄是 Grok 必須填實際接單人的責任，並非本文已派工。

| 優先 | 既有工作包／部門 | 具體交付 | 完成證據 |
|---|---|---|---|
| P0-1 固定第一筆成功版本 | PLAN-00/01、SNAP-01、AUDIT-01；CONTROL／DATA／QA | 列 game ID、原始來源、時間、版本、receipt、保存位置、reader 及結算；逐步標示手動／自動，找出第一個斷點 | 可回讀的同場證據鏈；列清通過範圍，不重做已驗證部分 |
| P0-2 下一場自動跑 | DATA-01/02/03、SNAP-01、SERVE-01/02；DATA／WORLD／MEDIA | 既有雲端排程自動選取範圍內賽事、取得資料、執行已具資格的既有計算、持久化賽前紀錄、提供 B 讀取 | 下一場真實未來賽事由排程觸發；不用 Michael 貼指令／搬檔；時序、版本與輸出可讀回；不足明示 missing／abstain |
| P0-3 賽後閉環與恢復 | AUDIT-01、SHADOW-01、既有結果／模板工作；DATA／MEDIA／QA | 官方結果接同場凍結預測、確定性 HIT／MISS／ABSTAIN、允許範圍模板檢討與日報；更正、有限重試與斷點補跑 | 單場失敗不拖垮可處理場次；重跑不重複；日期缺口不跳過；資料庫／租約等硬錯誤不吞掉；歷史預測不覆寫 |
| P0-4 社群曝光 | Magazine #35；MEDIA | 對接目前品牌帳號、已批准英文事實日報與圖卡；網站上線後依授權自動發文 | 實際 post URL／ID／時間、正確官網落地頁、每日去重及更正；曝光／點擊未觀察則 UNKNOWN；X 自動發文未因此取得授權 |
| 後續 持續研究 | FEAT-01…08、ENGINE-01…04、BASE-01、SCI-01；WORLD／QA | PMV、獨立 TMV、環境進 World 的既有候選接線；角色承載 feature 證據，一次控制一變因、同場比較 | 原資料／版本可重現；完整分母與不確定性；候選有證據再決定未來升版；不自動恢復全清單掃描 |

研究預測／模板自動化和 PMV／TMV／World 候選運行要分列，不能互相冒充。PMV 包含生心理方向；TMV 是獨立球隊價值，不是球員 PMV 加總；World 同時接 PMV、TMV、環境。沿用現有實作與資格，不在這次 Roadmap 任意加權、公開內部機率或新增模型。

**自動化驗收：連續三個有比賽日，沒有人工搬檔或人工啟動例行步驟。**
每日列 eligible／captured／issued 或 abstained／late／settled／failed／retried 及原因，並列前台發布與社群各自成功／跳過／失敗；每個應處理場次都有去向，缺資料不假算成功。這是運行可靠性驗收，不是預測有效性的統計證明；某個子功能未開啟就明列未驗收。保留排程 run、來源時間、receipt、部署 SHA／URL、前台讀回及實際貼文。三日完成日期由 Grok 依真實賽程與第一個成功排程排定，不能捏造 ETA。

### Grok／Elon 主控交接與提醒

1. Grok 為 Founder 指定主控，按 DATA／WORLD／MEDIA／QA／CONTROL 責任派工；沿用現有 Codex、Claude 與交叉審查，不按供應商另開部門。先回 ACK，再列實際執行者、目前任務／HEAD、衝突、下一交付、ETA／下一回報時間；這份文件不是 worker 接單證據。
2. 第一優先是 P0-2／P0-3 接線。現有 UI 修補可續作，但不能讓它取代持續運行。維護此現有 Roadmap；已完成、待接線、待驗收、blocked 分列，每次有實證就更新。
3. 排程、保存、計算與結算在 MichaelPC 關機、聊天關閉或模型額度耗盡時仍要運行。既有程式可確定處理的事不重複耗 LLM；LLM 用於需要推理、撰寫、開發或審查的工作。
4. Grok 額滿→DOT 接手派工→交還尚無完整驗證；DOT 既有讀 GitHub／QA／回報不等於主控備援成功。沿現有 Control 記錄 owner／lease／checkpoint，避免雙主控同改；未測試不宣稱備援可用，也不因歷史「Grok C1 取消」誤判本次 Founder 指定的新主控角色。舊 C1／Routine 不自動復活。
5. 程式、CI、合併、部署、實際排程、資料更新、發文分別列證據。尤其檢查綠燈但缺 secrets 跳過、戰績逾時沿用舊檔、空日報、未發送／未讀回貼文。失敗與過期要有可見通知及有限補跑；不新增儀表板作前置。
6. 沿用已有同範圍授權，不重問；未含的來源／公開資格／付費／新帳號權限明列決策。非每日 bot 的 PR 仍依精確 HEAD 獨立 QA 與既有合併授權處理；PASS WITH NOTES 要保留 notes 的處置，不抹成無條件 PASS。

### A 候選與 B 舊 PR 的處置清單

下列為 ChatGPT 的交接建議，**不是 Founder 已批准合併、關閉或擴研究**。本次只更新文件，沒有關閉／合併任何 PR。

| 項目 | 建議與下一步 |
|---|---|
| [NBA #192／#173](https://github.com/mikemm5216/Mosport-NBA/pull/192) | 已合併，移出 blocker；重用 main 功能，不重新開同一實作。唯讀覆蓋查核不等於抓取排程或 FINAL 鎖定 |
| [NBA #168](https://github.com/mikemm5216/Mosport-NBA/pull/168) | 建議保留、有限接續整合評估。先核對 latest HEAD `51d82409fc097fb95e77bdb4b38216e0ef98a026` 與 current main；PR 本文仍寫舊 HEAD `4f8c4bf0`，舊 CI／review 不沿用到新 HEAD。優先列出可供 P0-2 重用的既有候選及缺口；不關掉、不全盤重寫、不擴新模型或宣稱公開可用。是否合併仍依精確 HEAD QA、相容與資格處理 |
| [NBA #72](https://github.com/mikemm5216/Mosport-NBA/pull/72) | Founder 指定完整歷史文件只讀、不合併；以歷史參考保留，不作現行發布授權 |
| [Magazine #38](https://github.com/mikemm5216/Mosport-Magazine/pull/38) | 內部 World 身分契約 consumer，配對 NBA #186；查 A producer 是否已在主線、B 是否仍缺 consumer，最新 HEAD `758fed78`。有必要才窄修整合，不能只因舊就關 |
| [Magazine #43](https://github.com/mikemm5216/Mosport-Magazine/pull/43) | v3 決策／視覺／Logo 的文件來源，最新 HEAD `053650dc`。先保存仍唯一的 Founder 原文、來源、預覽及核准，再對照已上線版本與後續決定；不把舊規格原樣合入覆蓋新決定 |
| [Magazine #37](https://github.com/mikemm5216/Mosport-Magazine/pull/37) | Trend Radar／圖卡候選，最新 HEAD `a8c030d9`，stacked on #36。確認唯一能力、素材與 renderer 是否仍有價值、是否已被 current main 取代；不以已有日報發文等同趨勢選題已完成；安排在持續運行之後 |
| [Magazine #36](https://github.com/mikemm5216/Mosport-Magazine/pull/36) | English-first／campaign handoff，最新 HEAD `735d0cfb`，base 仍為舊 M6 分支。逐項確認 main 覆蓋；未覆蓋能力先列出保存／窄修方案；只有確認成果已保存或替代且記錄理由後，才提議關閉，避免整批合入舊部署限制 |

### MEDIA 端具體接續

- 主要工作：B-P2-01b／03 接收上游同場版本與公開投影；B-P3-01/02 延續已授權模板、更正及 Review 邊界；#35 管日報到社群。不在 B 自行改 World pick 或重建第二套權重。
- 網站與社群分別驗收。網站有日報不代表平台發文；社群跳過不把網站已成功部分說成失敗，亦不把跳過報成發文成功。
- 當前品牌目標依 11/30 最新帳號交接為 IG／Threads `@mosport.app`、X `@Mosportapp`；此處是待核對的目標帳號，不是已連線或具備發文權限證明。原 `@mosp_ort`／`@Mosport` 設定不可繼續當作新帳號成功。X 自動發文不在 11/29 Meta 授權內。
- #75／#76 既有進行中分支由 Grok 協調；先確認當下 HEAD、獨立審查、預覽及授權，避免並行改同檔。戰績 fallback 的 L2 決定不能由一般版面修補默默帶過。
- #42 曾記錄網站原 Logo 已完成、social-card renderer 仍指舊 SVG：這是歷史未完成項，需對 current renderer 查核後才能列 resolved 或補漏。隊徽沿用已核准球隊識別用途與透明底交付。
- #61 等舊告警逐項核對是否已恢復並記錄對應 run；不得為了清空列表而無證據關閉。

### 本次文件交付收據

作者／整合 `/root`；獨立 Capacity／Boundary `/root/roadmap_boundary`。EIC 與同一有限 ALLOW 見 NBA 對應 Roadmap PR；本檔是既有 MEDIA 計畫同步，不新建 API／queue／workflow。最高影響 L2 文件順序，本輪 Founder 已要求寫入。最多 3 個既有 Markdown、2 個 draft PR、5 則交接留言；quota UNKNOWN。僅文件檢查，不把未跑的 runtime／瀏覽器測試記成 PASS；獨立 exact-HEAD review 記於 PR。Depends on：上游契約與現有每日工作；Blocks：MEDIA 持續運行驗收；betaGate：無提升。

## 歷史附錄：2026-11-19 原計畫

以下保留原有產品方向與工作包供追溯；舊狀態及已被 11/29 決定修訂的人工發布／角色順序，不作當下現況。以上方 current 決定及原始收據為準，未被修改的規則仍適用。


版本：2026-11-19，Asia/Taipei。狀態：**計畫更新／工程未完成／尚未驗證公開部署**。

決策來源：[Magazine #19](https://github.com/mikemm5216/Mosport-Magazine/issues/19)、[NBA #170](https://github.com/mikemm5216/Mosport-NBA/issues/170)，以及 11/19 Founder 在對話中對 Magazine 兩角色的明確修正。文件更新沿用 [Magazine PR #20](https://github.com/mikemm5216/Mosport-Magazine/pull/20) 與 [NBA PR #73](https://github.com/mikemm5216/Mosport-NBA/pull/73) 的 `docs/architecture/WORLD_ENGINE_MASTER_ROADMAP.md`；不另建系統架構或派工佇列。

### 1. 目標與優先順序

**Beta-0 目標為 2026-11-19 起 2–3 週，即 12/03–12/10（Asia/Taipei）**；這是目標窗口，不是已排程或工期保證。先讓至少一場真正未來比賽的資料走過「持久化賽前 snapshot → Magazine 呈現或明確 missing → 同 game ID 官方賽後結果」，把真資料閉環上線。真實 schedule 可顯示就顯示，無資料則誠實 missing；沒有 World 勝率也可以。

**至少一筆真實 snapshot 與官方結果的底層證據不可用 missing 取代。** snapshot 必須在該場真正開打前取得並持久保存，使用少數現有 feature 即可。Beta-0 不要求 T−15 雙鎖、多 feature、角色 B 或完整文章流程。Beta-0 已跑過真資料且已上線後，Beta-1 才加入 INITIAL／T−15 FINAL、更多 feature 與角色 B。

Magazine 保留兩個產品角色：A 生成文章，B 將 feature 驗證呈現為媒體／創作者預測；此處 A／B 與 repository 代號不同。角色 A 可獨立使用已合格來源產文，但不加成 Beta-0 必需條件。Beta-0 上線前 Research **只修補直接解除 Launch 缺口的既有實作，不開新 feature calculator 或模型實驗**。203 項清單保留，不再並行擴寫；後續恢復的研究仍須容量 ALLOW。

後續完整 MVP 保留 NBA World、Magazine、Postgame Review、真實 Coach Arena 與合格 Media 內容的長期範圍。通用 World Engine、多運動擴展及更高階特徵屬後續能力，不縮減成單一比分網站，也不提前成為本次 Beta 的阻擋項。

#### 決策優先順序

1. 11/19 最新 Beta-0／Beta-1 決定取代「首輪必須雙角色、數值 World、雙鎖」及「203 項並行擴寫」的排序。首版只以本節真資料閉環為必要範圍。
2. [NBA #59](https://github.com/mikemm5216/Mosport-NBA/issues/59) 與 [#72 的 Founder 決策](https://github.com/mikemm5216/Mosport-NBA/pull/72) 已確定 **PMV 與 TMV 獨立，World 同時接收兩者與環境**。10/28 Founder 快照 C-1 的 `PMV → TMV` 是歷史文字，不再作為新工程設計依據；快照本身保留不改寫。
3. 雙角色產品方向保留；角色 B 放入 Beta-1，角色 A 可用已合格來源獨立產文。未來研究預測可與正式 World 不同，不必先升為正式模型才測試。
4. World 是唯一**官方**賽事判讀；官方主槽每場一個合格勝率，媒體／創作者預測使用獨立欄目。賽前整場範圍、公開 Review 人工核准與既有品牌視覺規則繼續有效。
5. 文件、PR、綠色測試及歷史 receipt 各自只證明其實際範圍，不推升 runtime、模型效果或公開部署狀態。

### 2. 兩個角色的後續產品方向

本節保留產品設計；角色 B 與較完整文章流程屬 Beta-1 及後續範圍，**不作 Beta-0 新依賴**。角色 A 在已有合格來源且不衝突 Launch／容量時可獨立交付。

| 產品角色 | 讀者看到的內容 | 背後工作 |
|---|---|---|
| **A：生成文章** | 真實新聞、賽事分析、專題與整理；有主題、來源與可讀敘事 | 合格新聞／資料 → 事實整理 → 文章生成 → 查核與發布；相關時引用已合格 World，不將每篇文章都綁定 World 預測 |
| **B：feature 驗證** | 有名字、有觀點的 MOSPORT 媒體／創作者預測：看好誰、理由、發布時間及歷史表現 | 角色與版本 → feature 假設／固定規則 → 賽前鎖定預測 → 官方賽果 → 完整實驗 ledger 與評估 |

角色 B 的讀者介面是專欄、文章或預測卡片，讓使用者像追蹤媒體作者或創作者觀點一樣閱讀。前台不必塞滿研究欄位；方法、版本與來源可從詳情查閱。角色採 MOSPORT 自有的名字與視角，不借用真實媒體／網紅身分或杜撰引用。

例如「輪休觀察室」「主場派」可以是**待討論的名稱提案**，分別對應固定的休息／主客場研究規則；這些不是已確認命名、既有角色或有效性結論。角色風格可以不同，預測結果由對應的已鎖規則產生，不能看完賽果再換一套角色定義。

#### 讀者頁面

| 頁面 | Beta-1 及後續呈現方向 | 缺失或尚未合格時 |
|---|---|---|
| Today／首頁 | 延續雜誌跨頁與手機封面；角色 A 文章及角色 B 專欄／預測卡片；獨立的官方 World 主槽每場至多一個合格勝率 | 沒有合格內容就移除該版位；不以正式 World 缺失為由隱藏已合格的研究欄目 |
| Schedule | 真實且可公開的 NBA 賽程與狀態；區分尚未發布、棄權、延期／取消 | 沒有 World 預測的比賽仍可列於合格賽程，不能假裝已預測 |
| Match Detail | 各媒體／創作者的賽前選擇、理由、時間與可查方法；正式 World 另列自身 INITIAL／FINAL 與版本 | 只有 pick 的角色不補百分比；不同觀點並列，不強迫與官方 World 一致 |
| Review | 官方結果連結角色當時的預測及理由，形成可追蹤歷史；正式 World／各研究角色／基準分別計分，經人工核准後公開 | 未結算、棄權與逾時如實列示；內部研究照完整 ledger 評估，不等文章或 Review 公開 |

「每場單一主數字」只適用於**官方 World 主槽**。角色 B 有自己的媒體／創作者欄目與預測卡片，可在首頁、文章與 Match Detail 呈現不同觀點；不把它藏成只能在研究表格查看的 Challenger。沿用既有設計系統安排內容，不需要整站重設計。

#### Beta-1 的角色 B 如何驗證新特徵

- NBA 研究服務事先登記假設、固定預測規則、資料 cutoff、feature／參數版本、賽事母體與評估窗口，綁定 `personaId + personaVersion`、experiment／cohort／forecast receipts。角色變更方法須建立新版本。
- 固定規則可產生勝負 pick，或在具備合格機率模型時產生機率。Magazine／LLM 生成理由與文風，不能任意改 pick、憑文字語氣補機率，或讓文章生成偷偷變成另一個模型。
- 研究角色不用等待正式 World 採納，也可以提出相反觀點。比較特徵效果時用同場凍結輸入與固定對照；若資料／覆蓋條件不同，先揭露差異。
- 所有預先納入場次、未選用文章、棄權、逾時與落敗都進入完整 ledger。編輯選題決定曝光，不決定哪些比賽能計入研究。
- pick-only 以命中、錯誤、覆蓋率與適用的同場比較評估；只有事先鎖定的合格數值機率才計 Brier／log loss。正式 World、各角色與基準分開，不混合分母或不同版本。
- 賽後依官方結果確定性計分；Media 呈現角色紀錄，Research／QA 判斷證據，World 再決定是否納入未來版本。幾場命中不會自動升版；新假設使用新的前瞻窗口。

### 3. 產品與責任邊界

```mermaid
flowchart TD
    S["合格新聞／事實"] --> A["角色 A：生成文章"]
    A --> P["Magazine 文章與版面"]
    F["NBA 研究：feature 與固定規則"] --> L["賽前預測／版本／鎖定紀錄"]
    L --> B["角色 B：媒體／創作者預測"]
    B --> P
    W["官方 World"] --> P
    L --> E["完整 ledger 與確定性評估"]
    O["官方賽果"] --> E
    E --> R["Review／scorecard：人工核准"]
    E --> Q["Research 與獨立 QA"]
    Q --> N["是否納入未來 World"]
    N --> W
```

內部評估、Research 與 QA 使用完整 ledger，不依賴文章或公開 Review 是否獲准；只有對外呈現受到發布核准限制。

此圖是 Beta-1 及後續的目標流程，沒有宣稱所有節點已上線，也不是 Beta-0 驗收清單。**repository 分工**仍為 Mosport-NBA 提供共用 API、正式 World、研究計算、snapshot 與官方結果，Mosport-Magazine 提供 reader flow、文章、角色敘事與 Review。正式 World 保有唯一官方判讀；研究角色不用與它一致。Elo 是比較基準，不替代缺失 World。

Founder 直接管理 DATA、WORLD、MEDIA、COACH、QA。**Magazine 在既有 MEDIA 責任內擔任產品 owner**，自行安排文章、reader flow 與驗收，不等 World 完整版；共用 API／數值由 NBA 提供。Launch／Research 是工作線，不增加部門。Capacity／Control 是有開工否決權的窄只讀守門者，Boundary／Anti-Duplication 是 QA 內的窄角色；兩者不成為 Supervisor、不更動產品架構或派工優先。

正式執行以雲端為目標。排程、鎖定、傳輸與結算不能依賴 MichaelPC 開機、瀏覽器常駐或 ChatGPT／Grok／Claude 對話額度。沿用既有 Control 工作，不建立第二套佇列。大型儀表板、完整本機模型或硬體升級不是 Beta 前置條件。

#### 球員評分與 Fantasy 共用引擎價值

**球員評分與 Fantasy 的方向：**沿用現有 feature→PMV／獨立 TMV／環境→World，在同一引擎版本導出正式球員價值。Magazine 展示及文章引用這份分數，Fantasy 後續以同一價值紀錄作價格依據；不另建 Rating 加減分規則或把輸出循環餵回同次 World。ENGINE-03／04、SERVE-01／02 接續既有實作確認球員層輸出；Fantasy 不是 Beta-0／Beta-1 前置條件，具體換價尚未定義。

角色 A 的球員評分文章引用正式 World 球員價值及其依據；Beta-1 的角色 B 研究不另立評分權重。候選經正式升版才影響後續官方分數。球員評分與賽事主勝率使用各自清楚的標示與版位。賽前分數、賽後更新及價格各自引用當時版本，不能回寫歷史。

### 4. 分階段交付

保留既有工作包編號，以 Beta-0／Beta-1 重排 M0–M4。Beta-0 目標 12/03–12/10，完成仍須實際證據；Beta-1 沒有本輪另行承諾日期。

| 階段 | 最小成果 | 主要既有工作包／依賴 | 完成證據 |
|---|---|---|---|
| **M0：Beta-0 盤點與小範圍接線** | 完成 EIC、確認可重用 snapshot／來源／game ID／reader 路徑，取得窄任務 Capacity ALLOW | B-P0-02、B-P2-01a/01b/03；NBA 既有 DATA／SNAP／SERVE；NBA #73、B #20 | searched／found／reuse 三項具體；缺口、消耗上限、quota／優先衝突記錄完整；不開新 calculator |
| **M1：Beta-0 第一場真資料** | 至少一場真正未來賽事，在賽前以少數現有 feature 產生持久化 snapshot；Magazine 顯示它或明確 missing | B-P2-01b/03；NBA 既有資料／snapshot／持久化的直接修補 | game ID、真實來源與取得時間、snapshot／持久化 receipt；無 World 勝率也可，不要求 INITIAL／T−15 雙鎖 |
| **M2：Beta-0 上線與官方結果閉環** | 真實 schedule 或誠實 missing；實際上線後，按同一 game ID 對上官方賽後結果 | 前階段、B-P1-06；既有發布／監控／回復工作中適用的最小範圍 | 實際位址、reader 呈現／missing、至少一筆底層真 snapshot 與官方結果 join；不能以全 missing 或文件替代 |
| **M3：Beta-1** | Beta-0 已跑真資料且上線後，補 INITIAL／T−15 FINAL、更多 feature 與角色 B；角色 A 依合格來源持續獨立交付 | B-P2-01b/02/03、B-P3-01/02/03/04；NBA 既有 engine／research／serving | 雙鎖與實際發布時間、角色規則／版本／receipt、同場評估；每個新任務先經 EIC／容量 ALLOW |
| **M4：完整 MVP 與後續擴展** | Coach Arena 身分／挑戰／鎖定／分享／結算；更完整 Media 文章與 Podcast／圖片 short 草稿流程；按瓶頸擴容 | B #17、#18、B-P3-03/04/05；對應 NBA 契約與雲端能力 | 各產品鏈真實端到端證據；腳本與音訊／影片成品分別交付；多運動另有資料／模型／權利驗收 |

Beta-0 是 M0–M2 的真資料閉環；Beta-1 是達成真資料與實際上線兩項條件後的 M3。先前「M1 雙角色、M2 雙角色 Beta 與整合預測 Beta」排序已被此決定取代，不能再拿來增加 Beta-0 範圍。

角色 A 的已有合格來源文章可自行安排，不需完整 World；它與完整文章工作流都不是 Beta-0 必需成果。角色 B、T−15 雙鎖與更多 feature 明列 Beta-1，Fantasy 不阻擋 Beta-0 或 Beta-1。

203 項清單與既有證據保留。**Beta-0 上線前禁止並行擴寫新 calculator／新模型實驗**；Research 僅能修補直接解除 Launch 缺口的既有東西，且仍要 EIC 與容量 ALLOW。Beta-1 才按實測容量安排更多 feature／角色研究，長期 World Engine 方向保留。

#### Beta-0 的最小完成證據

1. **真實賽程或誠實 missing：**reader 不以 DEMO 冒充當日賽程。
2. **至少一筆真 snapshot：**對真正未來比賽，賽前取得資料並持久保存，game ID、來源、時間與 receipt 可讀回；沒有 World 機率也可。
3. **Magazine 與官方結果：**呈現該 snapshot 或明確 missing；賽後將同 game ID 對上官方結果。畫面 missing 不能取代後台真 snapshot／官方結果證據。
4. **適用的審查與實際上線：**對最小流程完成獨立檢查、既有來源／發布資格與 L2 首次公開決策，留下實際位址及回復方法。完整文章、公開 Review 與雙鎖不是本階段新增前置條件；若公開 Review，原人工核准規則仍適用。

### 5. 工作包盤點與接續位置

基線為 Magazine `main@e4874cba32a7f91c110167bc3ea9e5f779294ed1`。表中的「main 已有」只描述可讀程式／文件，不代表已重新測試或部署。

| WP | 現有成果 | 本輪接續與狀態 |
|---|---|---|
| B-P0-01 | Repo、agent guide、Founder 原文快照 | 已有；不修改歷史鎖定來源 |
| B-P0-02 | Roadmap、issues 與驗收 | 本次依 Beta-0／Beta-1、EIC／容量／分級決定更新 #20／#19／NBA #73／#170 |
| B-P1-01 | tokens、自架字型、日夜／中英 | 保留既有設計；不做重設計 |
| B-P1-02 | BrandLogo／TeamLogo／CoverArtwork 插槽 | 使用已合格素材與可讀 fallback |
| B-P1-03 | 呈現資格 gate | main 有原型；正式發布仍需上游可信權限 |
| B-P1-04 | 桌面跨頁／手機封面與 Today | Beta-0 重用既有 reader 呈現 snapshot／missing；角色欄目接 Beta-1 |
| B-P1-05 | Schedule／Review／Match／Almanac 入口 | 保留既有四頁導覽；Beta-0 只驗收所選同場顯示／missing／官方結果，不要求四頁全部完成 |
| B-P1-06 | 瀏覽器矩陣與截圖 | 真實 consumer 接線後核對核心流程與手機；歷史原型截圖不能替代 |
| B-P1-07 | Reader Zoom | 保留 Fit Width／Fit Page 與手機原生 pinch |
| B-P1-08 | 素材 registry 與候選美術 | #5／#7 既有權利與視覺事項按實際選用素材處理；未清權利就 fallback |
| B-P2-01a | main 有 A v1 validator 與內部 inspector | **PARTIAL：內部可讀；無公開數值** |
| B-P2-01b | NBA 公開讀取與頁面接線 | **Beta-0：**最小 snapshot／missing 與官方結果引用；數值／雙鎖／研究公開接 Beta-1，不放寬 v1 |
| B-P2-02 | main 有 B-owned 內容契約與原型 store | 只修補直接影響 Beta-0 的既有 gap；角色 A 已合格來源可獨立產文，完整流程非 Beta-0 必需 |
| B-P2-03 | main 有 provider → contracts → gate → public model | **Beta-0：**重用同一路徑接 snapshot／missing；角色 B payload 接 Beta-1 |
| B-P3-01 | main 有 DEMO 工作流、receipts、更正／撤回 | Beta-0 僅處理所選發布路徑的直接缺口；完整兩角色及 Review workflow 接後續 |
| B-P3-02 | main 有風險路由及 M-01…M-07 案例 | 公開 Review／scorecard 仍為 HUMAN，既有高風險規則保留 |
| B-P3-03 | 來源 inventory 與離線 injury parser | 現有為有限離線能力；依首版需要接真實來源，非全新聞來源前置條件 |
| B-P3-04 | Evidence Candidate 草稿 builder／validator | Beta-0 前只准直接解除 Launch 缺口的既有修補；角色 B 的新實驗／persona 接 Beta-1 |
| B-P3-05 | DEMO 內部 editor | 重用其操作流程；完整編輯工具後續完成，不阻擋最小可信 Review 流程 |

#### 已有 PR 的角色

| 既有工作 | 可承接用途 | 不能據此宣稱 |
|---|---|---|
| [B #14](https://github.com/mikemm5216/Mosport-Magazine/pull/14)、[#15](https://github.com/mikemm5216/Mosport-Magazine/pull/15) | 內部球隊／球員觀測讀取工作 | 已有正式名單、數值 World 或公開資料服務 |
| [B #16](https://github.com/mikemm5216/Mosport-Magazine/pull/16) | 鎖定 World 的離線 consumer | 已驗證 live transport、撤回與正式發布 |
| [B #17](https://github.com/mikemm5216/Mosport-Magazine/pull/17) | Coach Arena 的後續候選實作 | 真實使用者身分／公開擂台／結算已完成；它不阻擋 Beta-0 |
| [B #18](https://github.com/mikemm5216/Mosport-Magazine/pull/18) | 角色 A 可重用的文章草稿能力；完整文章／影音流程後續完成 | 已發布合格文章或已產生音訊／影片；它不是 Beta-0 必需 |
| [A #168](https://github.com/mikemm5216/Mosport-NBA/pull/168) | PMV、獨立 TMV、World 的內部數值候選與比較研究 | 已公開可用或已證明未來效果 |

接續時讀取各 PR 當下 HEAD、相依堆疊與 review；不複製相同功能開第二條實作線，也不因 roadmap 更新自動合併。

### 6. 發布、Review 與升版

**現在就適用：**計分與資料準備可以自動執行，但所有 Public Postgame Review（包含其公開 scorecard）仍需符合現行人工核准規則。不能改稱「成績頁」以繞過規則；未來擴大自動發布範圍是另一個明確的政策變更。

Forecast、角色文章／卡片、官方結果、evaluation 與 editorial approval 是不同紀錄。角色內容引用固定的 forecast receipt，保留當時 pick、理由與發布時間；更正／撤回建立新事件，不覆寫原預測或悄悄移除落敗、棄權、晚鎖場次。內部研究使用全部 ledger，與編輯是否選稿、公開 Review 是否核准分開。初期運作紀錄用於確認系統可靠；樣本不足如實說明，不能把第一週通過視為 feature 有效證明。

角色本身的預測成績，與 feature 對正式 World 的增益是兩個問題。角色命中率高不能直接證明該 feature 改善 World；後者需同場、同 stage、固定其他條件的有／無 feature 對照，並以後續未參與選擇的資料確認。

實驗成績按預先定義的窗口與主要指標解讀，同場比較、實際效果與不確定性一起呈現。World 版本更新須有時間外證據、獨立 QA 與正式 release 決策，只影響未來預測。保留既有定期檢討方向，不把定期檢討誤寫成自動升版或升版截止日。

### 7. 容量與實際限制

**Capacity／Control 是派出新任務前的窄只讀守門者，有開工否決權。** 檢查 EIC、預估消耗／硬上限／quota 狀態與 Launch 優先衝突，留下 ALLOW 或 DENY；沒有 ALLOW 不開始寫 code。資料未知記 UNKNOWN，不能冒稱額度足夠。先用簡單既有任務紀錄，不建新 dashboard、queue 或 workflow；守門者不更動架構或派工優先。

容量不足或遇限額就停、保存進度，不重試碰撞限制；恢復前重新核對可用條件與窄任務範圍。Grok C1 handoff 已列為停止工作，不是上線依賴，也沒有宣稱外部 Routine 已被遠端關閉。目標雲端 runtime 與 LLM 研發工作分開，對話額度用完不應讓產品停止結算。

#### Existing Implementation Check 與 QA 防重複

每個 Launch PR 必填 **Existing Implementation Check** 三項：`searched`（實際 paths／PR／HEAD 或 ref／commands）、`found`（已存在的實作與缺口）、`reuse / why not reused`（重用位置與每項不重用理由）。若全部沿用，明寫「未重用項：無，全部沿用」；不能用 N/A 或空泛敘述取代。缺段／內容空泛即不合格，不得 ready／merge。

QA 內的 **Boundary／Anti-Duplication** 在開 PR 前強制檢查 EIC，review 時抓重複實作，可阻擋 ready／merge；不寫產品程式、不改架構、不設定派工優先。作者不能自審；沿用 [AGENTS](../AGENTS.md) 與 [PR template](../.github/pull_request_template.md)，不另建治理系統。

#### Founder 分級

| 級別 | 依實際影響判定 | 處理方式 |
|---|---|---|
| L0 | 已授權範圍內的文件／測試／明確修補 | 指定獨立 agent 審查通過後依既有委派處理，Founder 抽查 |
| L1 | 契約／calculator／顯示邏輯 | 提供 Founder 摘要與關鍵 diff，由其決定；仍需獨立 review |
| L2 | 架構／Gate／公開／付費／權限政策 | Founder 親決；仍需獨立 review |

按最高實際影響分級，不因副檔名為 `.md` 降成 L0。本次具體政策方向已獲 Founder 在對話授權，不反覆詢問；授權範圍、獨立 review 與實際操作分別留證。Founder 最新已授權 #20／NBA #73 在獨立 review 與必要檢查後合併；公開部署另按 L2 決定。本輪不實作 Dispatcher 自動攔截。

本機模型可在有任務基準後承接適合的草稿／整理工作；先量測瓶頸，再提出硬體或軟體升級。現有文件未提供完整主機規格、額度或 production host，不猜測，不把購買設備或新增付費服務當成本次文件的既成事實。

### 8. 驗收與狀態更新

沿用 U-01、U-04…U-07 與 M-01…M-07：空內容移除、主頁單一數字、Logo fallback、中英／日夜／手機可讀、無球員肖像、錯誤核准不可通過。新增的真實契約、撤回、雙鎖、結算與實驗版本案例，在對應工程 PR 加入有針對性的測試；文件更新不創造測試通過證據。

每次交付列明實際 SHA、完成範圍、未完成依賴與下一工作包。當日 [plan-versus-actual](reports/2026-11-19-LAUNCH-FIRST-PLAN-VS-ACTUAL.md) 維持 OPEN，直到有真正的當日結束紀錄；不因一次回覆或 PR 完成而宣稱整日任務結案。

### 派工與 Level 0 的固定入口

本任務須遵守 Issue #170 的 Capacity / Boundary / Level 規則與 Beta-0 範圍。

每次派工與 PR 描述以此句開頭，引用 [#170 Current execution policy](https://github.com/mikemm5216/Mosport-NBA/issues/170#current-execution-policy)；
標準 Capacity／Boundary 格式使用 `.github/pull_request_template.md`。Level 0 作者為當次
指定的 ChatGPT／Codex agent，另一個 `boundary_review` QA agent 負責獨立審查，主執行者
只在通過收據與必要檢查後依授權合併；實際身分、HEAD 與範圍必填，詳見 `AGENTS.md`。
