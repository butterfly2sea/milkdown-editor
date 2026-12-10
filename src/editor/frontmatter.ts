// Frontmatter card: detects YAML frontmatter at the top of a markdown document
// and renders it as a compact, collapsible card above the editor body. Any
// key is shown; status-like keys become badges. Edits rewrite only the line
// of the key that changed, so the rest of the YAML keeps its formatting.

import { i18n } from '../i18n';
import { fieldText, parseFields, type Fields } from './frontmatter-fields';

const FENCE_RE = /^---\s*$/;
const KEY_RE = /^([A-Za-z_][\w-]*):\s*(.*)$/;
const KNOWN_TYPES = ['user', 'feedback', 'project', 'reference'] as const;

export interface FrontmatterSplit {
  yaml: string | null;
  body: string;
}

interface ParsedYaml {
  fields: Fields;
  raw: string;
}

/** Keys shown as coloured badges in the compact card, in this order. */
const BADGE_KEYS = ['metadata.type', 'type', 'status', 'verdict', 'confidence'];
const TITLE_KEYS = ['title', 'name'];
const DESCRIPTION_KEYS = ['description', 'summary'];

/** Split a markdown string at the top frontmatter fence. */
export function splitFrontmatter(md: string): FrontmatterSplit {
  if (!md.startsWith('---')) return { yaml: null, body: md };
  const lines = md.split('\n');
  if (!FENCE_RE.test(lines[0] ?? '')) return { yaml: null, body: md };
  for (let i = 1; i < lines.length; i++) {
    if (FENCE_RE.test(lines[i] ?? '')) {
      const yaml = lines.slice(1, i).join('\n');
      // Skip the closing fence; also eat one optional blank line after it
      let bodyStart = i + 1;
      if (lines[bodyStart] === '') bodyStart += 1;
      const body = lines.slice(bodyStart).join('\n');
      return { yaml, body };
    }
  }
  // No closing fence — not a frontmatter block
  return { yaml: null, body: md };
}

/** Re-attach yaml + body. yaml=null returns body unchanged. */
export function composeFrontmatter(yaml: string | null, body: string): string {
  if (yaml === null) return body;
  return `---\n${yaml}\n---\n\n${body}`;
}

function stripQuotes(s: string): string {
  s = s.trim();
  if ((s.startsWith('"') && s.endsWith('"')) || (s.startsWith("'") && s.endsWith("'"))) {
    return s.slice(1, -1);
  }
  return s;
}

function parseYaml(yaml: string): ParsedYaml {
  return { fields: parseFields(yaml), raw: yaml };
}

function needsQuoting(s: string): boolean {
  return /[:#&*!|>'"%@`,\[\]{}]/.test(s) || /^\s|\s$/.test(s);
}

function emitScalar(s: string): string {
  return needsQuoting(s) ? JSON.stringify(s) : s;
}

/** Set one scalar key (`parent.child` for a nested one), touching only its
 *  line; a key that is not there yet is appended. */
export function setYamlField(raw: string, key: string, value: string): string {
  const lines = raw.split('\n');
  const [parent, child] = key.includes('.') ? key.split('.', 2) : [null, key];
  const keyLine = (indent: string, name: string) => new RegExp(`^${indent}${name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\s*:`);
  const emitted = (indent: string) => `${indent}${child}: ${emitScalar(value)}`;

  if (!parent) {
    const i = lines.findIndex((l) => keyLine('', child).test(l));
    if (i !== -1) lines[i] = emitted('');
    else lines.push(emitted(''));
    return lines.join('\n');
  }
  const p = lines.findIndex((l) => keyLine('', parent).test(l));
  if (p === -1) return [...lines, `${parent}:`, emitted('  ')].join('\n');
  let end = p + 1;
  while (end < lines.length && (/^\s+\S/.test(lines[end]) || !lines[end].trim())) end++;
  const c = lines.slice(p + 1, end).findIndex((l) => keyLine('\\s+', child).test(l));
  if (c !== -1) lines[p + 1 + c] = emitted(lines[p + 1 + c].match(/^\s+/)![0]);
  else lines.splice(p + 1, 0, emitted('  '));
  return lines.join('\n');
}

const firstField = (fields: Fields, keys: string[]): string =>
  keys.map((k) => fieldText(fields[k])).find(Boolean) ?? '';

export interface FrontmatterCard {
  /** Mount the card as the first child of `parent`. Idempotent. */
  mount(parent: HTMLElement): void;
  /** Replace the displayed YAML. Pass null to hide the card. */
  setYaml(yaml: string | null): void;
  /** Get the current YAML (with edits applied), or null if no frontmatter. */
  getYaml(): string | null;
  /** Fires on any user edit committed through the card. */
  onChange(cb: () => void): void;
  /** Fields stay visible but cannot be changed, like the editor beside it. */
  setReadonly(readonly: boolean): void;
  destroy(): void;
}

export function createFrontmatterCard(): FrontmatterCard {
  let currentYaml: string | null = null;
  let parsed: ParsedYaml | null = null;
  let expanded = false;
  let rawMode = false;
  let readonly = false;
  const listeners: Array<() => void> = [];

  const root = document.createElement('div');
  root.className = 'frontmatter-card';
  root.style.display = 'none';

  const emit = () => { for (const cb of listeners) cb(); };

  function render() {
    root.innerHTML = '';
    if (currentYaml === null) { root.style.display = 'none'; return; }
    root.style.display = '';
    root.dataset.expanded = expanded ? 'true' : 'false';
    if (expanded) renderExpanded();
    else renderCompact();
    if (readonly) {
      for (const field of root.querySelectorAll<HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement>('input, select, textarea')) {
        field.disabled = true;
      }
    }
  }

  function renderCompact() {
    const header = document.createElement('div');
    header.className = 'frontmatter-card__compact';

    const fields = parsed?.fields ?? {};
    const title = document.createElement('span');
    title.className = 'frontmatter-card__title';
    title.textContent = firstField(fields, TITLE_KEYS) || i18n.t.frontmatterUntitled;

    const badges = BADGE_KEYS
      .filter((key) => fieldText(fields[key]) && !(key === 'type' && fields['metadata.type']))
      .map((key) => {
        const badge = document.createElement('span');
        badge.className = 'frontmatter-card__badge';
        badge.dataset.key = key.replace('metadata.', '');
        badge.dataset.type = fieldText(fields[key]).toLowerCase();
        badge.textContent = key === 'confidence' ? `${i18n.t.frontmatterConfidence} ${fieldText(fields[key])}` : fieldText(fields[key]);
        badge.title = key;
        return badge;
      });

    const chevron = document.createElement('span');
    chevron.className = 'frontmatter-card__chevron';
    chevron.textContent = '▾'; // ▾

    const top = document.createElement('div');
    top.className = 'frontmatter-card__top';
    top.append(title, ...badges, chevron);

    const desc = document.createElement('div');
    desc.className = 'frontmatter-card__desc';
    desc.textContent = firstField(fields, DESCRIPTION_KEYS);
    if (!desc.textContent) desc.style.display = 'none';

    header.append(top, desc);
    header.addEventListener('click', () => { expanded = true; render(); });
    root.appendChild(header);
  }

  function renderExpanded() {
    const head = document.createElement('div');
    head.className = 'frontmatter-card__head';
    const headTitle = document.createElement('span');
    headTitle.textContent = i18n.t.frontmatterTitle;
    headTitle.className = 'frontmatter-card__head-title';

    const rawBtn = document.createElement('button');
    rawBtn.type = 'button';
    rawBtn.className = 'frontmatter-card__raw-btn';
    rawBtn.textContent = rawMode ? i18n.t.frontmatterStructured : i18n.t.frontmatterRaw;
    rawBtn.addEventListener('click', () => { rawMode = !rawMode; render(); });

    const collapseBtn = document.createElement('button');
    collapseBtn.type = 'button';
    collapseBtn.className = 'frontmatter-card__collapse-btn';
    collapseBtn.textContent = '▴'; // ▴
    collapseBtn.title = i18n.t.frontmatterCollapse;
    collapseBtn.addEventListener('click', () => { expanded = false; render(); });

    head.append(headTitle, rawBtn, collapseBtn);
    root.appendChild(head);

    const body = document.createElement('div');
    body.className = 'frontmatter-card__body';
    if (rawMode) renderRawForm(body);
    else renderStructuredForm(body);
    root.appendChild(body);
  }

  function renderStructuredForm(body: HTMLElement) {
    const fields = parsed?.fields ?? {};
    const commit = (key: string) => (v: string) => {
      currentYaml = setYamlField(currentYaml ?? '', key, v);
      parsed = parseYaml(currentYaml);
      emit();
    };
    const keys = Object.keys(fields);
    if (!keys.length) {
      renderRawForm(body);
      return;
    }
    for (const key of keys) {
      const value = fields[key];
      if (key === 'metadata.type') {
        body.appendChild(labeledSelect(key, fieldText(value), key, KNOWN_TYPES, commit(key)));
      } else if (Array.isArray(value)) {
        // Lists are edited in raw YAML; shown here so nothing is hidden.
        const field = labeledInput(key, value.join(', '), key, () => undefined);
        field.querySelector<HTMLInputElement>('input')!.readOnly = true;
        field.title = i18n.t.frontmatterListHint;
        body.appendChild(field);
      } else {
        body.appendChild(labeledInput(key, value, key, commit(key), DESCRIPTION_KEYS.includes(key)));
      }
    }
  }

  function renderRawForm(body: HTMLElement) {
    const label = document.createElement('label');
    label.className = 'frontmatter-card__label';
    label.textContent = 'YAML';
    const ta = document.createElement('textarea');
    ta.className = 'frontmatter-card__textarea';
    ta.value = currentYaml ?? '';
    ta.rows = Math.min(12, Math.max(3, (currentYaml ?? '').split('\n').length + 1));
    ta.addEventListener('input', () => {
      currentYaml = ta.value;
      parsed = parseYaml(currentYaml);
      emit();
    });
    body.append(label, ta);
  }

  function labeledInput(name: string, value: string, label: string, onCommit: (v: string) => void, multiline = false): HTMLElement {
    const wrap = document.createElement('div');
    wrap.className = 'frontmatter-card__field';
    const lbl = document.createElement('label');
    lbl.className = 'frontmatter-card__label';
    lbl.textContent = label;
    const input = multiline
      ? document.createElement('textarea')
      : document.createElement('input');
    input.className = 'frontmatter-card__input';
    if (input instanceof HTMLTextAreaElement) input.rows = 2;
    else (input as HTMLInputElement).type = 'text';
    (input as HTMLInputElement | HTMLTextAreaElement).value = value;
    input.dataset.name = name;
    input.addEventListener('input', () => {
      onCommit((input as HTMLInputElement | HTMLTextAreaElement).value);
    });
    wrap.append(lbl, input);
    return wrap;
  }

  function labeledSelect(name: string, value: string, label: string, options: readonly string[], onCommit: (v: string) => void): HTMLElement {
    const wrap = document.createElement('div');
    wrap.className = 'frontmatter-card__field';
    const lbl = document.createElement('label');
    lbl.className = 'frontmatter-card__label';
    lbl.textContent = label;
    const select = document.createElement('select');
    select.className = 'frontmatter-card__select';
    select.dataset.name = name;
    const blank = document.createElement('option');
    blank.value = ''; blank.textContent = '—'; // —
    select.appendChild(blank);
    let matched = false;
    for (const opt of options) {
      const o = document.createElement('option');
      o.value = opt; o.textContent = opt;
      if (opt === value) { o.selected = true; matched = true; }
      select.appendChild(o);
    }
    if (!matched && value) {
      const o = document.createElement('option');
      o.value = value; o.textContent = value; o.selected = true;
      select.appendChild(o);
    }
    select.addEventListener('change', () => onCommit(select.value));
    wrap.append(lbl, select);
    return wrap;
  }

  return {
    mount(parent: HTMLElement) {
      if (root.parentElement === parent) return;
      parent.insertBefore(root, parent.firstChild);
    },
    setYaml(yaml: string | null) {
      currentYaml = yaml;
      parsed = yaml === null ? null : parseYaml(yaml);
      // Reset to compact on document switch so the user sees the summary first
      expanded = false;
      rawMode = false;
      render();
    },
    getYaml() { return currentYaml; },
    onChange(cb) { listeners.push(cb); },
    setReadonly(value: boolean) {
      if (value === readonly) return;
      readonly = value;
      render();
    },
    destroy() {
      listeners.length = 0;
      root.remove();
    },
  };
}
