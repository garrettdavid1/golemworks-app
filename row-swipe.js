// A list row's swipe to the left (Chat's Threads list, README "Overlord chat"): the row follows the finger over the button behind it.
"use strict";

const RowSwipe = (() => {
  const EDGE = 24; // px at each side of the screen that belong to the phone's own back gesture
  const SLOP = 8; // px before a touch is a swipe or a scroll
  const REVEAL = 104; // px the button behind needs
  const GO_SHARE = 0.45; // of the row's width
  const FLICK = 0.6; // px per ms
  const FLICK_MIN = 56; // px

  /** What a touch that has moved this far is: "swipe" (left, clearly sideways), "other" (a scroll, or to the right) or null, too early to say. */
  function kindOf(dx, dy) {
    if (Math.max(Math.abs(dx), Math.abs(dy)) < SLOP) return null;
    return dx < 0 && Math.abs(dx) > Math.abs(dy) * 1.5 ? "swipe" : "other";
  }

  /** Where a swipe ends: "go" (far or fast enough), "open" (the button stays in view, for a tap) or "back". */
  function release({ dx, ms, width }) {
    const left = -dx;
    if (left >= width * GO_SHARE || (left >= FLICK_MIN && ms > 0 && left / ms >= FLICK)) return "go";
    return left >= REVEAL / 2 ? "open" : "back";
  }

  /** Wires list: each row (rowSelector) slides its item (itemSelector). onGo(row) at the end of a full swipe; onEnd() once no row is held, so a redraw that waited can run. Returns busy(): a finger is moving a row; keep(rows): a row about to take the place of one held open is open too. */
  function attach(list, { rowSelector, itemSelector, onGo, onEnd = () => {}, screenWidth = () => innerWidth }) {
    let touch = null;
    let swallow = false; // the tap a swipe ends with opens nothing
    const slide = (item, dx) => (item.style.transform = dx ? `translateX(${dx}px)` : "");
    const shut = (except = null) => {
      for (const row of list.querySelectorAll(`${rowSelector}.open`)) if (row !== except) (row.classList.remove("open"), slide(row.querySelector(itemSelector), 0));
    };

    list.addEventListener("pointerdown", (e) => {
      swallow = false;
      if (touch || e.pointerType === "mouse" || !e.isPrimary) return;
      const item = e.target.closest(itemSelector);
      const row = item?.closest(rowSelector);
      shut(e.target.closest(rowSelector)); // a tap on the button behind an open row leaves it open
      if (!row || e.clientX < EDGE || e.clientX > screenWidth() - EDGE) return;
      touch = { row, item, id: e.pointerId, x: e.clientX, y: e.clientY, at: Date.now(), from: row.classList.contains("open") ? -REVEAL : 0, dx: 0, on: false };
    });
    list.addEventListener("pointermove", (e) => {
      if (!touch || e.pointerId !== touch.id) return;
      const dx = e.clientX - touch.x;
      if (!touch.on) {
        const kind = kindOf(touch.from ? -Math.abs(dx) : dx, e.clientY - touch.y);
        if (kind === "other") touch = null;
        if (kind !== "swipe") return;
        touch.on = true;
        touch.item.setPointerCapture?.(e.pointerId);
        touch.row.classList.add("swiping");
      }
      touch.dx = Math.min(0, touch.from + dx);
      slide(touch.item, touch.dx);
    });
    const end = (e) => {
      if (!touch || e.pointerId !== touch.id) return;
      const { row, item, on, dx, from, at } = touch;
      touch = null;
      if (on) {
        swallow = e.type === "pointerup";
        // Its tap comes right after, or never: a later press is its own.
        setTimeout(() => (swallow = false), 100);
        row.classList.remove("swiping");
        // Taken by the phone (its own gesture, a call): back where it was.
        const outcome = e.type === "pointerup" ? release({ dx, ms: from ? 0 : Date.now() - at, width: item.offsetWidth }) : "back";
        row.classList.toggle("open", outcome === "open");
        slide(item, outcome === "open" ? -REVEAL : 0);
        if (outcome === "go") onGo(row);
      }
      onEnd();
    };
    list.addEventListener("pointerup", end);
    list.addEventListener("pointercancel", end);
    list.addEventListener("click", (e) => {
      const row = e.target.closest(itemSelector)?.closest(rowSelector);
      const isOpen = Boolean(row?.classList.contains("open"));
      if (!row || (!swallow && !isOpen)) return;
      if (isOpen && !swallow) shut(); // a tap on a row held open closes it
      swallow = false;
      e.stopPropagation();
      e.preventDefault();
    }, true);
    const keep = (rows) => {
      const open = list.querySelector(`${rowSelector}.open`);
      const next = open && rows.find((row) => row !== open && row.dataset.seq === open.dataset.seq);
      if (!next) return;
      next.classList.add("open");
      slide(next.querySelector(itemSelector), -REVEAL);
    };
    return { busy: () => Boolean(touch?.on), keep };
  }

  return { kindOf, release, attach, EDGE, REVEAL };
})();

if (typeof module !== "undefined") module.exports = RowSwipe;
