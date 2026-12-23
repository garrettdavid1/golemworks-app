// Stats' sums, the same in gw stats and on the Stats page (docs/architecture.md "Stats"): a measure's items as days, 7-day values and weeks, and a report summed again over the records the filters leave.
(function (root, factory) {
  if (typeof module === "object" && module.exports) module.exports = factory();
  else root.StatsSums = factory();
})(typeof self !== "undefined" ? self : this, () => {
  "use strict";
  const DAY_MS = 24 * 60 * 60 * 1000;
  // With a filter on, a side with fewer records than this is not called better or worse (gw analytics' THIN).
  const THIN = 5;
  // A pick for the records that hold no value for a field.
  const NOT_RECORDED = "";

  const mean = (values) => (values.length ? values.reduce((a, b) => a + b, 0) / values.length : null);
  const quantile = (values, q) => {
    if (!values.length) return null;
    const sorted = [...values].sort((a, b) => a - b);
    const pos = (sorted.length - 1) * q;
    const lo = Math.floor(pos);
    return sorted[lo] + (sorted[Math.min(lo + 1, sorted.length - 1)] - sorted[lo]) * (pos - lo);
  };
  const AGGREGATES = {
    median: (items) => quantile(items.map((i) => i.value), 0.5),
    mean: (items) => mean(items.map((i) => i.value)),
    // Each item is one count (1): the day's or window's total.
    sum: (items) => items.reduce((n, i) => n + i.value, 0),
    // Items are 1 (it counts) or 0; the share in percent.
    rate: (items) => (items.length ? (100 * items.reduce((n, i) => n + i.value, 0)) / items.length : null),
    // Each item is { num, den }: the sums' ratio, so one tiny PR cannot swing it.
    ratio: (items) => {
      const den = items.reduce((n, i) => n + i.den, 0);
      return den ? items.reduce((n, i) => n + i.num, 0) / den : null;
    },
  };

  /** A time's day in this computer's zone, YYYY-MM-DD. */
  const dayOf = (at) => {
    const d = new Date(at);
    return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
  };
  const round = (v, precision) => (v === null ? null : Math.round(v * 10 ** precision) / 10 ** precision);
  const msOf = (item) => (typeof item.at === "number" ? item.at : Date.parse(item.at));

  /** One measure's daily points, the 7 days ending each day, the last four weeks (oldest first) and this week against the three before. An item's day is its own when it has one, else its time's. */
  function sumUp(m, list, { days, now }) {
    const value = (these) => {
      const v = AGGREGATES[m.aggregate](these);
      return v === null ? null : round(v / (m.scale || 1), m.precision + 2);
    };
    const byDay = new Map();
    for (const item of list) {
      const day = item.day || dayOf(item.at);
      if (!byDay.has(day)) byDay.set(day, []);
      byDay.get(day).push(item);
    }
    const dayList = days.map((day) => ({ day, items: byDay.get(day) || [] }));
    const points = dayList.filter((d) => d.items.length).map((d) => ({ day: d.day, value: value(d.items), n: d.items.length }));
    const rolling = dayList.map((d, i) => {
      const these = dayList.slice(Math.max(0, i - 6), i + 1).flatMap((x) => x.items);
      return { day: d.day, value: value(these), n: these.length };
    });
    const span = (from, to) => list.filter((item) => msOf(item) >= from && msOf(item) < to);
    const weeks = [3, 2, 1, 0].map((w) => {
      const to = now - w * 7 * DAY_MS + 1;
      const these = span(to - 7 * DAY_MS, to);
      return { from: new Date(to - 7 * DAY_MS).toISOString(), to: new Date(to - 1).toISOString(), value: value(these), n: these.length };
    });
    const earlier = span(now + 1 - 28 * DAY_MS, now + 1 - 7 * DAY_MS);
    const thisWeek = weeks[3];
    // A sum over 3 weeks is read per week, so it compares with this week's sum.
    const before = { value: m.aggregate === "sum" ? round(value(earlier) / 3, m.precision + 2) : value(earlier), n: earlier.length };
    const change = thisWeek.value === null || before.value === null ? null : round(thisWeek.value - before.value, m.precision);
    const verdict = change === null ? null : change === 0 ? "same" : (change < 0) === (m.better === "lower") ? "better" : "worse";
    return { thisWeek, before, change, verdict, weeks, points, rolling };
  }

  /** The picks that filter: { field: [values] } without fields left at All. */
  const active = (picks) => Object.fromEntries(Object.entries(picks || {}).filter(([, values]) => Array.isArray(values) && values.length));

  /** A record's values for a field; none: [NOT_RECORDED]. A run can hold several (the repos of its PRs). */
  function valuesOf(records, rec, f) {
    const held = rec[1 + f];
    const list = Array.isArray(held) ? held : held === null || held === undefined ? [] : [held];
    return list.length ? list.map((i) => records.fields[f].values[i].value) : [NOT_RECORDED];
  }

  /** Which records match every field picked, one of its values each. A picked field this report has no records of matches none. */
  function matching(records, picks) {
    const wanted = Object.entries(active(picks)).map(([key, values]) => [records.fields.findIndex((f) => f.key === key), new Set(values)]);
    return records.list.map((rec) => wanted.every(([f, values]) => f >= 0 && valuesOf(records, rec, f).some((v) => values.has(v))));
  }

  const tally = (list, keep = () => true) => list.reduce((n, rec, i) => (keep(i) && n[rec[0]]++, n), { pr: 0, run: 0 });

  /** The report over the records that match the picks: every measure summed again, thin where a side is too small for better or worse, and matched ({ pr, run, of: { pr, run } }). No picks: the report itself. */
  function filtered(report, picks) {
    const records = report?.records;
    if (!records || !Object.keys(active(picks)).length) return report;
    const isMatch = matching(records, picks);
    const days = records.days;
    const now = Date.parse(report.asOf);
    const measures = report.measures.map((m) => {
      const { aggregate, rows } = records.items[m.key];
      const list = [];
      for (const [rec, at, day, value, den] of rows) if (isMatch[rec]) list.push(aggregate === "ratio" ? { at, day: days[day], num: value, den } : { at, day: days[day], value });
      const sums = sumUp({ ...m, aggregate }, list, { days, now });
      // A week with no merges is a real 0, so a count needs enough only before.
      const thin = sums.before.n < THIN || (aggregate !== "sum" && sums.thisWeek.n < THIN);
      return { ...m, ...sums, ...(thin ? { change: null, verdict: null, thin } : {}) };
    });
    return { ...report, measures, matched: { ...tally(records.list, (i) => isMatch[i]), of: tally(records.list) } };
  }

  /** The dropdowns, for the fields offered or picked (all: every field a record holds): each field's values with how many records hold each, most first, Not recorded last. A picked value stays listed when no record holds it now, so it can be unpicked. */
  function choices(records, picks = {}, { all = false } = {}) {
    return records.fields.flatMap((field, f) => {
      if (!active(picks)[field.key] && !(field.values.length && (all || field.offered))) return [];
      const counts = new Map();
      for (const rec of records.list) for (const v of valuesOf(records, rec, f)) counts.set(v, (counts.get(v) || 0) + 1);
      for (const v of active(picks)[field.key] || []) if (!counts.has(v)) counts.set(v, 0);
      const labels = new Map(field.values.map((v) => [v.value, v.label]));
      const label = (v) => (v === NOT_RECORDED ? "Not recorded" : labels.get(v) || v);
      const values = [...counts].map(([value, n]) => ({ value, label: label(value), n })).sort((a, b) => (a.value === NOT_RECORDED) - (b.value === NOT_RECORDED) || b.n - a.n || a.label.localeCompare(b.label));
      return [{ key: field.key, label: field.label, values }];
    });
  }

  /** The picks in words: "Model: Opus 5.5, Not recorded; Effort: High". */
  const inWords = (records, picks) =>
    choices(records, picks)
      .filter((f) => active(picks)[f.key])
      .map((f) => `${f.label}: ${f.values.filter((v) => picks[f.key].includes(v.value)).map((v) => v.label).join(", ")}`)
      .join("; ");

  /** How many records the picks leave, in words. */
  const leftInWords = ({ pr, run, of }) => `${pr.toLocaleString("en-US")} of ${of.pr.toLocaleString("en-US")} PRs and ${run.toLocaleString("en-US")} of ${of.run.toLocaleString("en-US")} golem runs match`;

  return { AGGREGATES, THIN, NOT_RECORDED, quantile, mean, dayOf, sumUp, active, filtered, choices, inWords, leftInWords };
});
