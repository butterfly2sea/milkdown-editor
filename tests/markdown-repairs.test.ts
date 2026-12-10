import { test } from 'node:test';
import assert from 'node:assert/strict';
import { brTagsToBreaks } from '../src/editor/markdown-repairs';

const text = (value: string) => ({ type: 'text', value });
const para = (...children: object[]) => ({ type: 'paragraph', children });

test('正文与表格中的 <br> 是换行；只含 <br /> 的段落是空行', () => {
  const cell = { type: 'tableCell', children: [text('a'), { type: 'html', value: '<br>' }, text('b')] };
  const inline = para(text('a'), { type: 'html', value: '<br/>' }, text('b'));
  const empty = para({ type: 'html', value: '<br />' });
  const other = para(text('x'), { type: 'html', value: '<u>' });
  const tree = { type: 'root', children: [inline, empty, { type: 'table', children: [{ type: 'tableRow', children: [cell] }] }, other] };
  brTagsToBreaks(tree);
  assert.deepEqual(inline.children.map((n) => n.type), ['text', 'break', 'text']);
  assert.deepEqual(empty.children, []);
  assert.deepEqual(cell.children.map((n) => n.type), ['text', 'break', 'text']);
  assert.deepEqual(other.children.map((n) => n.type), ['text', 'html']);
});
