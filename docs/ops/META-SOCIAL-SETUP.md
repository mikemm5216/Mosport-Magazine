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

Optional repository variables `THREADS_TOKEN_EXPIRES_AT` and `IG_TOKEN_EXPIRES_AT` contain ISO 8601 expiry dates, such as `2027-01-27T00:00:00Z`. The social job summary shows `MISSING`, `INVALID`, `EXPIRED`, `EXPIRING` (fewer than seven days left), or `OK`. The summary runs even when posting is skipped. The separate scheduled check can still read legacy expiry date settings and raise the existing alert issue.

Also set the repository **variable** `MOSPORT_DAILY_REPORT_ENABLED=all` (Settings → Secrets and variables → Actions → Variables) so the 16:30 / 17:30 Taipei schedules run.

## 1. Create a Meta app

1. Sign in at [developers.facebook.com](https://developers.facebook.com/) with the MOSPORT / `@mosport.app` business account.
2. Create an app (use case: **Business**, or add use cases after).
3. Add the **Threads API** use case and the **Instagram API with Instagram Login** use case (sometimes labelled “Instagram business login” / content publishing). Prefer Instagram Login over Facebook Page login: it matches the permission names below and posts to a professional Instagram account without a Facebook Page token.
4. In App settings → Basic, note the **Threads App Secret** and **Instagram App Secret**. These stay in the Meta dashboard (and only on your machine when exchanging tokens). They are **not** GitHub secrets for this workflow, and they must never be committed.

## 2. Permissions (current names)

Request, then grant as `@mosport.app`:

- Threads: `threads_basic`, `threads_content_publish`
- Instagram (Instagram Login): `instagram_business_basic`, `instagram_business_content_publish`

Equivalent older / Facebook-login names you might still see: `instagram_basic`, `instagram_content_publish` (those also need `pages_read_engagement` and a Page token). Use the Instagram Login names if the dashboard offers them.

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

## 4. Long-lived Instagram token

Follow [Business Login for Instagram](https://developers.facebook.com/documentation/instagram-platform/instagram-api-with-instagram-login/business-login) / [Get started](https://developers.facebook.com/documentation/instagram-platform/instagram-api-with-instagram-login/get-started).

1. Complete Instagram Login with scopes `instagram_business_basic,instagram_business_content_publish`.
2. Exchange the short-lived token **server-side** (includes the Instagram App Secret):

```bash
curl -sS "https://graph.instagram.com/access_token?grant_type=ig_exchange_token&client_secret=INSTAGRAM_APP_SECRET&access_token=SHORT_LIVED_TOKEN"
```

3. Read the user id:

```bash
curl -sS "https://graph.instagram.com/v27.0/me?fields=id,user_id,username&access_token=LONG_LIVED_TOKEN"
```

Put `id` in `IG_USER_ID` and the token in `IG_ACCESS_TOKEN`. Confirm `username` is `mosport.app`. The Instagram professional account must be able to publish (Business or Creator). Set `IG_TOKEN_EXPIRES_AT` the same way as Threads.

Refresh (token at least 24 hours old, not expired):

```bash
curl -sS "https://graph.instagram.com/refresh_access_token?grant_type=ig_refresh_token&access_token=LONG_LIVED_TOKEN"
```

## 5. How posting works

- The 16:30 Taipei job waits for `nba-daily-results.yml` to finish merging, then writes `site/data/daily/YYYY-MM-DD.json` and `site/data/daily/YYYY-MM-DD-ig.jpg`, opens a bot PR, and squash-merges it. Vercel then deploys `https://www.mosport.app/daily.html?date=YYYY-MM-DD`.
- The 17:30 Taipei job waits until that JSON and JPEG are live, then:
  - Threads: `POST /{user-id}/threads` (`media_type=TEXT`) then `POST /{user-id}/threads_publish`
  - Instagram: `POST /{user-id}/media` with public `image_url=https://www.mosport.app/data/daily/YYYY-MM-DD-ig.jpg (JPEG only; Instagram rejects PNG)` and caption, then `POST /{user-id}/media_publish`
- Rate limits (Threads 250 / 24h, Instagram 50 / 24h) are checked before publishing. The [same-day dedupe and correction rule](#6-dedupe-corrections-and-receipts) applies per account and platform.
- A manual **dry run** (`workflow_dispatch`, `dry_run=true`) never posts.

## 6. Dedupe, corrections, and receipts

- The ET league-day marker and the latest account-scoped receipt prevent duplicate posts. The report content hash covers the post text and the card’s input facts (ET date, teams, final scores, and slate tipoffs). Re-rendering the JPEG with identical facts keeps the same correction hash. The JPEG digest is still verified separately before publishing.
- A changed hash can publish a correction on the same league day. When the existing post predates content hashes or the cache is missing, an operator can dispatch `step=social` with the ET `date`, `correction=true` and `dry_run=false` after checking the corrected report is live. The flag can also send one correction for an unchanged revision. It cannot bypass account verification, the live-page check, or dedupe. A new report with no prior post publishes normally.
- A correction is a new post headed `Correction [revision] · MOSPORT daily report · YYYY-MM-DD`. A retry of the latest correction for the same revision is deduped using its marker or receipt. If the platform timeline is unavailable when the job needs it to dedupe, that platform skips publishing and the job reports a failure. If the marker pushes copy over the platform limit, the correction links directly to the updated report.
- The job reads a newly published post by ID and records the platform, account ID and handle, post ID, permalink, platform timestamp, and landing URL. Threads and Instagram supply the actual permalink. If readback fails, the job reports `PUBLISHED_READBACK_PENDING` and preserves the acknowledged ID. Use that ID for follow-up. A rerun with the receipt retries readback before considering a new post. Workflow logs and the Actions cache hold the receipts. Cache recovery is best effort.
- `SOCIAL_RECEIPTS_INVALID` stops publishing for the affected run and prevents the restored file from being saved again. To recover, the controller deletes the `mosport-social-receipts-v2-*` caches in GitHub Actions and reruns the social step. If the job restored a legacy `mosport-x-receipts-v1-*` cache, delete the corrupt legacy entry too. The rerun checks platform timelines for same-day posts.

## 7. First live post

Michael adds the repository secrets on his own device. CONTROL reports only whether each secret is set.

Before any live post, the job uses the Threads publishing credentials to read `GET /me?fields=id,username` and checks the returned ID and username against `THREADS_USER_ID` and `THREADS_HANDLE`. It uses the Instagram publishing credentials to read `GET /{IG_USER_ID}?fields=username` and checks the returned username against `IG_HANDLE`. A mismatch reports `CREDENTIAL_ACCOUNT_MISMATCH`. A failed verification request reports `CREDENTIAL_ACCOUNT_UNVERIFIED`. Either status fails the job before any platform can publish. A dry run skips account verification and publishing.
