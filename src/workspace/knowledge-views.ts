// Connects the topics, filter and backlinks panels to the open workspace and
// the document on screen.

import { i18n } from '../i18n';
import { BacklinksPanel, FilterPanel, TopicsPanel } from '../sidebar/knowledge-panels';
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
}

/** @returns a function to call whenever the workspace, its index or the open
 *  document changed. */
export function installKnowledgeViews(host: KnowledgeViewsHost): () => void {
  const { sidebarTabs, workspaces } = host;
  const relative = (path: string) => workspaces.current?.index.relative(path) ?? path;
  const topics = new TopicsPanel(sidebarTabs.panel('topics'), host.open);
  const filter = new FilterPanel(sidebarTabs.panel('filter'), host.open, relative);
  const backlinks = new BacklinksPanel(sidebarTabs.panel('backlinks'), host.open, relative);

  let scheduled = false;
  const render = () => {
    scheduled = false;
    const workspace = workspaces.current;
    for (const tab of ['topics', 'filter', 'backlinks'] as const) sidebarTabs.setTabVisible(tab, !!workspace);
    if (!workspace) return;

    const navRel = getWorkspaceSettings(workspace.descriptor).topicNav ?? DEFAULT_TOPIC_NAV;
    const navPath = joinPath(workspace.rootPath, navRel);
    const navDoc = workspace.index.docs.get(navPath);
    topics.render(baseName(navRel), navDoc ? parseTopicTree(navDoc.text, navPath) : null, navDoc ? navPath : null);

    filter.update([...workspace.index.docs.values()]);

    const current = host.getCurrentPath();
    backlinks.render(current && workspace.contains(current) ? workspace.index.backlinks(current) : null);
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

  // Index updates arrive in bursts (one per changed file); draw once per frame.
  return () => {
    if (scheduled) return;
    scheduled = true;
    requestAnimationFrame(render);
  };
}
