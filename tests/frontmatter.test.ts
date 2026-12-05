import { test } from 'node:test';
import assert from 'node:assert/strict';
import { documentFields, parseFields } from '../src/editor/frontmatter-fields';

test('parseFields 读取标量、列表与嵌套键', () => {
  const fields = parseFields([
    'title: "设计: 第一版"',
    'status: draft',
    'tags: [a, "b c"]',
    'aliases:',
    '  - x',
    '  - "y"',
    'metadata:',
    '  type: project',
    'confidence: 0.8 # 估计',
    'body: |',
    '  long text',
  ].join('\n'));
  assert.deepEqual(fields, {
    title: '设计: 第一版',
    status: 'draft',
    tags: ['a', 'b c'],
    aliases: ['x', 'y'],
    'metadata.type': 'project',
    confidence: '0.8',
  });
});

test('documentFields 只读文首的 frontmatter', () => {
  assert.deepEqual(documentFields('---\nverdict: keep\n---\n# T'), { verdict: 'keep' });
  assert.deepEqual(documentFields('# T\n---\nverdict: keep\n---\n'), {});
});
