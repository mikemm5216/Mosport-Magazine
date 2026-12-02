# Daily social columns — `mosport-media/daily-social@1`

本任務須遵守 Issue #170 的 Capacity / Boundary / Level 規則與 Beta-0 範圍。

Founder basis: Magazine #35 comment 7333067200 (2026-12-02 10:39 Asia/Taipei) approved two fixed daily
columns, 「今日賽程」 and 「昨日賽果」, in Design D, with platform receipts recorded per post; Michael (t154u):
「X還是手動但是內容要跟其他兩個一樣啊」. Generator: `scripts/daily-social-columns.js`. Validator:
`validateDocument()` / `checkAgainstSource()` in the same file. Tests: `tests/unit/daily-social-columns.test.js`.

## Public location

| What | Repository path | Public URL |
|---|---|---|
| Columns | `site/data/social/YYYY-MM-DD.json` | `https://www.mosport.app/data/social/YYYY-MM-DD.json` |
| 「今日賽程」 card | `site/data/social/YYYY-MM-DD-schedule.jpg` | `https://www.mosport.app/data/social/YYYY-MM-DD-schedule.jpg` |
| 「昨日賽果」 card | `site/data/social/YYYY-MM-DD-results.jpg` | `https://www.mosport.app/data/social/YYYY-MM-DD-results.jpg` |

`site/data/social/README.md` is a repository note only; the public build never ships it.

## Date mapping (read this before using a file)

`YYYY-MM-DD` in the file name is the **ET league day** (`leagueDay`) of the source daily report
`site/data/daily/YYYY-MM-DD.json` — the night whose finals the report carries ("last night" in ET).
Each column states its own Taipei date:

| Column | Facts | `taipeiDate` | `publishTargetTaipei` |
|---|---|---|---|
| `results` 「昨日賽果」 | the report's finals: ET `leagueDay` | `leagueDay + 1` — the Taipei day the daily report publishes | `<taipeiDate>T17:30:00+08:00` |
| `schedule` 「今日賽程」 | the report's slate: ET `slateDay` = `leagueDay + 1` | Taipei calendar date of the first tipoff | `<taipeiDate>T07:00:00+08:00` |

Worked example, `2026-12-01.json`:

- 「昨日賽果」 = the 8 ET 2026-12-01 finals; `taipeiDate` 2026-12-02, target 17:30 Taipei on 12/2.
- 「今日賽程」 = the 11 ET 2026-12-02 games; first tipoff 2026-12-03T00:00:00Z = 08:00 Taipei on 12/3;
  `taipeiDate` 2026-12-03, target 07:00 Taipei on 12/3.

So on Taipei 12/3 the 07:00 「今日賽程」 post comes from `2026-12-01.json`, and the 17:30 「昨日賽果」 post
comes from `2026-12-02.json` (ET 12/2 finals). `publishTargetTaipei` is documentation; only the workflow
slot decides when anything runs (the 「今日賽程」 cron is `30 22 * * *` UTC = 06:30 Taipei, a buffer before the 07:00 target), and the publisher refuses 「今日賽程」 once its first game has started.

## Document

```json
{
  "schema": "mosport-media/daily-social@1",
  "day": "2026-12-01",
  "dateBasis": "day = ET league day of the source daily report (leagueDay); each column states its own taipeiDate",
  "generatedAt": "2026-12-02T08:31:00.000Z",
  "source": { "path": "data/daily/2026-12-01.json", "sha256": "<64 hex>", "url": "https://www.mosport.app/data/daily/2026-12-01.json" },
  "posting": "Threads, Instagram and the manual X draft use each column text byte for byte",
  "columns": { "schedule": { ... }, "results": { ... } }
}
```

Every column object:

| Field | Meaning |
|---|---|
| `column` | `schedule` or `results` (must equal its key) |
| `title` | `今日賽程` / `昨日賽果` |
| `marker` | `MOSPORT 今日賽程 · 台北 <taipeiDate>` / `MOSPORT 昨日賽果 · 美東 <leagueDay>`; the first line of `text`; dedupe key |
| `leagueDay` | equals `day` |
| `slateDay`, `firstTipoff` | `schedule` only: ET slate day and earliest tipoff (ISO) |
| `taipeiDate`, `publishTargetTaipei` | see Date mapping |
| `text` | the one shared post text |
| `link` | `www.mosport.app` (Founder 2026-12-01 19:36: the only link) |
| `x_weighted_length` | `weightedLength(text)` from `scripts/x-text.js`; ≤ 280 |
| `x_weighted_length_autolink` | the same count with the bare `www.` link weighted as a URL (23), as X does once it auto-links; ≤ 280 |
| `threads_length`, `threads_code_points` | `text.length` and code points; ≤ 500 |
| `ig_length` | `text.length`; ≤ 2200 |
| `games` | NBA game IDs the column covers, in source order |
| `image` | `{ url, file, sha256, width, height, format: "jpeg" }` — the Design D column card |
| `generatedAt` | ISO time of generation |
| `source` | `{ path, sha256 }` of the exact daily JSON bytes |

A column is **absent** when the source has no data for it (no finals → no `results`, no slate → no
`schedule`); with neither, no file is written. Nothing is filled with 0, a placeholder or a default.

## Text rules

- One `text` per column. Threads, the Instagram caption and the manual X draft use it **byte for byte**.
  No per-platform truncation, extra wording or platform-only hashtags (`#NBA #MOSPORT` is part of the
  shared text).
- 「今日賽程」: marker, 「美東 M/D 共 N 場（NBA 官方賽程）」, 「台灣時間 M/D HH:MM 首場開打」 (first tipoff in Taipei),
  a pointer to the card, link, hashtags. No 「今晚」: the post goes out on the Taiwan morning of the ET evening games.
- 「昨日賽果」: marker, the final count with the source wording (官方 NBA 賽果，ESPN 交叉核對), the first three
  finals in source order as Design D score lines (「溜馬 124–107 騎士」, away first), 「其餘 N 場比分見圖」 when
  there are more, link, hashtags. The card shows every final.
- Facts only (teams, final scores, tipoffs, counts, link). `FORBIDDEN_TERMS` from `daily-social-d.js`
  applies. No picks, probabilities, analysis, highlights the source does not carry, or focus games.
- If a text would pass any limit the build fails (`X_TOO_LONG`, `THREADS_TOO_LONG`, `IG_TOO_LONG`); the
  generator never switches to shorter wording.

## Cards

Design D (`daily-social-d.js` `cardHtml`) rendered offline by `render-daily-social-d.js renderPage`
(local files only, font/overflow/clipping checks) with the public editorial team-identification registry.
1080×1350 JPEG (Instagram does not accept PNG). One card per column, titled with the column name (今日賽程 / 昨日賽果); more than 8 rows switch to the compact
two-column layout. Threads and Instagram attach the column card; X attaches it manually.

## Producers and consumers

- Producer: `nba-daily-report.js --write` writes the columns in the same bot PR as the daily JSON
  (`writeReport` → `daily-social-columns.js writeSocial`). If the daily JSON is unchanged but the social
  file is missing, a manual report run adds only the social files (`SOCIAL_ADDED`).
- Public build: `build-public-release.js socialGate` ships a file only if its day is in the daily index,
  `checkAgainstSource()` passes against the exact daily bytes (schema, hash, texts the generator would
  produce), and each JPEG's hash and size match. Any other file in `site/data/social` stops the build.
- Publisher: `nba-daily-social.js --column schedule|results|all` (see `docs/ops/META-SOCIAL-SETUP.md`).
- Manual X: the CONTROL routine 「Mosport daily X post draft」 (see `docs/ops/X-SOCIAL-SETUP.md`).

## Later entry for MOSPORT-A focus content (not wired)

Focus games, analysis and postgame review come only from MOSPORT-A (Mosport-NBA #200 / #201) and only
after a separate decision. They would be a new column key with its own validator; `RESEARCH_PAGE_ENABLED`
in `daily-social-d.js` stays `false`, and `validateDocument()` refuses any column key other than
`schedule` and `results` until then.
