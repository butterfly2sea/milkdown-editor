import type { AppDataStore, Platform, PlatformHttp, SecretStore } from './types';

const http: PlatformHttp = {
  async fetch(url, init) {
    const { fetch } = await import('@tauri-apps/plugin-http');
    return fetch(url, {
      ...init,
      connectTimeout: 10000,
      danger: { acceptInvalidCerts: true, acceptInvalidHostnames: true },
    });
  },
};

async function invoke<T>(command: string, args: Record<string, unknown>): Promise<T> {
  const { invoke: tauriInvoke } = await import('@tauri-apps/api/core');
  return tauriInvoke<T>(command, args);
}

// Older versions kept passwords in localStorage; it is also where a password
// goes when the credential file cannot be written.
const FALLBACK_KEY = 'webdav-passwords';

type Fallback = Record<string, string>;

function readFallback(): Fallback {
  try {
    const parsed: unknown = JSON.parse(localStorage.getItem(FALLBACK_KEY) ?? '{}');
    return parsed && typeof parsed === 'object' ? parsed as Fallback : {};
  } catch {
    return {};
  }
}

function writeFallback(map: Fallback): void {
  if (Object.keys(map).length) localStorage.setItem(FALLBACK_KEY, JSON.stringify(map));
  else localStorage.removeItem(FALLBACK_KEY);
}

/** The Rust side's owner-only `credentials.json` in the app data directory. */
const secrets: SecretStore = {
  async get(account) {
    try {
      const stored = await invoke<string | null>('credential_get', { account });
      if (stored !== null) return stored;
    } catch (err) {
      console.warn('[credentials] read failed:', err);
    }
    const legacy = readFallback()[account] ?? null;
    if (legacy !== null) void secrets.set(account, legacy);
    return legacy;
  },
  async set(account, secret) {
    const fallback = readFallback();
    try {
      await invoke('credential_set', { account, password: secret });
      if (account in fallback) {
        delete fallback[account];
        writeFallback(fallback);
      }
      return true;
    } catch (err) {
      console.warn('[credentials] write failed, keeping it locally:', err);
    }
    fallback[account] = secret;
    writeFallback(fallback);
    return false;
  },
};

const appData: AppDataStore = {
  async readText(path) {
    try {
      const { BaseDirectory, readTextFile } = await import('@tauri-apps/plugin-fs');
      return await readTextFile(path, { baseDir: BaseDirectory.AppData });
    } catch {
      return null;
    }
  },
  async writeText(path, text) {
    const { BaseDirectory, mkdir, writeTextFile } = await import('@tauri-apps/plugin-fs');
    const dir = path.slice(0, path.lastIndexOf('/'));
    if (dir) await mkdir(dir, { baseDir: BaseDirectory.AppData, recursive: true });
    await writeTextFile(path, text, { baseDir: BaseDirectory.AppData });
  },
};

export const tauriPlatform: Platform = {
  kind: 'desktop',
  localFiles: true,
  http,
  secrets,
  appData,
};
