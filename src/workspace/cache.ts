// Remote workspaces keep their Markdown text and index in the app data
// directory (`cache/<hash>/index.json`), so they open instantly and stay
// readable offline. Nothing here is the source of truth: deleting the cache
// loses nothing.

import type { IndexSnapshot } from './doc-index';

const CACHE_VERSION = 1;

interface CacheFile extends IndexSnapshot {
  cacheVersion: number;
  savedAt: number;
}

function hashKey(key: string): string {
  let h1 = 0x811c9dc5;
  let h2 = 0x01000193;
  for (const ch of key) {
    const code = ch.codePointAt(0) ?? 0;
    h1 = Math.imul(h1 ^ code, 0x01000193) >>> 0;
    h2 = Math.imul(h2 ^ code, 0x5bd1e995) >>> 0;
  }
  return h1.toString(16).padStart(8, '0') + h2.toString(16).padStart(8, '0');
}

const cacheDir = (key: string) => `cache/${hashKey(key)}`;

export async function saveCache(key: string, snapshot: IndexSnapshot): Promise<void> {
  const { BaseDirectory, mkdir, writeTextFile } = await import('@tauri-apps/plugin-fs');
  const dir = cacheDir(key);
  await mkdir(dir, { baseDir: BaseDirectory.AppData, recursive: true });
  const file: CacheFile = { ...snapshot, cacheVersion: CACHE_VERSION, savedAt: Date.now() };
  await writeTextFile(`${dir}/index.json`, JSON.stringify(file), { baseDir: BaseDirectory.AppData });
}

export async function loadCache(key: string): Promise<IndexSnapshot | null> {
  try {
    const { BaseDirectory, readTextFile } = await import('@tauri-apps/plugin-fs');
    const text = await readTextFile(`${cacheDir(key)}/index.json`, { baseDir: BaseDirectory.AppData });
    const parsed = JSON.parse(text) as Partial<CacheFile>;
    if (parsed.cacheVersion !== CACHE_VERSION || !Array.isArray(parsed.files) || !Array.isArray(parsed.docs)) {
      return null;
    }
    return { files: parsed.files, docs: parsed.docs };
  } catch {
    return null;
  }
}
