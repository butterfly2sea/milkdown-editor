// The one seam between the editor and wherever documents live. Search,
// backlinks, quick open and link rewriting talk to this interface plus the
// in-memory index, so each of them is written once for every backend.

export interface StorageEntry {
  path: string;
  name: string;
  isDir: boolean;
  size: number;
  mtime: number;
  /** Opaque token that changes whenever the content does: the ETag on WebDAV,
   *  the modification time locally. */
  version: string | null;
}

export interface ReadResult {
  data: Uint8Array;
  version: string | null;
}

export interface WriteOptions {
  /** Refuse the write when the stored version no longer matches. */
  ifVersion?: string | null;
}

export interface Storage {
  readonly kind: 'local' | 'webdav';
  /** Writes are refused, e.g. a remote workspace opened from its offline cache. */
  readonly readOnly: boolean;
  list(dir: string): Promise<StorageEntry[]>;
  read(path: string): Promise<ReadResult>;
  /** @returns the version of what was written, when the backend reports it. */
  write(path: string, data: Uint8Array, options?: WriteOptions): Promise<string | null>;
  stat(path: string): Promise<StorageEntry | null>;
  /** Removes a file, or a directory with everything in it. */
  delete(path: string): Promise<void>;
  move(from: string, to: string): Promise<void>;
  /** Creates the directory and any missing parents. */
  mkdir(path: string): Promise<void>;
  /** A URL the webview can load directly (images, video). */
  displayUrl(path: string): string;
}

/** The stored copy changed since it was read. */
export class VersionConflictError extends Error {
  constructor(public readonly path: string) {
    super(`version-conflict: ${path}`);
    this.name = 'VersionConflictError';
  }
}

export class ReadOnlyStorageError extends Error {
  constructor(public readonly path: string) {
    super(`read-only: ${path}`);
    this.name = 'ReadOnlyStorageError';
  }
}

const encoder = new TextEncoder();
const decoder = new TextDecoder();

export const encodeText = (text: string): Uint8Array => encoder.encode(text);
export const decodeText = (data: Uint8Array): string => decoder.decode(data);

export async function readText(storage: Storage, path: string): Promise<{ text: string; version: string | null }> {
  const { data, version } = await storage.read(path);
  return { text: decodeText(data), version };
}

export function writeText(storage: Storage, path: string, text: string, options?: WriteOptions): Promise<string | null> {
  return storage.write(path, encodeText(text), options);
}

export const isMarkdownName = (name: string): boolean => /\.(md|markdown)$/i.test(name);
