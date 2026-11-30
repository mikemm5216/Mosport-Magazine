# X (@Mosportapp) daily posting — setup

本任務須遵守 Issue #170 的 Capacity / Boundary / Level 規則與 Beta-0 範圍。

On 2026-11-30, Michael confirmed **@Mosportapp** as the X account for the verified-fact daily report. The public X lookup on 2026-11-30 at 22:42 Taipei returned user ID `2127338444485693441` and creation time `2026-11-30T09:46:24Z`. The previous `@Mosport` account (ID `319952727`, created in 2011) is retired from this workflow. The lookup returned no account for `@mosp_ort`. See the [ELO-21 decision record](https://github.com/mikemm5216/Mosport-NBA/issues/170#issuecomment-7281782178).

The site daily report runs without these secrets. Until the secrets exist, the X path (and the whole social job, if Meta secrets are also absent) skips cleanly (it does not fail red).

## Status notes (2026-11-30)

- Threads and Instagram target `@mosport.app`. Live credential binding and publication status are **UNKNOWN**.
- This X integration is text-only in v1 (no image upload). Media upload on X is a separate chunked-upload flow and is not used here.

## What the workflow expects

Repo secrets (Settings → Secrets and variables → Actions → Secrets):

| Secret | Purpose |
|---|---|
| `X_API_KEY` | App API Key (`oauth_consumer_key`) |
| `X_API_SECRET` | App API Secret (`oauth_consumer_secret`) |
| `X_ACCESS_TOKEN` | User access token for @Mosportapp (`oauth_token`) |
| `X_ACCESS_TOKEN_SECRET` | User access token secret for @Mosportapp (`oauth_token_secret`) |

The workflow reads optional non-secret variables `X_USER_ID` and `X_HANDLE`, defaulting to `2127338444485693441` and `Mosportapp`. It builds the permalink from the configured handle.

These four values are used together as **OAuth 1.0a user context**. Official X OpenAPI still lists `UserToken` (HTTP scheme `OAuth`) as accepted authentication for `POST https://api.x.com/2/tweets`, alongside OAuth 2.0 Authorization Code with PKCE (`tweet.read`, `tweet.write`, `users.read`). This workflow uses OAuth 1.0a because the tokens can be generated in the developer console for @Mosportapp and do not need a 2-hour refresh loop. Official references:

- Create Post: https://docs.x.com/x-api/posts/create-post
- OAuth 1.0a overview: https://docs.x.com/fundamentals/authentication/oauth-1-0a/overview
- Getting access: https://docs.x.com/x-api/getting-started/getting-access

## 1. Create an X developer app (on your own device)

1. Sign in at the [X Developer Console](https://console.x.com) / [developer.x.com](https://developer.x.com/) as **@Mosportapp**.
2. Accept the Developer Agreement and Policy if prompted. Create a Project and an App if you do not already have one.
3. In the app settings, set user-context permissions to **Read and Write** (needed to post; Read is also used for dedupe, below). Generate **Access Token and Secret** for @Mosportapp after setting that permission (regenerate if you change the permission later).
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

This daily post **includes a URL**, so the official table's “Post: Create (with URL)” line is the relevant write charge if it still applies when you enable the app. Whether a legacy Free or Basic plan is still attached to the @Mosportapp developer account is **UNKNOWN** from here — check the Developer Console. There is no claim in this runbook that posting is free.

Pay-per-use requires credits purchased in the Developer Console. If the credit balance is zero, posting will fail until credits are added. Credit purchases and paid API use require a separate Founder L2 decision. Credit balance and spend authorization are **UNKNOWN**. The workflow also depends on paid reads for account verification, timeline dedupe before a new write, and post readback. An unavailable timeline blocks the new post. An unavailable post readback leaves its acknowledged ID pending confirmation.

## 3. How posting and dedupe work

- After the daily page is live, the 17:30 Asia/Taipei social job posts text to `POST https://api.x.com/2/tweets` with OAuth 1.0a user context. The text is at most 280 **weighted** characters (CJK and emoji count as 2; every URL counts as 23) per https://docs.x.com/fundamentals/counting-characters. It always includes the marker `MOSPORT daily report · YYYY-MM-DD` and the page link `https://www.mosport.app/daily.html?date=YYYY-MM-DD`.
- An account-scoped receipt or a recent post with the same ET league-day marker is used for dedupe. Before any new write, the job checks `GET /2/users/{X_USER_ID}/tweets?max_results=20`. An unavailable timeline blocks a new post when dedupe cannot be verified.
- The [same-day correction rule](META-SOCIAL-SETUP.md#6-dedupe-corrections-and-receipts) also applies to X. If the correction heading pushes the text over X's weighted limit, the post shows the correction heading and report link.
- After publishing, the job reads `GET /2/tweets/{id}`, checks the author ID, and records the platform timestamp and account-derived permalink with the post ID and landing URL. It preserves the acknowledged ID if readback is pending, so a rerun with the receipt can recover it without another post.
- The workflow caches receipts via `SOCIAL_POST_RECEIPTS_FILE` and `mosport-social-receipts-v2-*`. It can still recover account-scoped legacy X receipts. Readback and timeline reads are subject to the separate X spend decision.
- `dry_run=true` never calls `POST /2/tweets`. Missing X secrets skip the X path (green) and do not block Threads or Instagram, or the site report.
- Before publishing, the job verifies every configured account. After verification passes, publishing failures are recorded per platform.

## 4. First live X post

Michael adds the repository secrets on his own device after the separate X spend decision. CONTROL reports only whether each secret is set.

Before any live post, the job signs `GET /2/users/me` with the publishing credentials and checks both the returned ID and username against `X_USER_ID` and `X_HANDLE`. A mismatch reports `CREDENTIAL_ACCOUNT_MISMATCH`. A failed verification request reports `CREDENTIAL_ACCOUNT_UNVERIFIED`. Either status fails the job before any platform can publish. A dry run skips account verification and publishing.
