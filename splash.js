"use strict";
// The splash over the app from its first paint until the first screen has data (README "Mobile splash"); it loads before the app's other scripts, so a slow or failed one still ends in a message.
const Splash = (() => {
  const SLOW_MS = 10000;
  const SLOW = "Your hub has not answered for 10 seconds. Check your connection, then try again.";
  // Before app.js runs the page is still downloading its own files (about 2 MB after each release): a slow connection, not the hub.
  const DOWNLOADING = "Mobile is still downloading over a slow connection. It keeps loading here; Try again starts over.";
  // While "Could not reach your hub" is up, start() runs again this often by itself, so the hub coming back clears it.
  const RETRY_MS = 10000;
  // No path leaves the crystal up with no message longer than this, whatever its clock did (watch).
  const HARD_MS = 15000;
  const OFF_KEY = "golemworks-splash";
  let timer = null;
  let retryTimer = null;
  let watchdog = null;
  let since = 0; // when the crystal last started waiting (mount, Try again)
  let retry = null;

  /** The splash's elements, or null once it is gone (or on a page without one). */
  function parts(doc) {
    const node = doc.getElementById("splash");
    if (!node) return null;
    return { node, message: node.querySelector(".splash-message"), title: node.querySelector(".splash-title"), detail: node.querySelector(".splash-detail"), again: node.querySelector(".splash-again") };
  }

  /** Shows what could not load and Try again, in place of the crystal; the splash stays until done() or the retry. */
  function fail(title, detail, doc = document) {
    const p = parts(doc);
    if (!p || p.node.classList.contains("leaving")) return;
    clearTimeout(timer);
    // Already up (a retry that failed again): new words, no focus pulled back to the button.
    const showing = !p.message.hidden;
    p.title.textContent = title;
    p.detail.textContent = detail;
    p.message.hidden = false;
    p.node.classList.add("failed");
    p.node.setAttribute("aria-busy", "false");
    if (!showing) p.again.focus({ preventScroll: true });
  }

  /** No answer from the hub, or a 5xx (a 502 mid-release): not the same as being signed out. */
  const unreachable = (error) => !(error?.status > 0 && error.status < 500);

  /** The first screen has its data: the splash fades out and leaves the page. A failure message stays (clear() takes it): a run that drew nothing never hides it. */
  function done(doc = document) {
    if (parts(doc)?.node.classList.contains("failed")) return;
    clear(doc);
  }

  /** A screen was drawn (sign-in, the fleet a later poll brought): the splash goes, message or not, and the app behind takes the focus it held. */
  function clear(doc = document) {
    const p = parts(doc);
    clearTimeout(timer);
    clearTimeout(retryTimer);
    clearInterval(watchdog);
    if (!p) return;
    doc.getElementById("app")?.removeAttribute("inert");
    if (p.node.contains?.(doc.activeElement)) doc.getElementById("main")?.focus({ preventScroll: true });
    p.node.classList.remove("failed");
    p.node.setAttribute("aria-busy", "false");
    p.node.classList.add("leaving");
    const remove = () => p.node.remove();
    p.node.addEventListener("transitionend", remove, { once: true });
    // No transition runs (reduced motion, a hidden page): it still goes.
    setTimeout(remove, 400);
  }

  /** Try again: back to the crystal and the app's own retry (start() once it has loaded), else a reload. */
  function again(doc = document, reload = () => location.reload()) {
    const p = parts(doc);
    if (!p) return;
    clearTimeout(retryTimer);
    p.message.hidden = true;
    p.node.classList.remove("failed");
    p.node.setAttribute("aria-busy", "true");
    arm(doc);
    if (retry) retry();
    else reload();
  }

  function arm(doc = document) {
    since = Date.now();
    clearTimeout(timer);
    timer = setTimeout(() => (retry ? fail("Could not reach your hub", SLOW, doc) : fail("Golemworks is taking a while to load", DOWNLOADING, doc)), SLOW_MS);
  }

  /** True while the splash covers the page: not gone, not fading out. */
  const up = (doc = document) => Boolean(parts(doc)) && !parts(doc).node.classList.contains("leaving");

  /** fn, joined while a run is in flight: Try again during a start still waiting on the hub waits on that one instead of a second beside it. */
  function once(fn) {
    let running = null;
    return () => (running ||= Promise.resolve().then(fn).finally(() => (running = null)));
  }

  /** start()'s /api/me failed: on open, an unreachable hub says so (true: start draws nothing more) and start runs again every RETRY_MS while it shows; later, or a 4xx, start goes on to Sign in as before. */
  function meFailed(error, doc = document) {
    if (!unreachable(error) || !up(doc)) return false;
    fail("Could not reach your hub", "Check your connection, then try again.", doc);
    clearTimeout(retryTimer);
    retryTimer = setTimeout(() => {
      if (!up(doc) || !parts(doc).node.classList.contains("failed")) return;
      // A hidden page waits for its next turn; a start that fails again calls meFailed, which sets the next one.
      if (doc.visibilityState === "hidden") return meFailed(error, doc);
      Promise.resolve(retry?.()).catch(() => {});
    }, RETRY_MS);
    return true;
  }

  /** start() after its first load(): signed in with no fleet says so in place of an empty Fleet; any other outcome has drawn its screen. */
  function loaded({ signedIn, fleet, licensePage }, doc = document) {
    if (signedIn && !fleet && !licensePage && up(doc)) fail("Could not load your fleet", "Your hub did not send it. Check your connection, then try again.", doc);
    else done(doc);
  }

  /** The way back without a release (README "Mobile splash"): ?splash=off turns the splash off in this browser, ?splash=on turns it back on; off, mount does nothing but remove it. */
  function skipped(search = "", storage = null) {
    const asked = new URLSearchParams(search).get("splash");
    try {
      if (asked === "off") storage?.setItem(OFF_KEY, "off");
      if (asked === "on") storage?.removeItem(OFF_KEY);
      return asked === "off" || (asked !== "on" && storage?.getItem(OFF_KEY) === "off");
    } catch {
      // Storage blocked: the address alone decides.
      return asked === "off";
    }
  }

  /** localStorage, or null where even reading it throws (all cookies blocked, some private modes): a throw here would stop splash.js, and app.js with it. */
  function browserStorage() {
    try {
      return globalThis.localStorage ?? null;
    } catch {
      return null;
    }
  }

  /** The hard backstop, checked every second: past HARD_MS of crystal with no message (whatever path forgot it), the message and Try again show. */
  function watch(doc = document, now = Date.now()) {
    const p = parts(doc);
    if (!p || !up(doc)) return clearInterval(watchdog);
    if (p.message.hidden && now - since >= HARD_MS) fail("Golemworks is taking a while to load", retry ? SLOW : DOWNLOADING, doc);
  }

  /** Starts the 10-second clock and wires Try again; app.js sets onRetry once it can start over by itself. */
  function mount(doc = document, search = typeof location === "undefined" ? "" : location.search, storage = browserStorage()) {
    const p = parts(doc);
    if (!p) return;
    if (skipped(search, storage)) return p.node.remove();
    p.again.addEventListener("click", () => again(doc));
    // Behind the splash nothing takes a tap, a Tab or a screen reader's swipe; set here, so a splash.js that never ran never strands the app.
    doc.getElementById("app")?.setAttribute("inert", "");
    arm(doc);
    clearInterval(watchdog);
    watchdog = setInterval(() => watch(doc), 1000);
  }

  const api = { SLOW_MS, HARD_MS, OFF_KEY, RETRY_MS, SLOW, skipped, watch, DOWNLOADING, unreachable, up, once, meFailed, loaded, mount, done, clear, fail, again, set onRetry(fn) { retry = fn; } };
  if (typeof document !== "undefined") mount();
  return api;
})();
if (typeof module !== "undefined") module.exports = Splash;
