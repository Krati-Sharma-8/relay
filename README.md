# Relay

Relay is a visual workflow studio for repeatable team tasks. Use a form, Google Doc or Sheet to start a workflow. Transform the input once, then route the result to Discord, Gmail, Google Sheets, Relay Notes or a copyable result.

![Relay workspace](docs/screenshots/workspace.png)

## Run locally

Use Node.js 24 and npm.

```sh
npm ci
npm run dev
```

Open http://localhost:3000. The startup command builds the frontend, applies the local D1 migrations, and runs the Worker with deterministic fixtures. It does not require external accounts or make outbound deliveries. Local Relay Notes and version history use the local D1 database. The browser keeps draft graphs and the latest saved draft positions.

### Try meeting follow-up

1. Select **Try meeting follow-up** and click **AI recap** to highlight its three outgoing branches.
2. Open **Preview**, replace Friday with Monday in the notes, and select **Run preview**. The Discord post, Gmail draft and note previews all reflect Monday.
3. Select **Save draft**, then reload and reopen the workflow from **Saved workflows**.
4. Select **Guest → Open test workspace** from the sidebar. Reopen the draft, select **Publish**, open **Run form**, and run the published version.
5. Open the saved note from its receipt. Use **Run history** to see the version and per-step results.
6. To see recovery, choose **Connections → Gmail fixture response → Reject draft**. Run the published form and inspect its partial failure. Change the response to **Accept draft**, then use **Retry step**. The original recap, Discord receipt and Relay note stay in place.

[Builder](docs/screenshots/builder.png) · [Destination preview](docs/screenshots/destination-preview.png) · [Partial failure](docs/screenshots/partial-failure.png) · [Mobile workspace](docs/screenshots/mobile-workspace.png) · [Mobile settings](docs/screenshots/mobile-settings.png)

### Make a workflow

Add or drag steps onto the canvas. Drag between compatible ports or open a destination step and choose each upstream field under **Input mappings**. In a formatter, name the input fields and insert them with the field chips. Connect each required field before previewing or publishing. Use the ordered list and step settings on narrow screens.

A draft edit stays local until it is published as a new version. The private run form and schedule always use the current published version. **Copy as template** makes a new draft with provider resource settings, previous form text and explicit send consent cleared.

## Verify

```sh
npm run check
npm test
npx playwright install chromium
npm run test:browser
npm run build
```

The browser suite starts a separate Worker with a temporary D1 database. Set `RELAY_CAPTURE=1` to regenerate the screenshots. An existing compatible Chromium is selected automatically on Linux when available. Set `CHROMIUM_PATH` to override it.

[Release evidence and outstanding live checks](docs/verification.md) · [Free deployment and connection setup](docs/deployment.md)
