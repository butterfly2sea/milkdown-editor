// What differs between the desktop app and the web build. Everything else —
// storage backends, the index, search, links — is shared and talks to these.

export interface PlatformHttp {
  fetch(url: string, init: RequestInit): Promise<Response>;
}

export interface SecretStore {
  get(account: string): Promise<string | null>;
  /** @returns false when the secret could only be kept somewhere weaker than
   *  intended, so the caller can warn. */
  set(account: string, secret: string): Promise<boolean>;
}

/** Small text blobs the app keeps for itself, e.g. offline index caches. */
export interface AppDataStore {
  readText(path: string): Promise<string | null>;
  writeText(path: string, text: string): Promise<void>;
}

export interface Platform {
  readonly kind: 'desktop' | 'web';
  /** Local files and the system file dialogs exist. The web build only opens
   *  remote workspaces. */
  readonly localFiles: boolean;
  readonly http: PlatformHttp;
  readonly secrets: SecretStore;
  readonly appData: AppDataStore;
}
