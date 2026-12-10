import { convertFileSrc } from '@tauri-apps/api/core';
import { isWeb } from '../platform';
import { PreconditionFailedError, type RemoteFileInfo, type WebDAVClient } from '../sync/webdav-client';
import { ReadOnlyStorageError, VersionConflictError, type Storage, type StorageEntry, type WriteOptions } from './types';

/** Short, stable id for a server + account, so a remote document keeps the
 *  same identity (`mdws://<id>/…`) across sessions. Not a security measure. */
export function remoteStorageId(serverUrl: string, username: string): string {
  let hash = 0x811c9dc5;
  for (const ch of `${serverUrl.replace(/\/+$/, '')}\n${username}`) {
    hash ^= ch.codePointAt(0) ?? 0;
    hash = Math.imul(hash, 0x01000193) >>> 0;
  }
  return hash.toString(16).padStart(8, '0');
}

export const remotePrefix = (id: string): string => `mdws://${id}`;

/** Reads and writes the remote directly — there is no local mirror to keep in
 *  step. Saves carry `If-Match`, so a copy someone else changed is never
 *  silently overwritten. */
export class WebDavStorage implements Storage {
  readonly kind = 'webdav' as const;
  readonly readOnly = false;

  constructor(readonly prefix: string, readonly client: WebDAVClient) {}

  toRemote(path: string): string {
    return path.slice(this.prefix.length) || '/';
  }

  toPath(remotePath: string): string {
    return this.prefix + (remotePath.startsWith('/') ? remotePath : `/${remotePath}`);
  }

  private entry(info: RemoteFileInfo): StorageEntry {
    return {
      path: this.toPath(info.path),
      name: info.name,
      isDir: info.isDir,
      size: info.size,
      mtime: info.mtime,
      version: info.etag,
    };
  }

  async list(dir: string): Promise<StorageEntry[]> {
    return (await this.client.list(this.toRemote(dir))).map((info) => this.entry(info));
  }

  async read(path: string) {
    const { data, etag } = await this.client.getBytes(this.toRemote(path));
    return { data, version: etag };
  }

  async write(path: string, data: Uint8Array, options?: WriteOptions): Promise<string | null> {
    if (this.readOnly) throw new ReadOnlyStorageError(path);
    try {
      const etag = await this.client.putBytes(this.toRemote(path), data, options?.ifVersion);
      // Not every server returns the ETag on PUT; ask, so the next save can
      // still be made conditional.
      return etag ?? (await this.stat(path))?.version ?? null;
    } catch (err) {
      if (err instanceof PreconditionFailedError) throw new VersionConflictError(path);
      throw err;
    }
  }

  async stat(path: string): Promise<StorageEntry | null> {
    try {
      const [info] = await this.client.list(this.toRemote(path), '0');
      return info ? { ...this.entry(info), path } : null;
    } catch {
      return null;
    }
  }

  async delete(path: string): Promise<void> {
    await this.client.delete(this.toRemote(path));
  }

  async move(from: string, to: string): Promise<void> {
    await this.client.move(this.toRemote(from), this.toRemote(to));
  }

  async mkdir(path: string): Promise<void> {
    await this.client.mkdirs(this.toRemote(path));
  }

  /** An `<img>` or `<video>` cannot send auth. On the desktop the request goes
   *  through the app's `mdav` protocol, on the web through the service worker;
   *  both add the credentials and forward Range requests. */
  displayUrl(path: string): string {
    const url = this.client.urlFor(this.toRemote(path));
    return isWeb() ? url : convertFileSrc(url, 'mdav');
  }
}
