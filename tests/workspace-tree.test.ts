import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Workspace } from '../src/workspace/workspace';

const names = (node: { name: string; children?: Array<{ name: string }> }) => node.children?.map((c) => c.name);

test('工作区根是存储根目录（带末尾斜杠）时，文件树照常挂上子项', () => {
  const ws = new Workspace({ version: 1, backend: 'webdav', root: '/', server: 'https://dav.example.com/kb', username: 'u' }, 'mdws://abcd/');
  ws.index.load({
    files: [
      { path: 'mdws://abcd/index.md', name: 'index.md', isDir: false },
      { path: 'mdws://abcd/问题', name: '问题', isDir: true },
      { path: 'mdws://abcd/问题/login.md', name: 'login.md', isDir: false },
    ],
    docs: [],
  });
  const tree = ws.tree();
  assert.deepEqual(names(tree), ['问题', 'index.md']);
  assert.deepEqual(names(tree.children![0]), ['login.md']);
});

test('普通子目录作为工作区根时不受影响', () => {
  const ws = new Workspace({ version: 1, backend: 'local', root: '/notes' }, '/notes');
  ws.index.load({ files: [{ path: '/notes/a.md', name: 'a.md', isDir: false }], docs: [] });
  assert.deepEqual(names(ws.tree()), ['a.md']);
});
