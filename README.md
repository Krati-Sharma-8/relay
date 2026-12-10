# Relay

Relay is a visual workflow studio for work you repeat. Start with meeting notes, shape one recap for different destinations, and save the workflow to run again.

**[Open the live Relay website](https://relay-workflow-studio.aridpin2.chatgpt.site/)**

![Relay’s public workspace](docs/screenshots/live-workspace.png)

## Try it in two minutes

1. Choose **Try meeting follow-up** from the workspace.
2. Open **Preview**, change Friday to Monday in the sample notes, and choose **Run preview**. You'll see the proposed Discord post, email draft, and note. Preview makes no deliveries.
3. Choose **Sign in or create account** to get a private workspace via ChatGPT sign-in. **Save draft** keeps the workflow in your account. **Publish** creates a version you can run again.
4. To try a published workflow without connecting any apps, pick **Meeting recap** from Templates, then publish and run its form. It shows a copyable recap. Add **Save note** to keep the result in Relay Notes.

**My workflows** holds drafts and published workflows. **Run history** shows progress, results, and failed steps. In the published run form, **Copy as template** saves a reusable copy under **Templates → My templates**.

## Connect a Discord channel

1. In Relay, open **Connections** or select **Configure Discord webhook** on a Discord step.
2. In the Discord channel you manage, open **Edit Channel → Integrations → Webhooks → New Webhook**. Copy its webhook URL.
3. Back in Relay, enter a channel label and paste the URL. Choose **Save webhook**. Relay checks it with Discord before saving.
4. Publish and open the **Run form**. Running the form delivers the message to your selected Discord channel and adds a receipt in **Run history**.

Use the **Meeting follow-up** template to try different destinations. You can remove Gmail or another destination while editing. Steps with available destinations can finish even if another step fails. Find the failed step in **Run history** to retry it after connecting the destination.

The hosted demo uses a built-in recap. Google Docs, Sheets, and Gmail previews use sample inputs or destinations. Live Google actions need a configured Google OAuth project.

## Run Relay locally

Use Node.js 24 and npm.

```sh
npm ci
npm run dev
```

Open http://localhost:3000. The dev app starts with synthetic data and test connections. Use **Open test workspace** to test draft storage, publishing, retries and scheduling locally.

## Technical overview

- **Editor** uses React, TypeScript and React Flow. Steps have typed ports. A directed acyclic graph validator checks mappings and cycles before preview or publish.
- **Execution** uses a Worker and D1. Run forms execute immutable published versions. Steps store progress and sanitized receipts. Retry claims preserve completed branches and require confirmation after ambiguous writes.
- **Workspace and privacy** use the hosting platform’s sign-in to scope drafts, templates, runs, notes, and encrypted webhook settings to a stable user ID.
- **Delivery** distinguishes write-free preview from published runs. Discord webhooks are verified and encrypted, Gmail sending is opt-in, and Sheets writes use literal values.
- **Scheduling** supports timezone-aware weekday schedules with deduplication. On hosted deployments without native cron, a repository-scoped GitHub Actions identity can trigger due runs.

Run `npm run check`, `npm test`, and `npm run test:browser` to exercise the release. Playwright uses an installed Chromium or its own Chromium download. The hosted Worker is built with `npm run build:site`.

[Architecture and hosting setup](docs/deployment.md) · [Verification and screenshots](docs/verification.md) · [Builder screenshot](docs/screenshots/builder.png)
