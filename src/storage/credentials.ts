// WebDAV passwords, keyed by server + username, kept in the OS credential
// store. When that store is unavailable (no Secret Service on a bare Linux
// session, or running outside Tauri) the password falls back to localStorage
// so the app keeps working, and the caller is told so it can warn.

const FALLBACK_KEY = 'webdav-passwords';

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

export async function getPassword(server: string, username: string): Promise<string | null> {
  const key = account(server, username);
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
