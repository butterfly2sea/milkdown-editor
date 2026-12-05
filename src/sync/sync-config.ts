import { getPassword, setPassword } from '../storage/credentials';

export interface SyncConfig {
  serverUrl: string;
  username: string;
  /** Only ever non-empty in configs saved by older versions; the password
   *  itself lives in the credential store. */
  password: string;
  remotePath: string;
  syncIntervalMinutes: number;
  enabled: boolean;
}

export interface SyncMapping {
  localPath: string;
  remotePath: string;
}

const CONFIG_KEY = 'webdav-sync-config';
const MAPPINGS_KEY = 'webdav-sync-mappings';

export function getSyncConfig(): SyncConfig | null {
  const saved = localStorage.getItem(CONFIG_KEY);
  if (!saved) return null;
  try { return JSON.parse(saved); } catch { return null; }
}

/** @returns false when the password could not go to the OS credential store. */
export async function saveSyncConfig(config: SyncConfig): Promise<boolean> {
  let secure = true;
  // An empty field means "unchanged": the settings dialog may be saved before
  // the stored password has finished loading into it.
  if (config.serverUrl && config.username && config.password) {
    secure = await setPassword(config.serverUrl, config.username, config.password);
  }
  localStorage.setItem(CONFIG_KEY, JSON.stringify({ ...config, password: '' }));
  return secure;
}

/** The password for the sync server, moving one left in localStorage by an
 *  older version into the credential store on the way. */
export async function loadSyncPassword(config: SyncConfig): Promise<string> {
  if (config.password) {
    await saveSyncConfig(config);
    return config.password;
  }
  return (await getPassword(config.serverUrl, config.username)) ?? '';
}

export function clearSyncConfig(): void {
  localStorage.removeItem(CONFIG_KEY);
}

export function getSyncMappings(): SyncMapping[] {
  const saved = localStorage.getItem(MAPPINGS_KEY);
  if (!saved) return [];
  try { return JSON.parse(saved); } catch { return []; }
}

export function saveSyncMappings(mappings: SyncMapping[]): void {
  localStorage.setItem(MAPPINGS_KEY, JSON.stringify(mappings));
}

export function addSyncMapping(localPath: string, remotePath: string): void {
  const mappings = getSyncMappings();
  if (!mappings.some(m => m.localPath === localPath)) {
    mappings.push({ localPath, remotePath });
    saveSyncMappings(mappings);
  }
}

export function removeSyncMapping(localPath: string): void {
  const mappings = getSyncMappings().filter(m => m.localPath !== localPath);
  saveSyncMappings(mappings);
}

export function isSynced(localPath: string): boolean {
  return getSyncMappings().some(m => m.localPath === localPath);
}

export function getSyncMapping(localPath: string): SyncMapping | undefined {
  return getSyncMappings().find(m => m.localPath === localPath);
}

export async function contentHash(content: string): Promise<string> {
  const data = new TextEncoder().encode(content);
  const buf = await crypto.subtle.digest('SHA-256', data);
  return Array.from(new Uint8Array(buf))
    .map((b) => b.toString(16).padStart(2, '0'))
    .join('');
}
