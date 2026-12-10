import type { MilkdownPlugin } from '@milkdown/kit/ctx';
import { hrSchema, paragraphSchema } from '@milkdown/kit/preset/commonmark';
import { InputRule } from '@milkdown/kit/prose/inputrules';
import { TextSelection, type Command, type Transaction } from '@milkdown/kit/prose/state';
import type { Transform } from '@milkdown/kit/prose/transform';
import { $inputRule, $remark, $useKeymap } from '@milkdown/kit/utils';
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
 * Replaces Milkdown's `insertHrInputRule`, which fired the moment `---` was
 * typed and left the new divider selected — the next keystroke typed over it.
 * This one waits for Enter (Milkdown runs input rules on Enter too, ahead of
 * the keymap), covers `===` as well (see {@link RULE_INPUT}), and puts the
 * cursor on a fresh line below. A divider is always written `---`, whatever
 * was typed to make it.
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
// Not undoable: Backspace below a divider always gives `---` (see
// ruleToTextOnBackspace), rather than the `===` just typed only while that
// is still the last thing that happened.
}, { undoable: false }));

interface UndoableInputRule {
  transform: Transform;
  from: number;
  to: number;
  text: string;
}

/**
 * Backspace right after an input rule that Enter set off — `#`, `>`, a list
 * marker or a code fence finished with Enter, since Milkdown runs every input
 * rule on Enter. The stock undo puts back the text that was
 * "typed", which for Enter is a newline character: the paragraph became
 * `#⏎` with the caret after the newline, looked like the start of the next
 * line, and never matched a rule again. This restores the text without it.
 */
const undoEnterInputRule: Command = (state, dispatch) => {
  for (const plugin of state.plugins) {
    if (!plugin.spec.isInputRules) continue;
    const undoable = plugin.getState(state) as UndoableInputRule | null | undefined;
    if (!undoable) continue;
    if (undoable.text !== '\n') return false;
    if (dispatch) {
      const tr: Transaction = state.tr;
      const steps = undoable.transform.steps;
      for (let i = steps.length - 1; i >= 0; i--) tr.step(steps[i].invert(undoable.transform.docs[i]));
      dispatch(tr.setSelection(TextSelection.create(tr.doc, undoable.from)).scrollIntoView());
    }
    return true;
  }
  return false;
};

/**
 * Backspace at the start of the line below a divider turns the divider back
 * into `---`, caret after it — the same however the divider came to be, and
 * the inverse of pressing Enter on `---`. An empty line below goes with it.
 * By default the divider only got selected, and the next Backspace deleted it.
 */
const ruleToTextOnBackspace = $useKeymap('ruleToTextOnBackspace', {
  RuleToText: {
    shortcuts: 'Backspace',
    priority: 100,
    command: (ctx) => {
      const command: Command = (state, dispatch) => {
        if (undoEnterInputRule(state, dispatch)) return true;
        const { $cursor } = state.selection as TextSelection;
        if (!$cursor || $cursor.parentOffset !== 0 || $cursor.depth < 1) return false;
        const index = $cursor.index($cursor.depth - 1);
        if (index === 0) return false;
        const container = $cursor.node($cursor.depth - 1);
        const before = container.child(index - 1);
        if (before.type !== hrSchema.type(ctx)) return false;
        if (dispatch) {
          const lineStart = $cursor.before();
          const ruleStart = lineStart - before.nodeSize;
          const text = paragraphSchema.type(ctx).create(null, state.schema.text('---'));
          const end = $cursor.parent.content.size === 0 ? $cursor.after() : lineStart;
          const tr = state.tr.replaceWith(ruleStart, end, text);
          dispatch(tr.setSelection(TextSelection.create(tr.doc, ruleStart + 1 + 3)).scrollIntoView());
        }
        return true;
      };
      return command;
    },
  },
});

export const markdownRepairPlugins: MilkdownPlugin[] = [
  ...remarkEqualsRule,
  insertRuleInputRule,
  ...ruleToTextOnBackspace,
];
