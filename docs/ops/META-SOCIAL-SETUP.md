# Meta Threads + Instagram daily posting — setup

本任務須遵守 Issue #170 的 Capacity / Boundary / Level 規則與 Beta-0 範圍。

On 2026-11-30, Michael extended the 2026-11-29 Meta L2 authorization for verified-fact daily posts to Threads and Instagram `@mosport.app`. The previous `@mosp_ort` handle is retired from this workflow. See the [ELO-21 decision record](https://github.com/mikemm5216/Mosport-NBA/issues/170#issuecomment-7281782178). This file is the runbook for creating the Meta app and repo secrets. **Do not paste tokens into issues, PRs or chat.**

The site daily report runs without these secrets. Until the secrets exist, the social job skips cleanly (it does not fail red).


## Status notes (2026-11-30)

- Live credential binding and publication status for `@mosport.app` are **UNKNOWN**.
- X (@Mosportapp) daily posting is documented in `docs/ops/X-SOCIAL-SETUP.md` and uses a separate set of repo secrets. It is independent of Meta.

## What the workflow expects

Repo secrets (Settings → Secrets and variables → Actions → Secrets):

| Secret | Purpose |
|---|---|
| `THREADS_USER_ID` | Numeric Threads user id for `@mosport.app` |
| `THREADS_ACCESS_TOKEN` | Long-lived Threads user token (≈ 60 days) |
| `IG_USER_ID` | Numeric Instagram professional user id for `@mosport.app` |
| `IG_ACCESS_TOKEN` | Long-lived Instagram user token (≈ 60 days) |

The workflow reads optional non-secret variables `THREADS_HANDLE` and `IG_HANDLE`, both defaulting to `mosport.app`.

Optional repository variables `THREADS_TOKEN_EXPIRES_AT` and `IG_TOKEN_EXPIRES_AT` contain ISO 8601 expiry dates, such as `2027-01-27T00:00:00Z`, or `NEVER` for a non-expiring token (the Instagram System User token, section 4). The social job summary shows `MISSING`, `INVALID`, `EXPIRED`, `EXPIRING` (fewer than seven days left), or `OK`. The summary runs even when posting is skipped. The separate scheduled check can still read legacy expiry date settings and raise the existing alert issue.

Two repository **variables** (Settings → Secrets and variables → Actions → Variables) control the schedules separately:

- `MOSPORT_DAILY_REPORT_ENABLED=all` runs the 16:30 Taipei daily report (site page, JSON and card).
- `MOSPORT_SOCIAL_ENABLED=on` additionally runs the scheduled social posts: 「昨日賽果」 at 17:30 / 17:52 Taipei and 「今日賽程」 in a primary slot at 06:15 Taipei (cron `15 22 * * *` UTC) and a backup slot at 06:40 (`40 22 * * *`), target on air by 07:00. The backup exists because GitHub did not start the single 06:30 slot on 2026-12-03; it posts only what the primary did not deliver. At 07:00 (`0 23 * * *`) a monitor checks the column's receipts and updates the alert if a platform is missing (same two switches; off = no check). Every scheduled social slot needs **both** `MOSPORT_DAILY_REPORT_ENABLED=all` and `MOSPORT_SOCIAL_ENABLED=on`. Any other value, or no variable, skips scheduled posting while the daily report keeps running. A manual `workflow_dispatch` with `step=social` is not affected by this switch.

## 1. Create a Meta app

1. Sign in at [developers.facebook.com](https://developers.facebook.com/) with the MOSPORT / `@mosport.app` business account.
2. Create an app (use case: **Business**, or add use cases after).
3. Add the **Threads API** use case and the **Instagram API** use case. Newer apps (including Mosport Daily) only offer **API setup with Unified login** for Instagram; see section 4.
4. In App settings → Basic, note the **Threads App Secret** and **Instagram App Secret**. These stay in the Meta dashboard (and only on your machine when exchanging tokens). They are **not** GitHub secrets for this workflow, and they must never be committed.

## 2. Permissions (current names)

Request, then grant as `@mosport.app`:

- Threads: `threads_basic`, `threads_content_publish`
- Instagram (Unified login / Facebook Login for Business): `instagram_basic`, `instagram_content_publish`

The `instagram_business_*` names belong to Instagram Login, which this app cannot use. The Unified login template also grants comment/message scopes; publishing needs only the two above.

Add `@mosport.app` as a tester (or admin) on the app and **accept the tester invite in the Threads app and the Instagram app** before generating tokens. For your own tester account, App Review is not required to publish.

## 3. Long-lived Threads token

Follow [Long-Lived Access Tokens](https://developers.facebook.com/docs/threads/get-started/long-lived-tokens/).

1. Generate a short-lived Threads user token from the App Dashboard (or the Threads OAuth login with `threads_basic,threads_content_publish`).
2. Exchange it **server-side** (this request includes the Threads App Secret):

```bash
curl -sS "https://graph.threads.net/access_token?grant_type=th_exchange_token&client_secret=THREADS_APP_SECRET&access_token=SHORT_LIVED_TOKEN"
```

The response includes `access_token` and `expires_in` (seconds, typically ~60 days). Put the token in `THREADS_ACCESS_TOKEN`. Set `THREADS_TOKEN_EXPIRES_AT` to now plus `expires_in`.

3. Read the user id:

```bash
curl -sS "https://graph.threads.net/v1.0/me?fields=id,username&access_token=LONG_LIVED_TOKEN"
```

Put `id` in `THREADS_USER_ID`. Confirm `username` is `mosport.app`.

A long-lived Threads token can be refreshed (still valid, and at least 24 hours old) with:

```bash
curl -sS "https://graph.threads.net/refresh_access_token?grant_type=th_refresh_token&access_token=LONG_LIVED_TOKEN"
```

Michael updates the token in GitHub Secrets and the expiry date in GitHub Variables from his own device.

## 4. Instagram token (Unified login, System User)

As of 2026-12-01 the Meta dashboard for the **Mosport Daily** app (ID `1127304866784034`) states that *API setup with Instagram login* is not available to newer apps; the app uses **API setup with Unified login** (Instagram API with Facebook Login for Business). The resulting token is a **System User access token** that **never expires**, and it is served by `graph.facebook.com`, not `graph.instagram.com`. The workflow therefore calls `https://graph.facebook.com/v27.0` for Instagram.

1. Use case **Instagram API** → **API setup with Unified login**. Link the business portfolio that owns `@mosport.app` (Mosport Media, ID `1189546170399103`).
2. Create the login configuration from the template (System User access token, never expires, asset: Instagram account).
3. App roles → add `mosport.app` as **Instagram tester**; accept it in Instagram → Settings → Apps and websites → Tester invites.
4. Step **2. Generate access token** → the `mosport.app` row shows the Instagram professional account ID (`1784…`) → **Generate token**. Put the token in `IG_ACCESS_TOKEN` and the account ID in `IG_USER_ID`.
5. Check the token in the [Access Token Debugger](https://developers.facebook.com/tools/debug/accesstoken/): app Mosport Daily, type System User, expires Never, scopes include `instagram_basic` and `instagram_content_publish`.
6. Set the repository variable `IG_TOKEN_EXPIRES_AT=NEVER`. The expiry summary then shows `OK` / `Never (non-expiring token)`, and the scheduled token check does not raise an expiry alert. A dated value is still accepted if the token type changes.

Verify the account (no token in shell history):

```bash
read -rs IG_TOKEN && curl -sS "https://graph.facebook.com/v27.0/IG_USER_ID?fields=id,username&access_token=$IG_TOKEN"
```

Confirm `username` is `mosport.app`. A System User token has no 60-day refresh; revoke and regenerate it from the same dashboard if it is ever exposed.

## 5. How posting works

- The 16:30 Taipei job waits for `nba-daily-results.yml` to finish merging, then writes `site/data/daily/YYYY-MM-DD.json` and `site/data/daily/YYYY-MM-DD-ig.jpg`, plus the zh-TW social columns `site/data/social/YYYY-MM-DD.json`, `-schedule.jpg` and `-results.jpg` ([contract and date mapping](../contracts/DAILY_SOCIAL_V1.md)), opens one bot PR, and squash-merges it. Vercel then deploys `https://www.mosport.app/daily.html?date=YYYY-MM-DD` and `https://www.mosport.app/data/social/YYYY-MM-DD.json`.
- Posts come only from `https://www.mosport.app/data/social/YYYY-MM-DD.json`. Each column has one `text`; Threads and the Instagram caption send it byte for byte; X is manual and its draft is the same text (see [X-SOCIAL-SETUP.md](X-SOCIAL-SETUP.md#manual-x-post-current-2026-12-02)). The daily JSON's English `copy` is never posted. A missing or invalid social file, a column missing while the source has its data, or a card that is not live with the recorded hash fails the run with `SOCIAL_COLUMN_MISSING`, `SOCIAL_COLUMN_INVALID` or `SOCIAL_IMAGE_*` (the social alert issue opens); there is no fallback. A column the source has no data for (no slate) is reported as `SKIPPED_NO_DATA`.
- `--column results` (17:30 / 17:52 slots), `--column schedule` (06:15 / 06:40 slots) or `--column all` (manual default, `workflow_dispatch` input `column`). 「今日賽程」 is refused with `SCHEDULE_ALREADY_STARTED` once its first game has started.
- After the daily JSON for the chosen ET day is live with the checked-out hash, the social file names those exact bytes, and each card is live, per column:
  - Threads: `POST /{user-id}/threads` (`media_type=IMAGE`, `image_url` = the column card, `text`) then `POST /{user-id}/threads_publish`
  - Instagram: `POST /{user-id}/media` with the column card as public `image_url` (JPEG only; Instagram rejects PNG) and `caption` = the column text, then `POST /{user-id}/media_publish`
- Rate limits (Threads 250 / 24h, Instagram 50 / 24h) are checked before publishing. The [same-day dedupe and correction rule](#6-dedupe-corrections-and-receipts) applies per account and platform.
- A manual **dry run** (`workflow_dispatch`, `step=social`, `dry_run=true`) never posts. It runs in its own step with **no secrets in its environment and no network**: it reads the checked-out `site/data/daily/<day>.json` and `site/data/social/<day>.json` (a dispatch on a branch checks out that branch), re-checks the social file against the exact daily bytes and each card's hash, and writes to the job summary, per column, the sha256 of the text Threads, Instagram and the manual X draft would use (they must be identical). The receipt, posting and cache steps are skipped.

### Before turning on the column slots

`MOSPORT_SOCIAL_ENABLED` is not `on` today, so the 06:15 / 06:40 and 17:30 / 17:52 slots post nothing. Before
Michael sets it (repository variable, his decision; no agent changes it):

1. The first bot daily PR after this change carries `site/data/social/<ET day>.json` and both cards; check
   that `https://www.mosport.app/data/social/<ET day>.json` and both `image.url` return 200 with the
   recorded hashes.
2. Run `workflow_dispatch` `step=social`, `column=all`, `dry_run=true` for that ET day and read
   `wouldPost.<column>.text` against the file.
3. Confirm the Meta secrets and account verification (section 7). Instagram and Threads acceptance of
   the column JPEG URL is only observable on the first live post.
4. Point the manual X routine at the social file ([X-SOCIAL-SETUP.md](X-SOCIAL-SETUP.md#manual-x-post-current-2026-12-02)).
5. Note: 「今日賽程」 does not need a daily report for the previous ET night. With no report it is built from the
   verified official schedule alone (section 8). Only a day with no game on the official schedule has no morning post.

## 6. Dedupe, corrections, and receipts

- Each column dedupes and corrects on its own. The column marker (English from 2026-12-03: `MOSPORT Today's Games · Taipei YYYY-MM-DD` / `MOSPORT Last Night's Results · ET YYYY-MM-DD`; zh-TW files written before that: `MOSPORT 今日賽程 · 台北 YYYY-MM-DD` / `MOSPORT 昨日賽果 · 美東 YYYY-MM-DD`) and the latest receipt for `platform:account:column` prevent duplicate posts (an earlier post is matched by column + marker day, in either language, so a zh-TW post blocks an English repost of the same column and day); one column's post never counts as the other's, and a legacy `MOSPORT daily report · …` post or receipt counts for neither. The column content hash covers the column marker, its text and the facts it states (results: games, teams, final scores; schedule: games, teams, tipoffs). Re-rendering the card with identical facts keeps the same hash. The card digest is still verified separately before publishing.
- A changed version never publishes a correction by itself (2026-12-02): the run reports `OLD_POST_FOUND_VERSION_UNCONFIRMED` and fails. To publish the correction, an operator dispatches `step=social` with the ET `date`, the `column`, `correction=true` and `dry_run=false` after checking the corrected report is live. The flag can also send one correction for an unchanged revision. It cannot bypass account verification, the live-page check, or dedupe. A new report with no prior post publishes normally.
- A correction is a new post headed `Correction [revision] · <column marker>`. Its text is the same on every platform: if the heading pushes the column text past X's weighted limit, every platform gets the heading, the marker and `www.mosport.app`. A retry of the latest correction for the same revision is deduped using its marker or receipt. If the platform timeline is unavailable when the job needs it to dedupe, that platform skips publishing and the job reports a failure.
- The job reads a newly published post by ID and records the platform, account ID and handle, post ID, permalink, platform timestamp, and landing URL. Threads and Instagram supply the actual permalink. If readback fails, the job reports `PUBLISHED_READBACK_PENDING` and preserves the acknowledged ID. Use that ID for follow-up. A rerun with the receipt retries readback before considering a new post. Workflow logs and the Actions cache hold the receipts. Cache recovery is best effort.
- `SOCIAL_RECEIPTS_INVALID` stops publishing for the affected run and prevents the restored file from being saved again. To recover, the controller deletes the `mosport-social-receipts-v2-*` caches in GitHub Actions and reruns the social step. If the job restored a legacy `mosport-x-receipts-v1-*` cache, delete the corrupt legacy entry too. The rerun checks platform timelines for same-day posts.

## 7. First live post

Michael adds the repository secrets on his own device. CONTROL reports only whether each secret is set.

Before any live post, the job uses the Threads publishing credentials to read `GET /me?fields=id,username` and checks the returned ID and username against `THREADS_USER_ID` and `THREADS_HANDLE`. It uses the Instagram publishing credentials to read `GET /{IG_USER_ID}?fields=username` and checks the returned username against `IG_HANDLE`. A mismatch reports `CREDENTIAL_ACCOUNT_MISMATCH`. A failed verification request reports `CREDENTIAL_ACCOUNT_UNVERIFIED`. Either status fails the job before any platform can publish. A dry run skips account verification and publishing.

## 8. Not delivered: alerts, partial runs and old posts (2026-12-02)

- **Both platforms are required.** If Threads or Instagram has no credentials, fails, or only carries an older post,
  the social job fails and the alert issue gets an entry. The other platform still posts and keeps its receipt.
  Rerun the same slot (`workflow_dispatch`, `step=social`, the ET `date`, the `column`, `dry_run=false`) after fixing
  the cause: only the missing platform is posted. No Meta secret at all also fails the job (`SECRETS_MISSING`).
- **An account that fails verification closes only its own platform.** The other platform posts and keeps its
  receipt; the run fails with `CREDENTIAL_ACCOUNT_MISMATCH` / `CREDENTIAL_ACCOUNT_UNVERIFIED` for the closed one
  (`accounts` in the run output). Fix the credential or handle, then rerun: only the missing platform is posted.
- **A rerun reuses the version text already delivered.** If one platform carries this version as a correction, the
  rerun sends that same correction text to the other platform (and the X draft is that text); if it carries the
  plain text, the rerun sends the plain text.
- The target date in the alert key comes from the task (the column's `taipeiDate` in the file it posts), never from
  the clock, so a rerun after midnight stays in the same entry. A scheduled slot that fails before it has chosen its
  file is named by the workflow run's original creation time (unchanged on a re-run of that run; the social job has
  `actions: read` for this). If even that is unavailable the alert entry says `ALERT_TARGET_UNKNOWN` and is keyed to
  the workflow run id.
- **A scheduled slot is one task, whenever it runs.** Which file it posts, and its alert key, come from the workflow
  run's original creation time, not from the clock. Re-running yesterday's 06:15 run today selects yesterday's file
  again (never today's), and the publisher then refuses it with `SCHEDULE_ALREADY_STARTED` if the games have begun.
  If the run's creation time cannot be read, the slot fails with `TASK_TIME_UNKNOWN` instead of guessing.
- **`PUBLISHED_TEXT_MISMATCH` / `PUBLISHED_TEXT_UNCONFIRMED`**: the platform accepted the post, but the text read back
  is not this version (or no text came back). The post id and permalink are in the run output and the receipt. Look
  at the post; nothing is reposted automatically. If the platform's text is wrong, delete it there and rerun, or
  dispatch with `correction=true`.
- **Alert entries are per target Taipei date and column** (`mosport-daily-social-failure:<Taipei date>:<column>`), in
  the existing alert issue. 「昨日賽果」 17:30 and the next morning's 「今日賽程」 get separate entries even though
  they fall on the same UTC day; the 17:52 retry of the same column adds nothing new.
- **`OLD_POST_FOUND_VERSION_UNCONFIRMED`**: the account already has a post with this column's marker, but its text is
  not the current version and no receipt says otherwise. Nothing was posted. Look at the post (`id` / `permalink` in
  the run output); if the current version should replace it, dispatch with `correction=true`.
- **Corrections** use one text for Threads, Instagram and the manual X draft in that run (see
  [contract](../contracts/DAILY_SOCIAL_V1.md#versions-corrections-and-what-counts-as-delivered)). Paste the X draft
  from `columns.<column>.x.text` of that run, not from the social file, when the run was a correction.
- **「今日賽程」 without a daily report**: after a night with no finals the 16:30 run opens a bot PR that only adds
  `site/data/social/<ET day>.json` and its schedule card (title "Social 今日賽程 column for ET slate …"). It goes through
  the same verify, public build and squash-merge path as the daily report PR.

## 9. After the 2026-12-03 first run (issue #124)

- **One entry per task even when two runs report it together.** The alert job runs in its own concurrency group
  (`mosport-nba-daily-social-alert`), so a failed posting run and the 07:00 monitor, which carry the same key, write
  one after the other; the second finds the key and adds nothing.
- **The alert job is green when the alert was recorded.** `social_alert` succeeds when it created the issue, found the
  key already there, or added a comment; it fails only when the GitHub API call failed or was refused. The failed
  post itself shows on the `social` job. One entry per target Taipei date and column, as before.
- **`PUBLISHED_TEXT_MISMATCH` now says where.** The run output and the receipt carry `readbackDiff` (kind, code point
  index, line / column, the code points) plus `rawReadbackSha256` and `canonicalReadbackSha256`.
- **Threads and hashtags.** On 2026-12-03 Threads returned 「今日賽程」 with `#NBA #MOSPORT` as `NBA #MOSPORT`
  (Instagram returned the text unchanged). As long as the shared text has two hashtags, Threads is expected to
  mismatch every day and stay pending. Nothing is reposted. The decision (single hashtag in the shared text, or
  another rule) is the Founder's.
- **07:00 monitor.** If neither morning slot ran, or a platform has no confirmed receipt by 07:00 Taipei, the alert
  issue gets the task's entry with `07:00 監控：…` and the reason per platform (`NO_RECEIPT`,
  `RECEIPT_TEXT_UNCONFIRMED`, `RECEIPT_IS_ANOTHER_VERSION`, `RECEIPTS_UNAVAILABLE`, `SCHEDULE_FILE_MISSING`). The
  monitor is itself a scheduled run: if GitHub drops that slot too, nothing reports it. It runs in its own
  concurrency group, beside a posting slot that may still be running; such a slot is named in the entry
  (`slot-primary:STILL_RUNNING` / `slot-backup:STILL_RUNNING`) and the missing receipts are still reported.
- **Late slots (2026-12-04).** On 2026-12-04 GitHub started the 06:15 and 06:40 slots at 19:01 and 19:15 Taipei and the
  07:00 monitor at 19:29; all three looked for the Taipei 12/5 column and reported `SCHEDULE_FILE_MISSING`. A posting
  slot that is created, or reaches its posting step (after queueing or the wait for Vercel), later than its
  column's publish target plus the grace (「今日賽程」 08:00 Taipei, 「昨日賽果」 23:30 Taipei), or already on the next
  Taipei day's column, is now skipped as `TOO_LATE_SLOT`: the job is green, the summary starts with
  `SKIP — TOO_LATE_SLOT` and the reason, nothing is posted and no alert is opened. Re-running that scheduled run
  later is skipped the same way. To post that column anyway, dispatch `step=social` with the ET `date`, the
  `column` and `dry_run=false`. A monitor started that late checks the
  column of its own slot (the Taipei morning it belongs to), so its entry names the right day. 「昨日賽果」 has no
  monitor: a `TOO_LATE_SLOT` skip of both afternoon slots is visible only in those runs' summaries.
- **A manual dry run says so (2026-12-04).** With `dry_run=true` (the default) the run is titled
  `DRY RUN — 未發布 · step=… · date=… · column=…` and each job's summary starts with `## DRY RUN — 未發布` and the same
  three values. A run titled `NBA daily manual run` is a real one (`dry_run=false`).
- **Do not start a manual run of this workflow while a morning slot is running and the other is waiting.** GitHub
  keeps one waiting run per group; a third run in the posting group cancels the waiting one.
- **Closing a pending post.** A post whose text does not match stays `readbackPending` until its text on the platform
  equals this version (edit it on the platform, then rerun: it is read again and confirmed) or the operator replaces
  it with `correction=true`. There is no switch that marks a mismatching post as delivered.
