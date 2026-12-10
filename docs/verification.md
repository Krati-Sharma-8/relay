# Relay release verification

The clean-session browser journey starts from the workspace, edits the fixture to say Monday, checks all three destination payloads, saves and reopens a draft, publishes version 1, runs its private form, and opens the saved note and history. All test inputs and provider references in the screenshots are synthetic.

| Command | Result |
| --- | --- |
| `npm ci` | Lockfile installation verified |
| `npm run check` | TypeScript passed |
| `npm test` | 25 passed, 0 failed |
| `npm run test:browser` | 8 passed, 0 failed in Chromium |
| `npm run build:site` | Production Worker and migrations packaged |

## Scenario evidence

| Scenario | Observed behavior |
| --- | --- |
| Creative composition | Created a blank workflow, branched one text input, made a two-field join, used a keyboard mapping, duplicated a formatter, removed a note destination, renamed the source field, saved, reloaded and previewed the joined output. |
| Fan-out | A single executed AI step fed each destination. Changing Friday to Monday updated Discord, Gmail, Notes and an additional Sheets row, each with its own payload. |
| Partial retry | Gmail rejected a draft while Discord and Notes completed. Retry passed after switching the Gmail fixture back to success. The original AI step, Discord receipt and note set were identical before and after retry. An unknown delivery required the destination checkbox. |
| Preview boundary | The fixture contract recorded zero Discord posts, Gmail drafts or sends, sheet appends and Notes writes. Public requests to owner-only routes were rejected. |
| Save and publish | A draft edit continued to run the published v1 graph. Publishing v2 changed the transformation and removed Gmail. The template-copy test cleared old inputs and destination credentials. |
| Scheduling | The local Worker cron handler ran without browser tabs, deduplicated replayed ticks, honored an India timezone boundary, used the published snapshot, skipped empty rows, recorded Gmail rejection beside successful Discord, and resumed after pause. The successful digest recorded fixture receipt `fixture-discord`. |
| Privacy and limits | Verified oversized input, invalid graph mappings, atomic reservations, workspace isolation, encrypted connection storage, and grant refresh. Saved drafts and templates were available to the same account in a fresh browser session. |
| Reverse proxy | Verified preview, sign-in, and publish with the configured external origin. A foreign origin and forged proxy headers were rejected. |
| Visual review | Captured layouts at 1440 and 390 pixels. Long step names wrap at desktop size. Mobile renders an ordered list and a full-width settings sheet. |

## Provider verification

| Provider or platform | Status | Outstanding check |
| --- | --- | --- |
| Workers AI text | Fixture-tested only | On an authorized Workers Free account, preview changed facts and confirm the requested sections and account quota. |
| Google Docs and transcript documents | Fixture-tested only | Authorize the Google files grant, select a designated Doc in Picker and compare extracted text. |
| Google Sheets read and append | Fixture-tested only | Select a designated sheet and tab, read a dated row and confirm one literal append in the test tab. |
| Gmail draft | Fixture-tested only | Authorize an invited Gmail tester and check the resulting artifact in Drafts. |
| Gmail send | Fixture-tested only | Obtain authorization for a designated test recipient, opt in on the published step, and confirm one message. |
| Discord | Fixture-tested only | Configure a designated webhook and verify one message and a redacted provider receipt. |
| Scheduled deployment | Hosted scheduler call verified | The authorized GitHub Actions tick returned `runsStarted: 0`. The local suite exercised due runs with synthetic rows. A real connected scheduled digest needs designated Google and Discord resources. |

Chromium loaded the public Site, found the account and Discord setup controls, and ran a database-backed guest preview. The hosted API also served the homepage and client assets. A public preview with Monday in place of Friday returned the three updated destination payloads. The platform sign-in route returned an authorization redirect. Guest attempts to publish or start real delivery were denied, including a request with forged platform identity headers. The built hosted Worker was exercised with two simulated platform identities. One identity saved a draft and template, published, ran its workflow and opened the saved note. The other identity could not read those records. The browser verified navigation into the platform sign-in flow. Completing the external account flow requires a signed-in visitor.

Google tester accounts, a designated Discord test webhook, and a Workers AI account were unavailable for live provider receipts. The public deployment uses the built-in recap and exposes Discord setup for signed-in users. [CI verification](https://github.com/Krati-Sharma-8/relay/actions/runs/48582804173) · [Hosted scheduler check](https://github.com/Krati-Sharma-8/relay/actions/runs/48583193072) · [Live website](https://relay-workflow-studio.aridpin2.chatgpt.site/)

## Screenshots

[Public workspace](screenshots/live-workspace.png) · [Local workspace](screenshots/workspace.png) · [Builder and selected AI step](screenshots/builder.png) · [Destination preview](screenshots/destination-preview.png) · [Partial Gmail failure](screenshots/partial-failure.png) · [Mobile workspace](screenshots/mobile-workspace.png) · [Mobile settings](screenshots/mobile-settings.png)
