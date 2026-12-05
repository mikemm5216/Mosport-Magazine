# Content-chain status

See [daily operations and reader acceptance](DAILY-OPERATIONS.md) for automatic publication and the daily public readback.

## Final Founder order

For each game, DATA archives and MEDIA collects the real inputs, recording the
NBA game ID, sources, observation times, and the input version handed to World.
World completes its analysis and records the input version, result version, and
completion time. Each desk reads that same result, combines it with its own
feature, and locks its published prediction before tipoff. A desk may agree or
disagree with World and cites the judgment and feature that support its pick.
The MOSPORT main article and the three desk articles publish together with one
shared publication record. [Final Founder decision][final-order]

When World has no output, the desks may prepare materials. Independent
research continues under its existing rules. Preserve each independent pick's
original value, source, label, and lock time. The World-informed published
prediction has its own record. Neither record may be backfilled. Preserve late
locks as filed.

### Historical v1 article slots

The 0274 pilot and its archived articles use the following bindings. New private
research uses the per-game assignments under Internal candidate readback.

| Article slot | Desk | Independent research |
| --- | --- | --- |
| `mosport.main` | MOSPORT main article | |
| `desk.season-record` | Record Desk 戰績觀察室 | `season-record@1`, `SEASON_WIN_RATIO` |
| `desk.turnovers` | Turnover Desk 球權保管室 | v1, `turnovers` |
| `desk.second-chance` | Second-Chance Desk 二波編輯台 | v1, `pointsSecondChance` |

The desk IDs match `deskReviewKeys` in [pregame-edition.js][edition].
The public season-record lock comes from `pregame.researchPrediction`. The two
explorations are filed after INITIAL and before tipoff. The tool can inspect
existing `<game ID>/initial.json` and `<game ID>/exploration.json` owner-edition
export files within the selected root. Without local evidence those desk rows
show `NOT_IN_REPO` and their private lock status remains unknown. Other research
states are `LOCKED`, `ABSTAINED`, and `NOT_LOCKED`. See [#29][pr29], [#30][pr30],
[#31][pr31], and the [NBA exploration implementation][exploration].

## Run

```sh
node scripts/content-chain-status.js 2026-11-30
node scripts/content-chain-status.js 2026-11-30 --json --root /path/to/Mosport-Magazine
```

Dates are Eastern Time. The report prefers schedule tipoff and falls back to the
analysis record's tipoff. `NOT_ON_MAIN` means the A→B transport receipt is absent
in the inspected checkout. `UNKNOWN` means there is no recorded World state.
A saved receipt records transport. World input and result versions come from
explicit fields in the candidate record.

In the JSON, each desk under `researchDesks` has `independentResearch` and
`publishedPrediction`. The published record reports the World result reference,
World completion time, feature, basis pointer, optional team pick, lock time,
and tipoff cutoff.

| Published desk state | Meaning |
| --- | --- |
| `MATERIALS_ONLY` | World has no issued result. |
| `AWAITING_DESK_LOCK` | World issued a result and a complete desk lock has yet to be recorded. |
| `LOCKED` | The desk recorded its feature and basis pointer, referenced the issued result, and locked at or after World completion and before tipoff. |
| `LATE` | The desk referenced the issued result and locked at or after tipoff. The timestamp remains visible. |
| `INVALID_WORLD_REF` | The lock references a different or missing result version, lacks a valid World completion time, or predates completion. |

| Article set | Meaning |
| --- | --- |
| `PENDING_ANALYSIS` | World has yet to issue a recorded result. |
| `WORLD_DONE_ARTICLES_MISSING` | World issued a result and the set still lacks a required article, lock, or shared publication record. |
| `COMPLETE` | All three World-informed locks are valid, all four articles reference that result, and one publication record covers all four after preparation and locking. |
| `ORDER_VIOLATION` | An article or publication precedes a recorded prerequisite, or a published desk lock is late or has an invalid World reference. |

Article slots report `READY`, `NOT_WORLD_BOUND`, `PENDING_ANALYSIS`,
`MISSING_ARTICLE`, or `ORDER_VIOLATION`. For inspection, the CLI looks for
`worldVersion` and `publishRecordId` on each article, the desk article's
`publishedPrediction` object, and one pregame `publishRecord` with `id` and
`publishedAt`. These fields currently exist only in test fixtures. The public
editorial schema is unchanged. `publishedTogether` records whether all four
articles reference the shared record. Research editorials and `TEMPLATE_V1`
records never count toward the article set.

The CLI reports status only. Every valid status exits 0. Usage and input-read
errors exit nonzero. This work changes neither publication eligibility nor
production operation. A Roadmap sync is a separate proposal for Michael.

[final-order]: https://github.com/mikemm5216/Mosport-NBA/issues/170#issuecomment-7281502573
[edition]: ../../site/js/data/pregame-edition.js
[pr29]: https://github.com/mikemm5216/Mosport-Magazine/pull/29
[pr30]: https://github.com/mikemm5216/Mosport-Magazine/pull/30
[pr31]: https://github.com/mikemm5216/Mosport-Magazine/pull/31
[exploration]: https://github.com/mikemm5216/Mosport-NBA/blob/a76df4fbc27bd1682e14fa289ad0fedbb673c1f2/src/serving/exploration.ts

## Internal candidate readback

The private CLI takes a canonical A result and its separately supplied result
digest. It verifies the existing same-game A handoff, and keeps the result
and model versions on each readback. Use an output path outside the checkout.

```sh
node scripts/desk-world-readback.js --world /private/world-candidate-result.json \
  --result-digest "$WORLD_RESULT_DIGEST" --initial "$INITIAL" --initial-digest "$INITIAL_DIGEST" \
  --exploration "$EXPLORATION" --exploration-digest "$EXPLORATION_DIGEST" \
  --output /private/desk-world-readback.json
node scripts/content-chain-status.js 2026-11-30 \
  --private-readback /private/desk-world-readback.json --json
```

New readbacks require the same-game NBA exploration v2 and its independent
digest. Each of the three seats uses the feature, comparison direction,
formula version and hypothesis in that filing. Changing the next game's
assignment leaves older receipts verifiable. A tied comparison or a missing
value records an abstention. The private readback records whether each
available pick agrees with the same pinned World direction. The status reader
also accepts historical v1 readbacks. Official settlement is owned by NBA.
