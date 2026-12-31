# Changelog

## Unreleased

- Explain usage. Rank sessions by tokens, reported USD or missing amounts, and see how many
  samples have a price. Group the same samples by model, source, price origin or delegated run.
  Provider-reported amounts, Pi's list rates and reasoning tokens are shown separately.
  See the observed period, the cached share of input and the average reported rate per row.
- Inspect one sample at a time in a chart and jump to that point in Review. Chart the prompt
  size of each response, or only the samples of one row.
- Move between views from any node: the inspector opens its rows in Trace, Traffic or Usage
  and **Back** returns to where you started. Samples, tools, jobs and silent streams link to
  the session or run they belong to.
- See what a delegated run cost in its inspector, and which finished runs have no receipt.
- Break a delegated run into attempts: model, outcome, cause, tokens and USD of each engine call,
  including council members and runs nobody collected. Attempts explain a total and are never
  added to it. This needs a pi-persona release after 3.2.1, which reports `agent.attempt`.
- Follow subagents as a tree in **Trace → Agents**.
- Include usage from Pi's own compactions and branch summaries.
- Show a call that never reported a result as **no outcome** when its session closes, instead
  of failed. Two calls that reuse an ID are no longer merged.
- Compare tools in Trace by known outcomes, mean and longest duration, per owner and per run.
- Show the producer version, close reason and last reported state of a session. Color high
  context on the map as in alerts. Find peers by name and page long stream lists.
- Follow an alert to its evidence and return to the same tab, filters and item. Step through
  recorded signals on the timeline.
- Open **Telemetry health** from the connection label to tell a lost browser link from silent
  streams, sequence gaps or a full event window.
- Start replay while telemetry keeps arriving. Do not report a sequence gap when older events
  have only left the window.

## [0.4.4](https://github.com/AeonDave/pi-persona-flow/compare/v0.4.3...v0.4.4) - 2026-12-31

- Install the dashboard with `pi install npm:@aeondave/pi-persona-flow`. The npm package
  ships the detached service as JavaScript because Node does not strip TypeScript inside
  `node_modules`. Git and local checkouts still run the service from source.

## [0.4.3](https://github.com/AeonDave/pi-persona-flow/compare/v0.4.2...v0.4.3) - 2026-12-31

- Keep Pi windows attached while a workspace catches up. Allow slow live requests more
  time, renew expired registrations on the first heartbeat or telemetry batch, and avoid
  repeated reconnect warnings until the connection has stabilized. A crashed service
  still restarts automatically.
- Update `minimatch` and `ws` in the Pi 1.0 development dependency tree. This does
  not change the installed Pi host or the minimum supported versions.

## [0.4.2](https://github.com/AeonDave/pi-persona-flow/compare/v0.4.1...v0.4.2) - 2026-12-26

- Connect when Pi uses an HTTP proxy. Flow sent its local requests, with the private service
  token, through that proxy, so the dashboard stayed unavailable. They now go directly to the
  local service.
- Start again after a crash or power loss even when another program has taken the old service's
  process ID. Before, every Pi waited ten seconds and showed Flow as unavailable.
- Start on a free port when Windows has reserved the usual one. Flow gave up instead, also when
  a restart reserved the port it had used before.
- Keep the dashboard connected when one update exceeds 4 MiB. It used to disconnect and
  reconnect in a loop until the page was reloaded.
- Stop losing recorded events when a live event arrives before Flow has read the log lines
  written just before it. A worker could be missing from the map.
- Qualify Pi 1.12.0 and Persona 3.1.1 in CI. The minimum stays Pi 1.0.0 and Node.js 22.19.0.
- The README now covers settings, updates and removal. Contributor notes are in
  `docs/DEVELOPMENT.md`.

## [0.4.1](https://github.com/AeonDave/pi-persona-flow/compare/v0.4.0...v0.4.1) - 2026-12-22

- Qualify Pi 1.11.0 in CI. The dashboard and extension code are unchanged from 0.4.0,
  which already runs on Pi 1.11.
- Let the host qualification script test the Pi release it is given instead of one
  hardcoded version, and check every Pi package that release depends on.

## [0.4.0](https://github.com/AeonDave/pi-persona-flow/compare/v0.3.2...v0.4.0) - 2026-12-21

- Replace the permanent URL widget with compact connection status and optional
  one-click access from the pi-theme-1337 frame. Count attached Pi sessions across
  all workspaces separately from the graph’s filtered streams.
- Open the read-only alert center to locate affected nodes, follow an exact trace,
  route or session, and acknowledge items in this tab. Group repeated failures and
  show counts from other workspaces without importing their graphs.
- **Map:** explore a keyboard-accessible graph with directed Intercom and Exocom
  routes, search, an attention filter and optional finished workers. Inspect critic
  outcomes and reported per-round counts without exposing drafts or findings.
- **Trace:** inspect retained agent and tool activity in recorded order. Background
  receipts show scheduled times, deadlines or sampled outcomes, not inferred completion.
- **Traffic:** search message observations by endpoint, status, wire ID or reply ID.
  Keep unknown handles unresolved and scope peer identities to their producer.
- **Usage:** see reported tokens, cache reads and writes, and USD costs by Pi session
  and source. Mark partial pricing. Usage and job observations are bounded, live-only
  inputs with no session-file backfill.
- Review stopped sessions, step through a frozen replay and flag missing history.
  Preserve unknown context and agent outcomes instead of assuming zero or success.
- Honor the explicit Pi profile and open the current workspace from `/dashboard`.
  Close streams on workspace eviction, invalidate stale cursors and protect unread
  log history from out-of-order delivery during startup.
- Refresh the web toolchain, align React and React DOM, and override the development
  host's semver pin for GHSA-rfgr-cjwv-66j6. Qualify Pi 1.10 with a pinned Persona
  producer on Node 26 alongside the Pi 1.0 / Node 22.19.0 compatibility tests.

## [0.3.2](https://github.com/AeonDave/pi-persona-flow/compare/v0.3.1...v0.3.2) - 2026-10-21

- Recover automatically from failed startup and lost shared-service connections with bounded backoff,
  recreating the daemon through the existing startup election when needed. Restore the current Pi
  dashboard link after recovery; `/dashboard serve` remains an optional immediate retry.
- Retain the browser launch code and prefer the previous port on daemon recovery so an open dashboard
  can reconnect. Reset replay cursors across service generations and retry failed initial snapshots;
  announce a new URL if the previous port is occupied.
- Reopen browser streams closed by transient HTTP errors after rechecking an authenticated snapshot;
  cancel superseded callbacks and retries when changing workspaces or closing the dashboard.
- Retain pending live batches through reconnection with unchanged event IDs and one combined
  count/byte budget for queued and in-flight events. Report overflow, preserve file-backed history
  recovery, and cancel retries and late connections on stop or session replacement.
- Update the dashboard's Vite development dependency to 8.3.5 for its security fixes.

## [0.3.1](https://github.com/AeonDave/pi-persona-flow/compare/v0.3.0...v0.3.1) - 2026-10-20

- Read Flow's public attachment, port and idle preferences from pi-persona's version-1
  `persona/settings.json` without writing it or importing the producer runtime. Existing Flow port
  and idle environment variables still override saved values; `--no-flow` remains the per-run opt-out.
- Pass the desired idle grace only to a newly started shared service and give it a bounded startup
  grace to authenticate its first client, so short idle preferences cannot race cold startup.
- Warn once and use bounded defaults for malformed Flow settings rather than silently ignoring them.

## [0.3.0](https://github.com/AeonDave/pi-persona-flow/compare/v0.3.0-rc.1...v0.3.0) - 2026-10-19

- Promote the qualified `0.3.0-rc.1` candidate to stable. No production behavior changed; the
  Windows test fixtures now retry bounded temporary-profile cleanup after service shutdown. The
  candidate section below retains the complete feature and qualification notes.

## [0.3.0-rc.1](https://github.com/AeonDave/pi-persona-flow/compare/v0.2.0...v0.3.0-rc.1) - 2026-10-19

Candidate for maintainer testing; GitHub release publication is deferred until manual acceptance.

- Attach top-level Pi sessions by default to one detached local service per profile, with a
  live workspace menu and isolated stores/replay. Replace `--flow` with `--no-flow` (viewer
  attachment only, not a producer privacy switch). Closing one Pi no longer owns service lifetime;
  `/dashboard stop` detaches only that session. Skip delegated workers and keep headless startup
  off stdout. Bound startup election, leases, workspace retention, control requests and bus batches.
- Qualify the installed Pi 1.3 host with real pi-persona multi-session/worker telemetry and an
  offline synthetic provider. Exercise ten concurrent attachments sharing one listener and
  producer logs, native Node service startup, authenticated control and idle shutdown.
- Follow pi-persona's `PI_AGENT_DIR` override when reading telemetry; pin both Pi profile variables
  in tests so no operator telemetry is read.
- Make large topologies scrollable, disambiguate duplicate names, show actual dashboard-link
  state and explicit replay/list limits, and retain local font fallbacks. Compute active worker
  elapsed time from its own stream's recorded signals, with terminal/replay clocks pinned.
- Remove a platform-dependent inode-test assumption about floating-point decimal formatting.
- Preserve optional Exocom transport/reply correlation without creating a second lifecycle row.

## [0.2.0](https://github.com/AeonDave/pi-persona-flow/releases/tag/v0.2.0) - 2026-10-03

- Require Pi 1.0.0+ and Node.js 22.19.0+; host packages remain optional peers on `*`.
- Track liveness for agent/tool-only streams; retain work across stale/recovery transitions.
- Show known endpoint aliases in the inspector, preserving raw routing IDs in tooltips. Never
  identify historical engine handles by a matching bare agent name.
- Coalesce dashboard starts, cancel pending starts on stop, and reject unknown subcommands.
- Make `/dashboard serve` start without launching a browser.
- Avoid identical footer updates on every heartbeat.
- Upgrade the web toolchain and development dependencies, with no known audit vulnerabilities at
  qualification time; add pinned Windows/Linux/macOS CI.
- Exercise the real Pi 1.0 loader, authenticated HTTP, concurrency and shutdown offline.

Telemetry v1 data remains readable. This does not retain support for old Pi host APIs.
