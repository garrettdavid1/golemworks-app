// Read aloud: a golem's reply as the phone's own voice says it (Web Speech), links and paths named, never spelled out.
"use strict";

const Speech = (() => {
  // Novelty and robotic voices iOS and macOS list beside the natural ones.
  const NOVELTY = /\b(albert|bad news|bahh|bells|boing|bubbles|cellos|fred|good news|jester|junior|kathy|organ|ralph|superstar|trinoids|whisper|wobble|zarvox|eloquence|grandma|grandpa|rocko|shelley|flo|reed|sandy)\b/i;

  /** What a reply sounds like: a URL is "a link", a file path "a path", code marks and markdown dropped. */
  function sayable(text) {
    return String(text || "")
      .replace(/https?:\/\/\S+?([.,;:!?)]*)(?=\s|$)/g, " a link$1 ")
      .replace(/`([^`]*)`/g, (_, inside) => (/[\\/]/.test(inside) ? " a path " : inside))
      .replace(/(?:\b[A-Za-z]:[\\/]|\\\\)[^\s,;:)"'`]+/g, " a path ")
      .replace(/(^|[\s(])(?:~|\.{1,2})?\/[\w.@~+-]+(?:\/[\w.@~+-]+)+\/?/g, "$1a path ")
      .replace(/[*_#>]+/g, " ")
      .replace(/\s+([,.;:!?])/g, "$1")
      .replace(/\s+/g, " ")
      .trim();
  }

  // A label's own " (Recommended)" mark, said as words instead.
  const MARK = /\s*\(Recommended\)\s*$/i;

  /** The parts that have words, each ended, so the voice pauses between them. */
  const spoken = (parts) =>
    parts
      .map((part) => String(part ?? "").trim())
      .filter(Boolean)
      .map((part) => (/[.!?:]$/.test(part) ? part : `${part}.`))
      .join(" ");

  /** "Option 2, the recommended one: label", then what it does and what it costs. */
  function option(o, i) {
    const label = String(o.label ?? "");
    const recommended = o.recommended || MARK.test(label);
    return spoken([`Option ${i + 1}${recommended ? ", the recommended one" : ""}: ${label.replace(MARK, "")}`, o.does, o.cost ? `Cost: ${o.cost}` : ""]);
  }

  /** Each of a menu's or an asked card's questions with its options. */
  const each = (questions, tail = () => "") =>
    questions.flatMap((q, i) => [
      questions.length > 1 ? `Question ${i + 1} of ${questions.length}` : "",
      q.question,
      q.multiSelect ? "Pick any that apply" : "",
      ...(Array.isArray(q.options) ? q.options : []).map((o, n) => option({ label: o.label, does: o.description, recommended: o.recommended }, n)),
      tail(q),
    ]);

  /** A question card out loud: the question, its context, each option with the recommended one named, and why. view: AskContext.of(ask); menu: AskContext.menu(ask). */
  function question(ask, view, menu = null) {
    return spoken([
      ask.question,
      view.about,
      ...(menu ? each(menu.length === 1 && menu[0].question === ask.question ? [{ ...menu[0], question: "" }] : menu) : [ask.detail, ask.why, ...view.options.map(option)]),
      ask.context ? `Its status: ${ask.context}` : "",
      view.why ? `Why I recommend it: ${view.why}` : "",
      view.noRecommend ? `No recommendation: ${view.noRecommend}` : "",
    ]);
  }

  /** A Waiting on you card out loud. */
  const waiting = (item) => spoken([item.title, item.ask || "needs you", item.unblocks, ...(item.points || []), item.detail, ...(item.options || []).map((label, i) => option({ label }, i))]);

  /** The Chat's record of a question asked of him, with his answer once given. */
  const asked = (questions) => spoken(each(questions, (q) => [q.answer ? `Your answer: ${q.answer}` : "", q.notes ? `Your notes: ${q.notes}` : ""].filter(Boolean).join(". ")));

  /** Sentences, joined up to about 200 characters a piece: one long utterance can stop part way on some phones. */
  function pieces(text, max = 200) {
    const out = [];
    for (const sentence of text.match(/[^.!?]+[.!?]*/g) || []) {
      const s = sentence.trim();
      if (!s) continue;
      if (out.length && (out[out.length - 1] + " " + s).length <= max) out[out.length - 1] += " " + s;
      else out.push(s);
    }
    return out;
  }

  /** Every voice the phone has ever listed this session, by name: iOS can list fewer after the first read, and a voice once seen stays on offer. */
  function voiceBook() {
    const seen = new Map();
    return {
      note(list) {
        for (const v of list || []) if (v && v.name) seen.set(v.name, v);
        return list;
      },
      all: () => [...seen.values()],
      /** The voice picked by name, an English one first (the picker offers those), the phone's fresh object when it lists it; null for iPhone default: set no voice and no lang, and iOS uses its own. */
      resolve(fresh, saved) {
        this.note(fresh);
        const named = [...(fresh || [])].filter((v) => v.name === saved);
        return (saved && (named.find((v) => /^en/i.test(v.lang)) || named[0] || seen.get(saved))) || null;
      },
    };
  }

  /** A voice's language tag as the web writes it: some phones say en_US. */
  const languageTag = (v) => String(v?.lang || "").replace(/_/g, "-");

  /** A language as people say it, "English (United States)"; the tag itself where the browser cannot name it. */
  function languageName(tag) {
    try {
      return new Intl.DisplayNames(["en"], { type: "language", languageDisplay: "standard" }).of(tag.replace(/-001$/, "")) || tag;
    } catch {
      return tag || "Other";
    }
  }

  /** Every voice the device reports, grouped by language: English first, then by language name; names in order, each once. */
  function voiceGroups(list) {
    const byTag = new Map();
    for (const v of list || []) {
      if (!v?.name) continue;
      const tag = languageTag(v);
      if (!byTag.has(tag)) byTag.set(tag, new Set());
      byTag.get(tag).add(v.name);
    }
    const english = (tag) => /^en(-|$)/i.test(tag);
    return [...byTag]
      .map(([tag, names]) => ({ tag, language: languageName(tag), names: [...names].sort((a, b) => a.localeCompare(b)) }))
      .sort((a, b) => english(b.tag) - english(a.tag) || a.language.localeCompare(b.language));
  }

  /** Voices for the Settings picker: English first, novelty voices out, the rest by name. */
  function pickerVoices(voices) {
    return [...(voices || [])]
      .filter((v) => String(v.lang || "").toLowerCase().startsWith("en") && !NOVELTY.test(v.name))
      .sort((a, b) => a.name.localeCompare(b.name));
  }

  return { sayable, question, waiting, asked, pieces, voiceBook, languageTag, voiceGroups, pickerVoices };
})();

if (typeof module !== "undefined") module.exports = Speech;
