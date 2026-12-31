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

The accepted [shared-service design](SHARED_SERVICE.md) documents identity, leases,
shutdown, HTTP contracts and qualification boundaries.

Exocom transport IDs (`wireId`) are separate from stable telemetry-row IDs. Queued and terminal
updates reuse one row; reply references use the transport ID. IDs are exposed as metadata,
never recovered by guessing from message text or timestamps.
Optional correlation fields appear only when the installed producer emits them; older producers
remain compatible without those fields.
