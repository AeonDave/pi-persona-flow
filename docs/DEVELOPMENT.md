# Development

For contributors. The [README](../README.md) is the user guide.

## Local development

```bash
npm ci
npm --prefix web ci
npm run typecheck:all
npm run test:all
npm run build
npm audit --audit-level=low
npm --prefix web audit --audit-level=low
pi -e ./src/extension.ts
```

Rebuild after web changes: `dist/web` is shipped with the package. Tests include an isolated
**real Pi 1.0 SDK session**, authenticated HTTP access, shared-service election/attachment races,
workspace isolation, stale-stream recovery and web interaction regressions. CI runs on Windows,
Ubuntu and macOS at the Node 22.19.0 floor and also loads the current Pi SDK
pinned in the workflow.
A separate Node 26 job checks out a pinned Persona revision alongside Flow,
compares their wire corpora and exercises the real producer, a delegated worker, a timer and
usage with Persona's locked SDK. Review the Persona commit and SDK version together when
updating that job. The newer Node requirement belongs to Persona, not to standalone Flow. Root overrides address transitive development dependencies pinned
by the minimum SDK only. They do not upgrade a user’s Pi installation.

Keep `@types/node` on 22.x and jsdom on 29.x while testing at this floor. Update React and
React DOM together: their resolved versions must match exactly.

For browser acceptance, run `node --import tsx test-results/serve-fixture.mts`, open its printed
URL with Playwright CLI, then run `playwright-cli run-code --filename=scripts/browser-acceptance.cjs`.
It checks waiting/aliases, traffic, replay, safe payload projection and idle animation. Then run
`playwright-cli run-code --filename=scripts/browser-acceptance-many.cjs` for ten Pi sessions,
duplicate names, long inspector lists, scrolling and mobile layout. The fixture closes itself
after ten minutes. Run `scripts/browser-acceptance-activity.cjs` the same way to check
usage scope, replay, message search and background observations at desktop and phone widths.

For the actual shared service, run `node --import tsx test-results/serve-workspaces.mts` in an
interactive terminal, then run `scripts/browser-acceptance-workspaces.cjs` through Playwright CLI.
It checks two isolated workspaces with ten sessions, switching, replay reset, URL persistence and
responsive layout. Enter `add` in the fixture terminal to see a new workspace appear without reload.
Close its browser tab before entering `stop`, so the fixture can join idle shutdown and remove its
temporary profile.

To qualify an installed Pi host (optional second path loads the current pi-persona producer):

```bash
node --import tsx scripts/qualify-host.mjs <absolute-pi-package-root> [<absolute-pi-persona-extension-path> [<absolute-pi-theme-1337-entry>]]
```

The script tests the release you pass and reports its version. It uses temporary profiles
and a local synthetic model, not cloud credentials. It checks
default startup, `--no-flow`, clean headless stdout, authenticated HTTP and actual multi-session
producer/worker telemetry. Pass the optional theme's `src/index.ts` as the third path to
exercise the real framed editor and event bus with a test UI and an intercepted OS launch.
It is host-integration proof, not a live-provider quality test.

## npm package

Run `npm run build` before packing. It rebuilds the checked-in dashboard and generates
`dist/service.mjs` from `src/service/entry.ts` using the existing Vite toolchain. The latter is a
release artifact, not checked in. `npm pack` also rebuilds it via `prepack`. The npm archive
includes the Pi adapter and the JavaScript service, not the service's TypeScript entry.
No build, install script or extra runtime dependency is needed on users' machines.

Test the tarball **under node_modules**, not just in an extracted folder: native Node refuses
TypeScript stripping inside dependencies. The CI package step installs the archive offline with
peer resolution disabled, then runs this command from the checkout:

```bash
node --import tsx --import ./test/setup/hermetic-env.ts scripts/qualify-package.ts <prefix>/node_modules/@aeondave/pi-persona-flow/src/extension.ts
```

This checks the Pi loader, detached service, shipped web assets and idle shutdown. Publish the
verified archive with `npm publish ./aeondave-pi-persona-flow-<version>.tgz --access public`.

## Architecture

```text
Pi sessions + compatible telemetry producers
                    |
        one detached local service per Pi profile
                    |
       +------------+-------------+
       |                          |
  Workspace A                Workspace B
  Tailer + store             Tailer + store
       |                          |
       +------------+-------------+
                    |
        workspace-scoped snapshot API / SSE
                    |
       one dashboard, workspace menu and replay
```

The wire contract is version `2`. Legacy v1 `pi-persona:telemetry` files remain readable;
this is data compatibility, not support for pre-1.0 Pi hosts. Stream identity is
`(producerId, sessionId)`, so different plugins can reuse session IDs without collisions.

Unknown namespaced events retain the envelope but project
their unregistered payload to `{}`. Flow's own v2 observer uses producer `pi-persona-flow`,
a fresh attachment ID as stream ID and a separate Pi session reference. Its
`flow.usage` and `flow.job` payloads have closed schemas. They do not create a Pi
instance or advance another producer's sequence or liveness. No labels, process output,
message content, tool inputs or raw result details are forwarded by this observer.

`shared/usage.ts` owns the usage projection on both sides. Four counters are required.
`route`, `reasoning`, `costSource`, `outcome` and `receipt` are optional: drop an unusable one
and keep the sample. `reasoning` is part of `output`, never a fifth addend. `costSource` needs
Pi's `totalFromProvider` flag; its absence means unknown, not catalog. Pi sets the flag to `false`
when it combines mixed amounts, which does not prove a catalog price, so tool results carry no
origin. `route.basis` is `request` when Pi reports no different response model. A relative
`folder/name` cannot be told apart from a namespaced model ID. An older running service ignores the
new fields and rejects the new sources until it exits idle; the dashboard then reports a gap.

`src/receipt.ts` reads only Persona's structured result details. A run receipt needs exactly one
settled run and no nested calls. It names no model because a run can contain several attempts,
and it cannot tell a worker from a collected council: read the agent's `kind` in the graph.
A flow result always has nested calls and is always an aggregate. `scripts/qualify-host.mjs`
checks a delegate and a flow receipt against the real Persona producer, and that the worker's
`agent.attempt` events explain the receipt exactly.

`agent.attempt` is a common v2 event: one finished engine call of a node, before retries are summed.
The reducer keeps the last `MAX_ATTEMPTS` on the node and changes nothing else: an attempt never
sets a status, and one that follows `agent.removed` does not revive the node. `agent.added` starts
a new count, unless it announces a node that has already ended: that only reports how a removed
worker finished. Pruning a node counts its attempts on the nearest surviving ancestor, so a partial
breakdown is never shown as complete. `usage/attempts.ts` assigns attempts up to the run that pays, stops at a nested run,
and compares them with the receipts. Never add attempts to a usage total. An older service keeps the
event with an empty payload, so the reducer and the live stream (`bareAttempt` in `state.ts`) accept it. The Persona commit pinned in CI must
contain the event: update that pin, the shared corpus and both parsers together.
`session_compact` and `session_tree` supply native summary usage. Pi emits `appendUsage` entries
to its own listeners only, so extensions cannot observe them live.

Key files:

- `shared/protocol.ts`: wire vocabulary and parser.
- `src/tailer.ts`: appended JSONL ingestion.
- `src/event-store.ts` and `src/reducer.ts`: dedupe, bounded replay and graph state.
  `instance.stopped` ends unfinished calls without an outcome. Use `terminalTool(tool)`
  rather than testing a status string: a producer can use a custom in-flight label.
  The closing time is not a measured tool duration.
- `src/server.ts`: loopback static/API/SSE server.
- `src/service/`: authenticated attachment, startup election and detached service lifecycle.
- `src/extension.ts`: thin Pi adapter, bounded live-event batches and commands.
- `web/src/state.ts`: dashboard transport, scoped projections and frozen replay. Check
  capacity against the retained log (frozen during review), not the shorter cursor prefix.
  Sequence gaps come from the graph at the cursor. When replaying a full window, only
  interior jumps count: a stream's first frames may simply have expired. Neither the
  capacity warning nor a gap measures price coverage.
- `web/src/observations.ts`: trace rows and four additive usage counters.
  `usage/select.ts` defines usage scope for the chart, ledger, map and inspector.
  With no instance/persona filter, standalone Pi observations remain eligible. Each
  chart point keeps the workspace, observer stream, sequence and event ID as its
  key. A jump looks that key up in the slider and freezes the displayed log before
  moving the cursor. Neither sorting nor filtering changes the event position.
- `web/src/trace/tool-report.ts`: count outcomes from retained finish events and
  group only proven runs. Session and worker lifecycle boundaries or a sequence
  jump invalidate continuity. A missing duration contributes no measurement.
  A new start after an explicit result proves a separate invocation of a reused
  call ID. Keep the prior result inline, never route it to the newer inspector.
  Overlapping starts with that ID are ambiguous and cannot establish a group.
  The report also carries statistics per tool name; `compareTools` states a leader only
  with enough evidence and no tie.
- `web/src/trace/agent-tree.ts`: agents linked by `parentKey` within one stream, never by
  name. Members of a cycle all become roots. `AgentTree.tsx` renders the flattened lines.
- `web/src/App.tsx` owns one `Visit`: the temporary focus behind an alert, a node or a tool,
  with the place it started from. Each has a new ID, which remounts the target view. It stays
  through Review even before its stream exists; an alert's visit ends on a manual seek.
  Add new cross-view links through it instead of writing
  filters. `messageBelongsToSelection` decides the traffic of a node in both the inspector
  and Traffic. `TimelineView.gapStreams` is the only rule for known gaps.
- `web/src/timeline-signals.ts`: recorded markers on the workspace slider, not
  the incident rules in `src/attention.ts`. `TelemetryHealth.tsx` distinguishes live
  attachment counts and transport status from stream and history evidence.
- `web/src/usage/report.ts`: group the same samples by session, model, source, price origin
  or delegated run. `usage/efficiency.ts` holds cached share and average rate, over priced
  samples only. `usage/receipts.ts` joins a receipt to its node by exact run ID and lists ended
  runs that no receipt names. `usage/breakdown.ts` holds the parts that must not enter the totals. Sort the full set before pagination, and count amounts present (including zero).
  `usage/format.ts` owns USD and share formatting. `usage/insight.ts` compares session
  leaders only when the data distinguishes them and describes a token category
  only when it accounts for more than half of the volume. `Usage.tsx` composes the ledger;
  its summaries also serve the map and inspector.
- `web/src/layout.ts` and `GraphCanvas.tsx`: topology geometry, keyboard-accessible nodes and
  a viewport-sized canvas for connectors. `Navigator.tsx`, `Inspector.tsx` and `Timeline.tsx`
  are read-only views. The compiled React UI ships in `dist/web`.

The accepted [shared-service design](SHARED_SERVICE.md) documents identity, leases,
shutdown, HTTP contracts and qualification boundaries.

Exocom transport IDs (`wireId`) are separate from stable telemetry-row IDs. Queued and terminal
updates reuse one row; reply references use the transport ID. IDs are exposed as metadata,
never recovered by guessing from message text or timestamps.
Optional correlation fields appear only when the installed producer emits them; older producers
remain compatible without those fields.
