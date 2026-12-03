"use strict";
// The build this page runs (README "App builds"): an open or resumed page on an older build reloads into the one its host serves, then tells the hub what it runs.
(function (root) {
  const COMMIT = /^[0-9a-f]{40}$/;
  // sessionStorage: { served, at, tries } of the reloads already tried for a served commit, so a host still sending old files cannot loop the page.
  const TRIED = "golemworks-reload-for";
  // The app host caches 10 minutes: a reload that missed is tried again after that, at most 3 times a commit.
  const RETRY_MS = 10 * 60 * 1000;
  const MAX_TRIES = 3;
  // How long a reload waits for a new service worker to take the page, so the reload goes through its fetch handler.
  const SETTLE_MS = 3000;
  // How often a deferred reload looks again for an idle page.
  const IDLE_MS = 2000;

  /** The commit index.html was built from (scripts/app-manifest.js stamps it); "dev" when the hub serves public/ as is. */
  const running = (doc) => doc.querySelector('meta[name="golemworks-build"]')?.content || "dev";

  /** The commit a signed app-manifest.json names, or null. Its signature is not checked here: it only decides a reload, and SRI holds the bytes. */
  function manifestCommit(text) {
    try {
      const bytes = Uint8Array.from(atob(JSON.parse(text).payload), (c) => c.charCodeAt(0));
      const commit = JSON.parse(new TextDecoder().decode(bytes)).commit;
      return COMMIT.test(commit) ? commit : null;
    } catch {
      return null;
    }
  }

  function readTried(value) {
    try {
      const tried = JSON.parse(value);
      return tried && typeof tried.served === "string" ? tried : null;
    } catch {
      return null;
    }
  }

  /** Reload when the host serves another build than this page runs; a miss is retried after RETRY_MS, and reported stuck (the served commit) meanwhile. */
  function decide({ running: commit, served, tried, now }) {
    if (!COMMIT.test(commit) || !served || served === commit) return { reload: false, stuck: null, tried: null };
    const before = readTried(tried);
    if (!before || before.served !== served) return { reload: true, stuck: null, tried: { served, at: now, tries: 1 } };
    if (before.tries < MAX_TRIES && now - before.at >= RETRY_MS) return { reload: true, stuck: null, tried: { served, at: now, tries: before.tries + 1 } };
    return { reload: false, stuck: served, tried: before };
  }

  const swState = (registration) => (registration?.waiting ? "waiting" : registration?.installing ? "installing" : registration?.active ? "active" : "none");

  /** Resolves once a new service worker controls the page, or after SETTLE_MS; at once when none is on its way. */
  function settle(serviceWorker, registration, wait) {
    if (!serviceWorker || !(registration?.installing || registration?.waiting)) return Promise.resolve();
    return new Promise((resolve) => {
      serviceWorker.addEventListener?.("controllerchange", resolve, { once: true });
      wait(resolve, SETTLE_MS);
    });
  }

  const EDITABLE = 'textarea, input:not([type]), input[type="text"], input[type="search"], input[type="url"], input[type="email"], input[type="number"], [contenteditable=""], [contenteditable="true"]';

  /** Why a reload now would cost the user something, or null: typing, text typed and not sent, or a sheet or dialog open. */
  function pageBusy(doc) {
    const active = doc.activeElement;
    if (active && active.matches?.(EDITABLE) && !active.readOnly && !active.disabled) return "typing";
    for (const el of doc.querySelectorAll(EDITABLE)) {
      if (el.readOnly || el.disabled) continue;
      const value = el.isContentEditable ? el.textContent : el.value;
      // A field filled by the page (a task's saved notes) is not unsent until it is changed.
      const given = el.isContentEditable ? "" : el.defaultValue;
      if (String(value || "").trim() && value !== given) return "unsent text";
    }
    if (doc.querySelector('dialog[open], [role="dialog"]:not([hidden])')) return "a sheet or dialog open";
    return null;
  }

  /** Resolves once busy() says nothing, checking every IDLE_MS. */
  function whenIdle(busy, wait = (fn, ms) => setTimeout(fn, ms)) {
    return new Promise((resolve) => {
      const look = () => (busy() ? wait(look, IDLE_MS) : resolve());
      look();
    });
  }

  /** One check: update the service worker, compare with the host's manifest (hosted builds only), reload or report. busy: why not to reload now (pageBusy, plus the app's unsent drafts); a busy page reports itself deferred and reloads on a later check. */
  async function check({ document, location, fetch, storage, serviceWorker, hosted, standalone, report, busy = () => null, now = Date.now(), wait = (fn, ms) => setTimeout(fn, ms) }) {
    const commit = running(document);
    let registration = null;
    try {
      registration = (await serviceWorker?.getRegistration()) || null;
      await registration?.update();
    } catch {
      // An update that fails (offline) leaves the worker it has.
    }
    let served = null;
    if (hosted) {
      try {
        const response = await fetch("/app-manifest.json", { cache: "no-store" });
        if (response.ok) served = manifestCommit(await response.text());
      } catch {
        // Offline: nothing to compare with.
      }
    }
    const decided = decide({ running: commit, served, tried: storage?.getItem(TRIED) || null, now });
    let deferred = false;
    if (decided.reload) {
      if (!busy()) await settle(serviceWorker, registration, wait);
      // Asked again after the wait: the user may have started typing or opened a sheet meanwhile.
      if (!busy()) {
        storage?.setItem(TRIED, JSON.stringify(decided.tried));
        location.reload();
        return { reloading: true, commit, served };
      }
      deferred = true;
    }
    if (served && served === commit) storage?.removeItem(TRIED);
    await report({ commit, served, sw: swState(registration), standalone: Boolean(standalone), stuck: decided.stuck, deferred });
    return { reloading: false, deferred, commit, served, stuck: decided.stuck };
  }

  root.AppBuild = { check, decide, manifestCommit, running, swState, pageBusy, whenIdle, TRIED, RETRY_MS, MAX_TRIES, IDLE_MS };
})(typeof self !== "undefined" ? self : globalThis);
