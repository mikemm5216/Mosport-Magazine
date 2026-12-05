# Single-game social posts — `mosport-media/focus-social@1`

本任務須遵守 Issue #170 的 Capacity / Boundary / Level 規則與 Beta-0 範圍。

Founder basis: Mosport-NBA #200 (2026-12-02 decision) and Magazine #35 comment 7333067200: besides the two fixed
daily columns, a focus game may be posted on its own. A pregame post may go out as soon as a publishable A draft
has arrived and has been checked, before tipoff; at T−15 the post is updated only when the eligible analysis
materially changed; after the verified final, a single-game review may go out once it has been checked against the
pregame edition that was actually published. **Analysis and review come only from MOSPORT-A. B computes nothing.**

A contract: Mosport-NBA #201, `docs/contracts/A-EDITORIAL-HANDOFF.md` (main `61376805`).
Generator: `scripts/focus-social.js`. A-file checks: `scripts/a-editorial-handoff.js`.
Publisher: `scripts/nba-daily-social.js --focus`. Build gate: `build-public-release.js focusSocialGate`.
Tests: `tests/unit/focus-social.test.js`. The two daily columns are unchanged (`DAILY_SOCIAL_V1.md`).

## Status (2026-12-03)

- A has delivered **no** `focus.json`, **no** `postgame-review.json` and **no** `PUBLIC` research-display. The only real
  research-display delivery (`0022600319`) is `PREVIEW_ONLY`. `site/data/focus-social-allowlist.json` is empty and
  `site/data/social/focus/` does not exist: **nothing can be posted yet**, which is what the A contract requires.
- The tests use synthetic A files, labelled as such in the test file. They are not deliveries.
- No workflow is changed and no schedule is added. Posting is a manual command (below).

## Sources

| Post | A file (read-only) | Also needed |
|---|---|---|
| `pregame` "Focus Game" | `data/a-handoff/<ET date>/<nbaGameId>/research-display.json` (`mosport-a/research-display@1`) | released schedule game; approval entry |
| `review` "Game Review" | `data/a-handoff/<ET date>/<nbaGameId>/postgame-review.json` (`mosport-a/postgame-review@1`) | released schedule game; B's verified official final (`site/data/results/<id>.json`); approval entry |

- `<ET date>` is the ET league date of the tipoff (A's directory key).
- `data/a-handoff/<ET date>/focus.json` (`mosport-a/focus@1`) is read when it exists: it must pass A's schema rules
  (shape, distinct games, selection order, chronology, `focusSha256`), otherwise the post is blocked (`FOCUS_INVALID`).
  The generator reports whether the game is on the locked list. A game does **not** have to be on the list: the A
  contract evaluates a standalone game on its own issuance, also when the daily focus file is absent. A single-game
  post never creates or changes the daily selection.
- Never read: Magazine's `public-analysis@1` files, `researchPrediction`, decisive quarter, biggest lead, differentials.

### Approval entries (human approval cannot be bypassed)

`site/data/focus-social-allowlist.json`, schema `mosport-b/focus-social-allowlist@1`. One entry per game and kind:

```json
{
  "nbaGameId": "0022600319", "date": "2026-12-01", "kind": "pregame",
  "sha256": "<canonical sha256 of A's file, from A's separately reviewed delivery record>",
  "aCommit": "<40 hex>",
  "approval": { "by": "<who checked game, numbers and byline>", "at": "<ISO>", "ref": "https://github.com/mikemm5216/..." }
}
```

A `review` entry whose A file says `analysis.status = "A_ISSUED"` must also carry the publication match the A contract
asks for ("Match the pregame edition readers received"):

```json
"pregamePublication": {
  "projectionDigest": "<the research-display digest that was public before tipoff>",
  "posts": [ { "platform": "threads", "permalink": "https://...", "publishedAt": "<ISO, before tipoff>" } ]
}
```

`projectionDigest` must equal the review's `analysis.projectionDigest`, and every listed post must be before tipoff.
Without it the review is blocked (`REVIEW_PUBLICATION_UNPROVEN`): pick review stays private pending proof of
publication. A fact-only review (`analysis.status = "UNAVAILABLE"`) carries no `pregamePublication`.
The allowlist and A's files are never copied into the public build.

## When a post can be made

| | Pregame | Review |
|---|---|---|
| A file | canonical JSON + newline; digest = the approval's `sha256` | the same |
| A state | `analysisState COMPLETE`, `publicationEligibility PUBLIC`, filed before T−15, at least one desk A marks as shown | passes A's schema rules; same game, ET date and tipoff; drafted before generation |
| Game | equals the released schedule (id, teams, tipoff; no alias conversion) | the same |
| Time | generated **before tipoff**; the publisher refuses at or after tipoff | B's result for the game is `FINAL` and verified |
| Approval | entry exists, approved before generation | the same (+ `pregamePublication` for `A_ISSUED`) |

`PREVIEW_ONLY`, an incomplete analysis, a missing file, a digest that is not the approved one, or a shown desk this
generator has no wording for: the post is blocked. There is no fallback text and nothing is filled in.

## Text (English, one shared text)

`lang: "en"` (Founder L2, NBA #170 comment 7250825504). Threads, the Instagram caption and the manual X draft use
`post.text` byte for byte, as for the daily columns. X ≤ 280 weighted (also once the link auto-links), Threads ≤ 500,
Instagram ≤ 2200; `FORBIDDEN_TERMS` of `daily-social-d.js` apply. A text that passes a limit **blocks**
(`X_TOO_LONG`, …); it is never shortened or reworded.

Pregame:

```
MOSPORT Focus Game · IND at CLE · ET 2026-12-01
Pacers at Cavaliers, tipoff Dec 2 08:00 Taipei time
@RecordNerd picks Cavaliers. Season record: Pacers 6–14, Cavaliers 9–11
www.mosport.app
#NBA #MOSPORT
```

- One line per desk A marks as shown, in seat order, signed by the desk's handle as the research board names it.
  A has published one display unit (`WIN_LOSS_RECORD`) and one shown feature (`SEASON_WIN_RATIO` → `@RecordNerd`,
  "Season record"). Any other shown feature blocks (`DESK_NOT_SUPPORTED`) until its wording is approved.
- The pick and both values are A's fields, printed. Withheld desks and their reasons never appear.
- **No "Mosport picks …" line.** World's official pick has no publicly issued form B can verify today
  (`world-analysis-package@1` can only be `NOT_ISSUED`), and B never writes one.

Review:

```
MOSPORT Game Review · IND at CLE · ET 2026-12-01
Final: Pacers 124–107 Cavaliers
<A's body, exactly as written>
www.mosport.app
#NBA #MOSPORT
```

- The final line is B's verified official result, away first. A's `body` is posted as written: it must have no outer
  whitespace (`REVIEW_BODY_WHITESPACE`), no CJK text (`REVIEW_BODY_NOT_ENGLISH`; B does not translate) and no post marker.
- With the marker, final line, link and hashtags, about 150 to 160 X-weighted characters remain (depending on the team names) for A's body. A longer body
  blocks; whether reviews should be allowed a longer Threads/Instagram text than the X draft is a Founder decision.

## Document

`site/data/social/focus/<nbaGameId>-<kind>.json` and `…-<kind>.jpg`; public under `https://www.mosport.app/data/social/focus/`.

```json
{
  "schema": "mosport-media/focus-social@1", "lang": "en", "kind": "pregame",
  "nbaGameId": "0022600319", "leagueDate": "2026-12-01", "away": "IND", "home": "CLE", "tipoff": "2026-12-02T00:00:00.000Z",
  "generatedAt": "<ISO>",
  "source": { "kind": "a-research-display", "path": "data/a-handoff/2026-12-01/0022600319/research-display.json", "sha256": "<64 hex>" },
  "posting": "Threads, Instagram and the manual X draft use the post text byte for byte",
  "post": { "column": "focus-pregame-0022600319", "title": "Focus Game", "marker": "…", "leagueDay": "2026-12-01", "taipeiDate": "2026-12-02",
            "postBefore": "2026-12-02T00:00:00.000Z", "text": "…", "link": "www.mosport.app", "x_weighted_length": 0, "…": "…",
            "games": ["0022600319"], "facts_sha256": "<64 hex>", "image": { "…": "…" }, "generatedAt": "<ISO>", "source": { "…": "…" } }
}
```

- `post` has the fields of a daily column entry, so the publisher handles it with the same code.
- `post.postBefore` (pregame only) is the tipoff. A review has none.
- `facts_sha256` covers the game, teams, tipoff (pregame) or final score (review) **and A's file digest**.
- Approval names, lock and filing times, `focusSha256` and withheld-desk reasons are not in the public file.
- Card: the existing Design D single-row layouts (schedule row for pregame, result card for review), English,
  1080×1350 JPEG. No new card design is introduced here.

## Versions, T−15, dedupe and readback

All of this is the daily columns' publisher logic, unchanged (`DAILY_SOCIAL_V1.md` → "Versions, corrections and what
counts as delivered", "Readback evidence"):

- A **version** = marker + text + facts. Because the facts include A's file digest, the same A edition is the same
  version and a new A edition is a new version, even when the visible text is equal.
- **First publication**: plain `text`, only before tipoff (`GAME_ALREADY_STARTED` otherwise; the run fails).
- **T−15**: run the same command again. Same edition → `ALREADY_POSTED` (receipt, or a whole-text match on the
  platform timeline); nothing is posted. A new approved edition → `OLD_POST_FOUND_VERSION_UNCONFIRMED`, nothing is
  posted and the run fails; only the operator's explicit `--correction` publishes it, as
  `Correction [<16 hex>] · ` + text. The original post is not edited (the publisher has no edit call); whether a
  reply under the original post is wanted instead is a Founder decision.
- **Delivered means read back**: the whole text is read back and compared; a mismatch stays `readbackPending`, is
  never reposted, and fails the run. Threads and Instagram are both required. X stays a manual draft with the same text.
- Receipts: bucket = ET league date, key = `<platform>:<account id>:focus-<kind>-<nbaGameId>`. Markers of single-game
  posts and of the daily columns never match each other.
- The Threads behaviour of dropping the first `#` (`DAILY_SOCIAL_V1.md`) applies here as well and is still open.

## Operator steps (manual; nothing is scheduled)

1. A's file is in `data/a-handoff/<ET date>/<nbaGameId>/`; media checks game, numbers and byline against A's delivery
   record and adds the approval entry (PR).
2. `node scripts/focus-social.js --kind pregame|review --game <id> --out <dir>` to preview, `--write` to write
   `site/data/social/focus/` (same PR). Review and merge as for any public content; the public build re-checks every file.
3. Once that revision is live: `node scripts/nba-daily-social.js --focus pregame|review --game <id> --dry-run`
   (checkout only, no secret, no network), then the same command with
   `--social-sha <sha256 of the checked-out post file>` and the Meta credentials to post. The sha is required: the
   public file cannot be re-checked against A's file, so it must be exactly the reviewed revision.
4. Record each platform's permalink and time (Magazine #35). They are needed as `pregamePublication` for an
   `A_ISSUED` review.

Wiring step 3 into `nba-daily-report.yml` (a `workflow_dispatch` input, or a schedule) is not part of this change.

## Build gate

`focusSocialGate` ships a post file and its card only when the approval entry exists, A's file is canonical with the
approved digest, the game equals the released schedule, a review's final is that build's verified result, the stored
text, marker and facts are exactly what the generator produces for the document's own `generatedAt`, and the JPEG's
hash and size match. Any other file in `site/data/social/focus`, or a file that fails, stops the build.
