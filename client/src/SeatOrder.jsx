import React, { useLayoutEffect, useRef } from "react";

function moveSeat(players, from, to) {
  const result = [...players];
  const [player] = result.splice(from, 1);
  result.splice(to, 0, player);
  return result;
}

const easing = "cubic-bezier(.2,.78,.24,1)";
const motion = () => !matchMedia("(prefers-reduced-motion: reduce)").matches;

export default function SeatOrder({ players, disabled, onChange }) {
  const list = useRef(null);
  const drag = useRef(null);
  const prior = useRef(null);
  const order = players.map(p => p.id).join(",");

  // Capture layout positions independently of any running transforms so
  // fast successive moves and a late server acknowledgement settle in place.
  useLayoutEffect(() => {
    const rows = [...list.current.children];
    const before = prior.current;
    prior.current = new Map(rows.map(row => [row, row.offsetTop]));
    drag.current = null;
    for (const row of rows) {
      const top = before?.get(row);
      const shift = top == null ? 0 : top - row.offsetTop;
      const offset = new DOMMatrix(getComputedStyle(row).transform === "none" ? undefined : getComputedStyle(row).transform).m42;
      row.getAnimations().forEach(animation => animation.cancel());
      row.style.removeProperty("transform");
      delete row.dataset.dragging;
      if (motion() && Math.abs(shift + offset) > .5) {
        row.animate([{ transform: "translateY(" + (shift + offset) + "px)" }, { transform: "translateY(0)" }],
          { duration: 200, easing });
      }
    }
  }, [order]);

  function grab(event, from) {
    if (!event.isPrimary || event.button !== 0 || drag.current) return;
    const rows = [...list.current.children];
    for (const row of rows) row.getAnimations().forEach(animation => animation.cancel());
    const boxes = rows.map(row => row.getBoundingClientRect());
    prior.current = new Map(rows.map(row => [row, row.offsetTop]));
    drag.current = { id: event.pointerId, from, to: from, y: event.clientY, rows, boxes };
    rows[from].dataset.dragging = "true";
    event.currentTarget.setPointerCapture(event.pointerId);
  }

  function move(event) {
    const session = drag.current;
    if (event.pointerId !== session?.id) return;
    const { boxes, rows, from, y } = session;
    const box = boxes[from];
    const dy = Math.max(boxes[0].top - box.top, Math.min(event.clientY - y, boxes.at(-1).bottom - box.bottom));
    const center = box.top + box.height / 2 + dy;
    const to = boxes.reduce((count, other) => count + Number(center > other.bottom), 0);
    rows[from].style.transform = "translateY(" + dy + "px)";
    if (session.to === to) return;
    session.to = to;
    const step = box.height + boxes[1].top - boxes[0].bottom;
    rows.forEach((row, i) => {
      if (i === from) return;
      const shift = i > from && i <= to ? -step : i < from && i >= to ? step : 0;
      row.style.transform = "translateY(" + shift + "px)";
    });
  }

  function finish(event, commit) {
    const session = drag.current;
    if (event.pointerId !== session?.id) return;
    if (commit) move(event);
    drag.current = null;
    const { rows, from, to, boxes } = session;
    const outside = event.clientX < boxes[0].left - 36 || event.clientX > boxes[0].right + 36;
    delete rows[from].dataset.dragging;
    if (commit && !disabled && !outside && from !== to) {
      const dy = to > from ? boxes[to].bottom - boxes[from].bottom : boxes[to].top - boxes[from].top;
      rows[from].style.transform = "translateY(" + dy + "px)";
      // The online table publishes its new order asynchronously. Leave the
      // preview in place while the server validates the move, then reconcile.
      Promise.resolve(onChange(moveSeat(players, from, to))).finally(() => {
        if (!drag.current) rows.forEach(row => row.style.removeProperty("transform"));
      });
    } else rows.forEach(row => row.style.removeProperty("transform"));
  }

  return <ol ref={list} className="seat-order" aria-label="Seating order">{players.map((player, index) =>
    <li key={player.id} data-order-index={index}>
      <button type="button" className="drag-seat" aria-label={`Drag ${player.name} to reorder`} disabled={disabled}
        onPointerDown={event => grab(event, index)} onPointerMove={move}
        onPointerUp={event => finish(event, true)} onPointerCancel={event => finish(event, false)}
        onLostPointerCapture={event => finish(event, false)}>☰</button>
      <span>{player.name}</span>
      {[-1, 1].map(delta => <button type="button" key={delta} aria-label={`Move ${player.name} ${delta < 0 ? "up" : "down"}`}
        disabled={disabled || index + delta < 0 || index + delta >= players.length}
        onClick={() => onChange(moveSeat(players, index, index + delta))}>{delta < 0 ? "↑" : "↓"}</button>)}
    </li>)}</ol>;
}
