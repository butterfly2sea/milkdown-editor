import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Schema } from 'prosemirror-model';
import { EditorState, TextSelection } from 'prosemirror-state';
import {
  applyMarkRule,
  HIGHLIGHT_RULE,
  HIGHLIGHT_SOURCE,
  STRIKETHROUGH_RULE,
  UNDERSCORE_EMPHASIS_RULE,
} from '../src/editor/anchored-mark-rule';

const schema = new Schema({
  nodes: {
    doc: { content: 'paragraph+' },
    paragraph: { content: 'text*' },
    text: {},
  },
  marks: {
    emphasis: { attrs: { marker: { default: '*' } } },
    strike: {},
    code: { code: true },
  },
});

/** What ProseMirror's input-rule runner does for one keystroke at the end of
 *  the only paragraph: match against the text before the caret plus the typed
 *  character, and derive `start` from the match length. */
function typeAtEnd(text: string, typed: string, pattern: RegExp, mark: string) {
  const doc = schema.node('doc', null, [schema.node('paragraph', null, text ? [schema.text(text)] : [])]);
  const caret = doc.content.size - 1;
  const state = EditorState.create({ doc, selection: TextSelection.create(doc, caret) });
  const match = pattern.exec(text + typed);
  if (!match) return null;
  const start = caret - (match[0].length - typed.length);
  const tr = applyMarkRule(state, match, start, caret, schema.marks[mark]!);
  return tr ? { paragraph: tr.doc.child(0), storedMarks: tr.storedMarks } : null;
}

const TEST_MD_LINE = '同类文档：部署文档_2026-08-06_新机104.244.92.76.md（tq，butterfly2sea.us）、部署文档_2026-06-14.md。';

test('下划线强调：行内已有成对下划线时，在行尾输入不再触发', () => {
  for (const typed of ['X', '_', '。']) {
    assert.equal(UNDERSCORE_EMPHASIS_RULE.exec(TEST_MD_LINE + typed), null, `typed ${typed}`);
  }
  assert.equal(UNDERSCORE_EMPHASIS_RULE.exec('x 部署文档_2026-08-06_新机.md 和 部署文档_2026-06-A'), null);
});

test('下划线强调：词内（含中文词内）的下划线不开启强调', () => {
  assert.equal(UNDERSCORE_EMPHASIS_RULE.exec('文档_2026_'), null);
  assert.equal(UNDERSCORE_EMPHASIS_RULE.exec('my_var_'), null);
});

test('下划线强调：正常输入 _文字_ 只包住光标前最近的一对', () => {
  assert.equal(UNDERSCORE_EMPHASIS_RULE.exec('这是 _重点_')?.[1], '重点');
  const match = UNDERSCORE_EMPHASIS_RULE.exec('先 _甲_ 再 _乙_');
  assert.equal(match?.[0], '_乙_');
});

test('删除线与高亮：匹配必须紧贴光标', () => {
  assert.equal(STRIKETHROUGH_RULE.exec('命令 a ~~old~~ b 之后X'), null);
  assert.equal(STRIKETHROUGH_RULE.exec('删掉 ~~旧的~~')?.[2], '旧的');
  assert.equal(STRIKETHROUGH_RULE.exec('~甲~ 和 ~乙~')?.[0], '~乙~');
  assert.equal(HIGHLIGHT_RULE.exec('比较 a ==b== c 之后X'), null);
  assert.equal(HIGHLIGHT_RULE.exec('这里 ==重点==')?.[1], '重点');
});

test('applyMarkRule：去掉定界符、给内容加 mark，且不把 mark 带到下一个字', () => {
  const result = typeAtEnd('前文 _重点', '_', UNDERSCORE_EMPHASIS_RULE, 'emphasis');
  assert.ok(result);
  assert.equal(result.paragraph.textContent, '前文 重点');
  assert.equal(result.paragraph.child(0).text, '前文 ');
  assert.equal(result.paragraph.child(1).text, '重点');
  assert.ok(result.paragraph.child(1).marks.some((m) => m.type.name === 'emphasis'));
  assert.ok(!(result.storedMarks ?? []).some((m) => m.type.name === 'emphasis'));
});

test('applyMarkRule：双字符定界符的已输入部分也被删除', () => {
  const result = typeAtEnd('删掉 ~~旧的~', '~', STRIKETHROUGH_RULE, 'strike');
  assert.ok(result);
  assert.equal(result.paragraph.textContent, '删掉 旧的');
  assert.ok(result.paragraph.child(1).marks.some((m) => m.type.name === 'strike'));
});

test('applyMarkRule：行内代码里的定界符保持原样', () => {
  const doc = schema.node('doc', null, [schema.node('paragraph', null, [
    schema.text('码 '),
    schema.text('abc _x', [schema.marks.code!.create()]),
  ])]);
  const caret = doc.content.size - 1;
  const state = EditorState.create({ doc, selection: TextSelection.create(doc, caret) });
  const match = UNDERSCORE_EMPHASIS_RULE.exec('码 abc _x_');
  assert.ok(match);
  const start = caret - (match[0].length - 1);
  assert.equal(applyMarkRule(state, match, start, caret, schema.marks.emphasis!), null);
});

test('==高亮== 不会吃进一串等号', () => {
  const all = (s: string) => [...s.matchAll(HIGHLIGHT_SOURCE)].map((m) => m[1]);
  assert.deepEqual(all('=============='), []);
  assert.deepEqual(all('a ==重点== b ==x=='), ['重点', 'x']);
  assert.deepEqual(all('=== 标题 ==='), []);
  assert.deepEqual(all('== 有空格 =='), []);
});
