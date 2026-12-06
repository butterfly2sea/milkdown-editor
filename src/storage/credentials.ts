// WebDAV passwords, keyed by server + username, kept in the OS credential
// store. When that store is unavailable (no Secret Service on a bare Linux
// session, or running outside Tauri) the password falls back to localStorage
// so the app keeps working, and the caller is told so it can warn.
//
// All passwords share one credential-store item (a JSON map) that is read at
// most once per run. On macOS each keychain item the app reads can cost a
// login-password prompt — per item, and on every launch while the app's
// signature is not one the keychain can remember — so the number of items read
// is the number of prompts.

const FALLBACK_KEY = 'webdav-passwords';
const VAULT_ACCOUNT = 'webdav-passwords';

type Vault = Record<string, string>;

const account = (server: string, username: string): string =>
  `${username}@${server.replace(/\/+$/, '')}`;

const inTauri = (): boolean => '__TAURI_INTERNALS__' in window;

function readFallback(): Vault {
  try {
    const parsed: unknown = JSON.parse(localStorage.getItem(FALLBACK_KEY) ?? '{}');
    return parsed && typeof parsed === 'object' ? parsed as Vault : {};
  } catch {
    return {};
  }
}

function writeFallback(map: Vault): void {
  if (Object.keys(map).length) localStorage.setItem(FALLBACK_KEY, JSON.stringify(map));
  else localStorage.removeItem(FALLBACK_KEY);
}

async function invoke<T>(command: string, args: Record<string, unknown>): Promise<T> {
  const { invoke: tauriInvoke } = await import('@tauri-apps/api/core');
  return tauriInvoke<T>(command, args);
}

/** null when the credential store cannot be used at all. */
let vault: Promise<Vault | null> | null = null;

function loadVault(): Promise<Vault | null> {
  vault ??= (async () => {
    if (!inTauri()) return null;
    try {
      const raw = await invoke<string | null>('secret_get', { account: VAULT_ACCOUNT });
      if (!raw) return {};
      const parsed: unknown = JSON.parse(raw);
      return parsed && typeof parsed === 'object' ? parsed as Vault : {};
    } catch (err) {
      console.warn('[credentials] keychain read failed:', err);
      return null;
    }
  })();
  return vault;
}

let writes: Promise<unknown> = Promise.resolve();

/** Merge `patch` into the stored map. Writes run one after another on the
 *  latest map, so two accounts saved at once cannot drop each other. */
function updateVault(patch: Vault): Promise<boolean> {
  const done = writes.then(async () => {
    const next = { ...((await loadVault()) ?? {}), ...patch };
    try {
      await invoke('secret_set', { account: VAULT_ACCOUNT, password: JSON.stringify(next) });
      vault = Promise.resolve(next);
      return true;
    } catch (err) {
      console.warn('[credentials] keychain write failed:', err);
      return false;
    }
  });
  writes = done;
  return done;
}

/** Earlier versions kept one keychain item per account. Read it once and
 *  fold it into the shared item, so later runs only read that one. */
async function migrateLegacy(key: string): Promise<string | null> {
  try {
    const legacy = await invoke<string | null>('secret_get', { account: key });
    if (legacy === null) return null;
    await updateVault({ [key]: legacy });
    return legacy;
  } catch {
    return null;
  }
}

const pending = new Map<string, Promise<string | null>>();

export function getPassword(server: string, username: string): Promise<string | null> {
  const key = account(server, username);
  let result = pending.get(key);
  if (!result) {
    result = (async () => {
      const map = await loadVault();
      if (map && key in map) return map[key];
      if (map) {
        const legacy = await migrateLegacy(key);
        if (legacy !== null) return legacy;
      }
      return readFallback()[key] ?? null;
    })();
    pending.set(key, result);
  }
  return result;
}

/** @returns false when the password could only be kept in localStorage. */
export async function setPassword(server: string, username: string, password: string): Promise<boolean> {
  const key = account(server, username);
  pending.set(key, Promise.resolve(password));
  const fallback = readFallback();
  const map = await loadVault();
  if (map) {
    // Writing an unchanged password back would cost another keychain prompt.
    if (map[key] === password) return true;
    if (await updateVault({ [key]: password })) {
      if (key in fallback) {
        delete fallback[key];
        writeFallback(fallback);
      }
      return true;
    }
  }
  fallback[key] = password;
  writeFallback(fallback);
  return false;
}
