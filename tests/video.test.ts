import { test } from 'node:test';
import assert from 'node:assert/strict';
import { timestampSeconds } from '../src/editor/plugins/video-embed';

test('timestampSeconds 解析 mm:ss 与 hh:mm:ss', () => {
  assert.equal(timestampSeconds('12:34'), 754);
  assert.equal(timestampSeconds('[01:02:03]'), 3723);
  assert.equal(timestampSeconds('1:2'), null);
  assert.equal(timestampSeconds('12:61'), null);
});
