import { test } from 'node:test';
import assert from 'node:assert/strict';

// A fake keychain behind Tauri's IPC entry point, counting reads per item.
const store = new Map<string, string>([['me@https://dav.example.com', 'legacy-pw']]);
const reads = new Map<string, number>();
const local = new Map<string, string>();
Object.assign(globalThis, {
  window: {
    __TAURI_INTERNALS__: {
      invoke: async (cmd: string, args: { account: string; password?: string }) => {
        if (cmd === 'secret_get') {
          reads.set(args.account, (reads.get(args.account) ?? 0) + 1);
          return store.get(args.account) ?? null;
        }
        if (cmd === 'secret_set') {
          store.set(args.account, args.password!);
          return null;
        }
        throw new Error(cmd);
      },
      transformCallback: () => 0,
    },
  },
  localStorage: {
    getItem: (k: string) => local.get(k) ?? null,
    setItem: (k: string, v: string) => { local.set(k, v); },
    removeItem: (k: string) => { local.delete(k); },
  },
});

test('所有密码存在钥匙串的同一条记录里，每次运行只读一次', async () => {
  const { getPassword, setPassword } = await import('../src/storage/credentials');
  assert.equal(await getPassword('https://dav.example.com/', 'me'), 'legacy-pw');
  assert.equal(await getPassword('https://dav.example.com', 'me'), 'legacy-pw');
  await Promise.all([
    setPassword('https://a.example.com', 'u', 'pa'),
    setPassword('https://b.example.com', 'u', 'pb'),
  ]);
  assert.equal(await setPassword('https://a.example.com', 'u', 'pa'), true);
  assert.deepEqual(JSON.parse(store.get('webdav-passwords')!), {
    'me@https://dav.example.com': 'legacy-pw',
    'u@https://a.example.com': 'pa',
    'u@https://b.example.com': 'pb',
  });
  assert.equal(reads.get('webdav-passwords'), 1);
  assert.equal(reads.get('me@https://dav.example.com'), 1);
  assert.equal(await getPassword('https://c.example.com', 'u'), null);
  assert.equal(reads.get('webdav-passwords'), 1);
});
