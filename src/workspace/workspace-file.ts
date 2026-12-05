// `.mdws` — a tiny JSON file that reopens a workspace when double-clicked,
// the way a folder would. It never holds a password, so it can be copied and
// backed up freely.

import { dirOf, isAbsolute, joinPath } from '../storage/paths';
import { localFs } from '../storage/registry';
import { readText, writeText } from '../storage/types';
import type { Workspace, WorkspaceDescriptor } from './workspace';

export const WORKSPACE_EXT = /\.mdws$/i;

export function parseDescriptor(text: string, filePath: string): WorkspaceDescriptor {
  const raw: unknown = JSON.parse(text);
  if (!raw || typeof raw !== 'object') throw new Error('invalid-workspace-file');
  const d = raw as Record<string, unknown>;
  const backend = d.backend === 'webdav' ? 'webdav' : d.backend === 'local' ? 'local' : null;
  if (!backend || typeof d.root !== 'string' || !d.root) throw new Error('invalid-workspace-file');
  if (backend === 'webdav' && (typeof d.server !== 'string' || typeof d.username !== 'string')) {
    throw new Error('invalid-workspace-file');
  }
  const gitea = d.gitea && typeof d.gitea === 'object' && typeof (d.gitea as Record<string, unknown>).url === 'string'
    ? { url: String((d.gitea as Record<string, unknown>).url), branch: typeof (d.gitea as Record<string, unknown>).branch === 'string' ? String((d.gitea as Record<string, unknown>).branch) : undefined }
    : undefined;
  // A relative local root is read relative to the .mdws file, so a workspace
  // file kept inside the folder it describes survives the folder moving.
  const root = backend === 'local' && !isAbsolute(d.root) ? joinPath(dirOf(filePath), d.root) : d.root;
  return {
    version: 1,
    backend,
    root,
    server: typeof d.server === 'string' ? d.server.replace(/\/+$/, '') : undefined,
    username: typeof d.username === 'string' ? d.username : undefined,
    name: typeof d.name === 'string' ? d.name : undefined,
    gitea,
  };
}

export async function readWorkspaceFile(path: string): Promise<WorkspaceDescriptor> {
  return parseDescriptor((await readText(localFs, path)).text, path);
}

export async function saveWorkspaceFile(workspace: Workspace): Promise<string | null> {
  const { save } = await import('@tauri-apps/plugin-dialog');
  const path = await save({
    defaultPath: `${workspace.name}.mdws`,
    filters: [{ name: 'Milkdown Workspace', extensions: ['mdws'] }],
  });
  if (!path) return null;
  const { version, backend, root, server, username, name, gitea } = workspace.descriptor;
  const body = { version, backend, server, root, username, name, gitea };
  await writeText(localFs, path, `${JSON.stringify(body, null, 2)}\n`);
  return path;
}
