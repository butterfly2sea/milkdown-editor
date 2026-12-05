export type MenuItem =
  | { label: string; action: () => void; danger?: boolean; separator?: false }
  | { separator: true };

/** A context menu at the pointer. Closes on any click outside or Escape. */
export function showContextMenu(e: MouseEvent, items: MenuItem[]): void {
  document.querySelector('.ctx-menu')?.remove();
  // Leading, trailing and doubled separators come from optional groups that
  // ended up empty.
  const cleaned = items.filter((item, i, all) =>
    !item.separator || (i > 0 && i < all.length - 1 && !all[i - 1].separator));

  const menu = document.createElement('div');
  menu.className = 'ctx-menu';
  menu.style.cssText = `
    position: fixed;
    left: ${e.clientX}px;
    top: ${e.clientY}px;
    background: var(--bg-elevated, #fff);
    border: 1px solid var(--border-color, #e8e8e8);
    border-radius: 6px;
    box-shadow: var(--shadow-md);
    overflow: hidden;
    z-index: 200;
    min-width: 150px;
    padding: 4px 0;
  `;

  for (const item of cleaned) {
    if (item.separator) {
      const line = document.createElement('div');
      line.style.cssText = 'height: 1px; margin: 4px 0; background: var(--border-color, #e8e8e8);';
      menu.appendChild(line);
      continue;
    }
    const btn = document.createElement('button');
    btn.textContent = item.label;
    btn.style.cssText = `
      display: block;
      width: 100%;
      padding: 6px 12px;
      border: none;
      background: transparent;
      color: ${item.danger ? '#e53e3e' : 'var(--text-primary, #333)'};
      cursor: pointer;
      font-size: 12px;
      text-align: left;
    `;
    btn.addEventListener('mouseenter', () => { btn.style.background = 'var(--sidebar-hover, #e8e8e8)'; });
    btn.addEventListener('mouseleave', () => { btn.style.background = 'transparent'; });
    btn.addEventListener('click', () => {
      close();
      item.action();
    });
    menu.appendChild(btn);
  }

  document.body.appendChild(menu);
  // Keep the whole menu on screen near the window's right and bottom edges.
  const rect = menu.getBoundingClientRect();
  if (rect.right > window.innerWidth) menu.style.left = `${Math.max(0, window.innerWidth - rect.width - 4)}px`;
  if (rect.bottom > window.innerHeight) menu.style.top = `${Math.max(0, window.innerHeight - rect.height - 4)}px`;

  const onDown = (ev: MouseEvent) => {
    if (!menu.contains(ev.target as Node)) close();
  };
  const onKey = (ev: KeyboardEvent) => {
    if (ev.key === 'Escape') close();
  };
  function close() {
    menu.remove();
    document.removeEventListener('mousedown', onDown, true);
    document.removeEventListener('keydown', onKey, true);
  }
  setTimeout(() => {
    document.addEventListener('mousedown', onDown, true);
    document.addEventListener('keydown', onKey, true);
  }, 0);
}
