import { WebDAVClient } from './webdav-client';
import { getSyncConfig, loadSyncPassword, getSyncMappings, addSyncMapping, removeSyncMapping, contentHash, type SyncConfig, type SyncMapping } from './sync-config';
import { readTextFile, writeTextFile, stat } from '@tauri-apps/plugin-fs';
import type { AppStore, SyncFileStatus, SyncStatus } from '../app/store';
import { i18n } from '../i18n';
import { toast } from '../ui/toast';

export type { SyncFileStatus, SyncStatus };

interface SyncManifestEntry {
  localMtime: number;
  remoteMtime: number;
  lastSyncedAt: number;
  localHash: string;
  remoteHash: string;
  hashStale?: boolean;
}

const SHA256_HEX_RE = /^[a-f0-9]{64}$/;

export class SyncManager {
  private client = new WebDAVClient();
  private config: SyncConfig | null = null;
  private intervalId: ReturnType<typeof setInterval> | null = null;
  private manifest: Record<string, SyncManifestEntry> = {};
  private _status: SyncStatus = 'disabled';
  private _fileStatuses = new Map<string, SyncFileStatus>();
  private uploadLocks = new Map<string, Promise<void>>();

  /** The server rejected the stored password; return a new one or null. */
  public onAuthRequired?: (server: string, username: string) => Promise<string | null>;
  /** Called when only the remote changed. Return 'download' to overwrite local, 'ignore' to skip. */
  public onRemoteChanged?: (fileName: string) => Promise<'download' | 'ignore'>;
  /** Called when both sides changed. Receives local and remote content. Return merged content or null to skip. */
  public onConflict?: (fileName: string, localContent: string, remoteContent: string) => Promise<string | null>;

  constructor(private store: AppStore) {}

  get status(): SyncStatus { return this._status; }
  get fileStatuses(): Map<string, SyncFileStatus> { return this._fileStatuses; }
  get webdavClient(): WebDAVClient { return this.client; }
  get isConfigured(): boolean { return this.config?.enabled === true; }

  init(): void {
    this.config = getSyncConfig();
    if (!this.config?.enabled) {
      this.setStatus('disabled');
      return;
    }
    const config = this.config;
    this.loadManifest();
    for (const m of getSyncMappings()) {
      this._fileStatuses.set(m.localPath, 'synced');
    }
    this.setStatus('idle');
    this.notifyFileStatusChange();
    this.connecting = null;
    // Only files marked for sync need the server right away; otherwise the
    // password (a keychain read) waits until something actually uses it.
    if (getSyncMappings().length) void this.ready;
  }

  private connecting: Promise<void> | null = null;

  /** Resolves once the client has its credentials, fetching them on first use. */
  get ready(): Promise<void> {
    const config = this.config;
    if (!config?.enabled) return Promise.resolve();
    this.connecting ??= this.connect(config);
    return this.connecting;
  }

  private async connect(config: SyncConfig): Promise<void> {
    let password = await loadSyncPassword(config);
    // A missing password (the keychain refused a rebuilt app) or a changed
    // one would otherwise fail every request with 401 until restart.
    for (let attempt = 0; attempt < 3 && this.config === config; attempt++) {
      this.client.configure(config.serverUrl, config.username, password);
      const probe = await this.client.testConnection(config.remotePath || '/');
      if (probe.ok || (probe.status !== 401 && probe.status !== 403)) break;
      const next = await this.onAuthRequired?.(config.serverUrl, config.username);
      if (!next) {
        this.setStatus('error');
        return;
      }
      password = next;
    }
    if (this.config !== config) return;
    this.client.configure(config.serverUrl, config.username, password);
    this.startPeriodicSync();
  }

  stop(): void {
    if (this.intervalId) clearInterval(this.intervalId);
    this.intervalId = null;
  }

  restart(): void {
    this.stop();
    this.connecting = null;
    this._fileStatuses.clear();
    this.notifyFileStatusChange();
    this.init();
  }

  async markForSync(localPath: string, remotePath: string): Promise<void> {
    await this.ready;
    if (!this.config?.enabled) return;
    addSyncMapping(localPath, remotePath);
    this.setFileStatus(localPath, 'syncing');
    try {
      const remoteDir = remotePath.substring(0, remotePath.lastIndexOf('/'));
      if (remoteDir) await this.client.mkdir(remoteDir);
      const content = await readTextFile(localPath);
      await this.client.putFile(remotePath, content);
      const info = await stat(localPath);
      const hash = await contentHash(content);
      this.manifest[localPath] = {
        localMtime: info.mtime?.getTime() ?? Date.now(),
        remoteMtime: Date.now(),
        lastSyncedAt: Date.now(),
        localHash: hash,
        remoteHash: hash,
      };
      this.saveManifest();
      this.setFileStatus(localPath, 'synced');
    } catch (err) {
      console.error('[sync] mark+upload failed:', err);
      this.setFileStatus(localPath, 'error');
      toast(i18n.t.syncUploadFailed, 'error');
    }
  }

  unmarkSync(localPath: string): void {
    removeSyncMapping(localPath);
    this._fileStatuses.delete(localPath);
    delete this.manifest[localPath];
    this.saveManifest();
    this.notifyFileStatusChange();
  }

  async uploadFile(localPath: string, content: string): Promise<void> {
    // Called after every save; a file that is not synced must not cost a
    // credential lookup.
    if (!this.config?.enabled || !getSyncMappings().some((m) => m.localPath === localPath)) return;
    await this.ready;
    const previousUpload = this.uploadLocks.get(localPath);
    const uploadTask = (async () => {
      if (previousUpload) await previousUpload.catch(() => undefined);
      await this.doUploadFile(localPath, content);
    })();

    this.uploadLocks.set(localPath, uploadTask);
    try {
      await uploadTask;
    } finally {
      if (this.uploadLocks.get(localPath) === uploadTask) {
        this.uploadLocks.delete(localPath);
      }
    }
  }

  private async doUploadFile(localPath: string, content: string): Promise<void> {
    if (!this.config?.enabled) return;
    const mapping = getSyncMappings().find(m => m.localPath === localPath);
    if (!mapping) return;

    this.setFileStatus(localPath, 'syncing');
    try {
      await this.client.putFile(mapping.remotePath, content);
      const info = await stat(localPath);
      const hash = await contentHash(content);
      this.manifest[localPath] = {
        localMtime: info.mtime?.getTime() ?? Date.now(),
        remoteMtime: Date.now(),
        lastSyncedAt: Date.now(),
        localHash: hash,
        remoteHash: hash,
      };
      this.saveManifest();
      this.setFileStatus(localPath, 'synced');
    } catch (err) {
      console.error('[sync] upload failed:', err);
      this.setFileStatus(localPath, 'error');
      toast(i18n.t.syncUploadFailed, 'error');
    }
  }

  async sync(): Promise<void> {
    if (!this.config?.enabled || getSyncMappings().length === 0) return;
    await this.ready;
    if (!this.config?.enabled) return;
    const mappings = getSyncMappings();
    if (mappings.length === 0) return;

    this.setStatus('syncing');
    let hasError = false;

    for (const mapping of mappings) {
      try {
        await this.syncOneFile(mapping);
      } catch (err) {
        console.error('[sync] sync failed for:', mapping.localPath, err);
        this.setFileStatus(mapping.localPath, 'error');
        hasError = true;
      }
    }

    this.saveManifest();
    this.setStatus(hasError ? 'error' : 'idle');
    if (hasError) toast(i18n.t.syncFailed, 'error');
  }

  async downloadAndMap(remotePath: string, localPath: string): Promise<void> {
    await this.ready;
    if (!this.config?.enabled) return;
    try {
      const content = await this.client.getFile(remotePath);
      await writeTextFile(localPath, content);
      addSyncMapping(localPath, remotePath);
      const info = await stat(localPath);
      const hash = await contentHash(content);
      this.manifest[localPath] = {
        localMtime: info.mtime?.getTime() ?? Date.now(),
        remoteMtime: Date.now(),
        lastSyncedAt: Date.now(),
        localHash: hash,
        remoteHash: hash,
      };
      this.saveManifest();
      this.setFileStatus(localPath, 'synced');
    } catch (err) {
      console.error('[sync] download failed:', err);
      toast(i18n.t.syncDownloadFailed, 'error');
      throw err;
    }
  }

  private async syncOneFile(mapping: SyncMapping): Promise<void> {
    this.setFileStatus(mapping.localPath, 'syncing');
    const entry = this.manifest[mapping.localPath];
    const hashStale = entry?.hashStale === true;

    // Step 1: Check local mtime
    let localMtime: number | null = null;
    let localContent: string | null = null;
    let localHash: string | null = null;
    try {
      const info = await stat(mapping.localPath);
      localMtime = info.mtime?.getTime() ?? null;
    } catch { /* local file may not exist */ }

    // Step 2: If local mtime changed, read content and compute hash
    const localMtimeChanged = localMtime !== null && (!entry || localMtime !== entry.localMtime || hashStale);
    if (localMtimeChanged && localMtime !== null) {
      localContent = await readTextFile(mapping.localPath);
      localHash = await contentHash(localContent);
    }

    // Step 3: Check remote mtime via PROPFIND
    let remoteMtime: number | null = null;
    try {
      const parentDir = mapping.remotePath.substring(0, mapping.remotePath.lastIndexOf('/')) || '/';
      const remoteFiles = await this.client.listFiles(parentDir);
      const remoteFile = remoteFiles.find(f =>
        f.path === mapping.remotePath || mapping.remotePath.endsWith('/' + f.name)
      );
      if (remoteFile) remoteMtime = remoteFile.mtime;
    } catch { /* remote may not exist */ }

    // Step 4: If remote mtime changed, download content and compute hash
    let remoteContent: string | null = null;
    let remoteHash: string | null = null;
    const remoteMtimeChanged = remoteMtime !== null && (!entry || remoteMtime !== entry.remoteMtime || hashStale);
    if (remoteMtimeChanged) {
      remoteContent = await this.client.getFile(mapping.remotePath);
      remoteHash = await contentHash(remoteContent);
    }

    if (hashStale && localMtime !== null && remoteMtime !== null) {
      if (!localContent) localContent = await readTextFile(mapping.localPath);
      if (!remoteContent) remoteContent = await this.client.getFile(mapping.remotePath);
      if (!localHash) localHash = await contentHash(localContent);
      if (!remoteHash) remoteHash = await contentHash(remoteContent);

      if (localHash === remoteHash) {
        this.updateManifest(mapping.localPath, localMtime, remoteMtime, localHash, remoteHash);
      } else {
        const fileName = mapping.localPath.split('/').pop() || mapping.localPath;
        const merged = await this.onConflict?.(fileName, localContent, remoteContent);
        if (merged !== null && merged !== undefined) {
          await writeTextFile(mapping.localPath, merged);
          await this.client.putFile(mapping.remotePath, merged);
          const info = await stat(mapping.localPath);
          const mergedHash = await contentHash(merged);
          this.updateManifest(mapping.localPath, info.mtime?.getTime() ?? Date.now(), Date.now(), mergedHash, mergedHash);
        }
      }
      this.setFileStatus(mapping.localPath, 'synced');
      return;
    }

    // Step 5: Compare hashes to determine action
    const localReallyChanged = localHash !== null && (!entry || localHash !== entry.localHash);
    const remoteReallyChanged = remoteHash !== null && (!entry || remoteHash !== entry.remoteHash);

    if (!entry) {
      // First sync: upload local to remote
      if (localMtime !== null) {
        if (!localContent) localContent = await readTextFile(mapping.localPath);
        if (!localHash) localHash = await contentHash(localContent);
        await this.client.putFile(mapping.remotePath, localContent);
        this.updateManifest(mapping.localPath, localMtime, Date.now(), localHash, localHash);
      }
    } else if (localMtime !== null && remoteMtime === null) {
      // Remote deleted, re-upload
      if (!localContent) localContent = await readTextFile(mapping.localPath);
      if (!localHash) localHash = await contentHash(localContent);
      await this.client.putFile(mapping.remotePath, localContent);
      this.updateManifest(mapping.localPath, localMtime, Date.now(), localHash, localHash);
    } else if (localMtime === null && remoteMtime !== null) {
      // Local deleted, re-download
      if (!remoteContent) remoteContent = await this.client.getFile(mapping.remotePath);
      if (!remoteHash) remoteHash = await contentHash(remoteContent);
      await writeTextFile(mapping.localPath, remoteContent);
      const info = await stat(mapping.localPath);
      this.updateManifest(mapping.localPath, info.mtime?.getTime() ?? Date.now(), remoteMtime, remoteHash, remoteHash);
    } else if (localReallyChanged && !remoteReallyChanged) {
      // Only local changed → upload
      if (!localContent) localContent = await readTextFile(mapping.localPath);
      if (!localHash) localHash = await contentHash(localContent);
      await this.client.putFile(mapping.remotePath, localContent);
      this.updateManifest(mapping.localPath, localMtime!, Date.now(), localHash, localHash);
    } else if (!localReallyChanged && remoteReallyChanged) {
      // Only remote changed → prompt user
      const fileName = mapping.localPath.split('/').pop() || mapping.localPath;
      const decision = await this.onRemoteChanged?.(fileName) ?? 'ignore';
      if (decision === 'download') {
        if (!remoteContent) remoteContent = await this.client.getFile(mapping.remotePath);
        if (!remoteHash) remoteHash = await contentHash(remoteContent);
        await writeTextFile(mapping.localPath, remoteContent);
        const info = await stat(mapping.localPath);
        this.updateManifest(mapping.localPath, info.mtime?.getTime() ?? Date.now(), remoteMtime!, remoteHash, remoteHash);
      } else {
        // Ignore: update remote hash in manifest to suppress future prompts
        this.manifest[mapping.localPath] = {
          ...entry,
          remoteMtime: remoteMtime!,
          remoteHash: remoteHash!,
        };
      }
    } else if (localReallyChanged && remoteReallyChanged) {
      // Both changed → conflict, show merge UI
      if (!localContent) localContent = await readTextFile(mapping.localPath);
      if (!remoteContent) remoteContent = await this.client.getFile(mapping.remotePath);
      const fileName = mapping.localPath.split('/').pop() || mapping.localPath;
      const merged = await this.onConflict?.(fileName, localContent, remoteContent);
      if (merged !== null && merged !== undefined) {
        // Write merged result to both local and remote
        await writeTextFile(mapping.localPath, merged);
        await this.client.putFile(mapping.remotePath, merged);
        const info = await stat(mapping.localPath);
        const mergedHash = await contentHash(merged);
        this.updateManifest(mapping.localPath, info.mtime?.getTime() ?? Date.now(), Date.now(), mergedHash, mergedHash);
      }
      // null = user cancelled, skip
    }
    // else: neither changed → skip

    this.setFileStatus(mapping.localPath, 'synced');
  }

  private updateManifest(localPath: string, localMtime: number, remoteMtime: number, localHash: string, remoteHash: string): void {
    this.manifest[localPath] = { localMtime, remoteMtime, lastSyncedAt: Date.now(), localHash, remoteHash };
  }

  private startPeriodicSync(): void {
    if (!this.config) return;
    const intervalMs = (this.config.syncIntervalMinutes || 5) * 60 * 1000;
    this.intervalId = setInterval(() => this.sync(), intervalMs);
  }

  private loadManifest(): void {
    try {
      const saved = localStorage.getItem('webdav-sync-manifest');
      const manifest = saved ? JSON.parse(saved) as Record<string, SyncManifestEntry> : {};
      for (const entry of Object.values(manifest)) {
        if (!this.isSha256Hash(entry.localHash) || !this.isSha256Hash(entry.remoteHash)) {
          entry.hashStale = true;
        }
      }
      this.manifest = manifest;
    } catch { this.manifest = {}; }
  }

  private isSha256Hash(hash: string | undefined): boolean {
    return typeof hash === 'string' && SHA256_HEX_RE.test(hash);
  }

  private saveManifest(): void {
    localStorage.setItem('webdav-sync-manifest', JSON.stringify(this.manifest));
  }

  private setStatus(status: SyncStatus): void {
    this._status = status;
    this.store.set('syncStatus', status);
  }

  private setFileStatus(localPath: string, status: SyncFileStatus): void {
    this._fileStatuses.set(localPath, status);
    this.notifyFileStatusChange();
  }

  private notifyFileStatusChange(): void {
    this.store.set('syncFileStatuses', new Map(this._fileStatuses));
  }
}
