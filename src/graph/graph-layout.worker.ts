// Runs the d3-force simulation off the main thread. A few thousand documents
// take seconds to lay out, which on the main thread froze the whole window.

import {
  forceCollide,
  forceLink,
  forceManyBody,
  forceSimulation,
  forceX,
  forceY,
  type SimulationLinkDatum,
  type SimulationNodeDatum,
} from 'd3-force';
import { STRIDE, type LayoutRequest, type LayoutResponse } from './graph-layout-protocol';

interface Node extends SimulationNodeDatum { radius: number }
type Link = SimulationLinkDatum<Node>;

/** Longest stretch of warm-up ticks between two position updates. */
const CHUNK_MS = 30;

const scope = self as unknown as {
  postMessage(message: LayoutResponse, transfer: Transferable[]): void;
  onmessage: ((e: MessageEvent<LayoutRequest>) => void) | null;
};

let nodes: Node[] = [];
let generation = 0;
let warming = false;

const linkForce = forceLink<Node, Link>().distance(60).strength(0.4);
const sim = forceSimulation<Node, Link>()
  .force('link', linkForce)
  .force('charge', forceManyBody<Node>().strength(-180).distanceMax(400))
  .force('collide', forceCollide<Node>().radius((n) => n.radius + 4))
  // Weak pulls to the origin keep separate clusters on screen.
  .force('x', forceX<Node>(0).strength(0.04))
  .force('y', forceY<Node>(0).strength(0.04))
  .on('tick', () => postPositions())
  .stop();

function postPositions(): void {
  const data = new Float64Array(nodes.length * STRIDE);
  nodes.forEach((n, i) => {
    data[i * STRIDE] = n.x ?? 0;
    data[i * STRIDE + 1] = n.y ?? 0;
    data[i * STRIDE + 2] = n.vx ?? 0;
    data[i * STRIDE + 3] = n.vy ?? 0;
  });
  scope.postMessage({ type: 'positions', generation, data }, [data.buffer]);
}

function settle(alpha: number): void {
  warming = false;
  postPositions();
  scope.postMessage({ type: 'settled', generation }, []);
  sim.alpha(alpha).restart();
}

function warmUp(gen: number, remaining: number, alpha: number): void {
  if (gen !== generation) return;
  const start = performance.now();
  while (remaining > 0 && performance.now() - start < CHUNK_MS) {
    sim.tick();
    remaining--;
  }
  if (remaining > 0) {
    postPositions();
    setTimeout(() => warmUp(gen, remaining, alpha), 0);
  } else {
    settle(alpha);
  }
}

scope.onmessage = (e) => {
  const msg = e.data;
  switch (msg.type) {
    case 'set': {
      sim.stop();
      generation = msg.generation;
      nodes = msg.nodes.map((n) => ({ ...n }));
      sim.nodes(nodes);
      linkForce.links(msg.links.map((l) => ({ source: l.source, target: l.target })));
      if (msg.warmup) {
        warming = true;
        sim.alpha(msg.warmup.alpha);
        warmUp(generation, msg.warmup.ticks, msg.alpha);
      } else {
        settle(msg.alpha);
      }
      break;
    }
    case 'drag': {
      const node = nodes[msg.index];
      if (!node) return;
      node.fx = msg.x;
      node.fy = msg.y;
      // During warm-up the ticks are already running; restarting the timer
      // would run a second simulation loop alongside them.
      if (!warming) sim.alphaTarget(0.3).restart();
      break;
    }
    case 'release':
      sim.alphaTarget(0);
      break;
    case 'unpin': {
      const node = nodes[msg.index];
      if (!node) return;
      node.fx = null;
      node.fy = null;
      if (!warming) sim.alpha(0.3).restart();
      break;
    }
  }
};
