# Magazine game package intake, four articles and local preview, v1

本任務須遵守 Issue #170 的 Capacity / Boundary / Level 規則與 Beta-0 範圍。

Status: Draft (PR #127, ALLOW-4: Founder 2026-12-04 22:15,
[Mosport-NBA #200](https://github.com/mikemm5216/Mosport-NBA/issues/200#issuecomment-7414081071)). Owner: Magazine.
Code: `scripts/magazine-game-package.js`, `scripts/magazine-four-articles.js`, `scripts/magazine-preview.js`,
`site/js/data/research-display.js`. Tests: `tests/unit/magazine-game-package.test.js`,
`tests/unit/research-display.test.js`.

**Nothing in this revision is public.** No reader page, homepage, social post or workflow reads these modules. A
`PREVIEW_ONLY` display is accepted only by the local preview command below.

## Division of work

Founder decision 2026-12-03 20:01 Asia/Taipei, recorded on
[Mosport-NBA #200](https://github.com/mikemm5216/Mosport-NBA/issues/200#issuecomment-7378051418):

- **MOSPORT** hands Magazine traceable same-game data: the official MOSPORT pick and World data version, each
  seat's feature, values, sources and pick, the official final, and the settlement (HIT / MISS / ABSTAIN) or a
  missing status.
- **Magazine** writes the MOSPORT overall article and the desk articles, before the game (analysis) and after it
  (review), from that one delivery. The text and its version belong to Magazine. Magazine does not fetch data,
  calculate, or fill in a pick. An item MOSPORT has not delivered is listed as missing.

## Input: MOSPORT's two per-game records

Contract: Mosport-NBA `docs/contracts/A-EDITORIAL-HANDOFF.md` (merged by Mosport-NBA #207, producer #208).

| Record | Schema | Kept at |
|---|---|---|
| Pregame | `mosport-a/pregame-data@1` | Mosport-NBA (private), branch `a-handoff-records`, `records/<ET date>/<nbaGameId>/pregame-data.json` |
| Postgame | `mosport-a/postgame-data@1` | same directory, `postgame-data.json` |

**The records are not in this repository and are not pushed to it.** Mosport-NBA is private and this repository is
public; Control decided on Mosport-NBA #210 (2026-12-04) that MOSPORT's box runner pushes nothing here. This
revision therefore reads the two files only from local paths that a person with access to Mosport-NBA passes to
the preview command, and writes its output under the untracked `artifacts/`. How a build or a workflow of this
public repository may read them under access control is not decided and not built. This intake reads no other
file: the earlier inputs (`research-display.json` on its own, `handoff-projection@1`, Magazine's
`mosport-b/game-result@1`) are no longer read here.

## `mosport-media/game-package@1`

`assemble({ pregame, postgame?, preview?, now })` returns one view per game or refuses the input as a whole.

Checked before anything is used:

- the exact field set of each record (a record with any other key, such as article text, is refused);
- each record's own digest: `dataSha256` equals the SHA-256 of its canonical JSON without that field;
- pregame chronology (`pregame.savedAt` ≤ `producedAt` < `tipoffAt`), and the game's Eastern league date;
- the research display under `analysis.display`: `site/js/data/research-display.js` rules, this game's identity,
  and its digest equal to `analysis.projectionDigest`;
- `missing` lists exactly what the record lacks;
- the postgame record settles **this** pregame record: same game and tipoff, `settlement.pregame.dataSha256`
  equal to the pregame digest, and every row's seat, feature, formula version and pick equal to the pregame desk.

Not done here: **a pick and a score are never compared.** `HIT` / `MISS` / `ABSTAIN` is read from MOSPORT's
settlement as delivered.

| View item | From | When it is missing |
|---|---|---|
| Game, tipoff, pregame digest | pregame record | refused as a whole |
| World data version | `world.revision` | never: the record always carries it |
| Official MOSPORT pick | `official` when `ISSUED` | `official.pick` with MOSPORT's reason (every game today: World is `NOT_ISSUED`) |
| Seats: feature, values, unit, precision, pick, sources | `analysis.display.desks`, eligible rows | `analysis.desk-<seat>` with MOSPORT's reason (`TIED`, `MISSING_VALUE`, …); `analysis.desks` when no display was filed |
| Official final | `postgame.result` | `result`: `NO_POSTGAME_DATA_DELIVERED` |
| Settlement, overall and per seat | `postgame.settlement` | `settlement`, `settlement.official`, `settlement.desk-<seat>` with MOSPORT's reason |

A seat pick is delivered as `HOME` / `AWAY`; the view names the team. Nothing else is transformed.

### Display units

`research-display.js` accepts the three units MOSPORT has published (Mosport-NBA #199 / #209):

| Unit | Feature | Value per side | Precision |
|---|---|---|---|
| `WIN_LOSS_RECORD` | `SEASON_WIN_RATIO` | `{ wins, losses }` | 0 |
| `PER_GAME_SEASON_AVERAGE` | a `chart.*` count | number (season per-game mean) | 1 |
| `SEASON_MADE_OVER_ATTEMPTED` | a `chart.*` percentage | fraction 0..1 (season makes / attempts) | 3 |

The two sides of a shown numeric seat always differ. Any other unit, precision or value type is refused. The
public build still accepts only a `PUBLIC` display with an approval entry; this revision changes neither.

## `mosport-media/four-articles@1`

`write(package, 'pregame' | 'postgame')` returns one article per voice: `mosport.main`, then one per seat.
Template version: `magazine-fixed-sentences@2`.

- **Fixed sentences.** Each sentence is `{ id, en, zh, bindings }`; `bindings` lists the package fields that fill
  it. Every number in a sentence is one of its bound values (tested). No AI, no schedule.
  This writing method is recorded as Elon's proposal, pending the Founder's decision.
- **A seat speaks as the channel and with the label the reader page already uses** for its feature
  (`site/js/pages/research-board.js` `FEATURES` / `CHANNELS`). This file introduces no on-screen name. A feature
  without an approved card there is `MISSING` (`NO_APPROVED_CARD`): today `chart.points` and the three shooting
  percentages. New labels go to the Founder as a preview first.
- **Values.** A record is written as wins and losses; a per-game average at MOSPORT's one decimal. A shooting
  fraction has no sentence yet (`NO_TEMPLATE_FOR_UNIT`): MOSPORT's contract says readers see a percentage, the
  research page rule says no `%`. That is the Founder's call.
- **States.** `WRITTEN`; `PARTIAL` (written, with a `missing` list, e.g. a review before the postgame record);
  `MISSING` (no sentence at all).
- The overall article exists only with an official pick, so today every game has three desk articles at most and
  an overall article marked missing. A review quotes MOSPORT's final and MOSPORT's settlement.
- The wording check of the social cards (`forbiddenHits`) applies to every sentence. No `%`, win rate, probability
  or "abstain" wording is produced.

## Local preview and dry run

```
node scripts/magazine-preview.js --pregame <pregame-data.json> [--postgame <postgame-data.json>] \
     [--out <dir>] [--site --a-commit <the a= value in the a-handoff-records commit subject>]
```

Writes `package.json`, `articles-pregame.json`, `articles-postgame.json`, `preview.md` (zh-TW and English, every
missing item listed) and `social-dry-run.txt` (the English lines, each marked `DRY RUN — not published`) under
`artifacts/magazine-preview/<nbaGameId>/`, which is not tracked. `--site` also builds the existing local reader
preview (`build-public-release.js` `researchPreview`) with this game's research board, from a temporary handoff
directory and a temporary preview allowlist; that build refuses to run on Vercel or CI and `data/` is not touched.
The command posts nothing and writes nothing under `site/`.

## Acceptance wording

- `tests/fixtures/magazine/a-schema-example-0022609999/`: **schema example**. Written by MOSPORT's real producer
  from synthetic sources; not a real game, not a delivery, never published.
- `tests/fixtures/magazine/demo-package-0022600274.json`: **DEMO**, labelled; shows an official pick and its
  settlement, which MOSPORT cannot issue today.
- First real acceptance needs one real game: MOSPORT's two records from `a-handoff-records`, this preview run on them locally,
  and the Founder's view of the 430px preview. Publication is a separate decision (2b, D1, D2).

## Not in this revision

- No reader page, homepage or workflow change; no public build change.
- `scripts/focus-social.js` and `scripts/a-editorial-handoff.js` are unchanged: the single-game social post still
  expects the withdrawn `mosport-a/postgame-review@1` and a `PUBLIC` display, its allowlist is empty, and nothing
  can be posted. Moving it onto these articles belongs with publication (2b).
- No intake of a postgame record for a game without a pregame record. Scores keep their existing verified path.
- No access-controlled read of MOSPORT's private records by a build or workflow of this repository, and no real
  record committed here. A PREVIEW_ONLY record must not be committed to this public repository.
