// Pages for Mobile's long lists: which rows a page holds, and the bar under them. The phone holds each list whole (the hub cannot read it), so it cuts here, after filters and search.
(function (root, factory) {
  if (typeof module === "object" && module.exports) module.exports = factory();
  else root.ListPager = factory();
})(typeof self !== "undefined" ? self : this, () => {
  "use strict";

  const SIZES = [25, 50, 100];
  const places = new Map(); // list key -> { offset, of, options (its rows-per-page choices, smallest first) }: kept while the app is open, so coming back finds the page
  const sizes = new Map(); // list key -> rows per page, when storage is closed

  const stored = (key) => `golemworks-page-size:${key}`;

  const optionsOf = (key) => places.get(key)?.options || SIZES;

  function sizeOf(key) {
    let size = sizes.get(key);
    try {
      size ??= Number(localStorage.getItem(stored(key)));
    } catch {}
    const options = optionsOf(key);
    return options.includes(size) ? size : options[0];
  }

  /** Sets rows per page and keeps the list's first shown row on the page. */
  function resize(key, size) {
    sizes.set(key, size);
    try {
      localStorage.setItem(stored(key), String(size));
    } catch {}
    const place = places.get(key);
    if (place) place.offset = Math.floor(place.offset / size) * size;
  }

  /** The page of groups ([{ items, ... }], shown one after another) to draw: each group's items on this page, with count, how many it has on every page. of names the filters; another one starts at the first page. A page past the end is the last one. options: the rows-per-page choices of a list with taller rows. */
  function page(key, groups, of = "", options = SIZES) {
    const before = places.get(key);
    places.set(key, { offset: 0, of, ...before, options });
    const size = sizeOf(key);
    const total = groups.reduce((sum, group) => sum + group.items.length, 0);
    const wanted = before && before.of === of ? before.offset : 0;
    const offset = Math.min(wanted, Math.max(0, Math.ceil(total / size) - 1) * size);
    places.set(key, { offset, of, options });
    const out = [];
    let start = 0;
    for (const group of groups) {
      const items = group.items.slice(Math.max(0, offset - start), Math.max(0, offset + size - start));
      if (items.length) out.push({ ...group, items, count: group.items.length });
      start += group.items.length;
    }
    return { key, groups: out, total, offset, size };
  }

  /** Moves the list by pages (1 or -1); the next page() holds it inside the list. */
  function turn(key, by) {
    const place = places.get(key);
    if (place) place.offset = Math.max(0, place.offset + by * sizeOf(key));
  }

  /** The bar under a list longer than the smallest page, else null. redraw draws the list again; the list's first heading carries data-pager-top, where the reader lands. */
  function bar(h, { key, total, offset, size }, label, redraw) {
    const options = optionsOf(key);
    if (total <= options[0]) return null;
    const then = (change) => () => {
      change();
      redraw();
      const top = document.querySelector(`[data-pager-top="${CSS.escape(key)}"]`);
      top?.scrollIntoView({ block: "start" });
      top?.focus({ preventScroll: true });
    };
    const select = h("select", { "aria-label": `${label}: rows per page`, onchange: (e) => then(() => resize(key, Number(e.target.value)))() }, options.map((n) => h("option", { value: String(n) }, `${n} per page`)));
    select.value = String(size);
    const last = offset + size >= total;
    return h("nav", { class: "pager", "aria-label": `${label}: pages` }, [
      h("span", { class: "pager-count" }, `${offset + 1}–${Math.min(offset + size, total)} of ${total}`),
      select,
      h("button", { type: "button", class: "pager-previous", disabled: offset === 0, onclick: then(() => turn(key, -1)) }, "Previous"),
      h("span", { class: "pager-page" }, `Page ${offset / size + 1} of ${Math.ceil(total / size)}`),
      h("button", { type: "button", class: "pager-next", disabled: last, onclick: then(() => turn(key, 1)) }, "Next"),
    ]);
  }

  /** What the list's first heading carries: where a page turn scrolls and puts focus. */
  const top = (key) => ({ "data-pager-top": key, tabindex: "-1" });

  return { page, turn, resize, bar, top };
});
