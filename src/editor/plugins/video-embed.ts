// `![](../raw/talk.mp4)` plays inline, and timestamps in the text — `12:34`,
// `[01:02:03]` — seek the video when clicked, for reviewing a recording
// against its transcript. Remote videos stream through the `mdav` proxy, which
// forwards Range requests, so seeking never downloads the whole file.

import { Plugin, PluginKey, type EditorState } from '@milkdown/kit/prose/state';
import { Decoration, DecorationSet } from '@milkdown/kit/prose/view';
import { toDisplayUrl } from '../image-localize';

const VIDEO_EXT = /\.(mp4|m4v|webm|mov|ogv|mkv)(?:[?#].*)?$/i;
const TIMESTAMP = /(?<![\d:])(?:(\d{1,2}):)?([0-5]?\d):([0-5]\d)(?![\d:])/g;

export function timestampSeconds(text: string): number | null {
  const m = /^(?:(\d{1,2}):)?([0-5]?\d):([0-5]\d)$/.exec(text.replace(/^\[|\]$/g, ''));
  if (!m) return null;
  return Number(m[1] ?? 0) * 3600 + Number(m[2]) * 60 + Number(m[3]);
}

function videoElement(url: string): HTMLElement {
  const wrap = document.createElement('div');
  wrap.className = 'md-video';
  wrap.contentEditable = 'false';
  const video = document.createElement('video');
  video.controls = true;
  video.preload = 'metadata';
  video.src = url;
  wrap.appendChild(video);
  return wrap;
}

function build(state: EditorState, getPath: () => string | null): DecorationSet {
  const decorations: Decoration[] = [];
  let hasVideo = false;
  const docPath = getPath();
  state.doc.descendants((node, pos) => {
    const src = node.attrs?.src;
    if (typeof src !== 'string' || !/image/i.test(node.type.name) || !VIDEO_EXT.test(src)) return;
    hasVideo = true;
    const url = toDisplayUrl(src, docPath);
    decorations.push(Decoration.node(pos, pos + node.nodeSize, { class: 'md-video-source' }));
    decorations.push(Decoration.widget(pos + node.nodeSize, () => videoElement(url), { key: `video:${url}`, side: 1 }));
  });
  if (hasVideo) {
    state.doc.descendants((node, pos) => {
      if (!node.isText || !node.text) return;
      if (node.marks.some((m) => m.type.name === 'inlineCode' || m.type.name === 'code_inline')) return;
      for (const m of node.text.matchAll(TIMESTAMP)) {
        const from = pos + (m.index ?? 0);
        decorations.push(Decoration.inline(from, from + m[0].length, { class: 'video-timestamp', 'data-time': m[0] }));
      }
    });
  }
  return DecorationSet.create(state.doc, decorations);
}

const key = new PluginKey<DecorationSet>('videoEmbed');

export function createVideoPlugin(getPath: () => string | null): Plugin<DecorationSet> {
  return new Plugin<DecorationSet>({
    key,
    state: {
      init: (_, state) => build(state, getPath),
      apply: (tr, old, _prev, state) => (tr.docChanged ? build(state, getPath) : old),
    },
    props: {
      decorations: (state) => key.getState(state),
      handleDOMEvents: {
        mousedown: (view, event) => {
          const target = event.target instanceof Element ? event.target.closest<HTMLElement>('.video-timestamp') : null;
          if (!target || event.button !== 0) return false;
          const seconds = timestampSeconds(target.dataset.time ?? '');
          if (seconds === null) return false;
          // The recording this transcript belongs to: the closest one above
          // the timestamp, or the first in the document.
          const videos = [...view.dom.querySelectorAll<HTMLVideoElement>('.md-video video')];
          const above = videos.filter((v) => v.compareDocumentPosition(target) & Node.DOCUMENT_POSITION_FOLLOWING);
          const video = above[above.length - 1] ?? videos[0];
          if (!video) return false;
          event.preventDefault();
          video.currentTime = seconds;
          void video.play().catch(() => undefined);
          video.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
          return true;
        },
      },
    },
  });
}
