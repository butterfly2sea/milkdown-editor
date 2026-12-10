import { baseName, isWithin } from '../storage/paths';
import { isMarkdownName } from '../storage/types';
import { DocIndex } from './doc-index';

export interface FileTreeNode {
  name: string;
  path: string;
  isDir: boolean;
  children?: FileTreeNode[];
}

/** What a `.mdws` file holds: enough to reopen a workspace, never a password. */
export interface WorkspaceDescriptor {
  version: 1;
  backend: 'local' | 'webdav';
  /** Local directory, or the directory on the WebDAV server. */
  root: string;
  server?: string;
  username?: string;
  name?: string;
  /** Repository web URL, for "view history in Gitea". */
  gitea?: { url: string; branch?: string };
}

/** A root directory plus the backend that stores it. Opening a folder, a
 *  remote directory or a `.mdws` file all end up here. */
export class Workspace {
  readonly index: DocIndex;
  /** Set while a remote workspace is served from its offline cache. */
  offline = false;

  constructor(readonly descriptor: WorkspaceDescriptor, readonly rootPath: string) {
    this.index = new DocIndex(rootPath);
  }

  get name(): string {
    return this.descriptor.name || baseName(this.rootPath.replace(/\/+$/, '')) || this.rootPath;
  }

  get isRemote(): boolean {
    return this.descriptor.backend === 'webdav';
  }

  contains(path: string): boolean {
    return isWithin(path, this.rootPath);
  }

  /** Directories and Markdown files. A directory is shown when it holds
   *  Markdown somewhere below it, or nothing at all (a folder just created). */
  tree(): FileTreeNode {
    const root: FileTreeNode = { name: this.name, path: this.rootPath, isDir: true, children: [] };
    // A storage's own root keeps its slash (`mdws://id/`, `/`); the parent
    // computed from a child path below it does not.
    const rootKey = this.rootPath.replace(/\/+$/, '');
    const nodes = new Map<string, FileTreeNode>([[rootKey, root]]);
    const entries = [...this.index.files.values()].sort((a, b) => a.path.length - b.path.length);
    const parentOf = (path: string) => path.slice(0, path.lastIndexOf('/'));
    const hasContent = new Set<string>();
    const hasMarkdown = new Set<string>();

    for (const entry of entries) {
      let dir = parentOf(entry.path);
      hasContent.add(dir);
      if (!entry.isDir && isMarkdownName(entry.name)) {
        while (dir.length >= rootKey.length) {
          hasMarkdown.add(dir);
          dir = parentOf(dir);
        }
      }
    }

    for (const entry of entries) {
      if (entry.isDir ? !(hasMarkdown.has(entry.path) || !hasContent.has(entry.path)) : !isMarkdownName(entry.name)) {
        continue;
      }
      const parent = nodes.get(parentOf(entry.path));
      if (!parent) continue;
      const node: FileTreeNode = { name: entry.name, path: entry.path, isDir: entry.isDir };
      if (entry.isDir) {
        node.children = [];
        nodes.set(entry.path, node);
      }
      parent.children!.push(node);
    }

    const sort = (node: FileTreeNode) => {
      node.children?.sort((a, b) => (a.isDir !== b.isDir ? (a.isDir ? -1 : 1) : a.name.localeCompare(b.name)));
      node.children?.forEach(sort);
    };
    sort(root);
    return root;
  }
}
