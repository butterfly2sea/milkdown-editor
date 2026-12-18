// Messages between GraphView (main thread) and the force layout worker. Nodes
// and links are addressed by index into the arrays of the last `set`.

export interface LayoutNode {
  radius: number;
  x: number;
  y: number;
  vx: number;
  vy: number;
  fx: number | null;
  fy: number | null;
}

export interface LayoutLink { source: number; target: number }

export type LayoutRequest =
  | {
    type: 'set';
    generation: number;
    nodes: LayoutNode[];
    links: LayoutLink[];
    /** Ticks run before the layout is considered settled, starting at `alpha`. */
    warmup: { alpha: number; ticks: number } | null;
    /** Alpha the live simulation continues with afterwards. */
    alpha: number;
  }
  | { type: 'drag'; index: number; x: number; y: number }
  | { type: 'release' }
  | { type: 'unpin'; index: number };

export type LayoutResponse =
  /** `x, y, vx, vy` per node, in node order. */
  | { type: 'positions'; generation: number; data: Float64Array }
  | { type: 'settled'; generation: number };

/** Floats per node in a `positions` message. */
export const STRIDE = 4;
