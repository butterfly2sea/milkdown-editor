// Remote (WebDAV) workspaces: credentials, connecting, the offline fallback
// and the "open remote workspace" dialog.

import { getSyncConfig } from '../sync/sync-config';
import { WebDAVClient } from '../sync/webdav-client';
import { showRemoteFolderPicker } from '../sync/remote-folder-picker';
import { getPassword, setPassword } from '../storage/credentials';
import { normalizePath } from '../storage/paths';
import { hasStorageFor, registerStorage } from '../storage/registry';
import { remotePrefix, remoteStorageId, WebDavStorage } from '../storage/webdav';
import { i18n } from '../i18n';
import { showForm } from '../ui/modal';
import { showPicker } from '../ui/picker';
import { toast } from '../ui/toast';
import { loadCache, saveCache } from './cache';
import { CachedStorage } from './cached-storage';
import { Workspace, type WorkspaceDescriptor } from './workspace';

export interface SavedServer { server: string; username: string }

const SERVERS_KEY = 'webdav-servers';
const live = new Map<string, WebDavStorage>();

const sameServer = (a: SavedServer, b: SavedServer) =>
  a.server.replace(/\/+$/, '') === b.server.replace(/\/+$/, '') && a.username === b.username;

export function savedServers(): SavedServer[] {
  let list: SavedServer[] = [];
  try {
    const parsed: unknown = JSON.parse(localStorage.getItem(SERVERS_KEY) ?? '[]');
    if (Array.isArray(parsed)) list = parsed.filter((s): s is SavedServer => typeof s?.server === 'string' && typeof s?.username === 'string');
  } catch {
    list = [];
  }
  const sync = getSyncConfig();
  if (sync?.serverUrl && !list.some((s) => sameServer(s, { server: sync.serverUrl, username: sync.username }))) {
    list.push({ server: sync.serverUrl, username: sync.username });
  }
  return list;
}

function rememberServer(server: SavedServer): void {
  const list = savedServers().filter((s) => !sameServer(s, server));
  list.unshift({ server: server.server.replace(/\/+$/, ''), username: server.username });
  localStorage.setItem(SERVERS_KEY, JSON.stringify(list));
}

async function promptPassword(server: string, username: string): Promise<string | null> {
  const values = await showForm({
    title: i18n.t.webdavPasswordPrompt.replace('{user}', username).replace('{server}', server),
    fields: [{ name: 'password', label: i18n.t.webdavPassword, type: 'password' }],
  });
  if (!values?.password) return null;
  if (!(await setPassword(server, username, values.password))) toast(i18n.t.keychainUnavailable, 'warn');
  return values.password;
}

async function connect(server: string, username: string, password: string): Promise<WebDavStorage> {
  const client = new WebDAVClient();
  client.configure(server, username, password);
  const storage = new WebDavStorage(remotePrefix(remoteStorageId(server, username)), client);
  live.set(storage.prefix, storage);
  if ('__TAURI_INTERNALS__' in window) {
    const { invoke } = await import('@tauri-apps/api/core');
    await invoke('webdav_register', { baseUrl: client.serverUrl, username, password }).catch((err) => {
      console.warn('[workspace] media proxy registration failed:', err);
    });
  }
  return storage;
}

/** A connected storage for `server` + `username`, asking for the password
 *  when the credential store has none (or the stored one is rejected). */
async function connectWithPrompt(server: string, username: string): Promise<WebDavStorage | null> {
  let password = await getPassword(server, username) ?? await promptPassword(server, username);
  for (let attempt = 0; password !== null && attempt < 2; attempt++) {
    const storage = await connect(server, username, password);
    const probe = await storage.client.testConnection();
    if (probe.ok || !/\b401\b/.test(probe.error ?? '')) return storage;
    toast(i18n.t.webdavAuthFailed, 'error');
    password = await promptPassword(server, username);
  }
  return null;
}

/** Turn a descriptor into an open workspace. Starts from the cached index when
 *  there is one, so the tree shows at once; falls back to the cache, read-only,
 *  when the server cannot be reached. */
export async function prepareRemote(descriptor: WorkspaceDescriptor): Promise<Workspace | null> {
  const { server, username } = descriptor;
  if (!server || !username) throw new Error('workspace-descriptor-incomplete');
  const storage = await connectWithPrompt(server, username);
  if (!storage) return null;

  const rootPath = storage.toPath(normalizePath(`/${descriptor.root}`));
  const workspace = new Workspace(descriptor, rootPath);
  const cached = await loadCache(rootPath);
  registerStorage(storage.prefix, storage);

  let saveTimer: ReturnType<typeof setTimeout> | null = null;
  workspace.index.onChange(() => {
    if (workspace.offline) return;
    if (saveTimer) clearTimeout(saveTimer);
    saveTimer = setTimeout(() => {
      saveCache(rootPath, workspace.index.snapshot()).catch((err) => console.warn('[workspace] cache save failed:', err));
    }, 2000);
  });

  try {
    const root = await storage.stat(rootPath);
    if (!root?.isDir) throw new Error(`remote-root-missing: ${descriptor.root}`);
  } catch (err) {
    if (!cached) throw err;
    registerStorage(storage.prefix, new CachedStorage(cached, (p) => storage.displayUrl(p)));
    workspace.offline = true;
    workspace.index.load(cached);
    toast(i18n.t.workspaceOffline, 'warn');
    return workspace;
  }

  if (cached) {
    workspace.index.load(cached);
    void workspace.index.refresh().catch((err) => console.warn('[workspace] refresh failed:', err));
  } else {
    await workspace.index.refresh();
  }
  return workspace;
}

/** A workspace opened from its cache switches to the live server as soon as
 *  that answers again. */
export async function reconnect(workspace: Workspace): Promise<void> {
  if (!workspace.offline) return;
  const prefix = workspace.rootPath.match(/^mdws:\/\/[^/]+/)?.[0];
  const storage = prefix ? live.get(prefix) : undefined;
  if (!storage) return;
  const root = await storage.stat(workspace.rootPath);
  if (!root?.isDir) return;
  registerStorage(storage.prefix, storage);
  workspace.offline = false;
  toast(i18n.t.workspaceReconnected, 'info');
}

/** The "open remote workspace" dialog: pick or add a server, then a folder. */
export async function chooseRemoteWorkspace(): Promise<WorkspaceDescriptor | null> {
  const NEW = '\u0000new';
  const servers = savedServers();
  let choice: SavedServer | typeof NEW | null = servers.length
    ? await showPicker<SavedServer | typeof NEW>({
      placeholder: i18n.t.remoteWorkspaceChooseServer,
      items: (q) => [
        ...servers
          .filter((s) => `${s.username}@${s.server}`.toLowerCase().includes(q.toLowerCase()))
          .map((s) => ({ label: s.server, detail: s.username, icon: '🌐', value: s as SavedServer | typeof NEW })),
        { label: i18n.t.remoteWorkspaceNewServer, icon: '＋', value: NEW },
      ],
    })
    : NEW;
  if (choice === null) return null;

  if (choice === NEW) {
    const values = await showForm({
      title: i18n.t.remoteWorkspaceNewServer,
      fields: [
        { name: 'server', label: i18n.t.webdavServerUrl, placeholder: 'https://dav.example.com/dav' },
        { name: 'username', label: i18n.t.webdavUsername },
        { name: 'password', label: i18n.t.webdavPassword, type: 'password' },
      ],
      validate: (v) => (/^https?:\/\/\S+$/.test(v.server.trim()) && v.username ? null : i18n.t.remoteWorkspaceInvalidServer),
    });
    if (!values) return null;
    choice = { server: values.server.trim().replace(/\/+$/, ''), username: values.username };
    if (values.password && !(await setPassword(choice.server, choice.username, values.password))) {
      toast(i18n.t.keychainUnavailable, 'warn');
    }
  }

  const storage = await connectWithPrompt(choice.server, choice.username);
  if (!storage) return null;
  rememberServer(choice);
  const root = await showRemoteFolderPicker(storage.client, '/', i18n.t.remoteWorkspaceChooseFolder);
  if (!root) return null;
  return { version: 1, backend: 'webdav', server: choice.server, username: choice.username, root };
}

/** Any folder outside the open workspace: one on the local disk, or one on a
 *  saved WebDAV server. Used as a copy/move destination.
 *  @returns the folder as a storage path, or null when cancelled. */
export async function chooseForeignFolder(): Promise<string | null> {
  const LOCAL = '\u0000local';
  const choice = await showPicker<SavedServer | typeof LOCAL>({
    placeholder: i18n.t.treeOtherLocation,
    items: () => [
      { label: i18n.t.treeChooseLocalFolder, icon: '📁', value: LOCAL as SavedServer | typeof LOCAL },
      ...savedServers().map((s) => ({ label: s.server, detail: s.username, icon: '🌐', value: s as SavedServer | typeof LOCAL })),
    ],
  });
  if (choice === null) return null;
  if (choice === LOCAL) {
    const { open } = await import('@tauri-apps/plugin-dialog');
    const dir = await open({ multiple: false, directory: true });
    return typeof dir === 'string' ? normalizePath(dir) : null;
  }
  const storage = await connectWithPrompt(choice.server, choice.username);
  if (!storage) return null;
  if (!hasStorageFor(`${storage.prefix}/`)) registerStorage(storage.prefix, storage);
  const folder = await showRemoteFolderPicker(storage.client, '/', i18n.t.remoteWorkspaceChooseFolder);
  return folder ? storage.toPath(normalizePath(`/${folder}`)) : null;
}
