import { isKnownTelemetryEvent } from "../shared/protocol.ts";
import { CONTEXT_ALERT_PERCENT, entityKey, type GraphState } from "./reducer.ts";

export type AttentionKind = "agent" | "waiting" | "context" | "message" | "tools" | "offline";
export interface AttentionItem {
  id: string;
  kind: AttentionKind;
  entity: { type: "instance" | "agent" | "tool"; key: string };
  label: string;
  reason: string;
  session: string;
  ts: number;
  active: boolean;
  messageKey?: string;
  toolKeys?: string[];
}

const priority: Record<AttentionKind, number> = { agent: 0, waiting: 1, context: 2, message: 3, tools: 4, offline: 5 };

/** Derive both live flags and their history from the same bounded prefix. Only
 * retained, scoped entities may be linked. No source-clock ordering or inference
 * from labels, silence, task text or a previously failed call on a different run. */
export function attentionItems(graph: GraphState): AttentionItem[] {
  const rows: AttentionItem[] = [];
  const open = new Map<string, AttentionItem>();
  const groups = new Map<string, AttentionItem>();
  const latestRun = new Map<string, number>();
  const seenCalls = new Set<string>();
  const seenMessages = new Set<string>();
  const live = (session: string) => {
    const owner = graph.instances[session];
    return !!owner && owner.status !== "stopped" && owner.status !== "stale";
  };
  // Newest first for lifecycle rows: a replacement supersedes an old receipt.
  const latest = new Set<number>();
  for (let i = graph.events.length - 1; i >= 0; i--) {
    const event = graph.events[i]!;
    if (!isKnownTelemetryEvent(event)) continue;
    const { producerId, sessionId } = event;
    if (event.type === "agent.added") {
      const key = entityKey(producerId, sessionId, event.payload.id);
      if (!latestRun.has(key)) latestRun.set(key, event.seq);
    } else if (event.type === "tool.finished" || event.type === "tool.started") {
      const key = entityKey(producerId, sessionId, event.payload.callId);
      if (!seenCalls.has(key)) latest.add(i);
      seenCalls.add(key);
    } else if (event.type === "message.sent" || event.type === "message.received" || event.type === "message.replied") {
      const key = entityKey(producerId, sessionId, event.payload.id);
      if (!seenMessages.has(key)) latest.add(i);
      seenMessages.add(key);
    }
  }
  const messages = new Map(graph.messages.map(message => [message.key, message]));
  for (const [index, event] of graph.events.entries()) {
    if (!isKnownTelemetryEvent(event)) continue;
    const { producerId, sessionId, ts, seq, type } = event;
    const session = entityKey(producerId, sessionId);
    const owner = graph.instances[session];
    if (!owner || seq < (owner.startedSeq ?? 0)) continue;
    const active = live(session);
    const instance = { type: "instance", key: session } as const;
    const id = JSON.stringify([session, seq, event.id]);
    if (type === "instance.started" || type === "instance.updated" || type === "instance.heartbeat") {
      const percent = event.payload.contextPercent;
      if (percent === undefined) continue;
      const prior = open.get(session);
      if (percent < CONTEXT_ALERT_PERCENT) {
        if (prior) prior.active = false;
        open.delete(session);
      } else if (prior) prior.reason = `${percent}% context`;
      else {
        const row: AttentionItem = { kind: "context", session, id, entity: instance, label: owner.displayName, reason: `${percent}% context`, ts, active };
        rows.push(row);
        open.set(session, row);
      }
    } else if (type === "agent.added" || type === "agent.updated" || type === "agent.removed") {
      const key = entityKey(producerId, sessionId, event.payload.id);
      const agent = graph.agents[key];
      if (!agent || seq < (latestRun.get(key) ?? 0)) continue;
      const status = type === "agent.updated" ? event.payload.patch.status : event.payload.status;
      if (status === undefined && type === "agent.updated") continue;
      const prior = open.get(key);
      if (prior && type !== "agent.added" && prior.reason === status) continue;
      if (prior) prior.active = false;
      open.delete(key);
      if (status !== "waiting" && status !== "failed") continue;
      const row: AttentionItem = { kind: status === "waiting" ? "waiting" : "agent", session, id,
        entity: { type: "agent", key }, label: agent.label, reason: status, ts, active: active && agent.status === status };
      rows.push(row);
      open.set(key, row);
    } else if (type === "tool.finished" && latest.has(index)) {
      const tool = graph.tools[entityKey(producerId, sessionId, event.payload.callId)];
      if (!tool || seq < (latestRun.get(tool.agentKey) ?? 0)) continue;
      const group = JSON.stringify([tool.agentKey, tool.name]);
      const prior = groups.get(group);
      if (tool.status !== "failed") {
        if (prior) prior.active = false;
        groups.delete(group);
        continue;
      }
      const entity = { type: "tool", key: tool.key } as const;
      if (prior) {
        prior.toolKeys!.push(tool.key);
        Object.assign(prior, { id, ts, entity, active: active && graph.agents[tool.agentKey]?.endedAt === undefined });
      } else {
        const row: AttentionItem = { kind: "tools", session, id, entity, label: tool.name, reason: "failed", ts,
          active: false, toolKeys: [tool.key] };
        rows.push(row);
        groups.set(group, row);
      }
    } else if ((type === "message.sent" || type === "message.received" || type === "message.replied") && latest.has(index)) {
      const messageKey = entityKey(producerId, sessionId, event.payload.id);
      const msg = messages.get(messageKey);
      if (!msg || (msg.status !== "failed" && msg.status !== "rejected")) continue;
      rows.push({ kind: "message", session, id, entity: instance, label: `${msg.channel} · ${msg.kind}`, reason: msg.status, ts, active, messageKey });
    }
  }
  // A busy workspace can evict a still-current request's first event. Reuse its
  // original identity rather than treating every subsequent heartbeat as new.
  function retain(row: AttentionItem) {
    const current = open.get(row.entity.key);
    if (current && current.kind === row.kind) Object.assign(current, row);
    else rows.push(row);
  }
  for (const agent of Object.values(graph.agents)) {
    const session = entityKey(agent.producerId, agent.sessionId);
    const since = agent.alertSince;
    if (!since || !live(session) || since.seq < (graph.instances[session]?.startedSeq ?? 0)) continue;
    if (agent.status === "waiting" || agent.status === "failed") retain({
      kind: agent.status === "waiting" ? "waiting" : "agent", session, id: JSON.stringify([session, since.seq, since.id]),
      entity: { type: "agent", key: agent.key }, label: agent.label, reason: agent.status, ts: since.ts, active: true,
    });
  }
  for (const [session, owner] of Object.entries(graph.instances)) {
    const since = owner.pressureSince;
    if (live(session) && since && (owner.contextPercent ?? 0) >= CONTEXT_ALERT_PERCENT) retain({
      kind: "context", session, id: JSON.stringify([session, since.seq, since.id]), entity: { type: "instance", key: session },
      label: owner.displayName, reason: `${owner.contextPercent}% context`, ts: since.ts, active: true,
    });
    if (owner.status === "stale") rows.push({ id: `offline:${session}`, session, label: owner.displayName, reason: "stale",
      ts: owner.updatedAt, entity: { type: "instance", key: session }, active: false, kind: "offline" });
  }
  return rows.reverse().sort((a, b) => Number(b.active) - Number(a.active) || (a.active ? priority[a.kind] - priority[b.kind] : 0));
}

export function activeAttentionCount(graph: GraphState): number {
  return attentionItems(graph).filter(item => item.active).length;
}
