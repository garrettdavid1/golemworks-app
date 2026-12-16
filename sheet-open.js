// A tap on a golem's card always shows something (G-1408): the sheet opens at once while its chat loads, a slow load says why, and a load never draws over a sheet that took its place.
"use strict";

const SheetOpen = (() => {
  // Past this with no answer, the opening sheet says why and offers Retry.
  const SLOW_MS = 6000;

  /** Why the chat has not opened yet, from what this phone knows: the phone offline, the computer offline or just dropped, or the hub slow. */
  function slowLine({ phoneOnline = true, online = true, away = false, workshop = "" } = {}) {
    const computer = workshop || "your computer";
    if (phoneOnline === false) return "This phone is offline, so the chat can't load. It opens when the phone is back online.";
    if (online === false && away) return `${computer} just dropped off and is reconnecting. The chat opens when the hub answers.`;
    if (online === false) return `${computer} is offline. The chat still loads what the hub kept; the hub is slow to answer.`;
    return "The hub is slow to answer. Still trying.";
  }

  /** The golem sheet's opens (app.js openGolem): which golem it shows or is loading, and the slow timer of its opening sheet. */
  function create({ setTimer = setTimeout, clearTimer = clearTimeout, slowMs = SLOW_MS } = {}) {
    let seq = 0;
    let open = null; // { seq, ref }: the newest open
    let timer = 0;
    const current = (token, ref) => Boolean(open && (open.seq === token || open.ref === ref));
    return {
      /** One load of a golem's sheet, after showOpening() when opening: its data, or null once closed, replaced or overtaken by another golem's open. */
      async open(ref, { opening = false, showOpening = () => {}, load }) {
        if (opening) showOpening();
        const token = ++seq;
        open = { seq: token, ref };
        const data = await load();
        if (!current(token, ref)) return null;
        clearTimer(timer);
        return data;
      },
      /** A golem's sheet drawn now from data in hand: it is the newest open, so a load for another golem on its way never draws over it. */
      drawn(ref) {
        open = { seq: ++seq, ref };
        clearTimer(timer);
      },
      /** The opening sheet is up: onSlow runs after slowMs unless its open draws or the sheet is closed or replaced first. */
      waitSlow(onSlow) {
        clearTimer(timer);
        timer = setTimer(onSlow, slowMs);
      },
      /** The sheet closed, or another kind of sheet took its place: no load on its way draws. */
      cancel() {
        open = null;
        clearTimer(timer);
      },
    };
  }

  return { SLOW_MS, slowLine, create };
})();

if (typeof module !== "undefined") module.exports = SheetOpen;
