// A question's context, so it is never decided cold: what it is about, what each option does and costs, which one is recommended and why, or Ask for context when none came.
"use strict";

const AskContext = (() => {
  // Claude Code marks its pick in the label; the answer still sends the label as it came, only the screen drops it.
  const SUFFIX = /\s*\(Recommended\)\s*$/i;
  // Past this many characters the about line opens two lines tall, with More.
  const LONG = 160;
  // The hub's caps (src/summary.js cleanAsk), here too.
  const words = (value, max = 300) => (typeof value === "string" && value.trim() ? value.trim().slice(0, max) : null);

  /** An option's label as shown: without " (Recommended)". */
  const label = (option) => String(option).replace(SUFFIX, "") || String(option);

  /** A matched URL without the punctuation that closes the sentence around it; a closing paren, bracket or brace stays only when the URL opened it. */
  function trimUrl(raw) {
    let url = raw;
    const count = (c) => url.split(c).length - 1;
    const unopened = () => ["()", "[]", "{}"].some(([open, close]) => url.endsWith(close) && count(close) > count(open));
    while (/[.,;:!?*|\u2018\u2019\u201c\u201d\u2026\u3001\u3002\uff0c]$/.test(url) || unopened()) url = url.slice(0, -1);
    return url;
  }

  /** text as nodes with each http(s) URL a link that opens in a new tab; closing punctuation stays out of it. A tap on it never reaches the option button it may sit in. */
  function linked(h, text) {
    const source = String(text ?? "");
    const out = [];
    let at = 0;
    for (const match of source.matchAll(/\bhttps?:\/\/[^\s<>"'`]+/gi)) {
      const url = trimUrl(match[0]);
      if (/^https?:\/\/$/i.test(url)) continue;
      out.push(source.slice(at, match.index), h("a", { href: url, target: "_blank", rel: "noopener noreferrer", onclick: (event) => event.stopPropagation() }, url));
      at = match.index + url.length;
    }
    out.push(source.slice(at));
    return out.filter((part) => part !== "");
  }

  /** The ask's context checked again here, since a sealed workshop's never passes the hub's check (src/summary.js cleanAsk). */
  function of(ask) {
    const options = Array.isArray(ask?.options) ? ask.options : [];
    const choices = Array.isArray(ask?.choices) && ask.choices.length === options.length ? ask.choices : [];
    const noRecommend = words(ask?.noRecommend);
    // The label's own mark stands in for recommend, unless the golem says it recommends none.
    const marked = noRecommend ? -1 : options.findIndex((o) => SUFFIX.test(String(o)));
    const recommend = Number.isInteger(ask?.recommend) && ask.recommend >= 0 && ask.recommend < options.length ? ask.recommend : marked >= 0 ? marked : null;
    const rows = options.map((o, i) => ({ label: label(o), recommended: i === recommend, does: words(choices[i]?.does), cost: words(choices[i]?.cost) }));
    const because = words(ask?.because);
    // For a terminal menu golemd's because is the option's does line: shown once, on the option.
    const why = recommend !== null && because && because !== rows[recommend]?.does ? because : null;
    return { about: words(ask?.about, 1200), options: rows, why, noRecommend, bare: ask?.bare === true };
  }

  // A terminal menu: golemd cannot have the golem ask it again on a sealed workshop, so it refuses Ask for context there.
  const MENU_KINDS = new Set(["question", "plan", "permission", "dialog"]);

  /** Whether to offer Ask for context: a bare ask answerable here, and not a sealed workshop's terminal menu. */
  const offers = (ask, { answerable, sealed }) => ask?.bare === true && Boolean(answerable) && !(sealed && MENU_KINDS.has(ask.kind));

  /** Lines a clamped text hides past the shown ones, from its full height and line height in px; null when not laid out yet. */
  function hiddenLines(height, lineHeight, shown) {
    if (!(height > 0) || !(lineHeight > 0)) return null;
    return Math.max(0, Math.round(height / lineHeight) - shown);
  }

  // Context opened with Show all, by its ask's key: the feed redraws every poll, and an open one stays open until its card leaves the feed (prune).
  const opened = new Set();

  /** Open marks only for the keys still drawn. */
  function prune(live) {
    for (const key of [...opened]) if (!live.has(key)) opened.delete(key);
  }

  /** Show all's words: how many lines it opens, once measured. */
  const showAll = (lines) => (lines ? `Show all (${lines} more line${lines === 1 ? "" : "s"})` : "Show all");

  /** Keeps Show all's count, clamp and visibility right as the line is laid out, resized, or its fonts load. */
  function measure(line, more, state) {
    if (typeof ResizeObserver === "undefined") return;
    const remeasure = () => {
      if (!line.isConnected) return;
      const got = hiddenLines(line.scrollHeight, Number.parseFloat(getComputedStyle(line).lineHeight), 2);
      if (got === null) return;
      state.lines = got;
      const open = more.getAttribute("aria-expanded") === "true";
      more.hidden = !got;
      line.classList.toggle("clamped", Boolean(got) && !open);
      more.textContent = open ? "Show less" : showAll(got);
    };
    const observer = new ResizeObserver(() => (line.isConnected ? remeasure() : observer.disconnect()));
    observer.observe(line);
    document.fonts?.ready.then(remeasure, () => {});
  }

  /** Show all under a clamped line: opens and closes it, and remembers that under key. */
  function showAllButton(h, line, { key, open, state }) {
    const more = h("button", { type: "button", class: "small ask-about-more", "aria-expanded": String(open), onclick: () => {
      const now = !line.classList.toggle("clamped");
      more.textContent = now ? "Show less" : showAll(state.lines);
      more.setAttribute("aria-expanded", String(now));
      if (!key) return;
      if (now) opened.add(key);
      else opened.delete(key);
    } }, open ? "Show less" : "Show all");
    return more;
  }

  /** What the question is about, under it. full: the screen is only for answering, so all of it; else two lines when long, with a Show all that counts the rest. key: the ask's, so an open one stays open across redraws. */
  function about(h, text, { full = false, key = null } = {}) {
    if (!text) return null;
    const long = !full && text.length > LONG;
    const open = long && Boolean(key) && opened.has(key);
    const line = h("p", { class: `ask-about${long && !open ? " clamped" : ""}` }, linked(h, text));
    if (!long) return line;
    const state = { lines: 0 };
    const more = showAllButton(h, line, { key, open, state });
    measure(line, more, state);
    return h("div", { class: "ask-about-wrap" }, [line, more]);
  }

  /** An option's button: its class and what it holds (the label, Recommended, what it does, what it costs). */
  function option(h, row) {
    const extra = row.does || row.cost;
    return {
      class: `option pick${extra ? " has-context" : ""}${row.recommended ? " recommended" : ""}`,
      children: [
        h("span", { class: "option-label" }, [row.label, row.recommended ? h("span", { class: "rec-chip" }, "Recommended") : null]),
        row.does ? h("span", { class: "option-does" }, linked(h, row.does)) : null,
        row.cost ? h("span", { class: "option-cost" }, ["Cost: ", ...linked(h, row.cost)]) : null,
      ].filter(Boolean),
    };
  }

  /** Under the options: why the recommended one, or why there is none. */
  function after(h, view) {
    return [
      view.why ? h("div", { class: "ask-why" }, ["Why I recommend it: ", ...linked(h, view.why)]) : null,
      view.noRecommend ? h("div", { class: "ask-why" }, ["No recommendation: ", ...linked(h, view.noRecommend)]) : null,
    ].filter(Boolean);
  }

  /** A question that came bare: says so, and Ask for context (onAsk, off while its answer is sending) has the golem ask it again with its context. */
  function bare(h, onAsk, { busy = false } = {}) {
    return h("div", { class: "ask-bare" }, [
      h("span", { class: "ask-bare-note" }, "No context came with this question"),
      h("button", { type: "button", class: "small ask-context", disabled: busy, onclick: (e) => {
        e.currentTarget.disabled = true; // one tap: it waits on golemd
        onAsk();
      } }, "Ask for context"),
    ]);
  }

  /** A question's menu (several picks or several questions), checked again here as the hub checks it (src/summary.js menu): whole, or null. */
  function menu(ask) {
    const value = ask?.kind === "question" ? ask.menu : null;
    if (!Array.isArray(value) || !value.length || value.length > 4) return null;
    const kept = value.map((q) => ({
      question: words(q?.question, 500),
      multiSelect: q?.multiSelect === true,
      options: Array.isArray(q?.options) && q.options.length <= 9 ? q.options.map((o) => ({ label: words(o?.label, 120), description: words(o?.description) })) : [],
    }));
    return kept.every((q) => q.question && q.options.length && q.options.every((o) => o.label)) ? kept : null;
  }

  /** The menu as boxes to tick (several go) or options to pick (one goes), each question titled when there are several; onTap(qi, oi) ticks one. */
  function menuBlock(h, questions, picks, onTap, { busy = false } = {}) {
    return h("div", { class: "ask-menu" }, questions.map((q, qi) => {
      const chosen = picks?.[qi] || [];
      return h("div", { class: "ask-menu-q", role: q.multiSelect ? "group" : "radiogroup", "aria-label": q.question }, [
        questions.length > 1 ? h("div", { class: "ask-menu-text" }, linked(h, q.question)) : null,
        q.multiSelect ? h("div", { class: "ask-menu-hint" }, "Pick any that apply.") : null,
        h("div", { class: "item-options" }, q.options.map((o, oi) => {
          const recommended = SUFFIX.test(o.label);
          const on = chosen.includes(oi);
          return h("button", { type: "button", class: `option pick has-context${recommended ? " recommended" : ""}`, role: q.multiSelect ? "checkbox" : "radio", "aria-checked": String(on), disabled: busy, "data-q": String(qi), "data-o": String(oi), onclick: () => onTap(qi, oi) }, [
            h("span", { class: "option-label" }, [q.multiSelect ? h("span", { class: "ask-menu-box", "aria-hidden": "true" }, on ? "☑" : "☐") : null, label(o.label), recommended ? h("span", { class: "rec-chip" }, "Recommended") : null]),
            o.description ? h("span", { class: "option-does" }, linked(h, o.description)) : null,
          ]);
        })),
      ]);
    }));
  }

  return { linked, label, of, offers, about, prune, hiddenLines, showAll, option, after, bare, menu, menuBlock };
})();

if (typeof module !== "undefined") module.exports = AskContext;
