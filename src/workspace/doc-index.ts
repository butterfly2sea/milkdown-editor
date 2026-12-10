// Every Markdown file of a workspace, held in memory (a knowledge base is a
// few megabytes). Search, quick open, backlinks, topics and facets all read
// from here; it is refreshed incrementally by comparing each file's version.

import { documentFields, fieldText, type Fields } from '../editor/frontmatter-fields';
import { baseName, isWithin, resolveLocalPath } from '../storage/paths';
import { storageFor } from '../storage/registry';
import { decodeText, isMarkdownName, type Storage, type StorageEntry } from '../storage/types';
import { IgnoreMatcher } from './ignore';
import { isExternalHref, scanLinks } from './md-links';

export interface Heading { level: number; text: string; line: number }
export interface IndexedLink { target: string; line: number; isImage: boolean }

export interface DocEntry {
  path: string;
  name: string;
  text: string;
  version: string | null;
  title: string;
  headings: Heading[];
  fields: Fields;
  links: IndexedLink[];
}

export interface FileEntry { path: string; name: string; isDir: boolean }

export interface IndexSnapshot {
  files: FileEntry[];
  docs: Array<{ path: string; text: string; version: string | null }>;
}

function scanHeadings(text: string): Heading[] {
  const headings: Heading[] = [];
  let fence: string | null = null;
  text.split('\n').forEach((line, i) => {
    const f = /^ {0,3}(`{3,}|~{3,})/.exec(line);
    if (f) {
      if (!fence) fence = f[1];
      else if (f[1][0] === fence[0] && f[1].length >= fence.length) fence = null;
      return;
    }
    if (fence) return;
    const h = /^ {0,3}(#{1,6})\s+(.*?)\s*#*\s*$/.exec(line);
    if (h) headings.push({ level: h[1].length, text: h[2], line: i + 1 });
  });
  return headings;
}

export function analyzeDoc(path: string, text: string, version: string | null): DocEntry {
  const fields = documentFields(text);
  const headings = scanHeadings(text);
  const name = baseName(path);
  const title = fieldText(fields.title) || fieldText(fields.name)
    || headings.find((h) => h.level === 1)?.text || name.replace(/\.(md|markdown)$/i, '');
  const links: IndexedLink[] = [];
  for (const link of scanLinks(text)) {
    if (isExternalHref(link.href)) continue;
    const target = resolveLocalPath(link.href, path);
    if (target) links.push({ target, line: link.line, isImage: link.isImage });
  }
  return { path, name, text, version, title, headings, fields, links };
}

async function pool<T>(items: T[], limit: number, run: (item: T) => Promise<void>): Promise<void> {
  let next = 0;
  const workers = Array.from({ length: Math.min(limit, items.length) }, async () => {
    while (next < items.length) await run(items[next++]);
  });
  await Promise.all(workers);
}

export class DocIndex {
  readonly docs = new Map<string, DocEntry>();
  readonly files = new Map<string, FileEntry>();
  private listeners = new Set<() => void>();
  private refreshing: Promise<boolean> | null = null;
  private listing: Promise<void> | null = null;

  constructor(readonly root: string) {}

  private get storage(): Storage {
    return storageFor(this.root);
  }

  onChange(listener: () => void): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  private emit(): void {
    for (const listener of this.listeners) listener();
  }

  relative(path: string): string {
    return path.slice(this.root.replace(/\/+$/, '').length).replace(/^\/+/, '');
  }

  /** Walk the storage, re-read what changed and drop what disappeared.
   *  @returns whether anything changed. */
  refresh(): Promise<boolean> {
    if (!this.refreshing) {
      let listed!: () => void;
      let failed!: (err: unknown) => void;
      this.listing = new Promise<void>((resolve, reject) => { listed = resolve; failed = reject; });
      // Nobody may be waiting for the listing; its failure is reported by the
      // refresh itself.
      this.listing.catch(() => undefined);
      this.refreshing = this.doRefresh(listed).catch((err) => {
        failed(err);
        throw err;
      }).finally(() => { this.refreshing = null; });
    }
    return this.refreshing;
  }

  /** Resolves once the refresh in progress knows every file and folder — the
   *  tree is complete — while documents may still be downloading. */
  whenListed(): Promise<void> {
    return this.listing ?? Promise.resolve();
  }

  private async walk(): Promise<StorageEntry[]> {
    const storage = this.storage;
    const ignore = new IgnoreMatcher();
    const found: StorageEntry[] = [];
    let level = [this.root];
    while (level.length) {
      const nextLevel: string[] = [];
      await pool(level, 6, async (dir) => {
        const entries = await storage.list(dir);
        const gitignore = entries.find((e) => !e.isDir && e.name === '.gitignore');
        if (gitignore) {
          try {
            ignore.addIgnoreFile(decodeText((await storage.read(gitignore.path)).data), this.relative(dir));
          } catch (err) {
            console.warn('[index] .gitignore unreadable:', gitignore.path, err);
          }
        }
        for (const entry of entries) {
          if (ignore.ignores(this.relative(entry.path), entry.isDir)) continue;
          found.push(entry);
          if (entry.isDir) nextLevel.push(entry.path);
        }
      });
      level = nextLevel;
    }
    return found;
  }

  private async doRefresh(listed: () => void): Promise<boolean> {
    const entries = await this.walk();
    const storage = this.storage;
    let changed = false;

    const seen = new Set(entries.map((e) => e.path));
    for (const path of [...this.files.keys()]) {
      if (!seen.has(path)) {
        this.files.delete(path);
        changed = true;
      }
    }
    for (const path of [...this.docs.keys()]) {
      if (!seen.has(path)) {
        this.docs.delete(path);
        changed = true;
      }
    }
    for (const entry of entries) {
      if (!this.files.has(entry.path)) changed = true;
      this.files.set(entry.path, { path: entry.path, name: entry.name, isDir: entry.isDir });
    }
    // The tree can show now; reading every document of a large remote
    // workspace for the first time takes far longer than listing it.
    if (changed) this.emit();
    listed();

    // Search, backlinks and facets fill in as documents arrive, without a
    // re-render per document.
    let pending = false;
    let lastEmit = Date.now();
    const markdown = entries.filter((e) => !e.isDir && isMarkdownName(e.name));
    await pool(markdown, 8, async (entry) => {
      const known = this.docs.get(entry.path);
      let version = entry.version;
      if (known && version === null) version = (await storage.stat(entry.path))?.version ?? null;
      if (known && version !== null && known.version === version) return;
      try {
        const { data, version: readVersion } = await storage.read(entry.path);
        const text = decodeText(data);
        if (known && known.text === text) {
          known.version = readVersion ?? version;
          return;
        }
        this.docs.set(entry.path, analyzeDoc(entry.path, text, readVersion ?? version));
        changed = true;
        pending = true;
        if (Date.now() - lastEmit >= 1000) {
          lastEmit = Date.now();
          pending = false;
          this.emit();
        }
      } catch (err) {
        console.warn('[index] read failed:', entry.path, err);
      }
    });

    if (pending) this.emit();
    return changed;
  }

  /** Record a document this editor just wrote, without waiting for a walk. */
  update(path: string, text: string, version: string | null): void {
    if (!isWithin(path, this.root)) return;
    const known = this.docs.get(path);
    if (known && known.text === text) {
      known.version = version;
      return;
    }
    this.files.set(path, { path, name: baseName(path), isDir: false });
    this.docs.set(path, analyzeDoc(path, text, version));
    this.emit();
  }

  /** Forget a file or a directory with everything below it. */
  remove(path: string): void {
    for (const key of [...this.files.keys()]) if (isWithin(key, path)) this.files.delete(key);
    for (const key of [...this.docs.keys()]) if (isWithin(key, path)) this.docs.delete(key);
    this.emit();
  }

  /** Documents with a link to `path` (an extensionless link counts too). */
  backlinks(path: string): Array<{ source: DocEntry; line: number; text: string }> {
    const bare = path.replace(/\.(md|markdown)$/i, '');
    const out: Array<{ source: DocEntry; line: number; text: string }> = [];
    for (const doc of this.docs.values()) {
      if (doc.path === path) continue;
      for (const link of doc.links) {
        if (link.target !== path && link.target !== bare) continue;
        out.push({ source: doc, line: link.line, text: doc.text.split('\n')[link.line - 1]?.trim() ?? '' });
      }
    }
    return out;
  }

  snapshot(): IndexSnapshot {
    return {
      files: [...this.files.values()],
      docs: [...this.docs.values()].map(({ path, text, version }) => ({ path, text, version })),
    };
  }

  load(snapshot: IndexSnapshot): void {
    this.files.clear();
    this.docs.clear();
    for (const file of snapshot.files) this.files.set(file.path, file);
    for (const doc of snapshot.docs) this.docs.set(doc.path, analyzeDoc(doc.path, doc.text, doc.version));
    this.emit();
  }
}
