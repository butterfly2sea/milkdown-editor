import { test } from 'node:test';
import assert from 'node:assert/strict';
import { brTagsToBreaks, equalsLinesToRules, RULE_INPUT } from '../src/editor/markdown-repairs';

const text = (value: string) => ({ type: 'text', value });
const para = (...children: object[]) => ({ type: 'paragraph', children });

test('单独一行的 ===== 变成分割线，含其他文字的段落不变', () => {
  const tree = { type: 'root', children: [para(text('=============')), para(text('a == b')), para(text('==='), text('x'))] };
  equalsLinesToRules(tree);
  assert.deepEqual(tree.children.map((n) => n.type), ['thematicBreak', 'paragraph', 'paragraph']);
});

test('分割线只在回车时生成：一行三个以上同种 - * _ =', () => {
  for (const typed of ['---\n', '***\n', '___\n', '===\n', '=============\n', '-----\n']) assert.ok(RULE_INPUT.test(typed), JSON.stringify(typed));
  for (const typed of ['---', '*** ', '___ ', '===', '--\n', '== a ==\n', '-=-\n', 'x---\n', '---x']) assert.ok(!RULE_INPUT.test(typed), JSON.stringify(typed));
});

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
