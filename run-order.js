// The run order's buckets, and Waiting on you's cards in that order (README "Waiting on you"), sorted the same by the hub (src/waiting.js) and, for sealed workshops, by the phone (public/sealed.js).
(function (root, factory) {
  if (typeof module === "object" && module.exports) module.exports = factory();
  else root.RunOrder = factory();
})(typeof self !== "undefined" ? self : this, () => {
  const TASK_KINDS = new Set(["proposed", "task", "followup"]);
  const BUCKETS = ["urgent", "normal", "background"];
  const NORMAL = BUCKETS.indexOf("normal");
  const BUCKET_OF_PRIORITY = { urgent: 0, high: 0, normal: 1, low: 2 };
  const LAST = Number.MAX_SAFE_INTEGER;

  /** A workshop's cards, its overlord's own marked: like a pause, they hold every golem there, and golemd gives them no bucket. */
  function ofWorkshop(items, golems) {
    const overlords = new Set(golems.filter((g) => g?.type === "overlord").map((g) => g.id));
    return items.map((item) => (item.paneId && overlords.has(item.paneId) ? { ...item, ofOverlord: true } : item));
  }

  /** Where a card goes: what holds a whole workshop first, then golems' cards by bucket and place, a post for no golem on it at the end of its own priority's bucket, then tasks. */
  function runKey(item) {
    if (TASK_KINDS.has(item.kind)) return [1, 0, 0, 0];
    if (item.standing) return [0, 1, 0, 0];
    if (BUCKETS.includes(item.bucket)) return [0, 1, BUCKETS.indexOf(item.bucket), item.runPlace || LAST];
    if (item.postId) return [0, 1, BUCKET_OF_PRIORITY[item.priority] ?? NORMAL, LAST];
    // A golem's card with no bucket comes from an older golemd, beside a workshop that says its run order.
    const ofGolem = item.golem && !item.ofOverlord && item.kind !== "stopped" && item.kind !== "paused";
    return ofGolem ? [0, 1, NORMAL, LAST] : [0, 0, 0, 0];
  }

  /** Two cards by runKey; 0 when no workshop says a run order (older golemds), so priority decides as before. */
  function byRunOrder(items) {
    const ordered = items.some((item) => item.standing || item.bucket);
    return (a, b) => {
      const [ka, kb] = [runKey(a), runKey(b)];
      if (!ordered) return ka[0] - kb[0];
      const at = ka.findIndex((n, i) => n !== kb[i]);
      return at < 0 ? 0 : ka[at] - kb[at];
    };
  }

  return { BUCKETS, ofWorkshop, byRunOrder };
});
