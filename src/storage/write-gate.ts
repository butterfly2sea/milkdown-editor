import { ReadOnlyStorageError, type Storage, type StorageEntry, type WriteOptions } from './types';

/** Reads pass straight through; writes are refused until `unlocked`. Lets the
 *  web build open a workspace read-only by default, so a stray tap on a phone
 *  never changes anything on the server. */
export class WriteGate implements Storage {
  unlocked = false;

  constructor(readonly inner: Storage) {}

  get kind(): Storage['kind'] {
    return this.inner.kind;
  }

  get readOnly(): boolean {
    return this.inner.readOnly || !this.unlocked;
  }

  private guard(path: string): void {
    if (!this.unlocked) throw new ReadOnlyStorageError(path);
  }

  list(dir: string): Promise<StorageEntry[]> {
    return this.inner.list(dir);
  }

  read(path: string) {
    return this.inner.read(path);
  }

  async write(path: string, data: Uint8Array, options?: WriteOptions): Promise<string | null> {
    this.guard(path);
    return this.inner.write(path, data, options);
  }

  stat(path: string): Promise<StorageEntry | null> {
    return this.inner.stat(path);
  }

  async delete(path: string): Promise<void> {
    this.guard(path);
    return this.inner.delete(path);
  }

  async move(from: string, to: string): Promise<void> {
    this.guard(from);
    return this.inner.move(from, to);
  }

  async mkdir(path: string): Promise<void> {
    this.guard(path);
    return this.inner.mkdir(path);
  }

  displayUrl(path: string): string {
    return this.inner.displayUrl(path);
  }
}
