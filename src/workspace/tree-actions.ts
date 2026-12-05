// What the file tree's context menu and drag-and-drop actually do.

import { i18n } from '../i18n';
import type { FileTree, TreeCommand } from '../sidebar/file-tree';
import { baseName, dirOf, isWithin, joinPath } from '../storage/paths';
import { showForm } from '../ui/modal';
import { showPicker } from '../ui/picker';
import { toast } from '../ui/toast';
import type { WorkspaceController } from './controller';
import { createFile, createFolder, deleteEntry, moveWithinWorkspace, transfer } from './file-ops';
import { chooseForeignFolder } from './remote';
import type { FileTreeNode } from './workspace';

export interface TreeActionHost {
  workspaces: WorkspaceController;
  fileTree: FileTree;
  getCurrentPath(): string | null;
  openFile(path: string): Promise<unknown>;
  /** Save the open document if it has unsaved changes; false if that failed. */
  saveIfDirty(): Promise<boolean>;
  /** The open document now lives at `path`. */
  relocateCurrent(path: string): Promise<void>;
  /** Re-read the open document from storage (its links were rewritten). */
  reloadCurrent(): Promise<void>;
  /** The open document was deleted. */
  closeCurrent(): void;
  syncFile(path: string): void;
  unsyncFile(path: string): void;
}

const INVALID_NAME = /[\\/:*?"<>|]/;

function describeError(err: unknown): string {
  const message = err instanceof Error ? err.message : String(err);
  if (message.startsWith('target-exists')) return i18n.t.treeTargetExists;
  if (message === 'move-into-itself') return i18n.t.treeMoveIntoItself;
  return i18n.t.treeOperationFailed;
}

async function askName(title: string, value = ''): Promise<string | null> {
  const values = await showForm({
    title,
    fields: [{ name: 'name', label: i18n.t.fileName, value }],
    validate: (v) => (!v.name.trim() || INVALID_NAME.test(v.name) ? i18n.t.treeInvalidName : null),
  });
  return values?.name.trim() ?? null;
}

export function installTreeActions(host: TreeActionHost): void {
  const { workspaces, fileTree } = host;
  const OTHER = '\u0000other';

  /** A folder of the open workspace, or — via "elsewhere" — any folder of any
   *  workspace or of the local disk. */
  const pickTarget = async (title: string, exclude?: string): Promise<string | null> => {
    const workspace = workspaces.current;
    if (!workspace) return null;
    const dirs = [workspace.rootPath, ...[...workspace.index.files.values()].filter((f) => f.isDir).map((f) => f.path)]
      .filter((d) => !exclude || !isWithin(d, exclude))
      .sort();
    const choice = await showPicker<string>({
      placeholder: title,
      items: (query) => {
        const q = query.trim().toLowerCase();
        const rel = (d: string) => `/${workspace.index.relative(d)}`;
        return [
          ...dirs
            .filter((d) => !q || rel(d).toLowerCase().includes(q))
            .slice(0, 200)
            .map((d) => ({ label: rel(d), icon: '📁', value: d })),
          { label: i18n.t.treeOtherLocation, icon: '…', value: OTHER },
        ];
      },
    });
    if (choice !== OTHER) return choice;
    return chooseForeignFolder();
  };

  const move = async (from: string, to: string): Promise<void> => {
    const workspace = workspaces.current;
    if (!workspace) return;
    if (!(await host.saveIfDirty())) return;
    const current = host.getCurrentPath();
    try {
      const report = await moveWithinWorkspace(workspace, from, to);
      const relocated = current ? report.map(current) : null;
      if (relocated) await host.relocateCurrent(relocated);
      const shown = relocated ?? current;
      if (shown && report.rewritten.includes(shown)) await host.reloadCurrent();
      fileTree.reveal(report.to);
      toast(i18n.t.treeMoved.replace('{n}', String(report.rewritten.length)), 'info');
      if (report.conflicts.length) {
        toast(i18n.t.treeLinkConflicts.replace('{files}', report.conflicts.map(baseName).join(', ')), 'warn');
      }
    } catch (err) {
      console.error('[tree] move failed:', err);
      toast(describeError(err), 'error');
    }
  };

  const transferTo = async (node: FileTreeNode, mode: 'copy' | 'move') => {
    const workspace = workspaces.current;
    const target = await pickTarget(mode === 'copy' ? i18n.t.treeCopyTo : i18n.t.treeMoveTo, mode === 'move' && node.isDir ? node.path : undefined);
    if (!target || !workspace) return;
    // Inside the open workspace a move is a rename, and links follow it.
    if (mode === 'move' && workspace.contains(target)) {
      await move(node.path, joinPath(target, node.name));
      return;
    }
    if (mode === 'move' && !(await host.saveIfDirty())) return;
    const current = host.getCurrentPath();
    try {
      await transfer(node.path, target, mode);
      if (mode === 'move' && current && isWithin(current, node.path)) host.closeCurrent();
      await workspaces.refresh();
      toast(mode === 'copy' ? i18n.t.treeCopied : i18n.t.treeMoved.replace('{n}', '0'), 'info');
    } catch (err) {
      console.error('[tree] transfer failed:', err);
      toast(describeError(err), 'error');
    }
  };

  const run = async (command: TreeCommand, node: FileTreeNode) => {
    const workspace = workspaces.current;
    try {
      switch (command) {
        case 'open':
          await host.openFile(node.path);
          break;
        case 'newFile': {
          const name = await askName(i18n.t.newFile);
          if (!name) return;
          const path = await createFile(node.path, name);
          await workspace?.index.refresh();
          fileTree.reveal(path);
          await host.openFile(path);
          break;
        }
        case 'newFolder': {
          const name = await askName(i18n.t.newFolder);
          if (!name) return;
          const path = await createFolder(node.path, name);
          await workspace?.index.refresh();
          fileTree.reveal(joinPath(path, '_'));
          break;
        }
        case 'rename': {
          const name = await askName(i18n.t.treeRename, node.name);
          if (!name || name === node.name) return;
          const finalName = !node.isDir && /\.(md|markdown)$/i.test(node.name) && !/\.[^.]+$/.test(name) ? `${name}.md` : name;
          await move(node.path, joinPath(dirOf(node.path), finalName));
          break;
        }
        case 'moveTo':
          await transferTo(node, 'move');
          break;
        case 'copyTo':
          await transferTo(node, 'copy');
          break;
        case 'delete': {
          if (!confirm(i18n.t.treeDeleteConfirm.replace('{name}', node.name))) return;
          const current = host.getCurrentPath();
          if (current && isWithin(current, node.path)) host.closeCurrent();
          await deleteEntry(node.path);
          workspace?.index.remove(node.path);
          break;
        }
        case 'refresh':
          await workspaces.refresh();
          break;
        case 'sync':
          host.syncFile(node.path);
          break;
        case 'unsync':
          host.unsyncFile(node.path);
          break;
      }
    } catch (err) {
      console.error(`[tree] ${command} failed:`, err);
      toast(describeError(err), 'error');
    }
  };

  fileTree.onCommand = (command, node) => { void run(command, node); };
  fileTree.onMove = (path, targetDir) => { void move(path, joinPath(targetDir, baseName(path))); };
}
