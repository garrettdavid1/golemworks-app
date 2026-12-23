// Mobile's Admin > Stats (README "Stats"): golemd's factory measures from its sealed stats record, as rows in three groups, a detail page per row (chart, change markers, AI summary) and Compare for up to 3; the desktop's Admin > Stats (golemworks src/ui/admin-stats.js) read on a phone. Read only: summaries are made on the desktop.
(function (root, factory) {
  if (typeof module === "object" && module.exports) module.exports = factory(require("./vendor/golemworks/stats-sums"), require("./vendor/golemworks/stats-pack"));
  else root.StatsView = factory(root.StatsSums, root.StatsPack);
})(typeof self !== "undefined" ? self : this, (StatsSums, StatsPack) => {
  "use strict";

  const SPANS = [4, 12, 26];
  const COMPARE_MAX = 3;
  const SVG = "http://www.w3.org/2000/svg";
  // The chart's own units (its viewBox); CSS scales it to the screen's width, so a phone's is drawn narrower and taller.
  const W = 360;
  const H = 220;
  const PAD = { left: 44, right: 8, top: 12, bottom: 24 };
  const DAY_MS = 24 * 60 * 60 * 1000;
  // More than this is no Stats record golemd makes (26 weeks of about 30 measures), and reading it could hang the phone.
  const MAX_DAYS = 4000;
  const MAX_MEASURES = 100;

  const num = (v) => (typeof v === "number" && Number.isFinite(v) ? v : null);
  const count = (v) => (Number.isSafeInteger(v) && v >= 0 ? v : 0);
  const text = (v) => (typeof v === "string" ? v : null);
  const dayKey = (since, i) => new Date(Date.parse(`${since}T00:00:00Z`) + i * DAY_MS).toISOString().slice(0, 10);

  /** The sealed body in the desktop report's shape (days as { day, value, n } from since, points and markers by date), dropping what is not a measure, change or summary; null when not a Stats record. records: what the filters sum again, null when none came. */
  function expand(body) {
    if (!body || typeof body !== "object" || body.v !== 1 || typeof body.since !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(body.since) || !Array.isArray(body.measures)) return null;
    const since = body.since;
    const at = (i) => (Number.isSafeInteger(i) && i >= 0 && i < MAX_DAYS ? dayKey(since, i) : null);
    const measures = body.measures
      .filter((m) => m && typeof m === "object" && typeof m.key === "string" && typeof m.label === "string" && Array.isArray(m.rolling) && m.rolling.length <= MAX_DAYS)
      .slice(0, MAX_MEASURES)
      .map((m) => ({
        key: m.key,
        label: m.label,
        group: text(m.group) || "Other",
        ...(typeof m.family === "string" ? { family: m.family, window: text(m.window) || "" } : {}),
        unit: text(m.unit) || "",
        better: m.better === "lower" ? "lower" : "higher",
        ...(num(m.scale) !== null && m.scale > 0 ? { scale: m.scale } : {}),
        precision: Number.isSafeInteger(m.precision) && m.precision >= 0 && m.precision <= 4 ? m.precision : 0,
        best: num(m.best) !== null && m.best > 0 ? m.best : null,
        note: text(m.note) || "",
        // A count summed per day (PRs merged) names its line a 7-day total; the rest are 7-day averages.
        lineLabel: text(m.lineLabel) || "7-day Rolling Average",
        dotLabel: text(m.dotLabel) || "Daily Average",
        target: num(m.target),
        thisWeek: { value: num(m.thisWeek?.value), n: count(m.thisWeek?.n) },
        before: { value: num(m.before?.value), n: count(m.before?.n) },
        change: num(m.change),
        verdict: ["better", "worse", "same"].includes(m.verdict) ? m.verdict : null,
        rolling: m.rolling.map((v, i) => ({ day: dayKey(since, i), value: num(v), n: count(m.rollingN?.[i]) })),
        points: (Array.isArray(m.points) ? m.points : []).slice(0, MAX_DAYS).filter((p) => Array.isArray(p) && at(p[0])).map(([i, value, n]) => ({ day: at(i), value: num(value), n: count(n) })),
        markers: (Array.isArray(m.markers) ? m.markers : [])
          .slice(0, MAX_DAYS)
          .filter((k) => Array.isArray(k) && at(k[0]))
          .map(([i, n, dashed, changes]) => ({ day: at(i), count: count(n), dashed: dashed === 1, changes: Array.isArray(changes) ? changes.filter(Number.isSafeInteger) : [] })),
      }));
    const changes = (Array.isArray(body.changes) ? body.changes : [])
      .filter((c) => c && Number.isSafeInteger(c.id) && typeof c.day === "string" && typeof c.title === "string")
      .map((c) => ({ id: c.id, day: c.day, kind: text(c.kind) || "change", title: c.title, count: count(c.count) || 1, ties: (Array.isArray(c.ties) ? c.ties : []).filter((t) => t && Array.isArray(t.measures)).map((t) => ({ rule: text(t.rule), why: text(t.why) || "", dashed: t.dashed === true, measures: t.measures.filter((k) => typeof k === "string") })) }));
    const untied = {};
    for (const [day, n] of Object.entries(body.untied && typeof body.untied === "object" ? body.untied : {})) if (/^\d{4}-\d{2}-\d{2}$/.test(day)) untied[day] = count(n);
    const summaries = {};
    for (const [id, s] of Object.entries(body.summaries && typeof body.summaries === "object" ? body.summaries : {})) {
      if (!s || typeof s !== "object" || id === "__proto__") continue;
      summaries[id] = { text: text(s.text), hidden: s.hidden === true, model: text(s.model), madeAt: text(s.madeAt), dataAsOf: text(s.dataAsOf), tokensIn: count(s.tokensIn), tokensOut: count(s.tokensOut), triedAt: text(s.triedAt), refused: text(s.refused) };
    }
    const days = (measures[0]?.rolling || []).map((d) => d.day);
    const records = StatsPack.unpack(body.records, { asOf: body.asOf, days, measures });
    return { asOf: text(body.asOf), since, stale: text(body.stale), measures, changes, untied, summaries, records, areRecordsLeftOut: body.areRecordsLeftOut === true };
  }

  const cardOf = (m) => m.family || m.key;
  const cardName = (m) => (m.family ? m.label.replace(/ in .*$/, "") : m.label);

  /** A measure's value with its unit, at its precision; none reads "no data". */
  function shown(m, v) {
    if (v === null || v === undefined || !Number.isFinite(v)) return "no data";
    const n = v.toFixed(m.precision);
    if (m.unit === "%") return `${n}%`;
    if (m.unit === "M" || m.unit === "K") return `${n}${m.unit}`;
    return m.unit ? `${n} ${m.unit}` : n;
  }
  const signed = (m, v) => `${v > 0 ? "+" : ""}${shown(m, v)}`;
  const dateOf = (day) => new Date(`${day}T12:00:00Z`).toLocaleDateString([], { month: "short", day: "numeric" });
  const stamp = (iso) => (iso ? new Date(iso).toLocaleString([], { month: "short", day: "numeric", hour: "numeric", minute: "2-digit" }) : "");

  /** Each value as an index: over the measure's best when it has a fixed one (a grade of 5, 100%), so 100 is the best it can be; else over the first one in the window that is a number other than 0 (a 0 cannot be a base). Times 100; null stays null. */
  function indexed(values, best = null) {
    const base = Number.isFinite(best) && best > 0 ? best : values.find((v) => v !== null && v !== undefined && v !== 0);
    return values.map((v) => (v === null || v === undefined || base === undefined ? null : (v / base) * 100));
  }

  /** Each value placed between the window's lowest (0) and highest (1); a flat line sits at 0.5. */
  function ownScale(values) {
    const real = values.filter((v) => v !== null && v !== undefined);
    const lo = Math.min(...real);
    const hi = Math.max(...real);
    return values.map((v) => (v === null || v === undefined ? null : hi === lo ? 0.5 : (v - lo) / (hi - lo)));
  }

  /** The window's days: the last `weeks` weeks of a measure's 7-day line. */
  const windowOf = (m, weeks) => (m?.rolling || []).slice(-weeks * 7);

  /** The rows' groups in the record's order, one row per card (a family's windows share one). */
  function groups(report) {
    const out = [];
    const seen = new Set();
    for (const m of report?.measures || []) {
      if (seen.has(cardOf(m))) continue;
      seen.add(cardOf(m));
      let group = out.find((g) => g.name === m.group);
      if (!group) out.push((group = { name: m.group, rows: [] }));
      group.rows.push(m);
    }
    return out;
  }

  // ---------- drawing ----------

  function svg(tag, attrs = {}, ...children) {
    const node = document.createElementNS(SVG, tag);
    for (const [k, v] of Object.entries(attrs)) if (v !== null && v !== undefined) node.setAttribute(k, String(v));
    for (const child of children) if (child !== null && child !== undefined) node.append(child);
    return node;
  }

  const xOf = (i, n) => PAD.left + (n <= 1 ? 0 : (i / (n - 1)) * (W - PAD.left - PAD.right));
  const yOf = (v, lo, hi) => H - PAD.bottom - (hi === lo ? 0.5 : (v - lo) / (hi - lo)) * (H - PAD.top - PAD.bottom);

  /** A line through the values that are numbers, broken where a day has none. */
  function path(values, lo, hi) {
    let d = "";
    let pen = false;
    values.forEach((v, i) => {
      if (v === null || v === undefined) return (pen = false);
      d += `${pen ? "L" : "M"}${xOf(i, values.length).toFixed(1)},${yOf(v, lo, hi).toFixed(1)}`;
      pen = true;
    });
    return d;
  }

  /** The vertical change lines, none when the viewer hid them. */
  function markerLines(days, markers, hidden) {
    if (hidden) return [];
    const at = new Map(days.map((d, i) => [d.day, i]));
    return markers.filter((mk) => at.has(mk.day)).map((mk) => svg("line", { class: `stats-marker${mk.dashed ? " dashed" : ""}`, x1: xOf(at.get(mk.day), days.length), x2: xOf(at.get(mk.day), days.length), y1: PAD.top, y2: H - PAD.bottom }));
  }

  function frame(days, labels) {
    const out = [svg("line", { class: "stats-axis", x1: PAD.left, x2: W - PAD.right, y1: H - PAD.bottom, y2: H - PAD.bottom })];
    for (const [label, y] of labels) out.push(svg("text", { class: "stats-tick", x: PAD.left - 4, y: y + 4, "text-anchor": "end" }, label));
    if (days.length) {
      out.push(svg("text", { class: "stats-tick", x: PAD.left, y: H - 6 }, dateOf(days[0].day)));
      out.push(svg("text", { class: "stats-tick", x: W - PAD.right, y: H - 6, "text-anchor": "end" }, dateOf(days[days.length - 1].day)));
    }
    return out;
  }

  /** One measure's chart: its 7-day line, a dot per day with records, its target and its change markers. */
  function detailChart(m, days, hidden) {
    const line = days.map((d) => d.value);
    const dots = new Map(m.points.map((p) => [p.day, p.value]));
    const daily = days.map((d) => (dots.has(d.day) ? dots.get(d.day) : null));
    const all = [...line, ...daily, m.target].filter((v) => v !== null && v !== undefined);
    let lo = all.length ? Math.min(...all) : 0;
    let hi = all.length ? Math.max(...all) : 1;
    if (hi === lo) [lo, hi] = lo >= 0 ? [0, hi > 0 ? hi * 1.1 : 1] : [lo - 1, hi + 1];
    if (lo > 0 && lo < (hi - lo) * 0.5) lo = 0;
    const mid = (lo + hi) / 2;
    const real = line.filter((v) => v !== null);
    const marked = m.markers.filter((mk) => days.some((d) => d.day === mk.day)).length;
    const label = real.length ? `${m.label} over ${days.length} days: the 7-day value is ${shown(m, real[real.length - 1])} now, between ${shown(m, Math.min(...real))} and ${shown(m, Math.max(...real))}; ${marked} days with changes${hidden ? ", their lines hidden" : " marked"}` : `${m.label}: no data in this window`;
    return svg(
      "svg",
      { class: "stats-chart", viewBox: `0 0 ${W} ${H}`, role: "img", "aria-label": label },
      ...frame(days, [[shown(m, lo), yOf(lo, lo, hi)], [shown(m, mid), yOf(mid, lo, hi)], [shown(m, hi), yOf(hi, lo, hi)]]),
      ...markerLines(days, m.markers, hidden),
      m.target !== null ? svg("line", { class: "stats-target", x1: PAD.left, x2: W - PAD.right, y1: yOf(m.target, lo, hi), y2: yOf(m.target, lo, hi) }) : null,
      svg("path", { class: "stats-line stats-line-0", d: path(line, lo, hi) }),
      ...daily.map((v, i) => (v === null ? null : svg("circle", { class: "stats-dot", cx: xOf(i, days.length), cy: yOf(v, lo, hi), r: 2 }))),
    );
  }

  // ---------- the screen: each part takes ui, screen()'s arguments as { h, report, view, redraw, lines, filters }, report being the one the filters leave, with whole and picks (screen) ----------

  /** Opens a page: the rows, a card's detail (key: the card) or Compare (key: a measure to start with), at the top with focus on its first control. */
  function openPage(ui, page, key = null) {
    const { report, view } = ui;
    view.page = page;
    view.day = null;
    view.menu = null;
    if (page === "detail") {
      view.key = key;
      view.window = report.measures.find((m) => cardOf(m) === key)?.key || key;
    }
    if (page === "compare" && key) view.picked = [key];
    const focus = page === "rows" ? '[data-action="compare"]' : '[data-action="back"]';
    ui.redraw({ top: true, focus });
  }

  /** A handler that changes the view on the same page; focus goes back to the control that made the change (by its data-action and data-key), as a redraw replaces it. */
  function changeView(ui, change, action, key) {
    return () => {
      Object.assign(ui.view, change);
      ui.redraw({ focus: `[data-action="${action}"][data-key="${key}"]` });
    };
  }

  /** A row of toggle buttons, one per [value, name] choice, the current one pressed. */
  function segments(ui, label, action, choices, current, pick) {
    const button = ([value, name]) =>
      ui.h("button", { type: "button", "data-action": action, "data-key": String(value), "aria-pressed": String(value === current), onclick: () => pick(value) }, name);
    return ui.h("div", { class: "segments stats-switch", role: "group", "aria-label": label }, choices.map(button));
  }

  function weeksSwitch(ui) {
    const choices = SPANS.map((weeks) => [weeks, `${weeks} wk`]);
    return segments(ui, "Window", "weeks", choices, ui.view.weeks, (weeks) => changeView(ui, { weeks, day: null }, "weeks", weeks)());
  }

  function backButton(ui) {
    return ui.h("button", { type: "button", class: "small", "data-action": "back", onclick: () => openPage(ui, "rows") }, "All stats");
  }

  /** What 100 means on Compare's index for a measure on these days: its best (a grade of 5, 100%) when it has one, else its first value. */
  function hundredOf(m, values, days) {
    if (m.best !== null) return `${shown(m, m.best)}, its best`;
    const i = values.findIndex((v) => v !== null && v !== undefined && v !== 0);
    return i < 0 ? "its first value" : `${shown(m, values[i])}, its value on ${dateOf(days[i].day)}`;
  }

  /** The chart in a box with a popover of one day: a tap, the pointer, or focus and the arrow keys (Home, End; Escape closes it) pick the nearest day, and linesOf(i) gives its lines, the date first; a line given as { text, class } is bold in that class's color. To a screen reader the chart is a slider over the days, each day's lines its value. */
  function withPopover(h, chart, dayCount, linesOf) {
    const last = dayCount - 1;
    const tip = h("div", { class: "stats-tip", "aria-hidden": "true" }); // the slider's value says it
    tip.hidden = true;
    const hover = svg("line", { class: "stats-hover", x1: 0, x2: 0, y1: PAD.top, y2: H - PAD.bottom, visibility: "hidden" });
    chart.append(hover);
    chart.setAttribute("role", "slider");
    chart.setAttribute("tabindex", "0");
    chart.setAttribute("aria-valuemin", "0");
    chart.setAttribute("aria-valuemax", String(Math.max(0, last)));
    chart.setAttribute("aria-valuenow", String(Math.max(0, last)));
    const textOf = (line) => (typeof line === "string" ? line : line.text);
    chart.setAttribute("aria-valuetext", dayCount ? linesOf(last).map(textOf).join(". ") : "No days");
    let shownDay = -1; // none
    const place = (x) => {
      // Beside the day on the side with room, inside the chart's width.
      const boxWidth = tip.parentNode?.clientWidth || 0;
      const tipWidth = tip.offsetWidth || 0;
      const dayX = (x / W) * boxWidth;
      const left = dayX > boxWidth / 2 ? dayX - tipWidth : dayX;
      tip.style.left = `${Math.max(0, Math.min(boxWidth - tipWidth, left))}px`;
    };
    const show = (i) => {
      if (!dayCount || !Number.isFinite(i)) return; // a chart not laid out yet is 0 wide: no day under the pointer
      const day = Math.max(0, Math.min(last, i));
      if (day === shownDay && !tip.hidden) return; // the same day: nothing to redraw or announce
      shownDay = day;
      const x = xOf(day, dayCount);
      hover.setAttribute("x1", x);
      hover.setAttribute("x2", x);
      hover.setAttribute("visibility", "visible");
      const lines = linesOf(day);
      tip.replaceChildren(h("strong", {}, textOf(lines[0])), ...lines.slice(1).map((line) => (typeof line === "string" ? h("span", {}, line) : h("strong", { class: line.class }, line.text))));
      chart.setAttribute("aria-valuenow", String(day));
      chart.setAttribute("aria-valuetext", lines.map(textOf).join(". "));
      tip.hidden = false;
      place(x);
    };
    const hide = () => {
      shownDay = -1;
      tip.hidden = true;
      hover.setAttribute("visibility", "hidden");
    };
    const dayUnder = (event) => {
      const box = chart.getBoundingClientRect();
      const x = ((event.clientX - box.left) / box.width) * W;
      return Math.round(((x - PAD.left) / (W - PAD.left - PAD.right)) * last);
    };
    chart.addEventListener("pointermove", (event) => show(dayUnder(event)));
    chart.addEventListener("pointerdown", (event) => {
      show(dayUnder(event));
      if (event.pointerType === "touch") chart.focus({ preventScroll: true }); // so a tap elsewhere closes it, where a tap does not focus
    });
    chart.addEventListener("pointerleave", (event) => event.pointerType !== "touch" && hide()); // a tap's popover stays until the focus leaves
    chart.addEventListener("focus", () => shownDay < 0 && show(last));
    chart.addEventListener("blur", hide);
    chart.addEventListener("keydown", (event) => {
      if (event.key === "Escape" && shownDay >= 0) {
        event.preventDefault();
        return hide();
      }
      const from = shownDay < 0 ? last : shownDay; // after the mouse left, from the last day
      const to = { ArrowLeft: from - 1, ArrowRight: from + 1, Home: 0, End: last }[event.key];
      if (to === undefined) return;
      event.preventDefault();
      show(to);
    });
    return h("div", { class: "stats-plot" }, [chart, tip]);
  }

  /** One menu's values as checkboxes, each with its PRs and golem runs over all work; a tick picks it at once. */
  function filterValues(ui, field) {
    const { h, filters, picks } = ui;
    const picked = picks[field.key] || [];
    // An unpicked value that no record holds is gone after the redraw: then its menu's button takes the focus, or the first menu's.
    const focusAfter = (next, value) => {
      const menu = StatsSums.choices(ui.whole.records, { ...picks, [field.key]: next }).find((f) => f.key === field.key);
      const i = menu ? menu.values.findIndex((v) => v.value === value) : -1;
      if (i >= 0) return `[data-action="filter-value"][data-key="${field.key}:${i}"]`;
      return menu ? `[data-action="filter"][data-key="${field.key}"]` : '[data-action="filter"]';
    };
    const item = (v, i) => {
      const isPicked = picked.includes(v.value);
      const next = isPicked ? picked.filter((value) => value !== v.value) : [...picked, v.value];
      const key = `${field.key}:${i}`;
      const onchange = () => {
        filters.keep({ ...filters.picks, [field.key]: next });
        ui.redraw({ focus: focusAfter(next, v.value) });
      };
      const box = h("input", { type: "checkbox", "data-action": "filter-value", "data-key": key, checked: isPicked, onchange });
      return h("label", { class: "stats-filter-value" }, [box, h("span", {}, v.label), h("span", { class: "note" }, v.n.toLocaleString())]);
    };
    return h("div", { class: "stats-filter-values", role: "group", "aria-label": `${field.label}, each with its PRs and golem runs over all work` }, field.values.map(item));
  }

  /** The filters, at the top of every page: a button per menu, the open one's values under them, and what the picks leave. */
  function filterBar(ui) {
    const { h, report, whole, view, picks, filters } = ui;
    if (!whole.records) return whole.areRecordsLeftOut ? h("p", { class: "note" }, "These Stats were too big to send with their filters. The desktop has them.") : null;
    const fields = StatsSums.choices(whole.records, picks);
    const button = (field) => {
      const names = field.values.filter((v) => picks[field.key]?.includes(v.value)).map((v) => v.label);
      const isOpen = view.menu === field.key;
      const toggle = changeView(ui, { menu: isOpen ? null : field.key }, "filter", field.key);
      return h("button", { type: "button", class: `small stats-filter${names.length ? " active" : ""}`, "data-action": "filter", "data-key": field.key, "aria-expanded": String(isOpen), onclick: toggle }, [
        h("span", { class: "stats-filter-name" }, `${field.label}: `),
        h("span", { class: "stats-filter-picked" }, names.length > 1 ? `${names.length} picked` : names[0] || "All"),
      ]);
    };
    const clear = () => {
      filters.keep({});
      view.menu = null;
      ui.redraw({ focus: '[data-action="filter"]' });
    };
    const open = fields.find((field) => field.key === view.menu);
    return h("section", { class: "stats-filters", "aria-label": "Filters" }, [
      h("div", { class: "stats-filter-bar" }, [...fields.map(button), report.matched ? h("button", { type: "button", class: "small", "data-action": "clear-filters", onclick: clear }, "Clear filters") : null]),
      open ? filterValues(ui, open) : null,
      report.matched ? h("p", { class: "note" }, `${StatsSums.leftInWords(report.matched)}. A PR counts under the golem that made it. Targets and change marks are for all work.`) : null,
    ]);
  }

  /** Hide change lines: the viewer's choice, kept by the app (ui.lines). */
  function hideLinesBox(ui) {
    const focus = '[data-action="hide-lines"][data-key="lines"]';
    const box = ui.h("input", {
      type: "checkbox",
      "data-action": "hide-lines",
      "data-key": "lines",
      checked: ui.lines.hidden,
      onchange: (event) => {
        ui.lines.hide(event.target.checked);
        ui.redraw({ focus });
      },
    });
    return ui.h("label", { class: "stats-hide-lines" }, [box, " Hide change lines"]);
  }

  /** A card's or a compare set's AI summary, under the id golemd keeps it by: the card's key (a fix family's, for all its windows) or compare:<keys>. */
  function summarySection(ui, id) {
    const { h } = ui;
    if (ui.report.matched) return h("p", { class: "note" }, "The AI summary is for all work: clear the filters to read it.");
    const kept = ui.report.summaries[id];
    const out = [h("h3", {}, "AI summary")];
    if (kept?.hidden) out.push(h("p", { class: "note" }, "A workspace sends names only, so summaries show on the desktop."));
    else if (kept?.text) {
      const made = `${kept.model || "Sonnet"}, ${stamp(kept.madeAt)}, data as of ${String(kept.dataAsOf || "").slice(0, 10)}`;
      out.push(h("p", { class: "stats-summary-text" }, kept.text));
      out.push(h("p", { class: "note" }, `${made}. It names changes that could have contributed, never a cause.`));
    } else {
      const none = id.startsWith("compare:") ? "No summary of these yet: Summarize these on the desktop makes one." : "No summary yet: one is made each day.";
      out.push(h("p", { class: "note" }, none));
    }
    if (kept?.refused) {
      const stays = kept.text ? "; this one stays" : "";
      out.push(h("p", { class: "note stats-refused" }, `The last try (${stamp(kept.triedAt)}) was refused: ${kept.refused}${stays}.`));
    }
    return h("section", { class: "stats-summary" }, out);
  }

  /** The changes on a marked day, with why each could have moved these measures (keys); with 2 or more, which of them. */
  function dayChanges(ui, day, markers, keys) {
    const { h, report } = ui;
    const ids = new Set(markers.filter((marker) => marker.day === day).flatMap((marker) => marker.changes));
    const list = report.changes.filter((change) => ids.has(change.id));
    const untied = report.untied[day] || 0;
    const nameOf = (key) => report.measures.find((m) => m.key === key)?.label || key;
    const item = (change) => {
      const ties = change.ties.filter((tie) => tie.measures.some((key) => keys.includes(key)));
      const tiedKeys = [...new Set(ties.flatMap((tie) => tie.measures.filter((key) => keys.includes(key))))];
      const which = keys.length > 1 ? ` (${tiedKeys.map(nameOf).join(", ")})` : "";
      const times = change.count > 1 ? `, ${change.count} of them` : "";
      const why = ties.map((tie) => tie.why).join("; ");
      return h("li", {}, [h("strong", {}, change.title), h("span", { class: "note" }, ` ${change.kind}${times}${which}: ${why}`)]);
    };
    const others = `${untied} other merge${untied === 1 ? "" : "s"} that day tied to no measure, so not drawn.`;
    return h("div", { class: "stats-day" }, [
      h("h3", {}, `Changes on ${dateOf(day)}`),
      list.length ? h("ul", {}, list.map(item)) : h("p", { class: "note" }, "No change tied to this measure that day."),
      untied ? h("p", { class: "note" }, others) : null,
    ]);
  }

  /** A button per marked day in the window, newest first; a tap shows or hides that day's changes. */
  function markerButtons(ui, days, markers) {
    const { h, view } = ui;
    const inWindow = new Set(days.map((d) => d.day));
    const marked = markers.filter((marker) => inWindow.has(marker.day)).sort((a, b) => b.day.localeCompare(a.day));
    if (!marked.length) return h("p", { class: "note" }, "No change tied to this measure in the window.");
    const button = (marker) => {
      const open = view.day === marker.day;
      const name = `${dateOf(marker.day)}: ${marker.count} change${marker.count === 1 ? "" : "s"}${marker.dashed ? ", counting" : ""}`;
      const toggle = changeView(ui, { day: open ? null : marker.day }, "marker", marker.day);
      return h("button", { type: "button", class: "small", "data-action": "marker", "data-key": marker.day, "aria-pressed": String(open), onclick: toggle }, name);
    };
    return h("div", { class: "stats-markers", role: "group", "aria-label": "Days with changes" }, marked.map(button));
  }

  /** A card's row: this week, the 3 weeks before and the change, better or worse. */
  function row(ui, m) {
    const { h } = ui;
    const change =
      m.change === null
        ? h("span", { class: "note stats-row-change" }, m.thin ? "too few to compare" : "no change yet")
        : h("span", { class: `stats-row-change stats-${m.verdict}` }, `${signed(m, m.change)}, ${m.verdict}`);
    return h("button", { type: "button", class: "stats-row", "data-key": cardOf(m), onclick: () => openPage(ui, "detail", cardOf(m)) }, [
      h("span", { class: "stats-row-name" }, [cardName(m), m.family ? h("span", { class: "note" }, ` in ${m.window}`) : null]),
      h("span", { class: "stats-row-figure" }, shown(m, m.thisWeek.value)),
      h("span", { class: "note stats-row-before" }, `before ${shown(m, m.before.value)}`),
      change,
    ]);
  }

  /** The first page: a row per card, in groups. */
  function listPage(ui) {
    const { h, report } = ui;
    const stale = report.stale ? `; the desktop could not rebuild it: ${report.stale}` : "";
    const group = (g) => h("section", { class: "stats-group" }, [h("h3", { class: "subgroup" }, g.name), h("div", { class: "stats-rows" }, g.rows.map((m) => row(ui, m)))]);
    return [
      h("p", { class: "note" }, `This week against the 3 weeks before, as of ${stamp(report.asOf)}${stale}. Tap one for its chart.`),
      h("button", { type: "button", class: "small", "data-action": "compare", onclick: () => openPage(ui, "compare") }, "Compare measures"),
      ...groups(report).map(group),
    ];
  }

  /** A card's page: this week against before, its window switches, its chart with the popover, the days with changes and its AI summary. */
  function detailPage(ui) {
    const { h, report, view } = ui;
    const members = report.measures.filter((m) => cardOf(m) === view.key);
    if (!members.length) return [h("p", { class: "note" }, "No such measure."), backButton(ui)];
    const m = members.find((member) => member.key === view.window) || members[0];
    const days = windowOf(m, view.weeks);
    const better = `${m.better === "lower" ? "Lower" : "Higher"} is better${m.target !== null ? `; target ${shown(m, m.target)}` : ""}`;
    const pickWindow = (key) => changeView(ui, { window: key, day: null }, "window", key)();
    const windows = members.length > 1 ? segments(ui, "Fix window", "window", members.map((member) => [member.key, member.window]), m.key, pickWindow) : null;
    const linesOfDay = (i) => {
      const d = days[i];
      const dot = m.points.find((p) => p.day === d.day);
      return [dateOf(d.day), { text: `${m.lineLabel}: ${shown(m, d.value)}`, class: "stats-tip-line" }, dot ? { text: `${m.dotLabel}: ${shown(m, dot.value)}`, class: "stats-tip-dot" } : null].filter(Boolean);
    };
    return [
      h("div", { class: "stats-head" }, [backButton(ui), h("button", { type: "button", class: "small", "data-action": "compare-with", onclick: () => openPage(ui, "compare", m.key) }, "Compare with…")]),
      h("h2", { class: "group" }, cardName(m)),
      h("p", { class: "note" }, `${m.note}. ${better}.`),
      h("p", { class: "stats-versus" }, [
        h("span", { class: "stats-row-figure" }, shown(m, m.thisWeek.value)),
        h("span", { class: "note" }, ` this week (n ${m.thisWeek.n}), ${shown(m, m.before.value)} the 3 weeks before (n ${m.before.n})`),
        m.thin ? h("span", { class: "note" }, ", too few to compare") : null,
        m.change === null ? null : h("span", { class: `stats-${m.verdict}` }, ` ${signed(m, m.change)}, ${m.verdict}`),
      ]),
      windows,
      weeksSwitch(ui),
      withPopover(h, detailChart(m, days, ui.lines.hidden), days.length, linesOfDay),
      hideLinesBox(ui),
      h("p", { class: "note" }, `Line: the ${m.lineLabel.toLowerCase()}. Dots: the ${m.dotLabel.toLowerCase()}, on each day with records. Markers: changes that could have moved it, dashed where they change how it is counted.`),
      markerButtons(ui, days, m.markers),
      view.day ? dayChanges(ui, view.day, m.markers, [m.key]) : null,
      summarySection(ui, view.key), // a fix family's summary is under the family's key, as golemd keeps it
    ];
  }

  /** Compare's days: every day in a picked measure's window, by date and in order, the last `weeks` weeks of them; so each line is drawn on its own dates. */
  function sharedDays(measures, weeks) {
    const all = new Set(measures.flatMap((m) => windowOf(m, weeks).map((d) => d.day)));
    return [...all].sort().slice(-weeks * 7).map((day) => ({ day }));
  }

  /** A measure's 7-day values on these days; a day it has no value for is null. */
  function valuesOn(m, days) {
    const byDay = new Map(m.rolling.map((d) => [d.day, d.value]));
    return days.map((d) => (byDay.has(d.day) ? byDay.get(d.day) : null));
  }

  /** Compare's checkboxes: any measure, up to 3. */
  function comparePicker(ui) {
    const { h, report, view } = ui;
    const item = (m) => {
      const on = view.picked.includes(m.key);
      const picked = on ? view.picked.filter((key) => key !== m.key) : [...view.picked, m.key].slice(0, COMPARE_MAX);
      const box = h("input", { type: "checkbox", "data-action": "pick", "data-key": m.key, checked: on, disabled: !on && view.picked.length >= COMPARE_MAX, onchange: changeView(ui, { picked, day: null }, "pick", m.key) });
      return h("label", { class: "stats-pick-item" }, [box, ` ${m.label}`]);
    };
    return h("fieldset", { class: "stats-pick" }, [h("legend", {}, `Measures, up to ${COMPARE_MAX}`), ...report.measures.map(item)]);
  }

  /** Compare's chart: each picked measure indexed to 100 at its best or else its first value, or each on its own scale, with the change lines and a cursor on the day read. */
  function compareChart(ui, picked, days, scaled, cursorDay, hundreds) {
    const eachOnOwnScale = ui.view.scale === "own";
    const real = scaled.flat().filter((v) => v !== null);
    let lo = eachOnOwnScale ? 0 : Math.min(100, ...real);
    let hi = eachOnOwnScale ? 1 : Math.max(100, ...real);
    if (hi === lo) [lo, hi] = [lo - 1, hi + 1];
    const ticks = eachOnOwnScale
      ? [["low", yOf(0, 0, 1)], ["high", yOf(1, 0, 1)]]
      : [[lo.toFixed(0), yOf(lo, lo, hi)], ["100", yOf(100, lo, hi)], [hi.toFixed(0), yOf(hi, lo, hi)]];
    const how = eachOnOwnScale ? "each on its own scale, lowest to highest" : `each as an index: ${picked.map((m, k) => `${m.label} 100 = ${hundreds[k]}`).join(", ")}`;
    const cursor = svg("line", { class: "stats-cursor", x1: xOf(cursorDay, days.length), x2: xOf(cursorDay, days.length), y1: PAD.top, y2: H - PAD.bottom });
    const chart = svg(
      "svg",
      { class: "stats-chart", viewBox: `0 0 ${W} ${H}`, role: "img", "aria-label": `${picked.map((m) => m.label).join(", ")} over ${days.length} days, ${how}` },
      ...frame(days, ticks),
      ...markerLines(days, picked.flatMap((m) => m.markers), ui.lines.hidden),
      eachOnOwnScale ? null : svg("line", { class: "stats-target", x1: PAD.left, x2: W - PAD.right, y1: yOf(100, lo, hi), y2: yOf(100, lo, hi) }),
      ...scaled.map((line, i) => svg("path", { class: `stats-line stats-line-${i}`, d: path(line, lo, hi) })),
      cursor,
    );
    return { chart, cursor };
  }

  /** Compare: up to 3 measures on one chart over the same dates, a slider and readout for a day, that day's changes and the set's AI summary. */
  function comparePage(ui) {
    const { h, report, view } = ui;
    const picked = view.picked.map((key) => report.measures.find((m) => m.key === key)).filter(Boolean);
    const head = [h("div", { class: "stats-head" }, [backButton(ui)]), comparePicker(ui)];
    if (!picked.length) return [...head, h("p", { class: "note" }, "Pick a measure, or 2 to 3 to see how they moved together.")];
    const days = sharedDays(picked, view.weeks);
    const values = picked.map((m) => valuesOn(m, days));
    const indexes = values.map((v, k) => indexed(v, picked[k].best));
    const hundreds = picked.map((m, k) => hundredOf(m, values[k], days));
    const scaled = view.scale === "own" ? values.map(ownScale) : indexes;
    const markers = picked.flatMap((m) => m.markers);
    // The day read: the one picked if it is in this window, else the last (view.day is left as is).
    const pickedDay = view.day ? days.findIndex((d) => d.day === view.day) : -1;
    const dayRead = pickedDay < 0 ? Math.max(0, days.length - 1) : pickedDay;
    const { chart, cursor } = compareChart(ui, picked, days, scaled, dayRead, hundreds);
    const dateAt = (i) => (days[i] ? dateOf(days[i].day) : "No days");
    const valueLines = (i) =>
      picked.map((m, k) => `${m.label}: ${shown(m, values[k][i])}${indexes[k][i] === null ? "" : `, index ${indexes[k][i].toFixed(0)}`}`);
    const readoutOf = (i) => [h("strong", {}, dateAt(i)), ...valueLines(i).map((line, k) => h("span", { class: `stats-key stats-key-${k}` }, line))];
    const readout = h("div", { class: "stats-readout" }, readoutOf(dayRead));
    // Dragging moves the cursor and readout in place (a redraw mid-drag would end it); letting go shows that day's changes.
    const slider = h("input", {
      type: "range",
      class: "stats-slider",
      min: "0",
      max: String(Math.max(0, days.length - 1)),
      value: String(dayRead),
      "data-action": "day",
      "data-key": "slider",
      "aria-label": "Day to read",
      "aria-valuetext": dateAt(dayRead),
      oninput: (event) => {
        const i = Number(event.target.value);
        cursor.setAttribute("x1", xOf(i, days.length));
        cursor.setAttribute("x2", xOf(i, days.length));
        readout.replaceChildren(...readoutOf(i));
        event.target.setAttribute("aria-valuetext", dateAt(i));
      },
      onchange: (event) => changeView(ui, { day: days[Number(event.target.value)]?.day || null }, "day", "slider")(),
    });
    const readDay = days[dayRead]?.day;
    const keys = picked.map((m) => m.key);
    const pickScale = (scale) => changeView(ui, { scale }, "scale", scale)();
    return [
      ...head,
      segments(ui, "Scale", "scale", [["index", "Indexed to 100"], ["own", "Own scale"]], view.scale, pickScale),
      weeksSwitch(ui),
      withPopover(h, chart, days.length, (i) => [dateAt(i), ...valueLines(i)]),
      hideLinesBox(ui),
      h("ul", { class: "stats-legend-list" }, picked.map((m, i) => h("li", { class: `stats-key stats-key-${i}` }, `${m.label}: ${m.better} is better${view.scale === "own" ? "" : `, 100 = ${hundreds[i]}`}`))),
      slider,
      readout,
      markers.some((marker) => marker.day === readDay) ? dayChanges(ui, readDay, markers, keys) : null,
      picked.length > 1 ? summarySection(ui, `compare:${[...keys].sort().join(",")}`) : null,
    ];
  }

  /** The Stats screen for one report, drawn with the app's h(); view ({ page: rows | detail | compare, key, window, weeks, picked, scale, day, menu }) changes in place, then redraw({ top, focus }): top on a new page, focus the control to put focus back on. lines: { hidden, hide(on) }, the viewer's choice to hide the change lines, and filters: { picks: { field: [values] }, keep(picks) }, both kept by the app. */
  function screen(h, whole, view, redraw, lines = { hidden: false, hide() {} }, filters = { picks: {}, keep() {} }) {
    // A pick kept for a menu these Stats do not have would leave nothing, with no menu to undo it.
    const known = new Set((whole.records?.fields || []).map((field) => field.key));
    const picks = Object.fromEntries(Object.entries(StatsSums.active(filters.picks)).filter(([key]) => known.has(key)));
    const ui = { h, report: StatsSums.filtered(whole, picks), whole, view, redraw, lines, filters, picks };
    const pages = { detail: detailPage, compare: comparePage };
    const page = Object.hasOwn(pages, view.page) ? pages[view.page] : listPage;
    return h("div", { class: "stats" }, [filterBar(ui), ...page(ui)]);
  }

  /** A new screen's state: the rows, 12 weeks, indexed, no filter menu open. */
  const newView = () => ({ page: "rows", key: null, window: null, weeks: 12, picked: [], scale: "index", day: null, menu: null });

  return { expand, groups, shown, indexed, ownScale, windowOf, screen, newView, SPANS, COMPARE_MAX };
});
