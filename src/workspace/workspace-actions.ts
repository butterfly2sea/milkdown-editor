// Workspace-level commands: daily notes, Gitea history, workspace settings.

import { i18n } from '../i18n';
import { joinPath } from '../storage/paths';
import { storageFor } from '../storage/registry';
import { writeText } from '../storage/types';
import { showForm } from '../ui/modal';
import { DEFAULT_DAILY_DIR, DEFAULT_TOPIC_NAV, getWorkspaceSettings, updateWorkspaceSettings } from './settings';
import type { Workspace } from './workspace';

export function todayStamp(now = new Date()): string {
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}`;
}

/** Today's note, created (with its folder) when it does not exist yet. */
export async function ensureDailyNote(workspace: Workspace, now = new Date()): Promise<string> {
  const dir = joinPath(workspace.rootPath, getWorkspaceSettings(workspace.descriptor).dailyNoteDir ?? DEFAULT_DAILY_DIR);
  const stamp = todayStamp(now);
  const path = joinPath(dir, `${stamp}.md`);
  const storage = storageFor(path);
  if (!(await storage.stat(path))) {
    await storage.mkdir(dir);
    await writeText(storage, path, `# ${stamp}\n\n`);
    await workspace.index.refresh();
  }
  return path;
}

/** History page of `relPath` in a Gitea repository. */
export function giteaHistoryUrl(repoUrl: string, branch: string | undefined, relPath: string): string {
  const encoded = relPath.split('/').filter(Boolean).map(encodeURIComponent).join('/');
  return `${repoUrl.replace(/\/+$/, '')}/commits/branch/${encodeURIComponent(branch || 'main')}/${encoded}`;
}

export async function editWorkspaceSettings(workspace: Workspace): Promise<boolean> {
  const current = getWorkspaceSettings(workspace.descriptor);
  const values = await showForm({
    title: i18n.t.workspaceSettingsTitle.replace('{name}', workspace.name),
    fields: [
      { name: 'topicNav', label: i18n.t.workspaceSettingsTopicNav, value: current.topicNav ?? DEFAULT_TOPIC_NAV },
      { name: 'dailyNoteDir', label: i18n.t.workspaceSettingsDailyDir, value: current.dailyNoteDir ?? DEFAULT_DAILY_DIR },
      { name: 'giteaUrl', label: i18n.t.workspaceSettingsGiteaUrl, value: current.gitea?.url ?? '', placeholder: 'https://gitea.example.com/user/kb' },
      { name: 'giteaBranch', label: i18n.t.workspaceSettingsGiteaBranch, value: current.gitea?.branch ?? '', placeholder: 'main' },
    ],
    validate: (v) => (v.giteaUrl.trim() && !/^https?:\/\/\S+$/.test(v.giteaUrl.trim()) ? i18n.t.workspaceSettingsGiteaInvalid : null),
  });
  if (!values) return false;
  const trim = (v: string) => v.trim().replace(/^\/+|\/+$/g, '');
  updateWorkspaceSettings(workspace.descriptor, {
    topicNav: trim(values.topicNav) || DEFAULT_TOPIC_NAV,
    dailyNoteDir: trim(values.dailyNoteDir) || DEFAULT_DAILY_DIR,
    gitea: values.giteaUrl.trim()
      ? { url: values.giteaUrl.trim().replace(/\/+$/, ''), branch: values.giteaBranch.trim() || undefined }
      : undefined,
  });
  return true;
}
