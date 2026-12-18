# Milkdown Editor

[English](README.md) | [中文](README.zh.md)

A Typora-like WYSIWYG Markdown editor built with [Milkdown](https://milkdown.dev/) and [Tauri v2](https://v2.tauri.app/).

## Features

* **WYSIWYG Editing** — Real-time Markdown rendering powered by Milkdown (ProseMirror)

* **MathLive Formulas** — Interactive visual math editing with `$...$` and `$$...$$`, toggle to LaTeX source

* **PlantUML Diagrams** — Live SVG rendering via configurable PlantUML server, right-click to copy as SVG/PNG

* **Mermaid Diagrams** — Flowcharts, sequence, class, and other diagrams from `mermaid` fenced code blocks

* **Code Blocks** — CodeMirror 6 with syntax highlighting for 100+ languages

* **Table Editing** — Interactive table creation and editing

* **Find & Replace** — Regex, case-sensitive, and whole-word search with capture-group replacement, in both WYSIWYG and source mode

* **Multiple Cursors** — `Alt`+click, `Alt`+drag for column selection, and `Alt+J` to add the next occurrence

* **Highlight** — `==highlight==` marks, toggled from the selection toolbar (pure Markdown, no HTML)

* **External Links** — `Ctrl`+click any link to open it in your default browser, scheme optional

* **Editor Zoom** — Zoom the editing area with `Ctrl`+scroll or `Ctrl`+`]` / `[` / `0`

* **Page Margin** — Choose how much space the text leaves on either side: normal, narrow, or none

* **Flexible Image Storage** — Keep images as Base64, online URLs, or relative files in a `<name>.assets/` folder

* **File Management** — Open files/folders, save, configurable auto-save

* **Knowledge Workspaces** — Open a local folder or a WebDAV directory as a workspace: full-text search, quick open, backlinks, topic navigation, frontmatter facets, and link-preserving rename/move — the same for both backends

* **Remote Workspaces** — Read and write a WebDAV server directly (no local mirror), ETag-protected saves, offline read-only cache, `.mdws` workspace files you can double-click, passwords remembered locally after one sign-in

* **Export** — Export to HTML (with embedded styles) or PDF (via print)

* **Themes** — Light and dark mode with smooth transitions

* **Source Mode** — Toggle between WYSIWYG and a CodeMirror 6 raw Markdown editor; documents over 500,000 characters open in source mode so they stay fast to edit, and can still be switched to WYSIWYG

* **i18n** — English and Chinese, auto-detects system language, extensible

* **Cross-platform** — Windows, macOS, Linux (x86\_64 & ARM64)

* **Phones & Tablets** — A web build (PWA) served next to your WebDAV share for reading the knowledge base on iPhone / iPad: read-only by default, tap to follow links, sidebar drawer, add to the home screen and read offline

## Usage

### Editing

Type Markdown and it renders as you go: `# `…`###### ` for headings, `- ` / `1. ` / `- [ ] ` for lists, `> ` for quotes, `` `code` ``, `**bold**`, `*italic*`, `~~strike~~`, `==highlight==`, and `---` for a divider.

* **Slash menu** — type `/` to insert blocks (heading, list, code block, table, image, math, quote, divider, …).
* **Block handle** — hover the left edge of a block to drag-reorder it or open its actions.
* **Selection toolbar** — select text for bold / italic / strikethrough / inline code / link / **highlight**, plus copy / cut / paste.

### Highlight

Type `==text==`, or select text and click the highlight button in the selection toolbar. Stored as pure Markdown `==text==` — no HTML is written to the file.

### Opening Links

* `Ctrl`+click (`Cmd`+click on macOS) any link to open it in your default browser. Works in both WYSIWYG and source mode.
* A plain click on a link pops up its address; clicking that address opens the browser too.
* The scheme may be left out — `[百度](www.baidu.com)` opens as `https://www.baidu.com`.

### Following Document Links

Links that point next to the document rather than out at the web are followed inside the editor, with the same `Ctrl`+click (or click on the address in the popup):

* `./notes.md`, `../design/api.md`, `/abs/path/readme.md` — opens that file. The `.md` may be left off: `[design](./design)` finds `design.md`.
* `#section-title` — scrolls to that heading in the current document. GitHub-style slugs and the plain heading text both work, so `#My Heading` and `#my-heading` land in the same place.
* `./notes.md#section` — opens the file *and* lands on the heading.
* `./report.pdf`, `./chart.png` — handed to whatever program your system opens them with.

If the file or the heading does not exist, a notice appears and nothing moves.

### Back & Forward

Every document switch — a link jump, a click in the file tree, `Ctrl+O` — is remembered, so you can retrace your steps and land back at the scroll position you left:

* `Alt+←` / `Alt+→`, or the mouse's back / forward side buttons.
* macOS: the `←` / `→` buttons at the left of the title bar, which appear once there is somewhere to go back to, and **Go → Back / Forward** in the menu.
* Linux: the back / forward buttons at the left of the title bar, greyed out while there is nowhere to go.
* Windows: **← Back** / **Forward →** at the right end of the menu bar, greyed out while there is nowhere to go.

On Windows and Linux the window title shows the file name and the unsaved marker (`●`).

### Find & Replace

* `Ctrl+F` opens find, `Ctrl+H` opens find & replace.
* Toggles: **Aa** match case, **ab** whole word, **`.*`** regular expression.
* In regex mode, replacements support capture groups (`$1`, `$2`, `$&`).
* `Enter` / `Shift+Enter` jump to the next / previous match. The bar stays pinned to the top-right.
* Works the same in WYSIWYG and source mode. `Ctrl+F` inside a code block opens this same bar, and code blocks are searched and replaced along with the rest of the document.

### Multiple Cursors

Available in the WYSIWYG editor, in source mode, and inside code blocks:

* `Alt`+click adds a cursor (click an existing one again to remove it).
* `Alt`+drag or `Shift+Alt`+drag selects a block of lines — one selection per row.
* `Alt+J` adds the next occurrence of the selection, `Shift+Alt+J` the previous one. With nothing selected, the first press selects the word under the cursor. Then just type to replace every occurrence at once.
* Typing, `Backspace`, `Delete` and pasting plain text apply to every cursor. `Esc`, `Enter`, the arrow keys or a plain click collapse back to one.

> On Linux, GNOME and KDE grab `Alt`+drag to move windows by default. If block selection does nothing, remap or disable that binding in your desktop settings.

### Math

Write `$inline$` or `$$block$$` math — in any order, so typing both delimiters first and filling in the middle works too. `$$` plus a space opens an empty block, and the `+` button and `/math` both offer **Math Block** and **Inline Math**.

New formulas take the cursor straight away; the arrow keys walk back out. Click a formula to edit it visually (MathLive) and toggle to LaTeX source. Inside a block formula, `Enter` (or the virtual keyboard's return key) adds a row, aligned on the `=`.

### Diagrams

* **Mermaid** — add a `mermaid` fenced code block to render flowcharts, sequence, class diagrams, and more.
* **PlantUML** — add a `plantuml` fenced code block; set the PlantUML server in **Settings** first. Right-click a diagram to copy it as SVG/PNG, or open it fullscreen (scroll to zoom).

### Code Blocks & Tables

* Fenced code blocks use CodeMirror 6 with a language selector and highlighting for 100+ languages.
* Insert a table from the slash menu; add or remove rows and columns with the in-table controls.

### Zoom

Zoom the editing area only — the toolbar and status bar stay at native size:

* `Ctrl`+scroll, or `Ctrl+]` / `Ctrl+[` to zoom in / out, and `Ctrl+0` to reset. The level is remembered across sessions and shown in the status bar.

### Page Margin

**Settings → Editor → Page margin** sets how much empty space the text leaves on either side. It applies to both WYSIWYG and source mode and is remembered across sessions.

* **Normal** — the default column.
* **Narrow** / **None** — progressively wider text. "None" stops just short of the window edge: the block handle (insert / drag) is drawn in that gutter and would otherwise be clipped.

### Images

Choose a storage mode for each document from **Edit → Image Storage**. Local assets require the document to be saved first; Base64 also works in unsaved documents.

* **Paste or drop an image** into the editor → it uses the current document's image storage mode and can be resized or captioned immediately.
* **Change image storage** — use **Edit → Image Storage** to embed images as Base64, copy them into `<filename>.assets/`, or keep existing online URLs. Switching Base64/local modes converts existing references immediately.
* **Online URL mode** preserves existing web URLs. Pasting a new local image in this mode requires an upload provider, so the editor keeps the document unchanged and shows a warning.
* **Convert to local assets directly** — press `Ctrl+Alt+I` to download remote images and decode embedded images into the assets folder.

Local images render through Tauri's asset protocol while Markdown keeps portable relative paths. (Desktop app only.)

### Files

* `Ctrl+O` open, `Ctrl+N` new, `Ctrl+S` save, `Ctrl+Shift+S` save as.
* **Drop a `.md` file** onto the window to open it; **drop a folder** to open it as a file tree in the sidebar.
* Auto-save runs after you stop typing. **Settings → Editor** turns it off or changes the delay (2 / 5 / 10 / 30 / 60 seconds, default 2). `Ctrl+S` always saves regardless.
* **File → Show in File Manager** opens the current document's folder with the file selected (Explorer / Finder / your Linux file manager).
* **One window per document** — you can run several windows at once, but a document that is already open somewhere will not open a second time. Opening it again brings the window that has it to the front instead, so two auto-saving copies can never overwrite each other.

### Workspaces

Opening a single file works as before. Opening a **folder** or a **WebDAV directory** opens a *workspace*: a root plus the storage it lives on. Every feature below is written once against that storage and works identically locally and remotely.

* **File → Open Folder…** opens a local workspace; **File → Open Remote Workspace…** lets you pick a saved WebDAV server (or add one) and a directory on it. The server is read and written directly — there is no local copy to keep in sync. Saves carry `If-Match`; if someone (say an AI agent) changed the file first, the diff-merge dialog opens instead of overwriting.
* **Workspace files (`.mdws`)** — **File → Save Workspace File…** writes a tiny JSON file such as `{"version":1,"backend":"webdav","server":"https://dav.example.com","root":"/kb","username":"me"}`. Double-click it (it is associated with the app) to reopen the workspace, like a folder. It never contains a password: passwords are stored per server + user in `credentials.json` in the app data directory (readable by your user only). `"backend":"local"` with a local `root` (relative roots are resolved against the `.mdws` file) works the same way.
* **Offline** — remote workspaces keep their Markdown and index in the app data directory (`cache/<hash>/`). When the server cannot be reached, the workspace opens read-only from that cache and becomes editable again as soon as the server answers. Deleting the cache loses nothing.
* **File → Open Recent…** lists local folders, remote workspaces and files together.
* The workspace open when you quit is reopened on the next launch. **Open Remote Workspace…** lists remote workspaces you opened before at the top, so reopening one needs no server or folder choice.
* A password is entered once and reused on every launch, with no system password prompt; you are asked again only if the server rejects it. It is only read when a remote workspace or synced file actually needs it.
* **Ignore rules** — `.gitignore` files are honoured; `.git/`, `node_modules/` and audio/video under any `raw/` folder are skipped when indexing.
* The index refreshes on window focus and every two minutes, re-reading only files whose ETag / modification time changed.
* Workspace commands — Quick Open, Search in Workspace, Today's Note, Save Workspace File, Workspace Settings and (once a Gitea repository is set) View History in Gitea — appear in the menus only while a workspace is open. The per-file sync commands appear only when WebDAV sync is configured and you are not inside a remote workspace.

#### Sidebar views

| Tab | Shows |
| --- | ----- |
| Files | The folder tree. Right-click for new file/folder, rename, move to…, copy to…, delete; drag entries onto folders to move them. |
| Topics | A navigation tree built from one Markdown file (default `index.md`): its headings and the links listed under them. A document can appear under many topics; edit the file to reorganise. Right-click any Markdown file → *Use as topic navigation* to pick another one. |
| Filter | Documents faceted by frontmatter — type, status, verdict and month (`date` / `created` / `updated`) — plus a title filter. |
| Backlinks | Documents linking to the one on screen, grouped per document with a count; expand one to see each linking line. |
| Graph | The open document and its neighbours up to 1–3 links away (selectable). Click a node to open it and the graph re-centres on it; `←` / `→` and `Alt+←/→` walk the browsing history back and forth. |

#### Graph

* The *Graph* sidebar tab shows the local graph; **File → Workspace Graph** (`Ctrl+Shift+G`) or the tab's `⤢` button opens the whole workspace.
* Nodes are coloured by top-level folder and sized by how often they are linked; the open document is drawn in the accent colour with a ring. Hovering lights up a node and its direct links.
* Drag a node to move it — it stays where you drop it (shown with a thin ring) until double-clicked. Scroll to zoom, drag the background to pan.
* In the full graph, type to find a document and press Enter to centre on it, toggle unlinked documents, `◎` returns to the open document, `⤢` fits everything, `Esc` closes. Clicking a node opens the document behind the window and keeps the graph open, centred on it.

#### Links that survive reorganising

Renaming or moving a file or folder inside a workspace rewrites relative links in both directions: links *to* what moved, and the moved documents' own links and images. The original spelling is kept (angle brackets, `./`, percent-encoding, omitted `.md`, `#anchors`). A Markdown file takes its `<name>.assets` folder along. **Copy to… / Move to…** also accept another workspace — local or remote — as the destination.

#### Finding things

* `Ctrl+P` — quick open by file name, title (frontmatter `title`/`name` or first heading) or any section heading.
* `Ctrl+Shift+F` — full-text search across the workspace; results show `file:line` and a snippet, and opening one lands on that match.
* Type `](` in a document to get a list of workspace files; the relative path is computed for you.

#### Knowledge-base helpers

* **Frontmatter** — any YAML key is shown and editable; `status`, `verdict`, `confidence` and `type` appear as badges.
* **External edits** — when the open file changes on disk or on the server and you have no unsaved edits, it reloads silently; otherwise the diff-merge dialog opens.
* **Edit → Go to My Notes** (`Ctrl+Shift+M`) jumps to the `## My Notes` / `## 我的批注` section, creating it at the end if missing.
* **File → Today's Note** (`Ctrl+Shift+D`) opens or creates `notes/日记/YYYY-MM-DD.md` (folder configurable).
* **File → View History in Gitea** opens the current file's commit history; set the repository in **File → Workspace Settings…** (or a `gitea` entry in the `.mdws` file).
* **Video** — `![](../raw/talk.mp4)` plays inline; timestamps such as `12:34` or `[01:02:03]` in the same document seek it when clicked. Remote videos stream with Range requests.
* **Paste a URL** with nothing selected and it becomes a link titled with the page's `<title>`.

### Opening `.md` files with Milkdown (macOS)

Select any `.md` file in Finder, press `Cmd+I`, pick **Milkdown Editor** under *Open with*, then click **Change All…**.

If the setting does not stick — the file still opens in your old editor — macOS is most likely resolving the association to a stale copy of the app. Keep exactly one copy in `/Applications`, delete any others (Downloads, an old build directory), then rebuild the LaunchServices database:

```bash
LSR=/System/Library/Frameworks/CoreServices.framework/Frameworks/LaunchServices.framework/Support/lsregister
$LSR -kill -r -domain local -domain system -domain user
$LSR -f "/Applications/Milkdown Editor.app"
```

Then set the default app again with `Cmd+I`.

### Phones & Tablets (web build)

The web build is served on the same domain as the WebDAV share (for example `https://dav.example.com/app/` next to `https://dav.example.com/kb/`); open `/app/` in the browser. See [Web Build & Deployment](#web-build--deployment) for how to deploy it.

* The first visit asks for the WebDAV username and password. The username is remembered; the password is kept for the current session only and is asked for again once the page (or the home-screen app) is closed.
* Workspaces open **read-only**, so a stray tap never changes anything on the server. Tap **Edit** in the status bar to make changes and save them; **Done** saves and goes back to read-only.
* Tap a link to follow it — no Ctrl needed. The browser's back gesture (edge swipe on iOS, the Android back button) steps back through documents.
* On narrow screens the sidebar is a drawer: open it with ☰ at the left of the title bar; it closes once you pick a document. While editing, long-press a block to bring up its block handle.
* In Safari choose *Share → Add to Home Screen* to open it full screen like an app. Workspaces you have opened are cached on the device and stay readable without a network (e.g. in airplane mode).

### Sidebar · Source Mode · Export · Theme · Language

* `Ctrl+\` toggles the sidebar (file tree + document outline). The file tree tab only appears once a folder is open. Drag its right edge to resize it (the width is remembered); double-click that edge to reset. Long names are truncated with the full name on hover.
* The **`</>`** button (status bar) switches between WYSIWYG and raw Markdown source. Source mode is a full CodeMirror 6 editor with Markdown highlighting, undo history, find & replace and multiple cursors. Switching modes keeps your undo history, so `Ctrl+Z` still reaches edits made before the switch.
* The **Export** button exports to HTML with embedded styles; `Ctrl+Shift+E` opens the export menu.
* `Ctrl+/` or the sun/moon button toggles light / dark theme; the **EN/ZH** button switches language.

### Keyboard Shortcuts

| Action                  | Shortcut                                          |
| ----------------------- | ------------------------------------------------- |
| Save / Save As          | `Ctrl+S` / `Ctrl+Shift+S`                         |
| Open / New file         | `Ctrl+O` / `Ctrl+N`                               |
| Find / Replace          | `Ctrl+F` / `Ctrl+H`                               |
| Add cursor              | `Alt`+click                                       |
| Column selection        | `Alt`+drag / `Shift+Alt`+drag                     |
| Select next / prev occurrence | `Alt+J` / `Shift+Alt+J`                     |
| Heading 1-6             | `Ctrl+1` ... `Ctrl+6`                             |
| Convert to body text    | `Ctrl+Alt+0`                                       |
| Bold / Italic           | `Ctrl+B` / `Ctrl+I`                               |
| Highlight / Strike      | `Ctrl+Shift+H` / `Ctrl+Shift+X`                   |
| Inline code / Link      | `Ctrl+Shift+K` / `Ctrl+K`                         |
| Open link in browser    | `Ctrl`+click (or click the address in the popup)  |
| Follow a document link  | `Ctrl`+click (or click the address in the popup)  |
| Back / Forward          | `Alt+←` / `Alt+→` (or the mouse side buttons)     |
| Zoom in / out / reset   | `Ctrl+]` / `Ctrl+[` / `Ctrl+0` (or `Ctrl`+scroll) |
| Localize images         | `Ctrl+Alt+I`                                      |
| Toggle sidebar / theme  | `Ctrl+\` / `Ctrl+/`                               |
| Export menu             | `Ctrl+Shift+E`                                    |
| Quick open              | `Ctrl+P`                                          |
| Search in workspace     | `Ctrl+Shift+F`                                    |
| Go to My Notes          | `Ctrl+Shift+M`                                    |
| Today's note            | `Ctrl+Shift+D`                                    |
| Workspace graph         | `Ctrl+Shift+G`                                    |

On macOS, use `Cmd` wherever the table says `Ctrl` and `Option` for `Alt`.

## Screenshots

<!-- Add screenshots here -->

## Development

### Prerequisites

* [Node.js](https://nodejs.org/) (v20+)

* [Rust](https://rustup.rs/) (stable)

* Linux: `sudo apt install libwebkit2gtk-4.1-dev build-essential libssl-dev libgtk-3-dev libayatana-appindicator3-dev librsvg2-dev`

### Setup

```bash
# Install dependencies
npm install

# Run in development mode
npm run tauri dev

# Unit tests (path resolution, link rewriting, ignore rules, search…)
npm test

# Build for production
npm run tauri build
```

### Project Structure

```
src/                        # Frontend (TypeScript)
├── main.ts                 # App entry point
├── editor/                 # Milkdown editor setup & plugins
│   ├── setup.ts            # Editor initialization
│   └── plugins/            # MathLive, PlantUML, custom plugins
├── file/                   # File operations & export
├── storage/                # Storage interface: local filesystem, WebDAV, path resolution
├── workspace/              # Workspaces, in-memory index, search, link rewriting, file operations
├── sidebar/                # File tree, topics, filter and backlinks views
├── titlebar/               # Title bar
├── statusbar/              # Status bar (word count, theme, export, language)
├── i18n/                   # Internationalization (en, zh)
├── styles/                 # Global CSS & theme overrides
└── theme/                  # Light/dark theme variables

src-tauri/                  # Backend (Rust)
├── src/lib.rs              # Tauri setup, native menu, IPC commands
├── tauri.conf.json         # App configuration
├── capabilities/           # Permission declarations
└── icons/                  # App icons (all sizes)
```

## Building

### Local Build

```bash
npm run tauri build
```

Output will be in `src-tauri/target/release/bundle/`.

### Web Build & Deployment

```bash
npm run build:web
```

The output in `dist-web/` expects to live at `/app/`. Serve it as static files on the same domain as the WebDAV share and let the reverse proxy route by path, e.g. with traefik:

```yaml
http:
  routers:
    md-app:
      rule: Host(`dav.example.com`) && PathPrefix(`/app/`)
      service: md-app-static
    webdav:
      rule: Host(`dav.example.com`) && PathPrefix(`/kb/`)
      service: webdav
```

Being same-origin, WebDAV needs no CORS. The web build opens `/kb` on its own origin; set `VITE_WEB_DAV_URL` at build time to use another path. The service worker and *Add to Home Screen* require HTTPS (except on `localhost`).

For local development, `VITE_DEV_DAV_TARGET=http://<webdav-host> npm run dev` proxies `/kb` to that server to mimic the same-origin setup. Design notes: `docs/plans/2026-12-10-mobile-web-design.md`.

### CI/CD Release

Push a version tag to trigger automated builds for all platforms:

```bash
# Update version in package.json and src-tauri/tauri.conf.json
git tag v0.1.0
git push origin v0.1.0
```

GitHub Actions will build and publish installers to GitHub Releases:

| Platform | Architecture | Format              |
| -------- | ------------ | ------------------- |
| Windows  | x64          | `.msi`, `.exe`      |
| Windows  | ARM64        | `.msi`, `.exe`      |
| macOS    | x64          | `.dmg`              |
| macOS    | ARM64        | `.dmg`              |
| Linux    | x64          | `.deb`, `.AppImage` |

## Adding a New Language

1. Add a new locale object in `src/i18n/locales.ts`:

   ```typescript
   export const ja: Locale = {
     untitled: '無題',
     // ... all keys
   };
   export const locales = { en, zh, ja };
   ```

2. Register it in `src/i18n/index.ts`:

   ```typescript
   get availableLanguages() {
     return [
       { code: 'en', label: 'English' },
       { code: 'zh', label: '中文' },
       { code: 'ja', label: '日本語' },
     ];
   }
   ```

3. Add a menu item in `src-tauri/src/lib.rs`:

   ```rust
   .item(&MenuItemBuilder::with_id("lang-ja", "日本語").build(app).unwrap())
   ```

4. Add the event listener in `src/main.ts`:

   ```typescript
   'menu-lang-ja': () => i18n.setLang('ja'),
   ```

## Tech Stack

| Component | Technology                                                |
| --------- | --------------------------------------------------------- |
| Editor    | [Milkdown](https://milkdown.dev/) (ProseMirror)           |
| Code      | [CodeMirror 6](https://codemirror.net/)                   |
| Math      | [MathLive](https://mathlive.io/)                          |
| Diagrams  | [PlantUML](https://plantuml.com/) (server-side) + [Mermaid](https://mermaid.js.org/) |
| Desktop   | [Tauri v2](https://v2.tauri.app/)                         |
| Frontend  | TypeScript + Vite                                         |
| Backend   | Rust                                                      |

## License

MIT
