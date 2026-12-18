// An interactive force-directed graph drawn on a canvas: drag nodes (they stay
// where dropped until double-clicked), wheel to zoom, drag the background to
// pan, hover to light up a node's neighbours, click to open. d3-force does the
// layout in a worker (graph-layout.worker.ts); drawing and input are handled
// here to keep full control over theme, CJK labels and size.

import type { GraphData, GraphNode } from './graph-data';
import { STRIDE, type LayoutRequest, type LayoutResponse } from './graph-layout-protocol';

interface SimNode extends GraphNode {
  radius: number;
  pinned: boolean;
  x?: number;
  y?: number;
  vx?: number;
  vy?: number;
  fx?: number | null;
  fy?: number | null;
}
interface SimLink { source: SimNode; target: SimNode }

/** A view change asked for while the layout is still settling. */
type PendingView = { kind: 'fit'; padding: number } | { kind: 'center'; id: string; zoom?: number };

export interface GraphViewOptions {
  onOpen: (id: string) => void;
  /** Draw every label, not only those of the focus and the hovered area. */
  alwaysLabels?: boolean;
}

const PALETTE = ['#4e79a7', '#f28e2b', '#e15759', '#76b7b2', '#59a14f', '#edc948', '#b07aa1', '#ff9da7', '#9c755f', '#8cd17d'];
const MIN_ZOOM = 0.1;
const MAX_ZOOM = 6;
const CLICK_SLOP = 4;

function groupColor(group: string): string {
  let h = 0;
  for (const ch of group) h = (h * 31 + (ch.codePointAt(0) ?? 0)) >>> 0;
  return PALETTE[h % PALETTE.length];
}

interface Theme { text: string; muted: string; accent: string; link: string; bg: string }

/** What is actually painted behind `el`: the first ancestor with an opaque
 *  background. The label halo has to match it exactly, or every glyph gets a
 *  visible rim (the sidebar is not the page background). */
function backgroundBehind(el: Element | null, fallback: string): string {
  for (let node = el; node; node = node.parentElement) {
    const color = getComputedStyle(node).backgroundColor;
    const alpha = /rgba?\(([^)]+)\)/.exec(color)?.[1].split(',')[3];
    if (color && color !== 'transparent' && (alpha === undefined || Number(alpha) > 0)) return color;
  }
  return fallback;
}

function readTheme(el: Element | null = null): Theme {
  const css = getComputedStyle(document.documentElement);
  const v = (name: string, fallback: string) => css.getPropertyValue(name).trim() || fallback;
  return {
    text: v('--text-primary', '#333'),
    muted: v('--text-muted', '#999'),
    accent: v('--accent', '#0366d6'),
    link: v('--border-color', '#d0d0d0'),
    bg: backgroundBehind(el, v('--bg-primary', '#fff')),
  };
}

export class GraphView {
  readonly canvas = document.createElement('canvas');
  private ctx: CanvasRenderingContext2D;
  private worker = new Worker(new URL('./graph-layout.worker.ts', import.meta.url), { type: 'module' });
  /** Tags each `set`, so positions still in flight for an older graph are dropped. */
  private generation = 0;
  private settling = false;
  private pendingView: PendingView | null = null;
  private nodes: SimNode[] = [];
  private indexOf = new Map<string, number>();
  private links: SimLink[] = [];
  private byId = new Map<string, SimNode>();
  private neighbours = new Map<string, Set<string>>();
  private transform = { x: 0, y: 0, k: 1 };
  private width = 0;
  private height = 0;
  private focusId: string | null = null;
  private hoverId: string | null = null;
  private theme = readTheme();
  private frame = 0;
  private animation = 0;
  private observers: Array<{ disconnect(): void }> = [];
  /** A fit asked for before the canvas had a size, done once it has one. */
  private pendingFit = false;

  constructor(container: HTMLElement, private options: GraphViewOptions) {
    this.canvas.style.cssText = 'display: block; width: 100%; height: 100%; touch-action: none; cursor: grab;';
    container.appendChild(this.canvas);
    this.ctx = this.canvas.getContext('2d')!;
    this.worker.onmessage = (e: MessageEvent<LayoutResponse>) => this.onLayout(e.data);

    const resize = new ResizeObserver(() => this.resize());
    resize.observe(this.canvas);
    const theme = new MutationObserver(() => {
      this.theme = readTheme(this.canvas);
      this.requestDraw();
    });
    theme.observe(document.documentElement, { attributes: true, attributeFilter: ['data-theme'] });
    this.observers.push(resize, theme);
    this.bindInput();
  }

  /** Replace the graph, keeping the position (and pin) of nodes that stay. */
  setData(data: GraphData, focusId: string | null): void {
    const previous = this.byId;
    this.byId = new Map();
    this.nodes = data.nodes.map((n) => {
      const old = previous.get(n.id);
      const node: SimNode = {
        ...n,
        radius: Math.min(14, 4 + Math.sqrt(n.inbound) * 2),
        pinned: old?.pinned ?? false,
        x: old?.x,
        y: old?.y,
        vx: old?.vx,
        vy: old?.vy,
        fx: old?.pinned ? old.fx : undefined,
        fy: old?.pinned ? old.fy : undefined,
      };
      this.byId.set(n.id, node);
      return node;
    });
    this.neighbours = new Map();
    for (const { source, target } of data.links) {
      for (const [a, b] of [[source, target], [target, source]]) {
        if (!this.neighbours.has(a)) this.neighbours.set(a, new Set());
        this.neighbours.get(a)!.add(b);
      }
    }
    // Newcomers start next to a neighbour that already has a place, so a
    // re-centred local graph grows out of the old one instead of exploding.
    const anchor = (focusId && previous.get(focusId)) || null;
    let newcomers = 0;
    for (const node of this.nodes) {
      if (node.x !== undefined) continue;
      newcomers++;
      const placed = [...(this.neighbours.get(node.id) ?? [])].map((id) => this.byId.get(id)).find((n) => n?.x !== undefined);
      const base = placed ?? anchor;
      node.x = (base?.x ?? 0) + (Math.random() - 0.5) * 40;
      node.y = (base?.y ?? 0) + (Math.random() - 0.5) * 40;
    }
    this.indexOf = new Map(this.nodes.map((n, i) => [n.id, i]));
    this.links = data.links.flatMap((l) => {
      const source = this.byId.get(l.source);
      const target = this.byId.get(l.target);
      return source && target ? [{ source, target }] : [];
    });
    const fresh = previous.size === 0;
    this.generation++;
    this.settling = true;
    this.post({
      type: 'set',
      generation: this.generation,
      nodes: this.nodes.map((n) => ({
        radius: n.radius,
        x: n.x ?? 0,
        y: n.y ?? 0,
        vx: n.vx ?? 0,
        vy: n.vy ?? 0,
        fx: n.fx ?? null,
        fy: n.fy ?? null,
      })),
      links: this.links.map((l) => ({ source: this.indexOf.get(l.source.id)!, target: this.indexOf.get(l.target.id)! })),
      // A fresh graph settles most of its layout before it moves on its own;
      // newcomers to a graph already on screen find their place first, so a
      // fit right after sees roughly where they end up.
      warmup: fresh
        ? { alpha: 1, ticks: Math.min(300, 60 + this.nodes.length / 4) }
        : newcomers ? { alpha: 0.8, ticks: 80 } : null,
      alpha: fresh ? 0.3 : 0.6,
    });
    this.focusId = focusId;
    this.requestDraw();
  }

  setFocus(id: string | null): void {
    this.focusId = id;
    this.requestDraw();
  }

  /** Smoothly bring `id` to the middle of the view. While the layout is still
   *  settling the view follows the node, and glides there once it stops. */
  centerOn(id: string, zoom?: number): void {
    if (this.settling) {
      this.pendingView = { kind: 'center', id, zoom };
      this.applyView(this.pendingView, false);
      return;
    }
    this.applyView({ kind: 'center', id, zoom }, true);
  }

  zoomToFit(padding = 40): void {
    if (!this.width) {
      this.pendingFit = true;
      return;
    }
    this.pendingFit = false;
    if (this.settling) {
      this.pendingView = { kind: 'fit', padding };
      this.applyView(this.pendingView, false);
      return;
    }
    this.applyView({ kind: 'fit', padding }, true);
  }

  private applyView(view: PendingView, animate: boolean): void {
    let target: { x: number; y: number; k: number } | null = null;
    if (view.kind === 'center') {
      const node = this.byId.get(view.id);
      if (!node || node.x === undefined || node.y === undefined) return;
      const k = view.zoom ?? this.transform.k;
      target = { k, x: this.width / 2 - node.x * k, y: this.height / 2 - node.y * k };
    } else {
      if (!this.nodes.length || !this.width) return;
      let [minX, maxX, minY, maxY] = [Infinity, -Infinity, Infinity, -Infinity];
      for (const n of this.nodes) {
        const x = n.x ?? 0;
        const y = n.y ?? 0;
        if (x < minX) minX = x;
        if (x > maxX) maxX = x;
        if (y < minY) minY = y;
        if (y > maxY) maxY = y;
      }
      const { padding } = view;
      const k = Math.max(MIN_ZOOM, Math.min(2, (this.width - padding * 2) / Math.max(1, maxX - minX), (this.height - padding * 2) / Math.max(1, maxY - minY)));
      target = { k, x: this.width / 2 - ((minX + maxX) / 2) * k, y: this.height / 2 - ((minY + maxY) / 2) * k };
    }
    if (animate) {
      this.animateTo(target);
    } else {
      cancelAnimationFrame(this.animation);
      this.transform = target;
      this.requestDraw();
    }
  }

  private onLayout(msg: LayoutResponse): void {
    if (msg.generation !== this.generation) return;
    if (msg.type === 'positions') {
      const { data } = msg;
      this.nodes.forEach((n, i) => {
        // The dragged node follows the pointer, not the round trip.
        if (n.fx !== undefined && n.fx !== null && n.fy !== undefined && n.fy !== null) {
          n.x = n.fx;
          n.y = n.fy;
        } else {
          n.x = data[i * STRIDE];
          n.y = data[i * STRIDE + 1];
        }
        n.vx = data[i * STRIDE + 2];
        n.vy = data[i * STRIDE + 3];
      });
      if (this.settling && this.pendingView) this.applyView(this.pendingView, false);
      this.requestDraw();
      return;
    }
    this.settling = false;
    const view = this.pendingView;
    this.pendingView = null;
    if (view) this.applyView(view, true);
  }

  private post(msg: LayoutRequest): void {
    this.worker.postMessage(msg);
  }

  destroy(): void {
    this.worker.terminate();
    cancelAnimationFrame(this.frame);
    cancelAnimationFrame(this.animation);
    for (const o of this.observers) o.disconnect();
    this.canvas.remove();
  }

  private animateTo(target: { x: number; y: number; k: number }): void {
    cancelAnimationFrame(this.animation);
    const from = { ...this.transform };
    const start = performance.now();
    const step = (now: number) => {
      const t = Math.min(1, (now - start) / 300);
      const e = 1 - (1 - t) ** 3;
      this.transform = { x: from.x + (target.x - from.x) * e, y: from.y + (target.y - from.y) * e, k: from.k + (target.k - from.k) * e };
      this.requestDraw();
      if (t < 1) this.animation = requestAnimationFrame(step);
    };
    this.animation = requestAnimationFrame(step);
  }

  private resize(): void {
    const rect = this.canvas.getBoundingClientRect();
    if (!rect.width || !rect.height) return;
    // Only now is the canvas in the page, with real ancestors to read from.
    this.theme = readTheme(this.canvas);
    const first = !this.width;
    const dpr = window.devicePixelRatio || 1;
    // Keep what was in the middle in the middle.
    this.transform.x += (rect.width - this.width) / 2;
    this.transform.y += (rect.height - this.height) / 2;
    this.width = rect.width;
    this.height = rect.height;
    this.canvas.width = Math.round(rect.width * dpr);
    this.canvas.height = Math.round(rect.height * dpr);
    if (this.pendingFit) this.zoomToFit();
    else if (first && this.focusId) this.centerOn(this.focusId);
    this.requestDraw();
  }

  private toWorld(clientX: number, clientY: number): { x: number; y: number } {
    const rect = this.canvas.getBoundingClientRect();
    return {
      x: (clientX - rect.left - this.transform.x) / this.transform.k,
      y: (clientY - rect.top - this.transform.y) / this.transform.k,
    };
  }

  private hit(clientX: number, clientY: number): SimNode | null {
    const p = this.toWorld(clientX, clientY);
    const slop = 4 / this.transform.k;
    let best: SimNode | null = null;
    let bestDist = Infinity;
    for (const node of this.nodes) {
      const d = Math.hypot((node.x ?? 0) - p.x, (node.y ?? 0) - p.y);
      if (d <= node.radius + slop && d < bestDist) {
        best = node;
        bestDist = d;
      }
    }
    return best;
  }

  private bindInput(): void {
    const c = this.canvas;
    let drag: { node: SimNode | null; startX: number; startY: number; moved: boolean; ox: number; oy: number } | null = null;

    c.addEventListener('pointerdown', (e) => {
      if (e.button !== 0) return;
      // Capture keeps a drag going outside the canvas; losing it must not
      // lose the click.
      try {
        c.setPointerCapture(e.pointerId);
      } catch {
        /* pointer already gone */
      }
      const node = this.hit(e.clientX, e.clientY);
      drag = { node, startX: e.clientX, startY: e.clientY, moved: false, ox: this.transform.x, oy: this.transform.y };
      c.style.cursor = 'grabbing';
    });

    c.addEventListener('pointermove', (e) => {
      if (!drag) {
        const node = this.hit(e.clientX, e.clientY);
        const id = node?.id ?? null;
        if (id !== this.hoverId) {
          this.hoverId = id;
          c.style.cursor = id ? 'pointer' : 'grab';
          this.requestDraw();
        }
        return;
      }
      if (!drag.moved && Math.hypot(e.clientX - drag.startX, e.clientY - drag.startY) < CLICK_SLOP) return;
      drag.moved = true;
      if (drag.node) {
        const p = this.toWorld(e.clientX, e.clientY);
        drag.node.fx = p.x;
        drag.node.fy = p.y;
        drag.node.x = p.x;
        drag.node.y = p.y;
        this.post({ type: 'drag', index: this.indexOf.get(drag.node.id)!, x: p.x, y: p.y });
        this.requestDraw();
      } else {
        this.transform.x = drag.ox + e.clientX - drag.startX;
        this.transform.y = drag.oy + e.clientY - drag.startY;
        this.requestDraw();
      }
    });

    const end = (e: PointerEvent) => {
      if (!drag) return;
      const { node, moved } = drag;
      drag = null;
      c.style.cursor = this.hoverId ? 'pointer' : 'grab';
      if (c.hasPointerCapture(e.pointerId)) c.releasePointerCapture(e.pointerId);
      this.post({ type: 'release' });
      if (!node) return;
      if (moved) {
        node.pinned = true;
      } else if (e.type === 'pointerup') {
        this.options.onOpen(node.id);
      }
    };
    c.addEventListener('pointerup', end);
    c.addEventListener('pointercancel', end);

    c.addEventListener('dblclick', (e) => {
      const node = this.hit(e.clientX, e.clientY);
      if (!node?.pinned) return;
      node.pinned = false;
      node.fx = null;
      node.fy = null;
      this.post({ type: 'unpin', index: this.indexOf.get(node.id)! });
    });

    c.addEventListener('wheel', (e) => {
      e.preventDefault();
      const rect = c.getBoundingClientRect();
      const mx = e.clientX - rect.left;
      const my = e.clientY - rect.top;
      const { x, y, k } = this.transform;
      const next = Math.max(MIN_ZOOM, Math.min(MAX_ZOOM, k * Math.exp(-e.deltaY * 0.0015)));
      this.transform = { k: next, x: mx - ((mx - x) / k) * next, y: my - ((my - y) / k) * next };
      this.requestDraw();
    }, { passive: false });

    c.addEventListener('pointerleave', () => {
      if (drag || !this.hoverId) return;
      this.hoverId = null;
      this.requestDraw();
    });
  }

  private requestDraw(): void {
    if (this.frame) return;
    this.frame = requestAnimationFrame(() => {
      this.frame = 0;
      this.draw();
    });
  }

  private draw(): void {
    const { ctx, theme } = this;
    const dpr = window.devicePixelRatio || 1;
    const { x: tx, y: ty, k } = this.transform;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, this.width, this.height);
    if (!this.nodes.length) return;

    const lit = this.hoverId ?? this.focusId;
    const near = lit ? new Set([lit, ...(this.neighbours.get(lit) ?? [])]) : null;
    const dimmed = (id: string) => !!this.hoverId && !near!.has(id);

    ctx.setTransform(dpr * k, 0, 0, dpr * k, dpr * tx, dpr * ty);
    ctx.lineWidth = 1 / k;
    // One path per style rather than one stroke per edge: with thousands of
    // edges the per-call overhead, not the pixels, is what costs the frame.
    const quiet = new Path2D();
    const active = new Path2D();
    for (const { source: s, target: t } of this.links) {
      const path = lit !== null && (s.id === lit || t.id === lit) ? active : quiet;
      path.moveTo(s.x ?? 0, s.y ?? 0);
      path.lineTo(t.x ?? 0, t.y ?? 0);
    }
    ctx.strokeStyle = theme.link;
    ctx.globalAlpha = this.hoverId ? 0.15 : 0.6;
    ctx.stroke(quiet);
    ctx.strokeStyle = theme.accent;
    ctx.globalAlpha = 0.9;
    ctx.stroke(active);

    const discsByStyle = new Map<string, { color: string; alpha: number; path: Path2D }>();
    const rings: SimNode[] = [];
    for (const node of this.nodes) {
      // The open document is drawn last, on top of anything it overlaps.
      if (node.id === this.focusId) continue;
      const alpha = dimmed(node.id) ? 0.2 : 1;
      const color = groupColor(node.group);
      const key = `${color}|${alpha}`;
      let style = discsByStyle.get(key);
      if (!style) discsByStyle.set(key, style = { color, alpha, path: new Path2D() });
      const x = node.x ?? 0;
      const y = node.y ?? 0;
      style.path.moveTo(x + node.radius, y);
      style.path.arc(x, y, node.radius, 0, Math.PI * 2);
      if (node.pinned) rings.push(node);
    }
    const focus = this.focusId ? this.byId.get(this.focusId) : undefined;
    if (focus) rings.push(focus);
    for (const { color, alpha, path } of discsByStyle.values()) {
      ctx.globalAlpha = alpha;
      ctx.fillStyle = color;
      ctx.fill(path);
    }
    for (const node of rings) {
      ctx.globalAlpha = dimmed(node.id) ? 0.2 : 1;
      if (node.id === this.focusId) {
        ctx.fillStyle = theme.accent;
        ctx.beginPath();
        ctx.arc(node.x ?? 0, node.y ?? 0, node.radius, 0, Math.PI * 2);
        ctx.fill();
      }
      ctx.strokeStyle = node.id === this.focusId ? theme.text : theme.muted;
      ctx.lineWidth = (node.id === this.focusId ? 2 : 1) / k;
      ctx.beginPath();
      ctx.arc(node.x ?? 0, node.y ?? 0, node.radius + 3 / k, 0, Math.PI * 2);
      ctx.stroke();
    }

    // Labels in screen space, so they stay crisp and readable at any zoom.
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.font = '12px system-ui, -apple-system, "PingFang SC", "Microsoft YaHei", sans-serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'top';
    ctx.lineJoin = 'round';
    // Labels never overlap: they are placed in order of importance and one
    // that would collide with a label already placed is left out. Zooming in
    // makes room, and the omitted ones appear.
    const rank = (node: SimNode) => (node.id === this.hoverId ? 0 : node.id === this.focusId ? 1 : near?.has(node.id) ? 2 : 3);
    const candidates = this.nodes
      .filter((node) => !dimmed(node.id) && (rank(node) < 3 || this.options.alwaysLabels || k >= 1.1))
      .sort((a, b) => rank(a) - rank(b) || b.inbound - a.inbound);
    const placed: Array<{ l: number; t: number; r: number; b: number }> = [];
    const LINE = 15;
    // Other nodes are obstacles too: a label drawn across a node leaves the
    // halo's rim visible on the node.
    // Only nodes on screen can be under a label; checking every node made
    // zooming into a large graph quadratic.
    const discs = this.nodes.flatMap((n) => {
      const x = (n.x ?? 0) * k + tx;
      const y = (n.y ?? 0) * k + ty;
      const r = n.radius * k + 1;
      return x + r < -300 || x - r > this.width + 300 || y + r < -40 || y - r > this.height + 40 ? [] : [{ id: n.id, x, y, r }];
    });
    const hitsDisc = (box: { l: number; t: number; r: number; b: number }, own: string) => discs.some((d) =>
      d.id !== own
      && Math.hypot(Math.max(box.l, Math.min(d.x, box.r)) - d.x, Math.max(box.t, Math.min(d.y, box.b)) - d.y) < d.r);
    for (const node of candidates) {
      // Whole pixels: text at half-pixel offsets is smeared over two rows.
      const sx = Math.round((node.x ?? 0) * k + tx);
      const sy = Math.round((node.y ?? 0) * k + ty + node.radius * k + 4);
      if (sx < -100 || sx > this.width + 100 || sy < -20 || sy > this.height + 20) continue;
      const label = node.title.length > 24 ? `${node.title.slice(0, 23)}…` : node.title;
      const half = ctx.measureText(label).width / 2 + 3;
      const box = { l: sx - half, t: sy - 1, r: sx + half, b: sy + LINE };
      if (placed.some((p) => box.l < p.r && box.r > p.l && box.t < p.b && box.b > p.t)) continue;
      // The open document and the hovered node always keep their label.
      if (rank(node) > 1 && hitsDisc(box, node.id)) continue;
      placed.push(box);
      const important = rank(node) < 3;
      ctx.globalAlpha = 1;
      // The halo is the colour behind the canvas: invisible on empty space,
      // it only shows where it wipes out an edge running through the text.
      ctx.lineWidth = 2.5;
      ctx.miterLimit = 2;
      ctx.strokeStyle = theme.bg;
      ctx.strokeText(label, sx, sy);
      ctx.fillStyle = important ? theme.text : theme.muted;
      ctx.fillText(label, sx, sy);
    }
    ctx.globalAlpha = 1;
  }
}
