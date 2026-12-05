// The "filter" view: documents faceted by their frontmatter.

import { fieldText } from '../editor/frontmatter-fields';
import type { DocEntry } from './doc-index';

export type FacetKey = 'type' | 'status' | 'verdict' | 'month';
export const FACET_KEYS: FacetKey[] = ['type', 'status', 'verdict', 'month'];

const DATE_KEYS = ['date', 'created', 'updated'];

/** The value a document has for a facet, or '' when it has none. */
export function facetValue(doc: DocEntry, key: FacetKey): string {
  const f = doc.fields;
  if (key === 'type') return fieldText(f.type) || fieldText(f['metadata.type']);
  if (key === 'month') {
    const date = DATE_KEYS.map((k) => fieldText(f[k])).find((v) => /^\d{4}-\d{2}/.test(v));
    return date ? date.slice(0, 7) : '';
  }
  return fieldText(f[key]);
}

export function documentDate(doc: DocEntry): string {
  return DATE_KEYS.map((k) => fieldText(doc.fields[k])).find((v) => /^\d{4}-\d{2}/.test(v)) ?? '';
}

/** Every value present for each facet, with how many documents have it. */
export function facetCounts(docs: DocEntry[]): Record<FacetKey, Map<string, number>> {
  const out = Object.fromEntries(FACET_KEYS.map((k) => [k, new Map<string, number>()])) as Record<FacetKey, Map<string, number>>;
  for (const doc of docs) {
    for (const key of FACET_KEYS) {
      const value = facetValue(doc, key);
      if (value) out[key].set(value, (out[key].get(value) ?? 0) + 1);
    }
  }
  return out;
}

export type FacetSelection = Partial<Record<FacetKey, string>>;

/** Documents matching every chosen facet and the text filter, newest first. */
export function filterDocs(docs: DocEntry[], selection: FacetSelection, text = ''): DocEntry[] {
  const q = text.trim().toLowerCase();
  return docs
    .filter((doc) => FACET_KEYS.every((key) => !selection[key] || facetValue(doc, key) === selection[key]))
    .filter((doc) => !q || `${doc.title} ${doc.name}`.toLowerCase().includes(q))
    .sort((a, b) => documentDate(b).localeCompare(documentDate(a)) || a.title.localeCompare(b.title));
}
