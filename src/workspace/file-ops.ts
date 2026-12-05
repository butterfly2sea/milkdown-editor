// File operations on workspace entries. Moving or renaming rewrites the
// relative links in both directions — documents pointing at what moved, and
// the moved documents' own links — so a reorganisation never breaks a link.
// Copying and moving between workspaces is the same code whichever backends
// are involved, since everything goes through the Storage interface.

import { baseName, dirOf, isWithin, joinPath } from '../storage/paths';
import { storageFor } from '../storage/registry';
import { decodeText, isMarkdownName, VersionConflictError, writeText, type Storage } from '../storage/types';
import { combineMaps, moveMap, rewriteLinks, type PathMap } from './link-rewrite';
import type { Workspace } from './workspace';

export interface MoveReport {
  /** Final location of the entry. */
  to: string;
  map: PathMap;
  /** Documents whose links were rewritten. */
  rewritten: string[];
  /** Documents that changed under us and were left alone. */
  conflicts: string[];
}

const assetsDirFor = (mdPath: string) => `${mdPath.replace(/\.(md|markdown)$/i, '')}.assets`;

async function exists(storage: Storage, path: string): Promise<boolean> {
  return (await storage.stat(path)) !== null;
}

/** `name`, or `name-2`, `name-3`… — the first that is free in `dir`. */
export async function freeName(storage: Storage, dir: string, name: string): Promise<string> {
  const dot = name.lastIndexOf('.');
  const stem = dot > 0 ? name.slice(0, dot) : name;
  const ext = dot > 0 ? name.slice(dot) : '';
  let candidate = name;
  for (let n = 2; await exists(storage, joinPath(dir, candidate)); n++) candidate = `${stem}-${n}${ext}`;
  return candidate;
}

export async function createFile(dir: string, name: string): Promise<string> {
  const storage = storageFor(dir);
  const fileName = isMarkdownName(name) ? name : `${name}.md`;
  const path = joinPath(dir, fileName);
  if (await exists(storage, path)) throw new Error(`target-exists: ${path}`);
  await writeText(storage, path, '');
  return path;
}

export async function createFolder(dir: string, name: string): Promise<string> {
  const storage = storageFor(dir);
  const path = joinPath(dir, name);
  if (await exists(storage, path)) throw new Error(`target-exists: ${path}`);
  await storage.mkdir(path);
  return path;
}

export async function deleteEntry(path: string): Promise<void> {
  await storageFor(path).delete(path);
}

/**
 * Move `from` to `to` inside one workspace, then fix every relative link the
 * move affects. A Markdown file takes its `<name>.assets` folder along.
 */
export async function moveWithinWorkspace(workspace: Workspace, from: string, to: string): Promise<MoveReport> {
  const storage = storageFor(from);
  if (from === to) return { to, map: () => null, rewritten: [], conflicts: [] };
  if (isWithin(to, from)) throw new Error('move-into-itself');
  if (await exists(storage, to)) throw new Error(`target-exists: ${to}`);

  // Links are computed from the texts as they are stored right now.
  await workspace.index.refresh();

  const maps: PathMap[] = [moveMap(from, to)];
  const fromInfo = await storage.stat(from);
  const carryAssets = !fromInfo?.isDir && isMarkdownName(from) && await exists(storage, assetsDirFor(from));
  if (carryAssets && !(await exists(storage, assetsDirFor(to)))) {
    maps.push(moveMap(assetsDirFor(from), assetsDirFor(to)));
  }
  const map = combineMaps(...maps);

  await storage.mkdir(dirOf(to));
  await storage.move(from, to);
  if (maps.length > 1) await storage.move(assetsDirFor(from), assetsDirFor(to));

  const rewritten: string[] = [];
  const conflicts: string[] = [];
  for (const doc of [...workspace.index.docs.values()]) {
    const docNew = map(doc.path) ?? doc.path;
    const next = rewriteLinks(doc.text, doc.path, docNew, map);
    if (next === null) continue;
    try {
      // The version is the pre-move one; a rename does not change content,
      // so only a genuine edit since the refresh trips the check.
      await writeText(storage, docNew, next, { ifVersion: doc.path === docNew ? doc.version : null });
      rewritten.push(docNew);
    } catch (err) {
      if (err instanceof VersionConflictError) conflicts.push(docNew);
      else throw err;
    }
  }

  await workspace.index.refresh();
  return { to, map, rewritten, conflicts };
}

async function copyTree(src: Storage, from: string, dst: Storage, to: string): Promise<void> {
  const info = await src.stat(from);
  if (!info) throw new Error(`missing: ${from}`);
  if (!info.isDir) {
    await dst.write(to, (await src.read(from)).data);
    return;
  }
  await dst.mkdir(to);
  for (const entry of await src.list(from)) {
    await copyTree(src, entry.path, dst, joinPath(to, entry.name));
  }
}

/**
 * Copy (or move) an entry into `targetDir`, which may belong to any storage —
 * another folder, another workspace, local or remote. Links are left as they
 * are: across workspaces there is no shared tree for them to follow.
 * A Markdown file brings its `<name>.assets` folder.
 * @returns where the entry ended up.
 */
export async function transfer(from: string, targetDir: string, mode: 'copy' | 'move'): Promise<string> {
  const src = storageFor(from);
  const dst = storageFor(targetDir);
  const name = await freeName(dst, targetDir, baseName(from));
  const to = joinPath(targetDir, name);
  if (isWithin(to, from)) throw new Error('move-into-itself');
  await copyTree(src, from, dst, to);
  const assets = assetsDirFor(from);
  const carryAssets = isMarkdownName(from) && await exists(src, assets);
  if (carryAssets) {
    await copyTree(src, assets, dst, assetsDirFor(to));
    if (to !== joinPath(targetDir, baseName(from))) {
      // Renamed to avoid a clash: its image links still name the old assets
      // folder, which now sits beside it under the new name.
      const stale = joinPath(targetDir, baseName(assets));
      const text = decodeText((await dst.read(to)).data);
      const next = rewriteLinks(text, to, to, moveMap(stale, assetsDirFor(to)));
      if (next !== null) await writeText(dst, to, next);
    }
  }
  if (mode === 'move') {
    await src.delete(from);
    if (carryAssets) await src.delete(assets);
  }
  return to;
}
