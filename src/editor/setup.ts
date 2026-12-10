import { Crepe, CrepeFeature } from '@milkdown/crepe';
import { listener, listenerCtx } from '@milkdown/plugin-listener';
import { editorViewCtx, parserCtx, remarkCtx } from '@milkdown/kit/core';
import { blockConfig } from '@milkdown/kit/plugin/block';
import type { Ctx } from '@milkdown/kit/ctx';
import type { RemarkParser } from '@milkdown/kit/transformer';
import { undo as pmUndo, redo as pmRedo } from 'prosemirror-history';
import { TextSelection } from 'prosemirror-state';
import { Slice } from 'prosemirror-model';
import { mathPlugins } from './plugins/math-plugin';
import { preloadMathLive } from './plugins/math-node-view';
import { buildMathMenu } from './plugins/math-insert';
import { plantumlPlugins } from './plugins/plantuml-plugin';
import { mermaidPlugins } from './plugins/mermaid-plugin';
import { highlightPlugins } from './plugins/highlight-plugin';
import { markdownRepairPlugins, remarkPreserveEmptyLine } from './plugins/markdown-repairs';
import { insertHrInputRule, remarkPreserveEmptyLinePlugin as upstreamPreserveEmptyLine } from '@milkdown/kit/preset/commonmark';
import { anchoredInputRules, unanchoredUpstreamRules } from './plugins/anchored-input-rules';
import { createSearchPlugin } from './search';
import { createFrontmatterCard, splitFrontmatter, composeFrontmatter } from './frontmatter';
import { clipboardToolbarConfig, createClipboardContextMenuPlugin } from './toolbar-clipboard';
import { buildImageBlockConfig, createImagePasteDropPlugin } from './image-localize';
import { formatShortcutPlugin } from './format-shortcuts';
import { imageBlockAltSchema } from './plugins/image-block-alt';
import { configureMarkdownStringify, installMarkdownNormalizer } from './markdown-format';
import { preserveSourceBlocks } from './source-preserve';
import { codeBlockMultiCursorExtensions } from './cm-multi-cursor';
import { codeBlockSearchOverride } from './code-block-keymap';
import { createMultiCursorPlugin } from './plugins/multi-cursor';
import { createLinkClickPlugin } from './plugins/link-click';
import { createLinkCompletionPlugin } from './link-completion';
import { createVideoPlugin } from './plugins/video-embed';
import { createPasteUrlTitlePlugin } from './plugins/paste-url-title';
import { createTableOverflowPlugin } from './plugins/table-overflow';
import type { ImageStorageMode } from './image-storage';
import { markCodeBlockCopied, trackCodeBlockCopyClicks } from './code-block-copy';

export interface EditorInstance {
  crepe: Crepe;
  getMarkdown: () => string;
  /** `addToHistory` turns the replacement into an ordinary undoable step, for
   *  callers that are handing back an edited version of the *same* document
   *  (source mode) rather than loading a different one. */
  setMarkdown: (md: string, options?: { addToHistory?: boolean }) => void;
  /** `generated` with every block that still means what it did in `original`
   *  restored to the text `original` spells it with. See
   *  {@link preserveSourceBlocks}. */
  preserveSource: (original: string, generated: string) => string;
  /** The document and its frontmatter card together. */
  setReadonly: (readonly: boolean) => void;
  destroy: () => Promise<void>;
}

export type ChangeCallback = (markdown: string) => void;

/**
 * Keep the block handle (the `+` and the six dots) pinned to the start of the
 * line.
 *
 * `selectRootNodeByDom` resolves the node under the pointer and only walks up
 * to its block parent when `filterNodes` rejects it. Crepe's own filter uses
 * `findParent`, which inspects *ancestors* only — so when the probe lands on an
 * inline atom such as `math_inline` the filter accepts it and the handle
 * anchors mid-line. Rejecting inline nodes outright sends the lookup back up to
 * the real block. Applied after `crepe.create()` on purpose: the plugin reads
 * this ctx value fresh on every mousemove, so a later override still wins.
 */
function fixBlockHandleAnchor(ctx: Ctx): void {
  ctx.set(blockConfig.key, {
    filterNodes: (pos, node) => {
      for (let depth = pos.depth; depth > 0; depth--) {
        const name = pos.node(depth).type.name;
        if (name === 'table' || name === 'blockquote') return false;
      }
      if (node?.isInline || node?.isText) return false;
      return true;
    },
  });
}

export async function createEditor(
  root: HTMLElement,
  defaultValue: string,
  onChange?: ChangeCallback,
  getCurrentFilePath: () => string | null = () => null,
  getImageStorageMode: () => ImageStorageMode = () => 'local',
  onUrlUploadRequired: () => void = () => undefined,
): Promise<EditorInstance> {
  trackCodeBlockCopyClicks();
  const frontmatter = createFrontmatterCard();
  const { yaml: initYaml, body: initBody } = splitFrontmatter(defaultValue);
  frontmatter.setYaml(initYaml);

  const crepe = new Crepe({
    root,
    defaultValue: initBody,
    features: {
      [CrepeFeature.Latex]: false,
    },
    featureConfigs: {
      [CrepeFeature.Toolbar]: clipboardToolbarConfig,
      [CrepeFeature.BlockEdit]: { buildMenu: buildMathMenu },
      [CrepeFeature.ImageBlock]: buildImageBlockConfig(
        getCurrentFilePath,
        getImageStorageMode,
        onUrlUploadRequired,
      ),
      [CrepeFeature.CodeMirror]: {
        extensions: [...codeBlockMultiCursorExtensions, codeBlockSearchOverride],
        // The button gives no feedback of its own, so a successful copy used to
        // look exactly like the broken one.
        onCopy: markCodeBlockCopied,
      },
    },
  });

  const compose = () => composeFrontmatter(frontmatter.getYaml(), crepe.getMarkdown());

  crepe.editor
    .config(configureMarkdownStringify)
    .config((ctx) => {
      ctx.get(listenerCtx).markdownUpdated(() => {
        onChange?.(compose());
      });
    })
    .use(listener);

  // Add custom plugins
  for (const plugin of [...mathPlugins, ...plantumlPlugins, ...mermaidPlugins, ...highlightPlugins]) {
    crepe.editor.use(plugin);
  }
  await crepe.editor.remove(unanchoredUpstreamRules);
  await crepe.editor.remove([upstreamPreserveEmptyLine, insertHrInputRule].flat());
  crepe.editor.use(remarkPreserveEmptyLine);
  crepe.editor.use(markdownRepairPlugins);
  crepe.editor.use(anchoredInputRules);
  crepe.editor.use(formatShortcutPlugin);
  // After Crepe's own features, so this replaces its `image-block` schema.
  crepe.editor.use(imageBlockAltSchema);

  // Register search decoration plugin via Milkdown's prose plugin wrapper
  const { $prose } = await import('@milkdown/kit/utils');
  crepe.editor.use($prose(() => createSearchPlugin()));
  crepe.editor.use($prose(() => createClipboardContextMenuPlugin()));
  crepe.editor.use($prose(() => createLinkClickPlugin()));
  crepe.editor.use($prose(() => createLinkCompletionPlugin()));
  crepe.editor.use($prose(() => createVideoPlugin(getCurrentFilePath)));
  crepe.editor.use($prose(() => createPasteUrlTitlePlugin()));
  crepe.editor.use($prose(() => createTableOverflowPlugin()));
  crepe.editor.use($prose(() => createImagePasteDropPlugin(
    getCurrentFilePath,
    getImageStorageMode,
    onUrlUploadRequired,
  )));
  // Registered last on purpose: its Backspace/Delete handling must only run
  // after the preset keymaps have declined the key.
  crepe.editor.use($prose(() => createMultiCursorPlugin()));

  await crepe.create();
  crepe.editor.action(installMarkdownNormalizer);
  crepe.editor.action(fixBlockHandleAnchor);
  // Warm the MathLive chunk up front: a formula node view can only grab the
  // caret synchronously once the constructor is in memory, and otherwise the
  // keystroke right after `$x$` types over the formula it just created.
  void preloadMathLive();
  frontmatter.mount(root);
  frontmatter.onChange(() => onChange?.(compose()));

  const getMarkdown = (): string => compose();

  // The editor's own remark instance, so the comparison uses exactly the
  // grammar and stringify options the document was serialized with.
  const preserveSource = (original: string, generated: string): string => {
    let remark: RemarkParser | null = null;
    crepe.editor.action((ctx) => {
      remark = ctx.get(remarkCtx);
    });
    if (!remark) return generated;
    const processor = remark as RemarkParser;
    return preserveSourceBlocks(original, generated, {
      parse: (md) => processor.parse(md) as never,
      stringify: (tree) => processor.stringify(tree as never),
    });
  };

  const setMarkdown = (md: string, options?: { addToHistory?: boolean }): void => {
    const { yaml, body } = splitFrontmatter(md);
    frontmatter.setYaml(yaml);
    crepe.editor.action((ctx) => {
      const view = ctx.get(editorViewCtx);
      const parser = ctx.get(parserCtx);
      const doc = parser(body);
      if (!doc) return;
      const tr = view.state.tr.replace(
        0, view.state.doc.content.size,
        new Slice(doc.content, 0, 0)
      );
      // Loading a different document is not an edit. Coming back from source
      // mode is: recording it keeps the undo stack a single consistent
      // timeline, so Ctrl+Z steps back over the source-mode edits and then on
      // into whatever was typed here before the switch.
      if (!options?.addToHistory) tr.setMeta('addToHistory', false);
      view.dispatch(tr);
    });
  };

  const destroy = async (): Promise<void> => {
    frontmatter.destroy();
    await crepe.destroy();
  };

  const setReadonly = (readonly: boolean): void => {
    crepe.setReadonly(readonly);
    frontmatter.setReadonly(readonly);
  };

  return { crepe, getMarkdown, setMarkdown, preserveSource, setReadonly, destroy };
}

export interface TocEntry {
  level: number;
  text: string;
  pos: number;
}

export function editorUndo(crepe: Crepe): boolean {
  let result = false;
  try {
    crepe.editor.action((ctx) => {
      const view = ctx.get(editorViewCtx);
      result = pmUndo(view.state, view.dispatch);
    });
  } catch { /* editor not ready */ }
  return result;
}

export function editorRedo(crepe: Crepe): boolean {
  let result = false;
  try {
    crepe.editor.action((ctx) => {
      const view = ctx.get(editorViewCtx);
      result = pmRedo(view.state, view.dispatch);
    });
  } catch { /* editor not ready */ }
  return result;
}

export function getHeadings(crepe: Crepe): TocEntry[] {
  const entries: TocEntry[] = [];
  try {
    crepe.editor.action((ctx) => {
      const view = ctx.get(editorViewCtx);
      view.state.doc.descendants((node, pos) => {
        if (node.type.name === 'heading') {
          entries.push({
            level: node.attrs.level ?? 1,
            text: node.textContent,
            pos,
          });
        }
      });
    });
  } catch { /* editor not ready */ }
  return entries;
}

export function scrollToPos(crepe: Crepe, pos: number): void {
  try {
    crepe.editor.action((ctx) => {
      const view = ctx.get(editorViewCtx);
      const targetPos = Math.min(pos + 1, view.state.doc.content.size);
      const tr = view.state.tr.setSelection(TextSelection.near(view.state.doc.resolve(targetPos)));
      view.dispatch(tr.scrollIntoView());
      view.focus();
      // Also scroll the outer container
      setTimeout(() => {
        const domNode = view.domAtPos(targetPos);
        const el = domNode.node instanceof HTMLElement ? domNode.node : domNode.node.parentElement;
        el?.scrollIntoView({ block: 'center', behavior: 'smooth' });
      }, 50);
    });
  } catch { /* editor not ready */ }
}

export function getCursorInfo(crepe: Crepe): { line: number; col: number } {
  let line = 1;
  let col = 1;
  try {
    crepe.editor.action((ctx) => {
      const view = ctx.get(editorViewCtx);
      const { from } = view.state.selection;
      const doc = view.state.doc;
      const resolved = doc.resolve(from);
      line = resolved.depth > 0 ? resolved.index(0) + 1 : 1;
      // Calculate column as offset within the current text block
      const parentOffset = from - resolved.start(resolved.depth);
      col = parentOffset + 1;
    });
  } catch {
    // Editor not ready yet
  }
  return { line, col };
}
