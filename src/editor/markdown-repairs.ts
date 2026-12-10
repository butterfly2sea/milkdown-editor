// mdast fix-ups applied right after parsing, for Markdown the editor would
// otherwise show wrongly or lose. Pure functions over the tree, so they are
// unit-tested without an editor.

interface MdNode {
  type: string;
  value?: string;
  children?: MdNode[];
}

/**
 * What turns a line into a divider, matched against the text before the cursor
 * plus the key just typed (`\n` for Enter): a line of three or more `-`, `*`,
 * `_` or `=`, and only once Enter is pressed — converting as soon as `---` is
 * typed left no way to write a longer run, or anything starting with one.
 * `=====` is not a thematic break in CommonMark, but authors write it as one
 * and expect a line.
 */
export const RULE_INPUT = /^([-*_=])\1{2,}\n$/;

const EQUALS_LINE = /^\s*={3,}\s*$/;

const BR_TAG = /^<br\s*\/?>$/i;

function walk(node: MdNode, visit: (node: MdNode, index: number, parent: MdNode) => void): void {
  if (!node.children) return;
  // Backwards, so a visitor may replace or remove the child it is given.
  for (let i = node.children.length - 1; i >= 0; i--) {
    walk(node.children[i], visit);
    visit(node.children[i], i, node);
  }
}

/** A paragraph that is nothing but `=====` becomes a thematic break. Directly
 *  under a line of text it is already a setext heading underline, so this only
 *  ever sees the free-standing kind. */
export function equalsLinesToRules(tree: MdNode): void {
  walk(tree, (node, index, parent) => {
    if (node.type !== 'paragraph' || node.children?.length !== 1) return;
    const [only] = node.children;
    if (only.type === 'text' && EQUALS_LINE.test(only.value ?? '')) {
      parent.children![index] = { type: 'thematicBreak' };
    }
  });
}

/**
 * `<br>` handling. A paragraph holding nothing but `<br />` is how the editor
 * writes an empty line, so that paragraph is emptied. Any other `<br>` — inside
 * text, or in a table cell where it is the only way to break a line — is a
 * line break and becomes one; Milkdown's own pass deleted those outright.
 */
export function brTagsToBreaks(tree: MdNode): void {
  walk(tree, (node, index, parent) => {
    if (node.type !== 'html' || !BR_TAG.test((node.value ?? '').trim())) return;
    if (parent.type === 'paragraph' && parent.children!.length === 1) parent.children!.splice(index, 1);
    else parent.children![index] = { type: 'break' };
  });
}
