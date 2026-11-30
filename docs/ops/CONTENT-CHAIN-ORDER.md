# Content-chain status

Michael specified the order for delivering one analysis-report set. MEDIA first
collects real game data and records the NBA game ID, sources, observation times,
and the input version handed to World. World reads that same version and records
its input version, result version, and completion time. MEDIA then prepares all
four articles against that result version. [Founder instruction][order]

This order applies only to arranging and delivering that set. Data collection and
each desk’s independent research lock proceed under their original rules, including
when World has no value. A desk pick may differ from World. Preserve the research
source, label, and lock time. Never re-attach a research record to World or cite
World as the source of a desk forecast. [Scope correction][correction]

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

| Article set | Meaning |
| --- | --- |
| `PENDING_ANALYSIS` | World has yet to issue a recorded result. |
| `WORLD_DONE_ARTICLES_MISSING` | World issued a result and one or more slots lack a matching, timely article. |
| `COMPLETE` | All four articles reference the same issued result and were prepared at or after World completion. |
| `ORDER_VIOLATION` | An article claims a World result before issuance or predates the recorded World completion. |

Each slot reports `READY`, `NOT_WORLD_BOUND`, `PENDING_ANALYSIS`,
`MISSING_ARTICLE`, or `ORDER_VIOLATION`. The CLI recognizes an explicit
per-article `worldVersion` for status inspection. The current public editorial
schema has no such field. Existing research editorials remain unbound and
`TEMPLATE_V1` records never count toward the article set.

The CLI only reads records. Every valid status exits 0. Usage and input-read
errors exit nonzero. This report has no authority over research locks or publication.

[order]: https://github.com/mikemm5216/Mosport-NBA/issues/170#issuecomment-7281141961
[correction]: https://github.com/mikemm5216/Mosport-NBA/issues/170#issuecomment-7281274514
[edition]: ../../site/js/data/pregame-edition.js
[pr29]: https://github.com/mikemm5216/Mosport-Magazine/pull/29
[pr30]: https://github.com/mikemm5216/Mosport-Magazine/pull/30
[pr31]: https://github.com/mikemm5216/Mosport-Magazine/pull/31
[exploration]: https://github.com/mikemm5216/Mosport-NBA/blob/a76df4fbc27bd1682e14fa289ad0fedbb673c1f2/src/serving/exploration.ts
