import { $remark } from '@milkdown/kit/utils';
import { brTagsToBreaks } from '../markdown-repairs';

type Tree = Parameters<typeof brTagsToBreaks>[0];

/** Takes the place of Milkdown's `remarkPreserveEmptyLinePlugin`, under the
 *  same id: the paragraph serializer checks for that id before writing an
 *  empty line as `<br />`, and this reads those back the same way. Milkdown's
 *  own pass also deleted every other `<br>`, dropping line breaks inside text
 *  and table cells. */
export const remarkPreserveEmptyLine = $remark('remark-preserve-empty-line', () => () => (tree: unknown) => {
  brTagsToBreaks(tree as Tree);
});
