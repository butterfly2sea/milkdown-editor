import { test } from 'node:test';
import assert from 'node:assert/strict';
import { analyzeDoc, type DocEntry } from '../src/workspace/doc-index';
import { buildGraph, localGraph } from '../src/graph/graph-data';

const docs = new Map<string, DocEntry>([
  ['/kb/index.md', analyzeDoc('/kb/index.md', '[a](wiki/a.md) [b](wiki/b) ![img](x.png) [a again](./wiki/a.md#s)', null)],
  ['/kb/wiki/a.md', analyzeDoc('/kb/wiki/a.md', '[c](../notes/c.md) [self](a.md) [web](https://x.com)', null)],
  ['/kb/wiki/b.md', analyzeDoc('/kb/wiki/b.md', '[index](../index.md)', null)],
  ['/kb/notes/c.md', analyzeDoc('/kb/notes/c.md', '# C', null)],
  ['/kb/notes/lonely.md', analyzeDoc('/kb/notes/lonely.md', '# 孤立 [missing](nope.md)', null)],
]);
const relative = (p: string) => p.slice('/kb/'.length);

test('buildGraph 以文档为节点、文档间链接为边，合并重复并忽略图片与外链', () => {
  const g = buildGraph(docs, { relative });
  assert.deepEqual(g.links.map((l) => `${relative(l.source)}>${relative(l.target)}`).sort(),
    ['index.md>wiki/a.md', 'index.md>wiki/b.md', 'wiki/a.md>notes/c.md', 'wiki/b.md>index.md']);
  const byId = Object.fromEntries(g.nodes.map((n) => [relative(n.id), n]));
  assert.equal(byId['index.md'].degree, 2);
  assert.equal(byId['index.md'].inbound, 1);
  assert.equal(byId['wiki/a.md'].group, 'wiki');
  assert.equal(byId['index.md'].group, '');
  assert.equal(byId['notes/lonely.md'], undefined);
  assert.equal(buildGraph(docs, { relative, includeOrphans: true }).nodes.length, 5);
});

test('localGraph 取中心文档指定跳数内的邻居（不分方向）', () => {
  const g = buildGraph(docs, { relative });
  const ids = (depth: number) => localGraph(g, '/kb/wiki/b.md', depth).nodes.map((n) => relative(n.id)).sort();
  assert.deepEqual(ids(1), ['index.md', 'wiki/b.md']);
  assert.deepEqual(ids(2), ['index.md', 'wiki/a.md', 'wiki/b.md']);
  assert.deepEqual(ids(3), ['index.md', 'notes/c.md', 'wiki/a.md', 'wiki/b.md']);
  assert.equal(localGraph(g, '/kb/wiki/b.md', 1).links.length, 2);
});
