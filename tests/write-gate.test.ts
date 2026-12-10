import { test } from 'node:test';
import assert from 'node:assert/strict';
import { WriteGate } from '../src/storage/write-gate';
import { ReadOnlyStorageError, type Storage } from '../src/storage/types';

function fakeStorage(writes: string[]): Storage {
  return {
    kind: 'webdav',
    readOnly: false,
    list: async () => [],
    read: async () => ({ data: new Uint8Array([104, 105]), version: '"1"' }),
    write: async (p) => { writes.push(`write ${p}`); return '"2"'; },
    stat: async () => null,
    delete: async (p) => { writes.push(`delete ${p}`); },
    move: async (a, b) => { writes.push(`move ${a} ${b}`); },
    mkdir: async (p) => { writes.push(`mkdir ${p}`); },
    displayUrl: (p) => p,
  };
}

test('写入闸门默认只读：可以读，任何写操作都被拒绝且不触达后端', async () => {
  const writes: string[] = [];
  const gate = new WriteGate(fakeStorage(writes));
  assert.equal(gate.readOnly, true);
  assert.deepEqual((await gate.read('mdws://x/a.md')).version, '"1"');
  await assert.rejects(gate.write('mdws://x/a.md', new Uint8Array()), ReadOnlyStorageError);
  await assert.rejects(gate.delete('mdws://x/a.md'), ReadOnlyStorageError);
  await assert.rejects(gate.move('mdws://x/a.md', 'mdws://x/b.md'), ReadOnlyStorageError);
  await assert.rejects(gate.mkdir('mdws://x/d'), ReadOnlyStorageError);
  assert.deepEqual(writes, []);
});

test('解锁后写入透传，重新上锁后再次拒绝', async () => {
  const writes: string[] = [];
  const gate = new WriteGate(fakeStorage(writes));
  gate.unlocked = true;
  assert.equal(gate.readOnly, false);
  assert.equal(await gate.write('mdws://x/a.md', new Uint8Array(), { ifVersion: '"1"' }), '"2"');
  gate.unlocked = false;
  await assert.rejects(gate.write('mdws://x/a.md', new Uint8Array()), ReadOnlyStorageError);
  assert.deepEqual(writes, ['write mdws://x/a.md']);
});
