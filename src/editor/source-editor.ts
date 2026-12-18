// Whole-document Markdown source editor, backed by CodeMirror 6.
//
// This replaces the plain <textarea> that source mode used to be. A textarea
// can only ever hold a single selection, so multi-cursor and column selection
// were physically impossible there, and the find bar had nothing to drive.

import { linkCompletionExtension } from './link-completion';
import {
  Compartment,
  EditorSelection,
  EditorState,
  type Extension,
} from '@codemirror/state';
import {
  EditorView,
  keymap,
  lineNumbers,
  highlightActiveLine,
  highlightActiveLineGutter,
  dropCursor,
} from '@codemirror/view';
import { defaultKeymap, history, historyKeymap, indentWithTab } from '@codemirror/commands';
import { syntaxHighlighting, defaultHighlightStyle, indentOnInput } from '@codemirror/language';
import { oneDarkHighlightStyle } from '@codemirror/theme-one-dark';
import { highlightSelectionMatches } from '@codemirror/search';
import { multiCursorSupport } from './cm-multi-cursor';
import { cmSearchHighlight } from './cm-search-highlight';
import { cmLinkClick } from './cm-link-click';

const MONO_STACK = "'SFMono-Regular', Consolas, 'Liberation Mono', Menlo, monospace";

/** Colours come from the app's CSS variables so theme switching is pure CSS —
 *  only the syntax highlight style has to be swapped at runtime. */
const themeSpec = {
  '&': {
    height: '100%',
    fontSize: '14px',
    color: 'var(--text-primary)',
    backgroundColor: 'var(--bg-primary)',
  },
  '&.cm-focused': { outline: 'none' },
  '.cm-scroller': {
    fontFamily: MONO_STACK,
    lineHeight: '1.6',
    overflow: 'auto',
  },
  '.cm-content': { caretColor: 'var(--text-primary)' },
  '.cm-cursor, .cm-dropCursor': { borderLeftColor: 'var(--text-primary)' },
  '.cm-gutters': {
    backgroundColor: 'var(--bg-secondary)',
    color: 'var(--text-muted)',
    borderRight: '1px solid var(--border-subtle)',
  },
  // drawSelection() paints the selection into a layer *behind* the text
  // (z-index: -2), so an opaque line background hides it completely — which is
  // exactly what a single-line selection is: the selected line is also the
  // active line. Both of these have to stay translucent.
  '.cm-activeLine': { backgroundColor: 'var(--cm-active-line-bg)' },
  '.cm-activeLineGutter': {
    backgroundColor: 'var(--cm-active-line-bg)',
    color: 'var(--text-secondary)',
  },
  // drawSelection() renders selections itself, so the native ::selection colour
  // is never used for the primary selection — but it still is for the extra
  // ranges the browser paints during a native drag.
  //
  // The focused case needs CodeMirror's own full selector path: its base theme
  // ships `&light.cm-focused > .cm-scroller > .cm-selectionLayer
  // .cm-selectionBackground`, which outweighs anything shorter and would
  // otherwise win with its stock lilac.
  '.cm-selectionBackground, & ::selection': {
    background: 'var(--cm-selection-bg)',
  },
  '&.cm-focused > .cm-scroller > .cm-selectionLayer .cm-selectionBackground': {
    background: 'var(--cm-selection-bg)',
  },
  '.cm-selectionMatch': { backgroundColor: 'rgba(255, 213, 0, 0.25)' },
  // Ctrl/Cmd-hovered link in `cm-link-click.ts`.
  '.cm-md-link': {
    textDecoration: 'underline',
    textUnderlineOffset: '2px',
    cursor: 'pointer',
  },
};

// Built once each, not per theme switch: `EditorView.theme` mints a fresh class
// name on every call, and those accumulate in the document's stylesheet.
const lightTheme = EditorView.theme(themeSpec, { dark: false });
const darkTheme = EditorView.theme(themeSpec, { dark: true });

const isDarkTheme = () => document.documentElement.getAttribute('data-theme') === 'dark';

/** The theme has to be swapped along with the highlight style so CodeMirror's
 *  own `&dark` base rules match the app's theme. */
const appearanceFor = (dark: boolean): Extension => [
  dark ? darkTheme : lightTheme,
  syntaxHighlighting(dark ? oneDarkHighlightStyle : defaultHighlightStyle, { fallback: true }),
];

const readOnlyExtension = (readonly: boolean): Extension => [
  EditorState.readOnly.of(readonly),
  EditorView.editable.of(!readonly),
];

export class SourceEditor {
  private wrapper: HTMLElement;
  private editorView: EditorView;
  private appearanceCompartment = new Compartment();
  /** Only here so {@link value} can empty the undo stack; see the setter. */
  private historyCompartment = new Compartment();
  private readOnlyCompartment = new Compartment();
  /** Markdown highlighting, filled in the first time the editor is shown: the
   *  language pulls in the HTML, CSS and JavaScript grammars for embedded
   *  code, which most sessions never need. */
  private languageCompartment = new Compartment();
  private languageLoad: Promise<void> | null = null;
  private themeObserver: MutationObserver;
  private visible = false;

  constructor(host: HTMLElement, onInput: (value: string) => void) {
    this.wrapper = document.createElement('div');
    this.wrapper.id = 'source-editor';
    this.wrapper.style.cssText = 'display: none; height: 100%;';
    host.appendChild(this.wrapper);

    const extensions: Extension[] = [
      lineNumbers(),
      highlightActiveLineGutter(),
      highlightActiveLine(),
      this.historyCompartment.of(history()),
      this.readOnlyCompartment.of(readOnlyExtension(false)),
      dropCursor(),
      indentOnInput(),
      EditorView.lineWrapping,
      this.languageCompartment.of([]),
      this.appearanceCompartment.of(appearanceFor(isDarkTheme())),
      highlightSelectionMatches(),
      cmSearchHighlight,
      // Alt+click / Alt+drag multi-cursor plus Alt+J occurrence selection.
      multiCursorSupport,
      // Ctrl/Cmd+click a link to open it in the system browser.
      cmLinkClick,
      linkCompletionExtension(),
      keymap.of([...defaultKeymap, ...historyKeymap, indentWithTab]),
      EditorView.updateListener.of((update) => {
        if (update.docChanged) {
          onInput(update.state.doc.toString());
        }
      }),
    ];

    this.editorView = new EditorView({
      state: EditorState.create({ doc: '', extensions }),
      parent: this.wrapper,
    });

    this.themeObserver = new MutationObserver(() => {
      this.editorView.dispatch({
        effects: this.appearanceCompartment.reconfigure(appearanceFor(isDarkTheme())),
      });
    });
    this.themeObserver.observe(document.documentElement, {
      attributes: true,
      attributeFilter: ['data-theme'],
    });
  }

  get view(): EditorView {
    return this.editorView;
  }

  get isVisible(): boolean {
    return this.visible;
  }

  get value(): string {
    return this.editorView.state.doc.toString();
  }

  /**
   * Load a whole document. This is never an edit — it is the app handing the
   * editor a different text — so it neither enters the undo stack nor leaves
   * anything behind it reachable: one Ctrl+Z used to swap the *previous*
   * document back in, which is the bug the "switching modes clears undo
   * history" warning was papering over.
   */
  set value(next: string) {
    if (next === this.value) return;
    const view = this.editorView;
    const loaded = view.state.update({
      changes: { from: 0, to: view.state.doc.length, insert: next },
      selection: EditorSelection.single(0),
    }).state;
    // `history()` is backed by a module-level StateField, so handing the
    // compartment a fresh `history()` reuses the same (still populated)
    // field. Dropping the extension is what actually discards the stack.
    const withoutHistory = loaded.update({ effects: this.historyCompartment.reconfigure([]) }).state;
    // A new state rather than a dispatched transaction: while the editor has
    // not been measured since it was last hidden, a transaction maps the old
    // viewport over the whole replacement and the view renders every line of
    // it — about 2 s for a 1 MB document in WebKitGTK. A new state starts
    // from a small viewport. It also bypasses the update listener, so loading
    // a file does not look like the user typing.
    view.setState(withoutHistory.update({ effects: this.historyCompartment.reconfigure(history()) }).state);
  }

  show(): void {
    this.languageLoad ??= import('@codemirror/lang-markdown').then(({ markdown }) => {
      this.editorView.dispatch({ effects: this.languageCompartment.reconfigure(markdown()) });
    }).catch((err) => console.warn('[source] markdown language failed to load:', err));
    this.visible = true;
    this.wrapper.style.display = 'block';
    // The view measured itself while hidden (zero height), so line heights and
    // the viewport are stale until it is laid out again.
    this.editorView.requestMeasure();
  }

  hide(): void {
    this.visible = false;
    this.wrapper.style.display = 'none';
  }

  focus(): void {
    this.editorView.focus();
  }

  setReadonly(readonly: boolean): void {
    this.editorView.dispatch({ effects: this.readOnlyCompartment.reconfigure(readOnlyExtension(readonly)) });
  }

  destroy(): void {
    this.themeObserver.disconnect();
    this.editorView.destroy();
    this.wrapper.remove();
  }
}
