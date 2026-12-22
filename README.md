<h1 align="center">pi-persona-flow</h1>

<p align="center">
  A read-only local dashboard for Pi instances, workers, tools and message traffic.
</p>

**This plugin is a viewer, not the `flow` tool.** The subagent workflow runs in
`pi-persona` with or without this viewer. Replay only redraws recorded events.
`/dashboard stop` disconnects the viewer for this session; it does not stop any work.

See what reporting Pi sessions are doing, live or in replay. Flow reads lifecycle telemetry
and draws the topology; it does not infer progress from an agent's prose.

[pi-persona](https://github.com/AeonDave/pi-persona) is the current rich producer. Flow also
works with any plugin emitting the vendor-neutral `pi:telemetry` v2 contract. It has no hard
dependency on pi-persona or [pi-persona-mind](https://github.com/AeonDave/pi-persona-mind).

When a producer reports a critic review, select its instance to see up to five recent
reviews in the inspector. Select a review to see the execution status, the critic's verdict
and, if reported, per-round defect counts. A missing check is not a fix. The viewer cannot
approve, retry or steer a run. It receives no drafts, findings or result links.

## Install

Requires **Pi 1.0.0+** and **Node.js 22.19.0+**. Windows, Linux and macOS are supported.

```bash
# Full-featured producer; optional if another plugin emits compatible telemetry
pi install npm:@aeondave/pi-persona

# Dashboard
pi install git:github.com/AeonDave/pi-persona-flow
```

For a reproducible install of this stable release, pin the tag:

```bash
pi install git:github.com/AeonDave/pi-persona-flow@v0.4.1
```

Restart Pi or run `/reload`. Flow attaches to one shared local service automatically,
without opening browser tabs. Open the dashboard once:

```text
/dashboard
```

`/dashboard` opens the calling session’s workspace. Keep that tab open. Its **Workspace** menu updates as other Pi sessions attach; switch projects,
then inspect their sessions, workers and workflows. The git install includes the compiled UI;
users do not need to run Vite or install a system service.

## Commands

```text
/dashboard         start and open the dashboard
/dashboard open    open the running dashboard
/dashboard serve   attach or retry immediately without opening a browser
/dashboard status  show the current authenticated URL
/dashboard stop    detach this session, including a pending attachment
```

To prevent this Pi run from starting or attaching to the viewer:

```bash
pi --no-flow
```

The opt-out applies to `/dashboard` too. Start a new Pi run without it to enable Flow again.
The old `--flow` flag and `PI_PERSONA_FLOW_AUTOSTART` setting are no longer used.
This does **not** disable another plugin's telemetry producer: an enabled viewer can still
read its compatible workspace logs. It is a viewer opt-out, not a telemetry privacy switch.

In interactive Pi, Flow shows **● Flow** in the standard footer without putting the launch
URL above your prompt. With a compatible [pi-theme-1337](https://github.com/AeonDave/pi-theme-1337)
frame, left-click **● Flow ↗** on the lower-right border to open this workspace in the shared
dashboard. **◌ Flow** means reconnecting and **! Flow** means unavailable; neither opens a
browser. If the terminal does not forward mouse events, the frame is too narrow or another
theme owns it, use `/dashboard`. Neither extension requires the other.

Use `/dashboard status` to reveal the authenticated link on demand. A bare
`http://127.0.0.1:7874` loads the page but cannot authenticate the API. The random,
case-sensitive launch code is retained across service restarts, so an open dashboard can
reconnect automatically. If the port changes, the next click uses the new address.

Default port: `7874`; set `PI_PERSONA_FLOW_PORT` to override it (`0` asks the OS for a port).
When pi-persona is installed, Flow also reads its version-1 `persona/settings.json` preferences
without writing them: `flowEnabled` controls automatic attachment, `flowPort` selects the desired
port and `flowIdleMs` (50–60,000; default 60,000) selects the desired idle grace. The existing
`PI_PERSONA_FLOW_PORT` and `PI_PERSONA_FLOW_IDLE_MS` environment variables override saved values.
`flowEnabled: false` disables automatic attachment, not an explicit `/dashboard serve`; `--no-flow`
always opts that Pi run out. Port and idle choices apply only when a new shared service starts,
never to one already running. If the requested port is occupied, Flow chooses an available loopback port.
Simultaneous starts elect **one detached service per Pi agent directory**, with one URL and
launch code. Closing the first Pi, or running `/dashboard stop`, does not stop the others.
On first startup, the service allows up to 15 seconds for its first authenticated client; this lets
even a short idle preference survive a slow cold start. After a client has connected, the service
exits after the configured idle grace with no attached Pi sessions and no dashboard SSE connections.
An open dashboard keeps the service alive and can review retained work. No OS-wide daemon is installed.
Delegated workers do not attach as extra supervisors. Headless autostart announces its URL on
stderr, keeping JSON/RPC/print stdout clean. Flow automatically retries failed startup and lost
connections with bounded backoff, starting a replacement service when needed. No recovery command
is required; `/dashboard serve` requests an immediate attempt. The Pi footer reflects connection state
and the optional frame action becomes available again after recovery. Pending live events stay within a bounded buffer;
overflow is reported, and compatible file-backed history remains available after reconnecting.

Each workspace has a separate event store, file tailer, replay cursor and graph. Changing it
resets scoped filters, replay and selection; old requests cannot populate the new view.
The menu lists up to 32 active/recent workspaces and shows attached-session counts (not worker
counts); the service admits up to 256 attached sessions. New active workspaces never evict
another active workspace.

File-backed aggregation requires the same workspace identity and agent directory. Flow
uses Pi's explicit `--agent-dir` / `PI_CODING_AGENT_DIR` first, then `PI_AGENT_DIR`, then the host default.
Exocom does not merge workspaces: a foreign-workspace peer can appear in traffic/presence,
but its private agents and tools are not imported into this workspace's graph. To inspect the
other workspace's own data, select it in the menu after one of its Pi sessions attaches.

## Reading a session

1. The header counts **all attached Pi sessions** across this profile's workspaces,
   including sessions without a telemetry producer. The workspace menu shows the count
   per workspace. Opening from a particular session does not filter to that session.
   **Streams** counts reporting streams in the selected graph, including other producers.
   Filtering the graph or entering replay does not change the live attachment count.
2. **Scope** narrows the graph by instance, persona or message channel. Use the search field
   to find a session, worker or tool by name or ID, or a worker by model. Enter opens the
   first match; Escape clears the query. On a phone, use the left panel button.
3. **Needs attention** opens the alert center and isolates affected branches on the map.
   The first number is unacknowledged in this scope. A **+N** means other workspaces
   have live signals. Select a workspace in the panel to inspect its own alerts.
4. **Review** freezes the latest 120 positions. Step with the arrows or scrub the slider.
   Completed sessions remain inspectable. A scope missing at an earlier position is marked
   **Not present** rather than silently broadened. The event label describes the selected position,
   not the newest event. A partial-replay notice warns about missing sequences or a full
   5,000-event history window: an older node may no longer be reconstructible.
   Returning to **Live** stops playback and catches up. Escape closes an open panel.

## Reading alerts

- **Active** prioritizes failed agents, agents explicitly waiting for a supervisor,
  context pressure (90% or more), failed/rejected deliveries and repeated tool failures.
  For a wait, the elapsed time uses the latest recorded signal from that stream.
- **Trace** follows the exact agent and its calls or the group of failed calls. **Traffic**
  follows a specific message or a worker's exact Intercom endpoint, never a guessed alias.
  **Usage** selects the reporting session. **Locate** returns to the map and centers the
  node or the call's owner. **Inspect** shows retained details. Reply or intervene in Pi,
  not in this viewer.
- The check mark moves an active item to **Acknowledged**. Restore it with the undo arrow.
  This is a local reading list (up to 2,048 marks in this tab, cleared on reload); it
  does not resolve work, change another viewer or send data to Pi. A new episode
  reappears. The terminal badge and other-workspace counts show raw active signals,
  including any already viewed here, because acknowledgment never leaves the tab.
- **History** includes isolated tool failures, past waits, earlier context pressure and
  offline streams. Two failed calls of the same tool for the same owner form one alert;
  another failure refreshes it. A successful call in that group or a terminal worker
  retires it. No single failed call means its agent failed. History is bounded by the
  retained events and entities, not a record of every past incident.
- During replay, **Recorded signals** follows only the frozen prefix, with no live
  cross-workspace summaries and no acknowledgment controls.

## Map, Trace, Traffic and Usage

- **Map** follows live presence, or the topology at the replay cursor. Select a node
  to highlight its routes. **Finished agents** keeps completed branches visible under
  live sessions without reviving stopped sessions. Arrows show direction. A × badge counts retained observations
  for a route, not unique deliveries. Select a channel in the map legend to open
  its traffic history. A removal without a reported outcome is marked **removed**,
  not **done**. The canvas can omit routes in a dense graph or
  when an endpoint is unknown; **Traffic** still lists the underlying observations.
- **Trace** includes completed agents and calls. Rows are ordered by the last recorded
  update. A bar joins the start and latest observation along the workspace event index,
  **not** a shared clock. A single mark may mean the start is missing. Select a row for
  its exact owner and tool history. **Background** separates `monitor`, `timer` and
  `script` calls from other tools. While attached, Flow also shows structured Persona v2
  receipts: a timer's planned fire time, a process deadline, or the sampled outcome
  when a result was looked up. A deadline isn't completion. An exit isn't necessarily
  success. Missing receipts, cancellations without an ID, and actual timer wakes are
  not reconstructed. Flow never polls a job or reads its log.
- **Traffic** shows Intercom and Exocom observations, reporting stream, raw endpoint IDs,
  wire and reply metadata. Search a wire ID to find observations referring to it.
  A match is not proof of delivery. The sender and receiver retain separate histories.
- **Usage** breaks down observed input, output, cache reads and writes by source and Pi
  session. The inspector shows the same counters for a selected Persona session.
  Prices are reported USD, not estimated from model names; missing prices are distinct
  from reported zero. A partial amount includes only priced samples. The two tables
  are different groupings of the same observations; do not sum them.

The ledgers include retained history for closed streams. Usage and job observations
come from new Pi `message_end` events while this viewer is attached. They are kept in
the service's bounded in-memory event window, **not** added to Persona's logs. Detaching,
queue loss, expiry or restarting the service can leave gaps. No prior session file is
opened to backfill them. Usage includes assistant messages and explicit `toolResult.usage`
(which can include delegated work); it excludes unreported worker spend and is not a
per-worker or provider billing ledger. Standalone Pi observations are visible without a
session filter. For scoped views only the corresponding `pi-persona` stream qualifies,
not a different producer that happens to use the same session ID. The channel filter
applies to messages only.

## What you see

- Reporting Pi/plugin instances: display name, persona/model when supplied, context pressure
  and liveness.
- Nested workers, councils and flow phases, with their tool calls.
- Intercom traffic within one supervisor's run and exocom traffic between independent sessions.
- A bounded event timeline with live view and replay.
- A selected-node inspector with tool history and safe traffic metadata: direction, channel,
  size, reply linkage and time.

Exocom transport IDs (`wireId`) are separate from stable telemetry-row IDs. Queued and terminal
updates reuse one row; reply references use the transport ID. IDs are exposed as metadata,
never recovered by guessing from message text or timestamps.
Optional correlation fields appear only when the installed producer emits them; older producers
remain compatible without those fields.

Names and aliases are shown when telemetry identifies the endpoint exactly. Raw routing IDs
remain available in the route's tooltip. Unknown engine handles stay raw: a matching bare
agent name is not enough to identify an older run safely. Tools without a known owner
remain under their stream, marked **Unresolved** with their reported agent ID. A tool
inspector lists only calls with the same exact owner key.

Duplicate supervisor names are disambiguated in the instance selector. The graph scrolls
when many instances or workers exceed the viewport. Inspector lists disclose their limits
and can reveal more retained items.

Replay follows **recorded ingestion order**, preserving per-stream sequence order. It is
not a globally synchronized wall-clock timeline: historical files can arrive in batches,
and different processes can have skewed clocks. Counts describe the retained event window
(up to 5,000 events), not lifetime totals. The dashboard-link indicator reports its SSE
connection, not the health of every worker.

Agent elapsed time uses the latest recorded signal from its own producer/session, or its explicit
end time. It is not a viewer wall-clock estimate; replay does not keep advancing a historical run.

`waiting` means the **producer explicitly reports a pending supervisor reply**. Flow does
not mistake an old ask for a stalled worker or infer waiting from tool output. A producer
that omits the status cannot supply that distinction.

When a stream stops reporting, LIVE view hides its stale card, including producers that
emit only agent/tool events. Its recorded work stays intact for REVIEW; fresh activity
restores liveness. Instance and agent status are separate: loss of a heartbeat does not
rewrite a running agent as failed.

Selecting an instance scopes traffic to that stream and the peers it observed. Exocom from
unrelated instances does not leak through. Traffic animates only while a send is `queued`;
delivered history stays still. Reduced motion disables the animation, and an idle canvas
does not run a continuous animation loop.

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
A separate Node 26 job checks out a pinned Persona development revision alongside Flow,
compares their wire corpora and exercises the real producer, a delegated worker, a timer and
usage with Persona's locked SDK. Review the Persona commit and SDK version together when
updating that job. The newer Node requirement belongs to Persona's current development tree,
not to standalone Flow. Root overrides address transitive development dependencies pinned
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

After packing and extracting into a temporary directory, run
`node --import tsx scripts/qualify-package.ts <package>/src/extension.ts` from this checkout to
verify the host loader, shipped web assets and shutdown independently of source-tree resolution.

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

Producers emit bounded semantic metadata, never prompts, model output, tool arguments,
paths, secrets or message bodies. Unknown namespaced events retain the envelope but project
their unregistered payload to `{}`. Flow's own v2 observer uses producer `pi-persona-flow`,
a fresh attachment ID as stream ID and a separate Pi session reference. Its
`flow.usage` and `flow.job` payloads have closed schemas. They do not create a Pi
instance or advance another producer's sequence or liveness. No labels, process output,
message content, tool inputs or raw result details are forwarded by this observer.

Key files:

- `shared/protocol.ts`: wire vocabulary and parser.
- `src/tailer.ts`: appended JSONL ingestion.
- `src/event-store.ts` and `src/reducer.ts`: dedupe, bounded replay and graph state.
- `src/server.ts`: loopback static/API/SSE server.
- `src/service/`: authenticated attachment, startup election and detached service lifecycle.
- `src/extension.ts`: thin Pi adapter, bounded live-event batches and commands.
- `web/src/state.ts`: dashboard transport, scoped projections and frozen replay.
- `web/src/layout.ts` and `GraphCanvas.tsx`: topology geometry, keyboard-accessible nodes and
  a viewport-sized canvas for connectors. `Navigator.tsx`, `Inspector.tsx` and `Timeline.tsx`
  are read-only views. The compiled React UI ships in `dist/web`.

The accepted [shared-service design](docs/SHARED_SERVICE.md) documents identity, leases,
shutdown, HTTP contracts and qualification boundaries.

## Security

The server binds only to `127.0.0.1`. A four-character Base62 launch code gates API and SSE;
a port-specific `HttpOnly` cookie keeps the browser connected. Arbitrary Host headers are
rejected; assets are same-origin, with CSP and no wildcard CORS or external fonts.

Concurrent SSE clients and slow-reader buffers are bounded. File ingestion bounds unfinished
lines, deduplicates bus/file copies, and caps retained events, messages and stream projections.
Windows browser launch uses `rundll32`, not `cmd /c start`.

Pi attachments use a separate long random control token in a private profile descriptor,
not the short browser code. Private registration/ingestion routes reject browser Origins;
the public workspace catalog contains IDs and safe labels, never absolute filesystem paths.

The short code is a convenience gate for a **read-only local service**, not strong
authentication. Treat other processes running as your user as trusted. Do not expose or proxy
the dashboard off-host.

[Changes](CHANGELOG.md) · [MIT license](LICENSE)
