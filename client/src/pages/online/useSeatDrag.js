import { useLayoutEffect, useRef } from "react";

// Pointer capture handles touch, pen and mouse. Hit-test the underlying
// target even while the page or the table dialog scrolls under the finger.
export default function useSeatDrag(signature, drop, select) {
  const board = useRef(null);
  const drag = useRef(null);
  const positions = useRef(new Map());
  const ignoreClick = useRef(0);

  function clear() {
    const gesture = drag.current;
    if (!gesture) return;
    drag.current = null;
    cancelAnimationFrame(gesture.frame);
    gesture.label?.remove();
    gesture.source.removeAttribute("data-moving");
    gesture.over?.removeAttribute("data-over");
    if (gesture.handle.hasPointerCapture(gesture.pointer)) gesture.handle.releasePointerCapture(gesture.pointer);
  }

  useLayoutEffect(() => {
    const root = board.current;
    function measure(animate = false) {
      const before = positions.current;
      positions.current = new Map();
      if (!root.offsetWidth) return;
      for (const tile of root.querySelectorAll("[data-person]")) {
        const position = { x: tile.offsetLeft, y: tile.offsetTop };
        positions.current.set(tile.dataset.person, position);
        const prior = before.get(tile.dataset.person);
        if (animate && prior && (prior.x !== position.x || prior.y !== position.y)) {
          tile.getAnimations().forEach(a => a.cancel());
          tile.animate([{ translate: (prior.x - position.x) + "px " + (prior.y - position.y) + "px" },
            { translate: "0 0" }], { duration: 200, easing: "cubic-bezier(.2,.8,.24,1)" });
        }
      }
    }
    measure(!matchMedia("(prefers-reduced-motion: reduce)").matches);
    // A disclosure can open long after mounting, or reflow on rotation.
    const observer = new ResizeObserver(() => measure());
    observer.observe(root);
    const dialog = root.closest("dialog");
    window.addEventListener("resize", clear);
    dialog?.addEventListener("close", clear);
    return () => {
      clear();
      observer.disconnect();
      window.removeEventListener("resize", clear);
      dialog?.removeEventListener("close", clear);
    };
  }, [signature]);

  function paint() {
    const state = drag.current;
    if (!state?.label) return;
    const { x, y, label, scroll, dialog } = state;
    label.style.transform = `translate3d(${Math.max(4, Math.min(x - 56, innerWidth - 128))}px,${Math.max(4, y - 56)}px,0)`;
    const box = dialog?.getBoundingClientRect();
    const bottom = (box?.bottom ?? innerHeight) - 30;
    const top = (box ? box.top + 72 : 0) + 30;
    const step = y < top ? -7 : y > bottom ? 7 : 0;
    const last = scroll.scrollTop;
    if (step) scroll.scrollTop += step;
    const tile = document.elementFromPoint(x, y)?.closest("[data-drop]");
    const over = tile && board.current.contains(tile) && state.targets.has(tile.dataset.drop) ? tile : null;
    if (state.over !== over) {
      state.over?.removeAttribute("data-over");
      state.over = over;
      over?.setAttribute("data-over", "");
    }
    state.frame = scroll.scrollTop === last ? 0 : requestAnimationFrame(paint);
  }

  function handle(person, targets) {
    return {
      onPointerDown(event) {
        if (!event.isPrimary || event.button !== 0 || drag.current) return;
        const handle = event.currentTarget;
        const dialog = handle.closest("dialog");
        ignoreClick.current = 0;
        drag.current = { pointer: event.pointerId, handle, source: handle.closest("[data-person]"),
          targets: new Set(targets), startX: event.clientX, startY: event.clientY, frame: 0,
          dialog, scroll: dialog ?? handle.closest(":fullscreen") ?? document.scrollingElement };
        handle.setPointerCapture(event.pointerId);
      },
      onPointerMove(event) {
        const state = drag.current;
        if (state?.pointer !== event.pointerId) return;
        state.x = event.clientX;
        state.y = event.clientY;
        if (!state.label) {
          if (Math.hypot(state.x - state.startX, state.y - state.startY) < 6) return;
          state.label = document.createElement("div");
          state.label.className = "seat-float";
          state.label.textContent = person.name;
          state.label.setAttribute("aria-hidden", "true");
          (state.dialog ?? board.current.closest(".table-room")).append(state.label);
          state.source.setAttribute("data-moving", "");
        }
        if (!state.frame) state.frame = requestAnimationFrame(paint);
      },
      onPointerUp(event) {
        const state = drag.current;
        if (state?.pointer !== event.pointerId) return;
        if (!state.label) return clear();
        ignoreClick.current = performance.now() + 450;
        const target = document.elementFromPoint(event.clientX, event.clientY)?.closest("[data-drop]");
        const valid = target && board.current.contains(target) && state.targets.has(target.dataset.drop);
        clear();
        if (valid) drop(person, target.dataset.drop);
      },
      onPointerCancel: clear,
      onLostPointerCapture: clear,
      onClick(event) {
        if (!event.detail || performance.now() >= ignoreClick.current) select(person);
      },
    };
  }

  return { board, handle };
}
