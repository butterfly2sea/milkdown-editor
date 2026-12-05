import { open, save } from '@tauri-apps/plugin-dialog';
import type { AppStore } from '../app/store';
import { baseName, joinPath } from '../storage/paths';
import { storageFor } from '../storage/registry';
import { isMarkdownName, readText, VersionConflictError, writeText } from '../storage/types';
import { getAutoSaveConfig, type AutoSaveConfig } from '../settings/auto-save-config';

export interface FileTreeNode {
  name: string;
  path: string;
  isDir: boolean;
  children?: FileTreeNode[];
}

export class FileManager {
  private autoSaveTimer: ReturnType<typeof setTimeout> | null = null;
  /** Byte-for-byte what is on disk. */
  private _lastSavedContent: string = '';
  /** What the editor produces when it round-trips {@link _lastSavedContent}.
   *  The editor rebuilds Markdown from its own AST, so the two differ for most
   *  real documents (table padding, emphasis markers, list spacing…). Change
   *  detection has to run against this, or every freshly opened file counts as
   *  modified and auto-save writes the reformatted text straight back. */
  private _baseline: string = '';
  /** Version of the stored copy this editor last read or wrote. */
  private _version: string | null = null;
  private saveInFlight: Promise<boolean> | null = null;
  private _openFolderPath: string | null = null;
  private _openFolderName: string | null = null;
  private _lastFolderTree: FileTreeNode | null = null;
  private _lastError: unknown = null;
  private autoSaveConfig: AutoSaveConfig = getAutoSaveConfig();
  public onAutoSave?: () => void;
  /** Given the text on disk and the editor's output, returns what to actually
   *  write. Lets the caller hand back the parts of the file the author never
   *  touched exactly as they were written, instead of the editor's spelling of
   *  them. */
  public sourcePreserver?: (original: string, generated: string) => string;
  /** Someone else saved the document since it was read. Receives what this
   *  editor wanted to write and what is stored now; returns the text to keep,
   *  or null to leave the document unsaved. */
  public resolveConflict?: (fileName: string, mine: string, theirs: string) => Promise<string | null>;
  /** The saved text differs from what the editor holds (a merge happened). */
  public onSavedContentReplaced?: (content: string) => void;

  constructor(private store: AppStore) {}

  get lastError(): unknown {
    return this._lastError;
  }

  /** The text this manager believes is on disk — what a sync target should get,
   *  so that remote and local copies stay byte-identical. */
  get savedContent(): string {
    return this._lastSavedContent;
  }

  private toDiskText(generated: string): string {
    if (!this.sourcePreserver) return generated;
    try {
      return this.sourcePreserver(this._lastSavedContent, generated);
    } catch {
      return generated;
    }
  }

  /** @param normalized the editor's serialization of `content`, when the caller
   *  already has it. Callers that load a document into the editor first should
   *  follow up with {@link setNormalizedBaseline}. */
  setBaseContent(content: string, normalized?: string): void {
    this._lastSavedContent = content;
    this._baseline = normalized ?? content;
  }

  /** Record how the editor serializes the document it currently holds, so that
   *  serialization alone no longer reads as an edit. */
  setNormalizedBaseline(normalized: string): void {
    this._baseline = normalized;
  }

  hasRealChanges(currentContent: string): boolean {
    return currentContent !== this._baseline && currentContent !== this._lastSavedContent;
  }

  async openFolder(): Promise<FileTreeNode | null> {
    this._lastError = null;
    try {
      const dir = await open({
        multiple: false,
        directory: true,
        // On macOS, press Cmd+Shift+. in the dialog to show hidden files
      });
      if (!dir) return null;
      this._openFolderPath = dir as string;
      this._openFolderName = this.getBaseName(dir as string);
      const tree = await this.readDirectory(this._openFolderPath, this._openFolderName);
      this._lastFolderTree = tree;
      return tree;
    } catch (err) {
      this._lastError = err;
      return null;
    }
  }

  async openFolderByPath(dirPath: string): Promise<FileTreeNode | null> {
    this._lastError = null;
    try {
      this._openFolderPath = dirPath;
      this._openFolderName = this.getBaseName(dirPath);
      const tree = await this.readDirectory(this._openFolderPath, this._openFolderName);
      this._lastFolderTree = tree;
      return tree;
    } catch (err) {
      this._lastError = err;
      return null;
    }
  }

  async refreshFolder(): Promise<FileTreeNode | null> {
    if (!this._openFolderPath || !this._openFolderName) return null;
    this._lastError = null;
    try {
      const tree = await this.readDirectory(this._openFolderPath, this._openFolderName);
      this._lastFolderTree = tree;
      return tree;
    } catch (err) {
      this._lastError = err;
      return null;
    }
  }

  async refreshFolderTopLevel(): Promise<FileTreeNode | null> {
    if (!this._openFolderPath || !this._openFolderName) return null;
    this._lastError = null;
    try {
      const tree = await this.readDirectoryTopLevel(this._openFolderPath, this._openFolderName);
      const merged = this.mergeExistingSubtrees(tree, this._lastFolderTree);
      this._lastFolderTree = merged;
      return merged;
    } catch (err) {
      this._lastError = err;
      return null;
    }
  }

  private async readDirectoryTopLevel(dirPath: string, name: string): Promise<FileTreeNode> {
    const children: FileTreeNode[] = [];
    const existingDirectoryPaths = new Set<string>();

    try {
      const entries = await storageFor(dirPath).list(dirPath);
      for (const entry of entries) {
        const entryPath = entry.path;
        if (entry.isDir) {
          existingDirectoryPaths.add(entryPath);
        } else if (isMarkdownName(entry.name)) {
          children.push({
            name: entry.name,
            path: entryPath,
            isDir: false,
          });
        }
      }
    } catch {
      // Permission denied or read error
    }

    for (const child of this._lastFolderTree?.children ?? []) {
      if (child.isDir && existingDirectoryPaths.has(child.path)) children.push(child);
    }

    return { name, path: dirPath, isDir: true, children: this.sortNodes(children) };
  }

  get hasFolderOpen(): boolean {
    return this._openFolderPath !== null;
  }

  private async readDirectory(dirPath: string, name: string): Promise<FileTreeNode> {
    const children: FileTreeNode[] = [];

    try {
      const entries = await storageFor(dirPath).list(dirPath);
      for (const entry of entries) {
        const entryPath = entry.path;
        if (entry.isDir) {
          try {
            const child = await this.readDirectory(entryPath, entry.name);
            // Only include directories that contain md files (directly or nested)
            if (child.children && child.children.length > 0) {
              children.push(child);
            }
          } catch {
            // Skip directories we can't read (permission denied on macOS hidden dirs, etc.)
          }
        } else if (isMarkdownName(entry.name)) {
          children.push({
            name: entry.name,
            path: entryPath,
            isDir: false,
          });
        }
      }
    } catch {
      // Permission denied or read error
    }

    return { name, path: dirPath, isDir: true, children: this.sortNodes(children) };
  }

  private sortNodes(nodes: FileTreeNode[]): FileTreeNode[] {
    return nodes.sort((a, b) => {
      if (a.isDir !== b.isDir) return a.isDir ? -1 : 1;
      return a.name.localeCompare(b.name);
    });
  }

  private mergeExistingSubtrees(next: FileTreeNode, previous: FileTreeNode | null): FileTreeNode {
    if (!previous?.children || !next.children) return next;

    const previousChildren = new Map(previous.children.map((child) => [child.path, child]));
    const children = next.children.map((child) => {
      if (!child.isDir) return child;
      const previousChild = previousChildren.get(child.path);
      if (!previousChild?.children) return child;
      return {
        ...child,
        children: previousChild.children,
      };
    });

    return { ...next, children };
  }

  /** Run the open dialog without loading anything. Callers need the path up
   *  front so they can check whether another window already owns the document
   *  before this one commits to it. */
  async pickOpenPath(): Promise<string | null> {
    try {
      const selected = await open({
        multiple: false,
        directory: false,
        filters: [
          { name: 'Markdown', extensions: ['md', 'markdown'] },
        ],
      });
      return (selected as string | null) || null;
    } catch {
      return null;
    }
  }

  /** Counterpart of {@link pickOpenPath} for "Save As". */
  async pickSavePath(): Promise<string | null> {
    try {
      const filePath = this.store.get('currentFilePath');
      const path = await save({
        defaultPath: filePath || 'untitled.md',
        filters: [
          { name: 'Markdown', extensions: ['md'] },
        ],
      });
      return path || null;
    } catch {
      return null;
    }
  }

  /** Callers pick the path themselves via {@link pickOpenPath} so they can check
   *  ownership before committing to it.
   *  @returns the file's content, or null when it could not be read. */
  async openFile(path: string): Promise<string | null> {
    this._lastError = null;
    try {
      const { text: content, version } = await readText(storageFor(path), path);
      // Adopt the path only once the read succeeded. On failure the editor keeps
      // showing the previous document, and repointing `currentFilePath` would
      // make the next save overwrite the target with that stale content.
      this.setCurrentPath(path);
      this.setBaseContent(content);
      this.store.set('hasUnsavedChanges', false);
      this._version = version;
      return content;
    } catch (err) {
      // Swallowing this used to render a permission error as an empty document
      // with no hint that anything went wrong.
      this._lastError = err;
      return null;
    }
  }

  async saveFile(content: string): Promise<boolean> {
    // An auto-save firing while a conflict prompt is open must not open a
    // second one, nor write behind its back.
    if (this.saveInFlight) return this.saveInFlight;
    this.saveInFlight = this.doSave(content).finally(() => {
      this.saveInFlight = null;
    });
    return this.saveInFlight;
  }

  private async doSave(content: string): Promise<boolean> {
    const filePath = this.store.get('currentFilePath');
    if (!filePath) {
      return this.saveAs(content);
    }
    this._lastError = null;
    const text = this.toDiskText(content);
    // Nothing to write means nothing to write: skipping keeps the file's mtime
    // (and any sync tooling watching it) untouched.
    if (text === this._lastSavedContent) {
      this.setBaseContent(text, content);
      this.store.set('hasUnsavedChanges', false);
      return true;
    }
    const storage = storageFor(filePath);
    try {
      this._version = await writeText(storage, filePath, text, { ifVersion: this._version });
      this.setBaseContent(text, content);
      this.store.set('hasUnsavedChanges', false);
      return true;
    } catch (err) {
      if (!(err instanceof VersionConflictError)) {
        this._lastError = err;
        return false;
      }
    }
    try {
      const theirs = await readText(storage, filePath);
      const merged = await this.resolveConflict?.(baseName(filePath), text, theirs.text);
      if (merged == null) return false;
      this._version = await writeText(storage, filePath, merged, { ifVersion: theirs.version });
      this.setBaseContent(merged);
      this.onSavedContentReplaced?.(merged);
      this.store.set('hasUnsavedChanges', false);
      return true;
    } catch (err) {
      this._lastError = err;
      return false;
    }
  }

  async saveAs(content: string, targetPath?: string): Promise<boolean> {
    try {
      const path = targetPath ?? await this.pickSavePath();
      if (!path) return false;
      // Resolved before the path switches, so the comparison still runs against
      // the document this text came from rather than the new destination.
      const text = this.toDiskText(content);
      this._version = await writeText(storageFor(path), path, text);
      this.setCurrentPath(path);
      this.setBaseContent(text, content);
      this.store.set('hasUnsavedChanges', false);
      return true;
    } catch (err) {
      this._lastError = err;
      return false;
    }
  }

  newFile(): void {
    this.setCurrentPath(null);
    this.setBaseContent('');
    this._version = null;
    this.store.set('hasUnsavedChanges', false);
  }

  setAutoSaveConfig(config: AutoSaveConfig): void {
    this.autoSaveConfig = config;
    // A write queued under the old settings must not slip through after the
    // user just turned auto-save off.
    if (!config.enabled) this.cancelAutoSave();
  }

  cancelAutoSave(): void {
    if (this.autoSaveTimer) {
      clearTimeout(this.autoSaveTimer);
      this.autoSaveTimer = null;
    }
  }

  scheduleAutoSave(content: string): void {
    this.cancelAutoSave();
    if (!this.autoSaveConfig.enabled) return;
    this.autoSaveTimer = setTimeout(async () => {
      if (this.store.get('currentFilePath') && this.store.get('hasUnsavedChanges')) {
        const success = await this.saveFile(content);
        if (success) {
          this.onAutoSave?.();
        }
      }
    }, this.autoSaveConfig.delaySeconds * 1000);
  }

  async createFile(dirPath: string, name: string): Promise<string | null> {
    try {
      if (!isMarkdownName(name)) name += '.md';
      const filePath = joinPath(dirPath, name);
      await writeText(storageFor(filePath), filePath, '');
      return filePath;
    } catch {
      return null;
    }
  }

  async deleteFile(path: string): Promise<boolean> {
    try {
      await storageFor(path).delete(path);
      return true;
    } catch {
      return false;
    }
  }

  /** The stored copy's version, or null when it cannot be read. */
  private async storedVersion(path: string): Promise<string | null> {
    const info = await storageFor(path).stat(path);
    return info?.version ?? null;
  }

  async checkExternalChange(): Promise<boolean> {
    const filePath = this.store.get('currentFilePath');
    if (!filePath || this._version === null) return false;
    const current = await this.storedVersion(filePath);
    return current !== null && current !== this._version;
  }

  /** The stored text, without touching the editor's notion of what is saved. */
  async readStored(): Promise<{ text: string; version: string | null } | null> {
    const filePath = this.store.get('currentFilePath');
    if (!filePath) return null;
    try {
      return await readText(storageFor(filePath), filePath);
    } catch {
      return null;
    }
  }

  async reloadFile(): Promise<string | null> {
    const stored = await this.readStored();
    if (!stored) return null;
    this._version = stored.version;
    this.setBaseContent(stored.text);
    this.store.set('hasUnsavedChanges', false);
    return stored.text;
  }

  /** Accept `version` as the one this editor's content is based on — after a
   *  merge with an external edit, the merged text supersedes it. */
  adoptVersion(version: string | null): void {
    this._version = version;
  }

  async dismissExternalChange(): Promise<void> {
    const filePath = this.store.get('currentFilePath');
    if (!filePath) return;
    this._version = await this.storedVersion(filePath) ?? this._version;
  }

  /** Point the open document at its new location after a move or rename. */
  relocate(path: string): void {
    this.setCurrentPath(path);
  }

  private getBaseName(path: string): string {
    const parts = path.replace(/\\/g, '/').split('/');
    return parts[parts.length - 1] || path;
  }

  private setCurrentPath(path: string | null): void {
    this.store.set('currentFilePath', path);
  }
}
