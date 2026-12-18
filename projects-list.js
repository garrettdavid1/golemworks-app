// Mobile's Projects list (Work's third screen, README "Projects"): every open project in one priority order across workspaces, or grouped by workspace, drawn from what this device opened.
(function (root, factory) {
  if (typeof module === "object" && module.exports) module.exports = factory();
  else root.ProjectsList = factory();
})(typeof self !== "undefined" ? self : this, () => {
  "use strict";

  // Kept on this phone: Priority (one list, which drag and the arrows reorder) or Workspace (grouped in the workspace order the desktop set, read only, as the desktop moves projects only in priority order).
  const VIEW_KEY = "gwh-projects-view";
  const SORTS = ["priority", "workspace"];

  /** The sort this phone chose last; Priority before any, or where storage throws. */
  function sortOf(storage) {
    let saved = null;
    try {
      saved = storage?.getItem(VIEW_KEY);
    } catch {}
    return SORTS.includes(saved) ? saved : "priority";
  }

  function keepSort(storage, sort) {
    if (!SORTS.includes(sort)) return;
    try {
      storage?.setItem(VIEW_KEY, sort);
    } catch {}
  }

  /** Workspace names in the workspace order the desktop set (order: names, first first, case ignored), the rest A to Z; key reads the name from each item. Every Mobile list of workspaces sorts with this. */
  function inOrder(items, order = [], key = (item) => item) {
    const places = new Map();
    for (const name of order || []) if (!places.has(String(name).toLowerCase())) places.set(String(name).toLowerCase(), places.size);
    const rank = (item) => places.get(String(key(item)).toLowerCase()) ?? Number.MAX_SAFE_INTEGER;
    return [...items].sort((a, b) => rank(a) - rank(b) || String(key(a)).localeCompare(String(key(b)), undefined, { sensitivity: "base" }) || String(key(a)).localeCompare(String(key(b))));
  }

  /** The list's groups: by priority, one group of every project; by workspace, each workspace's projects under its name, in the workspace order the desktop set (order: names, first first; the rest A to Z), in priority order inside. */
  function groups(projects, sort, order = []) {
    const ranked = [...(projects || [])].sort((a, b) => a.priority - b.priority);
    if (sort !== "workspace") return [{ workspace: null, projects: ranked }];
    const by = new Map();
    for (const p of ranked) {
      if (!by.has(p.workspace)) by.set(p.workspace, []);
      by.get(p.workspace).push(p);
    }
    return inOrder([...by], order, ([workspace]) => workspace).map(([workspace, list]) => ({ workspace, projects: list }));
  }

  /** The row's second line: criteria met, when the first need falls due and how many are late, and what needs you or runs (only when not none). */
  function facts(p) {
    const bits = [`${p.met} of ${p.of} met`];
    if (p.due) bits.push(p.late ? `due ${p.due}, ${p.late} late` : `due ${p.due}`);
    else if (p.late) bits.push(`${p.late} late`);
    if (p.needsYou) bits.push(`${p.needsYou} need${p.needsYou === 1 ? "s" : ""} you`);
    if (p.running) bits.push(`${p.running} running`);
    return bits.join(" · ");
  }

  /** An arrow's act: one step from the place the row showed. */
  const step = (p, by) => ({ key: p.key, from: p.priority, by });

  /** A drag's act: the project dropped at a row takes the place the project there held (order: the keys as they lie after the drag, over the list as shown); null when it did not move. */
  function dropped(projects, key, order) {
    const ranked = [...projects].sort((a, b) => a.priority - b.priority);
    const moved = ranked.find((p) => p.key === key);
    const to = ranked[order.indexOf(key)]?.priority;
    if (!moved || !to || to === moved.priority) return null;
    return { key, from: moved.priority, to };
  }

  /**
   * The list, drawn with the app's h(): sorted by priority, one ol whose rows carry a drag handle and up and down arrows; by workspace, an h3 and an ol per workspace and no controls.
   * movable false (an offline workshop) draws no controls either. onStep(project, by) runs an arrow; drag(item, list) wires a row's handle.
   */
  function list(h, projects, { sort = "priority", movable = true, onStep = () => {}, drag = () => {}, order = [] } = {}) {
    const moves = sort === "priority" && movable;
    const out = [];
    for (const group of groups(projects, sort, order)) {
      if (group.workspace !== null) out.push(h("h3", { class: "subgroup project-group" }, `${group.workspace} · ${group.projects.length}`));
      const ol = h("ol", { class: "rank-list project-list", "data-sort": sort });
      const last = group.projects.length - 1;
      for (const [i, p] of group.projects.entries()) {
        const item = h("li", { class: "rank-item project-row", "data-key": p.key, "data-workspace": p.workspace }, [
          moves ? h("span", { class: "handle", "aria-hidden": "true" }, "⠿") : null,
          h("span", { class: "rank-no", "aria-label": `Priority ${p.priority}` }, String(p.priority)),
          h("div", { class: "grow" }, [
            h("div", { class: "project-top" }, [h("span", { class: "rank-name" }, p.name), h("span", { class: "project-ws" }, p.workspace)]),
            h("span", { class: "card-meta project-facts" }, facts(p)),
            !p.namesOnly && p.next ? h("span", { class: "card-meta project-next" }, `Next: ${p.next}`) : null,
          ]),
          moves ? h("button", { class: "move", type: "button", "aria-label": `Move ${p.name} up`, disabled: i === 0, onclick: () => onStep(p, -1) }, "▲") : null,
          moves ? h("button", { class: "move", type: "button", "aria-label": `Move ${p.name} down`, disabled: i === last, onclick: () => onStep(p, 1) }, "▼") : null,
        ]);
        if (moves) drag(item, ol);
        ol.append(item);
      }
      out.push(ol);
    }
    return out;
  }

  return { VIEW_KEY, SORTS, sortOf, keepSort, inOrder, groups, facts, step, dropped, list };
});
