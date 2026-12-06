# Daily social columns — `mosport-media/daily-social@1`

本任務須遵守 Issue #170 的 Capacity / Boundary / Level 規則與 Beta-0 範圍。

Founder basis: Magazine #35 comment 7333067200 (2026-12-02 10:39 Asia/Taipei) approved two fixed daily
columns, 「今日賽程」 and 「昨日賽果」, in Design D, with platform receipts recorded per post; Michael (t154u):
「X還是手動但是內容要跟其他兩個一樣啊」. Generator: `scripts/daily-social-columns.js`. Validator:
`validateDocument()` / `checkAgainstSource()` in the same file. Tests: `tests/unit/daily-social-columns.test.js`.

## Language

**English**, from 2026-12-03. Basis: Founder L2 on NBA #170
([comment 7250825504](https://github.com/mikemm5216/Mosport-NBA/issues/170#issuecomment-7250825504), 「語言: 英文」) and the
Founder's 2026-12-03 11:08 remark that the media posts were going out in Chinese.

| | `schedule` | `results` |
|---|---|---|
| Internal name (this document, code comments) | 「今日賽程」 | 「昨日賽果」 |
| Title posted | `Today's Games` | `Last Night's Results` |

- Every file the generator writes carries top-level `"lang": "en"`: English title, marker, team names
  (`name.en` in `site/js/teams.nba.js`: "Lakers", "76ers"), text and card. Times are still **Taipei time**
  and labelled so ("Taipei time", marker zone `Taipei`); ET appears as the league day and, on the card, in brackets.
- The daily report's `copy.*` is not used, in any language.
- **History.** A file without `lang` is a zh-TW file written before this change (`2026-12-01.json`, posted on
  12/2 and 12/3). It is not regenerated or edited. `validateDocument()` checks it against the zh-TW wording,
  which the generator keeps only for that purpose; `lang` must be `"en"` or absent, and English text without
  `lang` (or zh-TW text with it) does not validate. The generator has no way to write a zh-TW file.
- **Dedupe is language-independent.** The publisher recognises an earlier post by **column + marker day**, whatever
  language its marker is in. A zh-TW post and an English file for the same column and day (or the reverse) are
  therefore the same slot: with or without receipts the run reports `OLD_POST_FOUND_VERSION_UNCONFIRMED` and
  posts nothing; only an explicit `correction=true` publishes over it. Whether a found post *is* the file's
  version is still decided by the strict whole-text match and the version hash, which differ by language.
- **A pending receipt belongs to the version that was sent.** If a post's text is still unconfirmed
  (`readbackPending`) and the file is now another version of that column (for example the zh-TW post of
  2026-12-03 and an English file), the run reports `OLD_POST_FOUND_VERSION_UNCONFIRMED` /
  `PENDING_RECEIPT_IS_ANOTHER_VERSION`, does not compare the post with the current text, does not write the
  receipt, and posts nothing, also with `correction=true`. The receipt's `expectedTextSha256` and
  `readbackDiff` stay those of the text that was sent; only a run whose file is that version can confirm it.
- Hashtags are unchanged (`#NBA #MOSPORT`). The Threads single-tag behaviour described under Readback is
  still open with the Founder.
- Scope: the two columns only. The Design D carousel preview (`render-daily-social-d.js`) keeps its zh-TW
  wording; an analysis column is a separate task (NBA #201).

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
slot decides when anything runs (「今日賽程」 has a primary cron `15 22 * * *` UTC = 06:15 Taipei and a backup `40 22 * * *` = 06:40, before the 07:00 target; `0 23 * * *` = 07:00 is the monitor), and the publisher refuses 「今日賽程」 once its first game has started.

**Late slots (`TOO_LATE_SLOT`, 2026-12-04).** GitHub can start a scheduled run hours after its cron time, and a run
created on time can still reach its posting step late (waiting in the concurrency group, waiting for Vercel). A
scheduled social slot is named by its cron's nominal occurrence (the latest one at or before the run's creation
time), and its task is the column of the Taipei date that occurrence belongs to: identity, file selection and the
alert key keep using the creation time only. What is judged is the later of the creation time and the runner's
clock at the moment of the check. The slot is skipped, with `TOO_LATE_SLOT` in the log and the job summary, when
that time is after the column's publish target plus the grace (`SLOT_GRACE_MIN` in `scripts/nba-daily-social.js`:
「今日賽程」 07:00 + 60 min = 08:00 Taipei, 「昨日賽果」 17:30 + 360 min = 23:30 Taipei) or no longer on that Taipei
date, or when the run would select another date's column (`NEXT_TAIPEI_DAY`). The check runs before any file is
selected and again after the wait for Vercel, before the publisher. A skipped slot posts nothing and opens no
alert. The target is derived from the same `TARGET_TAIPEI` constant as `publishTargetTaipei`, not read from the
file. A manual run is not a slot and is not affected; re-running a scheduled run after its window is skipped the
same way. A run delivered more than a day late cannot be told apart from the next day's slot. The 07:00 monitor
is judged by its creation time only: it always checks the receipts of its own slot's column.

**New copy from ET 2026-12-05 (`EMOJI_*`, 2026-12-05, revised 2026-12-06).** From the columns of ET 2026-12-05 on,
「昨日賽果」 and 「今日賽程」 are posted in the single-post form built by `previewPlatformCopy`; the legacy wording is not
used for these days. Both columns of ET 2026-12-04 were already published in the legacy wording and keep it: a
published post is never re-derived with another text, deleted, edited or sent again. For these days the file's
`text` is not what is sent (see "Text rules"): the receipt of each platform is the record of the sent text.

- **Link.** The address is always the full URL `https://www.mosport.app` (Founder 2026-12-06): Threads and X turn a
  full URL into a link, a bare domain is not guaranteed to become one. X counts any URL as 23 characters.
  **Instagram cannot make a link in a caption clickable**, whatever is written; its caption therefore says
  `🔗 Link in bio → @mosport.app` and still shows the full address as text. This line supersedes "no Link in bio"
  of 2026-12-01 for the new copy only; the bio of the account has to carry the link for it to be true.
- **Icons.** The heading (🏁 results, 📅 schedule), every game row (🏀 result, 🕗 tip-off time), every note (📝) and
  the link lines (🔗, 📲) start with an icon. The tag line does not.
- **Tags.** Instagram: at most 5 hashtags (`#NBA #MOSPORT #NBAResults|#NBASchedule`, then team hashtags) and the
  teams' accounts, in the caption itself. Threads: `#NBA #MOSPORT` and the teams' Threads accounts (Threads shows one
  topic per post; the readback accepts its "#" rewrite). X (manual draft): the three fixed hashtags, the teams' X
  accounts, team hashtags. Team tags come only from `scripts/nba-team-social-sources.json`. On a long slate the
  accounts, then the note lines, then the nicknames give way; games, scores and the link never do.
- **No pick.** The copy carries no pick, no ✅／❌ and no picks total: those belong to an official pick issued by the
  MOSPORT engine with its official settlement (Founder 2026-12-05), the engine issues none today (`NOT_ISSUED`), and
  Magazine's own `researchPrediction` is not used in its place; adding them back needs an A contract field first.
  The 📝 line of a result is the published quarter-score sentence only, printed when the published box adds up to
  the official final.
- **Live commit.** Before this copy is posted the publisher reads `public-release-manifest.json` from the live site
  and requires its `sourceCommit` to equal the checked-out commit (a short bounded wait, then refusal).
- **Refusals** fail the slot and open the usual alert; nothing is posted in the old wording instead:
  `EMOJI_RESULTS_SOURCE_COMMIT_MISMATCH`, `EMOJI_RESULTS_LIVE_MANIFEST_HTTP_<n>`,
  `EMOJI_RESULTS_CHECKOUT_COMMIT_UNKNOWN` (these three apply to both columns), `EMOJI_RESULTS_NEED_EVERY_CONFIRMED_FINAL`
  / `EMOJI_SCHEDULE_NEED_EVERY_SLATE_GAME` (the column does not cover exactly the source's games),
  `EMOJI_RESULTS_SINGLE_POST_LIMIT` / `EMOJI_SCHEDULE_SINGLE_POST_LIMIT`, `EMOJI_RESULTS_CORRECTION_REQUIRES_REVIEW`.

## Document

```json
{
  "schema": "mosport-media/daily-social@1",
  "lang": "en",
  "day": "2026-12-01",
  "dateBasis": "day = ET league day of the source daily report (leagueDay); each column states its own taipeiDate",
  "generatedAt": "2026-12-02T08:31:00.000Z",
  "source": { "kind": "daily-report", "path": "data/daily/2026-12-01.json", "sha256": "<64 hex>", "url": "https://www.mosport.app/data/daily/2026-12-01.json" },
  "posting": "Threads, Instagram and the manual X draft use each column text byte for byte",
  "columns": { "schedule": { ... }, "results": { ... } }
}
```

Every column object:

| Field | Meaning |
|---|---|
| `column` | `schedule` or `results` (must equal its key) |
| `title` | `Today's Games` / `Last Night's Results` (zh-TW history files: `今日賽程` / `昨日賽果`) |
| `marker` | `MOSPORT Today's Games · Taipei <taipeiDate>` / `MOSPORT Last Night's Results · ET <leagueDay>`; the first line of `text`; dedupe key. zh-TW history files: `MOSPORT 今日賽程 · 台北 <taipeiDate>` / `MOSPORT 昨日賽果 · 美東 <leagueDay>`. When a post is read back, a typographic apostrophe (’) in the title is read as the straight one |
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
| `facts_sha256` | sha256 of the facts the column states (results: game, teams, final scores; schedule: game, teams, tipoffs). The same value whichever source built the column; the publisher's version hash is `sha256([column, marker, text, facts_sha256])` |
| `image` | `{ url, file, sha256, width, height, format: "jpeg" }` — the Design D column card |
| `generatedAt` | ISO time of generation |
| `source` | `{ kind, path, sha256 }` of the exact daily JSON bytes, or `{ kind, slateDay, sha256 }` for a schedule-only file (see Sources) |

A column is **absent** when the source has no data for it (no finals → no `results`, no slate → no
`schedule`); with neither, no file is written. Nothing is filled with 0, a placeholder or a default.

## Text rules

- One `text` per column, recomputable from the source. What it is to the posts depends on the league day, and the
  file's own `posting` line says which applies:
  - **ET 2026-12-04 and earlier.** Threads, the Instagram caption and the manual X draft use `text` **byte for
    byte**. No per-platform truncation, extra wording or platform-only hashtags (`#NBA #MOSPORT` is part of the
    shared text). `posting` = `Threads, Instagram and the manual X draft use each column text byte for byte`.
  - **ET 2026-12-05 and later (new copy).** `text` is the plain-text baseline only. It is **not** the text that is
    sent: each platform is sent its own copy, built from the published data when the post goes out (see "New copy"
    above), so no single text of this file is "the post". The record of what a platform actually carries is that
    platform's publisher receipt: `textSha256` (sha256 of the text sent), `readbackTextSha256` (what the platform
    returned) and `readbackRewrite` (which characters the platform left out, when it did). The receipts are the
    publisher's own records; they are not in this repository and this file does not contain the sent texts.
    `posting` = the sentence in `POSTING_PLATFORM_COPY` (`scripts/daily-social-columns.js`).
  - **One exception, on record.** The file of ET 2026-12-05 was published before that sentence existed and still
    carries the earlier one, although its column was posted in the new copy. A published file is not rewritten, so
    the new sentence starts with the file of ET 2026-12-06 (`POSTING_STATEMENT_FROM`).
  - `posting` is a description. No gate recomputes or compares it; the gates keep checking `text`, the marker, the
    games and the facts against the source, exactly as before.
- 「今日賽程」 (`Today's Games`): marker, `ET Dec 2: 11 games (Official NBA schedule)`,
  `First tipoff Dec 3 08:00 Taipei time` (first tipoff, Taipei date and time),
  `Full schedule on the card (Taipei time, away left, home right)`, link, hashtags. No "tonight": the post
  goes out on the Taiwan morning of the ET evening games.
- 「昨日賽果」 (`Last Night's Results`): marker, `ET Dec 1: 8 finals (Official NBA results, cross-checked with ESPN)`,
  the first three finals in source order as score lines (`Pacers 124–107 Cavaliers`, away first),
  `5 more finals on the card` when there are more, link, hashtags. The card shows every final.
- Counts read `1 game` / `1 final` / `1 more final` in the singular. Dates in the text are month name and day (`Dec 2`).
- The longest possible text (15 finals, the six longest team names in the score lines, three-digit scores)
  is tested to stay within X's 280, also once the link auto-links.
- zh-TW history files used: marker, 「美東 M/D 共 N 場（NBA 官方賽程）」, 「台灣時間 M/D HH:MM 首場開打」, a pointer to
  the card; and for results the count with 官方 NBA 賽果，ESPN 交叉核對, score lines such as 「溜馬 124–107 騎士」
  and 「其餘 N 場比分見圖」.
- Facts only (teams, final scores, tipoffs, counts, link). `FORBIDDEN_TERMS` from `daily-social-d.js`
  applies. No picks, probabilities, analysis, highlights the source does not carry, or focus games.
- If a text would pass any limit the build fails (`X_TOO_LONG`, `THREADS_TOO_LONG`, `IG_TOO_LONG`); the
  generator never switches to shorter wording.

## Cards

Design D (`daily-social-d.js` `cardHtml`) rendered offline by `render-daily-social-d.js renderPage`
(local files only, font/overflow/clipping checks) with the public editorial team-identification registry.
1080×1350 JPEG (Instagram does not accept PNG). One card per column, in English: titled with the column
title (`Today's Games` / `Last Night's Results`), English team names beside the team code, tipoffs in Taipei time
(ET in brackets on the one-column layout), `Source: …` footer, and the characters' English handles as the
research board already names them (`@BallSecurity`, `@RecordNerd`). More than 8 rows switch to the compact
layout: still one row per game, with row height and type sized to the number of games so the rows fill the card
(2026-12-03; the earlier two-column layout had row-dependent column edges). The renderer refuses a card whose rows
do not share the same column edges and height (`LAYOUT_MISALIGNED`). Threads and Instagram attach the column card;
X attaches it manually.

**Team blocks on the results card** (Founder decision 2026-12-03 21:13 Asia/Taipei: 「輪換著用!!如果有節日可以特別」).

- One card, one style. Every team block of a results card is drawn the same way: `filled` (the block carries the
  team colour; text colour by contrast; the logo on a white disc) or `outline` (white block, team-colour outline).
  A mix is not a style. The renderer refuses a card whose blocks differ, or whose rows declare another style than
  the one drawn (`BLOCK_STYLE_MIXED`).
- The winner is marked in the score box: the winner's score bright, the other dimmed. The block does not carry it.
- The style follows the ET league day only (`blocksFor(leagueDay)` in `scripts/daily-social-d.js`): the two styles
  alternate day by day (2026-12-01 `filled`, 2026-12-02 `outline`, …), so a rerun of a day draws the same card.
- Holiday specials: `HOLIDAY_BLOCKS` maps an ET date to a style and overrides the rotation for that day. It is empty.
  A special look is added by registering its style in `BLOCK_STYLES` first; an unregistered style is refused.
- The schedule card has no filled or outlined team blocks; this rule does not change it.
- No colour bar on top of a game row, on either column card (Founder 2026-12-03 21:30). Team colour appears in the
  team blocks only.

## Producers and consumers

- Producer: `nba-daily-report.js --write` writes the columns in the same bot PR as the daily JSON
  (`writeReport` → `daily-social-columns.js writeSocial`). Every scheduled report run also calls
  `ensureScheduleSocial()` (`--ensure-schedule`, or `--schedule-only` when no report is written), see Sources. If the daily JSON is unchanged but the social
  file is missing, a manual report run adds only the social files (`SOCIAL_ADDED`).
- Public build: `build-public-release.js socialGate` ships a daily-report file only if its day is in the daily index and
  `checkAgainstSource()` passes against the exact daily bytes; a schedule-only file only if its day is **not** in the
  daily index and `checkAgainstSchedule()` passes against the repository's official schedule. In both cases it checks (schema, hash, texts the generator would
  produce), and each JPEG's hash and size match. Any other file in `site/data/social` stops the build.
- Publisher: `nba-daily-social.js --column schedule|results|all` (see `docs/ops/META-SOCIAL-SETUP.md`).
- Manual X: the CONTROL routine 「Mosport daily X post draft」 (see `docs/ops/X-SOCIAL-SETUP.md`).

## Later entry for MOSPORT-A focus content (not wired)

Focus games, analysis and postgame review come only from MOSPORT-A (Mosport-NBA #200 / #201) and only
after a separate decision. They would be a new column key with its own validator; `RESEARCH_PAGE_ENABLED`
in `daily-social-d.js` stays `false`, and `validateDocument()` refuses any column key other than
`schedule` and `results` until then.

## Sources: 「今日賽程」 does not depend on last night's results

| `source.kind` | When | Columns | `source` |
|---|---|---|---|
| `daily-report` | a daily report exists for the ET day `day` | `results` and/or `schedule` | `path`, `sha256` of the daily JSON bytes, `url` |
| `official-schedule` | no daily report for `day` (no finals last night, or the report is not out yet) | `schedule` only | `slateDay` (= `day` + 1), `sha256` = the schedule column's `facts_sha256` |

- Every scheduled report run (16:30 / 16:57 Taipei) makes sure the file for today's ET slate has a schedule column:
  from the daily JSON if one exists for that day, otherwise from the verified official schedule
  (`nba-daily-report.js tonightSlate`: season catalog + saved schedule observations). No game on the schedule → no file.
- When the daily report for that day is published later, the file is rebuilt from it (both columns). The schedule
  column keeps the same marker, text and `facts_sha256`, so it is not a new version and is not posted twice.
- A schedule-only file never carries 「昨日賽果」; the validator refuses it.
- The 06:15 and 06:40 slots pick their file with `daily-social-columns.js scheduled-schedule-day`: the file whose schedule column
  covers today's ET slate. It does not read the daily report index. No game that ET day → skip (normal). Games on the
  schedule but no such file → `SCHEDULE_FILE_MISSING`, the job fails and the alert opens.
  A slot that is `TOO_LATE_SLOT` (above) is skipped before this selection, so a run GitHub starts on the following
  afternoon does not look for the next Taipei day's column and does not report it missing.

## Versions, corrections and what counts as delivered

- A column **version** = marker + text + facts (`columnContentHash`). The first post of a version is the plain `text`.
- **Corrections are explicit.** Only the operator's `correction=true` publishes over an earlier post. A receipt for
  another version (the facts changed) never corrects by itself: it is reported as `OLD_POST_FOUND_VERSION_UNCONFIRMED`
  (`detail: RECEIPT_IS_ANOTHER_VERSION`), nothing is posted and the run fails.
- **One text per version, across runs.** The correction text is `Correction [<16 hex of the version hash>] · ` + text
  (or the short fallback when that would pass X's limit). Once a platform carries this version, its form (plain or
  correction) is the form: a later run that fills a gap on the other platform sends that very text, and the manual
  X draft in the run output is that text too. With nothing delivered yet, the form is a correction only when
  `correction=true` makes a platform correct in that run.
- **Delivered means read back.** After a post is accepted, the job reads it back including its text (Threads `text`,
  Instagram `caption`) and compares the whole text with the version it sent. Only a match is delivered and gets
  `textSha256` / `readbackTextSha256`. Another text → `PUBLISHED_TEXT_MISMATCH` (`POST_READBACK_TEXT_MISMATCH`, with
  `expectedTextSha256` and `readbackTextSha256`); no text in the readback → `PUBLISHED_TEXT_UNCONFIRMED`
  (`POST_READBACK_TEXT_MISSING`). In both cases the post id is kept (receipt stays `readbackPending`), the platform is
  not delivered, the run fails, and a rerun reads again and never posts again.
- **Threads hashtag rewrite (Founder decision 2026-12-03).** Threads turns a hashtag into a topic tag and returns
  the text without that `#` (sent `#NBA #MOSPORT`, read back `NBA #MOSPORT`). For Threads only, a readback that
  equals the sent text except for the missing `#` of one or more hashtags is this version: delivered, with
  `readbackRewrite: { rule: "THREADS_HASHTAG_TO_TOPIC_TAG", removedHashAt: [...] }` on the receipt, `textSha256` =
  the sent text and `readbackTextSha256` = what Threads returned. Any other difference is still a mismatch.
- **Instagram mention readback (2026-12-06).** The Graph API returns a caption without the `@` of its mentions,
  while the post itself shows them (sent `🔗 Link in bio → @mosport.app … @memgrizz @trailblazers`, read back
  `… mosport.app … memgrizz trailblazers`; the sent caption minus exactly those three `@` has the sha256 the run
  recorded for the readback). For Instagram only, a readback that equals the sent caption except for the missing
  `@` of one or more mentions is this version: delivered, with
  `readbackRewrite: { rule: "INSTAGRAM_MENTION_WITHOUT_AT", removedAtAt: [...] }` on the receipt, `textSha256` = the
  sent caption and `readbackTextSha256` = what Instagram returned. A mention is an `@` at the start or after
  whitespace, directly followed by a letter, digit, underscore or dot; an `@` between spaces, inside a word, or a
  changed account name is still a mismatch, and so is every other difference. The same comparison decides whether
  a live post found without a receipt is this version, so such a post is never sent a second time.
  Each rule belongs to its platform: Threads may not drop an `@`, Instagram may not drop a `#`. X is compared exactly.
- Evidence: `columns.<column>.version.sentSha256` lists the sha256 of the text each platform actually carries for
  this version (confirmed by readback, or the matched live post), and `identicalOnPlatforms` says they are one value equal
  to the X draft's sha256. Platforms that already carry different texts for one version are reported as
  `PLATFORM_TEXT_DIVERGED` (run fails, nothing more is posted).
- A platform has this version only if a receipt holds this version hash or a live post's **whole** text equals this
  version's plain text or its correction text (a matching marker or correction prefix is not enough). An older post with the same marker but another text is reported as `OLD_POST_FOUND_VERSION_UNCONFIRMED`:
  nothing is posted, no delivery receipt is written, and the run fails so someone looks. Publishing over it needs the
  explicit `correction=true` dispatch.
- Threads and Instagram are both required (`REQUIRED_PLATFORMS`). A platform without credentials
  (`REQUIRED_PLATFORM_NOT_CONFIGURED`), an account that fails verification (`CREDENTIAL_ACCOUNT_MISMATCH` /
  `CREDENTIAL_ACCOUNT_UNVERIFIED`: that platform alone is closed, nothing is read from or posted to it), a failed
  post or an unconfirmed old post makes the run
  `SOCIAL_PARTIAL_OR_FAILED` (`partial: true` when the other platform delivered). The delivered platform keeps its
  receipt; a rerun only posts where the version is missing. One platform never waits for the other.

## Readback evidence (2026-12-03, issue #124)

- A readback result carries `rawReadbackSha256` (the platform's bytes) and `canonicalReadbackSha256` (after the only
  canonical form: NFC, CRLF → LF, outer whitespace; `readbackTextSha256` is the same value under its earlier name).
- On a mismatch it also carries `readbackDiff`: `kind` (`TRUNCATED`, `MISSING`, `EXTRA`, `CHANGED`), the code point
  `index`, `line` / `column`, both lengths and the code points involved. This is evidence only. Every kind is a
  mismatch; the post stays `readbackPending`, is never reposted, and the other platform's delivery is untouched.
- One platform-specific rewrite is accepted, for Threads only (Founder decision 2026-12-03 18:42 Asia/Taipei,
  superseding the earlier "no rewriting" rule for this case): Threads returned the 2026-12-03 「今日賽程」 and
  「昨日賽果」 texts with the first hashtag's `#` removed (`#NBA #MOSPORT` → `NBA #MOSPORT`, one `MISSING` U+0023).
  See "Threads hashtag rewrite" above. No other platform rewriting is accepted, on any platform.

## Slots and the 07:00 monitor

- 「今日賽程」 has two posting slots, primary 06:15 and backup 06:40 Taipei. They are the same task (same file, same
  version hash, same alert key). The backup posts only where a required platform has no confirmed delivery: receipts,
  the platform timeline (whole-text match) and `readbackPending` keep it from posting twice. Posting and writing
  runs share one `concurrency` group, so the two slots are never in flight together. The read-only 07:00 monitor has
  its own group: GitHub keeps only one waiting run per group, and the monitor must not take the waiting backup's place.
- 07:00 Taipei: `nba-daily-social.js --monitor` (in `slot_check`) checks that this task's column has a receipt for
  this version, confirmed by readback, on Threads and Instagram. No game on the official schedule → skipped. Anything
  else (no receipt, text unconfirmed, receipt for another version, receipts unavailable, no file) is reported under
  the task's alert key. It reads the receipts cache, the run history and checked-out files, and never posts.
