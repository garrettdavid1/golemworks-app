// Mobile's Golem Priority (README "Golem Priority"): the run order golemd sealed, the changes made on it here before Apply, and the screen that shows both. golemd sorts every preview; nothing here guesses its order.
(function (root, factory) {
  if (typeof module === "object" && module.exports) module.exports = factory(require("./run-order"));
  else root.PriorityList = factory(root.RunOrder);
})(typeof self !== "undefined" ? self : this, (RunOrder) => {
  "use strict";

  const { BUCKETS } = RunOrder;

  const BUCKET_NAME = { urgent: "Urgent", normal: "Normal", background: "Background" };
  const TABS = [["run", "Run order"], ["order", "Order"], ["rules", "Rules"]];
  const MAX_LIFT_STEPS = 10;

  const bucketName = (bucket) => BUCKET_NAME[bucket] || bucket;
  /** Whether Fleet lists a golem under Routine Golems; a standing watcher counts as standing, as in golemd's list. */
  const isWatcher = (golem) => Boolean(golem.watch) && golem.standing !== true;
  const names = (golems) => golems.map((g) => g.name);
  const moved = (list, from, to) => {
    const next = [...list];
    next.splice(to, 0, ...next.splice(from, 1));
    return next;
  };

  // ---------- changes: each takes the proposal so far and the run order shown, and returns the next proposal ----------

  /** A golem given a bucket: last in it, by golemd's own rules unless moved by hand after. */
  const setBucket = (proposal, name, bucket) => ({ ...proposal, buckets: { ...proposal.buckets, [name]: bucket } });

  /** One step up or down: past its neighbor in the bucket, or over the bucket's edge into the next one. null at either end of the list. */
  function stepGolem(proposal, golems, name, by) {
    const at = golems.findIndex((g) => g.name === name);
    if (at < 0) return null;
    const neighbor = golems[at + by];
    const bucket = golems[at].bucket;
    if (neighbor?.bucket === bucket) return { ...proposal, order: moved(names(golems), at, at + by) };
    const next = BUCKETS[BUCKETS.indexOf(bucket) + by];
    return next ? { ...setBucket(proposal, name, next), order: names(golems) } : null;
  }

  /** A drag inside one bucket: its golems now lie as dropped, every other golem where it was. null when nothing moved. */
  function dropGolems(proposal, golems, bucket, dropped) {
    const left = [...dropped];
    const order = golems.map((g) => (g.bucket === bucket ? left.shift() : g.name));
    return order.join("\n") === names(golems).join("\n") ? null : { ...proposal, order };
  }

  /** A golem back where golemd's rules place it. Order moves not yet applied go too, so the preview never mixes the two. */
  function unpin(proposal, name) {
    const { order: _order, ...rest } = proposal;
    return { ...rest, unpin: [...new Set([...(rest.unpin || []), name])] };
  }

  /** A workspace or project one step up or down (field: workspaces or projects; shown: their names or keys as listed). null at either end. */
  function stepRow(proposal, field, shown, id, by) {
    const at = shown.indexOf(id);
    const to = at + by;
    return at < 0 || to < 0 || to >= shown.length ? null : { ...proposal, [field]: moved(shown, at, to) };
  }

  /** The waiting lift as typed ({ steps: [{ minutes, places }], maxWaitMinutes }); { problem } when golemd would refuse it. A longest wait golemd did not send (null) stays its own. */
  function setLift(proposal, { steps, maxWaitMinutes }) {
    if (!steps.length || steps.length > MAX_LIFT_STEPS || steps.some((s) => !(s.minutes > 0) || !Number.isInteger(s.places) || s.places < 0)) return { problem: "Each step needs minutes above 0 and a whole number of places." };
    if (maxWaitMinutes !== null && !(maxWaitMinutes > 0)) return { problem: "The longest wait needs minutes above 0." };
    return { proposal: { ...proposal, aging: steps, ...(maxWaitMinutes === null ? {} : { maxWaitMinutes }) } };
  }

  // ---------- words ----------

  /** A golem's waiting or held jobs in a few words; "" when it has none. */
  function slotText(slot) {
    return (slot || []).map((j) => {
      if (j.state === "holds") return `has a ${j.lane} slot`;
      const lift = j.overdue ? "top of its bucket" : j.lift ? `up ${j.lift}` : "";
      return [`waited ${j.waited} min`, lift].filter(Boolean).join(", ");
    }).join(" · ");
  }

  /** The row's second line: why golemd has it there, why its bucket when that is not the default, and its jobs. */
  const why = (g) => [g.reason, g.bucketReason && g.bucketReason !== "default" ? `${bucketName(g.bucket)}: ${g.bucketReason}` : "", slotText(g.slot)].filter(Boolean).join(" · ");

  /** How far a preview moves a golem: { by, text } (up is fewer places), or null when it stays. */
  function shift(g) {
    if (!Number.isInteger(g.was) || g.was === g.place) return null;
    const by = g.was - g.place;
    return { up: by > 0, text: `${by > 0 ? "▲" : "▼"}${Math.abs(by)}`, label: `${by > 0 ? "up" : "down"} ${Math.abs(by)}` };
  }

  // ---------- the screen ----------

  /** Golem Priority for one workshop, drawn with the app's h(): state.body is the saved order, state.preview golemd's order after state.proposal; on holds what each control asks for. */
  function view(h, state, on) {
    const { tab, body, preview, proposal, movable } = state;
    const shown = preview || body;
    const changed = Object.keys(proposal).length > 0;
    const change = (next) => next && on.change(next);
    const arrows = (label, up, down) => [
      h("button", { class: "move", type: "button", "aria-label": `Move ${label} up`, disabled: !movable || !up, onclick: () => change(up) }, "↑"),
      h("button", { class: "move", type: "button", "aria-label": `Move ${label} down`, disabled: !movable || !down, onclick: () => change(down) }, "↓"),
    ];
    const place = (g) => {
      const s = shift(g);
      return h("span", { class: "priority-place" }, [String(g.place), s ? h("span", { class: `priority-shift${s.up ? " up" : ""}`, "aria-label": s.label }, s.text) : null]);
    };

    const lane = h("ol", { class: "priority-lane", tabindex: "0", "aria-label": "Resulting run order" }, shown.golems.map((g) => h("li", { class: `priority-chip ${g.bucket}${shift(g) ? " moved" : ""}` }, [
      place(g),
      h("span", { class: "priority-name" }, g.label || g.name),
      h("span", { class: "priority-bucket" }, [h("i", { class: `bucket-dot ${g.bucket}`, "aria-hidden": "true" }), bucketName(g.bucket)]),
    ])));

    const bar = changed ? h("div", { class: "priority-apply", role: "status" }, [
      h("span", { class: "grow" }, state.problem || (preview && !state.asking ? `${preview.moved} move${preview.moved === 1 ? "s" : ""}, not saved` : "Working out the new order…")),
      h("button", { type: "button", class: "primary", disabled: !movable || !preview || state.asking || Boolean(state.problem), busy: { label: "Applying…", key: "priority:apply" }, onclick: on.apply }, "Apply"),
      h("button", { type: "button", onclick: on.reset }, "Reset"),
    ]) : null;

    /** Golems with no place in the order: a heading, what they are, and a line each; none, no section. */
    const apart = (title, note, golems, line) => (golems.length ? [h("h3", { class: "subgroup" }, `${title} · ${golems.length}`), h("p", { class: "note" }, note), h("ul", { class: "priority-apart" }, golems.map((g) => h("li", {}, line(g))))] : []);
    const standingLine = (g) => {
      const jobs = slotText(g.slot);
      return [h("span", {}, g.label || g.name), jobs ? h("span", { class: "note" }, jobs) : null];
    };

    const runTab = () => {
      const out = apart("Standing golems", "Always on. Their tests and builds go first; they take no place in your order.", shown.standing, standingLine);
      for (const bucket of BUCKETS) {
        const mine = shown.golems.filter((g) => g.bucket === bucket);
        out.push(h("h3", { class: "subgroup priority-band" }, [h("i", { class: `bucket-dot ${bucket}`, "aria-hidden": "true" }), `${bucketName(bucket)} · ${mine.length}`]));
        if (!mine.length) {
          out.push(h("p", { class: "note priority-none" }, `No golems in ${bucketName(bucket)}.`));
          continue;
        }
        const list = h("ol", { class: "rank-list priority-list", "data-bucket": bucket });
        for (const g of mine) {
          const pick = h("select", { "aria-label": `${g.label || g.name}'s bucket`, disabled: !movable, onchange: (e) => change(setBucket(proposal, g.name, e.target.value)) }, [...BUCKETS.map((b) => h("option", { value: b }, bucketName(b))), g.bucketSetBy === "operator" ? h("option", { value: "default" }, "Let golemd choose") : null]);
          pick.value = bucket;
          const item = h("li", { class: `rank-item priority-row${shift(g) ? " moved" : ""}`, "data-key": g.name }, [
            movable ? h("span", { class: "handle", "aria-hidden": "true" }, "⠿") : null,
            place(g),
            h("div", { class: "grow" }, [h("span", { class: "rank-name" }, g.label || g.name), h("span", { class: "note priority-why" }, why(g)), h("div", { class: "row priority-controls" }, [pick, g.pinned ? h("button", { type: "button", class: "small", disabled: !movable, onclick: () => change(unpin(proposal, g.name)) }, "Unpin") : null])]),
            ...arrows(g.label || g.name, stepGolem(proposal, shown.golems, g.name, -1), stepGolem(proposal, shown.golems, g.name, 1)),
          ]);
          if (movable) on.drag(item, list, (dropped) => on.change(dropGolems(proposal, shown.golems, bucket, dropped)));
          list.append(item);
        }
        out.push(list);
      }
      out.push(...apart("Watchers", "Their tests and builds go after every golem's.", shown.watchers, (g) => g.label || g.name));
      // The queue is the saved one: its acts go at once, so they wait while a change here is not applied.
      if (body.queue.length) out.push(h("h3", { class: "subgroup" }, `Waiting to start · ${body.queue.length}`), h("ul", { class: "rank-list priority-queue" }, body.queue.map((q) => queueRow(q, body.queue))));
      return out;
    };

    const queueRow = (q, all) => {
      const last = all.filter((x) => x.bucket === q.bucket).length;
      const off = !movable || changed;
      const act = (text, { label = text, action, to = null, enabled = true }) => h("button", {
        type: "button",
        class: "small",
        disabled: off || !enabled,
        "aria-label": `${label} ${q.label || q.name}`,
        busy: { label: "Sending…", key: `priority:queue:${q.id}:${action}${to || ""}` },
        onclick: () => on.queue(q, action, to),
      }, text);
      return h("li", { class: "rank-item priority-row" }, [h("div", { class: "grow" }, [
        h("span", { class: "rank-name" }, q.label || q.name),
        h("span", { class: "note priority-why" }, [`${bucketName(q.bucket)} ${q.place}`, q.workspace, q.waits ? `waits: ${q.waits}` : ""].filter(Boolean).join(" · ")),
        h("div", { class: "row priority-controls" }, [
          act("Start now", { label: "Start", action: "start" }),
          act("Cancel", { action: "cancel" }),
          act("↑", { label: "Move up", action: "move", to: q.place - 1, enabled: q.place > 1 }),
          act("↓", { label: "Move down", action: "move", to: q.place + 1, enabled: q.place < last }),
        ]),
      ])]);
    };

    const orderTab = () => {
      const rows = (field, items, id, label, detail) => h("ol", { class: "rank-list", "data-field": field }, items.map((item, i) => h("li", { class: "rank-item priority-row" }, [
        h("span", { class: "priority-place" }, String(i + 1)),
        h("div", { class: "grow" }, [h("span", { class: "rank-name" }, label(item)), detail(item) ? h("span", { class: "note" }, detail(item)) : null]),
        ...arrows(label(item), stepRow(proposal, field, items.map(id), id(item), -1), stepRow(proposal, field, items.map(id), id(item), 1)),
      ])));
      return [
        h("h3", { class: "subgroup" }, "Projects"),
        h("p", { class: "note" }, "Inside a bucket, golems on a project go first, in this order."),
        shown.projects.length ? rows("projects", shown.projects, (p) => p.key, (p) => p.name, (p) => [p.key, p.workspace].filter(Boolean).join(" · ")) : h("p", { class: "note priority-none" }, "No open projects."),
        h("h3", { class: "subgroup" }, "Workspaces"),
        h("p", { class: "note" }, "Golems with no project follow, in this order. Every list of workspaces uses it too."),
        rows("workspaces", shown.workspaces, (w) => w.name, (w) => w.name, (w) => (w.priority ? "" : "No place yet; a move here gives every workspace one")),
      ];
    };

    const rulesTab = () => {
      const { steps, maxWaitMinutes, on: lifts } = shown.aging;
      const number = (label, value, set, min) => h("input", { type: "number", inputmode: "numeric", min: String(min), step: "1", value: String(value ?? ""), "aria-label": label, disabled: !movable, onchange: (e) => set(Number(e.target.value)) });
      const save = (next) => {
        const made = setLift(proposal, { steps, maxWaitMinutes, ...next });
        if (made.problem) on.liftProblem(made.problem);
        else on.change(made.proposal);
      };
      const withStep = (i, set) => save({ steps: steps.map((s, j) => (j === i ? { ...s, ...set } : s)) });
      return [
        h("h3", { class: "subgroup" }, "Waiting lift"),
        h("p", { class: "note" }, lifts ? "A test or build that waits moves up inside its bucket." : "Off in this computer's config (slots.rankOrder)."),
        h("ul", { class: "priority-lift" }, steps.map((s, i) => h("li", {}, [
          "After ", number(`Step ${i + 1} minutes`, s.minutes, (minutes) => withStep(i, { minutes }), 1), " min, up ", number(`Step ${i + 1} places`, s.places, (places) => withStep(i, { places }), 0), " places",
          steps.length > 1 ? h("button", { type: "button", class: "small", disabled: !movable, "aria-label": `Remove step ${i + 1}`, onclick: () => save({ steps: steps.filter((_, j) => j !== i) }) }, "✕") : null,
        ]))),
        steps.length < MAX_LIFT_STEPS ? h("button", { type: "button", class: "small", disabled: !movable, onclick: () => save({ steps: [...steps, { minutes: (steps.at(-1)?.minutes || 0) + 60, places: (steps.at(-1)?.places || 0) + 2 }] }) }, "Add a step") : null,
        h("p", { class: "priority-max" }, ["After ", number("Longest wait in minutes", maxWaitMinutes, (minutes) => save({ maxWaitMinutes: minutes }), 1), " min it goes to the top of its bucket"]),
        h("h3", { class: "subgroup" }, "Bucket rules"),
        h("p", { class: "note" }, "Set in this computer's config. A bucket you choose for a golem wins over them."),
        shown.rules.length ? h("ul", { class: "priority-rules" }, shown.rules.map((r) => h("li", {}, [
          h("span", {}, [h("i", { class: `bucket-dot ${r.bucket}`, "aria-hidden": "true" }), `${bucketName(r.bucket)}: ${[r.flow && `flow ${r.flow}`, r.workspace && `workspace ${r.workspace}`, r.match && `name matches ${r.match}`].filter(Boolean).join(", ") || `rule ${r.rule}`}`]),
          h("span", { class: "note" }, r.golems.length ? r.golems.join(", ") : "No golem matches now"),
        ]))) : h("p", { class: "note priority-none" }, "No rules: golems start in Normal, or Urgent for an urgent task."),
      ];
    };

    return h("div", { class: "cards priority" }, [
      h("div", { class: "segments priority-tabs", role: "group", "aria-label": "Golem Priority" }, TABS.map(([key, name]) => h("button", { type: "button", "aria-pressed": String(tab === key), onclick: () => on.tab(key) }, name))),
      h("h2", { class: "group" }, "Resulting run order"),
      shown.golems.length ? lane : h("p", { class: "note" }, "No golems on the list now."),
      bar,
      ...{ run: runTab, order: orderTab, rules: rulesTab }[tab](),
    ]);
  }

  return { BUCKETS, TABS, MAX_LIFT_STEPS, bucketName, isWatcher, setBucket, stepGolem, dropGolems, unpin, stepRow, setLift, slotText, why, shift, view };
});
