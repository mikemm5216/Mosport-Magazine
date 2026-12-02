# site/data/social

Daily social columns 「今日賽程」 / 「昨日賽果」 (`mosport-media/daily-social@1`). Contract and date mapping:
`docs/contracts/DAILY_SOCIAL_V1.md`. Files here are written only by `scripts/nba-daily-report.js --write`
(bot PR) from a verified `site/data/daily/<ET day>.json`, or, when no daily report exists for that ET day, from the
verified official schedule alone (「今日賽程」 only). Do not edit them by hand: the public build checks
each file against its source bytes. This README is not published.
