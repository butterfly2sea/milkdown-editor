import { i18n } from '../i18n';
import { showForm } from '../ui/modal';
import { toast } from '../ui/toast';
import { setPassword } from './credentials';

/** Ask for the password of `username` on `server` and store it. Used
 *  whenever the stored one is missing or rejected — a server password may
 *  simply have changed. */
export async function promptPassword(server: string, username: string): Promise<string | null> {
  const values = await showForm({
    title: i18n.t.webdavPasswordPrompt.replace('{user}', username).replace('{server}', server),
    fields: [{ name: 'password', label: i18n.t.webdavPassword, type: 'password' }],
  });
  if (!values?.password) return null;
  if (!(await setPassword(server, username, values.password))) toast(i18n.t.credentialSaveFailed, 'warn');
  return values.password;
}
