import assert from "node:assert/strict";
import { randomBytes, randomUUID } from "node:crypto";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";

import { TELEMETRY_VERSION, type TelemetryEvent } from "../shared/protocol.ts";
import {
  CONTROL_TOKEN_HEADER, SERVICE_DESCRIPTOR_FILE, SERVICE_DIRECTORY, SHARED_SERVICE_PROTOCOL,
  type SharedServiceDescriptor, type WorkspaceCatalog, type WorkspaceRegistration,
} from "../shared/workspaces.ts";
import { DEFAULT_STALE_AFTER_MS } from "../src/event-store.ts";
import { startServer } from "../src/server.ts";
import { connectFlowService, type FlowServiceClient } from "../src/service/client.ts";
import { WorkspaceRegistry } from "../src/service/registry.ts";

function contextEvent(workspaceId: string, seq: number): TelemetryEvent {
  return {
    version: TELEMETRY_VERSION,
    producerId: "pi-persona",
    producerVersion: "1",
    sessionId: "same-session",
    workspaceId,
    id: `context-${seq}`,
    seq,
    ts: Date.now(),
    type: seq === 1 ? "instance.started" : "instance.heartbeat",
    payload: { displayName: "private-session-name", status: "active", contextPercent: 95 },
  };
}

test("catalog and heartbeat report isolated workspace counts that expire and evict", async (t) => {
  let now = Date.now();
  t.mock.method(Date, "now", () => now);
  const agentDir = await mkdtemp(join(tmpdir(), "flow-attention-summary-"));
  const registry = new WorkspaceRegistry({ agentDir, maxWorkspaces: 2, leaseMs: 120_000 });
  const register = t.mock.method(registry, "register");
  const controlToken = randomBytes(32).toString("base64url");
  const serviceId = randomUUID();
  const clients: FlowServiceClient[] = [];
  let server: Awaited<ReturnType<typeof startServer>> | undefined;
  try {
    const flow = server = await startServer({
      port: 0, workspaceSource: registry, controlPlane: registry, controlToken, serviceId,
      staleSweepMs: 120_000,
    });
    const descriptor: SharedServiceDescriptor = {
      protocol: SHARED_SERVICE_PROTOCOL, pid: process.pid, url: flow.url, controlToken, serviceId, startedAt: now,
    };
    const descriptorDir = join(agentDir, SERVICE_DIRECTORY);
    await mkdir(descriptorDir, { recursive: true });
    await writeFile(join(descriptorDir, SERVICE_DESCRIPTOR_FILE), JSON.stringify(descriptor));
    const attach = async (label: string) => {
      const cwd = join(agentDir, label);
      await mkdir(cwd);
      const client = await connectFlowService({ agentDir, cwd, sessionId: "same-session" });
      clients.push(client);
      const registration = register.mock.calls.at(-1)!.arguments[0] as WorkspaceRegistration;
      return { client, id: registration.workspaceId, clientId: registration.clientId };
    };
    const a = await attach("alpha");
    const b = await attach("beta");
    const base = new URL(flow.url).origin;
    const heartbeat = (clientId: string, headers: Record<string, string>) => fetch(`${base}/internal/heartbeat`, {
      method: "POST",
      headers: { "content-type": "application/json", ...headers },
      body: JSON.stringify({ clientId }),
    });
    const controlHeaders = { [CONTROL_TOKEN_HEADER]: controlToken };
    const catalog = async () => {
      const response = await fetch(`${base}/api/workspaces?token=${flow.token}`);
      assert.equal(response.status, 200);
      return await response.json() as WorkspaceCatalog;
    };
    const publish = (workspace: typeof a, seq: number) => {
      assert.deepEqual(registry.ingest(workspace.clientId, [contextEvent(workspace.id, seq)]), { accepted: 1, rejected: 0 });
    };

    const aPeek = t.mock.method(registry.resolve(a.id)!, "peek");
    const bPeek = t.mock.method(registry.resolve(b.id)!, "peek");
    assert.deepEqual(await (await fetch(`${base}/health`)).json(), { ok: true, clients: 0 });
    assert.deepEqual(await (await fetch(`${base}/internal/status`, { headers: controlHeaders })).json(), { protocol: 1, serviceId });
    assert.equal((await fetch(`${base}/api/workspaces`)).status, 401);
    assert.equal((await heartbeat(a.clientId, {})).status, 401);
    assert.equal((await heartbeat(a.clientId, { ...controlHeaders, Origin: base })).status, 403);
    assert.equal((await heartbeat("unknown", controlHeaders)).status, 404);
    assert.equal(aPeek.mock.callCount() + bPeek.mock.callCount(), 0, "status and rejected requests never inspect graphs");
    assert.equal(await a.client.heartbeat(), 0, "a heartbeat without a count is backward compatible");

    publish(a, 1);
    assert.deepEqual((await catalog()).workspaces.find(({ id }) => id === b.id), {
      id: b.id, label: "beta", activeSessions: 1, lastSeenAt: now,
    }, "zero is omitted and beta never counts alpha's attention");
    publish(b, 1);
    const both = await catalog();
    assert.deepEqual(both, {
      defaultWorkspaceId: b.id,
      workspaces: [a, b].map(({ id }, index) => ({
        id, label: index === 0 ? "alpha" : "beta", activeSessions: 1, lastSeenAt: now, attentionCount: 1,
      })),
    });
    assert.deepEqual(await (await heartbeat(a.clientId, controlHeaders)).json(), { ok: true, attentionCount: 2 });
    assert.equal(await b.client.heartbeat(), 2, "identical stream IDs in different workspaces count separately");

    now += DEFAULT_STALE_AFTER_MS + 1;
    publish(b, 2);
    assert.equal(await a.client.heartbeat(), 1, "heartbeat observes staleness without waiting for the sweep");
    assert.equal((await catalog()).workspaces.find(({ id }) => id === a.id)?.attentionCount, undefined);

    assert.equal(registry.unregister(a.clientId), true);
    await a.client.heartbeat();
    assert.equal(registry.clientCount, 2, "a missing lease still reattaches");
    assert.equal(await a.client.heartbeat(), 1);

    // After a pause, the first packet from this window may be telemetry, not a heartbeat.
    now += 120_001;
    await b.client.heartbeat();
    assert.equal(registry.sweep(), 1);
    await a.client.publish([contextEvent(a.id, 2)]);
    assert.equal(registry.clientCount, 2, "ingest renews its own expired lease");
    assert.equal((register.mock.calls.at(-1)!.arguments[0] as WorkspaceRegistration).clientId, a.clientId);
    assert.equal(registry.resolve(a.id)!.cursor, 2, "the triggering event is delivered exactly once");
    assert.equal(await b.client.heartbeat(), 1);
    now += DEFAULT_STALE_AFTER_MS + 1;

    await b.client.close();
    await attach("gamma");
    assert.equal(await a.client.heartbeat(), 0, "an evicted workspace no longer contributes to the total");
    assert.equal((await catalog()).workspaces.some(({ id }) => id === b.id), false);
  } finally {
    try {
      await Promise.allSettled(clients.map((client) => client.close()));
      await server?.close();
    } finally {
      registry.close();
      await rm(agentDir, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
    }
  }
});
