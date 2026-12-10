// mdast fix-ups applied right after parsing, for Markdown the editor would
// otherwise show wrongly or lose. Pure functions over the tree, so they are
// unit-tested without an editor.

interface MdNode {
  type: string;
  value?: string;
  children?: MdNode[];
}

const BR_TAG = /^<br\s*\/?>$/i;

function walk(node: MdNode, visit: (node: MdNode, index: number, parent: MdNode) => void): void {
  if (!node.children) return;
  // Backwards, so a visitor may replace or remove the child it is given.
  for (let i = node.children.length - 1; i >= 0; i--) {
    walk(node.children[i], visit);
    visit(node.children[i], i, node);
  }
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
