import type { MilkdownPlugin } from '@milkdown/kit/ctx';
import { hrSchema, paragraphSchema } from '@milkdown/kit/preset/commonmark';
import { InputRule } from '@milkdown/kit/prose/inputrules';
import { TextSelection } from '@milkdown/kit/prose/state';
import { $inputRule, $remark } from '@milkdown/kit/utils';
import { brTagsToBreaks, equalsLinesToRules, RULE_INPUT } from '../markdown-repairs';

type Tree = Parameters<typeof equalsLinesToRules>[0];

const remarkEqualsRule = $remark('remarkEqualsRule', () => () => (tree: unknown) => {
  equalsLinesToRules(tree as Tree);
});

/** Takes the place of Milkdown's `remarkPreserveEmptyLinePlugin`, under the
 *  same id: the paragraph serializer checks for that id before writing an
 *  empty line as `<br />`, and this reads those back the same way. Milkdown's
 *  own pass also deleted every other `<br>`, dropping line breaks inside text
 *  and table cells. */
export const remarkPreserveEmptyLine = $remark('remark-preserve-empty-line', () => () => (tree: unknown) => {
  brTagsToBreaks(tree as Tree);
});

/**
 * Replaces Milkdown's `insertHrInputRule`, which left the new divider selected
 * and no line after it — the very next keystroke typed over the divider, so
 * `---` followed by text lost the divider. This one puts the cursor on a fresh
 * line below, and also covers Enter and `===` (see {@link RULE_INPUT}).
 * Milkdown runs input rules on Enter too, ahead of the keymap.
 */
export const insertRuleInputRule = $inputRule((ctx) => new InputRule(RULE_INPUT, (state, _match, start, end) => {
  const $start = state.doc.resolve(start);
  const paragraph = $start.parent;
  if (paragraph.type !== paragraphSchema.type(ctx) || end !== $start.end()) return null;
  const from = $start.before();
  const tr = state.tr.replaceWith(from, $start.after(), [
    hrSchema.type(ctx).create(),
    paragraphSchema.type(ctx).create(),
  ]);
  return tr.setSelection(TextSelection.create(tr.doc, from + 2)).scrollIntoView();
}));

export const markdownRepairPlugins: MilkdownPlugin[] = [
  ...remarkEqualsRule,
  insertRuleInputRule,
];
