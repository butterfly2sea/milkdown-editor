import { test } from 'node:test';
import assert from 'node:assert/strict';
import { IgnoreMatcher } from '../src/workspace/ignore';

test('默认跳过 .git、node_modules 与 raw/ 下的音视频', () => {
  const m = new IgnoreMatcher();
  assert.equal(m.ignores('.git', true), true);
  assert.equal(m.ignores('.git/config', false), true);
  assert.equal(m.ignores('a/node_modules/x.md', false), true);
  assert.equal(m.ignores('raw/2026/talk.mp4', false), true);
  assert.equal(m.ignores('raw/2026/talk.md', false), false);
  assert.equal(m.ignores('notes/talk.mp4', false), false);
});

test('.gitignore 规则：通配、锚定、仅目录、否定', () => {
  const m = new IgnoreMatcher();
  m.addIgnoreFile(['*.log', '/build', 'tmp/', 'docs/**/draft-*.md', '!keep.log', '# 注释', ''].join('\n'));
  assert.equal(m.ignores('a/b/x.log', false), true);
  assert.equal(m.ignores('keep.log', false), false);
  assert.equal(m.ignores('build', true), true);
  assert.equal(m.ignores('sub/build', true), false);
  assert.equal(m.ignores('sub/tmp', true), true);
  assert.equal(m.ignores('sub/tmp', false), false);
  assert.equal(m.ignores('sub/tmp/a.md', false), true);
  assert.equal(m.ignores('docs/a/b/draft-1.md', false), true);
  assert.equal(m.ignores('docs/draft-1.md', false), true);
  assert.equal(m.ignores('docs/final.md', false), false);
});

test('子目录中的 .gitignore 只作用于该目录', () => {
  const m = new IgnoreMatcher();
  m.addIgnoreFile('*.md\n', 'private');
  assert.equal(m.ignores('private/a.md', false), true);
  assert.equal(m.ignores('public/a.md', false), false);
});
