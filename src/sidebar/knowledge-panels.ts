// The workspace views next to the file tree: topics, facet filter and
// backlinks. All three render from the workspace index.

import { i18n } from '../i18n';
import { fieldText } from '../editor/frontmatter-fields';
import type { DocEntry } from '../workspace/doc-index';
import { documentDate, FACET_KEYS, facetCounts, filterDocs, type FacetKey, type FacetSelection } from '../workspace/facets';
import type { TopicNode } from '../workspace/topics';

export type OpenTarget = (path: string, anchor?: string | null) => void;

const ROW = `
  padding: 3px 12px; font-size: 13px; cursor: pointer; white-space: nowrap;
  overflow: hidden; text-overflow: ellipsis; color: var(--text-primary, #333);
`;
const MUTED = 'padding: 8px 12px; font-size: 12px; color: var(--text-muted, #999);';

function hover(el: HTMLElement): void {
  el.addEventListener('mouseenter', () => { el.style.background = 'var(--sidebar-hover, #e8e8e8)'; });
  el.addEventListener('mouseleave', () => { el.style.background = 'transparent'; });
}

function message(container: HTMLElement, text: string): void {
  const el = document.createElement('div');
  el.style.cssText = MUTED;
  el.textContent = text;
  container.appendChild(el);
}

function docRow(doc: DocEntry, detail: string, open: OpenTarget): HTMLElement {
  const row = document.createElement('div');
  row.style.cssText = `${ROW} display: flex; flex-direction: column; gap: 1px; padding: 4px 12px;`;
  const title = document.createElement('span');
  title.textContent = doc.title;
  title.style.cssText = 'overflow: hidden; text-overflow: ellipsis;';
  const sub = document.createElement('span');
  sub.textContent = detail;
  sub.style.cssText = 'font-size: 11px; color: var(--text-muted, #999); overflow: hidden; text-overflow: ellipsis;';
  row.append(title, sub);
  row.title = doc.path;
  row.addEventListener('click', () => open(doc.path));
  hover(row);
  return row;
}

export class TopicsPanel {
  private collapsed = new Set<string>();

  constructor(private el: HTMLElement, private open: OpenTarget) {}

  render(navName: string | null, tree: TopicNode[] | null, navPath: string | null): void {
    this.el.replaceChildren();
    const header = document.createElement('div');
    header.style.cssText = `${MUTED} display: flex; justify-content: space-between; text-transform: uppercase; font-weight: 600; font-size: 11px;`;
    header.textContent = navName ?? '';
    if (navPath) {
      const edit = document.createElement('a');
      edit.textContent = i18n.t.topicsEdit;
      edit.style.cssText = 'cursor: pointer; text-transform: none; color: var(--accent, #0366d6);';
      edit.addEventListener('click', () => this.open(navPath));
      header.appendChild(edit);
    }
    this.el.appendChild(header);
    if (!tree) {
      message(this.el, i18n.t.topicsMissing.replace('{file}', navName ?? ''));
      return;
    }
    if (!tree.length) {
      message(this.el, i18n.t.topicsEmpty);
      return;
    }
    this.renderNodes(tree, this.el, 0, '');
  }

  private renderNodes(nodes: TopicNode[], container: HTMLElement, depth: number, key: string): void {
    nodes.forEach((node, i) => {
      const id = `${key}/${i}:${node.label}`;
      const row = document.createElement('div');
      row.style.cssText = `${ROW} padding-left: ${12 + depth * 14}px;`;
      const hasChildren = node.children.length > 0;
      const open = !this.collapsed.has(id);
      row.textContent = `${hasChildren ? (open ? '▾ ' : '▸ ') : '· '}${node.label}`;
      row.title = node.path ?? node.label;
      if (!node.path) row.style.fontWeight = '600';
      hover(row);
      const children = document.createElement('div');
      children.style.display = open ? 'block' : 'none';
      row.addEventListener('click', () => {
        if (node.path) {
          this.open(node.path, node.anchor);
          return;
        }
        if (this.collapsed.has(id)) this.collapsed.delete(id);
        else this.collapsed.add(id);
        const nowOpen = !this.collapsed.has(id);
        children.style.display = nowOpen ? 'block' : 'none';
        row.textContent = `${nowOpen ? '▾ ' : '▸ '}${node.label}`;
      });
      container.append(row, children);
      if (hasChildren) this.renderNodes(node.children, children, depth + 1, id);
    });
  }
}

export class FilterPanel {
  private selection: FacetSelection = {};
  private text = '';
  private docs: DocEntry[] = [];
  private controls: HTMLElement;
  private results: HTMLElement;

  constructor(el: HTMLElement, private open: OpenTarget, private relative: (path: string) => string) {
    this.controls = document.createElement('div');
    this.controls.style.cssText = 'padding: 8px 12px; display: flex; flex-direction: column; gap: 6px; border-bottom: 1px solid var(--border-color, #e8e8e8);';
    this.results = document.createElement('div');
    el.append(this.controls, this.results);
  }

  private label(key: FacetKey): string {
    const t = i18n.t;
    return { type: t.facetType, status: t.facetStatus, verdict: t.facetVerdict, month: t.facetMonth }[key];
  }

  update(docs: DocEntry[]): void {
    this.docs = docs;
    const counts = facetCounts(docs);
    this.controls.replaceChildren();
    const search = document.createElement('input');
    search.placeholder = i18n.t.facetSearch;
    search.value = this.text;
    search.style.cssText = 'padding: 4px 6px; font-size: 12px; border: 1px solid var(--border-color, #e8e8e8); border-radius: 4px; background: var(--bg-primary, #fff); color: var(--text-primary, #333);';
    search.addEventListener('input', () => {
      this.text = search.value;
      this.renderResults();
    });
    this.controls.appendChild(search);
    for (const key of FACET_KEYS) {
      const values = [...counts[key].entries()].sort((a, b) => (key === 'month' ? b[0].localeCompare(a[0]) : b[1] - a[1]));
      if (!values.length) continue;
      const select = document.createElement('select');
      select.style.cssText = 'font-size: 12px; padding: 2px 4px; background: var(--bg-primary, #fff); color: var(--text-primary, #333); border: 1px solid var(--border-color, #e8e8e8); border-radius: 4px;';
      const all = document.createElement('option');
      all.value = '';
      all.textContent = `${this.label(key)}: ${i18n.t.facetAll}`;
      select.appendChild(all);
      for (const [value, count] of values) {
        const opt = document.createElement('option');
        opt.value = value;
        opt.textContent = `${this.label(key)}: ${value} (${count})`;
        select.appendChild(opt);
      }
      select.value = this.selection[key] && counts[key].has(this.selection[key]!) ? this.selection[key]! : '';
      select.addEventListener('change', () => {
        this.selection[key] = select.value || undefined;
        this.renderResults();
      });
      this.controls.appendChild(select);
    }
    this.renderResults();
  }

  private renderResults(): void {
    this.results.replaceChildren();
    const matched = filterDocs(this.docs, this.selection, this.text);
    message(this.results, i18n.t.facetCount.replace('{n}', String(matched.length)));
    for (const doc of matched.slice(0, 300)) {
      const badges = [fieldText(doc.fields.status), fieldText(doc.fields.verdict)].filter(Boolean).join(' · ');
      const detail = [documentDate(doc), badges, this.relative(doc.path)].filter(Boolean).join(' · ');
      this.results.appendChild(docRow(doc, detail, this.open));
    }
  }
}

export class BacklinksPanel {
  /** Sources the user folded, kept across re-renders. */
  private collapsed = new Set<string>();

  constructor(private el: HTMLElement, private open: OpenTarget, private relative: (path: string) => string) {}

  /** One row per linking document, with each place it links from beneath it. */
  render(entries: Array<{ source: DocEntry; line: number; text: string }> | null): void {
    this.el.replaceChildren();
    if (entries === null) {
      message(this.el, i18n.t.backlinksNoDocument);
      return;
    }
    const groups = new Map<string, { source: DocEntry; refs: Array<{ line: number; text: string }> }>();
    for (const { source, line, text } of entries) {
      const group = groups.get(source.path) ?? { source, refs: [] };
      group.refs.push({ line, text });
      groups.set(source.path, group);
    }
    message(this.el, i18n.t.backlinksSummary
      .replace('{docs}', String(groups.size))
      .replace('{n}', String(entries.length)));

    for (const { source, refs } of groups.values()) {
      const open = !this.collapsed.has(source.path);
      const head = document.createElement('div');
      head.style.cssText = `${ROW} display: flex; align-items: baseline; gap: 6px; padding: 4px 12px;`;
      head.title = source.path;
      const arrow = document.createElement('span');
      arrow.textContent = open ? '▾' : '▸';
      arrow.style.cssText = 'font-size: 10px; width: 10px; flex-shrink: 0; color: var(--text-muted, #999);';
      const text = document.createElement('div');
      text.style.cssText = 'min-width: 0; flex: 1; display: flex; flex-direction: column; gap: 1px;';
      const title = document.createElement('span');
      title.textContent = source.title;
      title.style.cssText = 'overflow: hidden; text-overflow: ellipsis;';
      const path = document.createElement('span');
      path.textContent = this.relative(source.path);
      path.style.cssText = 'font-size: 11px; color: var(--text-muted, #999); overflow: hidden; text-overflow: ellipsis;';
      text.append(title, path);
      const count = document.createElement('span');
      count.textContent = String(refs.length);
      count.style.cssText = 'font-size: 11px; color: var(--text-muted, #999); flex-shrink: 0;';
      head.append(arrow, text, count);
      hover(head);

      const list = document.createElement('div');
      list.style.display = open ? 'block' : 'none';
      for (const ref of refs) {
        const row = document.createElement('div');
        row.style.cssText = `${ROW} padding: 2px 12px 2px 30px; font-size: 12px; color: var(--text-secondary, #666);`;
        row.textContent = `${ref.line}  ${ref.text}`;
        row.title = ref.text;
        row.addEventListener('click', () => this.open(source.path));
        hover(row);
        list.appendChild(row);
      }

      arrow.addEventListener('click', (e) => {
        e.stopPropagation();
        const nowOpen = list.style.display === 'none';
        list.style.display = nowOpen ? 'block' : 'none';
        arrow.textContent = nowOpen ? '▾' : '▸';
        if (nowOpen) this.collapsed.delete(source.path);
        else this.collapsed.add(source.path);
      });
      head.addEventListener('click', () => this.open(source.path));
      this.el.append(head, list);
    }
  }
}
