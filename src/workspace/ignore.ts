// Which paths a workspace leaves out of its tree and index: `.gitignore`
// rules, plus defaults that keep indexing fast — version-control metadata,
// dependency folders, and the audio/video recordings kept under `raw/`.

const MEDIA_EXT = /\.(mp4|m4v|mov|mkv|webm|avi|mp3|m4a|wav|flac|ogg|aac)$/i;

const DEFAULT_PATTERNS = ['.git/', 'node_modules/', '.DS_Store'];

interface Rule {
  negate: boolean;
  dirOnly: boolean;
  regex: RegExp;
  /** Directory (relative to the workspace root) whose .gitignore declared it. */
  base: string;
}

function globToRegex(glob: string, anchored: boolean): RegExp {
  let out = '';
  for (let i = 0; i < glob.length; i++) {
    const ch = glob[i];
    if (ch === '*') {
      if (glob[i + 1] === '*') {
        const atSegmentStart = i === 0 || glob[i - 1] === '/';
        if (glob[i + 2] === '/' && atSegmentStart) {
          out += '(?:.*/)?';
          i += 2;
        } else {
          out += '.*';
          i += 1;
        }
      } else {
        out += '[^/]*';
      }
    } else if (ch === '?') {
      out += '[^/]';
    } else if (ch === '[') {
      const end = glob.indexOf(']', i + 1);
      if (end === -1) {
        out += '\\[';
      } else {
        out += `[${glob.slice(i + 1, end).replace(/^!/, '^').replace(/\\/g, '\\\\')}]`;
        i = end;
      }
    } else if (ch === '\\' && i + 1 < glob.length) {
      out += glob[++i].replace(/[.+^${}()|[\]\\]/g, '\\$&');
    } else {
      out += ch.replace(/[.+^${}()|[\]\\]/g, '\\$&');
    }
  }
  return new RegExp(`^${anchored ? '' : '(?:.*/)?'}${out}$`);
}

export function parseIgnoreFile(text: string, base = ''): Rule[] {
  const rules: Rule[] = [];
  for (const rawLine of text.split(/\r?\n/)) {
    let line = rawLine.replace(/(?<!\\)\s+$/, '');
    if (!line || line.startsWith('#')) continue;
    const negate = line.startsWith('!');
    if (negate) line = line.slice(1);
    if (line.startsWith('\\#') || line.startsWith('\\!')) line = line.slice(1);
    const dirOnly = line.endsWith('/');
    if (dirOnly) line = line.slice(0, -1);
    // A slash anywhere but the end ties the pattern to the .gitignore's own
    // directory; without one it matches at any depth.
    const anchored = line.includes('/');
    if (line.startsWith('/')) line = line.slice(1);
    if (!line) continue;
    rules.push({ negate, dirOnly, regex: globToRegex(line, anchored), base });
  }
  return rules;
}

export class IgnoreMatcher {
  private rules: Rule[] = parseIgnoreFile(DEFAULT_PATTERNS.join('\n'));

  /** @param base directory of the .gitignore, relative to the workspace root. */
  addIgnoreFile(text: string, base = ''): void {
    this.rules.push(...parseIgnoreFile(text, base.replace(/^\/+|\/+$/g, '')));
  }

  /** @param relPath path relative to the workspace root, `/`-separated. */
  ignores(relPath: string, isDir: boolean): boolean {
    const path = relPath.replace(/^\/+|\/+$/g, '');
    if (!path) return false;
    const segments = path.split('/');
    if (!isDir && MEDIA_EXT.test(path) && segments.slice(0, -1).includes('raw')) return true;
    // Git never looks inside an ignored directory, so a file under one stays
    // ignored whatever later rules say about it.
    for (let i = 1; i < segments.length; i++) {
      if (this.matchOne(segments.slice(0, i).join('/'), true)) return true;
    }
    return this.matchOne(path, isDir);
  }

  private matchOne(path: string, isDir: boolean): boolean {
    let ignored = false;
    for (const rule of this.rules) {
      if (rule.dirOnly && !isDir) continue;
      let candidate = path;
      if (rule.base) {
        if (!path.startsWith(`${rule.base}/`)) continue;
        candidate = path.slice(rule.base.length + 1);
      }
      if (rule.regex.test(candidate)) ignored = !rule.negate;
    }
    return ignored;
  }
}
