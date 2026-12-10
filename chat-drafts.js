// Unsent chat words kept on this phone (README "Chat drafts"): each chat box and each thread's reply box has its own, back after a reload or a restart of the app.
(function (root, factory) {
  if (typeof module === "object" && module.exports) module.exports = factory();
  else root.ChatDrafts = factory();
})(typeof self !== "undefined" ? self : this, () => {
  const STORAGE_KEY = "golemworks.chatDrafts";
  const MAX_AGE_MS = 30 * 24 * 60 * 60 * 1000;
  const MAX_CHARS = 20000;
  // Only a chat box's words are kept (its key starts message:); an answer's pick or option stays in memory.
  const PREFIX = "message:";

  /** The saved drafts in `storage`; unreadable or full storage just keeps none. */
  function store(storage, now = Date.now) {
    const read = () => {
      try {
        const all = JSON.parse(storage.getItem(STORAGE_KEY) || "{}");
        return all && typeof all === "object" && !Array.isArray(all) ? all : {};
      } catch {
        return {};
      }
    };
    const write = (all) => {
      try {
        if (Object.keys(all).length) storage.setItem(STORAGE_KEY, JSON.stringify(all));
        else storage.removeItem(STORAGE_KEY);
      } catch {
        // Storage full or blocked: the draft is lost, typing is not.
      }
    };
    const fresh = (all) => Object.fromEntries(Object.entries(all).filter(([, d]) => typeof d?.text === "string" && d.text && now() - Number(d.at) < MAX_AGE_MS));
    return {
      all: () => {
        const live = fresh(read());
        return Object.fromEntries(Object.entries(live).map(([key, d]) => [key, d.text]));
      },
      set(key, text) {
        const all = fresh(read());
        if (String(text || "").trim()) all[key] = { text: String(text).slice(0, MAX_CHARS), at: now() };
        else delete all[key];
        write(all);
      },
      clear(key) {
        const all = fresh(read());
        delete all[key];
        write(all);
      },
    };
  }

  /** The app's drafts map, whose chat boxes' words also live in `storage`: set and delete mirror them, a new map starts with what was saved. */
  function persistedMap(storage, now = Date.now) {
    const saved = store(storage, now);
    const map = new Map();
    for (const [key, text] of Object.entries(saved.all())) if (key.startsWith(PREFIX)) Map.prototype.set.call(map, key, { option: null, text });
    const set = map.set.bind(map);
    const del = map.delete.bind(map);
    map.set = (key, value) => {
      if (String(key).startsWith(PREFIX)) saved.set(key, value?.text);
      return set(key, value);
    };
    map.delete = (key) => {
      if (String(key).startsWith(PREFIX)) saved.clear(key);
      return del(key);
    };
    return map;
  }

  return { store, persistedMap, STORAGE_KEY, MAX_AGE_MS, PREFIX };
});
