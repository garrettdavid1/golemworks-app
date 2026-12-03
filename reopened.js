// An answer golemd never confirmed that did not land (refused late, or the desktop restarted mid-answer): feed.reopened opens its question again on the phone that sent it, with the words back and why.
"use strict";

const Reopened = (() => {
  /** Applies each reopened answer once: this phone's "answered" mark goes, its held words return to the draft, and the card's error line says why. */
  function apply(reopened, { keyOf, seen, marks, held, drafts, errors }) {
    for (const r of reopened || []) {
      const key = keyOf(r);
      // Once each, so an answer sent again after it stays answered.
      if (seen.has(`${key}@${r.at}`)) continue;
      seen.add(`${key}@${r.at}`);
      if (!marks.has(key)) continue;
      marks.delete(key);
      if (held.has(key) && !drafts.has(key)) drafts.set(key, held.get(key));
      held.delete(key);
      errors.set(key, `Not answered. ${r.error}`);
    }
  }

  return { apply };
})();

if (typeof module !== "undefined") module.exports = Reopened;
