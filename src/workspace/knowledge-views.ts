// Connects the topics, filter and backlinks panels to the open workspace and
// the document on screen.

import { i18n } from '../i18n';
import { BacklinksPanel, FilterPanel, TopicsPanel } from '../sidebar/knowledge-panels';
import { GraphPanel, showGlobalGraph, type GraphHost } from '../graph/graph-ui';
import type { FileTree } from '../sidebar/file-tree';
import type { SidebarTabs } from '../sidebar/sidebar-tabs';
import { baseName, joinPath } from '../storage/paths';
import { isMarkdownName } from '../storage/types';
import type { WorkspaceController } from './controller';
import { DEFAULT_TOPIC_NAV, getWorkspaceSettings, updateWorkspaceSettings } from './settings';
import { parseTopicTree } from './topics';

export interface KnowledgeViewsHost {
  sidebarTabs: SidebarTabs;
  fileTree: FileTree;
  workspaces: WorkspaceController;
  getCurrentPath(): string | null;
  open(path: string, anchor?: string | null): void;
  back(): void;
  forward(): void;
  /** Subscribe to the open document changing; returns the unsubscribe. */
  onCurrentChange(listener: () => void): () => void;
}

export interface KnowledgeViews {
  /** Call whenever the workspace, its index or the open document changed. */
  refresh(): void;
  openGraph(): void;
}

export function installKnowledgeViews(host: KnowledgeViewsHost): KnowledgeViews {
  const { sidebarTabs, workspaces } = host;
  const relative = (path: string) => workspaces.current?.index.relative(path) ?? path;
  const topics = new TopicsPanel(sidebarTabs.panel('topics'), host.open);
  const filter = new FilterPanel(sidebarTabs.panel('filter'), host.open, relative);
  const backlinks = new BacklinksPanel(sidebarTabs.panel('backlinks'), host.open, relative);
  const graphHost: GraphHost = {
    workspace: () => workspaces.current,
    currentPath: host.getCurrentPath,
    open: (path) => host.open(path),
    back: host.back,
    forward: host.forward,
  };
  const openGraph = () => showGlobalGraph(graphHost, host.onCurrentChange);
  const graph = new GraphPanel(sidebarTabs.panel('graph'), graphHost, openGraph);
  sidebarTabs.addTabListener((tab) => graph.setVisible(tab === 'graph'));

  let scheduled = false;
  const render = () => {
    scheduled = false;
    const workspace = workspaces.current;
    for (const tab of ['topics', 'filter', 'backlinks', 'graph'] as const) sidebarTabs.setTabVisible(tab, !!workspace);
    if (!workspace) return;

    const navRel = getWorkspaceSettings(workspace.descriptor).topicNav ?? DEFAULT_TOPIC_NAV;
    const navPath = joinPath(workspace.rootPath, navRel);
    const navDoc = workspace.index.docs.get(navPath);
    topics.render(baseName(navRel), navDoc ? parseTopicTree(navDoc.text, navPath) : null, navDoc ? navPath : null);

    filter.update([...workspace.index.docs.values()]);

    const current = host.getCurrentPath();
    backlinks.render(current && workspace.contains(current) ? workspace.index.backlinks(current) : null);
    graph.refresh();
  };

  const previousExtra = host.fileTree.extraMenuItems;
  host.fileTree.extraMenuItems = (node) => {
    const items = previousExtra?.(node) ?? [];
    const workspace = workspaces.current;
    if (!workspace || node.isDir || !isMarkdownName(node.name)) return items;
    return [...items, {
      label: i18n.t.topicsUseAsNav,
      action: () => {
        updateWorkspaceSettings(workspace.descriptor, { topicNav: workspace.index.relative(node.path) });
        render();
        sidebarTabs.setActiveTab('topics');
      },
    }];
  };

  i18n.onChange(() => render());

  return {
    // Index updates arrive in bursts (one per changed file); draw once per frame.
    refresh: () => {
      if (scheduled) return;
      scheduled = true;
      requestAnimationFrame(render);
    },
    openGraph,
  };
}
