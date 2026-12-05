// A forgiving reader for the YAML people actually put in frontmatter: scalar
// keys, inline `[a, b]` lists, block `- item` lists, and one level of nested
// maps (flattened to `parent.child`). Anything fancier is kept as raw text
// rather than rejected, because a facet or a badge is better than nothing.

export type FieldValue = string | string[];
export type Fields = Record<string, FieldValue>;

const KEY = /^([A-Za-z_][\w.-]*)\s*:(?:\s+(.*)|\s*)$/;

function unquote(value: string): string {
  const v = value.trim();
  if (v.length >= 2 && ((v[0] === '"' && v.endsWith('"')) || (v[0] === "'" && v.endsWith("'")))) {
    return v.slice(1, -1);
  }
  return v.replace(/\s+#.*$/, '');
}

function parseScalar(raw: string): FieldValue {
  const v = raw.trim();
  if (v.startsWith('[') && v.endsWith(']')) {
    return v.slice(1, -1).split(',').map(unquote).filter(Boolean);
  }
  return unquote(v);
}

export function parseFields(yaml: string): Fields {
  const fields: Fields = {};
  let parent: string | null = null;
  let listKey: string | null = null;
  for (const line of yaml.split(/\r?\n/)) {
    if (!line.trim() || line.trim().startsWith('#')) continue;
    const indent = line.length - line.trimStart().length;
    const body = line.trim();

    if (body.startsWith('- ') || body === '-') {
      if (listKey) {
        const existing = fields[listKey];
        const list = Array.isArray(existing) ? existing : [];
        list.push(unquote(body.slice(1)));
        fields[listKey] = list;
      }
      continue;
    }

    const match = KEY.exec(body);
    if (!match) continue;
    const [, key, value] = match;
    if (indent === 0) {
      parent = null;
      listKey = null;
      if (value === undefined || value === '') {
        parent = key;
        listKey = key;
      } else if (value === '|' || value === '>') {
        listKey = null;
      } else {
        fields[key] = parseScalar(value);
      }
    } else if (parent) {
      const full = `${parent}.${key}`;
      listKey = full;
      if (value !== undefined && value !== '') {
        fields[full] = parseScalar(value);
        listKey = null;
      }
    }
  }
  return fields;
}

export const fieldText = (value: FieldValue | undefined): string =>
  value === undefined ? '' : Array.isArray(value) ? value.join(', ') : value;

/** The document's frontmatter fields, or an empty record when there is none. */
export function documentFields(text: string): Fields {
  const match = /^---[ \t]*\r?\n([\s\S]*?)\r?\n---[ \t]*(?:\r?\n|$)/.exec(text);
  return match ? parseFields(match[1]) : {};
}
