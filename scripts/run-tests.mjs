// Bundles each tests/*.test.ts with the esbuild that Vite already ships and
// runs the result under Node's built-in test runner, so pure modules get unit
// tests without adding a test framework dependency.
import { build } from 'esbuild';
import { mkdtempSync, readdirSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { spawnSync } from 'node:child_process';

const root = resolve(import.meta.dirname, '..');
const testDir = join(root, 'tests');
const filter = process.argv[2];
const entries = readdirSync(testDir)
  .filter((name) => name.endsWith('.test.ts') && (!filter || name.includes(filter)))
  .map((name) => join(testDir, name));

const outdir = mkdtempSync(join(tmpdir(), 'milkdown-tests-'));
try {
  await build({
    entryPoints: entries,
    outdir,
    bundle: true,
    platform: 'node',
    format: 'esm',
    outExtension: { '.js': '.mjs' },
    logLevel: 'warning',
  });
  const files = readdirSync(outdir).filter((n) => n.endsWith('.mjs')).map((n) => join(outdir, n));
  const result = spawnSync(process.execPath, ['--test', ...files], { stdio: 'inherit' });
  process.exitCode = result.status ?? 1;
} finally {
  rmSync(outdir, { recursive: true, force: true });
}
