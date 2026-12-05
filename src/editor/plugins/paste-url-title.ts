// Pasting a bare URL inserts it as a link right away, then swaps the link
// text for the page's title once that has been fetched — `[标题](url)`
// without a trip to the browser to copy it.

import { Plugin, PluginKey } from '@milkdown/kit/prose/state';
import type { EditorView } from '@milkdown/kit/prose/view';

const URL_ONLY = /^https?:\/\/[^\s<>"]+$/;
const MAX_BYTES = 256 * 1024;

function decodeEntities(text: string): string {
  const doc = new DOMParser().parseFromString(`<!doctype html><title>${text}</title>`, 'text/html');
  return doc.title;
}

/** `<title>` (or og:title) of an HTML page, decoded in the page's charset. */
export function extractTitle(html: string): string | null {
  const og = /<meta[^>]+property=["']og:title["'][^>]*content=["']([^"']+)["']/i.exec(html)
    ?? /<meta[^>]+content=["']([^"']+)["'][^>]*property=["']og:title["']/i.exec(html);
  const title = /<title[^>]*>([\s\S]*?)<\/title>/i.exec(html);
  const raw = (title?.[1]?.trim() || og?.[1] || '').replace(/\s+/g, ' ').trim();
  return raw || null;
}

function charsetOf(contentType: string | null, head: string): string {
  return /charset=["']?([\w-]+)/i.exec(contentType ?? '')?.[1]
    ?? /<meta[^>]+charset=["']?([\w-]+)/i.exec(head)?.[1]
    ?? 'utf-8';
}

async function fetchTitle(url: string): Promise<string | null> {
  const { fetch } = await import('@tauri-apps/plugin-http');
  const response = await fetch(url, { method: 'GET', connectTimeout: 5000 });
  if (!response.ok || !/html/i.test(response.headers.get('content-type') ?? 'text/html')) return null;
  const bytes = new Uint8Array(await response.arrayBuffer()).slice(0, MAX_BYTES);
  const ascii = new TextDecoder('latin1').decode(bytes.slice(0, 4096));
  let html: string;
  try {
    html = new TextDecoder(charsetOf(response.headers.get('content-type'), ascii)).decode(bytes);
  } catch {
    html = new TextDecoder().decode(bytes);
  }
  const title = extractTitle(html);
  return title ? decodeEntities(title) : null;
}

/** Replace the link text if the pasted link is still there, untouched. */
function applyTitle(view: EditorView, url: string, near: number, title: string): void {
  const linkType = view.state.schema.marks.link;
  let best: { from: number; to: number } | null = null;
  view.state.doc.descendants((node, pos) => {
    if (!node.isText || node.text !== url) return;
    if (!node.marks.some((m) => m.type === linkType && m.attrs.href === url)) return;
    if (!best || Math.abs(pos - near) < Math.abs(best.from - near)) best = { from: pos, to: pos + node.nodeSize };
  });
  if (!best) return;
  const { from, to } = best;
  const marks = view.state.doc.resolve(from + 1).marks();
  view.dispatch(view.state.tr.replaceWith(from, to, view.state.schema.text(title, marks)));
}

function handlePaste(view: EditorView, event: ClipboardEvent): boolean {
  const data = event.clipboardData;
  if (!data || data.files.length) return false;
  const text = data.getData('text/plain').trim();
  const { selection, schema } = view.state;
  const linkType = schema.marks.link;
  if (!URL_ONLY.test(text) || !selection.empty || !linkType) return false;
  const $from = selection.$from;
  if ($from.parent.type.spec.code || !$from.parent.isTextblock) return false;
  if (linkType.isInSet($from.marks())) return false;

  const at = selection.from;
  view.dispatch(view.state.tr.replaceSelectionWith(schema.text(text, [linkType.create({ href: text })]), false));
  if ('__TAURI_INTERNALS__' in window) {
    void fetchTitle(text)
      .then((title) => { if (title) applyTitle(view, text, at, title); })
      .catch((err) => console.warn('[paste-url] title fetch failed:', err));
  }
  return true;
}

export function createPasteUrlTitlePlugin(): Plugin {
  return new Plugin({
    key: new PluginKey('pasteUrlTitle'),
    // Listened for in the capture phase: Milkdown's clipboard plugin comes
    // first in the plugin order and would otherwise parse the URL as text.
    view: (editorView) => {
      const onPaste = (event: ClipboardEvent) => {
        if (handlePaste(editorView, event)) {
          event.preventDefault();
          event.stopPropagation();
        }
      };
      editorView.dom.addEventListener('paste', onPaste, true);
      return { destroy: () => editorView.dom.removeEventListener('paste', onPaste, true) };
    },
  });
}
