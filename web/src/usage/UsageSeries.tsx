import { useId, useLayoutEffect, useRef, useState, type KeyboardEvent } from "react";
import { flushSync } from "react-dom";
import { ChevronDown, ChevronLeft, ChevronRight } from "lucide-react";
import { aggregateUsage } from "../observations";
import { entityKey, type GraphState } from "../../../src/reducer";
import { formatTime, type EntityId } from "../presentation";
import { priceOrigin, usageBreakdown } from "./breakdown";
import { count, price } from "./format";
import { runAgentKey } from "./receipts";
import { priceLabels, sourceLabels } from "./report";
import type { UsagePoint } from "./select";
import { describeScale, describeValue, exactUsd, metrics, metricValue, pageBounds, PAGE_SIZE, type Metric } from "./series";
import { TokenSplit } from "./TokenSplit";
import "./series.css";

interface Props {
  points: readonly UsagePoint[];
  onReview: (key: string) => void;
  /** Names and links for exact keys only. The session ID stays visible beside them. */
  graph?: Pick<GraphState, "instances" | "agents">;
  onSelect?: (entity: EntityId) => void;
}

/** One bar per sample in recorded order: no aggregation, no interpolation. */
export function UsageSeries({ points, onReview, graph, onSelect }: Props) {
  const [metric, setMetric] = useState<Metric>("tokens");
  // Keys, never indexes: live deltas and eviction cannot move what was picked.
  // `pageKey` is the last sample of an older page; null follows the latest one.
  const [pageKey, setPageKey] = useState<string | null>(null);
  // `after` is the number of bars following the picked one, so its page stays put.
  const [picked, setPicked] = useState<{ key: string; after: number } | null>(null);
  const [focusKey, setFocusKey] = useState<string | null>(null);
  const detailId = useId();
  const panel = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    // Reveal the choice on small screens without following incoming samples.
    if (picked) panel.current?.scrollIntoView?.({ block: "nearest" });
  }, [picked]);

  const indexOf = (key: string | null | undefined) => key == null ? -1 : points.findIndex(point => point.key === key);
  const selected = indexOf(picked?.key);
  const older = indexOf(pageKey);
  // Forget expired keys during render, so that a later scope cannot bring them back.
  if (picked && selected < 0) setPicked(null);
  if (pageKey !== null && older < 0) setPageKey(null);
  if (!points.length) return null;

  const { start, end } = pageBounds(points.length,
    selected >= 0 ? selected + 1 + picked!.after : older >= 0 ? older + 1 : points.length);
  const page = points.slice(start, end);
  const values = page.map(point => metricValue(point.sample, metric));
  const max = Math.max(0, ...values.filter(value => value !== undefined));
  const detail = points[selected];
  const totals = detail && aggregateUsage([detail.sample]);
  const receipt = detail?.sample.receipt;
  const sessionKey = detail && entityKey("pi-persona", detail.sample.piSessionId);
  const session = sessionKey ? graph?.instances[sessionKey] : undefined;
  const run = detail && receipt?.kind === "run" ? graph?.agents[runAgentKey(detail.sample.piSessionId, receipt)] : undefined;
  const tabStop = page.some(point => point.key === focusKey) ? focusKey : detail?.key ?? page.at(-1)!.key;

  function describeBar(offset: number) {
    return `Sample ${count.format(start + offset + 1)} of ${count.format(points.length)}: ${describeValue(values[offset], metric)}`;
  }

  function pick(key: string) {
    const index = page.findIndex(point => point.key === key);
    setPicked(index === -1 ? null : { key, after: page.length - 1 - index });
  }

  function turn(requestedEnd: number) {
    setPicked(null);
    setFocusKey(null);
    setPageKey(requestedEnd >= points.length ? null : points[pageBounds(points.length, requestedEnd).end - 1]!.key);
  }

  function close(section: Element) {
    flushSync(() => { setFocusKey(detail!.key); setPicked(null); });
    // The page resumes where it was, which may no longer include the closed sample.
    section.querySelector<HTMLElement>('.series-bar[tabindex="0"]')?.focus();
  }

  function move(event: KeyboardEvent<HTMLDivElement>) {
    if (event.altKey || event.ctrlKey || event.metaKey) return;
    const bars = Array.from(event.currentTarget.querySelectorAll("button"));
    const from = bars.indexOf(event.target as HTMLButtonElement);
    const to = event.key === "ArrowLeft" ? from - 1 : event.key === "ArrowRight" ? from + 1
      : event.key === "Home" ? 0 : event.key === "End" ? bars.length - 1 : undefined;
    if (to === undefined) return;
    event.preventDefault();
    bars[to]?.focus();
  }

  return <section className="usage-series" aria-label="Usage per sample" onKeyDown={event => {
    if (event.key !== "Escape" || !detail) return;
    // Claimed here: the dashboard's own Escape handler skips prevented events.
    event.preventDefault();
    close(event.currentTarget);
  }}>
    <div className="series-head">
      <h3>Recorded order →</h3>
      <label className="select-wrap series-metric"><select aria-label="Chart metric" value={metric} onChange={event => setMetric(event.target.value as Metric)}>
        {Object.entries(metrics).map(([value, label]) => <option key={value} value={value}>{label}</option>)}
      </select><ChevronDown size={14} /></label>
    </div>
    <div className="series-bars" role="toolbar" aria-label="Samples in recorded order" onKeyDown={move}>
      {page.map((point, offset) => {
        const value = values[offset];
        const open = point.key === detail?.key;
        return <button type="button" key={point.key} className="series-bar"
          data-state={value === undefined ? metric === "cost" ? "missing" : "none" : value === 0 ? "zero" : "value"}
          aria-label={describeBar(offset)}
          aria-expanded={open} aria-controls={open ? detailId : undefined}
          tabIndex={point.key === tabStop ? 0 : -1} onFocus={() => setFocusKey(point.key)}
          onClick={event => open ? close(event.currentTarget.closest("section")!) : pick(point.key)}>
          <i style={{ height: value ? `${value / max * 100}%` : undefined }} />
        </button>;
      })}
    </div>
    <div className="series-foot">
      <span>{count.format(start + 1)}–{count.format(end)} of {count.format(points.length)} · {describeScale(values, metric)}</span>
      {points.length > PAGE_SIZE && <span className="series-pager">
        <button type="button" aria-label="Older samples" aria-disabled={start === 0}
          onClick={() => { if (start > 0) turn(start); }}><ChevronLeft size={15} aria-hidden="true" /></button>
        <button type="button" aria-label="Newer samples" aria-disabled={end === points.length}
          onClick={() => { if (end < points.length) turn(end + PAGE_SIZE); }}><ChevronRight size={15} aria-hidden="true" /></button>
      </span>}
    </div>
    {page.length > 10 && <label className="select-wrap series-picker"><select aria-label="Inspect sample" value={detail?.key ?? ""} onChange={event => pick(event.target.value)}>
      <option value="">Inspect a sample…</option>
      {page.map((point, index) => <option key={point.key} value={point.key}>{describeBar(index)}</option>)}
    </select><ChevronDown size={14} /></label>}
    {detail && totals && <div className="series-detail" ref={panel} id={detailId} role="group" aria-label="Sample detail">
      <strong>Sample {count.format(selected + 1)} of {count.format(points.length)}</strong> <small>· Observed {formatTime(detail.ts)}</small>
      <dl className="series-facts">
        <div><dt>Session</dt><dd>{session && onSelect ? <button className="text-button" onClick={() => onSelect({ type: "instance", key: sessionKey! })}>{session.displayName}</button> : session?.displayName}
          {session && session.displayName !== detail.sample.piSessionId && " · "}{session?.displayName !== detail.sample.piSessionId && detail.sample.piSessionId}</dd></div>
        <div><dt>Source</dt><dd>{sourceLabels[detail.sample.source]}</dd></div>
        {detail.sample.route && <div><dt>{detail.sample.route.basis === "response" ? "Response model" : "Requested model"}</dt>
          <dd>{detail.sample.route.provider} / {detail.sample.route.model}</dd></div>}
        {receipt && <div><dt>Delegated work</dt>
          <dd>{receipt.kind !== "run" ? "Several runs possible" : run && onSelect
            ? <button className="text-button" onClick={() => onSelect({ type: "agent", key: run.key })}>{receipt.runId}</button> : receipt.runId} · {receipt.via}</dd></div>}
        {detail.sample.outcome && <div><dt>Response</dt><dd>{detail.sample.outcome === "error" ? "Failed" : "Aborted"}</dd></div>}
        <div><dt>Tokens</dt><dd>{count.format(totals.tokens)}</dd></div>
        <div><dt>Reported USD</dt>
          <dd data-price={!totals.priced ? "missing" : totals.cost === 0 ? "zero" : "reported"}>
            {totals.priced ? exactUsd(totals.cost) : price(totals)}
          </dd></div>
        {totals.priced > 0 && <div><dt>Price origin</dt><dd>{priceOrigin(detail.sample) === "unknown" ? "Unknown" : priceLabels[priceOrigin(detail.sample)]}</dd></div>}
      </dl>
      <TokenSplit totals={totals} breakdown={usageBreakdown([detail.sample])} />
      {detail.replayable
        ? <button type="button" className="text-button" onClick={() => onReview(detail.key)}>Review sample</button>
        : <p>Review unavailable: this sample is outside the replay positions.</p>}
    </div>}
  </section>;
}
