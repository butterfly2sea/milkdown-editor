// Marks table wrappers that scroll sideways (`data-hscroll`), so CSS can give
// the scrollbar room and — by changing an attribute — make WebKit lay out what
// follows. Without that, a scrollbar appearing after the table settles its
// width is drawn over the next block until something else forces a layout.

import { Plugin, PluginKey } from '@milkdown/kit/prose/state';

export function createTableOverflowPlugin(): Plugin {
  return new Plugin({
    key: new PluginKey('tableOverflow'),
    view: (view) => {
      const observed = new WeakSet<Element>();
      const mark = (wrapper: HTMLElement) => {
        const overflowing = String(wrapper.scrollWidth > wrapper.clientWidth + 1);
        if (wrapper.dataset.hscroll !== overflowing) wrapper.dataset.hscroll = overflowing;
      };
      const resize = new ResizeObserver((entries) => {
        for (const entry of entries) {
          const wrapper = entry.target.closest<HTMLElement>('.table-wrapper');
          if (wrapper) mark(wrapper);
        }
      });
      const scan = () => {
        view.dom.querySelectorAll<HTMLElement>('.milkdown-table-block .table-wrapper').forEach((wrapper) => {
          if (observed.has(wrapper)) return;
          observed.add(wrapper);
          // The wrapper changes size with the window, the table with its
          // content; either can start or stop the overflow.
          resize.observe(wrapper);
          const table = wrapper.querySelector('table');
          if (table) resize.observe(table);
          mark(wrapper);
        });
      };
      scan();
      return {
        update: scan,
        destroy: () => resize.disconnect(),
      };
    },
  });
}
