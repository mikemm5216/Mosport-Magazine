# Reader V3 side-rail fixtures (TEST ONLY)

These files are **fixtures**, not data. They follow the shared DATA/MEDIA
contract (`mosport-b/standings@1`, game-box `@2` optional team fields) so the
Reader V3 side rail, records, venue and the extra team-stat rows can be
exercised before the DATA pipeline lands. Values are copied from the Founder
v3 visual reference, not from a verified source.

`daily.fixture.json` is a layout-only daily report shape.

They must never be copied into `site/data/` or a public build. They are only
written into a throw-away `/tmp` build by `tests/e2e/reader-v3-fixture-overlay.js`.
