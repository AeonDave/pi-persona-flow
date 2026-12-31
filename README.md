<h1 align="center">
  <img src="assets/banner.png" alt="pi-persona-flow — Live telemetry and replay for Pi" width="100%">
</h1>

<p align="center">
  A read-only local dashboard for <a href="https://github.com/AeonDave/pi-persona">pi-persona</a>:
  sessions, workers, tools, messages, tokens and costs.
</p>

> **Requires [pi-persona](https://github.com/AeonDave/pi-persona).** Install it first: it reports the
> sessions, workers, tools and messages that Flow draws. Without it the dashboard opens, but Map,
> Trace and Traffic stay empty and you see only session counts and token usage.

**This plugin is a viewer, not the `flow` tool.** The subagent workflow runs in
`pi-persona` with or without this viewer. Replay only redraws recorded events.
`/dashboard stop` disconnects the viewer for this session; it does not stop any work.

See what reporting Pi sessions are doing, live or in replay. Flow reads lifecycle telemetry
and draws the topology; it does not infer progress from an agent's prose.

Use it to answer five questions: what Pi is doing, where the tokens go, how much is reported and
for what, what is failing, and which data is missing.

pi-persona works without Flow. [pi-persona-mind](https://github.com/AeonDave/pi-persona-mind) and
[pi-theme-1337](https://github.com/AeonDave/pi-theme-1337) are optional. Another plugin can also
appear in Flow if it emits the open
[`pi:telemetry` v2 contract](https://github.com/AeonDave/pi-persona/blob/main/docs/TELEMETRY.md).

When a producer reports a critic review, select its instance to see up to five recent
reviews in the inspector. Select a review to see the execution status, the critic's verdict
and, if reported, per-round defect counts. A missing check is not a fix. The viewer cannot
approve, retry or steer a run. It receives no drafts, findings or result links.

## Install

You need **Pi 1.12.0+** and **Node.js 26+**, as current pi-persona releases do, on Windows, Linux
or macOS. Flow's own code runs from Pi 1.0.0 and Node.js 22.19.0.

1. Install [pi-persona](https://github.com/AeonDave/pi-persona), if you do not have it yet:

   ```bash
   pi install npm:@aeondave/pi-persona
   ```

2. Install the dashboard from [npm](https://www.npmjs.com/package/@aeondave/pi-persona-flow):

   ```bash
   pi install npm:@aeondave/pi-persona-flow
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
`/persona-settings`, then restart Pi or run `/reload`.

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

Change these in `/persona-settings`. They are stored under `preferences` in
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
   Select the connection label in the header to open **Telemetry health**. It separates
   the browser connection and live Pi counts from the selected workspace's unfiltered
   streams and event window. In Review, stream counts reflect the cursor, not the live map.
   A silent stream is not a failed worker. Silent streams and streams with sequence gaps
   are listed by name; select one to inspect it.
2. **Scope** narrows the graph by stream, persona or message channel. Use the search field
   to find a session, worker, tool or peer by name or ID, or a worker by model. Enter opens the
   first match; Escape clears the query. On a phone, use the left panel button.
3. **Needs attention** opens the signal panel and isolates affected branches on the map.
   The first number is unacknowledged in this scope. A **+N** means other workspaces
   have live signals. Select a workspace in the panel to inspect its own alerts.
4. **Review** freezes the latest 120 positions. Step with the arrows or scrub the slider.
   Completed sessions remain inspectable. A scope missing at an earlier position is marked
   **Not present** rather than silently broadened. The event label describes the selected position,
   not the newest event. A partial-replay notice warns about missing sequences or a full
   5,000-event history window: an older node may no longer be reconstructible.
   Returning to **Live** stops playback and catches up. Escape closes an open panel.
5. On the workspace timeline, **Previous signal** and **Next signal** jump to recorded
   failure, waiting and context-pressure markers. From Live, Previous starts at the most
   recent signal. The markers use the same frozen window as the slider, not the graph
   filters. They mark observations, not active alerts: a one-off error can have a marker
   without opening an incident. Consecutive reports of the same state are marked once
   per entity. Manual jumps pause playback.

## Following a node

Every view opens the same inspector, and the inspector leads back to every view. Select a
session, worker, call or peer anywhere, then use **Trace**, **Traffic** or **Usage** at the
top of the inspector to see only its rows there. A link appears only when that view holds
something for the node. **Back to …** returns to the view, selection and panel you started
from, even after several steps. These visits never change your Scope filters. In Review a visit
stays on its node, also before the node existed: the view is then empty, not widened.
Opening a stream from **Telemetry health** clears only the stream or persona filter that hides it.

- **Top tools** in the overview opens that tool in **Trace → Tools**, next to the others.
- A sample in the Usage chart links to its session and, when a receipt names it, to its run.
  A Usage row can show only its own samples in the chart.
- Message endpoints, observers and peers link to the session or worker they name exactly.
- A finished run shows what it cost when a result names it, and **Usage** opens its samples.
  Without a receipt the inspector says so instead of showing zero. **Attempts** lists every
  engine call behind the run, with model, outcome, cause, tokens and USD.
- When a producer stops reporting, the inspector keeps its last recorded state and says that
  silence is not a failure.

## Reading alerts

- **Active** prioritizes failed agents, agents explicitly waiting for a supervisor,
  context pressure (90% or more), failed/rejected deliveries and repeated tool failures.
  For a wait, the elapsed time uses the latest recorded signal from that stream.
- **Trace** follows the exact agent and its calls or the group of failed calls. **Traffic**
  follows a specific message or a worker's exact Intercom endpoint, never a guessed alias.
  **Usage** selects the reporting session. **Locate** returns to the map and centers the
  node or the call's owner. **Inspect** shows retained details. Reply or intervene in Pi,
  not in this viewer.
- After following a signal to Trace, Traffic or Usage, **Back to signals** restores the
  previous view, filters and signal tab. If the item is still there, it regains focus.
  Changing filters, workspace or replay position leaves this temporary investigation.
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
  its exact owner and tool history. If a stream explicitly stops before a call reports
  its outcome, the call has **no reported result**, not a failure. Losing a heartbeat
  alone does not close the call. **Background** separates `monitor`, `timer` and
  `script` calls from other tools. While connected, Flow also shows what these pi-persona
  tools report: a timer's planned fire time, a process deadline, or the sampled outcome
  when a result was looked up. A deadline isn't completion. An exit isn't necessarily
  success. Missing receipts, cancellations without an ID, and actual timer wakes are
  not reconstructed. Flow never polls a job or reads its log.
  **Trace → Agents** shows each worker with its subagents and own calls. Only a parent the
  producer reports creates a branch; a worker with an unknown parent stays at the top.
  In **Trace → Tools**, **Compare tools** lists calls, failures, mean and longest duration per
  tool. Select a row to see only its calls. Flow names the least reliable tool from five known
  outcomes, and the slowest from three measured calls; ties are not ranked.
  Filter by owner to compare failures with **known outcomes**.
  Two failures, three successes and one still-open call give **2 / 5**, not 2 / 6.
  The mean uses only reported durations; the count beside it tells you how many.
  Expand a group to inspect the individual calls. Flow groups the same tool within a
  worker run only when the retained events establish that relationship. Calls with
  uncertain ownership or missing starts stay separate. If a call ID is reused after
  a result, the earlier outcome appears inline rather than opening the new call's inspector.
- **Traffic** shows Intercom and Exocom observations, reporting stream, raw endpoint IDs,
  wire and reply metadata. Search a wire ID to find observations referring to it.
  A match is not proof of delivery. The sender and receiver retain separate histories.
- **Usage** starts **By session**. Sort by tokens to find the largest volume, **Reported USD**
  to compare known amounts, or **Missing amounts** to see where the comparison is uncertain.
  Expand a row for its breakdown. **By model**, **By source**, **By price origin** and
  **By delegated run** regroup the same observations; switching never adds consumption. When the session
  with the most tokens differs from the one with the largest reported amount, Flow
  highlights the difference if the comparison is clear.

### Reading Usage

- **Chart:** choose tokens, prompt size, cache reads or reported USD. **Prompt size** is
  everything sent for one response, cached or not: it grows as the context fills and drops
  after a compaction. Tool results and summaries can add up several requests, so they have none.
  Each bar is one sample in recorded order, not a time interval. The scale shows the maximum on the displayed
  page (up to 24 samples). A dashed outline means no amount; a flat line means zero.
  Select a bar, or use the arrow keys and Enter, to see the session, source, time,
  four counters and reported amount. Escape closes the detail. On narrow screens
  use **Inspect a sample** when the bars are close together.
- **Review sample** jumps to that exact observation, even if unrelated events
  came between samples. If it is outside the slider window, its details remain
  available until it leaves the retained log, but there is no jump. The chart and
  summary follow the same filters and stop at the replay cursor. An exact Pi session
  can still match a sample recorded before its Persona stream appeared. A persona filter
  requires evidence at the cursor; clear it to see samples without that evidence.
- **Observed** in the header is the time between the first and last sample in scope. Nothing
  before it was measured.
- **Input from cache** and **Average per 1M tokens** compare rows. The first is the cached
  share of what was sent, not a request hit rate or a saving. The second uses only samples
  with an amount and mixes token types with different prices. It is no model ranking.
- **Observed tokens** add uncached input, output, cache reads and cache writes across calls.
  A large cache read can make one session process more tokens while another reports a higher
  cost. A selected session's **context** is the last percentage reported for that stream,
  not the sum of tokens processed. The alert threshold is 90%.
- **Reported USD** uses the amount Pi provides. It can reflect model rates or provider
  accounting, not necessarily what you pay on a subscription. A reported zero can also
  reflect unconfigured rates. Flow never prices a call from the model name on a node.
  On Pi versions that report it, the amount is marked **Provider-reported** or
  **Catalog-priced** (Pi's list rate). Otherwise its origin stays unknown. Neither is an invoice.
- **Model** is the one each response names, or the requested one when Pi reports no other name.
  Changing model later does not rewrite earlier samples. **Reasoning** appears under Output
  when the provider reports it and is already counted there. A retry in the main session is
  its own sample, so a failed response keeps its model and any usage it reported.
- **Delegated run** uses the structured receipt on pi-persona's `intercom` and `delegate`
  results. One collected run gets its own row and a link to its node. A collected council is
  also one run: its amount covers every member. Batch and script totals cover several runs.
  Flow never divides either. A run can include retries on other
  models, so Flow does not assign its amount to one. A run you have not collected is missing
  here, not free. Flow lists finished runs that no receipt names; some may be inside a batch total.
- **Attempts** break a delegated run into its engine calls: a provider that failed before another
  answered, a council member re-run on the main model, a format correction. They come from
  pi-persona's telemetry log, so they also cover runs nobody collected and results collected while
  Flow was closed. They explain a run's total and are **never added** to Usage. Flow says when a
  result and its attempts differ, or when earlier attempts are no longer retained. This needs a
  pi-persona release after 3.2.1; with older ones you see the run total only. Child usage is
  counted once, on the result that reports it.
- **Partial** means only some samples have amounts. For example, **2 of 3** means one
  amount is missing, not that two thirds of the bill is known. Missing amounts do not
  count as zero. Shares in USD use only reported amounts. A full event window or a
  sequence gap is a separate warning about workspace history, not a count of lost samples.

The ledgers include retained history for closed streams. Usage and job observations
come from new Pi `message_end` events while this viewer is attached. They are kept in
the service's bounded in-memory event window, **not** added to Persona's logs. Detaching,
queue loss, expiry or restarting the service can leave gaps. No prior session file is
opened to backfill them. Usage includes assistant messages, explicit `toolResult.usage`
(which can include delegated work) and the usage of Pi's own compactions and branch summaries.
It excludes unreported worker spend and usage that Pi only writes to its session file, such as
a pi-persona handoff or cache warming. It is not a provider billing ledger. Standalone Pi observations are visible without a
session filter. For scoped views only the corresponding `pi-persona` stream qualifies,
not a different producer that happens to use the same session ID. The channel filter
applies to messages only.

## What you see

- Reporting Pi/plugin instances: display name, persona/model when supplied, context pressure
  and liveness.
- Nested workers, councils and flow phases, with their tool calls.
- Tokens and reported cost by session, model, source and delegated run, with what is missing.
- Intercom traffic within one supervisor's run and exocom traffic between independent sessions.
- A bounded event timeline with live view and replay.
- A selected-node inspector with tool history and safe traffic metadata: direction, channel,
  size, reply linkage and time.

Names and aliases are shown when telemetry identifies the endpoint exactly. Raw routing IDs
remain available in the route's tooltip. Unknown engine handles stay raw: a matching bare
agent name is not enough to identify an older run safely. Tools without a known owner
remain under their stream, marked **Unresolved** with their reported agent ID. A tool
inspector lists only calls with the same exact owner key.

Duplicate supervisor names are disambiguated in the stream selector. The graph scrolls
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
as the plugin sent them. Flow's own usage samples carry counters, an amount, provider and model
names, and a run ID. Names that look like an absolute path, URL, file or credential are dropped. This data
stays in the local service's memory; Flow keeps no usage history on disk.

[Changes](https://github.com/AeonDave/pi-persona-flow/blob/main/CHANGELOG.md) · [Development](https://github.com/AeonDave/pi-persona-flow/blob/main/docs/DEVELOPMENT.md) · [Service design](https://github.com/AeonDave/pi-persona-flow/blob/main/docs/SHARED_SERVICE.md) · [MIT license](https://github.com/AeonDave/pi-persona-flow/blob/main/LICENSE)
