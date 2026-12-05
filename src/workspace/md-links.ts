// Finds the link and image destinations in Markdown source, with their exact
// offsets, so they can be indexed (backlinks) and rewritten in place (moves)
// without reformatting anything else in the file.

export interface MdLink {
  /** Offset of the first character of the destination in the source. */
  start: number;
  /** Offset just past the destination. */
  end: number;
  /** The destination as written, angle brackets included when present. */
  href: string;
  isImage: boolean;
  /** 1-based. */
  line: number;
}

const FENCE = /^ {0,3}(`{3,}|~{3,})/;
const REF_DEF = /^ {0,3}\[[^\]]+\]:[ \t]*(<[^>\n]*>|\S+)/;

/** Blank out inline code spans so brackets inside them are not read as links. */
function maskCode(line: string): string {
  let out = '';
  let i = 0;
  while (i < line.length) {
    if (line[i] !== '`') {
      out += line[i++];
      continue;
    }
    let run = 0;
    while (line[i + run] === '`') run++;
    const ticks = '`'.repeat(run);
    let close = line.indexOf(ticks, i + run);
    while (close !== -1 && line[close + run] === '`') close = line.indexOf(ticks, close + run + 1);
    if (close === -1) {
      out += ticks;
      i += run;
      continue;
    }
    out += ' '.repeat(close + run - i);
    i = close + run;
  }
  return out;
}

/** End of a link destination starting at `pos`, or -1 when there is none. */
function destinationEnd(line: string, pos: number): number {
  if (line[pos] === '<') {
    const close = line.indexOf('>', pos);
    return close === -1 ? -1 : close + 1;
  }
  let depth = 0;
  let i = pos;
  for (; i < line.length; i++) {
    const ch = line[i];
    if (ch === '\\') { i++; continue; }
    if (ch === ' ' || ch === '\t') break;
    if (ch === '(') depth++;
    else if (ch === ')') {
      if (depth === 0) break;
      depth--;
    }
  }
  return i === pos ? -1 : i;
}

function isImageOpener(line: string, closeBracket: number): boolean {
  let depth = 0;
  for (let i = closeBracket; i >= 0; i--) {
    if (line[i] === ']' && line[i - 1] !== '\\') depth++;
    else if (line[i] === '[' && line[i - 1] !== '\\') {
      depth--;
      if (depth === 0) return line[i - 1] === '!';
    }
  }
  return false;
}

/** Length of a leading YAML frontmatter block, or 0. */
export function frontmatterLength(text: string): number {
  const match = /^---[ \t]*\r?\n[\s\S]*?\r?\n---[ \t]*(?:\r?\n|$)/.exec(text);
  return match ? match[0].length : 0;
}

export function scanLinks(text: string): MdLink[] {
  const links: MdLink[] = [];
  let offset = 0;
  let fence: string | null = null;
  const skip = frontmatterLength(text);
  const lines = text.split('\n');
  for (let n = 0; n < lines.length; n++) {
    const line = lines[n];
    const lineStart = offset;
    offset += line.length + 1;
    if (lineStart < skip) continue;

    const fenceMatch = FENCE.exec(line);
    if (fence) {
      if (fenceMatch && fenceMatch[1][0] === fence[0] && fenceMatch[1].length >= fence.length) fence = null;
      continue;
    }
    if (fenceMatch) {
      fence = fenceMatch[1];
      continue;
    }

    const def = REF_DEF.exec(line);
    if (def) {
      const start = def.index + def[0].length - def[1].length;
      links.push({ start: lineStart + start, end: lineStart + start + def[1].length, href: def[1], isImage: false, line: n + 1 });
      continue;
    }

    const masked = maskCode(line);
    let from = 0;
    for (;;) {
      const at = masked.indexOf('](', from);
      if (at === -1) break;
      from = at + 2;
      if (masked[at - 1] === '\\') continue;
      let pos = at + 2;
      while (masked[pos] === ' ' || masked[pos] === '\t') pos++;
      const end = destinationEnd(masked, pos);
      if (end === -1) continue;
      links.push({
        start: lineStart + pos,
        end: lineStart + end,
        href: line.slice(pos, end),
        isImage: isImageOpener(masked, at),
        line: n + 1,
      });
    }
  }
  return links;
}

/** Links to the web, mail, anchors in the same document and the like are not
 *  paths in the workspace. */
export function isExternalHref(href: string): boolean {
  const h = href.trim().replace(/^</, '');
  return !h || h.startsWith('#') || h.startsWith('//') || /^[a-z][a-z0-9+.-]*:/i.test(h) && !/^[a-z]:[\\/]/i.test(h);
}
