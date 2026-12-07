import { Prec, type Extension } from '@codemirror/state';
import { keymap, type Command } from '@codemirror/view';

/** Claim the key so CodeMirror's own binding never runs, without stopping the
 *  event: it still bubbles to the app's shortcut handler. */
const deferToApp: Command = () => true;

/**
 * Keep CodeMirror's search panel out of code blocks. Crepe only copies a code
 * block's edits back into the document while the block's editor has focus, and
 * a replace made from the panel happens while the panel's input has it. The
 * block then showed the replaced text while the document — and the saved file —
 * kept the old one, until the next keystroke in the block pulled the old text
 * back in around it. Ctrl+F falls through to the app's find bar instead, which
 * edits the document and so reaches the block the normal way. `findNext` opens
 * the same panel when there is no query yet, hence F3 and Mod-G.
 */
export const codeBlockSearchOverride: Extension = Prec.highest(keymap.of([
  { key: 'Mod-f', run: deferToApp },
  { key: 'Mod-g', run: deferToApp, shift: deferToApp },
  { key: 'F3', run: deferToApp, shift: deferToApp },
]));
