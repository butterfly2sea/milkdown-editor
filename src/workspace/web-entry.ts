// The web build opens exactly one thing: the WebDAV share served next to it on
// the same origin. This works out which share and which account.

import { i18n } from '../i18n';
import { setPassword } from '../storage/credentials';
import { showForm } from '../ui/modal';
import type { WorkspaceDescriptor } from './workspace';

export function webDavUrl(): string {
  const configured = import.meta.env?.VITE_WEB_DAV_URL?.trim() || '/kb';
  return new URL(configured, location.origin).href.replace(/\/+$/, '');
}

/** The share, as the account that last opened it here; otherwise ask for one.
 *  @param last the descriptor remembered from the previous visit, if any. */
export async function webWorkspace(last: WorkspaceDescriptor | null): Promise<WorkspaceDescriptor | null> {
  const server = webDavUrl();
  const name = new URL(server).pathname.split('/').filter(Boolean).pop() ?? location.host;
  if (last?.backend === 'webdav' && last.server === server && last.username) return { ...last, name: last.name ?? name };

  const values = await showForm({
    title: i18n.t.webLoginTitle.replace('{server}', server),
    submitLabel: i18n.t.webLoginSubmit,
    fields: [
      { name: 'username', label: i18n.t.webdavUsername },
      { name: 'password', label: i18n.t.webdavPassword, type: 'password' },
    ],
    validate: (v) => (v.username.trim() && v.password ? null : i18n.t.webLoginMissing),
  });
  if (!values) return null;
  const username = values.username.trim();
  await setPassword(server, username, values.password);
  return { version: 1, backend: 'webdav', server, username, root: '/', name };
}
