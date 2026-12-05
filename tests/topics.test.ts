import { test } from 'node:test';
import assert from 'node:assert/strict';
import { parseTopicTree } from '../src/workspace/topics';
import { analyzeDoc } from '../src/workspace/doc-index';
import { facetCounts, filterDocs } from '../src/workspace/facets';

test('parseTopicTree 以标题层级与其下链接构成导航树', () => {
  const nav = [
    '---', 'title: 索引', '---',
    '# 认知', '## 方法', '- [卡片](wiki/card.md)', '  - [子项](wiki/sub.md#要点)',
    '- 分组', '  - [组内](notes/g.md)', '- 普通文字',
    '## 空标题', '# 外部', '- [网页](https://x.com)',
  ].join('\n');
  const tree = parseTopicTree(nav, '/kb/index.md');
  assert.equal(tree.length, 1);
  const method = tree[0].children[0];
  assert.equal(method.label, '方法');
  assert.equal(method.children[0].path, '/kb/wiki/card.md');
  assert.deepEqual([method.children[0].children[0].path, method.children[0].children[0].anchor], ['/kb/wiki/sub.md', '要点']);
  assert.equal(method.children[1].label, '分组');
  assert.equal(method.children[1].children[0].path, '/kb/notes/g.md');
  assert.equal(method.children.length, 2);
});

test('facetCounts 与 filterDocs 按 frontmatter 分面', () => {
  const docs = [
    analyzeDoc('/a.md', '---\ntype: note\nstatus: draft\ndate: 2026-11-02\n---\n# A', null),
    analyzeDoc('/b.md', '---\nmetadata:\n  type: note\nverdict: keep\ncreated: 2026-12-01\n---\n# B', null),
    analyzeDoc('/c.md', '# C', null),
  ];
  const counts = facetCounts(docs);
  assert.equal(counts.type.get('note'), 2);
  assert.equal(counts.month.get('2026-12'), 1);
  assert.deepEqual(filterDocs(docs, { type: 'note' }).map((d) => d.title), ['B', 'A']);
  assert.deepEqual(filterDocs(docs, {}, 'c').map((d) => d.title), ['C']);
});
