// Small form dialogs (password prompt, new server, rename…) built from a field
// list, so each caller does not hand-roll its own overlay.

import { i18n } from '../i18n';

export interface FormField {
  name: string;
  label: string;
  type?: 'text' | 'password' | 'select';
  value?: string;
  placeholder?: string;
  options?: Array<{ value: string; label: string }>;
}

export interface FormOptions {
  title: string;
  fields: FormField[];
  submitLabel?: string;
  /** Return an error message to keep the dialog open. */
  validate?: (values: Record<string, string>) => string | null;
}

const INPUT_STYLE = `
  width: 100%; box-sizing: border-box; padding: 6px 8px; font-size: 13px;
  border: 1px solid var(--border-color, #e8e8e8); border-radius: 4px;
  background: var(--bg-primary, #fff); color: var(--text-primary, #333);
`;

const BUTTON_STYLE = `
  padding: 6px 16px; font-size: 13px; border-radius: 4px; cursor: pointer;
  border: 1px solid var(--border-color, #e8e8e8); background: transparent;
  color: var(--text-primary, #333);
`;

export function createOverlay(className: string): { overlay: HTMLElement; box: HTMLElement } {
  document.querySelector(`.${className}`)?.remove();
  const overlay = document.createElement('div');
  overlay.className = className;
  overlay.style.cssText = `
    position: fixed; inset: 0; background: rgba(0,0,0,0.4); z-index: 1500;
    display: flex; justify-content: center; align-items: flex-start; padding-top: 12vh;
  `;
  const box = document.createElement('div');
  box.style.cssText = `
    background: var(--bg-primary, #fff); border: 1px solid var(--border-color, #e8e8e8);
    border-radius: 8px; box-shadow: 0 8px 32px rgba(0,0,0,0.2);
    width: min(560px, 90vw); max-height: 70vh; display: flex; flex-direction: column;
    overflow: hidden; color: var(--text-primary, #333);
  `;
  overlay.appendChild(box);
  document.body.appendChild(overlay);
  return { overlay, box };
}

export function showForm(options: FormOptions): Promise<Record<string, string> | null> {
  return new Promise((resolve) => {
    const { overlay, box } = createOverlay('form-modal-overlay');
    box.style.padding = '20px';
    box.style.gap = '8px';

    const title = document.createElement('h3');
    title.textContent = options.title;
    title.style.cssText = 'margin: 0 0 8px; font-size: 15px;';
    box.appendChild(title);

    const inputs = new Map<string, HTMLInputElement | HTMLSelectElement>();
    for (const field of options.fields) {
      const label = document.createElement('label');
      label.textContent = field.label;
      label.style.cssText = 'font-size: 12px; color: var(--text-secondary, #666);';
      let input: HTMLInputElement | HTMLSelectElement;
      if (field.type === 'select') {
        input = document.createElement('select');
        for (const opt of field.options ?? []) {
          const o = document.createElement('option');
          o.value = opt.value;
          o.textContent = opt.label;
          input.appendChild(o);
        }
        input.value = field.value ?? field.options?.[0]?.value ?? '';
      } else {
        input = document.createElement('input');
        input.type = field.type ?? 'text';
        input.value = field.value ?? '';
        input.placeholder = field.placeholder ?? '';
      }
      input.style.cssText = INPUT_STYLE;
      inputs.set(field.name, input);
      box.append(label, input);
    }

    const error = document.createElement('div');
    error.style.cssText = 'font-size: 12px; color: #e53e3e; min-height: 16px;';
    box.appendChild(error);

    const row = document.createElement('div');
    row.style.cssText = 'display: flex; justify-content: flex-end; gap: 8px; margin-top: 8px;';
    const cancel = document.createElement('button');
    cancel.textContent = i18n.t.cancel;
    cancel.style.cssText = BUTTON_STYLE;
    const ok = document.createElement('button');
    ok.textContent = options.submitLabel ?? i18n.t.ok;
    ok.style.cssText = `${BUTTON_STYLE} background: var(--accent, #0366d6); color: #fff; border-color: transparent;`;
    row.append(cancel, ok);
    box.appendChild(row);

    const finish = (value: Record<string, string> | null) => {
      overlay.remove();
      resolve(value);
    };
    const submit = () => {
      const values: Record<string, string> = {};
      for (const [name, input] of inputs) values[name] = input.value;
      const message = options.validate?.(values) ?? null;
      if (message) {
        error.textContent = message;
        return;
      }
      finish(values);
    };
    cancel.addEventListener('click', () => finish(null));
    ok.addEventListener('click', submit);
    overlay.addEventListener('click', (e) => { if (e.target === overlay) finish(null); });
    box.addEventListener('keydown', (e) => {
      if (e.key === 'Escape') finish(null);
      else if (e.key === 'Enter' && !(e.target instanceof HTMLSelectElement)) submit();
    });
    const first = inputs.values().next().value;
    if (first instanceof HTMLInputElement) {
      first.focus();
      first.select();
    } else {
      first?.focus();
    }
  });
}
