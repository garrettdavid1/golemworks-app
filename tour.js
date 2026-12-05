"use strict";
// Mobile's welcome (README "Mobile welcome"): a spotlight on the real controls, one at a time, shown once on each new phone or browser and from Settings > General.
(function (root) {
  // screen: the step's screen; target: its data-tour anchor (null: the bubble alone over a dimmed screen); chat: on the Overlord's Chat, opened for real; needs: what the account must have (has(need) for each).
  const STEPS = [
    { key: "fleet", screen: "#fleet", target: "tab-fleet", text: "Fleet shows every golem on your computers and what each one is doing." },
    { key: "overlord", screen: "#fleet", target: "overlord", needs: ["overlord"], text: "The Overlord runs the other golems. Tell it what you want done." },
    { key: "waiting", screen: "#waiting", target: "tab-waiting", text: "Waiting holds questions and approvals from golems, most urgent first." },
    { key: "tasks", screen: "#tasks", target: "tab-tasks", text: "Tasks is your to-do list, shared with the Overlord." },
    { key: "chat", screen: "#fleet", chat: true, target: "chat", needs: ["overlord"], text: "This is the Overlord's Chat. Ask for anything here in plain words." },
    { key: "send", screen: "#fleet", chat: true, target: "chat-send", needs: ["overlord"], text: "Send puts your message in front of the Overlord." },
    { key: "mic", screen: "#fleet", chat: true, target: "chat-mic", needs: ["overlord", "mic"], text: "Or tap the mic and talk. Your words land in the box for you to check." },
    { key: "pair", screen: "#settings/mobile", target: "workshops", needs: ["no-workshop"], text: "Pair a workshop gives a code to enter on the computer, in Settings > Mobile." },
    { key: "install", screen: "#settings/mobile", target: "install", needs: ["no-workshop"], text: "No Golemworks on the computer yet? Get its install command here." },
    { key: "approve", screen: "#settings", target: "settings-account", needs: ["no-workshop"], text: "When the computer asks, approve it here: Account says Needs you." },
    { key: "notify", screen: "#settings/general", target: "notifications", text: "Turn on notifications. On iPhone, add Golemworks to the Home Screen first.", done: "Notifications are on." },
    { key: "general", screen: "#settings/general", target: "settings-welcome", text: "This walkthrough and Things to try stay here, in Settings > General." },
    { key: "jobs", screen: "#fleet", target: null, jobs: true, needs: ["workshop", "overlord"], text: "Try a job. One tap types it into the Overlord's Chat; you send it." },
  ];
  // The first message the desktop's welcome types into the Overlord's Chat; never sent for the user.
  const FIRST_MESSAGE = "I'm new to Golemworks. Have a golem take a read-only look at my workspace folder and tell me what's in it, then suggest three jobs you and the golems could do for me.";
  // Starter jobs, word for word the desktop's (golemworks welcome): each is typed into the Overlord's Chat, never sent; "own" opens it empty.
  const JOBS = [
    { key: "workspace", label: "Get to know my workspace", text: FIRST_MESSAGE },
    { key: "research", label: "Research a question, get a page back", text: "Research <your question> and send me the answer as a page I can read on my phone, with sources and your recommendation." },
    { key: "bug", label: "Fix a bug in a repo", text: "In my <repo> repo, find and fix the bug where <what goes wrong>. Open a pull request with a test, and show me the change before it merges." },
    { key: "email", label: "Triage my email", text: "Go through my email inbox, tell me what needs me today, and draft replies to the routine ones. Don't send anything without asking me." },
    { key: "week", label: "Plan my week", text: "Look at my calendar and my tasks and plan my week: what to do each day, what can wait, and what a golem can take off my plate." },
    { key: "own", label: "Write my own", text: "" },
  ];
  const SEEN_KEY = "golemworks-tour-seen";
  const START_HERE_KEY = "golemworks-start-here-used";
  const WAIT_TICKS = 25;
  const TICK_MS = 200;
  const GAP = 10;
  const EDGE = 12;
  let ctx = null;
  let dropped = new Set();
  let layer = null;
  let ring = null;
  let bubble = null;
  let step = null;
  let waited = 0;
  let timer = null;
  let from = "";

  function seen() {
    try {
      return Boolean(localStorage.getItem(SEEN_KEY));
    } catch {
      // Blocked storage cannot remember it, so it is never shown unasked.
      return true;
    }
  }

  // Remembered once the user ends it or walks away; one a sheet or sign-in interrupted opens again next time.
  function remember() {
    try {
      localStorage.setItem(SEEN_KEY, "1");
    } catch {}
  }

  /** Fleet's Start here row is used: Open Chat tapped, or a message sent to the Overlord from this phone. Blocked storage: never used, so the row stays. */
  function startHereUsed() {
    try {
      return Boolean(localStorage.getItem(START_HERE_KEY));
    } catch {
      return false;
    }
  }

  function useStartHere() {
    try {
      localStorage.setItem(START_HERE_KEY, "1");
    } catch {}
  }

  /** The steps for this account: has(need) for each of a step's needs (a computer paired or not, an Overlord up, a mic). */
  const stepsFor = (has) => STEPS.filter((step) => (step.needs || []).every((need) => has(need)));

  // Asked again at each step: a new phone's feed (the Overlord) can arrive after the welcome opens.
  const steps = () => stepsFor(ctx.has || (() => false)).filter((s) => !dropped.has(s.key));

  /** The next step in STEPS' order that this account has now (current null: the first); null at the end. */
  const after = (current) => steps().find((s) => !current || STEPS.indexOf(s) > STEPS.indexOf(current)) || null;

  /** context: h, go(hash) (shows a screen without adding history), done(key), has(need), openChat(), closeChat(), chatOpen(), onClose() on any close, and onEnd(how, job), how "done" or "skip", job a picked JOBS entry. */
  function start(context) {
    if (layer) return;
    ctx = context;
    dropped = new Set();
    from = location.hash || "#fleet";
    const { h } = ctx;
    ring = h("div", { class: "tour-ring", "aria-hidden": "true" });
    bubble = h("div", { class: "tour-bubble", role: "dialog", "aria-modal": "true", "aria-labelledby": "tour-text" });
    layer = h("div", { class: "tour", id: "tour" }, [ring, bubble]);
    document.getElementById("app").inert = true;
    document.body.append(layer);
    window.addEventListener("hashchange", onHash);
    document.addEventListener("keydown", onKey);
    timer = setInterval(tick, TICK_MS);
    show(after(null));
  }

  /** Leaves the welcome where the page is; ended: Skip, Escape, Done or a job, which go back where it began (then ctx.onEnd may open Chat). */
  function stop({ ended = false, how = "skip", job = null } = {}) {
    if (!layer) return;
    clearInterval(timer);
    window.removeEventListener("hashchange", onHash);
    document.removeEventListener("keydown", onKey);
    layer.remove();
    layer = null;
    document.getElementById("app").inert = false;
    ctx.onClose?.();
    if (!ended) return;
    remember();
    ctx.go(from);
    ctx.onEnd?.(how, job);
  }

  // The back button or a tapped notification moved the app: the welcome gets out of the way.
  function onHash() {
    remember();
    stop();
  }

  function onKey(event) {
    if (event.key === "Escape") stop({ ended: true });
  }

  function show(next) {
    if (!next) return stop({ ended: true, how: "done" });
    step = next;
    waited = 0;
    const { h } = ctx;
    const list = steps();
    // A step this account lost meanwhile still counts while it shows.
    const at = list.filter((s) => STEPS.indexOf(s) < STEPS.indexOf(step)).length;
    const total = list.length + (list.includes(step) ? 0 : 1);
    const last = !after(step);
    const button = (label, action, cls = "small") => h("button", { type: "button", class: cls, onclick: action }, label);
    const skip = button("Skip", () => stop({ ended: true }));
    const forward = step.jobs ? null : button(last ? "Done" : "Next", () => show(after(step)), "small primary");
    const jobs = step.jobs ? h("div", { class: "tour-jobs" }, JOBS.map((job) => button(job.label, () => stop({ ended: true, how: "done", job }), job.key === "own" ? "small" : "small tour-job"))) : null;
    bubble.replaceChildren(
      h("p", { class: "tour-count" }, `${at + 1} of ${total}`),
      h("p", { id: "tour-text" }, step.text),
      step.done && ctx.done(step.key) ? h("p", { class: "tour-done" }, step.done) : "",
      jobs || "",
      h("div", { class: "tour-actions" }, [skip, h("span", { class: "grow" }), forward || ""]),
    );
    bubble.dataset.step = step.key;
    ring.hidden = true;
    bubble.classList.add("placing");
    if (location.hash !== step.screen) ctx.go(step.screen);
    if (step.chat && !ctx.chatOpen?.()) ctx.openChat?.();
    if (!step.chat && ctx.chatOpen?.()) ctx.closeChat?.();
    tick();
    (forward || jobs?.firstChild || skip).focus({ preventScroll: true });
  }

  /** Where the bubble goes: below the lit box when it fits, else above, else over its middle; kept on screen. */
  function place(box) {
    const width = bubble.offsetWidth;
    const height = bubble.offsetHeight;
    const left = Math.min(Math.max(box.left + box.width / 2 - width / 2, EDGE), window.innerWidth - width - EDGE);
    const below = box.bottom + GAP;
    const above = box.top - GAP - height;
    const top = below + height <= window.innerHeight - EDGE ? below : above >= EDGE ? above : box.top + box.height / 2 - height / 2;
    Object.assign(bubble.style, { left: `${Math.max(EDGE, left)}px`, top: `${Math.min(Math.max(top, EDGE), window.innerHeight - height - EDGE)}px` });
  }

  /** The ring follows the anchor through the app's redraws; a step whose anchor never shows is left out; no anchor: the bubble alone, mid-screen. */
  function tick() {
    if (!layer) return;
    layer.classList.toggle("veil", !step.target);
    if (!step.target) {
      ring.hidden = true;
      Object.assign(bubble.style, { left: `${Math.max(EDGE, (window.innerWidth - bubble.offsetWidth) / 2)}px`, top: `${Math.max(EDGE, (window.innerHeight - bubble.offsetHeight) / 2)}px` });
      bubble.classList.remove("placing");
      return;
    }
    const node = document.querySelector(`[data-tour="${step.target}"]`);
    if (!node?.getClientRects().length) {
      ring.hidden = true;
      if (++waited > WAIT_TICKS) {
        dropped.add(step.key);
        show(after(step));
      }
      return;
    }
    waited = 0;
    if (ring.hidden) node.scrollIntoView({ block: "nearest" });
    const rect = node.getBoundingClientRect();
    const pad = 4;
    const box = { left: rect.left - pad, top: rect.top - pad, width: rect.width + pad * 2, height: rect.height + pad * 2 };
    box.bottom = box.top + box.height;
    ring.hidden = false;
    Object.assign(ring.style, { left: `${box.left}px`, top: `${box.top}px`, width: `${box.width}px`, height: `${box.height}px` });
    place(box);
    bubble.classList.remove("placing");
  }

  const open = () => Boolean(layer);
  const Tour = { STEPS, JOBS, FIRST_MESSAGE, stepsFor, start, stop, seen, remember, startHereUsed, useStartHere, open };
  root.Tour = Tour;
  if (typeof module !== "undefined") module.exports = Tour;
})(typeof window !== "undefined" ? window : globalThis);
