import { createEditor, getCursorInfo, editorUndo, editorRedo, getHeadings, scrollToPos } from '../editor/setup';
import { SearchBar } from '../editor/search';
import { SourceEditor } from '../editor/source-editor';
import { installExternalLinkHandler } from '../editor/external-links';
import { openLocalPath } from '../editor/link-open';
import { findHeadingIndex, resolveDocLink, setDocLinkHandler } from '../editor/doc-link';
import { DocHistory, type DocLocation } from './doc-history';
import { EditorSelection } from '@codemirror/state';
import { editorViewCtx } from '@milkdown/kit/core';
import { TextSelection } from '@milkdown/kit/prose/state';
import { ZoomController } from '../editor/zoom';
import { SidebarTabs } from '../sidebar/sidebar-tabs';
import { installSidebarResize } from '../sidebar/sidebar-resize';
import { TableOfContents } from '../sidebar/toc';
import { RemoteFileTree } from '../sidebar/remote-tree';
import { TitleBar } from '../titlebar/titlebar';
import { StatusBar } from '../statusbar/statusbar';
import { FileManager } from '../file/fs';
import { WorkspaceController } from '../workspace/controller';
import { installTreeActions } from '../workspace/tree-actions';
import { installKnowledgeViews } from '../workspace/knowledge-views';
import { setLinkCandidateSource } from '../editor/link-completion';
import { editWorkspaceSettings, ensureDailyNote, giteaHistoryUrl } from '../workspace/workspace-actions';
import { getWorkspaceSettings } from '../workspace/settings';
import { locales } from '../i18n/locales';
import { quickOpen as rankQuickOpen, searchText } from '../workspace/search';
import { chooseRemoteWorkspace, editGate, prepareRemote, reconnect } from '../workspace/remote';
import { promptPassword } from '../storage/credentials-prompt';
import { addRecentFile, addRecentWorkspace, listRecent, removeRecent, type RecentItem } from '../workspace/recent';
import { readWorkspaceFile, saveWorkspaceFile, WORKSPACE_EXT } from '../workspace/workspace-file';
import { showPicker } from '../ui/picker';
import { baseName, isRemotePath, rootPrefix } from '../storage/paths';
import type { Workspace, WorkspaceDescriptor } from '../workspace/workspace';
import { hasStorageFor, storageFor } from '../storage/registry';
import { FileTree } from '../sidebar/file-tree';

import { i18n } from '../i18n';
import { initPlantUMLServerFromStorage, showSettingsModal, setOnSyncConfigChange, setOnAutoSaveConfigChange } from '../settings/settings-modal';
import { applyPageMargin } from '../settings/page-margin';
import { getAutoSaveConfig } from '../settings/auto-save-config';
import { SyncManager } from '../sync/sync-manager';
import { showAboutModal } from '../about/about-modal';
import { MenuEvents, type MenuEvent } from '../types/menu-events';
import { EventManager } from '../utils/event-manager';
import { installClipboardFallback } from '../utils/clipboard';
import { ShortcutManager } from './shortcut-manager';
import { AppStore } from './store';
import { toast } from '../ui/toast';
import { ReadOnlyStorageError } from '../storage/types';
import { isWeb, platform } from '../platform';
import { webDavUrl, webWorkspace } from '../workspace/web-entry';
import { mirrorToBrowserHistory } from './browser-history';
import { installTouchBlockHandle } from '../editor/touch-block-handle';
import { installServiceWorker } from '../platform/service-worker';
import {
  convertImageStorage,
  detectImageStorageState,
  type ImageStorageMode,
  type ImageStorageState,
} from '../editor/image-storage';

const defaultContent = '';
const LAST_WORKSPACE_KEY = 'last-workspace';

export function renderFatalError(err: unknown): void {
  console.error('[FATAL] App init failed:', err);
  const message = err instanceof Error ? err.stack || err.message : String(err);

  document.body.replaceChildren();
  const container = document.createElement('div');
  container.style.cssText = 'padding:24px;font-family:monospace;color:#c00';

  const heading = document.createElement('h2');
  heading.textContent = i18n.t.appInitFailed;
  const pre = document.createElement('pre');
  pre.textContent = message;
  const button = document.createElement('button');
  button.textContent = i18n.t.reload;
  button.addEventListener('click', () => location.reload());

  container.append(heading, pre, button);
  document.body.appendChild(container);
}

export class AppCoordinator {
  async start() {
  // Initialize i18n before anything else
  i18n.init();
  // Restore PlantUML server URL from localStorage
  initPlantUMLServerFromStorage();
  // Before the editor renders, so the text never reflows on startup.
  applyPageMargin();
  const eventManager = new EventManager();
  // Before the editor exists: milkdown's code block copy button reads
  // `navigator.clipboard` when it is constructed with the code block.
  installClipboardFallback(() => toast(i18n.t.copyFailed, 'error'));
  // Before any UI exists: the link tooltip and the About dialog both rely on it.
  installExternalLinkHandler(eventManager);

  const root = document.getElementById('editor-root');
  const titlebarEl = document.getElementById('titlebar');
  const statusbarEl = document.getElementById('statusbar');
  const sidebarEl = document.getElementById('sidebar');

  if (!root || !titlebarEl || !statusbarEl || !sidebarEl) {
    throw new Error('Required DOM elements not found');
  }

  let statusBar: StatusBar | null = null;
  let pendingStatusWarning: string | null = null;
  const showStatusWarning = (message: string) => {
    if (statusBar) {
      statusBar.showMessage(message, 'warn');
      toast(message, 'warn');
    } else {
      pendingStatusWarning = message;
    }
  };

  // Platform detection & disable native context menu in Tauri (desktop app)
  if ('__TAURI_INTERNALS__' in window) {
    import('@tauri-apps/plugin-os').then(({ platform }) => {
      const os = platform();
      document.body.classList.add(`platform-${os}`);
    }).catch((err) => {
      console.warn('[tauri] platform detection failed:', err);
      showStatusWarning(i18n.t.tauriFeatureUnavailable);
    });

    // Prevent WebView native context menu (Reload, Inspect, etc.).
    // Custom context menus use stopPropagation + their own preventDefault.
    eventManager.on(document, 'contextmenu', (e) => {
      const target = e.target instanceof Element ? e.target : null;
      if (target?.closest('.ctx-menu, .plantuml-ctx-menu')) return;

      e.preventDefault();
    });
  }

  // Initialize UI components
  const appStore = new AppStore();
  const titleBar = new TitleBar(titlebarEl);
  statusBar = new StatusBar(statusbarEl);
  if (pendingStatusWarning) {
    statusBar.showMessage(pendingStatusWarning, 'warn');
    toast(pendingStatusWarning, 'warn');
  }
  const fileManager = new FileManager(appStore);

  // Initialize sidebar tabs first, then create FileTree inside the files container
  const sidebarTabs = new SidebarTabs(sidebarEl);
  // After the tabs: their constructor moves every existing child of #sidebar
  // into the files panel, which would swallow the drag handle.
  installSidebarResize(sidebarEl);
  const fileTree = new FileTree(sidebarTabs.filesEl);
  // Without a folder the tree has nothing to show, so the tab would only offer
  // a blank panel. It comes back the moment a folder is opened.
  sidebarTabs.setTabVisible('files', false);
  const workspaces = new WorkspaceController();

  const getCurrentFilePath = () => appStore.get('currentFilePath');
  const getCurrentFileName = () => {
    const filePath = getCurrentFilePath();
    if (!filePath) return i18n.t.untitled;
    return filePath.replace(/\\/g, '/').split('/').pop() || i18n.t.untitled;
  };
  const isUnsaved = () => appStore.get('hasUnsavedChanges');
  let imageStorageState: ImageStorageState = 'local';
  let imageStorageConversionInFlight = false;
  const imageStorageConversionBusy = () => {
    if (!imageStorageConversionInFlight) return false;
    toast(i18n.t.imageStorageConverting, 'info');
    return true;
  };
  const activeImageStorageMode = (): ImageStorageMode =>
    imageStorageState === 'mixed' ? 'local' : imageStorageState;
  const updateImageStorageState = (state: ImageStorageState) => {
    imageStorageState = state;
    i18n.setImageStorageMode(state);
  };

  eventManager.addCleanup(appStore.subscribe('currentFilePath', (path) => {
    titleBar.setFileName(getCurrentFileName());
    fileTree.setActiveFile(path);
  }));
  eventManager.addCleanup(appStore.subscribe('hasUnsavedChanges', (hasUnsavedChanges) => {
    titleBar.setUnsaved(hasUnsavedChanges);
  }));
  eventManager.addCleanup(appStore.subscribe('syncStatus', (status) => {
    statusBar?.updateSyncStatus(status);
  }));
  eventManager.addCleanup(appStore.subscribe('syncFileStatuses', (statuses) => {
    fileTree.updateSyncStatuses(statuses);
  }));

  // Initialize editor (use let + reassign to avoid referencing before init)
  let editorReady = false;

  /** Characters above which a document opens in source mode. Building one of
   *  1 MB in the WYSIWYG editor took about 5 s and 1.3 GB in WebKitGTK, and
   *  every keystroke after that around 100 ms. */
  const LARGE_DOC_CHARS = 500_000;
  /** The WYSIWYG editor does not hold the open document (it opened in source mode for being large). */
  let wysiwygStale = false;
  /** Source mode is on because a large document switched to it, not by choice. */
  let sourceForLargeDoc = false;
  let onContentChange: (() => void) | null = null;
  let editorInstance: Awaited<ReturnType<typeof createEditor>> | null = null;
  const markEditorReady = () => {
    requestAnimationFrame(() => {
      editorReady = true;
      onContentChange?.();
    });
  };
  const editor = await createEditor(root, defaultContent, (markdown) => {
    // Skip change tracking during initial editor creation
    if (!editorReady) return;

    const reallyChanged = fileManager.hasRealChanges(markdown);
    appStore.set('hasUnsavedChanges', reallyChanged);
    statusBar.updateWordCount(markdown);

    if (editorInstance) {
      const { line, col } = getCursorInfo(editorInstance.crepe);
      statusBar.updateCursorPosition(line, col);
    }

    // Schedule auto-save only if content actually changed
    if (reallyChanged) {
      fileManager.scheduleAutoSave(markdown);
    }

    // Notify content change listeners (e.g., TOC update)
    onContentChange?.();
  }, getCurrentFilePath, activeImageStorageMode, () => {
    toast(i18n.t.imageStorageUrlUploadRequired, 'warn');
  });
  editorInstance = editor;
  // Expose for testing/debugging
  (window as any).__editor = editor;
  // Mark editor as ready after initial setup to avoid false "unsaved" state
  markEditorReady();

  // Update cursor position on click/key navigation
  const updateCursorPos = () => {
    // `statusBar.viewMode` only flips *after* onViewModeToggle returns, so ask
    // the source editor itself which mode is on screen right now.
    if (sourceEditor.isVisible) {
      const { state } = sourceEditor.view;
      const line = state.doc.lineAt(state.selection.main.head);
      statusBar.updateCursorPosition(line.number, state.selection.main.head - line.from + 1);
      return;
    }
    if (editorInstance) {
      const { line, col } = getCursorInfo(editorInstance.crepe);
      statusBar.updateCursorPosition(line, col);
    }
  };
  eventManager.on(root, 'click', updateCursorPos);
  eventManager.on(root, 'keyup', (e) => {
    if (['ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight', 'Home', 'End', 'PageUp', 'PageDown'].includes(e.key)) {
      updateCursorPos();
    }
  });

  // Set base content for change tracking
  fileManager.setBaseContent(defaultContent, editor.getMarkdown());

  // Auto-save callback
  // Reset initial unsaved state
  appStore.set('hasUnsavedChanges', false);

  /** Keep the workspace index in step with what this editor wrote, so search
   *  and backlinks see a save at once rather than on the next refresh. */
  const noteSaved = () => {
    const path = getCurrentFilePath();
    if (path) workspaces.current?.index.update(path, fileManager.savedContent, fileManager.version);
  };

  fileManager.onAutoSave = () => {
    appStore.set('hasUnsavedChanges', false);
    noteSaved();
  };
  fileManager.setAutoSaveConfig(getAutoSaveConfig());

  // Initial word count
  statusBar.updateWordCount(defaultContent);

  // -- Document ownership across windows --
  // Several windows may run at once, but a document may only be edited in one
  // of them: they all auto-save, so two copies would overwrite each other. The
  // Rust side keeps the registry and focuses whichever window already owns a
  // file. A registry failure must never block editing, so it fails open.

  const inTauri = '__TAURI_INTERNALS__' in window;

  /** @returns false when another window owns the document (and has been raised). */
  const claimDocument = async (path: string): Promise<boolean> => {
    if (!inTauri) return true;
    try {
      const { invoke } = await import('@tauri-apps/api/core');
      return (await invoke<string>('claim_document', { path })) !== 'busy';
    } catch (err) {
      console.warn('[doc-registry] claim failed:', err);
      return true;
    }
  };

  const releaseDocument = async (path: string): Promise<void> => {
    if (!inTauri) return;
    try {
      const { invoke } = await import('@tauri-apps/api/core');
      await invoke('release_document', { path });
    } catch (err) {
      console.warn('[doc-registry] release failed:', err);
    }
  };

  /** Open the current document's folder in the OS file manager, with the file
   *  itself selected where the platform supports it. */
  const revealCurrentFile = async (): Promise<void> => {
    const filePath = getCurrentFilePath();
    if (!filePath) {
      toast(i18n.t.revealNoFile, 'warn');
      return;
    }
    try {
      const { invoke } = await import('@tauri-apps/api/core');
      await invoke('reveal_in_file_manager', { path: filePath });
    } catch (err) {
      console.error('[reveal] failed:', err);
      toast(i18n.t.revealFailed, 'error');
    }
  };

  const focusEditor = () => {
    if (sourceEditor.isVisible) sourceEditor.focus();
    else (root.querySelector('.ProseMirror') as HTMLElement | null)?.focus();
  };

  // -- Document navigation --
  //
  // Every document switch — a link followed, a file-tree click, Ctrl+O — goes
  // through `openFile`, so that is where history is recorded and where a saved
  // position is restored.

  const docHistory = new DocHistory();
  docHistory.onChange = () => {
    titleBar.setNavState(docHistory.canGoBack, docHistory.canGoForward);
    i18n.setMenuContext({ canGoBack: docHistory.canGoBack, canGoForward: docHistory.canGoForward });
  };

  /** Whichever element is actually scrolling the document right now. */
  const scrollerEl = (): HTMLElement =>
    sourceEditor.isVisible ? sourceEditor.view.scrollDOM : root;

  /** Where the reader is, in a form worth coming back to. An unsaved document
   *  has no path, and nothing to reopen, so it is not a place at all. */
  const captureLocation = (): DocLocation | null => {
    const path = getCurrentFilePath();
    return path ? { path, scrollTop: scrollerEl().scrollTop } : null;
  };

  /** Every heading in the document on screen, in order, paired with a way to
   *  scroll to it. The two modes hold the document in completely different
   *  shapes, so each supplies its own. */
  const documentHeadings = (): Array<{ text: string; scrollTo: () => void }> => {
    if (!sourceEditor.isVisible) {
      return getHeadings(editor.crepe).map((entry) => ({
        text: entry.text,
        scrollTo: () => scrollToPos(editor.crepe, entry.pos),
      }));
    }
    const found: Array<{ text: string; scrollTo: () => void }> = [];
    let inFence = false;
    sourceEditor.value.split('\n').forEach((text, index) => {
      // `# comment` inside a shell snippet is not a heading, and in a document
      // full of them the first false match would send the jump nowhere near.
      if (/^\s*(?:```|~~~)/.test(text)) inFence = !inFence;
      if (inFence) return;
      const heading = /^#{1,6}\s+(.*?)\s*#*\s*$/.exec(text);
      if (!heading) return;
      const line = index + 1;
      found.push({
        text: heading[1],
        scrollTo: () => {
          const view = sourceEditor.view;
          const pos = view.state.doc.line(line).from;
          view.dispatch({ selection: EditorSelection.single(pos), scrollIntoView: true });
          view.focus();
        },
      });
    });
    return found;
  };

  /** @returns false when no heading answers to that name. */
  const jumpToAnchor = (anchor: string): boolean => {
    const headings = documentHeadings();
    const index = findHeadingIndex(headings.map((h) => h.text), anchor);
    if (index === -1) return false;
    headings[index].scrollTo();
    return true;
  };

  /** `[设计](./design)` is ordinary Markdown for `design.md`, so an extension is
   *  worth a second guess before reporting the link as broken.
   *  @returns the path that exists, or null. */
  const existingMarkdownPath = async (path: string): Promise<string | null> => {
    // Outside Tauri there is no filesystem to ask; let the open attempt itself
    // fail, which at least reports something.
    if (!inTauri) return path;
    try {
      const storage = storageFor(path);
      for (const candidate of [path, `${path}.md`, `${path}.markdown`]) {
        if (await storage.stat(candidate)) return candidate;
      }
    } catch (err) {
      console.warn('[doc-link] existence check failed:', err);
      return path;
    }
    return null;
  };

  /** Follow a link that points inside the workspace: a heading in this
   *  document, another document, or a file the OS knows how to open. */
  const navigateToDocLink = async (href: string): Promise<void> => {
    const target = resolveDocLink(href, getCurrentFilePath());
    if (!target) {
      // A relative link with no saved document to resolve it against.
      toast(i18n.t.revealNoFile, 'warn');
      return;
    }

    if (target.kind === 'anchor') {
      const from = captureLocation();
      if (jumpToAnchor(target.anchor)) docHistory.push(from);
      else toast(i18n.t.docAnchorNotFound.replace('{anchor}', target.anchor), 'warn');
      return;
    }

    if (target.kind === 'file') {
      if (!(await openLocalPath(target.path))) {
        toast(i18n.t.tauriFeatureUnavailable, 'warn');
      }
      return;
    }

    const found = await existingMarkdownPath(target.path);
    if (!found) {
      const name = target.path.split('/').pop() || target.path;
      toast(i18n.t.docLinkNotFound.replace('{file}', name), 'warn');
      return;
    }
    await openFile(found, { anchor: target.anchor });
  };

  setDocLinkHandler((href) => {
    void navigateToDocLink(href);
  });
  eventManager.addCleanup(() => setDocLinkHandler(null));

  /** Put a freshly loaded document at the position the navigation asked for.
   *  Two frames, not one: the first lets ProseMirror lay the document out, the
   *  second lets whatever sized itself during that layout settle — only then is
   *  a remembered scroll offset pointing at the same text it did before. */
  const restoreView = (anchor?: string | null, scrollTop?: number): void => {
    if (scrollTop == null && !anchor) {
      root.scrollTop = 0;
      return;
    }
    requestAnimationFrame(() => requestAnimationFrame(() => {
      if (scrollTop != null) scrollerEl().scrollTop = scrollTop;
      else if (anchor && !jumpToAnchor(anchor)) {
        toast(i18n.t.docAnchorNotFound.replace('{anchor}', anchor), 'warn');
      }
    }));
  };

  /** A document whose storage refuses writes — a workspace opened off its
   *  offline cache, or the web build before "Edit" — can be read but not
   *  edited; everything else is editable. */
  const syncReadOnly = () => {
    const path = getCurrentFilePath();
    const readonly = !!path && hasStorageFor(path) && storageFor(path).readOnly;
    editor.setReadonly(readonly);
    sourceEditor.setReadonly(readonly);
    const workspace = workspaces.current;
    const gate = workspace && !workspace.offline ? editGate(workspace) : null;
    statusBar.setEditState(gate ? (gate.unlocked ? 'unlocked' : 'locked') : 'hidden');
    if (workspace && fileTree.readOnly !== workspaceReadOnly(workspace)) renderWorkspaceTree(workspace);
  };

  const workspaceReadOnly = (workspace: Workspace) =>
    hasStorageFor(workspace.rootPath) && storageFor(workspace.rootPath).readOnly;

  /** Put `content` on screen and record how the editor holding it serializes
   *  it as the baseline. A document above {@link LARGE_DOC_CHARS} skips the
   *  WYSIWYG editor and opens in source mode; the next ordinary document goes
   *  back to WYSIWYG if this is what switched away from it. */
  const showDocument = (content: string): void => {
    const large = content.length > LARGE_DOC_CHARS;
    if (large && statusBar.viewMode !== 'source' && statusBar.setViewMode('source')) {
      sourceForLargeDoc = true;
      statusBar.showMessage(i18n.t.largeDocSourceMode.replace('{size}', content.length.toLocaleString()), 'info', 6000);
    } else if (!large && sourceForLargeDoc) {
      // Emptied first, so switching back does not build the large document
      // in the WYSIWYG editor only to replace it right after.
      sourceEditor.value = '';
      statusBar.setViewMode('wysiwyg');
      sourceForLargeDoc = false;
    }
    if (large && sourceEditor.isVisible) {
      // Also releases the previous document's nodes.
      editor.setMarkdown('');
      wysiwygStale = true;
      fileManager.setNormalizedBaseline(content);
    } else {
      editor.setMarkdown(content);
      wysiwygStale = false;
      fileManager.setNormalizedBaseline(editor.getMarkdown());
    }
    if (sourceEditor.isVisible) sourceEditor.value = content;
  };

  /** Replace the document on screen with `content`, as the saved state. */
  const loadIntoEditor = (content: string, options?: { keepScroll?: boolean }) => {
    const scrollTop = scrollerEl().scrollTop;
    editorReady = false;  // Suppress onChange during load
    showDocument(content);
    updateImageStorageState(detectImageStorageState(editor.crepe) ?? 'local');
    if (options?.keepScroll) {
      requestAnimationFrame(() => { scrollerEl().scrollTop = scrollTop; });
    } else {
      root.scrollTop = 0;
    }
    statusBar.updateWordCount(content);
    updateToc();
    markEditorReady();
  };

  interface OpenOptions {
    /** A heading to land on once the document is loaded. */
    anchor?: string | null;
    /** A remembered scroll offset, for back/forward. Wins over `anchor`. */
    scrollTop?: number;
    /** False while replaying history, so going back does not record a step. */
    record?: boolean;
  }

  /** `cancelled` and `failed` are not the same thing to history: a prompt the
   *  user turned down leaves the entry exactly where it was, while a file that
   *  has since been moved or deleted has to be dropped. */
  type OpenResult = 'opened' | 'cancelled' | 'failed';

  // -- File operations --

  const openFile = async (path?: string, options?: OpenOptions): Promise<OpenResult> => {
    if (imageStorageConversionBusy()) return 'cancelled';

    const target = path ?? await fileManager.pickOpenPath();
    if (!target) return 'cancelled';
    if (WORKSPACE_EXT.test(target)) {
      await openWorkspaceFile(target);
      return 'cancelled';
    }

    // Captured before the prompts below, because it is the place being left.
    const from = captureLocation();

    // Already the document in this window — just put the cursor back in it
    // rather than reloading and re-prompting about unsaved changes. An anchor
    // still has somewhere to go: the heading is in the document on screen.
    if (target === getCurrentFilePath()) {
      if (options?.anchor) {
        if (jumpToAnchor(options.anchor)) {
          if (options.record !== false) docHistory.push(from);
        } else {
          toast(i18n.t.docAnchorNotFound.replace('{anchor}', options.anchor), 'warn');
        }
      } else {
        focusEditor();
      }
      return 'opened';
    }

    if (isUnsaved()) {
      if (!confirm(i18n.t.unsavedWarning)) return 'cancelled';
    }

    if (!(await claimDocument(target))) {
      toast(i18n.t.docOpenInAnotherWindow, 'warn');
      // Not `failed`: the file is perfectly fine, it is just being shown
      // elsewhere right now, and will be reachable again once that window
      // lets go of it.
      return 'cancelled';
    }

    const previousPath = getCurrentFilePath();
    // A remote document the index already holds opens from there, with no
    // round trip to the server; the version check after loading picks up
    // anything newer on the server the usual way.
    const indexed = isRemotePath(target) ? workspaces.current?.index.docs.get(target) : undefined;
    const known = indexed?.version ? { text: indexed.text, version: indexed.version } : undefined;
    const content = await fileManager.openFile(target, known);
    if (content === null) {
      // Claimed above but never loaded — hand it back, or this window would
      // block every later attempt to open a file it is not even showing.
      void releaseDocument(target);
      console.error('[file] open failed:', fileManager.lastError);
      toast(i18n.t.fileOpenFailed, 'error');
      return 'failed';
    }
    if (previousPath && previousPath !== target) {
      void releaseDocument(previousPath);
    }

    editorReady = false;  // Suppress onChange during load
    // Records the editor's own serialization as the baseline: reformatting by
    // the round-trip through its AST is not an edit, and without it the file
    // would open dirty and auto-save would write it back. Also hands source
    // mode its copy, or it would keep showing (and save) the previous file.
    showDocument(content);
    updateImageStorageState(detectImageStorageState(editor.crepe) ?? 'local');
    syncReadOnly();
    addRecentFile(target, isRemotePath(target) ? workspaces.current?.descriptor : undefined);
    if (options?.record !== false) docHistory.push(from);
    restoreView(options?.anchor, options?.scrollTop);
    statusBar.updateWordCount(content);
    updateToc();
    markEditorReady();
    if (known) void checkExternalChange().catch((err) => console.warn('[file] version check failed:', err));
    return 'opened';
  };

  /** Replay one history entry. Same document, different place in it — an anchor
   *  jump — needs no reload, only the scroll offset back. */
  const restoreLocation = async (entry: DocLocation): Promise<OpenResult> => {
    if (entry.path === getCurrentFilePath()) {
      scrollerEl().scrollTop = entry.scrollTop;
      return 'opened';
    }
    return openFile(entry.path, { scrollTop: entry.scrollTop, record: false });
  };

  /** `cancelled` deliberately does nothing at all: the user turned down the
   *  unsaved-changes prompt, so the step they asked for never happened and the
   *  entry has to still be there when they try again. */
  const goBack = async (): Promise<void> => {
    const entry = docHistory.peekBack();
    if (!entry) return;
    const from = captureLocation();
    const result = await restoreLocation(entry);
    if (result === 'opened') docHistory.commitBack(from);
    else if (result === 'failed') docHistory.dropBack();
  };

  const goForward = async (): Promise<void> => {
    const entry = docHistory.peekForward();
    if (!entry) return;
    const from = captureLocation();
    const result = await restoreLocation(entry);
    if (result === 'opened') docHistory.commitForward(from);
    else if (result === 'failed') docHistory.dropForward();
  };

  const browserHistory = isWeb() ? mirrorToBrowserHistory(docHistory, { back: goBack, forward: goForward }) : null;
  if (browserHistory) eventManager.addCleanup(() => browserHistory.dispose());

  /** Every back/forward trigger goes through here, so on the web the
   *  browser's history and the app's stay one stack. */
  const navigate = (direction: 'back' | 'forward') => {
    if (browserHistory) browserHistory.go(direction);
    else void (direction === 'back' ? goBack() : goForward());
  };

  titleBar.onNavigate = navigate;

  // Mouse back/forward. Handled on mousedown, and the default suppressed on
  // both events: the WebView otherwise reads them as browser history and
  // navigates away from the app itself.
  eventManager.on(window, 'mousedown', (e) => {
    if (e.button !== 3 && e.button !== 4) return;
    e.preventDefault();
    navigate(e.button === 3 ? 'back' : 'forward');
  });
  eventManager.on(window, 'auxclick', (e) => {
    if (e.button === 3 || e.button === 4) e.preventDefault();
  });

  const getContent = () => {
    return sourceEditor.isVisible ? sourceEditor.value : editor.getMarkdown();
  };

  // In source mode the text *is* the document: rewriting a line the user just
  // typed back to how the file used to spell it would undo their edit. The
  // WYSIWYG editor has no such claim on its output, so there it applies.
  fileManager.sourcePreserver = (original, generated) => (
    sourceEditor.isVisible ? generated : editor.preserveSource(original, generated)
  );

  fileManager.resolveConflict = async (fileName, mine, theirs) => {
    const { showMergeModal } = await import('../sync/merge-modal');
    return showMergeModal(fileName, mine, theirs);
  };
  fileManager.onSavedContentReplaced = (content) => {
    loadIntoEditor(content, { keepScroll: true });
  };

  const saveAs = async (): Promise<boolean> => {
    if (imageStorageConversionBusy() || !platform.localFiles) return false;

    // Pick the destination first: writing over a file another window is editing
    // would be exactly the double-edit the registry exists to prevent.
    const target = await fileManager.pickSavePath();
    if (!target) return false;

    const previousPath = getCurrentFilePath();
    if (target !== previousPath && !(await claimDocument(target))) {
      toast(i18n.t.docOpenInAnotherWindow, 'warn');
      return false;
    }

    const success = await fileManager.saveAs(getContent(), target);
    if (success) {
      if (previousPath && previousPath !== target) {
        void releaseDocument(previousPath);
      }
      fileTree.setActiveFile(getCurrentFilePath());
    }
    return success;
  };

  const reportSaveFailure = () => {
    const err = fileManager.lastError;
    if (!err) return;
    console.error('[file] save failed:', err);
    toast(err instanceof ReadOnlyStorageError ? i18n.t.workspaceReadOnly : i18n.t.saveFailed, 'error');
  };

  const saveFile = async () => {
    // No path yet → this is really a "Save As"; route it through the version
    // that checks ownership instead of FileManager's built-in fallback.
    if (!getCurrentFilePath()) {
      if (!(await saveAs())) {
        reportSaveFailure();
        return;
      }
    } else if (!(await fileManager.saveFile(getContent()))) {
      reportSaveFailure();
      return;
    }

    noteSaved();

    // Upload to WebDAV after save
    const filePath = getCurrentFilePath();
    if (filePath) {
      // What was written, not what the editor produced — the two differ once
      // untouched blocks are handed back in their original spelling, and the
      // remote copy has to match the local file byte for byte.
      syncManager.uploadFile(filePath, fileManager.savedContent).catch((err) => {
        console.error('[sync] upload after save failed:', err);
        toast(i18n.t.syncUploadFailed, 'error');
      });
    }
  };

  const newFile = () => {
    // An untitled document could only be saved to a local file.
    if (imageStorageConversionBusy() || !platform.localFiles) return;
    if (isUnsaved()) {
      if (!confirm(i18n.t.unsavedWarning)) return;
    }
    // The window is letting go of the document, so another one may take it.
    const previousPath = getCurrentFilePath();
    if (previousPath) void releaseDocument(previousPath);
    fileManager.newFile();
    syncReadOnly();
    const newContent = '# Untitled\n\n';
    editorReady = false;  // Suppress onChange during load
    editor.setMarkdown(newContent);
    if (sourceEditor.isVisible) sourceEditor.value = newContent;
    updateImageStorageState('local');
    root.scrollTop = 0;
    fileManager.setBaseContent(newContent, editor.getMarkdown());
    markEditorReady();
  };

  setLinkCandidateSource(() => {
    const workspace = workspaces.current;
    const docPath = getCurrentFilePath();
    if (!workspace || !docPath || !workspace.contains(docPath)) return null;
    const candidates = [...workspace.index.files.values()]
      .filter((f) => !f.isDir)
      .map((f) => ({ path: f.path, label: workspace.index.docs.get(f.path)?.title ?? f.name }));
    return { candidates, docPath };
  });

  const knowledgeViews = installKnowledgeViews({
    sidebarTabs,
    fileTree,
    workspaces,
    getCurrentPath: getCurrentFilePath,
    open: (path, anchor) => { void openFile(path, { anchor }); },
    back: () => navigate('back'),
    forward: () => navigate('forward'),
    onCurrentChange: (listener) => appStore.subscribe('currentFilePath', () => listener()),
  });
  const refreshKnowledgeViews = knowledgeViews.refresh;
  eventManager.addCleanup(appStore.subscribe('currentFilePath', () => refreshKnowledgeViews()));

  const renderWorkspaceTree = (workspace: Workspace) => {
    fileTree.readOnly = workspaceReadOnly(workspace);
    fileTree.render(workspace.tree());
    fileTree.setActiveFile(getCurrentFilePath());
    refreshKnowledgeViews();
    // A refresh may have picked up an outside edit of the open document.
    void checkExternalChange().catch((err) => console.warn('[file] external change check failed:', err));
  };

  workspaces.onOpened = (workspace) => {
    addRecentWorkspace(workspace.descriptor, workspace.name);
    localStorage.setItem(LAST_WORKSPACE_KEY, JSON.stringify(workspace.descriptor));
    updateSyncUi();
    sidebarEl.classList.add('open');
    sidebarTabs.setTabVisible('files', true);
    renderWorkspaceTree(workspace);
    sidebarTabs.setActiveTab('files');
  };
  workspaces.onIndexChanged = renderWorkspaceTree;
  workspaces.onRefreshError = (err) => {
    console.warn('[workspace] refresh failed:', err);
    toast(i18n.t.fileTreeRefreshFailed, 'warn');
  };
  eventManager.addCleanup(() => workspaces.close());

  const openFolderByPath = async (dirPath: string) => {
    try {
      await workspaces.openLocal(dirPath);
    } catch (err) {
      console.error('[file] open folder failed:', err);
      toast(i18n.t.folderOpenFailed, 'error');
    }
  };

  workspaces.prepare = prepareRemote;
  workspaces.beforeRefresh = async (workspace) => {
    await reconnect(workspace);
    syncReadOnly();
  };

  const openWorkspace = async (descriptor: WorkspaceDescriptor) => {
    try {
      await workspaces.open(descriptor);
      syncReadOnly();
    } catch (err) {
      console.error('[workspace] open failed:', err);
      toast(descriptor.backend === 'local' ? i18n.t.folderOpenFailed : i18n.t.remoteWorkspaceOpenFailed, 'error');
    }
  };

  const openWorkspaceFile = async (path: string) => {
    let descriptor: WorkspaceDescriptor;
    try {
      descriptor = await readWorkspaceFile(path);
    } catch (err) {
      console.error('[workspace] workspace file unreadable:', err);
      toast(i18n.t.workspaceFileFailed, 'error');
      return;
    }
    await openWorkspace(descriptor);
  };

  const saveCurrentWorkspaceFile = async () => {
    const workspace = workspaces.current;
    if (!workspace) {
      toast(i18n.t.noWorkspaceOpen, 'warn');
      return;
    }
    try {
      if (await saveWorkspaceFile(workspace)) toast(i18n.t.workspaceFileSaved, 'info');
    } catch (err) {
      console.error('[workspace] save workspace file failed:', err);
      toast(i18n.t.workspaceFileFailed, 'error');
    }
  };

  const recentDetail = (item: RecentItem): string => {
    if (item.kind === 'workspace') {
      const d = item.descriptor;
      return d.backend === 'webdav' ? `${d.username}@${d.server}${d.root}` : d.root;
    }
    if (!isRemotePath(item.path)) return item.path;
    const ws = item.workspace;
    return `${ws ? `${ws.username}@${ws.server}` : ''}${item.path.slice(rootPrefix(item.path).length)}`;
  };

  const openRecent = async () => {
    const chosen = await showPicker<RecentItem>({
      placeholder: i18n.t.recentPlaceholder,
      emptyText: i18n.t.recentEmpty,
      items: (query) => {
        const q = query.trim().toLowerCase();
        return listRecent()
          .map((item) => ({
            label: item.kind === 'workspace' ? item.label : baseName(item.path),
            detail: recentDetail(item),
            icon: item.kind === 'file' ? '📄' : item.descriptor.backend === 'webdav' ? '🌐' : '📁',
            value: item,
          }))
          .filter((row) => !q || `${row.label} ${row.detail}`.toLowerCase().includes(q));
      },
    });
    if (!chosen) return;
    const label = chosen.kind === 'workspace' ? chosen.label : baseName(chosen.path);
    const drop = () => {
      removeRecent(chosen);
      toast(i18n.t.recentUnavailable.replace('{name}', label), 'warn');
    };
    if (chosen.kind === 'workspace') {
      try {
        await workspaces.open(chosen.descriptor);
        syncReadOnly();
      } catch (err) {
        console.error('[recent] workspace open failed:', err);
        drop();
      }
      return;
    }
    if (!hasStorageFor(chosen.path)) {
      if (!chosen.workspace) {
        drop();
        return;
      }
      await openWorkspace(chosen.workspace);
      if (!hasStorageFor(chosen.path)) return;
    }
    if ((await openFile(chosen.path)) === 'failed') removeRecent(chosen);
  };

  /** Reopen the workspace that was open when the app last ran. Quiet on
   *  failure: the folder may be gone or the password prompt dismissed, and
   *  neither should greet the user with an error on launch. */
  const restoreLastWorkspace = async () => {
    const saved = localStorage.getItem(LAST_WORKSPACE_KEY);
    if (!saved || workspaces.current) return;
    try {
      await workspaces.open(JSON.parse(saved) as WorkspaceDescriptor);
      syncReadOnly();
    } catch (err) {
      console.warn('[workspace] could not restore the last workspace:', err);
      if (err instanceof Error && err.message.startsWith('not-a-directory')) localStorage.removeItem(LAST_WORKSPACE_KEY);
    }
  };

  const openRemoteWorkspace = async () => {
    const descriptor = await chooseRemoteWorkspace().catch((err) => {
      console.error('[workspace] remote selection failed:', err);
      toast(i18n.t.remoteWorkspaceOpenFailed, 'error');
      return null;
    });
    if (descriptor) await openWorkspace(descriptor);
  };

  const openFolder = async () => {
    const dir = await workspaces.pickLocalFolder().catch(() => null);
    if (dir) await openFolderByPath(dir);
  };

  // File tree click handler
  fileTree.onFileSelect = (path) => {
    openFile(path);
  };


  // -- WebDAV Sync --
  const syncManager = new SyncManager(appStore);
  syncManager.onRemoteChanged = async (fileName) => {
    return confirm(i18n.t.remoteFileUpdated.replace('{file}', fileName))
      ? 'download' : 'ignore';
  };
  syncManager.onConflict = async (fileName, localContent, remoteContent) => {
    const { showMergeModal } = await import('../sync/merge-modal');
    return showMergeModal(fileName, localContent, remoteContent);
  };
  syncManager.onAuthRequired = (server, username) => promptPassword(server, username);
  syncManager.init();
  /** The "Remote" tab browses the per-file sync server. Inside a remote
   *  workspace the file tree already is that server, and per-file sync of a
   *  remote document makes no sense, so both step aside. */
  const updateSyncUi = () => {
    const inRemoteWorkspace = workspaces.current?.isRemote ?? false;
    fileTree.syncEnabled = syncManager.isConfigured && !inRemoteWorkspace;
    sidebarTabs.setTabVisible('remote', syncManager.isConfigured && !inRemoteWorkspace);
    const workspace = workspaces.current;
    i18n.setMenuContext({
      workspaceOpen: !!workspace,
      giteaConfigured: !!workspace && !!getWorkspaceSettings(workspace.descriptor).gitea?.url,
      syncEnabled: syncManager.isConfigured && !inRemoteWorkspace,
    });
  };
  updateSyncUi();
  statusBar.onSyncClick = () => syncManager.sync();

  // File tree sync callbacks
  const markFileForSync = async (path: string) => {
    if (!syncManager.isConfigured) return;
    const config = (await import('../sync/sync-config')).getSyncConfig();
    if (!config) return;
    // Show remote folder picker for user to choose destination
    const { showRemoteFolderPicker } = await import('../sync/remote-folder-picker');
    const remoteFolder = await showRemoteFolderPicker(syncManager.webdavClient, config.remotePath || '/');
    if (!remoteFolder) return;
    const fileName = path.replace(/\\/g, '/').split('/').pop() || '';
    const remotePath = remoteFolder.replace(/\/+$/, '') + '/' + fileName;
    await syncManager.markForSync(path, remotePath);
  };

  const closeCurrentDocument = () => {
    const previous = getCurrentFilePath();
    if (previous) void releaseDocument(previous);
    fileManager.newFile();
    loadIntoEditor('');
    syncReadOnly();
  };

  installTreeActions({
    workspaces,
    fileTree,
    getCurrentPath: getCurrentFilePath,
    openFile: (path) => openFile(path),
    saveIfDirty: async () => {
      if (isUnsaved() && getCurrentFilePath()) await saveFile();
      return !isUnsaved();
    },
    relocateCurrent: async (path) => {
      const previous = getCurrentFilePath();
      if (!previous || previous === path) return;
      await claimDocument(path);
      void releaseDocument(previous);
      fileManager.relocate(path);
      await fileManager.dismissExternalChange();
    },
    reloadCurrent: async () => {
      const content = await fileManager.reloadFile();
      if (content !== null) loadIntoEditor(content, { keepScroll: true });
    },
    closeCurrent: closeCurrentDocument,
    syncFile: (path) => { void markFileForSync(path); },
    unsyncFile: (path) => syncManager.unmarkSync(path),
  });

  // Re-init sync when config changes in settings
  setOnSyncConfigChange(() => {
    syncManager.restart();
    updateSyncUi();
    initRemoteTree();
  });

  setOnAutoSaveConfigChange(() => {
    fileManager.setAutoSaveConfig(getAutoSaveConfig());
  });

  // -- Theme --

  /** Pass the theme on to the window's title bar and menu bar, which the OS
   *  draws and the page's CSS cannot reach. */
  const syncWindowTheme = () => {
    if (!inTauri) return;
    const theme = document.documentElement.getAttribute('data-theme') === 'dark' ? 'dark' : 'light';
    import('@tauri-apps/api/core')
      .then(({ invoke }) => invoke('set_window_theme', { theme }))
      .catch((err) => console.warn('[theme] window theme not applied:', err));
  };

  const toggleTheme = () => {
    const html = document.documentElement;
    const current = html.getAttribute('data-theme');
    html.setAttribute('data-theme', current === 'dark' ? 'light' : 'dark');
    localStorage.setItem('theme', html.getAttribute('data-theme')!);
    statusBar.updateThemeIcon();
    syncWindowTheme();
  };

  const savedTheme = localStorage.getItem('theme');
  if (savedTheme) {
    document.documentElement.setAttribute('data-theme', savedTheme);
  } else if (window.matchMedia('(prefers-color-scheme: dark)').matches) {
    document.documentElement.setAttribute('data-theme', 'dark');
  }
  statusBar.updateThemeIcon();
  syncWindowTheme();

  // -- Search bar --
  const searchBar = new SearchBar(root);
  searchBar.setEditor(editor.crepe);

  // -- Zoom (editor content only) --
  const zoom = new ZoomController(root, (pct) => statusBar?.updateZoom(pct));
  eventManager.on(root, 'wheel', (e) => {
    if (!(e.ctrlKey || e.metaKey)) return;
    e.preventDefault();
    if (e.deltaY < 0) zoom.zoomIn();
    else zoom.zoomOut();
  }, { passive: false });

  // -- TOC --
  const toc = new TableOfContents(sidebarTabs.tocEl);
  toc.onHeadingClick = (pos) => {
    scrollToPos(editor.crepe, pos);
  };

  // Update TOC on content changes (debounced)
  let tocTimer: ReturnType<typeof setTimeout> | null = null;
  const updateToc = () => {
    if (tocTimer) clearTimeout(tocTimer);
    tocTimer = setTimeout(() => {
      const headings = getHeadings(editor.crepe);
      toc.update(headings);
    }, 300);
  };
  // Wire up TOC updates on content change
  onContentChange = updateToc;
  // Initial TOC
  updateToc();

  // -- Remote file tree --
  const remoteTree = new RemoteFileTree(sidebarTabs.remoteEl);
  remoteTree.onDownload = async (remotePath, fileName) => {
    // Ask user where to save
    const { save: saveDlg } = await import('@tauri-apps/plugin-dialog');
    const { writeTextFile } = await import('@tauri-apps/plugin-fs');
    const localPath = await saveDlg({
      defaultPath: fileName,
      filters: [{ name: 'Markdown', extensions: ['md', 'markdown'] }],
    });
    if (!localPath) return;
    await syncManager.downloadAndMap(remotePath, localPath);
    // Open the downloaded file
    await openFile(localPath);
  };

  // Initialize remote tree when sync is configured
  /** Connects (and so reads the password) only when the tab is opened. */
  const initRemoteTree = async () => {
    if (!syncManager.isConfigured) return;
    await syncManager.ready;
    const config = (await import('../sync/sync-config')).getSyncConfig();
    remoteTree.setClient(syncManager.webdavClient, config?.remotePath || '/');
  };

  // Refresh remote tree when switching to Remote tab
  sidebarTabs.onTabChange = (tab) => {
    if (tab === 'remote' && syncManager.isConfigured) {
      initRemoteTree().then(() => remoteTree.refresh()).catch((err) => {
        console.error('[remote] refresh failed:', err);
        toast(i18n.t.remoteRefreshFailed, 'error');
      });
    }
  };

  // -- Sidebar --

  const toggleSidebar = () => {
    sidebarEl.classList.toggle('open');
  };

  // Where the sidebar is a drawer over the text (see the narrow layout in
  // global.css), it gets out of the way once a document is chosen.
  const drawerLayout = window.matchMedia('(max-width: 768px)');
  const backdrop = document.createElement('div');
  backdrop.className = 'sidebar-backdrop';
  backdrop.addEventListener('click', () => sidebarEl.classList.remove('open'));
  sidebarEl.after(backdrop);
  eventManager.addCleanup(() => backdrop.remove());
  titleBar.onToggleSidebar = toggleSidebar;
  eventManager.addCleanup(appStore.subscribe('currentFilePath', () => {
    if (drawerLayout.matches) sidebarEl.classList.remove('open');
  }));
  eventManager.addCleanup(installTouchBlockHandle(root));

  // -- Source / WYSIWYG toggle --

  // Source mode lives *inside* #editor-root, as a sibling of `.milkdown`. It
  // used to hang off #workspace, which left #editor-root as an empty sliver
  // beside it — and the find bar, being anchored to #editor-root, got squeezed
  // into the top-left corner and clipped.
  // Counting words walks the whole text, about 30 ms per keystroke for a
  // 1 MB document, so source mode counts once typing pauses.
  let wordCountTimer: ReturnType<typeof setTimeout> | undefined;
  const sourceEditor = new SourceEditor(root, (value) => {
    const reallyChanged = fileManager.hasRealChanges(value);
    appStore.set('hasUnsavedChanges', reallyChanged);
    clearTimeout(wordCountTimer);
    wordCountTimer = setTimeout(() => statusBar.updateWordCount(value), 300);
    if (reallyChanged) {
      fileManager.scheduleAutoSave(value);
    }
  });
  searchBar.setSourceEditor(sourceEditor);

  statusBar.onViewModeToggle = (mode) => {
    if (imageStorageConversionBusy()) return false;

    const editorDiv = root.querySelector('.milkdown') as HTMLElement || root.firstElementChild as HTMLElement;
    if (mode === 'source') {
      // Switch to source mode. The WYSIWYG document is untouched, so its undo
      // stack stays valid and is still there on the way back; the source
      // editor starts a fresh one (see `SourceEditor`'s `value` setter).
      sourceEditor.value = editor.getMarkdown();
      if (editorDiv) editorDiv.style.display = 'none';
      sourceEditor.show();
      sourceEditor.focus();
    } else {
      // Switch back to WYSIWYG. The text may have been edited, so it is folded
      // into the undo stack as one step instead of replacing the document
      // behind history's back. Skipped when nothing changed, which would
      // otherwise leave a Ctrl+Z that visibly does nothing.
      const md = sourceEditor.value;
      sourceEditor.hide();
      if (editorDiv) editorDiv.style.display = '';
      if (wysiwygStale) {
        // The WYSIWYG editor never held this document (it was too large), so
        // there is no earlier state an undo step could go back to.
        editor.setMarkdown(md);
        wysiwygStale = false;
        sourceForLargeDoc = false;
      } else if (md !== editor.getMarkdown()) {
        editor.setMarkdown(md, { addToHistory: true });
      }
      updateImageStorageState(detectImageStorageState(editor.crepe) ?? imageStorageState);
    }
    searchBar.setTarget(mode === 'source' ? 'source' : 'wysiwyg');
    updateCursorPos();
    return true;
  };

  eventManager.addCleanup(() => {
    clearTimeout(wordCountTimer);
    sourceEditor.destroy();
  });

  // -- Status bar callbacks --

  statusBar.onThemeToggle = toggleTheme;
  // Loaded on first use: the HTML exporter pulls in marked and every
  // highlight.js language, about a third of the bundle otherwise parsed at startup.
  const exportCurrentAsHTML = async () => {
    const theme = (document.documentElement.getAttribute('data-theme') || 'light') as 'light' | 'dark';
    try {
      const { exportHTML } = await import('../file/export-html');
      await exportHTML(getContent(), theme, getCurrentFileName());
    } catch (err) {
      console.error('[export] html failed:', err);
      toast(i18n.t.exportFailed, 'error');
    }
  };
  statusBar.onExport = async (format) => {
    if (format === 'html') await exportCurrentAsHTML();
  };

  // -- Per-document image storage --
  const changeImageStorage = async (target: ImageStorageMode) => {
    if (statusBar.viewMode === 'source') {
      toast(i18n.t.imageStorageWysiwygOnly, 'warn');
      updateImageStorageState(imageStorageState);
      return;
    }
    const before = detectImageStorageState(editor.crepe);
    if (target === 'local' && before && before !== 'local' && !getCurrentFilePath()) {
      toast(i18n.t.localizeSaveFirst, 'warn');
      updateImageStorageState(before);
      return;
    }
    if (imageStorageConversionInFlight) {
      toast(i18n.t.imageStorageConverting, 'info');
      updateImageStorageState(imageStorageState);
      return;
    }
    imageStorageConversionInFlight = true;
    try {
      const result = await convertImageStorage(editor.crepe, getCurrentFilePath, target);
      const detected = detectImageStorageState(editor.crepe) ?? target;
      updateImageStorageState(detected);
      if (result.unsupported > 0) {
        toast(i18n.t.imageStorageUrlUploadRequired, 'warn');
        return;
      }
      const message = i18n.t.imageStorageConverted
        .replace('{n}', String(result.converted))
        .replace('{f}', String(result.failed));
      toast(message, result.failed ? 'warn' : 'info');
    } catch (err) {
      console.error('[image] storage conversion failed:', err);
      updateImageStorageState(imageStorageState);
      toast(i18n.t.imageStorageConversionFailed, 'error');
    } finally {
      imageStorageConversionInFlight = false;
    }
  };

  // -- Workspace navigation --

  const requireWorkspace = (): Workspace | null => {
    const workspace = workspaces.current;
    if (!workspace) toast(i18n.t.noWorkspaceOpen, 'warn');
    return workspace;
  };

  const showQuickOpen = async () => {
    const workspace = requireWorkspace();
    if (!workspace) return;
    const rel = (path: string) => workspace.index.relative(path);
    const chosen = await showPicker<{ path: string; heading: string | null }>({
      placeholder: i18n.t.quickOpenPlaceholder,
      emptyText: i18n.t.quickOpenEmpty,
      items: (query) => rankQuickOpen(workspace.index.docs.values(), query, rel).map((hit) => ({
        label: hit.heading ? `${hit.doc.title} › ${hit.heading}` : hit.doc.title,
        detail: rel(hit.doc.path),
        icon: hit.heading ? '#' : '📄',
        value: { path: hit.doc.path, heading: hit.heading },
      })),
    });
    if (chosen) await openFile(chosen.path, { anchor: chosen.heading });
  };

  const showWorkspaceSearch = async () => {
    const workspace = requireWorkspace();
    if (!workspace) return;
    let lastQuery = '';
    const chosen = await showPicker<{ path: string; occurrence: number }>({
      placeholder: i18n.t.workspaceSearchPlaceholder,
      emptyText: i18n.t.workspaceSearchEmpty,
      debounce: 150,
      items: (query) => {
        lastQuery = query.trim();
        return searchText(workspace.index.docs.values(), query).map((hit) => ({
          label: hit.snippet,
          detail: `${workspace.index.relative(hit.doc.path)}:${hit.line}`,
          value: { path: hit.doc.path, occurrence: hit.occurrence },
        }));
      },
    });
    if (!chosen) return;
    if ((await openFile(chosen.path)) !== 'opened') return;
    // After the document has been laid out, or the matches have nowhere to go.
    requestAnimationFrame(() => requestAnimationFrame(() => searchBar.searchFor(lastQuery, chosen.occurrence)));
  };

  const openDailyNote = async () => {
    const workspace = requireWorkspace();
    if (!workspace) return;
    try {
      const path = await ensureDailyNote(workspace);
      fileTree.reveal(path);
      await openFile(path);
    } catch (err) {
      console.error('[workspace] daily note failed:', err);
      toast(i18n.t.dailyNoteFailed, 'error');
    }
  };

  const openGiteaHistory = async (path = getCurrentFilePath()) => {
    const workspace = requireWorkspace();
    if (!workspace || !path) return;
    if (!workspace.contains(path)) {
      toast(i18n.t.giteaNotInWorkspace, 'warn');
      return;
    }
    const gitea = getWorkspaceSettings(workspace.descriptor).gitea;
    if (!gitea?.url) {
      toast(i18n.t.giteaNotConfigured, 'warn');
      return;
    }
    const url = giteaHistoryUrl(gitea.url, gitea.branch, workspace.index.relative(path));
    try {
      const { invoke } = await import('@tauri-apps/api/core');
      await invoke('open_url', { url });
    } catch (err) {
      console.error('[gitea] open failed:', err);
      toast(i18n.t.tauriFeatureUnavailable, 'warn');
    }
  };

  const openWorkspaceSettings = async () => {
    const workspace = requireWorkspace();
    if (workspace && await editWorkspaceSettings(workspace)) {
      refreshKnowledgeViews();
      updateSyncUi();
    }
  };

  {
    const previousExtra = fileTree.extraMenuItems;
    fileTree.extraMenuItems = (node) => {
      const items = previousExtra?.(node) ?? [];
      const gitea = workspaces.current && getWorkspaceSettings(workspaces.current.descriptor).gitea;
      return gitea?.url ? [...items, { label: i18n.t.menuGiteaHistory, action: () => { void openGiteaHistory(node.path); } }] : items;
    };
  }

  /** Jump to the "My Notes" section, appending it when the document has none.
   *  Both languages' spelling count, so switching the UI language does not
   *  start a second section. */
  const goToAnnotations = () => {
    if (!getCurrentFilePath() && !isUnsaved()) return;
    const names = [...new Set([i18n.t.annotationHeading, ...Object.values(locales).map((l) => l.annotationHeading)])];
    const headings = documentHeadings();
    const found = headings.findIndex((h) => names.includes(h.text.trim()));
    if (found !== -1) {
      headings[found].scrollTo();
      return;
    }
    const content = getContent().replace(/\s*$/, '');
    const next = `${content}\n\n## ${i18n.t.annotationHeading}\n\n`;
    if (sourceEditor.isVisible) {
      const view = sourceEditor.view;
      view.dispatch({ changes: { from: 0, to: view.state.doc.length, insert: next }, selection: { anchor: next.length }, scrollIntoView: true });
      view.focus();
      return;
    }
    editor.setMarkdown(next, { addToHistory: true });
    requestAnimationFrame(() => {
      const after = documentHeadings();
      const index = after.findIndex((h) => names.includes(h.text.trim()));
      if (index !== -1) after[index].scrollTo();
      editor.crepe.editor.action((ctx) => {
        const view = ctx.get(editorViewCtx);
        view.dispatch(view.state.tr.setSelection(TextSelection.atEnd(view.state.doc)).scrollIntoView());
        view.focus();
      });
    });
  };

  statusBar.onEditToggle = async () => {
    const workspace = workspaces.current;
    const gate = workspace ? editGate(workspace) : null;
    if (!gate) return;
    // Leaving edit mode must not strand an edit that was never written.
    if (gate.unlocked && isUnsaved()) await saveFile();
    if (gate.unlocked && isUnsaved()) return;
    gate.unlocked = !gate.unlocked;
    syncReadOnly();
  };

  // -- Keyboard shortcuts --

  const shortcutManager = new ShortcutManager({
    save: saveFile,
    saveAs,
    open: () => { if (platform.localFiles) void openFile(); else void showQuickOpen(); },
    newFile,
    toggleSidebar,
    toggleTheme,
    exportMenu: () => {
      const exportBtn = document.querySelector(
        '.statusbar-btn[title*="Export"]',
      ) as HTMLButtonElement;
      exportBtn?.click();
    },
    find: () => searchBar.show(false),
    findReplace: () => searchBar.show(true),
    zoomIn: () => zoom.zoomIn(),
    zoomOut: () => zoom.zoomOut(),
    zoomReset: () => zoom.reset(),
    localizeImages: () => { if (platform.localFiles) void changeImageStorage('local'); },
    navBack: () => navigate('back'),
    navForward: () => navigate('forward'),
    quickOpen: () => { void showQuickOpen(); },
    searchWorkspace: () => { void showWorkspaceSearch(); },
  });
  shortcutManager.init();
  eventManager.addCleanup(() => shortcutManager.dispose());

  // Warn before leaving with unsaved changes
  eventManager.on(window, 'beforeunload', (e) => {
    if (isUnsaved()) {
      e.preventDefault();
    }
  });

  // -- External file change detection & file tree refresh on window focus --
  let focusRefreshTimer: ReturnType<typeof setTimeout> | null = null;
  /** Someone else (often an AI agent) changed the open document. With nothing
   *  unsaved here, simply show their version; otherwise merge the two. */
  let externalCheckRunning = false;
  const checkExternalChange = async () => {
    const filePath = getCurrentFilePath();
    if (!filePath || externalCheckRunning || imageStorageConversionInFlight) return;
    externalCheckRunning = true;
    try {
      if (!(await fileManager.checkExternalChange())) return;
      if (!isUnsaved()) {
        const content = await fileManager.reloadFile();
        if (content !== null && getCurrentFilePath() === filePath) {
          loadIntoEditor(content, { keepScroll: true });
          statusBar.showMessage(i18n.t.fileReloadedExternal, 'info');
        }
        return;
      }
      const stored = await fileManager.readStored();
      if (!stored || getCurrentFilePath() !== filePath) return;
      const { showMergeModal } = await import('../sync/merge-modal');
      const merged = await showMergeModal(baseName(filePath), getContent(), stored.text);
      if (getCurrentFilePath() !== filePath) return;
      if (merged === null) {
        // Keep the local edits; the next save will ask again.
        await fileManager.dismissExternalChange();
        return;
      }
      fileManager.adoptVersion(stored.version);
      loadIntoEditor(merged, { keepScroll: true });
      // What is stored is their version; the merge is an unsaved edit on top.
      fileManager.setBaseContent(stored.text);
      appStore.set('hasUnsavedChanges', merged !== stored.text);
      if (merged !== stored.text) fileManager.scheduleAutoSave(merged);
    } finally {
      externalCheckRunning = false;
    }
  };

  const refreshOnFocus = async () => {
    if (imageStorageConversionInFlight) return;
    try {
      await checkExternalChange();
      await workspaces.refresh();
    } catch (err) {
      console.warn('[file] external change check failed:', err);
      statusBar.showMessage(i18n.t.externalChangeCheckFailed, 'warn');
      toast(i18n.t.externalChangeCheckFailed, 'warn');
    }
  };
  eventManager.on(window, 'focus', () => {
    if (focusRefreshTimer) clearTimeout(focusRefreshTimer);
    focusRefreshTimer = setTimeout(() => {
      focusRefreshTimer = null;
      refreshOnFocus().catch((err) => {
        console.warn('[file] external change check failed:', err);
        statusBar.showMessage(i18n.t.externalChangeCheckFailed, 'warn');
        toast(i18n.t.externalChangeCheckFailed, 'warn');
      });
    }, 500);
  });

  eventManager.addCleanup(() => {
    if (tocTimer) {
      clearTimeout(tocTimer);
      tocTimer = null;
    }
    if (focusRefreshTimer) {
      clearTimeout(focusRefreshTimer);
      focusRefreshTimer = null;
    }
    syncManager.stop();
  });

  eventManager.on(window, 'pagehide', () => {
    eventManager.cleanup();
  }, { once: true });

  if (import.meta.hot) {
    import.meta.hot.dispose(() => {
      eventManager.cleanup();
    });
  }

  // -- Tauri menu events --
  if ('__TAURI_INTERNALS__' in window) {
    // Dedupe OS-driven open requests: on macOS cold start the Rust side can both
    // emits "open-file" and stores the path in PendingFile, so the listener
    // and take_pending_file can race and trigger two openFile calls (which
    // would also pop two unsaved-changes confirms).
    let lastOsOpenPath: string | null = null;
    let lastOsOpenAt = 0;
    const openFromOs = (path: string, isDir: boolean) => {
      const now = Date.now();
      if (path === lastOsOpenPath && now - lastOsOpenAt < 2000) return;
      lastOsOpenPath = path;
      lastOsOpenAt = now;
      if (isDir) openFolderByPath(path);
      else if (WORKSPACE_EXT.test(path)) void openWorkspaceFile(path);
      else openFile(path);
    };

    const listenerSetup = import('@tauri-apps/api/event').then(async ({ listen }) => {
      const menuHandlers: Record<MenuEvent, () => void> = {
        [MenuEvents.NEW]: () => newFile(),
        [MenuEvents.OPEN]: () => openFile(),
        [MenuEvents.OPEN_FOLDER]: () => openFolder(),
        [MenuEvents.OPEN_REMOTE_WORKSPACE]: () => { void openRemoteWorkspace(); },
        [MenuEvents.SAVE_WORKSPACE_FILE]: () => { void saveCurrentWorkspaceFile(); },
        [MenuEvents.OPEN_RECENT]: () => { void openRecent(); },
        [MenuEvents.DAILY_NOTE]: () => { void openDailyNote(); },
        [MenuEvents.WORKSPACE_SETTINGS]: () => { void openWorkspaceSettings(); },
        [MenuEvents.GITEA_HISTORY]: () => { void openGiteaHistory(); },
        [MenuEvents.ANNOTATION]: () => goToAnnotations(),
        [MenuEvents.WORKSPACE_GRAPH]: () => {
          if (requireWorkspace()) knowledgeViews.openGraph();
        },
        [MenuEvents.QUICK_OPEN]: () => { void showQuickOpen(); },
        [MenuEvents.SEARCH_WORKSPACE]: () => { void showWorkspaceSearch(); },
        [MenuEvents.SAVE]: () => saveFile(),
        [MenuEvents.SAVE_AS]: () => saveAs(),
        [MenuEvents.EXPORT_HTML]: () => { void exportCurrentAsHTML(); },
        [MenuEvents.UNDO]: () => editorUndo(editor.crepe),
        [MenuEvents.REDO]: () => editorRedo(editor.crepe),
        [MenuEvents.FIND]: () => searchBar.show(false),
        [MenuEvents.FIND_REPLACE]: () => searchBar.show(true),
        [MenuEvents.IMAGE_STORAGE_BASE64]: () => {
          void changeImageStorage('base64');
        },
        [MenuEvents.IMAGE_STORAGE_LOCAL]: () => {
          void changeImageStorage('local');
        },
        [MenuEvents.IMAGE_STORAGE_URL]: () => {
          void changeImageStorage('url');
        },
        [MenuEvents.SYNC_FILE]: () => {
          if (getCurrentFilePath()) {
            syncManager.sync().catch((err) => {
              console.error('[sync] manual sync failed:', err);
              toast(i18n.t.syncFailed, 'error');
            });
          }
        },
        [MenuEvents.MARK_SYNC]: () => {
          const filePath = getCurrentFilePath();
          if (filePath) {
            const isSynced = syncManager.fileStatuses.has(filePath);
            if (isSynced) {
              syncManager.unmarkSync(filePath);
            } else {
              void markFileForSync(filePath);
            }
          }
        },
        [MenuEvents.REVEAL_FILE]: () => {
          void revealCurrentFile();
        },
        [MenuEvents.TOGGLE_SIDEBAR]: () => toggleSidebar(),
        [MenuEvents.NAV_BACK]: () => navigate('back'),
        [MenuEvents.NAV_FORWARD]: () => navigate('forward'),
        [MenuEvents.TOGGLE_THEME]: () => toggleTheme(),
        [MenuEvents.TOGGLE_FULLSCREEN]: async () => {
          const { getCurrentWindow } = await import('@tauri-apps/api/window');
          const win = getCurrentWindow();
          const isFullscreen = await win.isFullscreen();
          await win.setFullscreen(!isFullscreen);
        },
        [MenuEvents.LANG_EN]: () => i18n.setLang('en'),
        [MenuEvents.LANG_ZH]: () => i18n.setLang('zh'),
        [MenuEvents.SETTINGS]: () => showSettingsModal(),
        [MenuEvents.ABOUT]: () => showAboutModal(),
      };

      const unlistenPromises = Object.entries(menuHandlers).map(([event, handler]) =>
        listen(event, () => {
          console.log('[menu] received:', event);
          handler();
        }),
      );

      // Listen for file open from OS file association.
      unlistenPromises.push(listen<string>('open-file', (event) => {
        console.log('[open-file] received:', event.payload);
        openFromOs(event.payload, false);
      }));

      // Listen for folder open from OS integration.
      unlistenPromises.push(listen<string>('open-folder-path', (event) => {
        console.log('[open-folder-path] received:', event.payload);
        openFromOs(event.payload, true);
      }));

      const unlistens = await Promise.all(unlistenPromises);
      return () => {
        for (const unlisten of unlistens) {
          unlisten();
        }
      };
    });

    eventManager.addAsyncCleanup(listenerSetup);

    // Drain any pending file/folder from OS launch (file association / double-click)
    // AFTER listeners are registered, so an OS event that races with startup can't
    // slip past both the live listener and this one-shot poll.
    listenerSetup.then(async () => {
      const { invoke } = await import('@tauri-apps/api/core');
      const path = await invoke<string | null>('take_pending_file');
      if (!path) {
        await restoreLastWorkspace();
        return;
      }
      console.log('[pending-path] opening:', path);
      // Use fs plugin to check if path is a directory
      try {
        const { stat } = await import('@tauri-apps/plugin-fs');
        const info = await stat(path);
        openFromOs(path, info.isDirectory);
      } catch {
        // Fallback: try as file
        openFromOs(path, false);
      }
    });

    // Drag-and-drop file support
    eventManager.addAsyncCleanup(import('@tauri-apps/api/webview').then(async ({ getCurrentWebview }) => {
      const dropOverlay = document.createElement('div');
      dropOverlay.id = 'drop-overlay';
      const dropLabel = document.createElement('div');
      dropLabel.className = 'drop-overlay-content';
      dropLabel.textContent = i18n.t.dropToOpen;
      dropOverlay.appendChild(dropLabel);
      document.body.appendChild(dropOverlay);

      const unsubscribeI18n = i18n.onChange(() => {
        dropLabel.textContent = i18n.t.dropToOpen;
      });

      const IMAGE_DROP_RE = /\.(png|jpe?g|gif|webp|svg|bmp|avif|ico)$/i;
      let lastDropTime = 0;
      // `over` events carry no paths, so remember what `enter` saw.
      let dragHasImage = false;
      const unlistenDragDrop = await getCurrentWebview().onDragDropEvent(async (event) => {
        const payload = event.payload as typeof event.payload & {
          paths?: string[];
          position?: { x: number; y: number };
        };
        if (payload.type === 'enter' || payload.type === 'over') {
          if (payload.type === 'enter') {
            dragHasImage = payload.paths?.some((p) => IMAGE_DROP_RE.test(p)) ?? false;
          }
          // Image files are inserted into the editor, not opened — don't show
          // the "drop to open" overlay for them.
          dropOverlay.classList.toggle('visible', !dragHasImage);
        } else if (payload.type === 'drop') {
          dragHasImage = false;
          dropOverlay.classList.remove('visible');
          const now = Date.now();
          if (now - lastDropTime < 500) return;
          lastDropTime = now;
          const paths = payload.paths ?? [];
          if (paths.length === 0) return;

          // Image files → localize into <md>.assets and insert at the drop point.
          const images = paths.filter((p) => IMAGE_DROP_RE.test(p));
          if (images.length > 0) {
            const storageMode = activeImageStorageMode();
            if (storageMode === 'url') {
              toast(i18n.t.imageStorageUrlUploadRequired, 'warn');
              return;
            }
            if (storageMode === 'local' && !getCurrentFilePath()) {
              toast(i18n.t.localizeSaveFirst, 'warn');
              return;
            }
            try {
              const { dropLocalImages } = await import('../editor/image-localize');
              const coords = payload.position
                ? {
                    left: payload.position.x / window.devicePixelRatio,
                    top: payload.position.y / window.devicePixelRatio,
                  }
                : undefined;
              await dropLocalImages(
                editor.crepe,
                getCurrentFilePath,
                images,
                coords,
                storageMode,
              );
            } catch (err) {
              console.error('[drop] image localize failed:', err);
              toast(i18n.t.localizeFailed, 'error');
            }
            return;
          }

          // Directory → open as folder tree
          try {
            const { stat } = await import('@tauri-apps/plugin-fs');
            const info = await stat(paths[0]);
            if (info.isDirectory) {
              openFolderByPath(paths[0]);
              return;
            }
          } catch (err) {
            console.warn('[drop] file check failed:', err);
            toast(i18n.t.dropFileCheckFailed, 'warn');
          }
          const mdFile = paths.find(
            (p: string) => /\.(md|markdown|mdws)$/i.test(p)
          );
          if (mdFile) {
            openFile(mdFile);
          }
        } else if (payload.type === 'leave') {
          dragHasImage = false;
          dropOverlay.classList.remove('visible');
        }
      });
      return () => {
        unlistenDragDrop();
        unsubscribeI18n();
        dropOverlay.remove();
      };
    }));
  }

  if (isWeb()) {
    let last: WorkspaceDescriptor | null = null;
    try {
      last = JSON.parse(localStorage.getItem(LAST_WORKSPACE_KEY) ?? 'null') as WorkspaceDescriptor | null;
    } catch {
      last = null;
    }
    await installServiceWorker(new URL(webDavUrl()).pathname);
    const descriptor = await webWorkspace(last);
    if (descriptor) await openWorkspace(descriptor);
    else toast(i18n.t.webLoginCancelled, 'warn');
  }
}

}
