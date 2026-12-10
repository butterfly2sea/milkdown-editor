import { platform } from '../platform';

export interface RemoteFileInfo {
  path: string;
  name: string;
  isDir: boolean;
  mtime: number;
  size: number;
  etag: string | null;
}

export class WebDAVHttpError extends Error {
  constructor(method: string, public readonly status: number) {
    super(`${method} failed: ${status}`);
    this.name = 'WebDAVHttpError';
  }
}

export const isUnauthorized = (err: unknown): boolean =>
  err instanceof WebDAVHttpError && (err.status === 401 || err.status === 403);

/** The server refused a conditional write: the resource changed since its
 *  ETag was read. */
export class PreconditionFailedError extends Error {
  constructor(public readonly remotePath: string) {
    super(`precondition-failed: ${remotePath}`);
    this.name = 'PreconditionFailedError';
  }
}

/** The decoded path of a PROPFIND `href`. Servers may answer with a full URL
 *  (RFC 4918 allows it), and behind a reverse proxy its host is often the
 *  backend's own rather than the one the request went to. */
export function hrefPathname(href: string, baseUrl: string): string {
  try {
    return decodeURIComponent(new URL(href.trim(), baseUrl).pathname);
  } catch {
    return decodeURIComponent(href.trim());
  }
}

const encodePath = (path: string): string =>
  ('/' + path).replace(/\/+/g, '/').split('/').map(encodeURIComponent).join('/');

export class WebDAVClient {
  private baseUrl: string = '';
  private authHeader: string = '';

  configure(url: string, username: string, password: string): void {
    this.baseUrl = url.replace(/\/+$/, '');
    this.authHeader = 'Basic ' + btoa(username + ':' + password);
  }

  /** @param path probe this directory rather than the server root — a root
   *  that allows anonymous access says nothing about the folder in use. */
  async testConnection(path = '/'): Promise<{ ok: boolean; error?: string; status?: number }> {
    try {
      const response = await this.request('PROPFIND', path, { Depth: '0' });
      if (response.ok || response.status === 207) {
        return { ok: true, status: response.status };
      }
      return { ok: false, status: response.status, error: `HTTP ${response.status} ${response.statusText}` };
    } catch (err) {
      return { ok: false, error: err instanceof Error ? err.message : String(err) };
    }
  }

  get serverUrl(): string {
    return this.baseUrl;
  }

  /** Absolute, percent-encoded URL of a remote path. */
  urlFor(remotePath: string): string {
    return this.baseUrl + encodePath(remotePath);
  }

  /** Markdown files and directories directly inside `remotePath`. */
  async listFiles(remotePath: string): Promise<RemoteFileInfo[]> {
    const entries = await this.list(remotePath);
    return entries.filter((entry) => entry.isDir || /\.(md|markdown)$/i.test(entry.name));
  }

  /** Every entry directly inside `remotePath`, or the entry itself with depth 0. */
  async list(remotePath: string, depth: '0' | '1' = '1'): Promise<RemoteFileInfo[]> {
    const response = await this.request('PROPFIND', remotePath, { Depth: depth });
    if (!response.ok && response.status !== 207) {
      throw new WebDAVHttpError('PROPFIND', response.status);
    }

    const xml = await response.text();
    const parser = new DOMParser();
    const doc = parser.parseFromString(xml, 'application/xml');

    // WebDAV responses use the DAV: namespace
    const davNs = 'DAV:';
    const responses = doc.getElementsByTagNameNS(davNs, 'response');
    const results: RemoteFileInfo[] = [];

    // Build the full request URL path to compare against hrefs for skipping the directory itself
    let requestUrlPath: string;
    try {
      const basePathname = new URL(this.baseUrl).pathname.replace(/\/+$/, '');
      const normPath = ('/' + remotePath).replace(/\/+/g, '/').replace(/\/+$/, '');
      requestUrlPath = (basePathname + normPath).replace(/\/+/g, '/');
      if (requestUrlPath === '') requestUrlPath = '/';
    } catch {
      requestUrlPath = remotePath;
    }

    for (let i = 0; i < responses.length; i++) {
      const responseEl = responses[i];

      // Extract href
      const hrefEl = responseEl.getElementsByTagNameNS(davNs, 'href')[0];
      if (!hrefEl?.textContent) continue;
      const href = hrefPathname(hrefEl.textContent, this.baseUrl);

      // Skip the directory entry itself by comparing normalized paths
      const hrefClean = href.replace(/\/+$/, '') || '/';
      const reqClean = requestUrlPath.replace(/\/+$/, '') || '/';
      if (hrefClean === reqClean && depth === '1') {
        continue;
      }

      // Find the successful propstat (status 200)
      const propstats = responseEl.getElementsByTagNameNS(davNs, 'propstat');
      let propEl: Element | null = null;
      for (let j = 0; j < propstats.length; j++) {
        const statusEl = propstats[j].getElementsByTagNameNS(davNs, 'status')[0];
        if (statusEl?.textContent?.includes('200')) {
          propEl = propstats[j].getElementsByTagNameNS(davNs, 'prop')[0];
          break;
        }
      }
      if (!propEl) continue;

      // Detect directory via resourcetype/collection
      const resourceType = propEl.getElementsByTagNameNS(davNs, 'resourcetype')[0];
      const isDir =
        resourceType !== undefined &&
        resourceType.getElementsByTagNameNS(davNs, 'collection').length > 0;

      // Get last modified time
      const lastModEl = propEl.getElementsByTagNameNS(davNs, 'getlastmodified')[0];
      const mtime = lastModEl?.textContent
        ? new Date(lastModEl.textContent).getTime()
        : 0;

      // Get content length
      const contentLenEl = propEl.getElementsByTagNameNS(
        davNs,
        'getcontentlength',
      )[0];
      const size = contentLenEl?.textContent
        ? parseInt(contentLenEl.textContent, 10)
        : 0;

      const etagEl = propEl.getElementsByTagNameNS(davNs, 'getetag')[0];
      const etag = etagEl?.textContent?.trim() || null;

      // Derive a relative path from the href
      // Strip the base URL pathname prefix from the href
      let relativePath = href;
      try {
        const basePath = new URL(this.baseUrl).pathname.replace(/\/+$/, '');
        if (relativePath.startsWith(basePath)) {
          relativePath = relativePath.slice(basePath.length);
        }
      } catch {
        // If baseUrl parsing fails, use href as-is
      }
      // Remove trailing slash for directories
      relativePath = relativePath.replace(/\/+$/, '') || '/';

      // Extract file name from path
      const name = relativePath.split('/').pop() ?? relativePath;

      results.push({ path: relativePath, name, isDir, mtime, size, etag });
    }

    return results;
  }

  async getFile(remotePath: string): Promise<string> {
    const response = await this.request('GET', remotePath);
    if (!response.ok) throw new Error(`GET failed: ${response.status}`);
    return response.text();
  }

  async getBytes(remotePath: string): Promise<{ data: Uint8Array; etag: string | null }> {
    const response = await this.request('GET', remotePath);
    if (!response.ok) throw new Error(`GET failed: ${response.status}`);
    return {
      data: new Uint8Array(await response.arrayBuffer()),
      etag: response.headers.get('etag'),
    };
  }

  async putFile(remotePath: string, content: string): Promise<void> {
    const response = await this.request('PUT', remotePath, {}, content);
    if (!response.ok && response.status !== 201 && response.status !== 204) {
      throw new Error(`PUT failed: ${response.status}`);
    }
  }

  /** @param ifMatch the ETag the write is based on; the server answers 412
   *  instead of overwriting a newer copy.
   *  @returns the new ETag when the server reports one. */
  async putBytes(remotePath: string, data: Uint8Array, ifMatch?: string | null): Promise<string | null> {
    const headers: Record<string, string> = {};
    if (ifMatch) headers['If-Match'] = ifMatch;
    const response = await this.request('PUT', remotePath, headers, data);
    if (response.status === 412) throw new PreconditionFailedError(remotePath);
    if (!response.ok && response.status !== 201 && response.status !== 204) {
      throw new Error(`PUT failed: ${response.status}`);
    }
    return response.headers.get('etag');
  }

  async delete(remotePath: string): Promise<void> {
    const response = await this.request('DELETE', remotePath);
    if (!response.ok && response.status !== 404) {
      throw new Error(`DELETE failed: ${response.status}`);
    }
  }

  /** Never overwrites: an existing target makes the server answer 412. */
  async move(from: string, to: string): Promise<void> {
    const response = await this.request('MOVE', from, {
      Destination: this.urlFor(to),
      Overwrite: 'F',
    });
    if (!response.ok && response.status !== 201 && response.status !== 204) {
      throw new Error(`MOVE failed: ${response.status}`);
    }
  }

  async mkdir(remotePath: string): Promise<void> {
    const response = await this.request('MKCOL', remotePath);
    // 201 created, 405 already exists - both are fine
    if (!response.ok && response.status !== 405) {
      throw new Error(`MKCOL failed: ${response.status}`);
    }
  }

  /** MKCOL only creates one level, so walk down creating each in turn. */
  async mkdirs(remotePath: string): Promise<void> {
    const segments = remotePath.split('/').filter(Boolean);
    let current = '';
    for (const segment of segments) {
      current += `/${segment}`;
      await this.mkdir(current);
    }
  }

  private async request(
    method: string,
    path: string,
    extraHeaders: Record<string, string> = {},
    body?: string | Uint8Array,
  ): Promise<Response> {
    const url = this.urlFor(path);
    return platform.http.fetch(url, {
      method,
      headers: {
        Authorization: this.authHeader,
        ...extraHeaders,
      },
      body: body instanceof Uint8Array ? new Uint8Array(body).buffer : body,
    });
  }
}
