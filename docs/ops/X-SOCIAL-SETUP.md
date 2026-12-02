# X (@Mosportapp) daily posting — setup

本任務須遵守 Issue #170 的 Capacity / Boundary / Level 規則與 Beta-0 範圍。

On 2026-11-30, Michael confirmed **@Mosportapp** as the X account for the verified-fact daily report. The public X lookup on 2026-11-30 at 22:42 Taipei returned user ID `2127338444485693441` and creation time `2026-11-30T09:46:24Z`. The previous `@Mosport` account (ID `319952727`, created in 2011) is retired from this workflow. The lookup returned no account for `@mosp_ort`. See the [ELO-21 decision record](https://github.com/mikemm5216/Mosport-NBA/issues/170#issuecomment-7281782178).

The site daily report runs without these secrets. Until the secrets exist, the X path (and the whole social job, if Meta secrets are also absent) skips cleanly (it does not fail red).

## Manual X post (current, 2026-12-02)

X stays **manual**; this PR adds no X automation. Michael (t154u): 「X還是手動但是內容要跟其他兩個一樣啊」.
The CONTROL routine **「Mosport daily X post draft」** must read the public social file and paste the
column `text` **as is** — no rewording, shortening, extra hashtags or emoji — and attach the column
`image`:

- File: `https://www.mosport.app/data/social/YYYY-MM-DD.json` (`YYYY-MM-DD` = ET league day; contract and
  date mapping in [DAILY_SOCIAL_V1.md](../contracts/DAILY_SOCIAL_V1.md)).
- 「今日賽程」: `columns.schedule.text` + `columns.schedule.image.url`. For Taipei day D, use the file of
  ET day D−2 (e.g. Taipei 12/3 07:00 → `2026-12-01.json`, ET 12/2 slate). Check `taipeiDate` equals D.
  Target 07:00 Taipei, before `firstTipoff`; do not post after the first game has started.
- 「昨日賽果」: `columns.results.text` + `columns.results.image.url`. For Taipei day D, use the file of ET day
  D−1 (e.g. Taipei 12/2 17:30 → `2026-12-01.json`, ET 12/1 finals). Check `taipeiDate` equals D.
- When the file is live: the daily bot PR merges after the 16:30 Taipei report run and Vercel deploys it,
  normally before 17:30 Taipei on `results.taipeiDate`. 「今日賽程」 exists even after a night without finals (built from
  the official schedule). Missing file or missing column → no X post that slot.
- Corrections: when the Meta run for that column published a correction, the X post must be the same correction text.
  Take it from that run's output (`columns.<column>.x.text`, sha256 in `columns.<column>.x.sha256`), not from the file.
- `x_weighted_length` is the weighted count, and `x_weighted_length_autolink` counts the bare
  `www.mosport.app` as an auto-linked URL (23); both are ≤ 280. If X still refuses the text, report it —
  do not edit the text.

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

- **Current (2026-12-02): the social job never posts to X.** `X_AUTOMATION = false` in `scripts/nba-daily-social.js`, and the workflow passes no X secret to the social job; the run output and the dry run show the X draft (`columns.<column>.x` / `wouldPost.<column>.x`: the same text and its sha256). The rest of this section describes the dormant X code path, which would need a new Founder L2 decision (spend and automation) plus a code change to re-enable. In that path the job would post the same column `text` from `https://www.mosport.app/data/social/YYYY-MM-DD.json` to `POST https://api.x.com/2/tweets` with OAuth 1.0a user context, text only (no media upload). The text is at most 280 **weighted** characters (CJK and emoji count as 2; every URL counts as 23) per https://docs.x.com/fundamentals/counting-characters. It starts with the column marker and contains `www.mosport.app`.
- An account-scoped per-column receipt or a recent post with the same column marker is used for dedupe. Before any new write, the job checks `GET /2/users/{X_USER_ID}/tweets?max_results=20`. An unavailable timeline blocks a new post when dedupe cannot be verified.
- The [same-day correction rule](META-SOCIAL-SETUP.md#6-dedupe-corrections-and-receipts) also applies to X. If the correction heading pushes the text over X's weighted limit, the post shows the correction heading and report link.
- After publishing, the job reads `GET /2/tweets/{id}`, checks the author ID, and records the platform timestamp and account-derived permalink with the post ID and landing URL. It preserves the acknowledged ID if readback is pending, so a rerun with the receipt can recover it without another post.
- The workflow caches receipts via `SOCIAL_POST_RECEIPTS_FILE` and `mosport-social-receipts-v2-*`. Legacy single-post receipts (before the columns) are still read as valid files but do not count as a post for either column. Readback and timeline reads are subject to the separate X spend decision.
- `dry_run=true` gets no secrets and opens no network connection; it reads the checked-out files only. X secrets, if present in the repository, are not passed to the social job.
- Before publishing, the job verifies every configured account. After verification passes, publishing failures are recorded per platform.

## 4. First live X post

Michael adds the repository secrets on his own device after the separate X spend decision. CONTROL reports only whether each secret is set.

Before any live post, the job signs `GET /2/users/me` with the publishing credentials and checks both the returned ID and username against `X_USER_ID` and `X_HANDLE`. A mismatch reports `CREDENTIAL_ACCOUNT_MISMATCH`. A failed verification request reports `CREDENTIAL_ACCOUNT_UNVERIFIED`. Either status fails the job before any platform can publish. A dry run skips account verification and publishing.
