import { i18n, type Locale } from '../i18n';

export type SidebarTab = 'files' | 'topics' | 'filter' | 'backlinks' | 'graph' | 'toc' | 'remote';

const TABS: Array<{ id: SidebarTab; label: (t: Locale) => string }> = [
  { id: 'files', label: (t) => t.tabFiles },
  { id: 'topics', label: (t) => t.tabTopics },
  { id: 'filter', label: (t) => t.tabFilter },
  { id: 'backlinks', label: (t) => t.tabBacklinks },
  { id: 'graph', label: (t) => t.tabGraph },
  { id: 'toc', label: (t) => t.tabOutline },
  { id: 'remote', label: (t) => t.tabRemote },
];

export class SidebarTabs {
  private buttons = new Map<SidebarTab, HTMLButtonElement>();
  private panels = new Map<SidebarTab, HTMLElement>();
  private activeTab: SidebarTab = 'toc';
  public onTabChange?: (tab: SidebarTab) => void;
  private tabListeners: Array<(tab: SidebarTab) => void> = [];

  constructor(sidebarEl: HTMLElement) {
    const tabBar = document.createElement('div');
    tabBar.className = 'sidebar-tabbar';
    tabBar.style.cssText = `
      display: flex;
      border-bottom: 1px solid var(--border-color, #e8e8e8);
      padding: 0;
      flex-shrink: 0;
      overflow-x: auto;
      scrollbar-width: none;
    `;

    for (const tab of TABS) {
      const btn = this.createTabBtn(tab.label(i18n.t), tab.id);
      this.buttons.set(tab.id, btn);
      tabBar.appendChild(btn);
      const panel = document.createElement('div');
      panel.style.cssText = 'flex: 1; overflow-y: auto; display: none; min-height: 0;';
      this.panels.set(tab.id, panel);
    }

    sidebarEl.style.display = 'flex';
    sidebarEl.style.flexDirection = 'column';

    // Existing sidebar children belong to the files panel.
    const files = this.panels.get('files')!;
    while (sidebarEl.firstChild) files.appendChild(sidebarEl.firstChild);

    sidebarEl.appendChild(tabBar);
    for (const panel of this.panels.values()) sidebarEl.appendChild(panel);

    // Workspace-only views stay hidden until a workspace is open.
    for (const tab of ['topics', 'filter', 'backlinks', 'graph'] as const) this.setTabVisible(tab, false);
    this.setActiveTab('toc');

    i18n.onChange(() => {
      for (const tab of TABS) this.buttons.get(tab.id)!.textContent = tab.label(i18n.t);
    });
  }

  panel(tab: SidebarTab): HTMLElement {
    return this.panels.get(tab)!;
  }

  get filesEl(): HTMLElement {
    return this.panel('files');
  }

  get tocEl(): HTMLElement {
    return this.panel('toc');
  }

  get remoteEl(): HTMLElement {
    return this.panel('remote');
  }

  setActiveTab(tab: SidebarTab): void {
    this.activeTab = tab;
    for (const [id, panel] of this.panels) panel.style.display = id === tab ? 'block' : 'none';
    for (const [id, btn] of this.buttons) {
      const active = id === tab;
      btn.style.borderBottom = active ? '2px solid var(--accent, #0366d6)' : '2px solid transparent';
      btn.style.color = active ? 'var(--accent, #0366d6)' : 'var(--text-muted, #999)';
    }
    this.onTabChange?.(tab);
    for (const listener of this.tabListeners) listener(tab);
  }

  /** For views that only need to know, alongside the main handler. */
  addTabListener(listener: (tab: SidebarTab) => void): void {
    this.tabListeners.push(listener);
  }

  getActiveTab(): SidebarTab {
    return this.activeTab;
  }

  setTabVisible(tab: SidebarTab, visible: boolean): void {
    this.buttons.get(tab)!.style.display = visible ? '' : 'none';
    // Hiding the active tab strands the user on an empty panel, so fall back to
    // the outline — the only tab that is never hidden.
    if (!visible && this.activeTab === tab) this.setActiveTab('toc');
  }

  private createTabBtn(text: string, tab: SidebarTab): HTMLButtonElement {
    const btn = document.createElement('button');
    btn.textContent = text;
    btn.style.cssText = `
      flex: 1 0 auto;
      padding: 6px 8px;
      font-size: 11px;
      font-weight: 600;
      text-transform: uppercase;
      letter-spacing: 0.5px;
      white-space: nowrap;
      border: none;
      border-bottom: 2px solid transparent;
      background: transparent;
      color: var(--text-muted, #999);
      cursor: pointer;
    `;
    btn.addEventListener('click', () => this.setActiveTab(tab));
    btn.addEventListener('mouseenter', () => {
      if (this.activeTab !== tab) btn.style.color = 'var(--text-secondary, #666)';
    });
    btn.addEventListener('mouseleave', () => {
      if (this.activeTab !== tab) btn.style.color = 'var(--text-muted, #999)';
    });
    return btn;
  }
}
