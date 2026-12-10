// Ctrl/Cmd+click on a link in the WYSIWYG editor follows it: out to the system
// browser for a URL, over to the document it names for a local one. A plain
// click does too where it cannot mean "put the cursor here": in a read-only
// document, and on a touch screen, where there is no Ctrl to hold.
//
// Unlike source mode there are real <a> elements to hit-test, so this is just a
// matter of getting in before Crepe's link tooltip claims the click.

import { Plugin, PluginKey } from 'prosemirror-state';
import { isModifierClick, openExternalUrl, canOpen, isDocLink } from '../link-open';
import { openDocLink } from '../doc-link';

const MODIFIER_CLASS = 'link-modifier-down';

/** Pointer type of the press in progress; mousedown itself does not say. */
let lastPointerType = 'mouse';

/** The <a> under the event, if it is one this editor knows how to follow. */
function linkFrom(event: Event): HTMLAnchorElement | null {
  const target = event.target as HTMLElement | null;
  const anchor = target?.closest?.('a[href]') as HTMLAnchorElement | null;
  if (!anchor) return null;
  const href = anchor.getAttribute('href') ?? '';
  return canOpen(href) || isDocLink(href) ? anchor : null;
}

export function createLinkClickPlugin(): Plugin {
  return new Plugin({
    key: new PluginKey('milkdown-link-click'),
    view(view) {
      // Held-modifier state lives on the editor's DOM so the cursor can switch
      // to a pointer in CSS, matching what source mode does with a decoration.
      const setModifier = (down: boolean) => {
        view.dom.classList.toggle(MODIFIER_CLASS, down);
      };
      const onKey = (e: KeyboardEvent) => setModifier((e.ctrlKey || e.metaKey) && !e.altKey);
      const onBlur = () => setModifier(false);

      const onPointerDown = (e: PointerEvent) => { lastPointerType = e.pointerType; };
      view.dom.addEventListener('pointerdown', onPointerDown, true);

      window.addEventListener('keydown', onKey);
      window.addEventListener('keyup', onKey);
      window.addEventListener('blur', onBlur);

      return {
        destroy() {
          view.dom.removeEventListener('pointerdown', onPointerDown, true);
          window.removeEventListener('keydown', onKey);
          window.removeEventListener('keyup', onKey);
          window.removeEventListener('blur', onBlur);
        },
      };
    },
    props: {
      handleDOMEvents: {
        // mousedown, not click: the link tooltip opens on mousedown, and a
        // plain click would also have moved the cursor into the link text.
        mousedown(view, event) {
          const plain = !view.editable || lastPointerType === 'touch';
          if (!isModifierClick(event) && !(plain && event.button === 0)) return false;
          const anchor = linkFrom(event);
          if (!anchor) return false;
          event.preventDefault();
          event.stopPropagation();
          const href = anchor.getAttribute('href') ?? '';
          if (canOpen(href)) void openExternalUrl(href);
          else openDocLink(href);
          return true;
        },
        // A read-only document is not contenteditable, so the browser itself
        // would follow the href and navigate the whole app away.
        click(_view, event) {
          if (linkFrom(event)) event.preventDefault();
          return false;
        },
      },
    },
  });
}
