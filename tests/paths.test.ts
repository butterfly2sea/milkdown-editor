import { test } from 'node:test';
import assert from 'node:assert/strict';
import { normalizePath, relativePath, resolveLocalPath } from '../src/storage/paths';

const doc = '/kb/notes/x/y.md';

test('resolveLocalPath 解析各种相对与绝对写法', () => {
  assert.equal(resolveLocalPath('../../img/a.png', doc), '/kb/img/a.png');
  assert.equal(resolveLocalPath('../a.png', doc), '/kb/notes/a.png');
  assert.equal(resolveLocalPath('./b.png', doc), '/kb/notes/x/b.png');
  assert.equal(resolveLocalPath('../../../../a.png', doc), '/a.png');
  assert.equal(resolveLocalPath('%E5%9B%BE/a%20b.png', doc), '/kb/notes/x/图/a b.png');
  assert.equal(resolveLocalPath('/abs/c.png', doc), '/abs/c.png');
  assert.equal(resolveLocalPath('..\\..\\w.png', doc), '/kb/w.png');
});

test('resolveLocalPath 处理 Windows 盘符、尖括号与查询串', () => {
  assert.equal(resolveLocalPath('..\\img\\a.png', 'C:\\kb\\notes\\y.md'), 'C:/kb/img/a.png');
  assert.equal(resolveLocalPath('<my img.png>', doc), '/kb/notes/x/my img.png');
  assert.equal(resolveLocalPath('a.png?raw=1#frag', doc), '/kb/notes/x/a.png');
  assert.equal(resolveLocalPath('a.png', null), null);
});

test('resolveLocalPath 在远程工作区内解析', () => {
  const remote = 'mdws://abc/kb/notes/y.md';
  assert.equal(resolveLocalPath('../img/a.png', remote), 'mdws://abc/kb/img/a.png');
  assert.equal(resolveLocalPath('/kb/z.md', remote), 'mdws://abc/kb/z.md');
  assert.equal(resolveLocalPath('../../../a.md', remote), 'mdws://abc/a.md');
});

test('normalizePath 与 relativePath', () => {
  assert.equal(normalizePath('/a//b/./c/../d'), '/a/b/d');
  assert.equal(normalizePath('a/../../b'), '../b');
  assert.equal(relativePath('/kb/notes/x', '/kb/wiki/a.md'), '../../wiki/a.md');
  assert.equal(relativePath('/kb', '/kb/a.md'), 'a.md');
  assert.equal(relativePath('mdws://abc/kb/n', 'mdws://abc/kb/w/a.md'), '../w/a.md');
});
