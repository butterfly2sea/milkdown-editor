import { LocalFsStorage } from './local-fs';
import { isRemotePath, rootPrefix } from './paths';
import type { Storage } from './types';

export const localFs = new LocalFsStorage();

const remotes = new Map<string, Storage>();

/** @param prefix the `mdws://<id>` root every path of that storage starts with. */
export function registerStorage(prefix: string, storage: Storage): void {
  remotes.set(prefix, storage);
}

export function unregisterStorage(prefix: string): void {
  remotes.delete(prefix);
}

/** The backend that owns `path`. Remote paths whose workspace is not open
 *  have no backend, and asking for one is a programming error. */
export function storageFor(path: string): Storage {
  if (!isRemotePath(path)) return localFs;
  const storage = remotes.get(rootPrefix(path));
  if (!storage) throw new Error(`storage-not-open: ${rootPrefix(path)}`);
  return storage;
}

export function hasStorageFor(path: string): boolean {
  return !isRemotePath(path) || remotes.has(rootPrefix(path));
}
