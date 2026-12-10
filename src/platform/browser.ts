import type { AppDataStore, Platform, PlatformHttp, SecretStore } from './types';

const http: PlatformHttp = {
  fetch: (url, init) => fetch(url, init),
};

const SECRET_PREFIX = 'secret:';

/** Gone when the tab (or the home-screen app) is closed: a shared phone or
 *  tablet should not keep the WebDAV password around. */
const secrets: SecretStore = {
  async get(account) {
    return sessionStorage.getItem(SECRET_PREFIX + account);
  },
  async set(account, secret) {
    sessionStorage.setItem(SECRET_PREFIX + account, secret);
    return true;
  },
};

const DB_NAME = 'md-app-data';
const STORE = 'files';

let db: Promise<IDBDatabase> | null = null;

function openDb(): Promise<IDBDatabase> {
  db ??= new Promise((resolve, reject) => {
    const request = indexedDB.open(DB_NAME, 1);
    request.onupgradeneeded = () => request.result.createObjectStore(STORE);
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
  return db;
}

function run<T>(mode: IDBTransactionMode, body: (store: IDBObjectStore) => IDBRequest<T>): Promise<T> {
  return openDb().then((database) => new Promise<T>((resolve, reject) => {
    const request = body(database.transaction(STORE, mode).objectStore(STORE));
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  }));
}

const appData: AppDataStore = {
  async readText(path) {
    try {
      const value: unknown = await run('readonly', (store) => store.get(path));
      return typeof value === 'string' ? value : null;
    } catch {
      return null;
    }
  },
  async writeText(path, text) {
    await run('readwrite', (store) => store.put(text, path));
  },
};

export const browserPlatform: Platform = {
  kind: 'web',
  localFiles: false,
  http,
  secrets,
  appData,
};
