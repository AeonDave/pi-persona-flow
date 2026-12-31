<h1 align="center">
  <img src="assets/banner.png" alt="pi-persona-flow — Live telemetry and replay for Pi" width="100%">
</h1>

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

Flow requires **Pi 1.0.0+** and **Node.js 22.19.0+** on Windows, Linux or macOS.
Current pi-persona releases require **Pi 1.12.0+** and **Node.js 26+**. Without pi-persona or
another compatible plugin, the dashboard shows only session counts and token usage.

Install the dashboard from [npm](https://www.npmjs.com/package/@aeondave/pi-persona-flow):

```bash
pi install npm:@aeondave/pi-persona-flow
```

Optional: install [pi-persona](https://github.com/AeonDave/pi-persona) for worker, tool and message telemetry:

```bash
pi install npm:@aeondave/pi-persona
```

| Dashboard source | Install |
|---|---|
| npm, pinned | `pi install npm:@aeondave/pi-persona-flow@0.4.4` |
| Git, latest | `pi install git:github.com/AeonDave/pi-persona-flow` |
| Git, pinned | `pi install git:github.com/AeonDave/pi-persona-flow@v0.4.4` |

Use **one source** for the dashboard. If switching from Git or a local checkout, run
`pi list` and remove the previous Flow source with `pi remove <source>` first.

Restart Pi or run `/reload`. Flow attaches to one shared local service automatically,
without opening browser tabs. Open the dashboard once:

```text
/dashboard
```

`/dashboard` opens the calling session's workspace. Keep that tab open: its **Workspace** menu
updates as other Pi sessions attach. The install includes the compiled dashboard, so there is
nothing else to build or install.

## Update, turn off or uninstall

```bash
pi update npm:@aeondave/pi-persona-flow
```

For a Git install, use `pi update git:github.com/AeonDave/pi-persona-flow` instead.
A pinned install stays on its version or tag; run `pi install` with the new version or tag to move it.
A running dashboard keeps the old version. Close every Pi session and dashboard tab, wait about a minute,
then start Pi again.

To stop Flow from connecting by default, turn off **Attach Flow by default** in
`/persona-settings`. Without pi-persona, create `~/.pi/agent/persona/settings.json`:

```json
{ "version": 1, "preferences": { "flowEnabled": false } }
```

Then restart Pi or run `/reload`.

To uninstall:

```bash
pi remove npm:@aeondave/pi-persona-flow
```

For a Git install, use `pi remove git:github.com/AeonDave/pi-persona-flow` instead.
Also remove `--no-flow` from your scripts, because Pi rejects flags that no extension registers.
Once all Pi sessions and dashboard tabs are closed, you can delete `~/.pi/agent/persona-flow/`.

## Commands

```text
/dashboard         connect if needed and open the dashboard
/dashboard open    same as /dashboard
/dashboard serve   connect now without opening a browser
/dashboard status  show the link, including its access code
/dashboard stop    disconnect this session only
```

To prevent this Pi run from starting or attaching to the viewer:

```bash
pi --no-flow
```

This also blocks `/dashboard` for that run. It turns off only the viewer: pi-persona and other
plugins keep writing telemetry, and another session with Flow can show it.
Remove the old `--flow` flag from your scripts, because Pi rejects it.
`PI_PERSONA_FLOW_AUTOSTART` has no effect.

In interactive Pi, the footer shows **● Flow** when connected, followed by the number of active
alerts across all workspaces, if any. **◌ Flow** means reconnecting and **! Flow** means unavailable.
With [pi-theme-1337](https://github.com/AeonDave/pi-theme-1337), you can also click **● Flow ↗** on
the lower-right border. If the click does nothing, use `/dashboard`.

`/dashboard status` shows the link with its access code. `http://127.0.0.1:7874` without the code
works only in a browser that has already opened the full link.

### Settings

| Setting | Default | Environment variable | Meaning |
|---|---|---|---|
| `flowEnabled` | `true` | none | Connect Pi sessions automatically. When `false`, `/dashboard` and `/dashboard serve` still connect. |
| `flowPort` | `7874` | `PI_PERSONA_FLOW_PORT` | Preferred port; `0` lets the system choose. If it is taken or the system refuses it, Flow uses a free port. |
| `flowIdleMs` | `60000` | `PI_PERSONA_FLOW_IDLE_MS` | How long the service stays up after the last session and dashboard tab close (50–60000 ms). |

With pi-persona, change these in `/persona-settings`. They are stored under `preferences` in
`~/.pi/agent/persona/settings.json`, which Flow only reads. Environment variables take precedence.
Restart Pi or run `/reload` after a change. Port and idle changes then apply the next time the
service starts.

### How it runs

Pi sessions that use the same agent directory (normally `~/.pi/agent`) share one background service
and one link. Closing a session does not affect the others. Nothing is installed system-wide. If the
connection drops, Flow reconnects by itself. If the service crashes, the windows start one
replacement together. A slow response or a workspace catching up on history does not restart
the service. Flow talks to it directly, even when Pi uses an HTTP proxy.

After connecting, brief interruptions show in the footer. If an interruption lasts five seconds,
Flow warns once rather than repeating the message on each retry. A warning that the live queue
is full means some events were dropped. The alert count next to **● Flow** is separate: it counts
activity that needs attention across all workspaces, not connection errors.

In JSON and print mode, Flow writes the link to stderr so stdout stays clean. In RPC mode, use
`/dashboard status` to get it. Workers started by pi-persona are not counted as sessions.

The service reads telemetry logs changed in the last 24 hours; older sessions do not appear. Token
usage is kept in memory and is lost when the service stops.

Each project folder is a separate workspace. The menu lists up to 32, and the service accepts up to
256 sessions. Switching workspace resets filters, replay and selection. Messages between independent
Pi sessions (Exocom) can show a peer from another workspace, but not its workers or tools; select
that workspace to see them.

Flow uses the agent directory from `--agent-dir` or `PI_CODING_AGENT_DIR`, then `PI_AGENT_DIR`, then
Pi's default.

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
  reappears. The Pi footer count and other-workspace counts show raw active signals,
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
  `script` calls from other tools. While connected, Flow also shows what these pi-persona
  tools report: a timer's planned fire time, a process deadline, or the sampled outcome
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

pi-persona reports metadata only: no prompts, model output, tool arguments, paths, secrets or
message bodies. For every plugin, Flow keeps only the known fields of known events. Entries in
a peer list can keep extra fields, except those with sensitive names. Names and labels are shown
as the plugin sent them.

[Changes](https://github.com/AeonDave/pi-persona-flow/blob/main/CHANGELOG.md) · [Development](https://github.com/AeonDave/pi-persona-flow/blob/main/docs/DEVELOPMENT.md) · [Service design](https://github.com/AeonDave/pi-persona-flow/blob/main/docs/SHARED_SERVICE.md) · [MIT license](https://github.com/AeonDave/pi-persona-flow/blob/main/LICENSE)
