// Owns the open workspace: opening it, keeping its index fresh (on window
// focus and on a timer), and telling the UI when the tree changed.

import { open } from '@tauri-apps/plugin-dialog';
import { normalizePath } from '../storage/paths';
import { localFs } from '../storage/registry';
import { Workspace, type WorkspaceDescriptor } from './workspace';

const REFRESH_INTERVAL_MS = 2 * 60 * 1000;

export class WorkspaceController {
  private _current: Workspace | null = null;
  private timer: ReturnType<typeof setInterval> | null = null;
  private unsubscribeIndex: (() => void) | null = null;
  /** A workspace was opened (its index is built). */
  public onOpened?: (workspace: Workspace) => void;
  /** Files were added, removed or changed in the open workspace. */
  public onIndexChanged?: (workspace: Workspace) => void;
  public onRefreshError?: (err: unknown) => void;
  /** Lets remote backends plug in; local folders need nothing extra. */
  public prepare?: (descriptor: WorkspaceDescriptor) => Promise<Workspace | null>;

  get current(): Workspace | null {
    return this._current;
  }

  async pickLocalFolder(): Promise<string | null> {
    // On macOS, press Cmd+Shift+. in the dialog to show hidden files
    const dir = await open({ multiple: false, directory: true });
    return typeof dir === 'string' ? dir : null;
  }

  async openLocal(dir: string): Promise<Workspace> {
    return this.open({ version: 1, backend: 'local', root: normalizePath(dir) });
  }

  async open(descriptor: WorkspaceDescriptor): Promise<Workspace> {
    let workspace: Workspace | null;
    if (descriptor.backend === 'local') {
      const root = normalizePath(descriptor.root);
      const info = await localFs.stat(root);
      if (!info?.isDir) throw new Error(`not-a-directory: ${root}`);
      workspace = new Workspace({ ...descriptor, root }, root);
      await workspace.index.refresh();
    } else {
      workspace = await this.prepare?.(descriptor) ?? null;
      if (!workspace) throw new Error('workspace-backend-unavailable');
    }
    this.adopt(workspace);
    return workspace;
  }

  private adopt(workspace: Workspace): void {
    this.close();
    this._current = workspace;
    this.unsubscribeIndex = workspace.index.onChange(() => this.onIndexChanged?.(workspace));
    this.timer = setInterval(() => { void this.refresh(); }, REFRESH_INTERVAL_MS);
    this.onOpened?.(workspace);
  }

  close(): void {
    if (this.timer) clearInterval(this.timer);
    this.timer = null;
    this.unsubscribeIndex?.();
    this.unsubscribeIndex = null;
    this._current = null;
  }

  /** Called on window focus and by the timer. */
  async refresh(): Promise<void> {
    const workspace = this._current;
    if (!workspace) return;
    try {
      await this.beforeRefresh?.(workspace);
      await workspace.index.refresh();
    } catch (err) {
      this.onRefreshError?.(err);
    }
  }

  /** A remote workspace that opened offline gets a chance to reconnect. */
  public beforeRefresh?: (workspace: Workspace) => Promise<void>;
}
