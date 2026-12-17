// A tap that waits on the hub (thread #7535): its button says it is working at once, the card or row it acts on takes no more taps until it ends, a failure says why and gives the controls back, and nothing stays locked past MAX_MS.
"use strict";

const Busy = (() => {
  const MAX_MS = 60000; // the hub answered in up to 61 s on 2026-12-16; past this the controls come back, and the request is not cancelled (it may still land)
  const STILL = "Still waiting on Golemworks. It may still finish: check before trying again.";
  // What a tap locks: the nearest of these around its button (a row, a card, the sign-in card, the open sheet, a settings panel).
  const AREA = "[data-busy-area], li, .card, .signin, #sheet, .panel";

  /** doc: the page's document; toast(text, error): how a failure or the ceiling is said where no card can say it. */
  function create({ doc, toast, maxMs = MAX_MS }) {
    const running = new Map(); // key -> { label, token }: taps still waiting, by the key their button carries (data-busy-key), so a redraw keeps them
    const held = new Set(); // areas a step locks by hand (the sign-in card while it waits on the hub)
    let auto = 0;
    let pill = null;

    /** Draw the running taps onto whatever the page shows now: buttons busy with their working words, their areas locked, a pill for a tap whose button is gone. */
    function apply() {
      const areas = new Set(held);
      const shown = new Set();
      for (const button of doc.querySelectorAll("[data-busy-key]")) {
        const tap = running.get(button.getAttribute("data-busy-key"));
        if (tap) {
          shown.add(button.getAttribute("data-busy-key"));
          if (!button.hasAttribute("data-busy")) {
            for (const [k, v] of [["data-busy", ""], ["aria-busy", "true"], ["aria-disabled", "true"]]) button.setAttribute(k, v);
            if (tap.label && button.tagName !== "INPUT") {
              button.setAttribute("data-idle-label", button.textContent);
              button.textContent = tap.label;
            }
          }
          const area = button.closest(AREA);
          if (area) areas.add(area);
        } else if (button.hasAttribute("data-busy")) {
          for (const k of ["data-busy", "aria-busy", "aria-disabled"]) button.removeAttribute(k);
          if (button.hasAttribute("data-idle-label")) {
            button.textContent = button.getAttribute("data-idle-label");
            button.removeAttribute("data-idle-label");
          }
        }
      }
      for (const area of doc.querySelectorAll("[data-locked]")) {
        if (areas.has(area)) continue;
        area.removeAttribute("data-locked");
        area.removeAttribute("aria-busy");
      }
      for (const area of areas) {
        area.setAttribute("data-locked", "");
        area.setAttribute("aria-busy", "true");
      }
      // A confirm sheet that closed before its call ends took its button with it: the bottom of the screen says it is still working.
      const gone = [...running.entries()].filter(([key]) => !shown.has(key)).map(([, tap]) => tap.label).filter(Boolean);
      if (gone.length && !pill) {
        pill = doc.createElement("div");
        pill.className = "busy-pill";
        pill.setAttribute("role", "status");
        doc.body.append(pill);
      }
      if (pill) {
        pill.hidden = !gone.length;
        pill.textContent = gone.join(" · ");
      }
    }

    /** The click listener for a busy button. key: the same for the same action across redraws (a revoke's workshop id); label: the working words ("Revoking…"). */
    function wrap(button, onclick, { key = null, label = null } = {}) {
      const mine = key || `tap-${++auto}`;
      button.setAttribute("data-busy-key", mine);
      return (event) => {
        if (running.has(mine) || button.closest?.("[data-locked]")) return;
        const out = onclick(event);
        if (!out || typeof out.then !== "function") return out;
        const token = {};
        running.set(mine, { label, token });
        apply();
        const end = (timedOut) => {
          if (running.get(mine)?.token !== token) return false;
          clearTimeout(timer);
          running.delete(mine);
          apply();
          if (timedOut) toast(STILL, true);
          return true;
        };
        const timer = setTimeout(() => end(true), maxMs);
        return out.then(
          () => void end(false),
          (error) => {
            end(false);
            // A handler that did not say why it failed: the controls are back, so say it here.
            toast(error?.message || String(error), true);
          },
        );
      };
    }

    /** Lock an area while a step waits (the sign-in card's hub calls); the returned function unlocks it. Unlocks by itself at the ceiling. */
    function hold(area) {
      if (!area) return () => {};
      held.add(area);
      apply();
      let open = true;
      const release = (timedOut = false) => {
        if (!open) return;
        open = false;
        clearTimeout(timer);
        held.delete(area);
        apply();
        if (timedOut) toast(STILL, true);
      };
      const timer = setTimeout(() => release(true), maxMs);
      return () => release(false);
    }

    // A tap or Enter inside a locked area does nothing: no second revoke, no other button on the same card.
    for (const type of ["click", "submit"]) {
      doc.addEventListener(
        type,
        (event) => {
          if (!event.target?.closest?.("[data-locked]")) return;
          event.preventDefault();
          event.stopImmediatePropagation();
        },
        true,
      );
    }

    // Screens redraw while a tap waits (the feed reloads every few seconds): the new buttons and cards are marked again before they paint.
    if (typeof MutationObserver !== "undefined" && doc.body) {
      const watch = new MutationObserver(() => {
        if (!running.size && !held.size && !doc.querySelector("[data-locked]")) return;
        apply();
        watch.takeRecords(); // apply's own changes need no second pass
      });
      watch.observe(doc.body, { childList: true, subtree: true });
    }

    return { wrap, hold, apply, running: (key) => running.has(key) };
  }

  return { create, MAX_MS, STILL, AREA };
})();

if (typeof module !== "undefined") module.exports = Busy;
