import { baseName, dirOf } from '../storage/paths';
import { encodeText, ReadOnlyStorageError, type Storage, type StorageEntry } from '../storage/types';
import type { IndexSnapshot } from './doc-index';

/** Serves a remote workspace from its offline cache: everything readable that
 *  was indexed, nothing writable. */
export class CachedStorage implements Storage {
  readonly kind = 'webdav' as const;
  readonly readOnly = true;
  private texts = new Map<string, { text: string; version: string | null }>();
  private entries = new Map<string, StorageEntry>();

  constructor(snapshot: IndexSnapshot, private readonly display: (path: string) => string) {
    for (const doc of snapshot.docs) this.texts.set(doc.path, doc);
    for (const file of snapshot.files) {
      this.entries.set(file.path, { ...file, size: 0, mtime: 0, version: this.texts.get(file.path)?.version ?? null });
    }
  }

  async list(dir: string): Promise<StorageEntry[]> {
    const base = dir.replace(/\/+$/, '');
    return [...this.entries.values()].filter((e) => dirOf(e.path) === base);
  }

  async read(path: string) {
    const doc = this.texts.get(path);
    if (!doc) throw new Error(`not-cached: ${path}`);
    return { data: encodeText(doc.text), version: doc.version };
  }

  async write(path: string): Promise<string | null> {
    throw new ReadOnlyStorageError(path);
  }

  async stat(path: string): Promise<StorageEntry | null> {
    return this.entries.get(path) ?? (this.texts.has(path)
      ? { path, name: baseName(path), isDir: false, size: 0, mtime: 0, version: this.texts.get(path)!.version }
      : null);
  }

  async delete(path: string): Promise<void> {
    throw new ReadOnlyStorageError(path);
  }

  async move(from: string): Promise<void> {
    throw new ReadOnlyStorageError(from);
  }

  async mkdir(path: string): Promise<void> {
    throw new ReadOnlyStorageError(path);
  }

  displayUrl(path: string): string {
    return this.display(path);
  }
}
