import { defaultHandlers } from 'mdast-util-to-markdown';
import type { Attention, Handle, Handlers } from 'mdast-util-to-markdown';

type AttentionHandle = Handle & { attention?: Attention; peek?: Handle };

/**
 * Keep the emphasis marker the author wrote. mdast-util-to-markdown picks the
 * marker from a serializer-wide option, so without this `_x_` comes back as
 * `*x*` on every save. Milkdown records the original marker on the mdast node.
 *
 * Only the preference order changes: when the preferred marker cannot form
 * (`_` inside a word), upstream still falls back to the other one.
 */
function preferNodeMarker(handler: AttentionHandle): AttentionHandle {
  const upstream = handler.attention;
  if (!upstream) return handler;
  const wrapped: AttentionHandle = (node, parent, state, info) => handler(node, parent, state, info);
  wrapped.attention = (node, state) => {
    const info = upstream(node, state);
    const marker = (node as { marker?: unknown }).marker;
    if (typeof marker !== 'string' || !info.markers.includes(marker)) return info;
    return { ...info, markers: [marker, ...info.markers.filter((m) => m !== marker)] };
  };
  wrapped.peek = handler.peek;
  return wrapped;
}

export const attentionHandlers: Partial<Handlers> = {
  strong: preferNodeMarker(defaultHandlers.strong),
  emphasis: preferNodeMarker(defaultHandlers.emphasis),
};
