// Quick open and full-text search over the workspace index. Pure functions:
// they read DocEntry values and never touch storage.

import type { DocEntry } from './doc-index';

/** Subsequence match score, higher is better; -1 when `query` does not match.
 *  Consecutive characters and word starts weigh more, the way editors'
 *  "go to file" boxes rank. */
export function fuzzyScore(query: string, text: string): number {
  const q = query.toLowerCase();
  const t = text.toLowerCase();
  if (!q) return 0;
  const direct = t.indexOf(q);
  if (direct !== -1) return 1000 - direct + (direct === 0 || /[\s/_\-.]/.test(t[direct - 1]) ? 200 : 0);
  let score = 0;
  let ti = 0;
  let streak = 0;
  for (const ch of q) {
    const found = t.indexOf(ch, ti);
    if (found === -1) return -1;
    streak = found === ti ? streak + 1 : 0;
    score += 10 + streak * 5 + (found === 0 || /[\s/_\-.]/.test(t[found - 1]) ? 15 : 0);
    ti = found + 1;
  }
  return score - (t.length - q.length) * 0.1;
}

export interface QuickOpenHit {
  doc: DocEntry;
  /** A heading inside the document, when that is what matched best. */
  heading: string | null;
  score: number;
}

/** File names, titles (frontmatter `title`/`name` or first H1) and headings. */
export function quickOpen(docs: Iterable<DocEntry>, query: string, relative: (path: string) => string, limit = 50): QuickOpenHit[] {
  const hits: QuickOpenHit[] = [];
  for (const doc of docs) {
    if (!query.trim()) {
      hits.push({ doc, heading: null, score: 0 });
      continue;
    }
    let best: QuickOpenHit | null = null;
    const consider = (text: string, heading: string | null, weight: number) => {
      const s = fuzzyScore(query.trim(), text);
      if (s >= 0 && (!best || s * weight > best.score)) best = { doc, heading, score: s * weight };
    };
    consider(doc.name, null, 1.2);
    consider(doc.title, null, 1.1);
    consider(relative(doc.path), null, 0.8);
    for (const h of doc.headings) consider(h.text, h.text, 0.7);
    if (best) hits.push(best);
  }
  return hits.sort((a, b) => b.score - a.score || a.doc.path.localeCompare(b.doc.path)).slice(0, limit);
}

export interface SearchHit {
  doc: DocEntry;
  /** 1-based. */
  line: number;
  snippet: string;
  /** Which match of the query in the document this is (0-based), so the
   *  editor's find bar can land on the same one. */
  occurrence: number;
}

/** Case-insensitive plain-text search, one hit per matching line. */
export function searchText(docs: Iterable<DocEntry>, query: string, limit = 500): SearchHit[] {
  const q = query.trim().toLowerCase();
  if (q.length < 2) return [];
  const hits: SearchHit[] = [];
  for (const doc of docs) {
    let occurrence = 0;
    const lines = doc.text.split('\n');
    for (let i = 0; i < lines.length; i++) {
      const lower = lines[i].toLowerCase();
      let at = lower.indexOf(q);
      if (at === -1) continue;
      const start = Math.max(0, at - 40);
      const snippet = `${start > 0 ? '…' : ''}${lines[i].slice(start, at + q.length + 80).trim()}`;
      hits.push({ doc, line: i + 1, snippet, occurrence });
      while (at !== -1) {
        occurrence++;
        at = lower.indexOf(q, at + q.length);
      }
      if (hits.length >= limit) return hits;
    }
  }
  return hits;
}
