# Shared local dashboard service

- Status: accepted
- Date: 2026-10-19

## Outcome and boundaries

One already-open browser page discovers newly opened Pi workspaces and can switch among their
sessions and workflows. Ten concurrent Pi clients share one local service rather than ten listeners
and duplicate scans. Ending the first Pi must not end the other clients' dashboard.

The service is per canonical agent directory (one user/profile), not a system-wide Windows/systemd
installation. It is a detached Node process, launched lazily by the extension. No runtime dependency
on Pi or tsx is allowed in that process. Git and local checkouts use Node 22.19+ native erasable
TypeScript. The npm package ships the same service as `dist/service.mjs` because native Node
does not execute TypeScript under `node_modules`.
Node-only modules own HTTP, files, stores and leases; Pi lifecycle/UI stays in `src/extension.ts`.
Keep Pi 1.0 minimum-host tests and separately qualify the current Pi release pinned in CI.

## Contracts

`shared/workspaces.ts` is the shared type boundary. Private registration includes cwd, workspace hash,
Pi session ID, a per-attachment random client ID and PID. The workspace ID remains `workspaceHash(cwd)`
from the existing producer contract; the label is a bounded basename, not an absolute path. Canonical
agent-dir resolution happens in the Pi adapter (explicit Pi profile, then `PI_AGENT_DIR`, then Pi default) and is passed to the
service. It never accepts an arbitrary agent directory from a browser request.

- `GET /api/workspaces`: browser-authenticated `WorkspaceCatalog`, no paths/control secrets.
  Optional `attentionCount` on a workspace is an aggregate only, never foreign graph details.
- `GET /api/snapshot?workspace=<id>`: only that workspace's EventStore and cursor.
- `GET /api/stream?workspace=<id>&after=<cursor>&streamEpoch=<epoch>`: only that workspace's
  snapshots/deltas. Shared-service snapshots carry an independent public `streamEpoch`; SSE event
  IDs are `<epoch>:<cursor>`. An initial join forwards its HTTP snapshot's epoch; EventSource
  reconnects with its last event ID. A missing or obsolete epoch forces an authoritative snapshot,
  replacing the old graph and cursor before accepting events from the new daemon. Legacy standalone
  servers retain numeric event IDs. The public epoch belongs to an individual store. Evicting a
  workspace ends all streams on that store. Recreating it in the same service mints a different
  epoch, so even an identical numeric cursor cannot reuse the previous graph.
- A missing workspace parameter uses the catalog default; an unknown explicit ID returns 404,
  never another workspace's data. Existing single-store server adapters expose one `local` workspace.
- `GET /internal/status`: private control authentication, returns `{ protocol: 1, serviceId }`.
- `POST /internal/register`: body `WorkspaceRegistration`, returns `{ workspaceId }`.
- `POST /internal/heartbeat`: body `{ clientId }`; unknown registration returns 404.
  A successful heartbeat may also return the aggregate `attentionCount` across retained
  workspaces. Omission (including older services) displays no badge. No new polling loop.
  Counts use the same live rules as the viewer, cached by graph identity. Browser-only
  acknowledgments are never written back or included in the service protocol.
- `POST /internal/unregister`: body `{ clientId }`, idempotent.
- `POST /internal/ingest`: body `{ clientId, events }`; independently validate each event and reject
  foreign-workspace data. This forwards compatible bus-only producers as well as immediate file
  duplicates; EventStore deduplication remains authoritative. This route alone permits a bounded
  2 MiB body (ordinary private control bodies remain limited to 16 KiB).

Clients call the private routes over their own loopback socket, never through global `fetch` or the
global HTTP agent, which Pi can route through the user's proxy together with the control token.

Private routes require `x-pi-flow-control` with a random 256-bit token, reject browser Origin headers,
bound JSON bodies (16 KiB) and bind only to 127.0.0.1. Browser read-only routes retain the existing
four-character convenience gate and per-port cookie. Never expose the private descriptor or control token
in browser responses, public URLs, telemetry, or logs. No wildcard CORS.

`<agentDir>/persona-flow/service-v1/service.json` is a private atomic 0600 descriptor:
protocol, service ID/nonce, PID, browser URL, control token and start time. An authenticated status
probe verifies the descriptor, not PID existence alone. Startup contenders share an exclusive
`startup.lock` owned by PID+nonce; only a proven-dead owner can be reclaimed. A recorded PID that is
alive proves nothing either: another process may have reused it. A connection refused on the
recorded port, and refused again under the startup lock, marks the descriptor as stale. A service
that accepts but does not answer in time is kept. Unknown/malformed
owners fail closed with a bounded actionable diagnostic. No broad process killing or deletion.

A separate private, atomic 0600 `<agentDir>/persona-flow/service-v1/browser.json` binding
retains the browser launch code, desired port and actual bound loopback port across daemon replacements.
With an unchanged desired port, a new daemon prefers this port and code so already-open browser pages keep their authenticated URL;
if the port has been taken or the system now refuses it, normal loopback port fallback supplies a new URL available through `/dashboard status`.
The browser binding is not control authentication: each daemon creates a fresh service ID and
private control token. Malformed saved bindings are rejected rather than used as authentication data.

The secondary `startup.lock.reclaim` guard is deliberately conservative after a crash: an unknown,
malformed or proven-dead reclaimer fails closed rather than risking deletion of a new contender's
lock. After confirming no Flow daemon or live Pi owns the profile, an operator may remove only that
stale reclaim file and retry. Never remove a live owner's lock or the whole profile directory.

The service entrypoint (`src/service/entry.ts`, bundled for npm) accepts absolute agent-dir and desired-port arguments,
creates its own service ID/control token and descriptor, and owns descriptor cleanup on shutdown.
The client launcher holds the startup lock until that descriptor authenticates. Spawn detached with
hidden Windows window, ignored stdio and an error listener. A failed/cancelled attachment cannot
register after cancellation; an already-started shared service can exit through its idle lifecycle.

Backend API: `startSharedService({ agentDir, port, ...testLimits })` resolves a descriptor plus
`close()` and `clientCount()`; it starts one multiplexing HTTP server. The entrypoint persists the
descriptor and awaits the service lifecycle. Client API:
`connectFlowService({ agentDir, cwd, sessionId, port?, idleMs?, signal? })` exposes
`{ url, workspaceId, heartbeat(): Promise<number | void>, publish(events: readonly unknown[]): Promise<void>, close(): Promise<void> }`.
Close unregisters only that client, never kills the shared service. Either heartbeat or ingest can
be first after a window resumes. On 404, both share an in-flight renewal of the original lease;
ingest resends the original body once. Close joins a pending renewal before unregistering.
Heartbeat and ingest have a 3 s response deadline, below the normal heartbeat interval. Discovery,
registration and unregister keep their 1 s deadlines. Transport failures are non-fatal to Pi.
Failed startup, heartbeat or bus delivery
starts automatic reconnection with bounded exponential backoff; no operator command is required for
ordinary service loss. Reconnection uses the same authenticated discovery and startup election as the
first attachment, so it can reuse a live daemon or start a replacement without taking ownership of its
lifetime. `/dashboard serve` can request an immediate attempt. Pending attachments and recovery share
one connection attempt; stop, shutdown and session replacement cancel scheduled retries, invalidate
late callbacks and close late connections. The Pi footer reports the interruption without
publishing an authenticated link into the interactive editor. After the first connection, short
interruptions appear in the footer immediately but only produce a warning after a heartbeat interval.
A new registration cancels a pending connection warning. It takes three successful heartbeats without
another failure or backpressure to reset reconnect backoff and rearm warnings. Startup and actual
queue drops still warn immediately. Headless recovery repeats the link only if it changed.

The Pi adapter batches bus delivery behind one in-flight request. Queued and in-flight events share
one outstanding budget of 256 events / 1 MiB. An ambiguous delivery is retried with identical event
IDs, including across reconnection, so service deduplication remains authoritative. Failed batches
remain pending within that budget; excess events are dropped with a visible overload warning.
Shutdown attempts the final bounded batch before unregistering, without scheduling further recovery.
Delivery is not durable or guaranteed: file-backed history can be read again after recovery, while
compatible bus-only producers should persist their own history if durable recovery matters.

A bus event that would jump a sequence gap is buffered at the tailer until the next file scan,
not applied past history the tailer has not read. Each workspace admits at most
256 pending events / 1 MiB. A duplicate consumes no extra slot. Saturation returns HTTP 503
on ingest. The client keeps heartbeating and retries the same IDs in order, starting at 250 ms
and backing off to 2 s. A sustained delay gets its own warning, not a service restart.
Contiguous traffic remains immediate. At each scan the queue drains in sequence per stream
when contiguous or when the backlog clears. A bus-only gap waits at most 15 seconds plus
one scan. A log identified from parsed events keeps its own stream protected while it makes
progress. This is bounded catch-up, not lossless delivery; unreadable files, unidentified
streams, stalled storage or overflow can leave gaps.

## Lifetime and data

The service uses one EventStore/Tailer per registered workspace, with exact workspace filtering.
It aggregates compatible workspace logs, as before; Exocom membership never broadens filesystem
scope. `--no-flow` prevents this run from starting/registering with the viewer; it does not disable
producer telemetry or hide workspace logs from another enabled viewer. Producer opt-outs are separate.
Dedicated worker markers skip Flow registration. A user-set `PI_PERSONA_DISABLE` is not a worker.

Flow optionally reads `flowEnabled`, `flowPort`, and `flowIdleMs` from the version-1
`<agentDir>/persona/settings.json` `preferences` object at extension activation. This is a read-only
consumer; it does not import the producer runtime or write the shared file. Defaults are enabled,
port 7874, and a 60-second idle grace. `PI_PERSONA_FLOW_PORT` and `PI_PERSONA_FLOW_IDLE_MS` override
the corresponding saved values. `flowEnabled: false` suppresses automatic attachment only; an
explicit `/dashboard serve` may still attach, while `--no-flow` always opts that Pi run out. The
resolved port and idle grace are desired settings for a newly started service: an already-running
shared service is never restarted or reconfigured. Direct client callers may pass `idleMs` (50–60,000)
to configure only a daemon started by that call.

Clients heartbeat every 5 seconds; a 20-second lease expires crashed/disconnected clients. PID checks
are conservative (`ESRCH` proves death, permission/unknown does not). SDK sessions in the same process
have separate client IDs. Unregistering or expiry updates workspace active counts immediately;
recent workspace history remains navigable in the service's bounded lifetime. Cap retained workspace
stores (32) and active client registrations (256), never evict an active workspace, reject excess
active registrations clearly, and retire
inactive stores first. Existing EventStore bounds remain in force per workspace.

At initial startup, Flow waits up to 15 seconds for a first authenticated client, independently of
the desired idle grace, so short settings do not race the Pi client's 10-second startup deadline.
If no client ever connects, the daemon still exits after that bounded grace. After any Pi or browser
client has connected, idle shutdown occurs after the configured grace (60 seconds by default) with
no registrations and no browser SSE clients. An open browser SSE connection keeps the service alive,
so the idle grace is not a hard lifetime cap while a dashboard remains connected. No automatic browser-tab spawning is added: open the
shared page once with `/dashboard`, then leave it connected. `/dashboard stop` detaches this run only
and cancels its automatic recovery; `serve` reattaches it unless `--no-flow` was supplied.
`/dashboard status` prints the shared URL. Explicit browser launches add the calling
workspace hash to that URL; the descriptor, token and shared listener remain unchanged.

Optional TUI bridge: the native `flow` status is `● Flow` (ready; optional ` · N alert` or ` · N alerts`),
`◌ Flow · reconnecting` or `! Flow · unavailable`; detachment clears it. A compatible frame
may emit `pi-persona-flow:open` on Pi's in-process extension bus with
`{ version: 1, sessionId }` on a user click. Only a healthy, matching TUI attachment handles
it, using its own current URL. The event cannot attach, choose a URL, or filter by session.
No browser credentials go through the status or event. As with other Pi extensions, this
assumes trusted in-process plugins; the event is not an authentication boundary.

The browser polls the small catalog every 2 seconds, preserves a valid workspace URL selection,
and resets graph, filters, replay, selection and cursor on switching. Abort previous snapshot requests,
close the old EventSource and ignore late callbacks; identical producer/session IDs in two workspaces
must never mix. Catalog and snapshot requests have bounded deadlines. Failed initial snapshots are
retried automatically; a permanently closed EventSource rechecks the authenticated snapshot before
opening a replacement stream. Sources still reconnecting natively remain in use. On service-generation change,
discard the old numeric cursor and store before loading the replacement daemon's snapshot; a cursor
from a previous process must not skip or merge events in a new process. Use `useDashboard` fields
`workspaces`, `selectedWorkspaceId`, `selectWorkspace(id)`.

## Alternatives and verification

Per-Pi listeners were simple and isolated but multiply discovery/scans and URLs. Hosting inside the
first Pi makes shared lifetime depend on that process. A separate service adds startup election,
private control authentication and crash recovery, justified by the requested multi-workspace use.

Prove singleton startup across concurrent processes, distinct workspace/cursor isolation, service
survival after its first client exits, crash/lease recovery, opt-out, shutdown and packed native-Node
execution without development dependencies. Then exercise workspace discovery/switching in Playwright,
including late responses, reused IDs, empty/offline states, mobile layout and no idle animation loop.
