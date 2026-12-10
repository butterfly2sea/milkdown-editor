import { test } from 'node:test';
import assert from 'node:assert/strict';
import { hrefPathname } from '../src/sync/webdav-client';

test('PROPFIND 的 href 无论是路径还是完整 URL，都取出解码后的路径', () => {
  const base = 'https://dav.example.com/kb';
  assert.equal(hrefPathname('/kb/%E9%97%AE%E9%A2%98/', base), '/kb/问题/');
  assert.equal(hrefPathname('http://backend:5198/kb/a%20b.md', base), '/kb/a b.md');
  assert.equal(hrefPathname('https://dav.example.com/kb/index.md', base), '/kb/index.md');
});
