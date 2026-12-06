import { test } from 'node:test';
import assert from 'node:assert/strict';

// A fake credential file behind Tauri's IPC entry point.
const file = new Map<string, string>();
const calls: string[] = [];
const local = new Map<string, string>([['webdav-passwords', JSON.stringify({ 'old@https://legacy.example.com': 'old-pw' })]]);
Object.assign(globalThis, {
  window: {
    __TAURI_INTERNALS__: {
      invoke: async (cmd: string, args: { account: string; password?: string }) => {
        calls.push(`${cmd}:${args.account}`);
        if (cmd === 'credential_get') return file.get(args.account) ?? null;
        if (cmd === 'credential_set') {
          file.set(args.account, args.password!);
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

test('密码存入应用自己的凭据文件，同一账号每次运行只读一次', async () => {
  const { getPassword, setPassword } = await import('../src/storage/credentials');
  assert.equal(await setPassword('https://dav.example.com/', 'me', 'pw'), true);
  assert.equal(file.get('me@https://dav.example.com'), 'pw');
  assert.equal(await getPassword('https://dav.example.com', 'me'), 'pw');
  assert.equal(await getPassword('https://x.example.com', 'u'), null);
  assert.equal(await getPassword('https://x.example.com', 'u'), null);
  assert.equal(calls.filter((c) => c === 'credential_get:u@https://x.example.com').length, 1);
});

test('旧版本留在 localStorage 的密码迁入凭据文件', async () => {
  const { getPassword } = await import('../src/storage/credentials');
  assert.equal(await getPassword('https://legacy.example.com', 'old'), 'old-pw');
  await new Promise((r) => setTimeout(r, 0));
  assert.equal(file.get('old@https://legacy.example.com'), 'old-pw');
  assert.equal(local.get('webdav-passwords'), undefined);
});
