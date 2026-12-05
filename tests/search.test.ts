import { test } from 'node:test';
import assert from 'node:assert/strict';
import { analyzeDoc } from '../src/workspace/doc-index';
import { fuzzyScore, quickOpen, searchText } from '../src/workspace/search';

const docs = [
  analyzeDoc('/kb/wiki/知识管理.md', '---\ntitle: 卡片笔记法\n---\n# 方法\n## 渐进总结\n正文 alpha beta alpha\n', null),
  analyzeDoc('/kb/notes/daily.md', '# 2026-12-06\nAlpha here\n', null),
];

test('fuzzyScore 识别子序列并偏好连续匹配', () => {
  assert.equal(fuzzyScore('xyz', 'abc'), -1);
  assert.ok(fuzzyScore('dly', 'daily.md') > 0);
  assert.ok(fuzzyScore('dai', 'daily.md') > fuzzyScore('dly', 'daily.md'));
});

test('quickOpen 匹配文件名、frontmatter 标题与小节标题', () => {
  const rel = (p: string) => p.slice(4);
  assert.equal(quickOpen(docs, '卡片', rel)[0].doc.name, '知识管理.md');
  const byHeading = quickOpen(docs, '渐进', rel)[0];
  assert.equal(byHeading.heading, '渐进总结');
  assert.equal(quickOpen(docs, 'daily', rel)[0].doc.name, 'daily.md');
});

test('searchText 返回行号、片段与第几处匹配', () => {
  const hits = searchText(docs, 'ALPHA');
  assert.deepEqual(hits.map((h) => [h.doc.name, h.line, h.occurrence]), [['知识管理.md', 6, 0], ['daily.md', 2, 0]]);
  assert.equal(searchText(docs, 'a').length, 0);
});
