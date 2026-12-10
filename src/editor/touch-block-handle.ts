// On a touch screen the block handle (the `+` and the six dots) follows the
// last tap, because a tap is the only "pointer move" there is — so it is
// hidden (see `@media (pointer: coarse)` in global.css) and shown for the
// block under the finger only after a long press.

const LONG_PRESS_MS = 500;
const MOVE_TOLERANCE = 10;
const ARMED_CLASS = 'block-handle-armed';

export function installTouchBlockHandle(root: HTMLElement): () => void {
  let timer: ReturnType<typeof setTimeout> | null = null;
  let start: { x: number; y: number } | null = null;

  const cancel = () => {
    if (timer) clearTimeout(timer);
    timer = null;
    start = null;
  };

  const onTouchStart = (event: TouchEvent) => {
    cancel();
    const target = event.target instanceof Element ? event.target : null;
    if (target?.closest('.milkdown-block-handle')) return;
    root.classList.remove(ARMED_CLASS);
    const editable = target?.closest('.ProseMirror[contenteditable="true"]');
    if (!editable || event.touches.length !== 1) return;
    const touch = event.touches[0];
    start = { x: touch.clientX, y: touch.clientY };
    timer = setTimeout(() => {
      if (!start) return;
      root.classList.add(ARMED_CLASS);
      // The block plugin places the handle from pointer moves over the editor.
      editable.dispatchEvent(new PointerEvent('pointermove', {
        bubbles: true,
        clientX: start.x,
        clientY: start.y,
        pointerType: 'touch',
      }));
      cancel();
    }, LONG_PRESS_MS);
  };

  const onTouchMove = (event: TouchEvent) => {
    if (!start) return;
    const touch = event.touches[0];
    if (Math.hypot(touch.clientX - start.x, touch.clientY - start.y) > MOVE_TOLERANCE) cancel();
  };

  root.addEventListener('touchstart', onTouchStart, { passive: true });
  root.addEventListener('touchmove', onTouchMove, { passive: true });
  root.addEventListener('touchend', cancel);
  root.addEventListener('touchcancel', cancel);
  return () => {
    cancel();
    root.removeEventListener('touchstart', onTouchStart);
    root.removeEventListener('touchmove', onTouchMove);
    root.removeEventListener('touchend', cancel);
    root.removeEventListener('touchcancel', cancel);
  };
}
