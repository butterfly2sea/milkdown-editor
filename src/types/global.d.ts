declare const __APP_VERSION__: string;

interface ImportMetaHot {
  dispose(callback: () => void): void;
}

interface ImportMetaEnv {
  readonly BASE_URL: string;
  /** WebDAV share the web build opens; defaults to `/kb` on the page's origin. */
  readonly VITE_WEB_DAV_URL?: string;
}

interface ImportMeta {
  readonly hot?: ImportMetaHot;
  readonly env: ImportMetaEnv;
}

/** Stylesheets are bundled by Vite; importing one only applies it. */
declare module '*.css';
