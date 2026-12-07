// The two graph views: a local graph of the open document in the sidebar, and
// a full-window graph of the whole workspace. Both follow the document on
// screen, so back/forward (Alt+←/→, the toolbar arrows) moves the graph too.

import { i18n } from '../i18n';
import type { Workspace } from '../workspace/workspace';
import { createOverlay } from '../ui/modal';
import { withShortcut } from '../utils/shortcut-label';
import { buildGraph, localGraph, type GraphData } from './graph-data';
import { GraphView } from './graph-view';

export interface GraphHost {
  workspace(): Workspace | null;
  currentPath(): string | null;
  open(path: string): void;
  back(): void;
  forward(): void;
}

const BUTTON = `
  border: 1px solid var(--border-color, #e8e8e8); background: transparent; color: var(--text-primary, #333);
  border-radius: 4px; padding: 2px 8px; font-size: 12px; cursor: pointer;
`;

function button(label: string, title: string, onClick: () => void): HTMLButtonElement {
  const b = document.createElement('button');
  b.textContent = label;
  b.title = title;
  b.style.cssText = BUTTON;
  b.addEventListener('click', onClick);
  return b;
}

function fullGraph(workspace: Workspace, includeOrphans: boolean): GraphData {
  return buildGraph(workspace.index.docs, { relative: (p) => workspace.index.relative(p), includeOrphans });
}

/** The open document and its neighbours, with the document always present
 *  even when nothing links to or from it. */
function neighbourhood(workspace: Workspace, center: string, depth: number): GraphData {
  const local = localGraph(fullGraph(workspace, false), center, depth);
  if (!local.nodes.some((n) => n.id === center)) {
    const doc = workspace.index.docs.get(center);
    if (doc) local.nodes.push({ id: center, title: doc.title, group: '', inbound: 0, degree: 0 });
  }
  return local;
}

export class GraphPanel {
  private view: GraphView;
  private depth = 1;
  private message: HTMLElement;
  private visible = false;
  private dirty = true;

  constructor(panel: HTMLElement, private host: GraphHost, openGlobal: () => void) {
    // The sidebar shows and hides its panels by switching `display`, so the
    // flex column lives on an inner element that fills the panel.
    const el = document.createElement('div');
    el.style.cssText = 'display: flex; flex-direction: column; height: 100%; overflow: hidden;';
    panel.style.overflow = 'hidden';
    panel.appendChild(el);
    const bar = document.createElement('div');
    bar.style.cssText = 'display: flex; gap: 4px; align-items: center; padding: 6px 8px; flex-shrink: 0; border-bottom: 1px solid var(--border-color, #e8e8e8);';
    const depth = document.createElement('select');
    depth.style.cssText = `${BUTTON} padding: 1px 4px;`;
    for (const d of [1, 2, 3]) {
      const o = document.createElement('option');
      o.value = String(d);
      o.textContent = i18n.t.graphDepth.replace('{n}', String(d));
      depth.appendChild(o);
    }
    depth.addEventListener('change', () => {
      this.depth = Number(depth.value);
      this.refresh(true);
    });
    const spacer = document.createElement('span');
    spacer.style.flex = '1';
    bar.append(
      button('←', withShortcut(i18n.t.navBack, 'Alt+←'), () => host.back()),
      button('→', withShortcut(i18n.t.navForward, 'Alt+→'), () => host.forward()),
      depth,
      spacer,
      button('⤢', i18n.t.graphOpenGlobal, openGlobal),
    );
    this.message = document.createElement('div');
    this.message.style.cssText = 'padding: 8px 12px; font-size: 12px; color: var(--text-muted, #999); display: none;';
    const canvasBox = document.createElement('div');
    canvasBox.style.cssText = 'flex: 1; min-height: 0; position: relative;';
    el.append(bar, this.message, canvasBox);
    this.view = new GraphView(canvasBox, { onOpen: (id) => host.open(id) });
  }

  /** Only drawn while its tab is showing; changes made meanwhile are applied
   *  when it comes back. */
  setVisible(visible: boolean): void {
    this.visible = visible;
    if (visible && this.dirty) this.refresh();
  }

  refresh(force = false): void {
    if (!this.visible && !force) {
      this.dirty = true;
      return;
    }
    this.dirty = false;
    const workspace = this.host.workspace();
    const current = this.host.currentPath();
    const inside = !!workspace && !!current && workspace.contains(current) && workspace.index.docs.has(current);
    this.message.style.display = inside ? 'none' : 'block';
    this.message.textContent = i18n.t.graphNoDocument;
    if (!workspace || !current || !inside) {
      this.view.setData({ nodes: [], links: [] }, null);
      return;
    }
    this.view.setData(neighbourhood(workspace, current, this.depth), current);
    // The sidebar is narrow: show the whole neighbourhood rather than only
    // what fits around the centre.
    this.view.zoomToFit(24);
  }
}

/** The whole workspace in a window over the editor. Clicking a node opens the
 *  document behind it and re-centres on it; Esc or × closes. */
export function showGlobalGraph(host: GraphHost, onCurrentChange: (listener: () => void) => () => void): void {
  const workspace = host.workspace();
  if (!workspace) return;
  const { overlay, box } = createOverlay('graph-overlay');
  overlay.style.paddingTop = '4vh';
  box.style.width = '92vw';
  box.style.maxHeight = 'none';
  box.style.height = '88vh';

  const bar = document.createElement('div');
  bar.style.cssText = 'display: flex; gap: 6px; align-items: center; padding: 8px 12px; border-bottom: 1px solid var(--border-color, #e8e8e8); flex-shrink: 0;';
  const title = document.createElement('strong');
  title.textContent = i18n.t.graphTitle.replace('{name}', workspace.name);
  title.style.cssText = 'font-size: 13px; margin-right: 8px;';
  const search = document.createElement('input');
  search.placeholder = i18n.t.graphSearch;
  search.style.cssText = `${BUTTON} width: 200px; padding: 3px 6px; cursor: text;`;
  const orphansLabel = document.createElement('label');
  orphansLabel.style.cssText = 'font-size: 12px; display: flex; gap: 4px; align-items: center;';
  const orphans = document.createElement('input');
  orphans.type = 'checkbox';
  orphansLabel.append(orphans, document.createTextNode(i18n.t.graphShowOrphans));
  const spacer = document.createElement('span');
  spacer.style.flex = '1';
  const canvasBox = document.createElement('div');
  canvasBox.style.cssText = 'flex: 1; min-height: 0;';

  const view = new GraphView(canvasBox, { onOpen: (id) => host.open(id) });
  let data = fullGraph(workspace, false);
  const load = () => {
    data = fullGraph(workspace, orphans.checked);
    view.setData(data, host.currentPath());
    requestAnimationFrame(() => view.zoomToFit());
  };

  const close = () => {
    unsubscribe();
    document.removeEventListener('keydown', onKey, true);
    view.destroy();
    overlay.remove();
  };
  const locateCurrent = () => {
    const current = host.currentPath();
    if (current) view.centerOn(current, 1.5);
  };
  bar.append(
    title,
    button('←', withShortcut(i18n.t.navBack, 'Alt+←'), () => host.back()),
    button('→', withShortcut(i18n.t.navForward, 'Alt+→'), () => host.forward()),
    search,
    orphansLabel,
    spacer,
    button('◎', i18n.t.graphLocateCurrent, locateCurrent),
    button('⤢', i18n.t.graphFit, () => view.zoomToFit()),
    button('×', i18n.t.cancel, close),
  );
  box.append(bar, canvasBox);

  orphans.addEventListener('change', load);
  search.addEventListener('keydown', (e) => {
    if (e.key !== 'Enter') return;
    const q = search.value.trim().toLowerCase();
    if (!q) return;
    const hit = data.nodes.find((n) => n.title.toLowerCase().includes(q) || workspace.index.relative(n.id).toLowerCase().includes(q));
    if (hit) view.centerOn(hit.id, 1.5);
  });
  const onKey = (e: KeyboardEvent) => {
    if (e.key === 'Escape') {
      e.stopPropagation();
      close();
    }
  };
  document.addEventListener('keydown', onKey, true);
  overlay.addEventListener('click', (e) => { if (e.target === overlay) close(); });
  const unsubscribe = onCurrentChange(() => {
    const current = host.currentPath();
    view.setFocus(current);
    if (current) view.centerOn(current);
  });
  load();
}
