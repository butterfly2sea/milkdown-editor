// The web build's side of `public/sw.js`: registers it and answers its
// requests for the WebDAV `Authorization` header, which only the page holds.

let authHeader: string | null = null;

/** Called when the share is connected; `null` when no password is known. */
export function setMediaAuth(header: string | null): void {
  authHeader = header;
}

/** Resolves once the worker controls the page, so the first images already
 *  go through it — an unauthenticated image request could make the browser
 *  pop up its own login dialog. Gives up quietly after a few seconds. */
export async function installServiceWorker(davPathname: string): Promise<void> {
  if (!('serviceWorker' in navigator)) return;
  navigator.serviceWorker.addEventListener('message', (event: MessageEvent) => {
    if ((event.data as { type?: string } | null)?.type !== 'dav-auth') return;
    event.ports[0]?.postMessage(authHeader);
  });
  try {
    const url = `${import.meta.env.BASE_URL}sw.js?dav=${encodeURIComponent(davPathname)}`;
    await navigator.serviceWorker.register(url, { scope: import.meta.env.BASE_URL });
    if (navigator.serviceWorker.controller) return;
    await new Promise<void>((resolve) => {
      const timer = setTimeout(resolve, 3000);
      navigator.serviceWorker.addEventListener('controllerchange', () => {
        clearTimeout(timer);
        resolve();
      }, { once: true });
    });
  } catch (err) {
    console.warn('[sw] registration failed:', err);
  }
}
