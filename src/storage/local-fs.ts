import { convertFileSrc, invoke } from '@tauri-apps/api/core';
import {
  mkdir,
  remove,
  rename,
  stat,
  writeFile,
} from '@tauri-apps/plugin-fs';
import { baseName, joinPath } from './paths';
import { ReadOnlyStorageError, VersionConflictError, type Storage, type StorageEntry, type WriteOptions } from './types';

const versionOf = (mtime: Date | null | undefined): string | null =>
  mtime ? String(mtime.getTime()) : null;

interface DirEntryInfo { name: string; isDir: boolean; size: number; mtime: number | null }

/** `local_read_file` puts the modification time in front of the bytes; this
 *  value stands for "unknown". */
const NO_MTIME = 0xffffffffffffffffn;

export class LocalFsStorage implements Storage {
  readonly kind = 'local' as const;
  readonly readOnly = false;

  // Both through the app's own commands, one round trip each: the plugin's
  // readDir has no modification times, so every refresh had to stat each
  // document again, and its readFile needs a second call for the version.
  async list(dir: string): Promise<StorageEntry[]> {
    const entries = await invoke<DirEntryInfo[]>('local_list_dir', { dir });
    return entries.map((entry) => ({
      path: joinPath(dir, entry.name),
      name: entry.name,
      isDir: entry.isDir,
      size: entry.size,
      mtime: entry.mtime ?? 0,
      version: entry.isDir || entry.mtime === null ? null : String(entry.mtime),
    }));
  }

  async read(path: string) {
    const buffer = await invoke<ArrayBuffer>('local_read_file', { path });
    const mtime = new DataView(buffer).getBigUint64(0, true);
    return {
      data: new Uint8Array(buffer, 8),
      version: mtime === NO_MTIME ? null : String(mtime),
    };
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
