// Remote (WebDAV) workspaces: credentials, connecting, the offline fallback
// and the "open remote workspace" dialog.

import { getSyncConfig } from '../sync/sync-config';
import { isWeb } from '../platform';
import { setMediaAuth } from '../platform/service-worker';
import { WebDAVClient } from '../sync/webdav-client';
import { showRemoteFolderPicker } from '../sync/remote-folder-picker';
import { getPassword, setPassword } from '../storage/credentials';
import { promptPassword } from '../storage/credentials-prompt';
import { normalizePath } from '../storage/paths';
import { hasStorageFor, registerStorage } from '../storage/registry';
import { remotePrefix, remoteStorageId, WebDavStorage } from '../storage/webdav';
import { WriteGate } from '../storage/write-gate';
import type { Storage } from '../storage/types';
import { i18n } from '../i18n';
import { showForm } from '../ui/modal';
import { showPicker } from '../ui/picker';
import { toast } from '../ui/toast';
import { loadCache, saveCache } from './cache';
import type { IndexSnapshot } from './doc-index';
import { CachedStorage } from './cached-storage';
import { Workspace, type WorkspaceDescriptor } from './workspace';
import { listRecent, type RecentItem } from './recent';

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

async function connect(server: string, username: string, password: string): Promise<WebDavStorage> {
  const client = new WebDAVClient();
  client.configure(server, username, password);
  const storage = new WebDavStorage(remotePrefix(remoteStorageId(server, username)), client);
  live.set(storage.prefix, storage);
  if (isWeb() && password) setMediaAuth(`Basic ${btoa(`${username}:${password}`)}`);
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
async function connectWithPrompt(server: string, username: string, probePath = '/'): Promise<WebDavStorage | null> {
  let password = await getPassword(server, username) ?? await promptPassword(server, username);
  for (let attempt = 0; password !== null && attempt < 3; attempt++) {
    const storage = await connect(server, username, password);
    const probe = await storage.client.testConnection(probePath);
    // Anything but an auth refusal (offline, missing folder) is for the caller
    // to deal with; only a wrong or missing password is worth asking about.
    if (probe.ok || (probe.status !== 401 && probe.status !== 403)) return storage;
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
  const remoteRoot = normalizePath(`/${descriptor.root}`);

  // Offline with no password at hand (the web build keeps it per session):
  // asking for one could not be checked anyway, and the cache needs none.
  if (!navigator.onLine && (await getPassword(server, username)) === null) {
    const storage = await connect(server, username, '');
    const rootPath = storage.toPath(remoteRoot);
    const cached = await loadCache(rootPath);
    if (cached) return openFromCache(descriptor, rootPath, storage, cached);
  }

  const storage = await connectWithPrompt(server, username, remoteRoot);
  if (!storage) return null;

  const rootPath = storage.toPath(remoteRoot);
  const workspace = new Workspace(descriptor, rootPath);
  const cached = await loadCache(rootPath);
  registerStorage(storage.prefix, served(storage));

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
    return openFromCache(descriptor, rootPath, storage, cached, workspace);
  }

  if (cached) {
    workspace.index.load(cached);
    void workspace.index.refresh().catch((err) => console.warn('[workspace] refresh failed:', err));
  } else {
    // Show the tree as soon as it is listed; the documents keep downloading
    // behind it (a large workspace has to fetch every file the first time).
    const done = workspace.index.refresh();
    await workspace.index.whenListed();
    void done.catch((err) => console.warn('[workspace] indexing failed:', err));
  }
  return workspace;
}

function openFromCache(
  descriptor: WorkspaceDescriptor,
  rootPath: string,
  storage: WebDavStorage,
  cached: IndexSnapshot,
  workspace = new Workspace(descriptor, rootPath),
): Workspace {
  registerStorage(storage.prefix, new CachedStorage(cached, (p) => storage.displayUrl(p)));
  workspace.offline = true;
  workspace.index.load(cached);
  toast(i18n.t.workspaceOffline, 'warn');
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
  registerStorage(storage.prefix, served(storage));
  workspace.offline = false;
  toast(i18n.t.workspaceReconnected, 'info');
}

const gates = new Map<string, WriteGate>();

/** What a live remote is registered as: on the web, behind a write gate that
 *  starts locked and keeps its state across reconnects. */
function served(storage: WebDavStorage): Storage {
  if (!isWeb()) return storage;
  const previous = gates.get(storage.prefix);
  if (previous?.inner === storage) return previous;
  const gate = new WriteGate(storage);
  gate.unlocked = previous?.unlocked ?? false;
  gates.set(storage.prefix, gate);
  return gate;
}

/** The write gate of a remote workspace, on the web build only. */
export function editGate(workspace: Workspace): WriteGate | null {
  const prefix = workspace.rootPath.match(/^mdws:\/\/[^/]+/)?.[0];
  return prefix ? gates.get(prefix) ?? null : null;
}

/** The "open remote workspace" dialog: pick or add a server, then a folder. */
export async function chooseRemoteWorkspace(): Promise<WorkspaceDescriptor | null> {
  const NEW = '\u0000new';
  type Choice = SavedServer | WorkspaceDescriptor | typeof NEW;
  const servers = savedServers();
  // Workspaces opened before come first: one click reopens them, with no
  // server or folder to pick again.
  const recent = listRecent()
    .filter((item): item is Extract<RecentItem, { kind: 'workspace' }> => item.kind === 'workspace' && item.descriptor.backend === 'webdav');
  const picked: Choice | null = servers.length || recent.length
    ? await showPicker<Choice>({
      placeholder: i18n.t.remoteWorkspaceChooseServer,
      items: (q) => {
        const match = (text: string) => text.toLowerCase().includes(q.toLowerCase());
        return [
          ...recent
            .filter((r) => match(`${r.label} ${r.descriptor.server}${r.descriptor.root}`))
            .map((r) => ({ label: r.label, detail: `${r.descriptor.username}@${r.descriptor.server}${r.descriptor.root}`, icon: '🗂', value: r.descriptor as Choice })),
          ...servers
            .filter((s) => match(`${s.username}@${s.server}`))
            .map((s) => ({ label: s.server, detail: `${s.username} · ${i18n.t.remoteWorkspaceBrowseServer}`, icon: '🌐', value: s as Choice })),
          { label: i18n.t.remoteWorkspaceNewServer, icon: '＋', value: NEW as Choice },
        ];
      },
    })
    : NEW;
  if (picked === null) return null;
  if (picked !== NEW && 'backend' in picked) return picked;
  let choice: SavedServer | typeof NEW = picked;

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
      toast(i18n.t.credentialSaveFailed, 'warn');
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
