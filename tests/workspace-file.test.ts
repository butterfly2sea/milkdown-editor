import { test } from 'node:test';
import assert from 'node:assert/strict';
import { parseDescriptor } from '../src/workspace/workspace-file';

test('parseDescriptor 读取远程与本地工作区文件', () => {
  const remote = parseDescriptor('{"version":1,"backend":"webdav","server":"https://dav.example.com/","root":"/kb","username":"u"}', '/home/u/kb.mdws');
  assert.deepEqual(remote, { version: 1, backend: 'webdav', root: '/kb', server: 'https://dav.example.com', username: 'u', name: undefined, gitea: undefined });
  const local = parseDescriptor('{"version":1,"backend":"local","root":"../notes"}', '/home/u/kb/x.mdws');
  assert.equal(local.root, '/home/u/notes');
  assert.throws(() => parseDescriptor('{"backend":"webdav","root":"/kb"}', '/a.mdws'));
});
