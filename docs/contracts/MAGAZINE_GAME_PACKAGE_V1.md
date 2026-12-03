# Magazine game package intake and four articles, v1

Status: Draft (PR #127). Owner: Magazine. Code: `scripts/magazine-game-package.js`,
`scripts/magazine-four-articles.js`. Tests: `tests/unit/magazine-game-package.test.js`.

## Division of work

Founder decision 2026-12-03 20:01 Asia/Taipei, recorded on
[Mosport-NBA #200](https://github.com/mikemm5216/Mosport-NBA/issues/200#issuecomment-7378051418):

- **MOSPORT** collects official data and runs it through the causal chain, PMV / TMV and World Engine, then hands
  Magazine traceable same-game data: the focus games, the official MOSPORT pick and World data version, each
  seat's feature, values, sources and pick, the official final, and the settlement (HIT / MISS / ABSTAIN) or a
  missing status.
- **Magazine** writes the MOSPORT overall article and the desk articles, before the game (analysis) and after it
  (review), from that one delivery. The text and its version belong to Magazine. Magazine does not fetch data,
  calculate, or fill in a pick. An item MOSPORT has not delivered is listed as missing.
- **Media and the homepage** consume Magazine's articles through the existing publication path.

This replaces the earlier wording in which the upstream wrote the article body (`mosport-a/postgame-review@1`
`body`). `scripts/a-editorial-handoff.js` still validates that older file shape; the single-game review post
built on its `body` is to be moved onto the articles below (not done in this revision).

## `mosport-media/game-package@1`

One view per game, built by `assemble()` from what MOSPORT has delivered. Every item is MOSPORT's value or an
entry in `missing: [{ item, reason }]`.

| Item | Source read today | When it is missing |
|---|---|---|
| Game, tipoff, lock and filing times | `mosport-a/research-display@1`, validated by `site/js/data/research-display.js` and matched to the digest pinned from MOSPORT's delivery record | The package is refused as a whole (`RESEARCH_*`) |
| Seats: `featureId`, `awayValue`, `homeValue`, `unit`, `pick`, `sources` | the same file, eligible rows only | `desk.<seat>` with MOSPORT's own reason (`TIED`, `UNVERIFIED_DISPLAY_UNIT`, …) |
| World data version | `mosport-a/handoff-projection@1` (`aPackage.schema`, `aPackage.revision`, `projectionSha256`), same game only | `world`: `NO_PROJECTION_ON_FILE` or `PROJECTION_INVALID` |
| Official MOSPORT pick | **no MOSPORT format yet** | `world.pick`: MOSPORT's `missingReason` when World is `NOT_ISSUED`; otherwise `NO_MOSPORT_FORMAT_FOR_ISSUED_PICK` |
| Official final | the verified `mosport-b/game-result@1` on file (`FINAL`, same game) | `result`: `NO_OFFICIAL_RESULT_ON_FILE` or `OFFICIAL_RESULT_INVALID` |
| Settlement, overall and per seat | **no MOSPORT format yet** | `settlement.overall`, `settlement.desk.<seat>`: `NO_MOSPORT_SETTLEMENT_RECORD` |

Rules:

- A seat pick is delivered as `HOME` / `AWAY`; the view names the team. Nothing else is transformed.
- A pick and a final score on file are never compared. No winner, margin or HIT / MISS is derived.
- Anything passed as `settlement` is refused (`SETTLEMENT_FORMAT_UNKNOWN`) until MOSPORT publishes that format.
- A `PREVIEW_ONLY` research file is accepted only with `preview: true` (local preview, partial acceptance). It is
  never turned into a public file.

### What MOSPORT still needs to publish

1. The official pick of an issued World result, with its version.
2. A settlement record per game: overall and per seat, HIT / MISS / ABSTAIN, bound to the pregame ticket.
3. Display units for the turnover and second-chance features (today only `WIN_LOSS_RECORD` exists).

Field names are MOSPORT's to define. When they exist, this intake reads them; until then the items stay missing.

## `mosport-media/four-articles@1`

`write(package, 'pregame' | 'postgame')` returns one article per voice: `mosport.main`, then one per delivered
seat. Template version: `magazine-fixed-sentences@1`.

- **Fixed sentences.** Each sentence is `{ id, en, zh, bindings }`; `bindings` lists the package fields that fill
  it. Every number in a sentence is one of its bound values (tested). No AI, no schedule.
  This writing method is recorded as Elon's proposal, pending the Founder's decision.
- **Desk names follow the delivered feature**: `SEASON_WIN_RATIO` → Record Desk 戰績觀察室, `chart.turnovers` →
  Turnover Desk 球權保管室, `chart.pointsSecondChance` → Second-Chance Desk 二波編輯台. A feature without a
  Magazine desk is `MISSING` (`NO_MAGAZINE_DESK_FOR_FEATURE`); it is not named here.
- **States.** `WRITTEN`; `PARTIAL` (written, with a `missing` list, e.g. a review without settlement);
  `MISSING` (no sentence at all).
- The overall article exists only with an official pick. A review quotes the official final and MOSPORT's
  settlement; without the settlement it says nothing about the outcome of the pick.
- The wording check of the social cards (`forbiddenHits`) applies to every sentence.

## Acceptance wording

- `0022600274`: **DEMO**, not published. `tests/fixtures/magazine/demo-package-0022600274.json` is synthetic and
  labelled; it shows the flow with a pick and a settlement that MOSPORT's formats cannot deliver yet.
- `0022600319`: **real, partial**. The research delivery on file is `PREVIEW_ONLY`; seat 1 is written, seats 2 and
  3, the overall article and every settlement are missing.
- First complete acceptance needs one game with one World version: the delivery record, Magazine's four articles,
  and homepage / publication evidence, with a receipt per platform that posted.

## Not in this revision

No reader page, homepage, social post or workflow reads these two modules yet. Nothing is published by them.
