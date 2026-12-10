# Relay architecture and deployment

## Hosted release

The public release uses a managed Worker with a D1 database and platform sign-in. Guest previews execute against the same graph engine as published runs. Sign-in gives each account its own drafts, templates, published versions, runs, notes and connections. The hosted release uses the built-in recap and supports live Discord delivery through a workspace webhook.

1. Run `npm ci` and `npm run build:site` to produce `dist/server/index.js` and the database migrations under `dist/drizzle`.
2. Register a Site and set its project ID in `.openai/hosting.json`. Use `DB` as the D1 binding. Set `PUBLIC_ORIGIN` to that release’s exact HTTPS origin and set `SECRETS_KEY` to 32 random bytes encoded in base64 through the hosting secret manager.
3. Publish the Worker and migrations through the Site’s version tools. Package paths relative to the project root. For example, `tar --format=ustar --hard-dereference -czf relay-release.tar.gz .openai dist/server dist/.openai dist/drizzle -C dist drizzle`.
4. The public repository’s schedule workflow checks the hosted endpoint every five minutes. For a separate deployment, set `SCHEDULER_REPOSITORY_ID` to its GitHub numeric repository ID and set its Actions variable `RELAY_SCHEDULER_URL` to the new Site’s `/api/scheduled` endpoint. The Worker verifies the repository-scoped GitHub OIDC token. GitHub may delay scheduled jobs, so Relay checks the previous 30 minutes and claims each local-time slot once. Set `SCHEDULER_JWKS` to a compact copy of the GitHub issuer’s public RSA keys if the Worker cannot fetch its key set. Keep the snapshot current. The Worker uses it only when it cannot retrieve the issuer keys. [GitHub OIDC issuer keys](https://token.actions.githubusercontent.com/.well-known/jwks)
5. Set the Google OAuth variables below only when a Google test project and callback are available. The homepage and built-in workflows work before you add those variables.

[Open the hosted Relay release](https://relay-workflow-studio.aridpin2.chatgpt.site/)

### Request and data flow

| Layer | Responsibility |
| --- | --- |
| React + React Flow | Typed graph editor, step mappings, generated forms and run status |
| Worker | Same-origin request validation, platform identity, workspace scoping and provider adapters |
| D1 | Drafts, templates, version snapshots, runs, step results, encrypted connections, notes and schedule claims |
| GitHub Actions | OIDC-authorized timer for hosted weekday runs |

The Worker checks a configured external origin for writes behind a reverse proxy. Platform identity arrives from the trusted hosting gateway, and the Worker scopes records to its stable user ID. Host mode supplies a separate built-in recap and never exposes the local test workspace. The independent Cloudflare deployment below can use Workers AI and uses its own owner access token.

## Self-host on Cloudflare Free

The Worker serves the frontend and API on its provider subdomain. D1 stores published versions, runs, notes, encrypted connections and schedule claims. The scheduled handler runs on the server and has no dependency on an open browser.

## Create a credential-free demo

1. Confirm the account is on **Workers Free** and has D1, a workers.dev subdomain, and its free Workers AI allocation if you intend to enable AI. Keep the account on Free. As checked on December 10, 2026, the documented allowances are 100,000 Worker requests, 5 million D1 row reads, 100,000 D1 row writes, and 10,000 Workers AI neurons per day. [Workers pricing](https://developers.cloudflare.com/workers/platform/pricing/) · [D1 pricing](https://developers.cloudflare.com/d1/platform/pricing/) · [Workers AI pricing](https://developers.cloudflare.com/workers-ai/platform/pricing/)
2. Run `npm ci` and `npx wrangler login`. Create D1 with `npx wrangler d1 create relay`. Replace the local placeholder `database_id` in `wrangler.jsonc` with the new D1 ID.
3. Generate two separate random values using `openssl rand -base64 32`. Store the first with `npx wrangler secret put OWNER_ACCESS_TOKEN` and the second with `npx wrangler secret put SECRETS_KEY`. Use the second exactly as base64. Changing it makes previously saved connections unreadable until reconnected.
4. Keep `PROVIDER_MODE=fixture` and `ALLOW_FIXTURE_OWNER=false`. Run `npx wrangler d1 migrations apply relay --remote`, then `npm run deploy`. Use the workers.dev URL reported by Wrangler.
5. Open the URL in a clean browser session and select **Try meeting follow-up**. Confirm preview produces the three destination cards and an unauthenticated session receives a denial on owner actions.

The owner signs in via the workspace footer using the configured token. The published run form, notes, schedules, settings and receipts are scoped server-side to the owner workspace. Keep the token in a password manager and rotate it by changing the Worker secret if access needs to be revoked. For existing sessions, delete their D1 session rows to revoke them immediately.

## Enable live providers

Keep the public demo in fixture mode if you only need to demonstrate the editor. To exercise designated test resources on an authorized free deployment, set `PROVIDER_MODE=live` and deploy. The single Workers AI model is `@cf/meta/llama-3.1-8b-instruct-fp8-fast`. Provider exhaustion stops the affected step. Relay has no paid model fallback. [Model documentation](https://developers.cloudflare.com/workers-ai/models/llama-3.1-8b-instruct-fp8-fast/)

### Google files and Gmail

1. In an authorized Google Cloud test project, enable Google Picker, Docs, Sheets, Drive, and Gmail APIs. Configure the OAuth consent screen for testing and invite the designated tester accounts. Keep billing disabled.
2. Create a Web OAuth client. Add the exact deployed origin and the exact redirect URI `https://<your-worker>.workers.dev/api/oauth/callback`. Use a browser API key restricted to that origin and the Picker API. Record the numeric project number.
3. Store `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET`, `GOOGLE_PICKER_KEY`, and `GOOGLE_PROJECT_NUMBER` with `npx wrangler secret put KEY` for each name. [Picker setup](https://developers.google.com/workspace/drive/picker/guides/overview) · [Google OAuth web server flow](https://developers.google.com/identity/protocols/oauth2/web-server)
4. In **Connections**, authorize Google files and Gmail independently. Relay asks for `drive.file` for individually selected Google files and `gmail.compose` for Gmail drafts or an opted-in send. In a file step, select the designated Doc or Sheet using **Choose Google file**. For Sheets, select **Load sheet tabs** and choose the test tab.
5. Use a designated mailbox. Confirm drafts from the Gmail Drafts view. Only choose **Send email** if a designated recipient has been explicitly authorized. The Gmail step requires a recipient and per-destination send consent in the published version. A changed recipient clears that consent.
6. Google testing grants can expire. In **Connections**, reconnect the affected service with the same authorized account, then retry the failed step. If the grant is revoked, reselect any files that require access again.

### Discord and scheduled digest

1. Create a webhook in a designated Discord test channel. Enter the alias and URL in **Connections**. Relay encrypts it in D1 and disables mentions on posts.
2. Publish the flagship workflow, then run it with the fictional notes. Confirm the draft in the test mailbox, the post in the test channel, and the private note in Relay. Record redacted reference suffixes from the run receipts.
3. Publish a **Weekday standup** workflow using a selected test sheet with a `Date` header, ISO dates in `YYYY-MM-DD`, and a synthetic row for the workflow's local date. Configure an upcoming weekday and time under **Schedule** and activate it. Close the browser, then check the Discord and Notes receipts after the scheduled time.
4. Repeat with no current-date row. The run should show **Skipped** with no downstream deliveries. For an ambiguous write, inspect the destination before confirming a deliberate retry. Provider write delivery is not guaranteed exactly once.

## Usage caps

Adjust `vars` in `wrangler.jsonc` before deployment. Use smaller limits when an account shares resources with other workers.

| Setting | Default |
| --- | ---: |
| Nodes per workflow, private AI nodes | 20, 3 |
| Public AI nodes per workflow | 1 |
| Input characters across all form fields | 12,000 |
| AI output tokens per step | 450 |
| Per-visitor daily AI calls | 3 |
| Shared daily AI calls including owner calls | 30 |
| Shared daily allocation reserved for private runs | 8 |
| Concurrent manual or scheduled runs | 3 |
| Active schedules per owner workspace | 2 |
| Run history retention | 14 days |

The UTC budget reserves calls atomically before work starts. Local fixtures consume the same app allowance. Worker limits also apply. Use the provider dashboards to verify actual quota consumption before opening public traffic. Free Worker CPU and subrequest limits can interrupt long provider-heavy graphs. Start with the supplied templates. Worker availability, cron timing, and provider receipts on a deployed instance require an account smoke test. [Workers limits](https://developers.cloudflare.com/workers/platform/limits/)
