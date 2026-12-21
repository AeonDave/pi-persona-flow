import { useEffect, useRef, useState } from "react";
import { ArrowUpRight, Bell, Check, CheckCheck, CircleAlert, CircleCheck, Crosshair, Gauge, History, MailWarning, MessageCircleQuestion, RadioTower, Terminal, Undo2, X } from "lucide-react";
import type { AttentionItem } from "../../src/attention";
import type { GraphState } from "../../src/reducer";
import type { WorkspaceSummary } from "../../shared/workspaces";
import { formatElapsed, formatTime, messageRouteIds } from "./presentation";
import { liveStream } from "./state";

export type Destination = "Map" | "Inspect" | "Trace" | "Traffic" | "Usage";
const signals = {
  agent: { icon: CircleAlert, title: "Agent failed", hint: "Review the final calls and any recorded verdict before deciding whether to retry in Pi.", link: "Trace" },
  waiting: { icon: MessageCircleQuestion, title: "Waiting for supervisor", hint: "Check the request in the owning Pi session. Only the supervisor can reply.", link: "Traffic" },
  context: { icon: Gauge, title: "Context pressure", hint: "Check the remaining context in Pi. Consider compaction or a handoff.", link: "Usage" },
  message: { icon: MailWarning, title: "Delivery problem", hint: "Check the destination and delivery state before resending from Pi.", link: "Traffic" },
  tools: { icon: Terminal, title: "Repeated tool failures", hint: "Compare the failed calls. These reports do not mean the worker failed.", link: "Trace" },
  offline: { icon: RadioTower, title: "Stream offline", hint: "No recent telemetry. The last worker state is preserved.", link: "Trace" },
} as const;

export function signalTitle(item: AttentionItem) {
  if (item.kind === "tools" && item.toolKeys?.length === 1) return "Tool failed";
  return signals[item.kind].title;
}

type Tab = "Active" | "Acknowledged" | "History";
type Props = {
  graph: GraphState;
  items: AttentionItem[];
  reviewed: ReadonlySet<string>;
  review: boolean;
  workspace?: WorkspaceSummary;
  others: WorkspaceSummary[];
  onWorkspace: (id: string) => void;
  onReview: (id: string) => void;
  onGo: (item: AttentionItem, destination: Destination) => void;
  onClose: () => void;
};

function Signal({ graph, item, seen, review, onGo, onReview }: Pick<Props, "graph" | "review" | "onGo" | "onReview"> & { item: AttentionItem; seen: boolean }) {
  const { kind, entity, session, ts, reason, label } = item;
  const { icon: Icon, hint, link } = signals[kind];
  const owner = graph.instances[session]!;
  const message = item.messageKey && graph.messages.find(m => m.key === item.messageKey);
  const calls = item.toolKeys?.length;
  const tool = entity.type === "tool" && graph.tools[entity.key];
  const title = signalTitle(item);
  const canLocate = review || liveStream(owner.status);
  const agent = entity.type === "agent" ? graph.agents[entity.key] : undefined;
  const elapsed = Math.max(owner.updatedAt, agent?.updatedAt ?? 0) - ts;
  const waiting = kind === "waiting" && item.active && elapsed >= 1000;
  const verdict = agent?.review;
  const instruction = verdict && kind === "agent"
    ? `Critic: ${verdict.status} after ${verdict.rounds} ${verdict.rounds === 1 ? "round" : "rounds"}. Inspect the review in Pi.`
    : hint;
  const route = message ? messageRouteIds(message) : undefined;
  const detail = message ? `${label} · ${reason}` : kind === "context" ? reason : calls ? `${label} ×${calls}` : label;
  const source = tool ? graph.agents[tool.agentKey]?.label ?? tool.agentId : undefined;
  return <article className="signal" data-kind={kind} data-muted={!item.active || seen}>
    <div className="signal-icon"><Icon size={16} /></div>
    <div className="signal-body">
      <div className="signal-heading"><h3>{title}</h3><time title={`Observed ${new Date(ts).toLocaleString()}`}>{waiting ? formatElapsed(elapsed) : formatTime(ts)}</time></div>
      <strong>{detail}</strong>
      <div className="signal-origin" title={session}>{owner.displayName} / {owner.sessionId}{source && ` / ${source}`}</div>
      {route && <div className="signal-route">{route}</div>}
      {item.active && !review ? <p>{instruction}</p> : kind === "offline" && <p>{hint}</p>}
      <div className="signal-actions">
        <button className="signal-primary" onClick={() => onGo(item, link)}>{link}<ArrowUpRight size={13} /></button>
        {canLocate && <button onClick={() => onGo(item, "Map")}><Crosshair size={13} />Locate</button>}
        <button onClick={() => onGo(item, "Inspect")}>Inspect</button>
        {!review && item.active && <button className="signal-tick" aria-label={`${seen ? "Restore" : "Acknowledge"} alert: ${title}, ${label}`}
          title={seen ? "Restore alert" : "Acknowledge in this tab"} onClick={() => onReview(item.id)}>
          {seen ? <Undo2 size={16} /> : <Check size={16} />}</button>}
      </div>
    </div>
  </article>;
}

export function AttentionCenter({ graph, items, reviewed, review, workspace, others, onWorkspace, onReview, onGo, onClose }: Props) {
  const [tab, setTab] = useState<Tab>("Active");
  const [limit, setLimit] = useState(20);
  const panel = useRef<HTMLElement>(null);
  const list = useRef<HTMLDivElement>(null);
  const tabs = {
    Active: items.filter(item => item.active && !reviewed.has(item.id)),
    Acknowledged: items.filter(item => item.active && reviewed.has(item.id)),
    History: items.filter(item => !item.active),
  };
  const rows = review ? items : tabs[tab];
  useEffect(() => { panel.current?.focus({ preventScroll: true }); }, []);
  useEffect(() => { setLimit(20); if (list.current) list.current.scrollTop = 0; }, [tab, review]);
  return <aside ref={panel} tabIndex={-1} aria-label="Attention center" className="signal-panel inspector">
    <div className="signal-header">
      <div><h2>{review ? <History size={19} /> : <Bell size={19} />}{review ? "Recorded signals" : "Needs attention"}</h2>
        <span>{workspace?.label ?? "Workspace"} · {review ? "At replay cursor" : "Current scope"}</span></div>
      <button className="icon-button" aria-label="Close attention center" onClick={onClose}><X size={17} /></button>
    </div>
    {!review && <div className="signal-tabs" role="group" aria-label="Alert status">
      {(Object.keys(tabs) as Tab[]).map(name => <button key={name} aria-pressed={tab === name} onClick={() => setTab(name)}>{name} <b>{tabs[name].length}</b></button>)}
    </div>}
    <div className="signal-list" ref={list}>
      {!review && others.length > 0 && <div className="other-signals">
        <span>Live in other workspaces · all signals</span>
        <div>{others.map(other => <button key={other.id} title={other.id} aria-label={`Open alerts in ${other.label} · ${other.id}`}
          onClick={() => onWorkspace(other.id)}><span>{other.label}</span><b>{other.attentionCount}</b><ArrowUpRight size={13} /></button>)}</div>
      </div>}
      {!rows.length && <div className="signal-empty"><CircleCheck size={25} /><b>{review ? "No signals at this position" : tab === "Active" ? "No active alerts" : tab === "History" ? "No earlier signals" : "Nothing acknowledged"}</b>
        <p>{review ? "Step forward to see later observations." : tab === "Active" ? "Check History for one-off failures and past signals." : "This list follows the current scope and retained events."}</p></div>}
      {rows.slice(0, limit).map(item => <Signal key={item.id} item={item} graph={graph} seen={reviewed.has(item.id)} review={review} onReview={onReview} onGo={onGo} />)}
      {rows.length > limit && <button className="history-more" onClick={() => setLimit(limit + 20)}>Show more · {limit} of {rows.length}</button>}
    </div>
    <div className="signal-note"><CheckCheck size={16} />{review ? "Recorded observations only. Live alerts are separate." : "Acknowledge in this tab only. Nothing changes in Pi."}</div>
  </aside>;
}
