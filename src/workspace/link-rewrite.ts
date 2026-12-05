import { dirOf, isRemotePath, relativePath, resolveLocalPath, rootPrefix } from '../storage/paths';
import { isExternalHref, scanLinks } from './md-links';

/** Where a path ends up after a move, or null when it stays put. */
export type PathMap = (path: string) => string | null;

const MD_EXT = /\.(md|markdown)$/i;

function encodeSegments(path: string): string {
  return path.split('/').map((seg) => (seg === '..' || seg === '.' ? seg : encodeURIComponent(seg))).join('/');
}

/** Spell `target` the way `original` was spelled: same angle brackets,
 *  `./` prefix, percent-encoding, omitted `.md`, query and fragment. */
function formatHref(original: string, docDir: string, target: string, dropExt: boolean): string {
  const wrapped = original.startsWith('<') && original.endsWith('>');
  const inner = wrapped ? original.slice(1, -1) : original;
  const cut = inner.search(/[?#]/);
  const suffix = cut === -1 ? '' : inner.slice(cut);
  const pathPart = cut === -1 ? inner : inner.slice(0, cut);

  let next: string;
  if (pathPart.startsWith('/')) {
    next = isRemotePath(target) ? target.slice(rootPrefix(target).length) : target;
  } else {
    next = relativePath(docDir, target);
    if (pathPart.startsWith('./') && !next.startsWith('../')) next = `./${next}`;
  }
  if (dropExt) next = next.replace(MD_EXT, '');
  if (!wrapped && (pathPart.includes('%') || /[\s()<>]/.test(next))) next = encodeSegments(next);
  return wrapped ? `<${next}${suffix}>` : `${next}${suffix}`;
}

/**
 * Rewrite the relative links in a document so they keep pointing at the same
 * files after a move.
 *
 * @param docOld where the document was when its links were written
 * @param docNew where it is now (the same path when only its targets moved)
 * @param map new location of every moved path
 * @returns the rewritten text, or null when nothing needed to change
 */
export function rewriteLinks(text: string, docOld: string, docNew: string, map: PathMap): string | null {
  const edits: Array<{ start: number; end: number; href: string }> = [];
  const newDir = dirOf(docNew);
  for (const link of scanLinks(text)) {
    if (isExternalHref(link.href)) continue;
    const target = resolveLocalPath(link.href, docOld);
    if (!target) continue;
    let moved = map(target);
    let dropExt = false;
    if (moved === null && !MD_EXT.test(target)) {
      const withExt = map(`${target}.md`);
      if (withExt !== null) {
        moved = withExt;
        dropExt = true;
      }
    }
    if (moved === null && docOld === docNew) continue;
    const next = formatHref(link.href, newDir, moved ?? target, dropExt);
    if (next !== link.href) edits.push({ start: link.start, end: link.end, href: next });
  }
  if (!edits.length) return null;
  let out = text;
  for (const edit of edits.reverse()) {
    out = out.slice(0, edit.start) + edit.href + out.slice(edit.end);
  }
  return out;
}

/** A PathMap for moving `from` (a file or a whole directory) to `to`. */
export function moveMap(from: string, to: string): PathMap {
  const base = from.replace(/\/+$/, '');
  return (path) => {
    if (path === base) return to;
    if (path.startsWith(`${base}/`)) return to + path.slice(base.length);
    return null;
  };
}

export function combineMaps(...maps: PathMap[]): PathMap {
  return (path) => {
    for (const map of maps) {
      const hit = map(path);
      if (hit !== null) return hit;
    }
    return null;
  };
}
