// "Open recent": local folders, remote workspaces and individual files in one
// list, most recent first.

import type { WorkspaceDescriptor } from './workspace';

export type RecentItem =
  | { kind: 'workspace'; descriptor: WorkspaceDescriptor; label: string; openedAt: number }
  /** `workspace` is kept for remote files, which cannot be opened without it. */
  | { kind: 'file'; path: string; workspace?: WorkspaceDescriptor; openedAt: number };

const KEY = 'recent-items';
const LIMIT = 30;

export function descriptorKey(d: WorkspaceDescriptor): string {
  return [d.backend, d.server ?? '', d.username ?? '', d.root.replace(/\/+$/, '')].join('\n');
}

const itemKey = (item: RecentItem): string =>
  item.kind === 'file' ? `file\n${item.path}` : `ws\n${descriptorKey(item.descriptor)}`;

export function listRecent(): RecentItem[] {
  try {
    const parsed: unknown = JSON.parse(localStorage.getItem(KEY) ?? '[]');
    return Array.isArray(parsed) ? parsed as RecentItem[] : [];
  } catch {
    return [];
  }
}

function push(item: RecentItem): void {
  const key = itemKey(item);
  const list = [item, ...listRecent().filter((i) => itemKey(i) !== key)].slice(0, LIMIT);
  localStorage.setItem(KEY, JSON.stringify(list));
}

export function addRecentWorkspace(descriptor: WorkspaceDescriptor, label: string): void {
  push({ kind: 'workspace', descriptor, label, openedAt: Date.now() });
}

export function addRecentFile(path: string, workspace?: WorkspaceDescriptor): void {
  push({ kind: 'file', path, workspace, openedAt: Date.now() });
}

export function removeRecent(item: RecentItem): void {
  const key = itemKey(item);
  localStorage.setItem(KEY, JSON.stringify(listRecent().filter((i) => itemKey(i) !== key)));
}
