// WebDAV passwords, keyed by server + username. Where they live depends on the
// platform: an owner-only credential file on the desktop (valid across
// launches without any system prompt), the tab's sessionStorage on the web.

import { platform } from '../platform';

const account = (server: string, username: string): string =>
  `${username}@${server.replace(/\/+$/, '')}`;

const cache = new Map<string, Promise<string | null>>();

export function getPassword(server: string, username: string): Promise<string | null> {
  const key = account(server, username);
  let result = cache.get(key);
  if (!result) {
    result = platform.secrets.get(key);
    cache.set(key, result);
  }
  return result;
}

/** @returns false when the password could only be kept somewhere weaker than
 *  intended (localStorage on the desktop). */
export async function setPassword(server: string, username: string, password: string): Promise<boolean> {
  const key = account(server, username);
  cache.set(key, Promise.resolve(password));
  return platform.secrets.set(key, password);
}
