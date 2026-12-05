import type { FileTreeNode } from '../workspace/workspace';
import type { SyncFileStatus } from '../app/store';
import { i18n } from '../i18n';
import { showContextMenu, type MenuItem } from '../ui/context-menu';

/** The row already clips, but a flex child defaults to `min-width: auto` and so
 *  refuses to shrink below its text — which is why long names used to run off
 *  the edge with no ellipsis at all. The full name lives in a `title`. */
const NAME_STYLE = `
  flex: 1;
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
`;

export type TreeCommand =
  | 'open' | 'newFile' | 'newFolder' | 'rename' | 'delete'
  | 'moveTo' | 'copyTo' | 'refresh' | 'sync' | 'unsync';

/** Dragging starts only once the pointer has really moved, so a click with a
 *  slightly shaky hand still opens the file. */
const DRAG_THRESHOLD = 5;

export class FileTree {
  private el: HTMLElement;
  private currentFile: string | null = null;
  private expandedPaths: Set<string> = new Set();
  private syncStatuses: Map<string, SyncFileStatus> = new Map();
  private lastTree: FileTreeNode | null = null;
  private suppressClick = false;
  public onFileSelect?: (path: string) => void;
  public onCommand?: (command: TreeCommand, node: FileTreeNode) => void;
  /** An entry was dragged onto a directory. */
  public onMove?: (path: string, targetDir: string) => void;
  /** Extra context-menu entries for a node, added by other features. */
  public extraMenuItems?: (node: FileTreeNode) => MenuItem[];
  public syncEnabled = false;
  public readOnly = false;

  constructor(container: HTMLElement) {
    this.el = document.createElement('div');
    this.el.style.cssText = `
      overflow-y: auto;
      height: 100%;
      padding: 8px 0;
    `;
    container.appendChild(this.el);

    this.el.addEventListener('contextmenu', (e) => {
      if ((e.target as HTMLElement).closest('.file-tree-item')) return;
      e.preventDefault();
      if (this.lastTree) this.showMenu(e, this.lastTree, true);
    });
  }

  private syncIconFor(status: SyncFileStatus | undefined): { text: string; color: string } | null {
    if (!status) return null;
    if (status === 'synced') return { text: '✓', color: '#38a169' };
    if (status === 'syncing') return { text: '↻', color: 'var(--accent, #0366d6)' };
    return { text: '✗', color: '#e53e3e' };
  }

  updateSyncStatuses(statuses: Map<string, SyncFileStatus>): void {
    this.syncStatuses = statuses;
    this.el.querySelectorAll<HTMLElement>('.file-tree-item[data-filepath]').forEach((item) => {
      const iconEl = item.querySelector<HTMLElement>('.sync-icon');
      if (!iconEl) return;
      const icon = this.syncIconFor(this.syncStatuses.get(item.dataset.filepath!));
      iconEl.style.display = icon ? '' : 'none';
      if (icon) {
        iconEl.textContent = icon.text;
        iconEl.style.color = icon.color;
      }
    });
  }

  render(tree: FileTreeNode): void {
    this.lastTree = tree;
    const scrollTop = this.el.scrollTop;
    this.el.innerHTML = '';

    const header = document.createElement('div');
    header.className = 'file-tree-root';
    header.dataset.dirpath = tree.path;
    header.style.cssText = `
      padding: 4px 12px 8px;
      font-size: 11px;
      font-weight: 600;
      text-transform: uppercase;
      color: var(--text-muted, #999);
      letter-spacing: 0.5px;
    `;
    header.textContent = tree.name;
    header.title = tree.path;
    this.el.appendChild(header);

    if (tree.children) this.renderNodes(tree.children, this.el, 0);
    this.setActiveFile(this.currentFile);
    this.el.scrollTop = scrollTop;
  }

  private renderNodes(nodes: FileTreeNode[], container: HTMLElement, depth: number): void {
    for (const node of nodes) {
      const item = document.createElement('div');
      item.className = 'file-tree-item';
      item.style.cssText = `
        padding: 3px 12px 3px ${12 + depth * 16}px;
        font-size: 13px;
        cursor: pointer;
        display: flex;
        align-items: center;
        gap: 4px;
        color: var(--text-primary, #333);
        white-space: nowrap;
        overflow: hidden;
        text-overflow: ellipsis;
      `;
      const icon = document.createElement('span');
      icon.style.cssText = 'font-size: 10px; width: 12px; text-align: center; flex-shrink: 0;';
      const nameSpan = document.createElement('span');
      nameSpan.textContent = node.name;
      nameSpan.title = node.name;
      nameSpan.style.cssText = NAME_STYLE;
      item.append(icon, nameSpan);
      item.addEventListener('contextmenu', (e) => {
        e.preventDefault();
        e.stopPropagation();
        this.showMenu(e, node, false);
      });
      item.addEventListener('mouseenter', () => {
        if (this.currentFile !== node.path) item.style.background = 'var(--sidebar-hover, #e8e8e8)';
      });
      item.addEventListener('mouseleave', () => {
        if (this.currentFile !== node.path && !item.classList.contains('drop-target')) item.style.background = 'transparent';
      });
      this.enableDrag(item, node);
      container.appendChild(item);

      if (node.isDir) {
        item.dataset.dirpath = node.path;
        const childContainer = document.createElement('div');
        // Preserve expansion state across refreshes; default to expanded
        let expanded = this.expandedPaths.has(node.path) || !this.expandedPaths.size;
        if (expanded) this.expandedPaths.add(node.path);
        const paint = () => {
          icon.textContent = expanded ? '▾' : '▸';
          childContainer.style.display = expanded ? 'block' : 'none';
        };
        paint();
        item.addEventListener('click', () => {
          if (this.suppressClick) return;
          expanded = !expanded;
          if (expanded) this.expandedPaths.add(node.path);
          else this.expandedPaths.delete(node.path);
          paint();
        });
        container.appendChild(childContainer);
        if (node.children) this.renderNodes(node.children, childContainer, depth + 1);
      } else {
        icon.textContent = '📄';
        icon.style.fontSize = '11px';
        const syncIcon = document.createElement('span');
        syncIcon.className = 'sync-icon';
        const status = this.syncIconFor(this.syncStatuses.get(node.path));
        syncIcon.style.cssText = `font-size: 11px; flex-shrink: 0; color: ${status?.color ?? 'inherit'};`;
        if (status) syncIcon.textContent = status.text;
        else syncIcon.style.display = 'none';
        item.appendChild(syncIcon);
        item.dataset.filepath = node.path;
        item.addEventListener('click', () => {
          if (this.suppressClick) return;
          this.setActiveFile(node.path);
          this.onFileSelect?.(node.path);
        });
      }
    }
  }

  setActiveFile(path: string | null): void {
    this.currentFile = path;
    this.el.querySelectorAll<HTMLElement>('.file-tree-item').forEach((el) => {
      const active = !!path && el.dataset.filepath === path;
      el.style.background = active ? 'var(--accent, #0366d6)' : 'transparent';
      el.style.color = active ? '#fff' : 'var(--text-primary, #333)';
    });
  }

  /** Expand every directory on the way to `path`, so a new file is visible. */
  reveal(path: string): void {
    for (let dir = path.slice(0, path.lastIndexOf('/')); dir.includes('/'); dir = dir.slice(0, dir.lastIndexOf('/'))) {
      this.expandedPaths.add(dir);
    }
  }

  private showMenu(e: MouseEvent, node: FileTreeNode, isRoot: boolean): void {
    const t = i18n.t;
    const run = (command: TreeCommand) => () => this.onCommand?.(command, node);
    const items: MenuItem[] = [];
    if (!node.isDir) items.push({ label: t.menuOpen, action: run('open') });
    if (node.isDir && !this.readOnly) {
      items.push({ label: t.newFile, action: run('newFile') }, { label: t.newFolder, action: run('newFolder') });
    }
    if (!isRoot && !this.readOnly) {
      items.push(
        { separator: true },
        { label: t.treeRename, action: run('rename') },
        { label: t.treeMoveTo, action: run('moveTo') },
      );
    }
    if (!isRoot) items.push({ label: t.treeCopyTo, action: run('copyTo') });
    if (!isRoot && !this.readOnly) items.push({ label: t.treeDelete, action: run('delete'), danger: true });
    if (!node.isDir && this.syncEnabled) {
      items.push({ separator: true });
      items.push(this.syncStatuses.has(node.path)
        ? { label: t.unsyncFromWebdav, action: run('unsync') }
        : { label: t.syncToWebdav, action: run('sync') });
    }
    const extra = this.extraMenuItems?.(node) ?? [];
    if (extra.length) items.push({ separator: true }, ...extra);
    items.push({ separator: true }, { label: t.refreshFileTree, action: run('refresh') });
    showContextMenu(e, items);
  }

  private enableDrag(item: HTMLElement, node: FileTreeNode): void {
    item.addEventListener('mousedown', (down) => {
      if (down.button !== 0 || this.readOnly) return;
      const startX = down.clientX;
      const startY = down.clientY;
      let ghost: HTMLElement | null = null;
      let target: HTMLElement | null = null;

      const clearTarget = () => {
        if (!target) return;
        target.classList.remove('drop-target');
        target.style.outline = '';
        target = null;
      };
      const onMove = (move: MouseEvent) => {
        if (!ghost) {
          if (Math.hypot(move.clientX - startX, move.clientY - startY) < DRAG_THRESHOLD) return;
          ghost = document.createElement('div');
          ghost.textContent = node.name;
          ghost.style.cssText = `
            position: fixed; pointer-events: none; z-index: 3000; padding: 2px 8px;
            font-size: 12px; border-radius: 4px; opacity: 0.9;
            background: var(--accent, #0366d6); color: #fff;
          `;
          document.body.appendChild(ghost);
        }
        ghost.style.left = `${move.clientX + 12}px`;
        ghost.style.top = `${move.clientY + 8}px`;
        const under = document.elementFromPoint(move.clientX, move.clientY);
        const dirEl = under?.closest<HTMLElement>('[data-dirpath]')
          ?? (under && this.el.contains(under) ? this.el.querySelector<HTMLElement>('.file-tree-root') : null);
        if (dirEl === target) return;
        clearTarget();
        if (dirEl && this.canDrop(node, dirEl.dataset.dirpath!)) {
          target = dirEl;
          target.classList.add('drop-target');
          target.style.outline = '2px dashed var(--accent, #0366d6)';
        }
      };
      const onUp = () => {
        document.removeEventListener('mousemove', onMove);
        document.removeEventListener('mouseup', onUp);
        if (!ghost) return;
        ghost.remove();
        // The click that follows a drag must not also open or toggle.
        this.suppressClick = true;
        setTimeout(() => { this.suppressClick = false; }, 0);
        const dir = target?.dataset.dirpath;
        clearTarget();
        if (dir) this.onMove?.(node.path, dir);
      };
      document.addEventListener('mousemove', onMove);
      document.addEventListener('mouseup', onUp);
    });
  }

  private canDrop(node: FileTreeNode, dir: string): boolean {
    const parent = node.path.slice(0, node.path.lastIndexOf('/'));
    return dir !== parent && dir !== node.path && !dir.startsWith(`${node.path}/`);
  }
}
