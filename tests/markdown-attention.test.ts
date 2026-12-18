import test from 'node:test';
import assert from 'node:assert/strict';
import { unified } from 'unified';
import remarkParse from 'remark-parse';
import remarkStringify from 'remark-stringify';
import remarkGfm from 'remark-gfm';
import type { Root, PhrasingContent } from 'mdast';
import { attentionHandlers } from '../src/editor/mdast-attention';

const processor = () => unified().use(remarkParse).use(remarkGfm).use(remarkStringify, { handlers: attentionHandlers });

function roundTrip(children: PhrasingContent[]): { markdown: string; back: Root } {
  const tree: Root = { type: 'root', children: [{ type: 'paragraph', children }] };
  const markdown = processor().stringify(tree);
  return { markdown, back: processor().parse(markdown) as Root };
}

function types(root: Root): string[] {
  const out: string[] = [];
  const walk = (node: { type: string; children?: unknown[] }) => {
    out.push(node.type);
    node.children?.forEach((c) => walk(c as { type: string; children?: unknown[] }));
  };
  walk(root);
  return out;
}

for (const kind of ['strong', 'emphasis', 'delete'] as const) {
  test(`${kind} wrapped in CJK punctuation between CJK letters reads back as ${kind}`, () => {
    const { markdown, back } = roundTrip([
      { type: 'text', value: '前' },
      { type: kind, children: [{ type: 'text', value: '（重点）' }] },
      { type: 'text', value: '后' },
    ]);
    assert.ok(types(back).includes(kind), markdown);
  });
}

test('emphasis keeps the marker recorded on the node', () => {
  const tree: Root = {
    type: 'root',
    children: [{
      type: 'paragraph',
      children: [
        { type: 'emphasis', marker: '_', children: [{ type: 'text', value: 'a' }] } as PhrasingContent,
        { type: 'text', value: ' and ' },
        { type: 'strong', marker: '_', children: [{ type: 'text', value: 'b' }] } as PhrasingContent,
        { type: 'text', value: ' and ' },
        { type: 'emphasis', children: [{ type: 'text', value: 'c' }] },
      ],
    }],
  };
  const markdown = processor().stringify(tree);
  assert.equal(markdown, '_a_ and __b__ and *c*\n');
});

test('a marker that cannot form inside a word falls back to the other one', () => {
  const tree: Root = {
    type: 'root',
    children: [{
      type: 'paragraph',
      children: [
        { type: 'text', value: 'in' },
        { type: 'emphasis', marker: '_', children: [{ type: 'text', value: 'side' }] } as PhrasingContent,
        { type: 'text', value: 'word' },
      ],
    }],
  };
  const markdown = processor().stringify(tree);
  const back = processor().parse(markdown) as Root;
  assert.ok(types(back).includes('emphasis'), markdown);
});
