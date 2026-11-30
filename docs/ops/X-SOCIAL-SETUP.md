# X (@Mosport) daily posting — setup

本任務須遵守 Issue #170 的 Capacity / Boundary / Level 規則與 Beta-0 範圍。

Founder L2 (2026-11-30 13:39 Asia/Taipei), extending the 2026-11-29 Meta social L2: the same verified-fact daily post also goes to X account **@Mosport** (user id `319952727`) via the official X API v2, from GitHub Actions. **Do not paste tokens into issues, PRs or chat.**

The site daily report runs without these secrets. Until the secrets exist, the X path (and the whole social job, if Meta secrets are also absent) skips cleanly (it does not fail red).

## Status notes (2026-11-30)

- Meta Instagram account `@mosp_ort` is currently locked and under Michael's appeal. Instagram posting stays skipped or will fail until the account is restored — that must not block X or Threads.
- A Threads long-lived token is still pending. Threads posting stays skipped until `THREADS_USER_ID` and `THREADS_ACCESS_TOKEN` are set.
- This X integration is text-only in v1 (no image upload). Media upload on X is a separate chunked-upload flow and is not used here.

## What the workflow expects

Repo secrets (Settings → Secrets and variables → Actions → Secrets):

| Secret | Purpose |
|---|---|
| `X_API_KEY` | App API Key (`oauth_consumer_key`) |
| `X_API_SECRET` | App API Secret (`oauth_consumer_secret`) |
| `X_ACCESS_TOKEN` | User access token for @Mosport (`oauth_token`) |
| `X_ACCESS_TOKEN_SECRET` | User access token secret for @Mosport (`oauth_token_secret`) |

Optional, not required: `X_USER_ID` (defaults to `319952727`).

These four values are used together as **OAuth 1.0a user context**. Official X OpenAPI still lists `UserToken` (HTTP scheme `OAuth`) as accepted authentication for `POST https://api.x.com/2/tweets`, alongside OAuth 2.0 Authorization Code with PKCE (`tweet.read`, `tweet.write`, `users.read`). This workflow uses OAuth 1.0a because the tokens can be generated in the developer console for @Mosport and do not need a 2-hour refresh loop. Official references:

- Create Post: https://docs.x.com/x-api/posts/create-post
- OAuth 1.0a overview: https://docs.x.com/fundamentals/authentication/oauth-1-0a/overview
- Getting access: https://docs.x.com/x-api/getting-started/getting-access

## 1. Create an X developer app (on your own device)

1. Sign in at the [X Developer Console](https://console.x.com) / [developer.x.com](https://developer.x.com/) as **@Mosport**.
2. Accept the Developer Agreement and Policy if prompted. Create a Project and an App if you do not already have one.
3. In the app settings, set user-context permissions to **Read and Write** (needed to post; Read is also used for dedupe, below). Generate **Access Token and Secret** for @Mosport after setting that permission (regenerate if you change the permission later).
4. Copy the **API Key**, **API Secret**, **Access Token**, and **Access Token Secret** into the GitHub secrets named above. They are shown once in the console — store them immediately, and never commit them or paste them into an issue.

A Bearer Token (app-only) cannot post. Do not put the Bearer Token in these secrets.

## 2. Access tiers and cost (official; do not treat as a quote)

As of the official pricing page retrieved 2026-11-30 13:41 Asia/Taipei, self-serve X API access is **pay-per-usage**, not a Free/Basic monthly subscription:

> “The X API uses pay-per-usage pricing. No subscriptions—pay only for what you use.”

Source: https://docs.x.com/x-api/getting-started/pricing

That page also lists (prices are **subject to change**; the Developer Console is the authoritative current rate):

- Post: Create — `$0.015` per request
- Post: Create (with URL) — `$0.200` per request
- Posts: Read — `$0.005` per resource
- Owned Reads (your own posts via `GET /2/users/{id}/tweets` when `{id}` is the app owner) — `$0.001` per resource

This daily post **includes a URL**, so the official table's “Post: Create (with URL)” line is the relevant write charge if it still applies when you enable the app. Whether a legacy Free or Basic plan is still attached to the @Mosport developer account is **UNKNOWN** from here — check the Developer Console. There is no claim in this runbook that posting is free.

Pay-per-use requires credits purchased in the Developer Console. If the credit balance is zero, posting will fail until credits are added. Current credit balance: **UNKNOWN**.

## 3. How posting and dedupe work

- After the daily page is live, the 17:30 Asia/Taipei social job posts text to `POST https://api.x.com/2/tweets` with OAuth 1.0a user context. The text is at most 280 **weighted** characters (CJK and emoji count as 2; every URL counts as 23) per https://docs.x.com/fundamentals/counting-characters. It always includes the marker `MOSPORT daily report · YYYY-MM-DD` and the page link `https://www.mosport.app/daily.html?date=YYYY-MM-DD`.
- **Primary dedupe:** `GET /2/users/319952727/tweets?max_results=20` (OAuth 1.0a). If a recent post contains the marker for that league day, the job does not post again. Official auth for this read includes `UserToken`.
- **Fallback if that read is denied or unpaid:** a receipts file cached by GitHub Actions (`X_POST_RECEIPTS_FILE`, cache key `mosport-x-receipts-v1-*`). A same-day rerun will skip if that cache still has the receipt. Cache is not a durable store; if both the read API and the cache miss, a rerun could post again. There is no committed receipt in the git repo in v1.
- `dry_run=true` never calls `POST /2/tweets`. Missing X secrets skip the X path (green) and do not block Threads or Instagram, or the site report.
- A failure on Threads, Instagram, or X is recorded independently; one platform's error does not skip the others.

## 4. First live X post

Do not post by hand for the first day. After the four secrets are set and `MOSPORT_DAILY_REPORT_ENABLED=all` (already set), the scheduled 17:30 Asia/Taipei social job is the first live post, and only if that day's page is already live on www.mosport.app. Confirm credits and app permissions in the Developer Console before that run if you want the first post to succeed.
