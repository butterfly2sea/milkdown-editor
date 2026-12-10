import { test } from 'node:test';
import assert from 'node:assert/strict';
import { DocIndex } from '../src/workspace/doc-index';
import { registerStorage } from '../src/storage/registry';
import { encodeText, type Storage, type StorageEntry } from '../src/storage/types';

const entry = (path: string, isDir: boolean): StorageEntry => ({
  path, name: path.split('/').pop()!, isDir, size: 0, mtime: 0, version: isDir ? null : `"${path}"`,
});

test('远程工作区先列完目录就可显示，正文在之后陆续读入', async () => {
  let releaseReads!: () => void;
  const readsHeld = new Promise<void>((resolve) => { releaseReads = resolve; });
  const tree: Record<string, StorageEntry[]> = {
    'mdws://t/kb': [entry('mdws://t/kb/a.md', false), entry('mdws://t/kb/sub', true)],
    'mdws://t/kb/sub': [entry('mdws://t/kb/sub/b.md', false)],
  };
  const storage: Storage = {
    kind: 'webdav',
    readOnly: false,
    list: async (dir) => tree[dir] ?? [],
    read: async (path) => {
      await readsHeld;
      return { data: encodeText(`# ${path}`), version: `"${path}"` };
    },
    write: async () => null,
    stat: async () => null,
    delete: async () => undefined,
    move: async () => undefined,
    mkdir: async () => undefined,
    displayUrl: (p) => p,
  };
  registerStorage('mdws://t', storage);

  const index = new DocIndex('mdws://t/kb');
  let emits = 0;
  index.onChange(() => { emits++; });
  const done = index.refresh();
  await index.whenListed();
  assert.deepEqual([...index.files.keys()].sort(), ['mdws://t/kb/a.md', 'mdws://t/kb/sub', 'mdws://t/kb/sub/b.md']);
  assert.equal(index.docs.size, 0);
  assert.equal(emits, 1);

  releaseReads();
  assert.equal(await done, true);
  assert.equal(index.docs.size, 2);
  assert.ok(emits >= 2);
});
