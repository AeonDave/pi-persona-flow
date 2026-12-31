import { projectJob, type JobObservation } from "./job.ts";
import { projectUsageObservation, type UsageObservation } from "./usage.ts";
export { isUsageCostUsd, type UsageObservation } from "./usage.ts";

/** Vendor-neutral telemetry wire contract with a common lifecycle vocabulary. */
export const TELEMETRY_VERSION = 2 as const;
export const TELEMETRY_EVENT_NAME = "pi:telemetry" as const;
export const LEGACY_TELEMETRY_EVENT_NAME = "pi-persona:telemetry" as const;
export const LEGACY_TELEMETRY_VERSION = 1 as const;
export const FLOW_PRODUCER_ID = "pi-persona-flow" as const;

export type InstanceStatus = "active" | "idle" | "stopped" | "stale" | (string & {});
export type AgentKind = "subagent" | "delegate" | "council" | "flow" | "phase" | (string & {});
export type AgentStatus = "queued" | "running" | "waiting" | "done" | "failed" | "stopped" | (string & {});
export type MessageChannel = "intercom" | "exocom" | (string & {});
export type MessageStatus = "queued" | "delivered" | "replied" | "rejected" | "failed" | (string & {});

export interface InstanceDescriptor {
  displayName: string;
  status: InstanceStatus;
  /** Optional producer metadata. The common lifecycle does not require a persona or model. */
  persona?: string;
  model?: string;
  pid?: number;
  contextPercent?: number;
  /** pi-persona adapter capability; other producers omit it. */
  exocomEnabled?: boolean;
  color?: string;
}

/** Terminal observation only. No draft, findings, model text or result handles. */
export interface ReviewSummary {
  status: "approved" | "exhausted" | "unverified" | "cancelled";
  rounds: number;
  checks?: Array<{ open: number; added: number; fixed: number; reopened: number }>;
}

export interface AgentDescriptor {
  id: string;
  label: string;
  kind: AgentKind;
  status: AgentStatus;
  parentId?: string;
  agent?: string;
  persona?: string;
  model?: string;
}

/** One engine call of a delegated worker, with the usage of that call alone. Retries and fallback routes
 *  are summed into the run's own result; attempts break that sum down and must never be added to it. */
export interface AttemptDescriptor {
  agentId: string;
  /** Position among this worker's calls, from 1. A first observation above 1 means earlier ones are missing. */
  attempt: number;
  status: "done" | "failed" | "stopped";
  /** The `provider/id` the engine ran, not a name taken from the provider's response. */
  model?: string;
  /** Why it did not succeed; never present on `done`. */
  failureKind?: string;
  input: number;
  output: number;
  cacheRead: number;
  cacheWrite: number;
  /** Absent when no positive amount was reported: an unpriced call and a free one look the same. */
  costUsd?: number;
}

export interface ToolDescriptor {
  callId: string;
  agentId: string;
  name: string;
  status: "running" | "done" | "failed" | (string & {});
  durationMs?: number;
}

export interface MessageDescriptor {
  id: string;
  channel: MessageChannel;
  from: string;
  to: string;
  kind: string;
  status: MessageStatus;
  expectsReply: boolean;
  size: number;
  replyTo?: string;
  /** Transport-native identity, distinct from `id`, which remains the stable telemetry-row key. */
  wireId?: string;
}

export interface PeerDescriptor {
  sessionId: string;
  displayName: string;
  persona: string;
  model: string;
  contextPercent: number;
  status: "online" | "idle";
  color?: string;
  sent: number;
  received: number;
}



export type KnownTelemetryEventType =
  | "instance.started"
  | "instance.updated"
  | "instance.heartbeat"
  | "instance.stopped"
  | "agent.added"
  | "agent.updated"
  | "agent.attempt"
  | "agent.removed"
  | "agent.cleared"
  | "tool.started"
  | "tool.finished"
  | "message.sent"
  | "message.received"
  | "message.replied"
  | "peers.snapshot"
  | "flow.usage"
  | "flow.job";
export type TelemetryEventType = KnownTelemetryEventType | (string & {});

export interface TelemetryPayloadByType {
  "instance.started": InstanceDescriptor;
  "instance.updated": Partial<InstanceDescriptor>;
  "instance.heartbeat": Partial<InstanceDescriptor>;
  "instance.stopped": { reason: string };
  "agent.added": AgentDescriptor;
  "agent.updated": { id: string; patch: Partial<AgentDescriptor> };
  "agent.attempt": AttemptDescriptor;
  "agent.removed": { id: string; status?: AgentStatus; review?: ReviewSummary };
  "agent.cleared": Record<string, never>;
  "tool.started": ToolDescriptor;
  "tool.finished": ToolDescriptor;
  "message.sent": MessageDescriptor;
  "message.received": MessageDescriptor;
  "message.replied": MessageDescriptor;
  "peers.snapshot": { peers: PeerDescriptor[] };
  "flow.usage": UsageObservation;
  "flow.job": JobObservation;
}

type PayloadFor<T extends TelemetryEventType> = T extends keyof TelemetryPayloadByType ? TelemetryPayloadByType[T] : Record<string, unknown>;

export interface GenericTelemetryEvent {
  version: typeof TELEMETRY_VERSION;
  producerId: string;
  producerVersion: string;
  id: string;
  seq: number;
  ts: number;
  sessionId: string;
  workspaceId: string;
  type: string;
  payload: Record<string, unknown>;
}

export type KnownTelemetryEvent = { [K in KnownTelemetryEventType]: { version: typeof TELEMETRY_VERSION; producerId: string; producerVersion: string; id: string; seq: number; ts: number; sessionId: string; workspaceId: string; type: K; payload: TelemetryPayloadByType[K] } }[KnownTelemetryEventType];
export type TelemetryEvent<T extends TelemetryEventType = TelemetryEventType> = T extends KnownTelemetryEventType
  ? { version: typeof TELEMETRY_VERSION; producerId: string; producerVersion: string; id: string; seq: number; ts: number; sessionId: string; workspaceId: string; type: T; payload: PayloadFor<T> }
  : GenericTelemetryEvent;

// Common events are available to every producer, including legacy v1. Flow's usage is not.
const TYPES = new Set<KnownTelemetryEventType>([
  "instance.started", "instance.updated", "instance.heartbeat", "instance.stopped",
  "agent.added", "agent.updated", "agent.attempt", "agent.removed", "agent.cleared",
  "tool.started", "tool.finished",
  "message.sent", "message.received", "message.replied", "peers.snapshot",
]);
const SAFE_ID = /^[A-Za-z0-9._:@/-]+$/;
const TYPE_NAME = /^[A-Za-z0-9][A-Za-z0-9._:/-]*$/;
const WORKSPACE_ID = /^[a-f0-9]{24}$/;
const SENSITIVE_KEY = /(?:task|prompt|args?|command|path|query|url|cwd|output|detail|content|message|secret|token|password|authorization|headers?|api.?key|credential|private.?key)/i;

export function sanitizeTelemetryPayload(value: unknown, depth = 0): unknown {
  if (depth > 8) return "[depth bounded]";
  if (typeof value === "string" || typeof value === "boolean" || value === null) return value;
  if (typeof value === "number") return Number.isFinite(value) ? value : undefined;
  if (Array.isArray(value)) return value.slice(0, 256).map((item) => sanitizeTelemetryPayload(item, depth + 1));
  if (!value || typeof value !== "object") return undefined;
  const out: Record<string, unknown> = {};
  for (const [key, item] of Object.entries(value).slice(0, 256)) {
    if (SENSITIVE_KEY.test(key) || item === undefined) continue;
    const safe = sanitizeTelemetryPayload(item, depth + 1);
    if (safe !== undefined) out[key] = safe;
  }
  return out;
}

const KNOWN_FIELDS: Record<string, readonly string[]> = {
  "instance.started": ["displayName", "persona", "model", "status", "pid", "contextPercent", "exocomEnabled", "color"],
  "instance.updated": ["displayName", "persona", "model", "status", "pid", "contextPercent", "exocomEnabled", "color"],
  "instance.heartbeat": ["displayName", "persona", "model", "status", "pid", "contextPercent", "exocomEnabled", "color"],
  "instance.stopped": ["reason"], "agent.added": ["id", "label", "kind", "status", "parentId", "agent", "persona", "model"],
  "agent.updated": ["id", "patch"], "agent.removed": ["id", "status"], "agent.cleared": [],
  "tool.started": ["callId", "agentId", "name", "status"], "tool.finished": ["callId", "agentId", "name", "status", "durationMs"],
  "message.sent": ["id", "channel", "from", "to", "kind", "status", "expectsReply", "size", "replyTo", "wireId"],
  "message.received": ["id", "channel", "from", "to", "kind", "status", "expectsReply", "size", "replyTo", "wireId"],
  "message.replied": ["id", "channel", "from", "to", "kind", "status", "expectsReply", "size", "replyTo", "wireId"],
  "peers.snapshot": ["peers"],
};

/** Known events are allowlisted; unknown producers own their payload schema and are not rendered raw. */
export function projectTelemetryPayload(type: string, value: unknown): Record<string, unknown> {
  if (type === "agent.attempt") return projectAttempt(value);
  const safe = sanitizeTelemetryPayload(value);
  if (!safe || typeof safe !== "object" || Array.isArray(safe)) return {};
  const fields = KNOWN_FIELDS[type];
  if (!fields) return {};
  const projected = Object.fromEntries(fields.filter((field) => field in safe).map((field) => [field, (safe as Record<string, unknown>)[field]]));
  if (type === "agent.updated" && projected.patch && typeof projected.patch === "object" && !Array.isArray(projected.patch)) {
    const allowed = ["label", "kind", "status", "parentId", "agent", "persona", "model"];
    projected.patch = Object.fromEntries(allowed.filter((field) => field in (projected.patch as Record<string, unknown>)).map((field) => [field, (projected.patch as Record<string, unknown>)[field]]));
  }
  if (type === "agent.removed") {
    const review = projectReview((safe as Record<string, unknown>).review, projected.status);
    if (review) projected.review = review;
  }
  return projected;
}

const ATTEMPT_COUNTERS = ["input", "output", "cacheRead", "cacheWrite"] as const;
const FAILURE_KIND = /^[a-z][a-z-]{0,63}$/;

/** Closed projection, taken before the name filter: here `output` is a counter, and a counter is only
 *  ever a number. An unusable optional field is dropped; a missing counter rejects the event later,
 *  because a zero put in its place would read as a free call. */
function projectAttempt(raw: unknown): Record<string, unknown> {
  const value = objectPayload(raw);
  if (!value) return {};
  const { model, failureKind, costUsd } = value;
  const out: Record<string, unknown> = {};
  for (const key of ["agentId", "status"]) if (typeof value[key] === "string") out[key] = value[key];
  for (const key of ["attempt", ...ATTEMPT_COUNTERS]) if (typeof value[key] === "number") out[key] = value[key];
  if (model !== undefined && stringField(value, "model")) out.model = model;
  if (value.status !== "done" && typeof failureKind === "string" && FAILURE_KIND.test(failureKind)) out.failureKind = failureKind;
  if (typeof costUsd === "number" && Number.isFinite(costUsd) && costUsd > 0) out.costUsd = costUsd;
  return out;
}

/** Bad optional metadata must not drop a valid removal or masquerade as zero open issues. */
function projectReview(raw: unknown, execution: unknown): ReviewSummary | undefined {
  const value = objectPayload(raw);
  if (!value) return undefined;
  const { status, rounds, checks } = value;
  if (status !== "approved" && status !== "exhausted" && status !== "unverified" && status !== "cancelled") return undefined;
  if (execution !== (status === "approved" ? "done" : status === "cancelled" ? "stopped" : "failed")
    || typeof rounds !== "number" || !Number.isSafeInteger(rounds) || rounds < 0 || (status === "approved" && !rounds)) return undefined;
  if (checks === undefined) return { status, rounds };
  if (!Array.isArray(checks) || rounds > 8 || checks.length > rounds || checks.length < rounds - 1
    || (status === "approved" && checks.length !== rounds)) return undefined;
  const rows: NonNullable<ReviewSummary["checks"]> = [];
  let known = 0, prior = 0;
  for (const item of checks) {
    const row = objectPayload(item);
    if (!row) return undefined;
    const { open, added, fixed, reopened } = row;
    if (!count(open) || !count(added) || !count(fixed) || !count(reopened)
      || known + added > 8 || fixed > prior || reopened > known - prior
      || open !== prior - fixed + added + reopened
      || (open === 0) !== (status === "approved" && rows.length === rounds - 1)) return undefined;
    rows.push({ open, added, fixed, reopened });
    known += added;
    prior = open;
  }
  return { status, rounds, checks: rows };
}

function count(value: unknown): value is number {
  return typeof value === "number" && Number.isInteger(value) && value >= 0 && value <= 8;
}



export function isKnownTelemetryEvent(event: TelemetryEvent): event is KnownTelemetryEvent {
  // A snapshot from an older service may have retained only the envelope.
  if (event.type === "flow.usage") return event.producerId === FLOW_PRODUCER_ID && !!projectUsageObservation(event.payload);
  if (event.type === "flow.job") return event.producerId === FLOW_PRODUCER_ID && !!projectJob(event.payload);
  return TYPES.has(event.type as KnownTelemetryEventType);
}

function objectPayload(value: unknown): Record<string, unknown> | undefined {
  return value && typeof value === "object" && !Array.isArray(value) ? value as Record<string, unknown> : undefined;
}
function stringField(payload: Record<string, unknown>, key: string, required = true): boolean {
  if (payload[key] === undefined) return !required;
  return typeof payload[key] === "string" && (required ? (payload[key] as string).length > 0 : true) && (payload[key] as string).length <= 1_024;
}
function numberField(payload: Record<string, unknown>, key: string, opts: { integer?: boolean; min?: number; max?: number } = {}): boolean {
  if (payload[key] === undefined) return true;
  if (typeof payload[key] !== "number" || !Number.isFinite(payload[key])) return false;
  if (opts.integer && !Number.isSafeInteger(payload[key])) return false;
  return (opts.min === undefined || payload[key] >= opts.min) && (opts.max === undefined || payload[key] <= opts.max);
}
/** Unlike `numberField`, absence is not acceptable. */
function wholeNumber(payload: Record<string, unknown>, key: string, min: number): boolean {
  const value = payload[key];
  return typeof value === "number" && Number.isSafeInteger(value) && value >= min;
}
/** A start event may name its in-flight state with the producer's own word — `terminalTool` in the
 *  consumer classifies by denylist and the descriptor type is open — but it may not claim to be over. */
const TERMINAL_TOOL_STATUS = ["done", "failed"];
function validKnownPayload(type: string, payload: Record<string, unknown>): boolean {
  if (type === "instance.updated" || type === "instance.heartbeat") return Object.keys(payload).every((key) => ["displayName", "persona", "model", "status", "exocomEnabled", "color", "pid", "contextPercent"].includes(key)) && ["displayName", "status"].every((key) => payload[key] === undefined || stringField(payload, key)) && ["persona", "model", "color"].every((key) => payload[key] === undefined || stringField(payload, key, false)) && (payload.exocomEnabled === undefined || typeof payload.exocomEnabled === "boolean") && numberField(payload, "pid", { integer: true, min: 0 }) && numberField(payload, "contextPercent", { min: 0, max: 100 });
  if (type === "agent.cleared") return true;
  if (type === "instance.started") return stringField(payload, "displayName") && stringField(payload, "status") && ["persona", "model", "color"].every((key) => payload[key] === undefined || stringField(payload, key, false)) && numberField(payload, "pid", { integer: true, min: 0 }) && numberField(payload, "contextPercent", { min: 0, max: 100 }) && (payload.exocomEnabled === undefined || typeof payload.exocomEnabled === "boolean");
  if (type === "instance.stopped") return stringField(payload, "reason");
  if (type === "agent.added") return stringField(payload, "id") && stringField(payload, "label") && stringField(payload, "kind") && stringField(payload, "status") && ["parentId", "agent", "persona", "model"].every((key) => payload[key] === undefined || stringField(payload, key, false));
  if (type === "agent.updated") {
    const patch = objectPayload(payload.patch);
    return stringField(payload, "id") && patch !== undefined && Object.entries(patch).every(([key, value]) => ["label", "kind", "status", "parentId", "agent", "persona", "model"].includes(key) ? typeof value === "string" : false);
  }
  if (type === "agent.attempt") return stringField(payload, "agentId") && ["done", "failed", "stopped"].includes(payload.status as string) && wholeNumber(payload, "attempt", 1) && ATTEMPT_COUNTERS.every((key) => wholeNumber(payload, key, 0));
  if (type === "agent.removed") return stringField(payload, "id") && (payload.status === undefined || ["done", "failed", "stopped"].includes(payload.status as string));
  if (type === "tool.started") return stringField(payload, "callId") && stringField(payload, "agentId") && stringField(payload, "name") && stringField(payload, "status") && !TERMINAL_TOOL_STATUS.includes(payload.status as string);
  if (type === "tool.finished") return stringField(payload, "callId") && stringField(payload, "agentId") && stringField(payload, "name") && ["done", "failed"].includes(payload.status as string) && numberField(payload, "durationMs", { min: 0 });
  if (type === "message.sent" || type === "message.received" || type === "message.replied") return stringField(payload, "id") && stringField(payload, "channel") && stringField(payload, "from") && stringField(payload, "to") && stringField(payload, "kind") && stringField(payload, "status") && typeof payload.expectsReply === "boolean" && numberField(payload, "size", { integer: true, min: 0 }) && (payload.replyTo === undefined || stringField(payload, "replyTo")) && (payload.wireId === undefined || stringField(payload, "wireId"));
  if (type === "peers.snapshot") return Array.isArray(payload.peers) && payload.peers.every((peer) => { const p = objectPayload(peer); return p !== undefined && stringField(p, "sessionId") && stringField(p, "displayName") && stringField(p, "persona", false) && stringField(p, "model", false) && numberField(p, "contextPercent", { min: 0, max: 100 }) && typeof p.status === "string" && numberField(p, "sent", { integer: true, min: 0 }) && numberField(p, "received", { integer: true, min: 0 }); });
  return true;
}
function containsNonFinite(value: unknown): boolean {
  if (typeof value === "number") return !Number.isFinite(value);
  if (Array.isArray(value)) return value.some(containsNonFinite);
  if (value && typeof value === "object") return Object.values(value).some(containsNonFinite);
  return false;
}

export function parseTelemetryEvent(value: unknown): TelemetryEvent | undefined {
  if (!value || typeof value !== "object" || Array.isArray(value)) return undefined;
  const e = value as Record<string, unknown>;
  const legacy = e.version === LEGACY_TELEMETRY_VERSION;
  if (!legacy && e.version !== TELEMETRY_VERSION) return undefined;
  if (typeof e.id !== "string" || e.id.length === 0 || e.id.length > 256 || !SAFE_ID.test(e.id)) return undefined;
  if (typeof e.seq !== "number" || !Number.isSafeInteger(e.seq) || e.seq < 1) return undefined;
  if (typeof e.ts !== "number" || !Number.isFinite(e.ts) || e.ts < 0) return undefined;
  if (typeof e.sessionId !== "string" || e.sessionId.length === 0 || e.sessionId.length > 128 || !SAFE_ID.test(e.sessionId)) return undefined;
  if (typeof e.workspaceId !== "string" || !WORKSPACE_ID.test(e.workspaceId)) return undefined;
  if (typeof e.type !== "string" || e.type.length === 0 || e.type.length > 160 || !TYPE_NAME.test(e.type)) return undefined;
  const rawPayload = objectPayload(e.payload);
  if (!rawPayload) return undefined;
  const common = TYPES.has(e.type as KnownTelemetryEventType);
  // v1 predates attempts: a legacy record claiming one is not a record any producer wrote.
  if (legacy && (!common || e.type === "agent.attempt")) return undefined;
  const producerId = legacy ? "pi-persona" : e.producerId;
  const producerVersion = legacy ? "legacy-v1" : e.producerVersion;
  if (typeof producerId !== "string" || producerId.length === 0 || producerId.length > 96 || !SAFE_ID.test(producerId)) return undefined;
  if (typeof producerVersion !== "string" || producerVersion.length === 0 || producerVersion.length > 64 || !SAFE_ID.test(producerVersion)) return undefined;
  const envelope = {
    version: TELEMETRY_VERSION,
    producerId,
    producerVersion,
    id: e.id,
    seq: e.seq,
    ts: e.ts,
    sessionId: e.sessionId,
    workspaceId: e.workspaceId,
  } as const;
  if (e.type === "flow.job" && producerId === FLOW_PRODUCER_ID) {
    const payload = projectJob(rawPayload);
    return payload && { ...envelope, type: "flow.job", payload };
  }
  if (e.type === "flow.usage" && producerId === FLOW_PRODUCER_ID) {
    const payload = projectUsageObservation(rawPayload);
    return payload && { ...envelope, type: "flow.usage", payload };
  }
  if (common && containsNonFinite(rawPayload)) return undefined;
  const payload = common ? projectTelemetryPayload(e.type, rawPayload) : {};
  if (legacy && e.type === "agent.removed") delete payload.review;
  if (common && !validKnownPayload(e.type, payload)) return undefined;
  return { ...envelope, type: e.type, payload };
}
