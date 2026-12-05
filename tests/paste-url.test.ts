import { test } from 'node:test';
import assert from 'node:assert/strict';
import { extractTitle } from '../src/editor/plugins/paste-url-title';

test('extractTitle 取 title，退回 og:title', () => {
  assert.equal(extractTitle('<html><head><title>\n  示例 页面 </title></head>'), '示例 页面');
  assert.equal(extractTitle('<meta property="og:title" content="OG 标题"><title></title>'), 'OG 标题');
  assert.equal(extractTitle('<p>no title</p>'), null);
});
