import { convertFileSrc } from '@tauri-apps/api/core';
import {
  mkdir,
  readDir,
  readFile,
  remove,
  rename,
  stat,
  writeFile,
} from '@tauri-apps/plugin-fs';
import { baseName, joinPath } from './paths';
import { ReadOnlyStorageError, VersionConflictError, type Storage, type StorageEntry, type WriteOptions } from './types';

const versionOf = (mtime: Date | null | undefined): string | null =>
  mtime ? String(mtime.getTime()) : null;

export class LocalFsStorage implements Storage {
  readonly kind = 'local' as const;
  readonly readOnly = false;

  async list(dir: string): Promise<StorageEntry[]> {
    const entries = await readDir(dir);
    return entries.map((entry) => ({
      path: joinPath(dir, entry.name),
      name: entry.name,
      isDir: entry.isDirectory,
      size: 0,
      mtime: 0,
      version: null,
    }));
  }

  async read(path: string) {
    const data = await readFile(path);
    return { data, version: await this.version(path) };
  }

  async write(path: string, data: Uint8Array, options?: WriteOptions): Promise<string | null> {
    if (this.readOnly) throw new ReadOnlyStorageError(path);
    if (options?.ifVersion) {
      const current = await this.version(path);
      if (current !== null && current !== options.ifVersion) throw new VersionConflictError(path);
    }
    await writeFile(path, data);
    return this.version(path);
  }

  async stat(path: string): Promise<StorageEntry | null> {
    try {
      const info = await stat(path);
      return {
        path,
        name: baseName(path),
        isDir: info.isDirectory,
        size: info.size,
        mtime: info.mtime?.getTime() ?? 0,
        version: versionOf(info.mtime),
      };
    } catch {
      return null;
    }
  }

  async delete(path: string): Promise<void> {
    await remove(path, { recursive: true });
  }

  async move(from: string, to: string): Promise<void> {
    if (await this.stat(to)) throw new Error(`target-exists: ${to}`);
    await rename(from, to);
  }

  async mkdir(path: string): Promise<void> {
    await mkdir(path, { recursive: true });
  }

  displayUrl(path: string): string {
    return convertFileSrc(path);
  }

  private async version(path: string): Promise<string | null> {
    try {
      return versionOf((await stat(path)).mtime);
    } catch {
      return null;
    }
  }
}
