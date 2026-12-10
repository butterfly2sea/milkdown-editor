// On the web, document navigation also lives in the browser's own history, so
// the back gesture (an edge swipe on iOS, the Android back button) steps back
// through documents instead of leaving the app.

import type { DocHistory } from './doc-history';

interface Navigation {
  back: () => Promise<void>;
  forward: () => Promise<void>;
}

export interface BrowserHistoryMirror {
  /** What the in-app back/forward buttons call, so both share one stack. */
  go(direction: 'back' | 'forward'): void;
  dispose(): void;
}

export function mirrorToBrowserHistory(docHistory: DocHistory, nav: Navigation): BrowserHistoryMirror {
  let index = 0;
  history.replaceState({ docIndex: index }, '');

  docHistory.onPush = () => {
    index += 1;
    history.pushState({ docIndex: index }, '');
  };

  const onPopState = (event: PopStateEvent) => {
    const target = (event.state as { docIndex?: unknown } | null)?.docIndex;
    if (typeof target !== 'number') return;
    const direction = target < index ? 'back' : target > index ? 'forward' : null;
    index = target;
    if (direction === 'back') void nav.back();
    else if (direction === 'forward') void nav.forward();
  };
  window.addEventListener('popstate', onPopState);

  return {
    go(direction) {
      if (direction === 'back') history.back();
      else history.forward();
    },
    dispose() {
      window.removeEventListener('popstate', onPopState);
      docHistory.onPush = undefined;
    },
  };
}
