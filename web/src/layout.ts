import { entityKey, type AgentView, type GraphState, type MessageView, type ToolView } from "../../src/reducer";
import { liveStream } from "./state";
import {
  agentElapsed, agentTitle, displayAgentStatus, formatElapsed, inFlightTraffic, liveTool, rankCanvasTools,
  summaryLine, toolOwnerKey, toolStats, unresolvedOwner, type EntityId,
} from "./presentation";

type Point = { x: number; y: number };
export type Rect = Point & { width: number; height: number; entity: EntityId; streamKey?: string; color: string; label: string; status: string; meta?: string; detail?: string; span?: string; contextPercent?: number };

const INSTANCE_BODY = 76;
const AGENT_BODY = 70;
const CHIP_STRIP = 30;

type LinkEndpoints = { from: Point; to: Point; active: boolean };
export type TrafficLink = LinkEndpoints & {
  channel: "intercom" | "exocom" | "other";
  source: EntityId; target: EntityId; count: number;
  path: Point[]; minY: number; maxY: number;
  arrow: { tip: Point; left: Point; right: Point; segment: number };
  badge?: Point & { width: number; text: string };
};
export type Layout = {
  rects: Rect[]; links: Array<(LinkEndpoints & { channel: "hierarchy" }) | TrafficLink>; width: number; height: number;
  /** Distinct directed routes with visible endpoints omitted by the router, not message counts. */
  skippedTrafficRoutes: number;
};

const COLORS = { cyan: "#66e4c3", magenta: "#c3a6ff", amber: "#ffca7b", red: "#ff909e", muted: "#a2b3c9" };

export function canvasSurfaceSize(width: number, height: number, devicePixelRatio: number): { cssWidth: number; cssHeight: number; pixelWidth: number; pixelHeight: number; scale: number } {
  const scale = Number.isFinite(devicePixelRatio) && devicePixelRatio > 0 ? devicePixelRatio : 1;
  return { cssWidth: width, cssHeight: height, pixelWidth: Math.round(width * scale), pixelHeight: Math.round(height * scale), scale };
}

function statusColor(status: string): string {
  // Same meaning as .status-dot: red failed, amber wants a look, silence is not a failure.
  if (status === "failed") return COLORS.red;
  if (["done", "stopped", "removed", "idle"].includes(status)) return COLORS.muted;
  if (["waiting", "queued", "stale"].includes(status)) return COLORS.amber;
  return COLORS.cyan;
}
const SIBLING_GAP = 10;
const SIBLING_MIN = 128;
const SIBLING_MAX = 176;

/** Pack siblings into as many columns as `available` can hold without overlap. Shrink below the
 *  preferred min only when a single column would still overflow. */
export function siblingColumns(count: number, available: number): { cols: number; itemWidth: number } {
  const usable = Math.max(1, available);
  if (count <= 0) return { cols: 1, itemWidth: Math.min(SIBLING_MAX, usable) };
  const cols = Math.min(count, Math.max(1, Math.floor((usable + SIBLING_GAP) / (SIBLING_MIN + SIBLING_GAP))));
  const itemWidth = Math.min(SIBLING_MAX, Math.max(1, (usable - (cols - 1) * SIBLING_GAP) / cols));
  return { cols, itemWidth };
}

function toolColor(tool: ToolView): string {
  if (tool.status === "failed") return COLORS.red;
  if (liveTool(tool)) return COLORS.cyan;
  return COLORS.muted;
}

function placeToolChips(owner: Rect, { visible, hidden }: ReturnType<typeof rankCanvasTools>, rects: Rect[], graph: GraphState): void {
  if (visible.length === 0) return;
  owner.meta = hidden > 0 ? `+${hidden}` : undefined;
  const gap = 4;
  const inner = Math.max(44, owner.width - 16);
  const chipW = Math.min(110, Math.max(28, (inner - gap * (visible.length - 1)) / visible.length));
  const chipH = 23;
  const chipY = owner.y + owner.height - 5 - chipH;
  visible.forEach((tool, index) => {
    rects.push({
      x: owner.x + 8 + index * (chipW + gap), y: chipY, width: chipW, height: chipH,
      entity: { type: "tool", key: tool.key }, streamKey: owner.streamKey,
      color: toolColor(tool), label: tool.name, status: tool.status,
      detail: unresolvedOwner(tool, graph) ? `Unresolved owner: ${tool.agentId}` : undefined,
    });
  });
}

function append<K, T>(groups: Map<K, T[]>, key: K, value: T): void {
  const bucket = groups.get(key);
  if (bucket) bucket.push(value);
  else groups.set(key, [value]);
}

const ROUTE_MARGIN = 4;
const BADGE_HEIGHT = 14;
const MAX_TRAFFIC_ROUTES = 128;
const MAX_DETOUR_STEPS = 4_096;

type Box = { x: number; y: number; width: number; height: number };
type Port = { tip: Point; outer: Point };

function ports(box: Box, lane: number): Port[] {
  const sides: Array<[number, number, number, number]> = [
    [box.x, box.y + box.height / 2 + lane, -1, 0],
    [box.x + box.width, box.y + box.height / 2 + lane, 1, 0],
    [box.x + box.width / 2 + lane, box.y, 0, -1],
    [box.x + box.width / 2 + lane, box.y + box.height, 0, 1],
  ];
  return sides.map(([x, y, dx, dy]) => ({
    tip: { x: x + 2 * dx, y: y + 2 * dy },
    outer: { x: x + ROUTE_MARGIN * dx, y: y + ROUTE_MARGIN * dy },
  }));
}

const distance = (a: Point, b: Point) => Math.abs(a.x - b.x) + Math.abs(a.y - b.y);

function simplify(points: Point[]): Point[] {
  const result: Point[] = [];
  for (const point of points) {
    const last = result.at(-1);
    if (last && distance(last, point) === 0) continue;
    const before = result.at(-2);
    if (before && last && ((before.x === last.x && last.x === point.x) || (before.y === last.y && last.y === point.y)) &&
      distance(before, point) === distance(before, last) + distance(last, point)) result.pop();
    result.push(point);
  }
  return result;
}

function overlaps(a: Box, b: Box, pad = 0): boolean {
  return a.x + a.width > b.x - pad && a.x < b.x + b.width + pad &&
    a.y + a.height > b.y - pad && a.y < b.y + b.height + pad;
}

/** Route once per layout. Prefer short gutter paths; a lazy grid search handles irregular trees
 *  when no simple path works. Tool chips are contained inside their owner's obstacle. */
function trafficRouter(rects: Rect[], width: number, height: number) {
  const obstacles = rects.filter(rect => rect.entity.type !== "tool").sort((a, b) => a.y - b.y);
  // A short segment should not scan every row in a 2,000-worker graph.
  const tallest = obstacles.reduce((height, rect) => Math.max(height, rect.height), 0);
  function blocked(box: Box, padding: number) {
    let lo = 0, hi = obstacles.length;
    const min = box.y - tallest - padding;
    while (lo < hi) {
      const mid = (lo + hi) >>> 1;
      if (obstacles[mid]!.y < min) lo = mid + 1;
      else hi = mid;
    }
    for (let i = lo; i < obstacles.length; i++) {
      const rect = obstacles[i]!;
      if (rect.y > box.y + box.height + padding) break;
      if (overlaps(box, rect, padding)) return true;
    }
    return false;
  }
  let detourSteps = MAX_DETOUR_STEPS;
  const badges: Box[] = [];
  const clear = (a: Point, b: Point) => {
    const x = Math.min(a.x, b.x), y = Math.min(a.y, b.y);
    if (x < 2 || y < 2 || Math.max(a.x, b.x) > width - 2 || Math.max(a.y, b.y) > height - 2) return false;
    const line = { x, y, width: Math.abs(a.x - b.x), height: Math.abs(a.y - b.y) };
    return !blocked(line, 1.5);
  };
  const axis = (values: number[], limit: number) => [...new Set(values.filter(n => n >= 2 && n <= limit - 2))].sort((a, b) => a - b);
  const gridX = obstacles.flatMap(rect => [rect.x - ROUTE_MARGIN, rect.x + rect.width + ROUTE_MARGIN]);
  const gridY = obstacles.flatMap(rect => [rect.y - ROUTE_MARGIN, rect.y + rect.height + ROUTE_MARGIN]);

  function detour(starts: Port[], ends: Port[]): Point[] | undefined {
    if (detourSteps === 0 || !starts.length || !ends.length) return;
    const outer = [...starts, ...ends].map(p => p.outer);
    const xs = axis([...gridX, ...outer.map(p => p.x)], width);
    const ys = axis([...gridY, ...outer.map(p => p.y)], height);
    const stride = xs.length;
    const index = (p: Point) => ys.indexOf(p.y) * stride + xs.indexOf(p.x);
    const point = (i: number) => ({ x: xs[i % stride]!, y: ys[Math.floor(i / stride)]! });
    const sources = new Map(starts.map(p => [index(p.outer), p.tip]));
    const targets = new Map(ends.map(p => [index(p.outer), p.tip]));
    const queue = [...sources.keys()];
    const prev = new Map(queue.map(i => [i, -1]));
    for (let cursor = 0; cursor < queue.length && detourSteps > 0; cursor++) {
      detourSteps--;
      const i = queue[cursor]!, target = targets.get(i);
      if (target) {
        const path = [target];
        let at = i;
        while (true) {
          path.push(point(at));
          const parent = prev.get(at)!;
          if (parent < 0) break;
          at = parent;
        }
        path.push(sources.get(at)!);
        return simplify(path.reverse());
      }
      const here = point(i);
      const col = i % stride;
      for (const next of [col > 0 ? i - 1 : -1, col + 1 < stride ? i + 1 : -1, i - stride, i + stride]) {
        if (next < 0 || next >= stride * ys.length || prev.has(next) || !clear(here, point(next))) continue;
        prev.set(next, i);
        queue.push(next);
      }
    }
  }

  function route(from: Rect, to: Rect, lane: number, opposing?: Point[]): Point[] | undefined {
    const reverse = opposing?.slice(1).map((b, i) => [opposing[i]!, b] as const) ?? [];
    const shared = (a: Point, b: Point) => reverse.reduce((sum, [c, d]) => {
      if (a.x === b.x && a.x === c.x && a.x === d.x) return sum + common(a.y, b.y, c.y, d.y);
      if (a.y === b.y && a.y === c.y && a.y === d.y) return sum + common(a.x, b.x, c.x, d.x);
      return sum;
    }, 0);
    const common = (a: number, b: number, c: number, d: number) => Math.max(0, Math.min(Math.max(a, b), Math.max(c, d)) - Math.max(Math.min(a, b), Math.min(c, d)));
    const loop = from === to;
    const starts = ports(from, loop ? -12 : lane).filter(p => clear(p.tip, p.outer));
    const ends = ports(to, loop ? 12 : lane).filter(p => clear(p.outer, p.tip));
    let best: Point[] | undefined, cost = Infinity;
    for (const start of starts) for (const end of ends) {
      const a = start.outer, b = end.outer;
      const consider = (between: Point[]) => {
        const path = simplify([start.tip, a, ...between, b, end.tip]);
        let score = (path.length - 2) * 9;
        for (let i = 1; i < path.length; i++) {
          const p = path[i - 1]!, q = path[i]!;
          if (!clear(p, q)) return;
          score += distance(p, q) + 2 * shared(p, q);
          if (score >= cost) return;
        }
        best = path;
        cost = score;
      };
      // Same-side self loops get as much clearance as their gutter allows.
      if (loop) {
        for (const offset of [12, 4, 0]) {
          if (a.x === b.x) {
            const x = a.x + Math.sign(a.x - start.tip.x) * offset;
            consider([{ x, y: a.y }, { x, y: b.y }]);
          } else if (a.y === b.y) {
            const y = a.y + Math.sign(a.y - start.tip.y) * offset;
            consider([{ x: a.x, y }, { x: b.x, y }]);
          }
          if (best) break;
        }
        continue;
      }
      consider([{ x: a.x, y: b.y }]);
      consider([{ x: b.x, y: a.y }]);
      for (const x of [(a.x + b.x) / 2 + lane, Math.min(a.x, b.x) - ROUTE_MARGIN, Math.max(a.x, b.x) + ROUTE_MARGIN, 8, width - 8]) {
        consider([{ x, y: a.y }, { x, y: b.y }]);
      }
      for (const y of [(a.y + b.y) / 2 + lane, Math.min(a.y, b.y) - ROUTE_MARGIN, Math.max(a.y, b.y) + ROUTE_MARGIN]) {
        consider([{ x: a.x, y }, { x: b.x, y }]);
      }
    }
    return best ?? detour(starts, ends);
  }

  function badgeFor(path: Point[], arrow: TrafficLink["arrow"], count: number): TrafficLink["badge"] {
    if (count < 2) return;
    const text = `×${count}`, badgeWidth = 9 + text.length * 7;
    const segments = path.slice(1).map((b, i) => ({ a: path[i]!, b, length: distance(path[i]!, b) })).sort((a, b) => b.length - a.length);
    for (const { a, b, length } of segments) {
      const half = (a.y === b.y ? badgeWidth : BADGE_HEIGHT) / 2;
      if (length < half * 2 + 12) continue;
      for (const fraction of [.5, .25, .75]) {
        const x = a.x + (b.x - a.x) * fraction, y = a.y + (b.y - a.y) * fraction;
        if (distance({ x, y }, a) < half + 4 || distance({ x, y }, b) < half + 4) continue;
        const box = { x: x - badgeWidth / 2, y: y - BADGE_HEIGHT / 2, width: badgeWidth, height: BADGE_HEIGHT };
        if (box.x < 2 || box.y < 2 || box.x + box.width > width - 2 || box.y + box.height > height - 2 ||
          overlaps({ ...arrow.tip, width: 0, height: 0 }, box, 11) ||
          blocked(box, 2) || badges.some(other => overlaps(box, other, 3))) continue;
        badges.push(box);
        return { x, y, width: badgeWidth, text };
      }
    }
  }
  function arrowFor(path: Point[]): TrafficLink["arrow"] {
    const arrowAt = (segment: number, maxWing: number): TrafficLink["arrow"] => {
      const a = path[segment - 1]!, tip = path[segment]!;
      const dx = Math.sign(tip.x - a.x), dy = Math.sign(tip.y - a.y);
      const length = Math.min(8, distance(a, tip));
      const wing = Math.min(maxWing, length / 2);
      const x = tip.x - length * dx, y = tip.y - length * dy;
      return { tip, left: { x: x - dy * wing, y: y + dx * wing }, right: { x: x + dy * wing, y: y - dx * wing }, segment };
    };
    // In a narrow gutter put a full-size arrow on the preceding segment rather than
    // drawing a tiny one in the last two pixels next to the button.
    for (let i = path.length - 1; i >= 1; i--) {
      if (distance(path[i - 1]!, path[i]!) < 7) continue;
      const arrow = arrowAt(i, 3.5);
      const { tip, left, right } = arrow;
      const x = Math.min(tip.x, left.x, right.x), y = Math.min(tip.y, left.y, right.y);
      const box = { x, y, width: Math.max(tip.x, left.x, right.x) - x, height: Math.max(tip.y, left.y, right.y) - y };
      if (x > 0 && y > 0 && x + box.width < width && y + box.height < height && !blocked(box, 0)) return arrow;
    }
    let last = path.length - 1;
    while (last > 1 && distance(path[last - 1]!, path[last]!) < 4) last--;
    return arrowAt(last, 1.5); // fits even on the minimum-clearance centerline
  }
  return { route, badgeFor, arrowFor };
}

export function computeLayout(graph: GraphState, width: number, height: number, review = false): Layout {
  const instances = Object.entries(graph.instances).filter(([, instance]) => review || liveStream(instance.status)).sort(([a], [b]) => a.localeCompare(b));
  const rects: Rect[] = [];
  const links: Layout["links"] = [];
  const pad = width < 500 ? 12 : 22;
  const cols = Math.max(1, Math.min(width >= 1100 ? 3 : width >= 685 ? 2 : 1, instances.length));
  const gap = 18;
  const cardWidth = (width - pad * 2 - gap * (cols - 1)) / cols;
  const agentsByStream = new Map<string, AgentView[]>();
  const toolsByOwner = new Map<string, ToolView[]>();
  const agentKeys = new Set(Object.keys(graph.agents));
  for (const agent of Object.values(graph.agents)) {
    append(agentsByStream, entityKey(agent.producerId, agent.sessionId), agent);
  }
  for (const tool of Object.values(graph.tools)) {
    append(toolsByOwner, toolOwnerKey(tool, agentKeys), tool);
  }
  let cardY = pad;
  for (let rowStart = 0; rowStart < instances.length; rowStart += cols) {
    let rowBottom = cardY;
    const instanceRow = instances.slice(rowStart, rowStart + cols);
    instanceRow.forEach(([sessionId, instance], col) => {
      const cardX = pad + col * (cardWidth + gap);
      const agents = agentsByStream.get(sessionId) ?? [];
      const instanceOwned = toolsByOwner.get(sessionId) ?? [];
      const instanceChips = rankCanvasTools(instanceOwned);
      const instanceStats = toolStats(instanceOwned);
      const unknown = instanceOwned.filter(tool => unresolvedOwner(tool, graph)).length;
      const root: Rect = {
        x: cardX + 18, y: cardY + 54, width: cardWidth - 36,
        height: INSTANCE_BODY + (instanceChips.visible.length > 0 ? CHIP_STRIP : 0),
        entity: { type: "instance", key: sessionId }, streamKey: sessionId, color: statusColor(instance.status),
        label: instance.displayName, status: instance.status,
        span: formatElapsed(instance.updatedAt - instance.startedAt),
        detail: [unknown && `${unknown} unresolved`, summaryLine(instance.model, instanceStats, instance.exocomEnabled)].filter(Boolean).join(" · "),
        contextPercent: instance.contextPercent,
      };
      rects.push(root);
      placeToolChips(root, instanceChips, rects, graph);
      const children = new Map<string | undefined, AgentView[]>();
      agents.sort((a, b) => a.startedAt - b.startedAt || a.key.localeCompare(b.key)).forEach((agent) => {
        append(children, agent.parentKey, agent);
      });
      const drawChildren = (parentKey: string | undefined, parentRect: Rect, left: number, available: number): number => {
        const childList = children.get(parentKey) ?? [];
        if (childList.length === 0) return parentRect.y + parentRect.height;
        const { cols, itemWidth } = siblingColumns(childList.length, available);
        let y = parentRect.y + parentRect.height + 25;
        let bottom = parentRect.y + parentRect.height;
        for (let offset = 0; offset < childList.length; ) {
          const inRow = Math.min(cols, childList.length - offset);
          const rowWidth = inRow * itemWidth + Math.max(0, inRow - 1) * SIBLING_GAP;
          const startX = left + (available - rowWidth) / 2;
          const row: Array<{ agent: AgentView; rect: Rect }> = [];
          for (let index = 0; index < inRow; index += 1) {
            const agent = childList[offset + index]!;
            const ownedTools = toolsByOwner.get(agent.key) ?? [];
            const chips = rankCanvasTools(ownedTools);
            const stats = toolStats(ownedTools);
            const shown = review ? agent.status : displayAgentStatus(agent.status, stats);
            const rect: Rect = {
              x: startX + index * (itemWidth + SIBLING_GAP), y, width: itemWidth,
              height: AGENT_BODY + (chips.visible.length > 0 ? CHIP_STRIP : 0),
              entity: { type: "agent", key: agent.key }, streamKey: sessionId, color: statusColor(shown),
              label: agentTitle(agent.label, agent.model), status: shown,
              span: formatElapsed(agentElapsed(graph, agent)),
              detail: summaryLine(agent.model, stats),
            };
            rects.push(rect);
            placeToolChips(rect, chips, rects, graph);
            links.push({ from: { x: parentRect.x + parentRect.width / 2, y: parentRect.y + parentRect.height }, to: { x: rect.x + rect.width / 2, y: rect.y }, channel: "hierarchy", active: shown === "running" && liveStream(instance.status) });
            row.push({ agent, rect });
          }
          let childBottom = y;
          // A single branch owns the entire lane, not just its narrow title card.
          const lane = available / inRow;
          row.forEach(({ agent, rect }, index) => {
            const inset = inRow === 1 ? 0 : SIBLING_GAP / 2;
            childBottom = Math.max(childBottom, drawChildren(agent.key, rect, left + index * lane + inset, lane - inset * 2));
          });
          bottom = childBottom;
          offset += inRow;
          if (offset < childList.length) y = childBottom + 25;
        }
        return bottom;
      };
      const treeBottom = drawChildren(undefined, root, cardX + 26, cardWidth - 52);
      rowBottom = Math.max(rowBottom, treeBottom + 18);
    });
    cardY = rowBottom + gap;
  }
  // A peer entry is keyed OBSERVER::OBSERVED, so N mutually-visible instances report each other N-1
  // times over. Draw a peer only when nothing else on this canvas already IS that pi: a session with
  // its own instance card is the same process, and two observers of the same stranger are one node.
  const drawnPeers = new Map<string, string>();
  const peers = Object.entries(graph.peers)
    .sort(([a], [b]) => a.localeCompare(b))
    .filter(([key, peer]) => {
      // The reducer escapes every key segment. Only the producer prefix is needed from
      // the observer key; the descriptor supplies the entire raw observed session id.
      const split = key.indexOf("::");
      if (split < 0) return false;
      const observed = key.slice(0, split) + entityKey("", peer.sessionId);
      if (Object.hasOwn(graph.instances, observed) || drawnPeers.has(observed)) return false;
      drawnPeers.set(observed, key);
      return true;
    });
  const peerGap = 10;
  const peerHeight = 52;
  const innerWidth = Math.max(1, width - pad * 2);
  const peerColumns = Math.max(1, Math.floor((innerWidth + peerGap) / (112 + peerGap)));
  const peerWidth = Math.min(154, Math.max(1, (innerWidth - peerGap * (peerColumns - 1)) / peerColumns));
  const peerRows = Math.ceil(peers.length / peerColumns);
  const peerShelfHeight = peerRows > 0 ? peerRows * peerHeight + (peerRows - 1) * peerGap : 0;
  const peerY = peers.length > 0 ? Math.max(8, height - peerShelfHeight - 14, cardY + 14) : 0;
  if (peers.length > 0) {
    // Right-align each shelf row. Wrapping keeps foreign peers reachable on short/narrow canvases
    // while preserving the detached Exocom shelf rather than implying hierarchy.
    peers.forEach(([sessionId, peer], index) => {
      const row = Math.floor(index / peerColumns);
      const column = index % peerColumns;
      const peersInRow = Math.min(peerColumns, peers.length - row * peerColumns);
      const peerStart = width - pad - (peerWidth * peersInRow + peerGap * (peersInRow - 1));
      rects.push({
        x: peerStart + column * (peerWidth + peerGap), y: peerY + row * (peerHeight + peerGap), width: peerWidth, height: peerHeight,
        entity: { type: "peer", key: sessionId }, color: peer.color ?? COLORS.magenta,
        label: peer.displayName, status: peer.status,
      });
    });
  }
  const peerBottom = peerY + peerRows * (peerHeight + peerGap) - peerGap;
  const contentHeight = Math.max(height, cardY + pad, peers.length > 0 ? peerBottom + pad : 0);
  const nodeKey = (entity: EntityId) => `${entity.type}:${entity.key}`;
  const nodes = new Map(rects.map(rect => [nodeKey(rect.entity), rect]));
  const resolve = (message: MessageView, side: "from" | "to"): Rect | undefined => {
    const raw = message[side];
    const key = side === "from" ? message.fromKey : message.toKey;
    if (message.channel === "exocom") {
      if (!raw || raw === "*") return undefined;
      const session = entityKey(message.producerId, raw);
      return nodes.get(`instance:${session}`) ?? nodes.get(`peer:${drawnPeers.get(session)}`);
    }
    const owner = entityKey(message.producerId, message.sessionId);
    if (message.channel === "intercom") {
      return raw === "supervisor" ? nodes.get(`instance:${owner}`) : nodes.get(`agent:${key}`);
    }
    // Extensible channels retain their existing same-stream presentation.
    return key ? nodes.get(`agent:${key}`) ?? nodes.get(`instance:${owner}`) : undefined;
  };
  const channelLinks = new Map<string, { from: Rect; to: Rect; wire: string; channel: TrafficLink["channel"]; active: boolean; count: number }>();
  const routeId = (wire: string, from: Rect, to: Rect) => JSON.stringify([wire, nodeKey(from.entity), nodeKey(to.entity)]);
  for (const message of graph.messages) {
    const from = resolve(message, "from"), to = resolve(message, "to");
    if (!from || !to) continue;
    const wire = message.channel;
    const channel = wire === "intercom" ? "intercom" : wire === "exocom" ? "exocom" : "other";
    const id = routeId(wire, from, to);
    const active = inFlightTraffic(message.status);
    const existing = channelLinks.get(id);
    if (existing) {
      existing.count++;
      existing.active ||= active;
    } else channelLinks.set(id, { from, to, wire, channel, active, count: 1 });
  }
  let skippedTrafficRoutes = 0;
  if (channelLinks.size) {
    const router = trafficRouter(rects, width, contentHeight);
    const routed = new Map<string, Point[]>();
    // Status replacements change observation order, not the geometry of an existing route.
    for (const id of [...channelLinks.keys()].sort().slice(0, MAX_TRAFFIC_ROUTES)) {
      const { from, to, wire, channel, active, count } = channelLinks.get(id)!;
      const lane = nodeKey(from.entity) < nodeKey(to.entity) ? -6 : 6;
      const path = router.route(from, to, lane, routed.get(routeId(wire, to, from)));
      if (!path) continue;
      routed.set(id, path);
      const arrow = router.arrowFor(path);
      links.push({
        from: path[0]!, to: path.at(-1)!, source: from.entity, target: to.entity, channel, active, count, path, arrow,
        minY: Math.min(...path.map(point => point.y)) - 10, maxY: Math.max(...path.map(point => point.y)) + 10,
        badge: router.badgeFor(path, arrow, count),
      });
    }
    skippedTrafficRoutes = channelLinks.size - routed.size;
  }
  return { rects, links, width, height: contentHeight, skippedTrafficRoutes };
}
