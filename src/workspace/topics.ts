// The "topics" navigation: one Markdown file's heading outline plus the links
// listed under each heading. A document can sit under any number of topics,
// and re-organising them is just editing that file — no extra data structure.

import { resolveLocalPath } from '../storage/paths';
import { frontmatterLength, isExternalHref } from './md-links';

export interface TopicNode {
  label: string;
  /** Linked document, for leaves; null for headings. */
  path: string | null;
  anchor: string | null;
  children: TopicNode[];
}

const HEADING = /^ {0,3}(#{1,6})\s+(.*?)\s*#*\s*$/;
const LIST_ITEM = /^(\s*)(?:[-*+]|\d+[.)])\s+(.*)$/;
const LINK = /\[([^\]]+)\]\(\s*(<[^>]*>|[^)\s]+)(?:\s+"[^"]*")?\s*\)/;

export function parseTopicTree(text: string, navPath: string): TopicNode[] {
  const roots: TopicNode[] = [];
  const headings: Array<{ level: number; node: TopicNode }> = [];
  let items: Array<{ indent: number; node: TopicNode }> = [];
  let fence = false;

  const container = (): TopicNode[] => headings.length ? headings[headings.length - 1].node.children : roots;

  for (const line of text.slice(frontmatterLength(text)).split('\n')) {
    if (/^ {0,3}(```|~~~)/.test(line)) fence = !fence;
    if (fence) continue;

    const h = HEADING.exec(line);
    if (h) {
      const level = h[1].length;
      while (headings.length && headings[headings.length - 1].level >= level) headings.pop();
      const node: TopicNode = { label: h[2].replace(LINK, '$1'), path: null, anchor: null, children: [] };
      container().push(node);
      headings.push({ level, node });
      items = [];
      continue;
    }

    const li = LIST_ITEM.exec(line);
    if (!li) continue;
    const indent = li[1].replace(/\t/g, '    ').length;
    const link = LINK.exec(li[2]);
    let node: TopicNode;
    if (link && !isExternalHref(link[2])) {
      const href = link[2].replace(/^<|>$/g, '');
      const hash = href.indexOf('#');
      const target = hash === 0 ? navPath : resolveLocalPath(href, navPath);
      node = { label: link[1], path: target, anchor: hash === -1 ? null : decodeURIComponent(href.slice(hash + 1)) || null, children: [] };
    } else {
      // A plain list item groups the links nested under it.
      node = { label: li[2].replace(LINK, '$1').trim(), path: null, anchor: null, children: [] };
    }
    while (items.length && items[items.length - 1].indent >= indent) items.pop();
    (items.length ? items[items.length - 1].node.children : container()).push(node);
    items.push({ indent, node });
  }
  return prune(roots);
}

/** Headings and groups that ended up with no link anywhere below them. */
function prune(nodes: TopicNode[]): TopicNode[] {
  return nodes
    .map((n) => ({ ...n, children: prune(n.children) }))
    .filter((n) => n.path !== null || n.children.length > 0);
}
