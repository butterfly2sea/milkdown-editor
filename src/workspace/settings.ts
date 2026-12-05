// Per-workspace preferences that do not belong in a shareable .mdws file:
// which document drives the topics view, where daily notes go, and so on.

import { descriptorKey } from './recent';
import type { WorkspaceDescriptor } from './workspace';

export interface WorkspaceSettings {
  /** Path of the topics navigation document, relative to the root. */
  topicNav?: string;
  /** Folder for daily notes, relative to the root. */
  dailyNoteDir?: string;
  gitea?: { url: string; branch?: string };
}

const KEY = 'workspace-settings';

function readAll(): Record<string, WorkspaceSettings> {
  try {
    const parsed: unknown = JSON.parse(localStorage.getItem(KEY) ?? '{}');
    return parsed && typeof parsed === 'object' ? parsed as Record<string, WorkspaceSettings> : {};
  } catch {
    return {};
  }
}

export function getWorkspaceSettings(descriptor: WorkspaceDescriptor): WorkspaceSettings {
  const stored = readAll()[descriptorKey(descriptor)] ?? {};
  // A gitea entry in the .mdws file is the default; a local edit wins.
  return { gitea: descriptor.gitea, ...stored };
}

export function updateWorkspaceSettings(descriptor: WorkspaceDescriptor, patch: Partial<WorkspaceSettings>): void {
  const all = readAll();
  const key = descriptorKey(descriptor);
  all[key] = { ...all[key], ...patch };
  localStorage.setItem(KEY, JSON.stringify(all));
}

export const DEFAULT_TOPIC_NAV = 'index.md';
export const DEFAULT_DAILY_DIR = 'notes/日记';
