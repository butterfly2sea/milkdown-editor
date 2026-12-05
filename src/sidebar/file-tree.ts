import type { FileTreeNode } from '../workspace/workspace';
import type { SyncFileStatus } from '../app/store';
import { i18n } from '../i18n';
import { toast } from '../ui/toast';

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

export class FileTree {
  private el: HTMLElement;
  private currentFile: string | null = null;
  private expandedPaths: Set<string> = new Set();
  private syncStatuses: Map<string, SyncFileStatus> = new Map();
  private lastTree: FileTreeNode | null = null;
  public onFileSelect?: (path: string) => void;
  public onSyncFile?: (path: string) => void;
  public onUnsyncFile?: (path: string) => void;
  public onRefresh?: () => void;
  public syncEnabled = false;

  constructor(container: HTMLElement) {
    this.el = document.createElement('div');
    this.el.style.cssText = `
      overflow-y: auto;
      height: 100%;
      padding: 8px 0;
    `;
    container.appendChild(this.el);

    // Right-click on blank area shows refresh menu
    this.el.addEventListener('contextmenu', (e) => {
      // Only trigger on blank area (not on file/folder items)
      if ((e.target as HTMLElement).closest('.file-tree-item')) return;
      e.preventDefault();
      this.showBlankContextMenu(e);
    });
  }

  updateSyncStatuses(statuses: Map<string, SyncFileStatus>): void {
    this.syncStatuses = statuses;
    // Update existing sync icons without full re-render
    const items = this.el.querySelectorAll('.file-tree-item[data-filepath]');
    items.forEach((item) => {
      const el = item as HTMLElement;
      const path = el.dataset.filepath!;
      const iconEl = el.querySelector('.sync-icon') as HTMLElement;
      const status = this.syncStatuses.get(path);
      if (iconEl) {
        if (status) {
          iconEl.textContent = status === 'synced' ? '\u2713' : status === 'syncing' ? '\u21bb' : '\u2717';
          iconEl.style.color = status === 'synced' ? '#38a169' : status === 'syncing' ? 'var(--accent, #0366d6)' : '#e53e3e';
          iconEl.style.display = '';
        } else {
          iconEl.style.display = 'none';
        }
      }
    });
  }

  render(tree: FileTreeNode): void {
    this.lastTree = tree;
    this.el.innerHTML = '';

    const header = document.createElement('div');
    header.style.cssText = `
      padding: 4px 12px 8px;
      font-size: 11px;
      font-weight: 600;
      text-transform: uppercase;
      color: var(--text-muted, #999);
      letter-spacing: 0.5px;
    `;
    header.textContent = tree.name;
    this.el.appendChild(header);

    if (tree.children) {
      this.renderNodes(tree.children, this.el, 0);
    }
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

      if (node.isDir) {
        // Preserve expansion state across refreshes; default to expanded
        let expanded = this.expandedPaths.has(node.path) || !this.expandedPaths.size;
        if (expanded) this.expandedPaths.add(node.path);
        const arrow = document.createElement('span');
        arrow.textContent = expanded ? '▾' : '▸';
        arrow.style.cssText = 'font-size: 10px; width: 12px; text-align: center;';

        const childContainer = document.createElement('div');
        const nameSpan = document.createElement('span');
        nameSpan.textContent = node.name;
        nameSpan.title = node.name;
        nameSpan.style.cssText = NAME_STYLE;

        item.appendChild(arrow);
        item.appendChild(nameSpan);

        item.addEventListener('click', () => {
          expanded = !expanded;
          arrow.textContent = expanded ? '▾' : '▸';
          childContainer.style.display = expanded ? 'block' : 'none';
          if (expanded) {
            this.expandedPaths.add(node.path);
          } else {
            this.expandedPaths.delete(node.path);
          }
        });

        item.addEventListener('mouseenter', () => {
          item.style.background = 'var(--sidebar-hover, #e8e8e8)';
        });
        item.addEventListener('mouseleave', () => {
          item.style.background = 'transparent';
        });

        item.addEventListener('contextmenu', (e) => {
          e.preventDefault();
          this.showContextMenu(e, node);
        });

        container.appendChild(item);
        childContainer.style.display = expanded ? 'block' : 'none';
        container.appendChild(childContainer);

        if (node.children) {
          this.renderNodes(node.children, childContainer, depth + 1);
        }
      } else {
        const icon = document.createElement('span');
        icon.textContent = '📄';
        icon.style.cssText = 'font-size: 11px; width: 12px; text-align: center;';

        const nameSpan = document.createElement('span');
        nameSpan.textContent = node.name;
        nameSpan.title = node.name;
        nameSpan.style.cssText = NAME_STYLE;

        // Sync status icon (only shown for synced files)
        const syncIcon = document.createElement('span');
        syncIcon.className = 'sync-icon';
        const fileStatus = this.syncStatuses.get(node.path);
        if (fileStatus) {
          syncIcon.textContent = fileStatus === 'synced' ? '\u2713' : fileStatus === 'syncing' ? '\u21bb' : '\u2717';
          syncIcon.style.cssText = `font-size: 11px; flex-shrink: 0; color: ${fileStatus === 'synced' ? '#38a169' : fileStatus === 'syncing' ? 'var(--accent, #0366d6)' : '#e53e3e'};`;
        } else {
          syncIcon.style.display = 'none';
        }

        item.appendChild(icon);
        item.appendChild(nameSpan);
        item.appendChild(syncIcon);

        item.addEventListener('click', () => {
          this.setActiveFile(node.path);
          this.onFileSelect?.(node.path);
        });

        item.addEventListener('mouseenter', () => {
          if (this.currentFile !== node.path) {
            item.style.background = 'var(--sidebar-hover, #e8e8e8)';
          }
        });
        item.addEventListener('mouseleave', () => {
          if (this.currentFile !== node.path) {
            item.style.background = 'transparent';
          }
        });

        // Right-click context menu for files
        item.addEventListener('contextmenu', (e) => {
          e.preventDefault();
          this.showFileContextMenu(e, node);
        });

        item.dataset.filepath = node.path;
        container.appendChild(item);
      }
    }
  }

  setActiveFile(path: string | null): void {
    this.currentFile = path;
    const items = this.el.querySelectorAll('.file-tree-item');
    items.forEach((item) => {
      const el = item as HTMLElement;
      if (path && el.dataset.filepath === path) {
        el.style.background = 'var(--accent, #0366d6)';
        el.style.color = '#fff';
      } else {
        el.style.background = 'transparent';
        el.style.color = 'var(--text-primary, #333)';
      }
    });
  }

  private showContextMenu(e: MouseEvent, node: FileTreeNode): void {
    document.querySelector('.ctx-menu')?.remove();

    const menu = document.createElement('div');
    menu.className = 'ctx-menu';
    menu.style.cssText = `
      position: fixed;
      left: ${e.clientX}px;
      top: ${e.clientY}px;
      background: var(--bg-elevated, #fff);
      border: 1px solid var(--border-color, #e8e8e8);
      border-radius: 6px;
      box-shadow: var(--shadow-md);
      overflow: hidden;
      z-index: 200;
      min-width: 120px;
    `;

    const items = [
      {
        label: 'New File',
        action: async () => {
          const name = prompt(i18n.t.fileName);
          if (!name) return;
          const fileName = name.endsWith('.md') ? name : name + '.md';
          try {
            const { writeTextFile } = await import('@tauri-apps/plugin-fs');
            await writeTextFile(`${node.path}/${fileName}`, '');
          } catch (err) {
            console.error('[file-tree] create file failed:', err);
            toast(i18n.t.createFailed, 'error');
          }
        },
      },
    ];

    for (const item of items) {
      const btn = document.createElement('button');
      btn.textContent = item.label;
      btn.style.cssText = `
        display: block;
        width: 100%;
        padding: 6px 12px;
        border: none;
        background: transparent;
        color: var(--text-primary, #333);
        cursor: pointer;
        font-size: 12px;
        text-align: left;
      `;
      btn.addEventListener('mouseenter', () => {
        btn.style.background = 'var(--sidebar-hover, #e8e8e8)';
      });
      btn.addEventListener('mouseleave', () => {
        btn.style.background = 'transparent';
      });
      btn.addEventListener('click', () => {
        menu.remove();
        item.action();
      });
      menu.appendChild(btn);
    }

    document.body.appendChild(menu);
    const close = (ev: MouseEvent) => {
      if (!menu.contains(ev.target as Node)) {
        menu.remove();
        document.removeEventListener('click', close);
      }
    };
    setTimeout(() => document.addEventListener('click', close), 0);
  }

  private showFileContextMenu(e: MouseEvent, node: FileTreeNode): void {
    document.querySelector('.ctx-menu')?.remove();

    const menu = document.createElement('div');
    menu.className = 'ctx-menu';
    menu.style.cssText = `
      position: fixed;
      left: ${e.clientX}px;
      top: ${e.clientY}px;
      background: var(--bg-elevated, #fff);
      border: 1px solid var(--border-color, #e8e8e8);
      border-radius: 6px;
      box-shadow: var(--shadow-md);
      overflow: hidden;
      z-index: 200;
      min-width: 150px;
    `;

    const items: { label: string; action: () => void }[] = [];

    // Open file
    items.push({
      label: i18n.t.menuOpen,
      action: () => {
        this.setActiveFile(node.path);
        this.onFileSelect?.(node.path);
      },
    });

    // Sync options (only if WebDAV is configured)
    if (this.syncEnabled) {
      const isSynced = this.syncStatuses.has(node.path);
      if (isSynced) {
        items.push({
          label: i18n.t.unsyncFromWebdav,
          action: () => this.onUnsyncFile?.(node.path),
        });
      } else {
        items.push({
          label: i18n.t.syncToWebdav,
          action: () => this.onSyncFile?.(node.path),
        });
      }
    }

    for (const item of items) {
      const btn = document.createElement('button');
      btn.textContent = item.label;
      btn.style.cssText = `
        display: block;
        width: 100%;
        padding: 6px 12px;
        border: none;
        background: transparent;
        color: var(--text-primary, #333);
        cursor: pointer;
        font-size: 12px;
        text-align: left;
      `;
      btn.addEventListener('mouseenter', () => { btn.style.background = 'var(--sidebar-hover, #e8e8e8)'; });
      btn.addEventListener('mouseleave', () => { btn.style.background = 'transparent'; });
      btn.addEventListener('click', () => { menu.remove(); item.action(); });
      menu.appendChild(btn);
    }

    document.body.appendChild(menu);
    const close = (ev: MouseEvent) => {
      if (!menu.contains(ev.target as Node)) {
        menu.remove();
        document.removeEventListener('click', close);
      }
    };
    setTimeout(() => document.addEventListener('click', close), 0);
  }

  private showBlankContextMenu(e: MouseEvent): void {
    document.querySelector('.ctx-menu')?.remove();

    const menu = document.createElement('div');
    menu.className = 'ctx-menu';
    menu.style.cssText = `
      position: fixed;
      left: ${e.clientX}px;
      top: ${e.clientY}px;
      background: var(--bg-elevated, #fff);
      border: 1px solid var(--border-color, #e8e8e8);
      border-radius: 6px;
      box-shadow: var(--shadow-md);
      overflow: hidden;
      z-index: 200;
      min-width: 120px;
    `;

    const btn = document.createElement('button');
    btn.textContent = i18n.t.refreshFileTree;
    btn.style.cssText = `
      display: block;
      width: 100%;
      padding: 6px 12px;
      border: none;
      background: transparent;
      color: var(--text-primary, #333);
      cursor: pointer;
      font-size: 12px;
      text-align: left;
    `;
    btn.addEventListener('mouseenter', () => { btn.style.background = 'var(--sidebar-hover, #e8e8e8)'; });
    btn.addEventListener('mouseleave', () => { btn.style.background = 'transparent'; });
    btn.addEventListener('click', () => {
      menu.remove();
      this.onRefresh?.();
    });
    menu.appendChild(btn);

    document.body.appendChild(menu);
    const close = (ev: MouseEvent) => {
      if (!menu.contains(ev.target as Node)) {
        menu.remove();
        document.removeEventListener('click', close);
      }
    };
    setTimeout(() => document.addEventListener('click', close), 0);
  }
}
