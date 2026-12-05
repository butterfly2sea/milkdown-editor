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

import { setYamlField } from '../src/editor/frontmatter';

test('setYamlField 只改动对应行', () => {
  const yaml = 'title: A\n# 注释\nstatus: draft\nmetadata:\n  type: user\ntags: [x]';
  assert.equal(setYamlField(yaml, 'status', 'done'), 'title: A\n# 注释\nstatus: done\nmetadata:\n  type: user\ntags: [x]');
  assert.equal(setYamlField(yaml, 'metadata.type', 'project'), 'title: A\n# 注释\nstatus: draft\nmetadata:\n  type: project\ntags: [x]');
  assert.equal(setYamlField('a: 1', 'verdict', 'a: b'), 'a: 1\nverdict: "a: b"');
  assert.equal(setYamlField('a: 1', 'metadata.type', 'user'), 'a: 1\nmetadata:\n  type: user');
});
