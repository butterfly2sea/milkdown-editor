// WebDAV passwords, keyed by server + username, kept in the OS credential
// store. When that store is unavailable (no Secret Service on a bare Linux
// session, or running outside Tauri) the password falls back to localStorage
// so the app keeps working, and the caller is told so it can warn.

const FALLBACK_KEY = 'webdav-passwords';

/** One credential-store read per account per run. On macOS every keychain
 *  access by an app the item's ACL does not yet trust asks for the login
 *  password, so repeated reads (startup, settings, each workspace open) used to
 *  mean repeated prompts. */
const cache = new Map<string, Promise<string | null>>();

const account = (server: string, username: string): string =>
  `${username}@${server.replace(/\/+$/, '')}`;

const inTauri = (): boolean => '__TAURI_INTERNALS__' in window;

function readFallback(): Record<string, string> {
  try {
    const parsed: unknown = JSON.parse(localStorage.getItem(FALLBACK_KEY) ?? '{}');
    return parsed && typeof parsed === 'object' ? parsed as Record<string, string> : {};
  } catch {
    return {};
  }
}

function writeFallback(map: Record<string, string>): void {
  if (Object.keys(map).length) localStorage.setItem(FALLBACK_KEY, JSON.stringify(map));
  else localStorage.removeItem(FALLBACK_KEY);
}

export function getPassword(server: string, username: string): Promise<string | null> {
  const key = account(server, username);
  let pending = cache.get(key);
  if (!pending) {
    pending = readPassword(key);
    cache.set(key, pending);
  }
  return pending;
}

async function readPassword(key: string): Promise<string | null> {
  if (inTauri()) {
    try {
      const { invoke } = await import('@tauri-apps/api/core');
      const stored = await invoke<string | null>('secret_get', { account: key });
      if (stored !== null) return stored;
    } catch (err) {
      console.warn('[credentials] keychain read failed:', err);
    }
  }
  return readFallback()[key] ?? null;
}

/** @returns false when the password could only be kept in localStorage. */
export async function setPassword(server: string, username: string, password: string): Promise<boolean> {
  const key = account(server, username);
  const fallback = readFallback();
  // Writing an unchanged password back would cost another keychain prompt.
  const known = cache.has(key) ? await cache.get(key) : undefined;
  if (known === password) return !(key in fallback);
  cache.set(key, Promise.resolve(password));
  if (inTauri()) {
    try {
      const { invoke } = await import('@tauri-apps/api/core');
      await invoke('secret_set', { account: key, password });
      if (key in fallback) {
        delete fallback[key];
        writeFallback(fallback);
      }
      return true;
    } catch (err) {
      console.warn('[credentials] keychain write failed, keeping it locally:', err);
    }
  }
  fallback[key] = password;
  writeFallback(fallback);
  return false;
}
