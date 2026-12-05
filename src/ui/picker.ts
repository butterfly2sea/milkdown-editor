// A filterable list in a modal: quick open, full-text search results, recent
// items and move targets all use it.

import { createOverlay } from './modal';

export interface PickerItem<T> {
  label: string;
  detail?: string;
  icon?: string;
  value: T;
}

export interface PickerOptions<T> {
  placeholder: string;
  /** Produces the list for the current query; may be async (search). */
  items: (query: string) => PickerItem<T>[] | Promise<PickerItem<T>[]>;
  initialQuery?: string;
  emptyText?: string;
  /** Milliseconds to wait after typing before asking for items. */
  debounce?: number;
}

export function showPicker<T>(options: PickerOptions<T>): Promise<T | null> {
  return new Promise((resolve) => {
    const { overlay, box } = createOverlay('picker-overlay');
    const input = document.createElement('input');
    input.placeholder = options.placeholder;
    input.value = options.initialQuery ?? '';
    input.style.cssText = `
      border: none; border-bottom: 1px solid var(--border-color, #e8e8e8); outline: none;
      padding: 12px 14px; font-size: 14px; background: transparent; color: inherit;
    `;
    const list = document.createElement('div');
    list.style.cssText = 'overflow-y: auto; flex: 1; padding: 4px 0;';
    box.append(input, list);

    let items: PickerItem<T>[] = [];
    let selected = 0;
    let generation = 0;
    let timer: ReturnType<typeof setTimeout> | null = null;

    const finish = (value: T | null) => {
      if (timer) clearTimeout(timer);
      overlay.remove();
      resolve(value);
    };

    const highlight = () => {
      list.querySelectorAll<HTMLElement>('.picker-item').forEach((el, i) => {
        el.style.background = i === selected ? 'var(--sidebar-hover, #e8e8e8)' : 'transparent';
        if (i === selected) el.scrollIntoView({ block: 'nearest' });
      });
    };

    const render = () => {
      list.replaceChildren();
      if (!items.length) {
        const empty = document.createElement('div');
        empty.textContent = options.emptyText ?? '';
        empty.style.cssText = 'padding: 10px 14px; font-size: 12px; color: var(--text-muted, #999);';
        list.appendChild(empty);
        return;
      }
      items.forEach((item, i) => {
        const row = document.createElement('div');
        row.className = 'picker-item';
        row.style.cssText = 'padding: 6px 14px; cursor: pointer; display: flex; gap: 8px; align-items: baseline;';
        if (item.icon) {
          const icon = document.createElement('span');
          icon.textContent = item.icon;
          icon.style.cssText = 'font-size: 12px; flex-shrink: 0;';
          row.appendChild(icon);
        }
        const text = document.createElement('div');
        text.style.cssText = 'min-width: 0; flex: 1;';
        const label = document.createElement('div');
        label.textContent = item.label;
        label.style.cssText = 'font-size: 13px; overflow: hidden; text-overflow: ellipsis; white-space: nowrap;';
        text.appendChild(label);
        if (item.detail) {
          const detail = document.createElement('div');
          detail.textContent = item.detail;
          detail.style.cssText = 'font-size: 11px; color: var(--text-muted, #999); overflow: hidden; text-overflow: ellipsis; white-space: nowrap;';
          text.appendChild(detail);
        }
        row.appendChild(text);
        row.addEventListener('mousemove', () => {
          if (selected !== i) {
            selected = i;
            highlight();
          }
        });
        row.addEventListener('click', () => finish(item.value));
        list.appendChild(row);
      });
      highlight();
    };

    const update = async () => {
      const mine = ++generation;
      const next = await options.items(input.value);
      if (mine !== generation) return;
      items = next;
      selected = 0;
      render();
    };

    input.addEventListener('input', () => {
      if (timer) clearTimeout(timer);
      if (options.debounce) timer = setTimeout(() => void update(), options.debounce);
      else void update();
    });
    input.addEventListener('keydown', (e) => {
      if (e.key === 'ArrowDown') {
        e.preventDefault();
        selected = Math.min(selected + 1, items.length - 1);
        highlight();
      } else if (e.key === 'ArrowUp') {
        e.preventDefault();
        selected = Math.max(selected - 1, 0);
        highlight();
      } else if (e.key === 'Enter') {
        e.preventDefault();
        const item = items[selected];
        if (item) finish(item.value);
      } else if (e.key === 'Escape') {
        e.preventDefault();
        finish(null);
      }
    });
    overlay.addEventListener('click', (e) => { if (e.target === overlay) finish(null); });
    input.focus();
    input.select();
    void update();
  });
}
