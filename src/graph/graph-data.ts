// Turns the workspace index into a graph: documents are nodes, relative links
// between documents are edges. Pure, so the shape of the graph is testable
// without a canvas.

import type { DocEntry } from '../workspace/doc-index';

export interface GraphNode {
  id: string;
  title: string;
  /** First folder below the workspace root; '' for top-level documents. */
  group: string;
  /** Number of distinct documents linking here. */
  inbound: number;
  degree: number;
}

export interface GraphLink { source: string; target: string }

export interface GraphData { nodes: GraphNode[]; links: GraphLink[] }

export interface GraphOptions {
  /** Workspace-relative path, for grouping. */
  relative: (path: string) => string;
  includeOrphans?: boolean;
}

const MD = /\.(md|markdown)$/i;

/** The document a link target names: exact path, or an extensionless link. */
function resolveTarget(target: string, docs: Map<string, DocEntry>): string | null {
  if (docs.has(target)) return target;
  if (!MD.test(target)) {
    for (const ext of ['.md', '.markdown']) if (docs.has(target + ext)) return target + ext;
  }
  return null;
}

export function buildGraph(docs: Map<string, DocEntry>, options: GraphOptions): GraphData {
  const edges = new Map<string, GraphLink>();
  for (const doc of docs.values()) {
    for (const link of doc.links) {
      if (link.isImage) continue;
      const target = resolveTarget(link.target, docs);
      if (!target || target === doc.path) continue;
      edges.set(`${doc.path}\n${target}`, { source: doc.path, target });
    }
  }
  const inbound = new Map<string, number>();
  const degree = new Map<string, number>();
  const neighbours = new Map<string, Set<string>>();
  for (const { source, target } of edges.values()) {
    inbound.set(target, (inbound.get(target) ?? 0) + 1);
    for (const [a, b] of [[source, target], [target, source]]) {
      if (!neighbours.has(a)) neighbours.set(a, new Set());
      neighbours.get(a)!.add(b);
    }
  }
  for (const [id, set] of neighbours) degree.set(id, set.size);

  const nodes: GraphNode[] = [];
  for (const doc of docs.values()) {
    const deg = degree.get(doc.path) ?? 0;
    if (!deg && !options.includeOrphans) continue;
    const rel = options.relative(doc.path);
    nodes.push({
      id: doc.path,
      title: doc.title,
      group: rel.includes('/') ? rel.slice(0, rel.indexOf('/')) : '',
      inbound: inbound.get(doc.path) ?? 0,
      degree: deg,
    });
  }
  return { nodes, links: [...edges.values()] };
}

/** `center` and everything within `depth` link hops of it, either direction. */
export function localGraph(graph: GraphData, center: string, depth: number): GraphData {
  const adjacency = new Map<string, string[]>();
  for (const { source, target } of graph.links) {
    (adjacency.get(source) ?? adjacency.set(source, []).get(source)!).push(target);
    (adjacency.get(target) ?? adjacency.set(target, []).get(target)!).push(source);
  }
  const keep = new Set([center]);
  let frontier = [center];
  for (let d = 0; d < depth && frontier.length; d++) {
    const next: string[] = [];
    for (const id of frontier) {
      for (const n of adjacency.get(id) ?? []) {
        if (!keep.has(n)) {
          keep.add(n);
          next.push(n);
        }
      }
    }
    frontier = next;
  }
  return {
    nodes: graph.nodes.filter((n) => keep.has(n.id)),
    links: graph.links.filter((l) => keep.has(l.source) && keep.has(l.target)),
  };
}
