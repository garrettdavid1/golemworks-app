// The phone's Artifacts list, by workshop, through its filters and search (public/artifact-search.js, Golemworks' own copy byte for byte). It runs on what this device opened: the hub never sees the words.
(function (root, factory) {
  if (typeof module === "object" && module.exports) module.exports = factory(require("./artifact-search"));
  else root.ArtifactList = factory(root.ArtifactSearch);
})(typeof self !== "undefined" ? self : this, (ArtifactSearch) => {
  "use strict";

  /** The opened list ({ workshops: [{ id, name, online, items }] }) by workshop, title hits first; items carry no path or text, so those are never searched. Pinned ones leave their workshop for pinned, in the order they were pinned. */
  function groups(view, { workshop = "", kind = "", query = "" } = {}) {
    const out = [];
    const pinned = [];
    let shown = 0;
    let total = 0;
    for (const w of view?.workshops || []) {
      total += (w.items || []).length;
      if (workshop && w.id !== workshop) continue;
      const items = (w.items || []).filter((item) => !kind || item.kind === kind);
      const found = ArtifactSearch.search(items, query).map(({ item, snippet }) => ({ item, snippet }));
      shown += found.length;
      for (const entry of found) if (entry.item.pinnedAt) pinned.push({ w, ...entry });
      const entries = found.filter((entry) => !entry.item.pinnedAt);
      if (entries.length) out.push({ w, entries });
    }
    pinned.sort((a, b) => a.item.pinnedAt.localeCompare(b.item.pinnedAt) || a.item.id.localeCompare(b.item.id));
    return { pinned, groups: out, shown, total, searching: ArtifactSearch.compile(query).words.length > 0 };
  }

  return { groups };
});
