// Stats' records (src/ops/stats-records.js recordsOf) packed for Mobile's sealed Stats record, and read back there for stats-sums.js to filter. One file in two places, byte for byte: golemworks src/shared/stats-pack.js and golemworks-hub public/vendor/golemworks/stats-pack.js.
(function (root, factory) {
  if (typeof module === "object" && module.exports) module.exports = factory();
  else root.StatsPack = factory();
})(typeof self !== "undefined" ? self : this, () => {
  "use strict";
  const WEEK_MS = 7 * 24 * 60 * 60 * 1000;
  // The sums read a time only for which of the last 4 weeks it is in, so a row carries that digit.
  const WEEKS = 4;
  const NO_WEEK = "-";
  const AGGREGATES = new Set(["median", "mean", "sum", "rate", "ratio"]);
  const KINDS = ["pr", "run"];
  // Records' fields and values, measures' rows, and measures' days, each far over what 26 weeks hold (about 2,600 records of 7 fields); more is not a Stats record, and would hang the phone.
  const MOST_VALUES = 200000;
  const MOST_ROWS = 200000;
  const MOST_DAYS = 200000;
  const ISO_TIME = /^\d{4}-\d{2}-\d{2}T/;

  const isIndex = (n, length) => Number.isSafeInteger(n) && n >= 0 && n < length;
  /** Each number less the one before it. */
  const steps = (numbers) => numbers.map((n, i) => n - (i ? numbers[i - 1] : 0));

  /** The records small enough to seal: the offered fields, each combination of kind and values once with how many records share it (groups), and each measure's rows as columns naming a group. The filters can tell no more apart, so the sums stay the same. */
  function pack(records, asOf) {
    const now = Date.parse(asOf);
    const offered = records.fields.map((field, f) => ({ field, f })).filter(({ field }) => field.offered);
    const numbers = new Map();
    const groups = [];
    const groupOf = records.list.map((rec) => {
      const values = [KINDS.indexOf(rec[0]), ...offered.map(({ f }) => rec[1 + f])];
      const id = JSON.stringify(values);
      if (!numbers.has(id)) numbers.set(id, groups.push([0, ...values]) - 1);
      groups[numbers.get(id)][0] += 1;
      return numbers.get(id);
    });
    const weekOf = (at) => {
      const week = Math.floor((now - at) / WEEK_MS);
      return isIndex(week, WEEKS) ? String(week) : NO_WEEK;
    };
    const items = {};
    for (const [key, { aggregate, rows }] of Object.entries(records.items)) {
      const kept = rows
        .filter(([, , day]) => day >= 0)
        .map(([rec, at, day, value, den]) => ({ group: groupOf[rec], week: weekOf(at), day, value, den })); // in the desktop's order, so the sums round alike
      const values = kept.map((row) => row.value);
      items[key] = {
        aggregate,
        days: steps(kept.map((row) => row.day)),
        groups: kept.map((row) => row.group),
        weeks: kept.map((row) => row.week).join(""),
        values: values.every((v) => v === 1) ? 1 : values,
        ...(aggregate === "ratio" ? { dens: kept.map((row) => row.den) } : {}),
      };
    }
    return { fields: offered.map(({ field }) => ({ key: field.key, label: field.label, values: field.values.map((v) => (v.label === v.value ? [v.value] : [v.value, v.label])) })), groups, items };
  }

  const fail = () => {
    throw new Error("not packed Stats records");
  };
  const need = (ok) => ok || fail();

  function fieldOf(field) {
    need(field && typeof field.key === "string" && !(field.key in {}) && typeof field.label === "string" && Array.isArray(field.values));
    const values = field.values.map((v) => {
      need(Array.isArray(v) && typeof v[0] === "string" && (v[1] === undefined || typeof v[1] === "string"));
      return { value: v[0], label: v[1] ?? v[0] };
    });
    return { key: field.key, label: field.label, offered: true, values };
  }

  function rowsOf(item, { now, days, groups, firstOf }) {
    need(item && AGGREGATES.has(item.aggregate) && Array.isArray(item.days) && Array.isArray(item.groups) && typeof item.weeks === "string");
    const n = item.days.length;
    const isRatio = item.aggregate === "ratio";
    const isColumn = (list) => Array.isArray(list) && list.length === n && list.every(Number.isFinite);
    need(item.groups.length === n && item.weeks.length === n && (item.values === 1 || isColumn(item.values)) && (!isRatio || isColumn(item.dens)));
    let day = 0;
    return item.days.map((step, i) => {
      day += step;
      need(isIndex(day, days.length) && isIndex(item.groups[i], groups.length));
      const week = item.weeks[i] === NO_WEEK ? null : Number(item.weeks[i]);
      need(week === null || isIndex(week, WEEKS));
      const at = week === null ? 0 : now - week * WEEK_MS;
      return [firstOf[item.groups[i]], at, day, item.values === 1 ? 1 : item.values[i], ...(isRatio ? [item.dens[i]] : [])];
    });
  }

  /** Packed records as recordsOf's shape again, for the days and measures of the report they came with; null when they are not that (nothing sent, or a newer shape). */
  function unpack(packed, { asOf, days, measures }) {
    try {
      const now = Date.parse(asOf);
      need(packed && typeof asOf === "string" && ISO_TIME.test(asOf) && Number.isFinite(now) && Array.isArray(packed.fields) && Array.isArray(packed.groups) && packed.items && days.length * measures.length <= MOST_DAYS);
      const fields = packed.fields.map(fieldOf);
      const isValue = (v, f) => v === null || (Array.isArray(v) ? v : [v]).every((i) => isIndex(i, fields[f].values.length));
      const list = [];
      let valuesLeft = MOST_VALUES;
      const firstOf = packed.groups.map((group) => {
        need(Array.isArray(group) && group.length === fields.length + 2);
        const [count, kind, ...values] = group;
        need(Number.isSafeInteger(count) && count > 0 && isIndex(kind, KINDS.length) && values.every(isValue));
        valuesLeft -= count * (1 + values.length + values.flat().length);
        need(valuesLeft >= 0);
        const first = list.length;
        const record = [KINDS[kind], ...values];
        for (let i = 0; i < count; i++) list.push(record);
        return first;
      });
      const items = {};
      let rowsLeft = MOST_ROWS;
      for (const { key } of measures) {
        const item = Object.hasOwn(packed.items, key) ? packed.items[key] : fail();
        rowsLeft -= item?.days?.length || 0;
        need(rowsLeft >= 0);
        items[key] = { aggregate: item?.aggregate, rows: rowsOf(item, { now, days, groups: packed.groups, firstOf }) };
      }
      return { days, fields, list, items };
    } catch {
      return null;
    }
  }

  return { pack, unpack };
});
