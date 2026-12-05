// Shortcut hints written once (`Mod+Shift+F`, `Alt+←`) and shown the way each
// platform spells them: ⌘⇧F on macOS, Ctrl+Shift+F on Windows and Linux.

const isMac = (): boolean =>
  document.body.classList.contains('platform-macos') || /Mac|iPhone|iPad/.test(navigator.platform);

const MAC_SYMBOLS: Record<string, string> = { Mod: '⌘', Ctrl: '⌃', Alt: '⌥', Shift: '⇧' };

export function shortcutLabel(spec: string): string {
  const parts = spec.split('+');
  if (isMac()) return parts.map((p) => MAC_SYMBOLS[p] ?? p).join('');
  return parts.map((p) => (p === 'Mod' ? 'Ctrl' : p)).join('+');
}

/** Replace `{shortcut}` in a translated string. */
export const withShortcut = (text: string, spec: string): string => text.replace('{shortcut}', shortcutLabel(spec));
