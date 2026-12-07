// WebDAV passwords, keyed by server + username, kept by the Rust side in the
// app data directory (`credentials.json`, owner-only). Once entered, a
// password stays valid across launches without any system prompt. Outside
// Tauri, or if that file cannot be written, it falls back to localStorage so
// the app keeps working, and the caller is told so it can warn.

const FALLBACK_KEY = 'webdav-passwords';

type Store = Record<string, string>;

const account = (server: string, username: string): string =>
  `${username}@${server.replace(/\/+$/, '')}`;

const inTauri = (): boolean => '__TAURI_INTERNALS__' in window;

function readFallback(): Store {
  try {
    const parsed: unknown = JSON.parse(localStorage.getItem(FALLBACK_KEY) ?? '{}');
    return parsed && typeof parsed === 'object' ? parsed as Store : {};
  } catch {
    return {};
  }
}

function writeFallback(map: Store): void {
  if (Object.keys(map).length) localStorage.setItem(FALLBACK_KEY, JSON.stringify(map));
  else localStorage.removeItem(FALLBACK_KEY);
}

async function invoke<T>(command: string, args: Record<string, unknown>): Promise<T> {
  const { invoke: tauriInvoke } = await import('@tauri-apps/api/core');
  return tauriInvoke<T>(command, args);
}

const cache = new Map<string, Promise<string | null>>();

export function getPassword(server: string, username: string): Promise<string | null> {
  const key = account(server, username);
  let result = cache.get(key);
  if (!result) {
    result = (async () => {
      if (inTauri()) {
        try {
          const stored = await invoke<string | null>('credential_get', { account: key });
          if (stored !== null) return stored;
        } catch (err) {
          console.warn('[credentials] read failed:', err);
        }
      }
      // Passwords that older versions left in localStorage move into the
      // credential file the first time they are needed.
      const legacy = readFallback()[key] ?? null;
      if (legacy !== null && inTauri()) void setPassword(server, username, legacy);
      return legacy;
    })();
    cache.set(key, result);
  }
  return result;
}

/** @returns false when the password could only be kept in localStorage. */
export async function setPassword(server: string, username: string, password: string): Promise<boolean> {
  const key = account(server, username);
  cache.set(key, Promise.resolve(password));
  const fallback = readFallback();
  if (inTauri()) {
    try {
      await invoke('credential_set', { account: key, password });
      if (key in fallback) {
        delete fallback[key];
        writeFallback(fallback);
      }
      return true;
    } catch (err) {
      console.warn('[credentials] write failed, keeping it locally:', err);
    }
  }
  fallback[key] = password;
  writeFallback(fallback);
  return false;
}
