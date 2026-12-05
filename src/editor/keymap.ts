export interface KeymapHandlers {
  save?: () => void;
  saveAs?: () => void;
  open?: () => void;
  newFile?: () => void;
  toggleSidebar?: () => void;
  toggleTheme?: () => void;
  exportMenu?: () => void;
  find?: () => void;
  findReplace?: () => void;
  zoomIn?: () => void;
  zoomOut?: () => void;
  zoomReset?: () => void;
  localizeImages?: () => void;
  navBack?: () => void;
  navForward?: () => void;
  quickOpen?: () => void;
  searchWorkspace?: () => void;
}

/** Whether the event landed in text the user is editing. Only macOS cares:
 *  there Option+←/→ is the system's move-by-word, and a text editor has the
 *  better claim on it than document navigation does. */
function inTextEditor(target: EventTarget | null): boolean {
  return target instanceof Element && !!target.closest('.cm-editor, .ProseMirror, input, textarea');
}

export function registerKeymap(handlers: KeymapHandlers): () => void {
  const onKeyDown = (e: KeyboardEvent) => {
    const ctrl = e.ctrlKey || e.metaKey;

    if (ctrl && !e.shiftKey && e.key === 's') {
      e.preventDefault();
      handlers.save?.();
    } else if (ctrl && e.shiftKey && e.key === 'S') {
      e.preventDefault();
      handlers.saveAs?.();
    } else if (ctrl && !e.shiftKey && e.key === 'o') {
      e.preventDefault();
      handlers.open?.();
    } else if (ctrl && !e.shiftKey && e.key === 'n') {
      e.preventDefault();
      handlers.newFile?.();
    } else if (ctrl && e.key === '\\') {
      e.preventDefault();
      handlers.toggleSidebar?.();
    } else if (ctrl && e.key === '/') {
      e.preventDefault();
      handlers.toggleTheme?.();
    } else if (ctrl && e.shiftKey && e.key === 'E') {
      e.preventDefault();
      handlers.exportMenu?.();
    } else if (ctrl && !e.shiftKey && !e.altKey && e.key.toLowerCase() === 'p') {
      e.preventDefault();
      handlers.quickOpen?.();
    } else if (ctrl && e.shiftKey && !e.altKey && e.key.toLowerCase() === 'f') {
      e.preventDefault();
      handlers.searchWorkspace?.();
    } else if (ctrl && !e.shiftKey && e.key === 'f') {
      e.preventDefault();
      handlers.find?.();
    } else if (ctrl && !e.shiftKey && !e.altKey && e.key.toLowerCase() === 'h') {
      e.preventDefault();
      handlers.findReplace?.();
    } else if (ctrl && e.key === ']') {
      e.preventDefault();
      handlers.zoomIn?.();
    } else if (ctrl && e.key === '[') {
      e.preventDefault();
      handlers.zoomOut?.();
    } else if (ctrl && e.key === '0') {
      e.preventDefault();
      handlers.zoomReset?.();
    } else if (ctrl && e.altKey && e.code === 'KeyI') {
      e.preventDefault();
      handlers.localizeImages?.();
    } else if (
      e.altKey && !ctrl && !e.shiftKey &&
      (e.key === 'ArrowLeft' || e.key === 'ArrowRight')
    ) {
      if (document.body.classList.contains('platform-macos') && inTextEditor(e.target)) return;
      e.preventDefault();
      if (e.key === 'ArrowLeft') handlers.navBack?.();
      else handlers.navForward?.();
    }
  };

  document.addEventListener('keydown', onKeyDown);
  return () => document.removeEventListener('keydown', onKeyDown);
}
