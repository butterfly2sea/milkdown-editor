import { en, locales, type Locale } from './locales';
import { withShortcut } from '../utils/shortcut-label';

export type { Locale };

export interface MenuContext {
  workspaceOpen: boolean;
  giteaConfigured: boolean;
  syncEnabled: boolean;
  canGoBack: boolean;
  canGoForward: boolean;
}

type ChangeListener = (locale: Locale, lang: string) => void;

class I18n {
  private _lang: string = 'en';
  private _locale: Locale = en;
  private _imageStorageMode: 'base64' | 'local' | 'url' | 'mixed' = 'local';
  private _menuContext: MenuContext = {
    workspaceOpen: false, giteaConfigured: false, syncEnabled: false, canGoBack: false, canGoForward: false,
  };
  private listeners: ChangeListener[] = [];

  get lang(): string {
    return this._lang;
  }

  get t(): Locale {
    return this._locale;
  }

  init(): void {
    const saved = localStorage.getItem('lang');
    if (saved && locales[saved]) {
      this.setLang(saved, false);
      return;
    }

    const sysLang = navigator.language.toLowerCase();
    if (sysLang.startsWith('zh')) {
      this.setLang('zh', false);
    } else {
      this.setLang('en', false);
    }
  }

  setLang(lang: string, persist = true): void {
    if (!locales[lang]) return;
    this._lang = lang;
    this._locale = locales[lang];
    if (persist) {
      localStorage.setItem('lang', lang);
    }
    document.documentElement.setAttribute('lang', lang === 'zh' ? 'zh-CN' : lang);
    this.syncNativeMenu();
    this.listeners.forEach((fn) => fn(this._locale, lang));
  }

  onChange(fn: ChangeListener): () => void {
    this.listeners.push(fn);
    return () => {
      this.listeners = this.listeners.filter((listener) => listener !== fn);
    };
  }

  get availableLanguages(): { code: string; label: string }[] {
    return [
      { code: 'en', label: 'English' },
      { code: 'zh', label: '中文' },
    ];
  }

  setImageStorageMode(mode: 'base64' | 'local' | 'url' | 'mixed'): void {
    this._imageStorageMode = mode;
    this.syncNativeMenu();
  }

  /** Commands that need a workspace (or sync) are only in the native menu
   *  while they can do something, and back / forward only enabled while there
   *  is somewhere to go. Callers pass the part they own. */
  setMenuContext(context: Partial<MenuContext>): void {
    const next = { ...this._menuContext, ...context };
    const keys = Object.keys(next) as Array<keyof MenuContext>;
    if (keys.every((key) => next[key] === this._menuContext[key])) return;
    this._menuContext = next;
    this.syncNativeMenu();
  }

  private syncNativeMenu(): void {
    if (!('__TAURI_INTERNALS__' in window)) return;

    import('@tauri-apps/api/core').then(({ invoke }) => {
      console.log('[i18n] syncing native menu to:', this._lang);
      invoke('update_menu', {
        imageStorageMode: this._imageStorageMode,
        context: this._menuContext,
        labels: {
          menuFile: this._locale.menuFile,
          menuEdit: this._locale.menuEdit,
          menuView: this._locale.menuView,
          menuHelp: this._locale.menuHelp,
          menuNew: this._locale.menuNew,
          menuOpen: this._locale.menuOpen,
          menuOpenFolder: this._locale.menuOpenFolder,
          menuRevealFile: this._locale.menuRevealFile,
          menuSave: this._locale.menuSave,
          menuSaveAs: this._locale.menuSaveAs,
          menuExportHtml: this._locale.menuExportHTML,
          menuToggleSidebar: this._locale.menuToggleSidebar,
          menuToggleTheme: this._locale.menuToggleTheme,
          menuToggleFullscreen: this._locale.menuToggleFullscreen,
          menuImageStorage: this._locale.menuImageStorage,
          menuImageBase64: this._locale.menuImageBase64,
          menuImageLocal: this._locale.menuImageLocal,
          menuImageUrl: this._locale.menuImageUrl,
          menuSettings: this._locale.menuSettings,
          menuAbout: this._locale.menuAbout,
          menuUndo: this._locale.menuUndo,
          menuRedo: this._locale.menuRedo,
          menuFind: this._locale.menuFind,
          menuFindReplace: this._locale.menuFindReplace,
          menuSyncFile: this._locale.menuSyncFile,
          menuMarkSync: this._locale.menuMarkSync,
          menuWorkspaceGraph: this._locale.menuWorkspaceGraph,
          menuAnnotation: this._locale.menuAnnotation,
          menuGiteaHistory: this._locale.menuGiteaHistory,
          menuWorkspaceSettings: this._locale.menuWorkspaceSettings,
          menuDailyNote: this._locale.menuDailyNote,
          menuSearchWorkspace: this._locale.menuSearchWorkspace,
          menuQuickOpen: this._locale.menuQuickOpen,
          menuSaveWorkspaceFile: this._locale.menuSaveWorkspaceFile,
          menuOpenRecent: this._locale.menuOpenRecent,
          menuOpenRemoteWorkspace: this._locale.menuOpenRemoteWorkspace,
          menuGo: this._locale.menuGo,
          menuNavBack: withShortcut(this._locale.navBack, 'Alt+←'),
          menuNavForward: withShortcut(this._locale.navForward, 'Alt+→'),
        },
      }).then(() => {
        console.log('[i18n] native menu updated successfully');
      }).catch((err) => {
        console.error('[i18n] Failed to update native menu:', err);
      });
    });
  }
}

export const i18n = new I18n();
