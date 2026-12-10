import { withShortcut } from '../utils/shortcut-label';
import { i18n } from '../i18n';

const MENU_ICON =
  '<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" ' +
  'stroke-width="2" stroke-linecap="round"><path d="M4 6h16M4 12h16M4 18h16"/></svg>';
const ARROW_LEFT =
  '<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" ' +
  'stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round">' +
  '<path d="M15 5l-7 7 7 7"/></svg>';

const ARROW_RIGHT =
  '<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" ' +
  'stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round">' +
  '<path d="M9 5l7 7-7 7"/></svg>';

export class TitleBar {
  private el: HTMLElement;
  private nameEl: HTMLSpanElement;
  private dotEl: HTMLSpanElement;
  private navEl: HTMLDivElement;
  private backBtn: HTMLButtonElement;
  private forwardBtn: HTMLButtonElement;

  private menuBtn: HTMLButtonElement;

  /** Set by the coordinator, which owns the document history. */
  onNavigate?: (direction: 'back' | 'forward') => void;
  /** The sidebar button, shown only where the sidebar is a drawer. */
  onToggleSidebar?: () => void;

  constructor(container: HTMLElement) {
    this.el = container;
    this.el.innerHTML = '';

    // Back / forward. Absolutely positioned (see `.titlebar-nav` in
    // global.css) so that adding them leaves the file name centred.
    this.navEl = document.createElement('div');
    this.navEl.className = 'titlebar-nav';
    this.backBtn = this.createNavButton(ARROW_LEFT, 'back');
    this.forwardBtn = this.createNavButton(ARROW_RIGHT, 'forward');
    this.menuBtn = document.createElement('button');
    this.menuBtn.className = 'titlebar-nav-btn titlebar-menu-btn';
    this.menuBtn.innerHTML = MENU_ICON;
    this.menuBtn.title = i18n.t.sidebarShow;
    this.menuBtn.addEventListener('click', () => this.onToggleSidebar?.());
    this.navEl.append(this.menuBtn, this.backBtn, this.forwardBtn);
    this.setNavState(false, false);

    this.dotEl = document.createElement('span');
    this.dotEl.className = 'titlebar-dot';
    this.dotEl.textContent = '';
    this.dotEl.style.cssText = 'font-size: 13px; color: var(--accent); margin-right: 2px;';

    this.nameEl = document.createElement('span');
    this.nameEl.className = 'titlebar-name';
    this.nameEl.textContent = i18n.t.untitled;
    this.nameEl.style.cssText = 'font-size: 13px; color: var(--text-secondary);';

    this.el.appendChild(this.navEl);
    this.el.appendChild(this.dotEl);
    this.el.appendChild(this.nameEl);

    // Update on language change
    i18n.onChange(() => {
      if (this.nameEl.textContent === 'Untitled' || this.nameEl.textContent === '未命名') {
        this.nameEl.textContent = i18n.t.untitled;
      }
      this.backBtn.title = withShortcut(i18n.t.navBack, 'Alt+←');
      this.forwardBtn.title = withShortcut(i18n.t.navForward, 'Alt+→');
      this.menuBtn.title = i18n.t.sidebarShow;
    });
  }

  private createNavButton(icon: string, direction: 'back' | 'forward'): HTMLButtonElement {
    const button = document.createElement('button');
    button.className = 'titlebar-nav-btn';
    button.innerHTML = icon;
    button.title = direction === 'back' ? withShortcut(i18n.t.navBack, 'Alt+←') : withShortcut(i18n.t.navForward, 'Alt+→');
    button.addEventListener('click', () => this.onNavigate?.(direction));
    return button;
  }

  /** Hidden rather than removed while there is nowhere to go, so the titlebar
   *  never reflows the moment a first navigation becomes possible. */
  setNavState(canGoBack: boolean, canGoForward: boolean): void {
    this.backBtn.disabled = !canGoBack;
    this.forwardBtn.disabled = !canGoForward;
    this.navEl.classList.toggle('hidden', !canGoBack && !canGoForward);
  }

  setFileName(name: string): void {
    this.nameEl.textContent = name;
    this.syncWindowTitle();
  }

  setUnsaved(dirty: boolean): void {
    this.dotEl.textContent = dirty ? '●' : '';
    this.syncWindowTitle();
  }

  /** On Windows and Linux this bar is hidden behind the system titlebar (see
   *  global.css), so the file name and the unsaved dot go there instead. On
   *  macOS the system titlebar is merged with this bar and stays empty. */
  private syncWindowTitle(): void {
    if (!('__TAURI_INTERNALS__' in window)) return;
    const name = this.nameEl.textContent ?? '';
    const dirty = this.dotEl.textContent !== '';
    const title = name === i18n.t.untitled && !dirty
      ? 'Milkdown Editor'
      : `${dirty ? '● ' : ''}${name} — Milkdown Editor`;
    void Promise.all([import('@tauri-apps/api/window'), import('@tauri-apps/plugin-os')])
      .then(([{ getCurrentWindow }, { platform }]) => getCurrentWindow().setTitle(platform() === 'macos' ? '' : title))
      .catch((err) => console.warn('[titlebar] window title update failed:', err));
  }
}
