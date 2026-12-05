// Path arithmetic shared by every storage backend.
//
// A document is identified by one string. Local documents use the OS path
// (`/kb/notes/a.md`, `C:/kb/a.md`); documents in a remote workspace carry a
// root prefix (`mdws://<id>/kb/notes/a.md`). Everything that joins, resolves or
// relativizes paths goes through here, so `a/../b.md` and `b.md` always come
// out as the same identity — the file tree highlights by it, the cross-window
// registry keys on it, and the link index matches on it.

const REMOTE_ROOT = /^mdws:\/\/[^/]+/;
const DRIVE = /^[a-zA-Z]:/;

export const toSlash = (path: string): string => path.replace(/\\/g, '/');

/** `mdws://abc` for a remote id, `C:` for a Windows path, '' otherwise. */
export function rootPrefix(path: string): string {
  return REMOTE_ROOT.exec(path)?.[0] ?? DRIVE.exec(path)?.[0] ?? '';
}

export const isRemotePath = (path: string): boolean => REMOTE_ROOT.test(path);

export const isAbsolute = (path: string): boolean =>
  REMOTE_ROOT.test(path) || /^([a-zA-Z]:[\\/]|[\\/])/.test(path);

/** Markdown spells non-ASCII and spaces percent-encoded (`%E5%9B%BE`, `%20`),
 *  which no filesystem knows about. A malformed escape is left alone. */
export function decodeHref(part: string): string {
  try {
    return decodeURIComponent(part);
  } catch {
    return part;
  }
}

/** Collapse `.`, `..` and repeated slashes. `..` above the root of an absolute
 *  path is dropped, the way a shell would. */
export function normalizePath(path: string): string {
  const slashed = toSlash(path);
  const prefix = rootPrefix(slashed);
  const body = slashed.slice(prefix.length);
  const rooted = body.startsWith('/') || REMOTE_ROOT.test(prefix);
  const out: string[] = [];
  for (const segment of body.split('/')) {
    if (!segment || segment === '.') continue;
    if (segment === '..') {
      if (out.length && out[out.length - 1] !== '..') out.pop();
      else if (!rooted) out.push('..');
      continue;
    }
    out.push(segment);
  }
  return prefix + (rooted ? '/' : '') + out.join('/');
}

export const dirOf = (path: string): string => toSlash(path).split('/').slice(0, -1).join('/');

export const baseName = (path: string): string => toSlash(path).split('/').pop() ?? '';

export const joinPath = (dir: string, name: string): string =>
  normalizePath(`${dir.replace(/\/+$/, '')}/${name}`);

/** Whether `path` is `dir` itself or lies somewhere below it. */
export function isWithin(path: string, dir: string): boolean {
  const base = dir.replace(/\/+$/, '');
  return path === base || path.startsWith(`${base}/`);
}

/**
 * The file a relative or absolute href points at, seen from `docPath`.
 *
 * Decodes, unifies slashes, joins with the document's directory and collapses
 * `.`/`..`. Query strings and fragments are not part of the file. An absolute
 * `/x` inside a remote document means the root of that same remote storage.
 * Returns null for a relative href when there is no document to anchor it.
 */
export function resolveLocalPath(href: string, docPath: string | null): string | null {
  const raw = href.trim().replace(/^<|>$/g, '');
  const cut = raw.search(/[?#]/);
  const pathPart = toSlash(decodeHref(cut === -1 ? raw : raw.slice(0, cut)));
  if (!pathPart) return null;

  if (REMOTE_ROOT.test(pathPart) || DRIVE.test(pathPart)) return normalizePath(pathPart);
  if (pathPart.startsWith('/')) {
    const docRoot = docPath && isRemotePath(docPath) ? rootPrefix(docPath) : '';
    return normalizePath(docRoot + pathPart);
  }
  if (!docPath) return null;
  return normalizePath(`${dirOf(docPath)}/${pathPart}`);
}

/** The relative href that leads from directory `fromDir` to `target`. Both are
 *  expected to live under the same root; across roots `target` is returned. */
export function relativePath(fromDir: string, target: string): string {
  const from = normalizePath(fromDir);
  const to = normalizePath(target);
  const prefix = rootPrefix(to);
  if (rootPrefix(from).toLowerCase() !== prefix.toLowerCase()) return to;
  const a = from.slice(prefix.length).split('/').filter(Boolean);
  const b = to.slice(prefix.length).split('/').filter(Boolean);
  let common = 0;
  while (common < a.length && common < b.length && a[common] === b[common]) common++;
  const up = a.slice(common).map(() => '..');
  const rel = [...up, ...b.slice(common)].join('/');
  return rel || '.';
}
