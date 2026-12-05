// Typing `](` offers the workspace's files and inserts the right relative
// path — writing `../../wiki/x.md` by hand is exactly the chore relative
// links otherwise cost. Works in both the WYSIWYG editor and source mode.

import { Plugin, PluginKey } from '@milkdown/kit/prose/state';
import type { EditorView as PmView } from '@milkdown/kit/prose/view';
import { Prec, type Extension } from '@codemirror/state';
import { EditorView as CmView, keymap } from '@codemirror/view';
import { dirOf, relativePath } from '../storage/paths';
import { fuzzyScore } from '../workspace/search';

export interface LinkCandidate {
  path: string;
  /** Display name, also the link text when none was typed. */
  label: string;
}

type CandidateSource = () => { candidates: LinkCandidate[]; docPath: string | null } | null;

let source: CandidateSource = () => null;

/** The coordinator supplies the open workspace's files and the current path. */
export function setLinkCandidateSource(fn: CandidateSource): void {
  source = fn;
}

/** `[text](query` right before the cursor. */
const TRIGGER = /\[([^\]\n]*)\]\(([^)\s]*)$/;

interface Suggestion { href: string; label: string; detail: string }

function suggest(query: string): Suggestion[] {
  const ctx = source();
  if (!ctx?.docPath) return [];
  const from = dirOf(ctx.docPath);
  return ctx.candidates
    .filter((c) => c.path !== ctx.docPath)
    .map((c) => {
      const href = relativePath(from, c.path);
      return { href, label: c.label, detail: href, score: query ? fuzzyScore(query, href) : 0 };
    })
    .filter((s) => s.score >= 0)
    .sort((a, b) => b.score - a.score || a.href.localeCompare(b.href))
    .slice(0, 30);
}

class Popup {
  private el = document.createElement('div');
  private items: Suggestion[] = [];
  private index = 0;
  onPick?: (item: Suggestion) => void;

  constructor() {
    this.el.className = 'link-completion';
    this.el.style.cssText = `
      position: fixed; z-index: 1200; display: none; min-width: 240px; max-width: 420px;
      max-height: 240px; overflow-y: auto; padding: 4px 0; font-size: 12px;
      background: var(--bg-elevated, #fff); border: 1px solid var(--border-color, #e8e8e8);
      border-radius: 6px; box-shadow: var(--shadow-md);
    `;
    document.body.appendChild(this.el);
  }

  get open(): boolean {
    return this.el.style.display !== 'none';
  }

  show(items: Suggestion[], left: number, top: number): void {
    if (!items.length) {
      this.hide();
      return;
    }
    this.items = items;
    this.index = 0;
    this.el.style.left = `${Math.min(left, window.innerWidth - 260)}px`;
    this.el.style.top = `${Math.min(top, window.innerHeight - 250)}px`;
    this.el.style.display = 'block';
    this.render();
  }

  hide(): void {
    this.el.style.display = 'none';
    this.items = [];
  }

  move(delta: number): void {
    this.index = (this.index + delta + this.items.length) % this.items.length;
    this.render();
  }

  pick(): void {
    const item = this.items[this.index];
    this.hide();
    if (item) this.onPick?.(item);
  }

  private render(): void {
    this.el.replaceChildren(...this.items.map((item, i) => {
      const row = document.createElement('div');
      row.style.cssText = `padding: 4px 10px; cursor: pointer; white-space: nowrap; overflow: hidden; text-overflow: ellipsis;
        background: ${i === this.index ? 'var(--sidebar-hover, #e8e8e8)' : 'transparent'};`;
      row.textContent = item.detail;
      row.title = item.label;
      row.addEventListener('mousedown', (e) => {
        e.preventDefault();
        this.index = i;
        this.pick();
      });
      if (i === this.index) queueMicrotask(() => row.scrollIntoView({ block: 'nearest' }));
      return row;
    }));
  }
}

/** Keys the popup answers while it is open. */
function popupKey(popup: Popup, key: string): boolean {
  if (!popup.open) return false;
  if (key === 'ArrowDown') popup.move(1);
  else if (key === 'ArrowUp') popup.move(-1);
  else if (key === 'Enter' || key === 'Tab') popup.pick();
  else if (key === 'Escape') popup.hide();
  else return false;
  return true;
}

export function createLinkCompletionPlugin(): Plugin {
  const popup = new Popup();
  let active: { view: PmView; start: number; text: string } | null = null;

  popup.onPick = (item) => {
    if (!active) return;
    const { view, start, text } = active;
    const { state } = view;
    const linkType = state.schema.marks.link;
    const end = state.selection.from;
    if (!linkType || start > end) return;
    const node = state.schema.text(text || item.label, [linkType.create({ href: item.href })]);
    view.dispatch(state.tr.replaceWith(start, end, node).scrollIntoView());
    view.focus();
  };

  return new Plugin({
    key: new PluginKey('linkCompletion'),
    // Keys are taken in the capture phase: Crepe's own keymaps are registered
    // before this plugin and would otherwise turn Enter into a new paragraph.
    view: (editorView) => {
      const onKey = (event: KeyboardEvent) => {
        if (popupKey(popup, event.key)) {
          event.preventDefault();
          event.stopPropagation();
        }
      };
      editorView.dom.addEventListener('keydown', onKey, true);
      return {
        update: (view) => {
          const { selection } = view.state;
          const $from = selection.$from;
          if (!selection.empty || !$from.parent.isTextblock || $from.parent.type.spec.code) {
            popup.hide();
            return;
          }
          const before = $from.parent.textBetween(0, $from.parentOffset, undefined, '￼');
          const match = TRIGGER.exec(before);
          if (!match || !view.hasFocus()) {
            popup.hide();
            return;
          }
          active = { view, start: selection.from - match[0].length, text: match[1] };
          const coords = view.coordsAtPos(selection.from);
          popup.show(suggest(match[2]), coords.left, coords.bottom + 4);
        },
        destroy: () => {
          editorView.dom.removeEventListener('keydown', onKey, true);
          popup.hide();
        },
      };
    },
  });
}

export function linkCompletionExtension(): Extension {
  const popup = new Popup();
  let active: { view: CmView; from: number } | null = null;

  popup.onPick = (item) => {
    if (!active) return;
    const { view, from } = active;
    const to = view.state.selection.main.head;
    const href = /[\s()<>]/.test(item.href) ? `<${item.href}>` : item.href;
    view.dispatch({ changes: { from, to, insert: `${href})` }, selection: { anchor: from + href.length + 1 } });
    view.focus();
  };

  return [
    Prec.highest(keymap.of(['ArrowDown', 'ArrowUp', 'Enter', 'Tab', 'Escape'].map((key) => ({
      key,
      run: () => popupKey(popup, key),
    })))),
    CmView.updateListener.of((update) => {
      if (!update.docChanged && !update.selectionSet) return;
      const { state, view } = update;
      const sel = state.selection.main;
      if (!sel.empty) {
        popup.hide();
        return;
      }
      const line = state.doc.lineAt(sel.head);
      const match = TRIGGER.exec(line.text.slice(0, sel.head - line.from));
      if (!match || !view.hasFocus) {
        popup.hide();
        return;
      }
      active = { view, from: sel.head - match[2].length };
      const coords = view.coordsAtPos(sel.head);
      if (coords) popup.show(suggest(match[2]), coords.left, coords.bottom + 4);
    }),
  ];
}
