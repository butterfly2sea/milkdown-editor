import { defineConfig, loadEnv } from 'vite';
import { readFileSync } from 'fs';

const tauriConf = JSON.parse(readFileSync('src-tauri/tauri.conf.json', 'utf-8'));

export default defineConfig(({ mode }) => {
  const env = loadEnv(mode, process.cwd(), 'VITE_');
  // The web build is served from `/app/` next to the WebDAV share on the same
  // origin; see docs/plans/2026-12-10-mobile-web-design.md.
  const web = mode === 'web';
  const davTarget = env.VITE_DEV_DAV_TARGET;
  return {
    base: web ? '/app/' : '/',
    server: {
      port: 3000,
      strictPort: true,
      // Same-origin WebDAV during development, the way the reverse proxy
      // serves it in production.
      proxy: davTarget ? { '/kb': { target: davTarget, changeOrigin: true } } : undefined,
    },
    clearScreen: false,
    build: {
      target: 'es2022',
      outDir: web ? 'dist-web' : 'dist',
    },
    define: {
      __APP_VERSION__: JSON.stringify(tauriConf.version),
    },
  };
});
