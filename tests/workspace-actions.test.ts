import { test } from 'node:test';
import assert from 'node:assert/strict';
import { giteaHistoryUrl, todayStamp } from '../src/workspace/workspace-actions';

test('giteaHistoryUrl 拼出文件历史地址', () => {
  assert.equal(giteaHistoryUrl('https://g.example.com/u/kb/', undefined, 'notes/日记/a b.md'),
    'https://g.example.com/u/kb/commits/branch/main/notes/%E6%97%A5%E8%AE%B0/a%20b.md');
  assert.equal(giteaHistoryUrl('https://g/u/kb', 'dev', '/x.md'), 'https://g/u/kb/commits/branch/dev/x.md');
});

test('todayStamp 使用本地日期', () => {
  assert.equal(todayStamp(new Date(2026, 0, 5, 23, 59)), '2026-01-05');
});
