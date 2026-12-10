import { InputRule } from '@milkdown/kit/prose/inputrules';
import type { Attrs, MarkType } from '@milkdown/kit/prose/model';
import type { EditorState, Transaction } from '@milkdown/kit/prose/state';

/**
 * ProseMirror runs an input rule against the text before the caret and assumes
 * the match ends right at the caret: it computes `start` as caret minus match
 * length. A pattern without a trailing `$` can match anywhere earlier in the
 * paragraph, so that arithmetic lands on unrelated text — typing at the end of
 * a line that merely contains `文档_2026-08-06_新机` ate the keystroke, deleted
 * characters before the caret and italicised the rest.
 *
 * Every pattern here is anchored, and its content group excludes the delimiter
 * so the shortest pair right before the caret is the only possible match.
 */

/** `_text_`. The opening `_` must not follow a letter or digit: CommonMark
 *  never opens underscore emphasis inside a word, CJK words included. */
export const UNDERSCORE_EMPHASIS_RULE = /(?<![\p{L}\p{N}_])_(?![_\s])([^_]*[^_\s])_$/u;

/** `~text~` and `~~text~~`. */
export const STRIKETHROUGH_RULE = /(?<![\w:/~])(~{1,2})(?![~\s])([^~]*[^~\s])\1$/;

/** `==text==`. */
export const HIGHLIGHT_RULE = /(?<![\w:/=])==([^=\n]+)==$/;

/** `==text==` inside parsed Markdown. Like {@link HIGHLIGHT_RULE}, the text may
 *  not contain `=` and the delimiters may not touch another `=`, so a run of
 *  equals signs (`=====`) stays text. */
export const HIGHLIGHT_SOURCE = /(?<!=)==(?![\s=])([^=]*[^\s=])==(?!=)/g;

/**
 * Turn a delimiter-wrapped match into marked text. The last capture group must
 * be the content. `end` is the caret: the final delimiter character is the one
 * being typed and is not in the document yet.
 */
export function applyMarkRule(
  state: EditorState,
  match: RegExpMatchArray,
  start: number,
  end: number,
  markType: MarkType,
  attrs?: Attrs,
): Transaction | null {
  const content = match[match.length - 1];
  if (!content || touchesCodeMark(state, start, end)) return null;
  const textStart = start + match[0].indexOf(content);
  const textEnd = textStart + content.length;

  const tr = state.tr;
  if (textEnd < end) tr.delete(textEnd, end);
  if (textStart > start) tr.delete(start, textStart);
  tr.addMark(start, start + content.length, markType.create(attrs));
  // Otherwise the next keystroke would carry the new mark along.
  tr.removeStoredMark(markType);
  return tr;
}

/** Inside inline code `_` and `~` are literal. Milkdown runs input rules
 *  through its own runner, which ignores ProseMirror's `inCodeMark` option, so
 *  the check has to live in the handler. */
function touchesCodeMark(state: EditorState, from: number, to: number): boolean {
  const atCaret = state.storedMarks ?? state.doc.resolve(to).marks();
  if (atCaret.some((mark) => mark.type.spec.code)) return true;
  let found = false;
  state.doc.nodesBetween(from, to, (node) => {
    if (node.isInline && node.marks.some((mark) => mark.type.spec.code)) found = true;
  });
  return found;
}

/** A mark input rule that only ever touches the text right before the caret
 *  and never fires inside inline code. */
export function anchoredMarkRule(pattern: RegExp, markType: MarkType, attrs?: Attrs): InputRule {
  return new InputRule(
    pattern,
    (state, match, start, end) => applyMarkRule(state, match, start, end, markType, attrs),
  );
}
