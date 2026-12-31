import { useEffect, useLayoutEffect, useMemo, useRef, useState, type CSSProperties } from "react";
import { Bot, CircleDot, GitFork, Layers, Radio, Server, Terminal, Users } from "lucide-react";
import { CONTEXT_ALERT_PERCENT, type GraphState } from "../../src/reducer";
import type { UsageObservation } from "../../shared/protocol";
import { usageBySession } from "./observations";
import { UsageChip } from "./Usage";
import { canvasSurfaceSize, computeLayout, type Layout, type Rect } from "./layout";
import { instanceCanvasCaption, shouldAnimateTraffic, type EntityId } from "./presentation";

interface Props {
  graph: GraphState;
  review: boolean;
  samples?: UsageObservation[];
  selected?: EntityId;
  onSelect: (entity: EntityId) => void;
}

const icons = { council: Users, delegate: Layers, flow: GitFork };
const paints = { hierarchy: "#627389", intercom: "#4ed8c3", exocom: "#bd9bff", other: "#93bcff" };
const solid: number[] = [];
const queued = [6, 6];
const sameEntity = (a: EntityId, b?: EntityId) => a.type === b?.type && a.key === b.key;

/** Only connectors are painted. The surface is viewport-sized even on deep, long-running trees. */
function paint(ctx: CanvasRenderingContext2D, layout: Layout, top: number, height: number, scale: number, phase: number, selected?: EntityId) {
  ctx.setTransform(scale, 0, 0, scale, 0, -top * scale);
  ctx.clearRect(0, top, layout.width, height);
  ctx.lineJoin = "round";
  const bottom = top + height;
  let moving = false;
  for (const link of layout.links) {
    const { from, to, channel } = link;
    if (channel === "hierarchy") {
      if (Math.max(from.y, to.y) < top || Math.min(from.y, to.y) > bottom) continue;
      ctx.strokeStyle = paints.hierarchy;
      ctx.globalAlpha = .6;
      ctx.lineWidth = 1.3;
      ctx.setLineDash(solid);
      const mid = (from.y + to.y) / 2;
      ctx.beginPath();
      ctx.moveTo(from.x, from.y);
      ctx.bezierCurveTo(from.x, mid, to.x, mid, to.x, to.y);
      ctx.stroke();
      continue;
    }
    if (link.maxY < top || link.minY > bottom) continue;
    const emphatic = sameEntity(link.source, selected) || sameEntity(link.target, selected);
    moving ||= link.active;
    ctx.strokeStyle = paints[channel];
    ctx.globalAlpha = emphatic || link.active ? 1 : .72;
    ctx.lineWidth = emphatic ? 2.5 : 1.7;
    ctx.setLineDash(link.active ? queued : solid);
    ctx.lineDashOffset = link.active ? -phase : 0;
    ctx.beginPath();
    ctx.moveTo(from.x, from.y);
    for (let i = 1; i < link.path.length; i++) {
      const point = link.path[i]!;
      ctx.lineTo(point.x, point.y);
    }
    ctx.stroke();
    const { tip, left, right } = link.arrow;
    ctx.globalAlpha = emphatic || link.active ? 1 : .92;
    ctx.fillStyle = paints[channel];
    ctx.beginPath();
    ctx.moveTo(tip.x, tip.y);
    ctx.lineTo(left.x, left.y);
    ctx.lineTo(right.x, right.y);
    ctx.closePath();
    ctx.fill();
  }
  ctx.setLineDash(solid);
  ctx.globalAlpha = 1;
  ctx.lineWidth = 1;
  ctx.font = "bold 10px system-ui, sans-serif";
  ctx.textAlign = "center";
  ctx.textBaseline = "middle";
  for (const link of layout.links) {
    if (link.channel === "hierarchy" || !link.badge) continue;
    const { x, y, width, text } = link.badge;
    if (y + 7 < top || y - 7 > bottom) continue;
    ctx.beginPath();
    ctx.roundRect(x - width / 2, y - 7, width, 14, 5);
    ctx.fillStyle = "#111821";
    ctx.fill();
    ctx.strokeStyle = paints[link.channel];
    ctx.stroke();
    ctx.fillStyle = paints[link.channel];
    ctx.fillText(text, x, y);
  }
  return moving;
}

function GraphNode({ node, graph, active, onSelect }: {
  node: Rect; graph: GraphState; active: boolean; onSelect: Props["onSelect"];
}) {
  const { entity, label, status, detail, span, contextPercent, meta } = node;
  const agent = entity.type === "agent" ? graph.agents[entity.key] : undefined;
  const kind = agent?.kind ?? entity.type;
  const Icon = entity.type === "instance" ? Server : entity.type === "tool" ? Terminal : entity.type === "peer" ? Radio
    : Object.hasOwn(icons, kind) ? icons[kind as keyof typeof icons] : Bot;
  const caption = [label, kind, status, detail, agent?.review?.status, entity.key].filter(Boolean).join(" · ");
  return <button type="button" className={`graph-node-target node-${entity.type}`}
    style={{ left: node.x, top: node.y, width: node.width, height: node.height, "--node": node.color } as CSSProperties}
    title={caption} aria-label={`${entity.type} ${label}, ${status}${detail ? ", " + detail : ""}`}
    aria-pressed={active} onClick={() => onSelect(entity)}>
    <span className="node-name"><Icon size={entity.type === "tool" ? 12 : 15} /><strong>{label}</strong>
      {meta && <small>{meta}</small>}
    </span>
    {entity.type !== "tool" && <>
      <span className="node-status"><i />{status}{span && <time>{span}</time>}</span>
      {entity.type !== "peer" && <span className="node-detail">{agent?.review ? `Critic: ${agent.review.status}` : detail || kind}</span>}
    </>}
    {contextPercent !== undefined && <span className="node-context" data-high={contextPercent >= CONTEXT_ALERT_PERCENT} title={`Context window: ${contextPercent}%`}>
      {Math.round(contextPercent)}%<span><i style={{width: `${Math.min(100, contextPercent)}%`}} /></span>
    </span>}
  </button>;
}

export function GraphCanvas({ graph, review, selected, onSelect, samples }: Props) {
  const usage = useMemo(() => usageBySession(samples ?? []), [samples]);
  const viewport = useRef<HTMLDivElement>(null);
  const canvas = useRef<HTMLCanvasElement>(null);
  const [size, setSize] = useState({ width: 900, height: 600, scale: 1 });
  useLayoutEffect(() => {
    const element = viewport.current!;
    const sync = () => {
      const width = Math.max(280, element.clientWidth);
      const height = Math.max(1, element.clientHeight);
      const scale = window.devicePixelRatio || 1;
      setSize(old => old.width === width && old.height === height && old.scale === scale ? old : { width, height, scale });
    };
    sync();
    const observer = new ResizeObserver(sync);
    observer.observe(element);
    window.addEventListener("resize", sync);
    return () => { observer.disconnect(); window.removeEventListener("resize", sync); };
  }, []);
  const layout = useMemo(() => computeLayout(graph, size.width, size.height, review), [graph, size, review]);
  const surface = canvasSurfaceSize(size.width, size.height, size.scale);

  useEffect(() => {
    const element = viewport.current!;
    const ctx = canvas.current?.getContext("2d");
    if (!ctx) return;
    const motion = window.matchMedia("(prefers-reduced-motion: reduce)");
    let frame = 0;
    const refresh = () => { if (!frame) frame = requestAnimationFrame(draw); };
    const draw = (time: number) => {
      frame = 0;
      const animate = !review && !motion.matches;
      const moving = paint(ctx, layout, element.scrollTop, size.height, size.scale, animate ? (time / 38) % 12 : 0, selected);
      if (shouldAnimateTraffic(moving, !animate)) refresh();
    };
    refresh();
    element.addEventListener("scroll", refresh, { passive: true });
    motion.addEventListener("change", refresh);
    return () => {
      cancelAnimationFrame(frame);
      element.removeEventListener("scroll", refresh);
      motion.removeEventListener("change", refresh);
    };
  }, [layout, size, review, selected]);

  useEffect(() => {
    if (selected) viewport.current?.querySelector('[aria-pressed="true"]')?.scrollIntoView?.({ block: "center", inline: "nearest" });
  }, [selected, size.width]);

  const bottoms = new Map<string, number>();
  for (const rect of layout.rects) {
    if (rect.streamKey) bottoms.set(rect.streamKey, Math.max(bottoms.get(rect.streamKey) ?? 0, rect.y + rect.height));
  }
  const viewportContent = <div className="graph-viewport" ref={viewport}>
    <div className="graph-canvas-shell" style={{ width: layout.width, height: layout.height }}>
      {layout.rects.filter(rect => rect.entity.type === "instance").map(rect => {
        const owner = graph.instances[rect.entity.key]!;
        const observed = owner.producerId === "pi-persona" && usage.get(owner.sessionId);
        return <div className="stream-frame" key={rect.entity.key} style={{
          left: rect.x - 18, top: rect.y - 54, width: rect.width + 36, height: bottoms.get(rect.entity.key)! - rect.y + 72,
        }}>
          <div className="stream-head"><CircleDot size={13} /><span>{instanceCanvasCaption(owner)}</span>
            {observed && <UsageChip samples={observed} />}
            <code title={rect.entity.key}>{owner.sessionId}</code>
          </div>
        </div>;
      })}
      <canvas ref={canvas} width={surface.pixelWidth} height={surface.pixelHeight}
        style={{width: surface.cssWidth, height: surface.cssHeight}} aria-hidden="true" />
      <div className="graph-node-targets" role="group" aria-label={review ? "Recorded topology" : "Live Pi instance and agent topology"}>
        {layout.rects.map(node => <GraphNode key={`${node.entity.type}:${node.entity.key}`} node={node} graph={graph}
          active={selected?.type === node.entity.type && selected.key === node.entity.key} onSelect={onSelect} />)}
      </div>
    </div>
  </div>;
  return <>
    {layout.skippedTrafficRoutes > 0 && <span className="route-limit">{layout.skippedTrafficRoutes} routes omitted · see Traffic</span>}
    {viewportContent}
  </>;
}
