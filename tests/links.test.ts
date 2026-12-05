import { test } from 'node:test';
import assert from 'node:assert/strict';
import { scanLinks } from '../src/workspace/md-links';
import { combineMaps, moveMap, rewriteLinks } from '../src/workspace/link-rewrite';

test('scanLinks 找出链接与图片，跳过代码与 frontmatter', () => {
  const text = [
    '---',
    'see: "[x](fm.md)"',
    '---',
    '[a](./a.md) and ![img](../img/p.png "t")',
    '`[no](code.md)` [b](<b c.md>)',
    '```',
    '[no](fence.md)',
    '```',
    '[ref]: ./ref.md',
    '[![badge](badge.svg)](target.md)',
    '[paren](a_(1).md)',
  ].join('\n');
  const links = scanLinks(text).map((l) => [l.href, l.isImage, l.line]);
  assert.deepEqual(links, [
    ['./a.md', false, 4],
    ['../img/p.png', true, 4],
    ['<b c.md>', false, 5],
    ['./ref.md', false, 9],
    ['badge.svg', true, 10],
    ['target.md', false, 10],
    ['a_(1).md', false, 11],
  ]);
});

test('移动目标文件时改写指向它的链接', () => {
  const text = 'x [w](../wiki/a.md#sec) y [n](../wiki/a) z [o](other.md) [h](https://e.com/a.md)';
  const out = rewriteLinks(text, '/kb/notes/n.md', '/kb/notes/n.md', moveMap('/kb/wiki/a.md', '/kb/archive/2026/a.md'));
  assert.equal(out, 'x [w](../archive/2026/a.md#sec) y [n](../archive/2026/a) z [o](other.md) [h](https://e.com/a.md)');
});

test('移动文档自身时改写它向外的链接与图片', () => {
  const text = '![](./n.assets/p.png) [w](../wiki/a.md) [s](./same.md)';
  const map = combineMaps(moveMap('/kb/notes/n.md', '/kb/deep/x/n.md'), moveMap('/kb/notes/n.assets', '/kb/deep/x/n.assets'));
  const out = rewriteLinks(text, '/kb/notes/n.md', '/kb/deep/x/n.md', map);
  assert.equal(out, '![](./n.assets/p.png) [w](../../wiki/a.md) [s](../../notes/same.md)');
});

test('移动目录时改写目录内外的链接，并保留编码风格', () => {
  const map = moveMap('/kb/wiki', '/kb/知识');
  assert.equal(rewriteLinks('[a](../wiki/b%20c.md)', '/kb/notes/n.md', '/kb/notes/n.md', map), '[a](../%E7%9F%A5%E8%AF%86/b%20c.md)');
  assert.equal(rewriteLinks('[a](<../wiki/b c.md>)', '/kb/notes/n.md', '/kb/notes/n.md', map), '[a](<../知识/b c.md>)');
  assert.equal(rewriteLinks('[a](/kb/wiki/b.md)', '/kb/notes/n.md', '/kb/notes/n.md', map), '[a](/kb/知识/b.md)');
  assert.equal(rewriteLinks('[a](./x.md)', '/kb/wiki/n.md', '/kb/知识/n.md', map), null);
});

test('改名复制后把图片链接指向新的 assets 目录', () => {
  const out = rewriteLinks('![](x.assets/a.png) ![](./x.assets/b.png) [o](other.md)', '/d/x-2.md', '/d/x-2.md', moveMap('/d/x.assets', '/d/x-2.assets'));
  assert.equal(out, '![](x-2.assets/a.png) ![](./x-2.assets/b.png) [o](other.md)');
});
