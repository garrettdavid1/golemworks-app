"use strict";
// Golemworks Mobile: Fleet (home, with what needs you on top) and Settings over the hub's API; answers asks and messages any golem.
(() => {
  // A static host cannot send frame-ancestors, so the page refuses to run inside another page's frame itself.
  if (window.top !== window.self) return document.documentElement.replaceChildren();
  const POLL_MS = 10000;
  // The desktop app's Settings > Account loads this page with ?surface=desktop: the account settings only, and each security change takes its own passkey check.
  const DESKTOP = new URLSearchParams(location.search).get("surface") === "desktop";
  if (DESKTOP) document.documentElement.dataset.surface = "desktop";
  // The desktop app's Admin view loads it with &page=admin: the admin's accounts only.
  const DESKTOP_ADMIN = DESKTOP && new URLSearchParams(location.search).get("page") === "admin";
  // Its Send feedback view loads it with &page=report: the request form only.
  const DESKTOP_REPORT = DESKTOP && new URLSearchParams(location.search).get("page") === "report";
  // The desktop's door value (#door=, from golemd): which account this computer's sign-in and first passkey are for; kept for this tab, gone from the address.
  const DOOR = DESKTOP ? keptDoor() : null;
  function keptDoor() {
    const given = new URLSearchParams(location.hash.replace(/^#/, "")).get("door");
    if (given) history.replaceState(null, "", `${location.pathname}${location.search}`);
    try {
      if (given) sessionStorage.setItem("gw-door", given);
      return given || sessionStorage.getItem("gw-door");
    } catch {
      return given;
    }
  }
  const door = DOOR ? { door: DOOR } : {};
  // The desktop app signing in through this browser (README "Signing the app in from a browser"): #handoff=<challenge>&port=&state=&door= from its Sign in with your browser; kept for this tab, gone from the address.
  let handoff = DESKTOP ? null : keptHandoff();
  function keptHandoff() {
    if (typeof Handoff === "undefined") return null;
    // Only a well-formed ask is kept (public/handoff.js): its grant goes nowhere but this computer's own loopback address.
    const given = Handoff.parse(location.hash);
    const asked = /(^#|&)handoff=/.test(location.hash);
    if (asked) history.replaceState(null, "", `${location.pathname}${location.search}`);
    try {
      // A new ask, even a malformed one, replaces the last; a kept one lasts as long as the app waits for it.
      if (asked) sessionStorage.removeItem("gw-handoff");
      if (given) sessionStorage.setItem("gw-handoff", JSON.stringify({ ...given, at: Date.now() }));
      const kept = JSON.parse(sessionStorage.getItem("gw-handoff") || "null");
      return kept && Date.now() - kept.at < Handoff.WAIT_MS ? kept : null;
    } catch {
      return given && { ...given, at: Date.now() };
    }
  }
  function dropHandoff() {
    handoff = null;
    try {
      sessionStorage.removeItem("gw-handoff");
    } catch {}
  }
  // The hub's API: on the app's own host, the build names it (scripts/app-manifest.js); served by the hub itself, this origin.
  const HUB = document.querySelector('meta[name="golemworks-hub"]')?.content || "";
  const CREDENTIALS = HUB ? "include" : "same-origin";
  const MAC = /Mac/.test(navigator.userAgent);
  // What the passkey check is called where this page runs: a phone's may be Face ID, a fingerprint or a password manager, so it is just the passkey.
  const CHECK = DESKTOP ? (MAC ? "Touch ID" : "Windows Hello") : "your passkey";
  const CHECK_START = `The ${DESKTOP ? CHECK : "passkey"} check`; // the check at a sentence's start
  const CHECK_SUBJECT = DESKTOP ? CHECK : "the passkey check"; // the check as a sentence's subject after a colon
  const STATE_LABEL = { working: "Working", idle: "Idle", blocked: "Needs you", done: "Done", waiting: "Waiting", queued: "Queued", listening: "Listening", exited: "Exited", parked: "Parked", resuming: "Resuming", unknown: "Unknown" };
  const main = document.getElementById("main");
  const title = document.getElementById("title");
  const conn = document.getElementById("conn");
  const tabs = document.getElementById("tabs");
  const sheet = document.getElementById("sheet");
  const badge = document.getElementById("fleet-badge");
  const toastNode = document.getElementById("toast");
  const bannerNode = document.getElementById("encryption-banner");

  let me = null;
  let feed = null;
  let screen = "fleet";
  let lastScreen = null; // the last screen before Settings, which a request names
  let pollTimer = null;
  let sheetGolem = null; // the golem whose sheet is open
  let repliesOpen = null; // the Chat thread open over its sheet (openReplies): { key, root, node, panel, form, askedSeen, ... }
  let threadsOpen = null; // the Threads list open over its sheet (openThreadsList): { key, node, list }
  let searchOpen = null; // Search open over its sheet (openChatSearch): { key, g, node, field, status, list, ... }
  const acksSent = new Set(); // "<workshop>/<seq>": thumbs-ups this phone sent, pressed until golemd's acked mark comes
  let quietSeenFailedAt = 0; // a thread's read mark last failed (a golemd from before Mobile's mark): not tried again for SEEN_RETRY_MS
  const SEEN_RETRY_MS = 10 * 60e3;
  let sheetFocus = null; // the said id a push opened the sheet on: shown even when older than the last five
  let pairing = null; // { code, expiresAt, before } shown on Settings; before: the workshop ids when it was made
  let workshops = null; // with createdAt, for Workshops list
  let link = null; // the workshop link: on, and each workshop's work limits (GET /api/link)
  let passkeys = null;
  let services = null; // deployed apps that file tasks with their own token (GET /api/services)
  let operator = null; // the hub operator's counts and sign-up links (GET /api/operator), on the operator's phone only
  // What the person who runs the hub sees of an invited account (README "Counts only"): on the sign-up page and in its Settings.
  // The Terms of Service section that lists what gets an account suspended (the hub's TERMS_URL).
  const TERMS_URL = "https://golemworks.app/docs/terms.html#section-7";
  const OPERATOR_SEES = "The person who runs this hub sees when you were last active and how many computers and phones you use, never what you do in them, unless you send a request: that goes to them as you wrote it.";
  let operatorActs = null; // the opener for the names on operator's links and accounts (public/invites.js), or null without the account key
  let signupLink = null; // { id, url, expiresAt, copied }: copied true once the clipboard took it; the last sign-up link made here, shown until it expires or is revoked
  let downloads = null; // { installable: { windows, mac }, commands }: install commands (GET /api/downloads), never their tokens
  let installCommand = null; // { id, windows, mac, expiresAt }: the last install command shown here, until it expires or is revoked
  let listsLoaded = false; // refreshLists has answered once: Set up your computer waits for it, not for downloads it may never get
  let startStep = "need"; // Set up your computer's step (#start/<key>, public/get-started.js)
  let startHere = false; // a phone chose to see the install command itself instead of opening the walkthrough on the computer
  let invite = null; // { url, expiresAt, copied }: copied true once the clipboard took it; the last invite link made here, shown until it expires
  let toastTimer = null;
  let golemsStarted = false;
  let heldRow = null; // the row being dragged to a new rank; a redraw that takes it off the page ends the hold
  let subscribed = null; // this phone's push subscription: null not checked yet, then true or false
  let doneOpen = false; // the Golems list's Done group, opened by the operator
  const ROUTINES_OPEN_KEY = "gwh-routines-open"; // the Routine Golems group, "1" once opened on this phone
  let boardView = "active"; // which of the desktop Board's views Golems shows: active, standby or completed
  let focus = null; // { key, sheet } from a push's link: the golem card to bring into view, or its sheet to open
  let bannerLater = false; // the encryption banner's Later: hidden until the page reloads
  let licenseLater = false; // the license reminder's Later, the same way
  let renewedAt = 0; // back from a renewal checkout (?renewed=1): the lapsed page waits RENEWING_MS for the payment to land
  let renewingTimer = null;
  let licensePage = false; // the lapsed or renewing page is up: no poll or stream until start() leaves it
  const RENEWING_MS = 2 * 60 * 1000;
  const RENEWING_POLL_MS = 5000;
  let toEncryption = false; // the banner's button: Settings opens at Encryption with the current step's sheet
  let settingsPage = ""; // the open Settings page on the phone (#settings/<id>), empty on the list
  const filters = { workshop: "", workspace: "" };
  const drafts = typeof ChatDrafts === "object" ? ChatDrafts.persistedMap(localStorage) : new Map(); // key -> { text, option }: survives the 10-second re-render; a chat box's words also survive a reload
  const sending = new Set(); // ask keys with an answer in flight
  const MAX_SAY = 2000;

  // ---------- helpers ----------

  let toastExpire = null; // what an action toast does when it goes unanswered
  /** What a tap just did, for a few seconds above the tab bar; errors stay a little longer. An action adds one button. */
  function toast(text, error = false, action = null) {
    const expire = toastExpire;
    toastExpire = null;
    expire?.(); // a new toast replaces an unanswered action
    toastNode.replaceChildren(text);
    if (action) {
      toastExpire = action.onExpire || null;
      toastNode.append(h("button", { type: "button", class: "small toast-action", onclick: () => {
        toastExpire = null;
        clearTimeout(toastTimer);
        toastNode.hidden = true;
        action.run();
      } }, action.label));
    }
    toastNode.classList.toggle("error", error);
    toastNode.classList.toggle("bare", tabs.hidden);
    toastNode.hidden = false;
    liftToast();
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => {
      toastNode.hidden = true;
      const left = toastExpire;
      toastExpire = null;
      left?.();
    }, action?.ms || (error ? 6000 : 3500));
  }

  /** Over an open chat the toast sits above its message row, never on the words typed there. */
  function liftToast() {
    const row = sheet.hidden ? null : sheet.querySelector(".chat-form");
    const frame = row && toastNode.offsetParent;
    toastNode.style.bottom = frame ? `${Math.max(0, frame.getBoundingClientRect().bottom - row.getBoundingClientRect().top) + 8}px` : "";
  }

  // ---------- sends that did not go ----------

  const sendErrors = new Map(); // draft or ask key -> why the last send from it did not go
  const heldDrafts = new Map(); // ask key -> the draft of an answer the hub holds
  const askIdOf = (ask) => ask.askId || ask.id;
  // A held answer's queue key, as the chat keys each question of a split menu ("<ask>~<n>").
  const unsentKey = (u) => `${u.workshopId}:${u.askId}${Number.isInteger(u.part) ? `~${u.part}` : ""}`;
  /** The answer to this need the hub still holds, or could not deliver (feed.unsent), or null. */
  const unsentOf = (ask) => (feed?.unsent || []).find((u) => u.askId && unsentKey(u) === (Number.isInteger(ask.part) ? `${ask.workshopId}:${askIdOf(ask)}~${ask.part}` : `${ask.workshopId}:${askIdOf(ask)}`)) || null;
  /** A sealed send past golemd's 15 minutes cannot go again as it is. */
  const canRetry = (u) => !u.refused && !(u.retryUntil && Date.now() > u.retryUntil);
  const QUEUED_NOTE = "Waiting for your desktop. Sending when it is back.";
  const failedNote = (error) => `Not sent: ${error || "your desktop stayed offline"}.`;

  /** Retry (while it can still go) and Dismiss for a send the hub holds as failed; box: where a message that cannot go again puts its words back. */
  const failedActions = (u, { box = null, text = "" } = {}) => [
    canRetry(u) ? h("button", { type: "button", class: "small", busy: { label: "Retrying…", key: `retry:${u.workshopId}:${u.id}` }, onclick: () => resend(u.workshopId, u.id) }, "Retry") : null,
    !canRetry(u) && box && text ? h("button", { type: "button", class: "small", busy: { key: `edit-send:${u.workshopId}:${u.id}` }, onclick: () => {
      drafts.set(box, { option: null, text });
      const field = sheet.querySelector(".message textarea");
      if (field) field.value = text;
      return dropSend(u.workshopId, u.id);
    } }, "Edit") : null,
    h("button", { type: "button", class: "small", busy: { label: "Dismissing…", key: `drop-send:${u.workshopId}:${u.id}` }, onclick: () => dropSend(u.workshopId, u.id) }, "Dismiss"),
  ].filter(Boolean);
  /** What a said entry (a message the hub holds or could not send) offers: its sealed copy's age counts as the hub counts it. */
  const saidActions = (s) => failedActions({ workshopId: s.workshopId, id: s.id, refused: s.refused, retryUntil: (feed?.unsent || []).find((u) => u.id === s.id)?.retryUntil }, { box: s.kind === "message" ? `message:${s.workshopId}/${s.golemId}` : null, text: s.text });

  function fillErrors(slot) {
    const rows = JSON.parse(slot.dataset.keys).flatMap((key) => {
      const own = sendErrors.get(key);
      // A whole menu's card also shows any one question's answer that did not go.
      const held = (feed?.unsent || []).filter((u) => u.state === "failed" && u.askId && (unsentKey(u) === key || `${u.workshopId}:${u.askId}` === key));
      return [
        own ? h("div", { class: "send-error", role: "alert" }, [h("span", {}, own), h("button", { type: "button", class: "small", onclick: () => clearError(key) }, "Dismiss")]) : null,
        ...held.map((u) => h("div", { class: "send-error", role: "alert" }, [h("span", {}, failedNote(u.error)), ...failedActions(u)])),
      ];
    });
    slot.replaceChildren(...rows.filter(Boolean));
  }

  /** The inline row where an error for these keys shows: above the message box or inside the card, never over either. */
  function errorSlot(...keys) {
    const slot = h("div", { class: "send-errors", "data-keys": JSON.stringify(keys.filter(Boolean)) });
    fillErrors(slot);
    return slot;
  }

  const slotsFor = (key) => [...document.querySelectorAll(".send-errors")].filter((slot) => JSON.parse(slot.dataset.keys).includes(key));

  /** Shown in the key's row; with none on screen, as a toast. */
  function sayError(key, text) {
    sendErrors.set(key, text);
    const slots = slotsFor(key);
    for (const slot of slots) fillErrors(slot);
    if (!slots.some((slot) => slot.getClientRects().length)) toast(text, true);
  }

  function clearError(key) {
    sendErrors.delete(key);
    for (const slot of slotsFor(key)) fillErrors(slot);
  }

  /** Retry: the same words go again from the hub. */
  async function resend(workshopId, id) {
    try {
      await withFaceId(() => api("POST", `/api/said/${encodeURIComponent(workshopId)}/${encodeURIComponent(id)}/retry`, {}));
    } catch (error) {
      toast(error.message, true);
    }
    await redrawSends();
  }

  async function dropSend(workshopId, id) {
    try {
      await api("DELETE", `/api/said/${encodeURIComponent(workshopId)}/${encodeURIComponent(id)}`);
    } catch (error) {
      toast(error.message, true);
    }
    await redrawSends();
  }

  let heldMark = "[]";
  /** A held send changed: error rows are filled again, and a golem's sheet with nothing being typed is drawn again (the chat redraws itself). */
  function redrawHeld() {
    const mark = JSON.stringify((feed?.unsent || []).map((u) => [u.id, u.state]));
    if (mark === heldMark) return;
    heldMark = mark;
    for (const slot of document.querySelectorAll(".send-errors")) fillErrors(slot);
    if (sheetGolem && !sheet.hidden && !sheet.querySelector(".chat-sheet") && ![...sheet.querySelectorAll("textarea")].some((box) => box.value)) openGolem(sheetGolem).catch(() => {});
  }

  async function redrawSends() {
    await load();
    if (sheetGolem && !sheet.hidden) await openGolem(sheetGolem);
  }

  // A button that waits on the hub (public/busy.js): it says it is working, its row or card takes no more taps until it ends, and a failure or the 60 s ceiling gives the controls back.
  const busyBox = Busy.create({ doc: document, toast: (text, error) => toast(text, error) });
  const BUSY_EVENTS = new Set(["onclick", "onchange", "onsubmit"]);

  /** busy: true, the working words ("Revoking…"), or { label, key }: key names the action across redraws (a row's id); without one, the button's own words do. */
  const busyOptions = (busy) => (typeof busy === "string" ? { label: busy } : busy === true ? {} : busy);

  function h(tag, attrs = {}, children = []) {
    const node = document.createElement(tag);
    let busyTap = null;
    for (const [key, value] of Object.entries(attrs)) {
      if (value === undefined || value === null || value === false || key === "busy") continue;
      // busy: a control whose tap waits on the hub goes through busyBox; any other acts on each tap.
      if (attrs.busy && BUSY_EVENTS.has(key)) busyTap = [key.slice(2), value];
      else if (key.startsWith("on")) node.addEventListener(key.slice(2), value);
      else if (key === "text") node.textContent = value;
      else node.setAttribute(key, value === true ? "" : value);
    }
    for (const child of [].concat(children)) if (child !== null && child !== undefined && child !== false) node.append(child.nodeType ? child : String(child));
    if (busyTap) {
      const { label = null, key = null } = busyOptions(attrs.busy);
      node.addEventListener(busyTap[0], busyBox.wrap(node, busyTap[1], { label, key: key || `text:${node.textContent}` }));
    }
    return node;
  }


  // public/claude-account.js
  const metaLine = (parts, account) => ClaudeAccount.meta(h, parts, account);
  // A golem's line under its name, ending in the model and effort the desktop Board tags show.
  const golemMeta = (g) => metaLine([g.workshop, g.workspace, g.flow, g.model === "default" ? "model default" : g.model, g.effort && `effort ${g.effort}`], g.account);

  // Sealed records from keyed workshops (public/sealed.js): opened here with this device's keys, never by the hub.
  const sealed = typeof GolemworksSealed !== "undefined" && typeof GolemworksE2E !== "undefined" ? GolemworksSealed.create({ E: GolemworksE2E, loadKeys: () => GolemworksE2E.phoneKeyStore().load(), storage: localStorage }) : null;
  const opened = (what, ...args) => (sealed ? sealed[what](...args) : args.at(-1));

  // Send a request's form (public/requests.js); it keeps what was typed across re-renders.
  const requestForm = typeof RequestForm !== "undefined" ? RequestForm.create({ h, api: (...args) => api(...args), desktop: DESKTOP, build: document.querySelector('meta[name="golemworks-build"]')?.content || "dev", lastScreen: () => (DESKTOP_REPORT ? "report" : DESKTOP ? null : lastScreen), rerender: () => render(), relist: () => showRequests(), operator: () => Boolean(me?.operator), pager: ListPager }) : null;

  /** This device's time zone, as a query value. */
  const timeZone = () => encodeURIComponent(Intl.DateTimeFormat().resolvedOptions().timeZone || "");

  async function api(method, path, body) {
    const response = await fetch(HUB + path, {
      method,
      credentials: CREDENTIALS,
      headers: body !== undefined ? { "Content-Type": "application/json" } : {},
      body: body !== undefined ? JSON.stringify(body) : undefined,
    });
    const data = await response.json().catch(() => ({}));
    // confirm: on a desktop, the change a 428 wants its own passkey check for.
    if (!response.ok) throw Object.assign(new Error(data.error || `HTTP ${response.status}`), { status: response.status, confirm: data.confirm || null, suspended: data.suspended === true ? data : null, lapsed: data.lapsed || null });
    return data;
  }

  // ---------- Chat's mic (public/chat-mic.js) ----------

  let phoneMic = null;
  const settlingKeys = new Set(); // boxes whose Send waits on a recording's words
  /** The app's one mic for this source, or null: no way to turn speech into text here, so no mic is drawn. */
  function micFor() {
    const source = typeof PhoneMic === "undefined" ? null : PhoneMic.sourceOf({ me, desktop: DESKTOP });
    if (!source) return null;
    if (phoneMic?.source !== source) phoneMic = PhoneMic.create({ source, transcribe: transcribeHere, onWords: wordsInto, say: (key, line) => (line ? sayError(key, line) : clearError(key)) });
    return phoneMic;
  }
  // A recording stops, unsent, when the app is left: the phone's mic is never live behind another app or a locked screen.
  document.addEventListener("visibilitychange", () => {
    if (document.visibilityState === "hidden") phoneMic?.cancel();
  });

  /** The hub's Whisper: the recording goes up as WAV, its words come back; the hub keeps neither. */
  async function transcribeHere(wav) {
    const response = await fetch(`${HUB}/api/stt`, { method: "POST", credentials: CREDENTIALS, headers: { "Content-Type": "audio/wav" }, body: wav });
    const data = await response.json().catch(() => ({}));
    if (!response.ok) throw new Error(data.error || `The recording could not be turned into text (HTTP ${response.status}).`);
    return data;
  }

  /** Words from the mic go where the cursor is in that key's box (or into its draft when the box is not drawn); never sent. */
  function wordsInto(key, text, { atEnd = false } = {}) {
    const box = [...document.querySelectorAll("textarea[data-draft]")].find((el) => el.dataset.draft === key);
    const value = box ? box.value : drafts.get(key)?.text || "";
    const at = box && !atEnd ? box.selectionStart ?? value.length : value.length;
    const to = box && !atEnd ? box.selectionEnd ?? at : at;
    const before = value.slice(0, at);
    const after = value.slice(to);
    const words = `${before && !/\s$/.test(before) ? " " : ""}${text}${after && !/^\s/.test(after) ? " " : ""}`;
    drafts.set(key, { ...(drafts.get(key) || { option: null }), text: before + words + after });
    if (!box) return;
    box.value = before + words + after;
    const cursor = before.length + words.length;
    box.setSelectionRange?.(cursor, cursor);
    box.dispatchEvent(new Event("input"));
    box.focus();
  }

  // ---------- attachments ----------

  const MAX_FILES = 10;
  // The hub takes 25 MB a file; a sealed file is up to a few KB larger (its stream's tags and padding).
  const MAX_FILE_BYTES = 25 * 1024 * 1024 - 64 * 1024;
  const attached = new Map(); // draft key -> [{ file, id, url }]: picked for the next send (id once uploaded); survives re-renders
  const sizeText = (n) => (n >= 1024 * 1024 ? `${(n / 1024 / 1024).toFixed(1)} MB` : `${Math.max(1, Math.round(n / 1024))} KB`);
  /** A golem in a names-only workspace takes no attachments from the phone. */
  const namesOnly = (workshopId, golemId) => Boolean(feed?.workshops.find((w) => w.id === workshopId)?.golems.find((g) => g.id === golemId)?.namesOnly);

  /** Attach (iOS offers Photo Library, Take Photo or Choose File) and the picked files as chips, each removable; plus: a round + for a chat's composer row, returned apart as { button, bar }. */
  function attachBar(key, { disabled = false, plus = false } = {}) {
    const count = h("span", { class: "item-foot" });
    const chips = h("ul", { class: "attached", "aria-label": "Attachments" });
    const draw = () => {
      const list = attached.get(key) || [];
      chips.replaceChildren(...list.map((a) => h("li", { class: "chip" }, [
        a.url ? h("img", { src: a.url, alt: "" }) : h("span", { class: "chip-icon", "aria-hidden": "true" }, fileIcon()),
        h("span", { class: "chip-name" }, a.file.name),
        h("span", { class: "chip-size" }, sizeText(a.file.size)),
        h("button", { type: "button", class: "chip-remove", disabled, "aria-label": `Remove ${a.file.name}`, onclick: () => (dropAttachment(key, a), draw()) }, "×"),
      ])));
      chips.hidden = !list.length;
      count.textContent = list.length ? `${list.length} of ${MAX_FILES}, 25 MB each at most` : "";
    };
    const input = h("input", { type: "file", multiple: true, hidden: true, onchange: () => {
      const list = [...(attached.get(key) || [])];
      for (const file of input.files) {
        if (list.length >= MAX_FILES) {
          toast(`At most ${MAX_FILES} attachments a message`, true);
          break;
        }
        if (!file.size) toast(`${file.name} is empty`, true);
        else if (file.size > MAX_FILE_BYTES) toast(`${file.name} is over 25 MB`, true);
        else list.push({ file, id: null, url: file.type.startsWith("image/") ? URL.createObjectURL(file) : null });
      }
      input.value = "";
      attached.set(key, list);
      draw();
    } });
    draw();
    if (plus) {
      const button = h("button", { type: "button", class: "chat-plus", disabled, "aria-label": "Attach photos or files", onclick: () => input.click() }, plusIcon());
      return { button, bar: h("div", { class: "attach-bar" }, [chips, count, input]) };
    }
    const button = h("button", { type: "button", class: "small attach", disabled, "aria-label": "Attach photos or files", onclick: () => input.click() }, [clipIcon(), "Attach"]);
    return h("div", { class: "attach-bar" }, [h("div", { class: "attach-row" }, [button, count]), input, chips]);
  }

  const svg = (paths) => {
    const node = document.createElementNS("http://www.w3.org/2000/svg", "svg");
    node.setAttribute("viewBox", "0 0 24 24");
    node.setAttribute("aria-hidden", "true");
    node.setAttribute("class", "attach-icon");
    for (const d of paths) {
      const p = document.createElementNS("http://www.w3.org/2000/svg", "path");
      p.setAttribute("d", d);
      node.append(p);
    }
    return node;
  };
  const clipIcon = () => svg(["M20 11.5 12.6 19a5 5 0 0 1-7.1-7.1L13.3 4a3.3 3.3 0 0 1 4.7 4.7l-7.8 7.8a1.6 1.6 0 0 1-2.3-2.3L15 7"]);
  const fileIcon = () => svg(["M7 3h7l4 4v14H7z", "M14 3v4h4"]);
  const plusIcon = () => svg(["M12 5v14", "M5 12h14"]);

  /** A chip removed: an upload the hub holds for it is deleted there too. */
  function dropAttachment(key, a) {
    attached.set(key, (attached.get(key) || []).filter((x) => x !== a));
    if (a.url) URL.revokeObjectURL(a.url);
    if (a.id) api("DELETE", `/api/attachments/${encodeURIComponent(a.id)}`).catch(() => {});
  }

  function clearAttached(key) {
    for (const a of attached.get(key) || []) if (a.url) URL.revokeObjectURL(a.url);
    attached.delete(key);
  }

  // ---------- encrypted actions (public/acts.js) ----------

  // Once this phone holds the account key, answers, messages and files go sealed for their workshop, and replies, relays and the log open here.
  let actsMade = null;
  async function sealer() {
    if (typeof Acts === "undefined" || typeof GolemworksE2E === "undefined") return null;
    actsMade ||= GolemworksE2E.init().then((E) => Acts.create({ E, store: E.phoneKeyStore(), account: () => api("GET", "/api/devices"), memo: Acts.localMemo(localStorage) }));
    // Null only while this device holds no account key; after that a send seals or fails, never goes plain.
    return (await actsMade).sealing();
  }

  /** The sealer for showing what the hub keeps: none when it cannot be had, so sealed items show as unopened. */
  const openerOrNull = () => sealer().then((acts) => acts || null, () => null);

  /** The sealer for an act to one workshop: none for a workshop that holds no account key yet (Acts.plainFor), else as sealer(). */
  async function sealerFor(workshopId) {
    const acts = await sealer();
    if (!acts) return null;
    const everSealed = Boolean((sealed && sealed.wasSealed(workshopId)) || taskReader?.sticky(acts.accountId()));
    return Acts.plainFor(feed, workshopId, { everSealed }) ? null : acts;
  }

  /** A sealed answer or message: what it says, the golem and each file's name, type and ref go inside; the hub sees ids alone. */
  function sealedBody(acts, workshopId, kind, inner, key, ids) {
    const id = acts.uuid();
    const files = (attached.get(key) || []).map((a) => ({ id: a.id, ref: a.ref, name: a.file.name, type: a.file.type || "application/octet-stream" }));
    const sealed = acts.seal(workshopId, kind, id, { ...inner, files });
    return { id, golemId: inner.golemId, sealed, ...(ids.length ? { attachments: ids } : {}) };
  }

  /** Uploads what is not up yet, one file at a time (sealed: encrypted here first); returns every id for the send. Runs inside withFaceId, after the check. */
  async function uploadAttached(key, workshopId, acts = null) {
    const list = attached.get(key) || [];
    for (const a of list) {
      // An upload made before this phone could seal goes up again, sealed.
      if (a.id && (!acts || a.ref)) continue;
      const sealedFile = acts ? acts.sealFile(workshopId, new Uint8Array(await a.file.arrayBuffer())) : null;
      const response = await fetch(`${HUB}/api/attachments/${encodeURIComponent(workshopId)}`, {
        method: "POST",
        credentials: CREDENTIALS,
        headers: sealedFile ? { "Content-Type": "application/octet-stream", "X-File-Name": "sealed" } : { "Content-Type": a.file.type || "application/octet-stream", "X-File-Name": encodeURIComponent(a.file.name) },
        body: sealedFile ? sealedFile.blob : a.file,
      });
      const data = await response.json().catch(() => ({}));
      if (!response.ok) throw Object.assign(new Error(data.error || `${a.file.name}: HTTP ${response.status}`), { status: response.status });
      a.id = data.id;
      a.ref = sealedFile?.ref || null;
    }
    return list.map((a) => a.id);
  }

  /** A send that failed because the hub no longer holds an upload: those go up again next time. */
  function forgetUploads(key, error) {
    if (/attachment is gone/.test(error.message)) for (const a of attached.get(key) || []) a.id = null;
  }

  // ---------- attachments the operator sent, kept on this phone ----------

  // The hub deletes a file once golemd has it, so the phone that sent it keeps the copy the operator can open again.
  const KEPT_MS = 30 * 24 * 60 * 60 * 1000;
  let keptDb = null;
  const kept = new Map(); // "<said id>:<n>" -> { name, type, url } once read this session
  const keptWaiting = new Map(); // "<said id>:<n>" -> resolves of chips drawn before this phone kept that file
  function openKept() {
    keptDb ||= new Promise((resolve) => {
      try {
        const request = indexedDB.open("golemworks-sent", 1);
        request.onupgradeneeded = () => request.result.createObjectStore("files");
        request.onsuccess = () => resolve(request.result);
        request.onerror = () => resolve(null);
      } catch {
        resolve(null);
      }
    });
    return keptDb;
  }
  const done = (request) => new Promise((resolve) => {
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => resolve(null);
  });

  /** After a send: each file under its said id and place, for 30 days. Storage refused (a private window) keeps nothing. */
  async function keepSent(saidId, list) {
    if (!saidId || !list?.length) return;
    // This session has them at once: a chip drawn while the send was on its way (its bubble Queued) shows the photo now.
    list.forEach((a, i) => {
      const key = `${saidId}:${i}`;
      const file = { name: a.file.name, type: a.file.type || "", url: URL.createObjectURL(a.file) };
      kept.set(key, file);
      for (const resolve of keptWaiting.get(key) || []) resolve(file);
      keptWaiting.delete(key);
    });
    const db = await openKept();
    if (!db) return;
    try {
      // Bytes, not the File: some WebKit builds refuse a Blob in IndexedDB. Read first, since a transaction ends at an await.
      const files = await Promise.all(list.map(async (a) => ({ name: a.file.name, type: a.file.type || "", bytes: await a.file.arrayBuffer(), at: Date.now() })));
      const store = db.transaction("files", "readwrite").objectStore("files");
      files.forEach((file, i) => store.put(file, `${saidId}:${i}`));
    } catch {}
  }

  async function keptFile(key) {
    if (kept.has(key)) return kept.get(key);
    const db = await openKept();
    let entry = null;
    try {
      entry = db && (await done(db.transaction("files").objectStore("files").get(key)));
    } catch {}
    if (kept.has(key)) return kept.get(key); // kept by a send while this read was out
    const file = entry?.bytes ? { name: entry.name, type: entry.type, url: URL.createObjectURL(new Blob([entry.bytes], { type: entry.type })) } : null;
    if (file) {
      kept.set(key, file);
      return file;
    }
    // Not kept (yet): a send from this phone still on its way keeps it (keepSent); another device's file never comes, and its chip stays a name.
    return new Promise((resolve) => keptWaiting.set(key, [...(keptWaiting.get(key) || []), resolve]));
  }

  /** Copies past 30 days go, once a session. */
  async function pruneKept() {
    const db = await openKept();
    if (!db) return;
    try {
      const cursor = db.transaction("files", "readwrite").objectStore("files").openCursor();
      cursor.onsuccess = () => {
        const at = cursor.result;
        if (!at) return;
        if (!(at.value?.at > Date.now() - KEPT_MS)) at.delete();
        at.continue();
      };
    } catch {}
  }

  /** A said entry's files as chips: a thumbnail or file icon to tap when this phone kept it, its name only when not. */
  function sentFiles(s) {
    return h("ul", { class: "attached sent", "aria-label": "Attachments you sent" }, s.files.map((name, i) => {
      const key = `${s.id}:${i}`;
      const icon = h("span", { class: "chip-icon", "aria-hidden": "true" }, fileIcon());
      const chip = h("button", { type: "button", class: "chip sent-file", disabled: true, title: "Kept only on the device that sent it", "aria-label": `${name} (kept only on the device that sent it)` }, [icon, h("span", { class: "chip-name" }, name)]);
      keptFile(key).then((file) => {
        if (!file) return;
        chip.disabled = false;
        chip.removeAttribute("title");
        chip.setAttribute("aria-label", `Open ${name}`);
        if (file.type.startsWith("image/")) icon.replaceWith(h("img", { src: file.url, alt: "" }));
        chip.onclick = () => showFile(file);
      });
      return h("li", {}, chip);
    }));
  }

  /** A photo full screen (tap or Close to go back); any other file opens as the phone opens a download. */
  function showFile(file) {
    if (!file.type.startsWith("image/")) {
      const link = h("a", { href: file.url, download: file.name, target: "_blank", rel: "noopener" });
      document.body.append(link);
      link.click();
      link.remove();
      return;
    }
    const close = () => viewer.remove();
    const viewer = h("div", { class: "viewer", role: "dialog", "aria-modal": "true", "aria-label": file.name, onclick: (e) => e.target === viewer && close() }, [
      h("img", { src: file.url, alt: file.name }),
      h("div", { class: "viewer-bar" }, [h("span", { class: "viewer-name" }, file.name), h("button", { type: "button", class: "small", onclick: close }, "Close")]),
    ]);
    document.getElementById("app").append(viewer);
    viewer.querySelector("button").focus({ preventScroll: true });
  }

  // ---------- Face ID for answers, messages and security changes ----------

  // A confirm challenge fetched ahead, so the Face ID prompt opens inside the tap: Safari opens one only from a tap.
  const TICKET_MS = 4 * 60 * 1000;
  let freshUntil = 0;
  let ticket = null; // { options, challengeId, at }

  let preparing = null; // the challenge fetch in flight: a resume and a poll at once share it
  function prepareConfirm() {
    if (ticket && Date.now() - ticket.at < TICKET_MS) return Promise.resolve();
    preparing ||= api("POST", "/api/auth/confirm/options")
      .then((out) => (ticket = { ...out, at: Date.now() }))
      .catch(() => (ticket = null))
      .finally(() => (preparing = null));
    return preparing;
  }

  /** Runs send() after one Face ID check when the last one is older than 5 minutes. Call it before any await in a tap handler. */
  async function withFaceId(send) {
    if (me?.strict) return withCheckFor(send);
    if (Date.now() < freshUntil - 15000) {
      try {
        return await send();
      } catch (error) {
        if (error.status !== 428) throw error;
        freshUntil = 0;
      }
    }
    try {
      return await checkThenSend(send);
    } catch (error) {
      if (!error.faceId) throw error;
      return retryFaceId(send, error);
    }
  }

  /** A desktop: send(), and when the hub wants a check for this change (a 428 naming it), one passkey check for that change, then send() again. */
  async function withCheckFor(send) {
    try {
      return await send();
    } catch (error) {
      if (error.status !== 428 || !error.confirm) throw error;
      try {
        return await checkThenSend(send, error.confirm);
      } catch (failed) {
        if (!failed.faceId) throw failed;
        return retryFaceId(send, failed, error.confirm);
      }
    }
  }

  /** One passkey check (for the change `key` names, on a desktop), then send(). A check the device refuses (it never reaches the hub) throws with faceId set and the browser's reason. */
  async function checkThenSend(send, key = null) {
    const held = ticket && Date.now() - ticket.at < TICKET_MS ? ticket : null;
    ticket = null;
    const { options, challengeId } = held || (await api("POST", "/api/auth/confirm/options"));
    let response;
    const began = Date.now();
    try {
      response = await SimpleWebAuthnBrowser.startAuthentication({ optionsJSON: options });
    } catch (error) {
      prepareConfirm();
      const cause = error.cause || error;
      const why = { name: cause.name || error.name || "Error", code: error.code && error.code !== "ERROR_PASSTHROUGH_SEE_CAUSE_PROPERTY" ? error.code : null, message: String(cause.message || error.message || "").slice(0, 200) };
      api("POST", "/api/auth/confirm/failed", why).catch(() => {});
      throw Object.assign(new Error(`${CHECK_START} did not go through (${why.name}${why.message ? `: ${why.message}` : ""}). Nothing was sent.`), { faceId: true });
    }
    // took: how long the sheet was up, so the hub logs a check iOS refused once and then let through.
    const out = await api("POST", "/api/auth/confirm/verify", { challengeId, response, took: Date.now() - began, ...(key ? { for: key } : {}) });
    freshUntil = Date.parse(out.freshUntil) || 0;
    prepareConfirm();
    return send();
  }

  const RETRY_MS = 30000;
  /** A refused check waits here for its Try again button, named for the check (Face ID, a fingerprint or a password manager on a phone): a new tap, so Safari opens the passkey sheet, with a fresh challenge. */
  function retryFaceId(send, failed, key = null) {
    return new Promise((resolve, reject) => {
      const giveUp = () => reject(new Error(`${CHECK_START} did not go through; nothing was sent`));
      toast(failed.message, true, { label: `Try ${CHECK} again`, ms: RETRY_MS, onExpire: giveUp, run: () => {
        checkThenSend(send, key).then(resolve, (error) => (error.faceId ? retryFaceId(send, error, key).then(resolve, reject) : reject(error)));
      } });
    });
  }

  function ago(iso) {
    if (!iso) return "";
    const s = Math.max(0, (Date.now() - Date.parse(iso)) / 1000);
    if (s < 60) return "just now";
    if (s < 3600) return `${Math.floor(s / 60)}m ago`;
    if (s < 86400) return `${Math.floor(s / 3600)}h ago`;
    return `${Math.floor(s / 86400)}d ago`;
  }

  const pill = (state, g = null) => h("span", { class: "pill", "data-state": state }, [h("span", { class: "dot", "data-state": state }), stateLabel(state, g)]);
  // Only an overlord's blocked reads "Needs you": a golem's need is its overlord's to handle first.
  const stateLabel = (state, g) => (state === "blocked" && g && g.type !== "overlord" ? "Blocked" : state === "queued" && g?.queueLane ? `Queued for a ${g.queueLane} slot` : STATE_LABEL[state] || state);

  // ---------- data ----------

  async function load() {
    try {
      const next = await opened("feed", await api("GET", "/api/feed"));
      // Launch, done and close motions come from comparing the fleet before and after, as on the desktop Board.
      if (hasGolems()) Golems.observe(allPanes(feed), allPanes(next), { wasLoaded: Boolean(feed), onBoard: () => true, order: (panes) => panes });
      feed = next;
      pruneAskMarks();
      markAnswered();
      // Another tab can sign someone else in here, and every poll then answers for them: Send feedback changes hands with it.
      if (me?.signedIn && next.accountId && requestForm?.belongsTo(next.accountId) && onReport()) {
        render();
        if (me.requests) requestForm.load();
      }
      quietPolled(next.workshops);
      reviveStream();
      redrawHeld();
      // Seen sealed with the key held: from now on this phone sends tasks only sealed and trusts no plaintext list.
      if (feed?.encryption?.tasksSealed && taskReader && !taskReader.sticky(myAccount())) sealer().then((acts) => acts && taskReader.markSealed(acts.accountId()), () => {});
      // A Stop requiring sealed by a device holding the key (never the hub's own word) lets plaintext tasks back in.
      else if (feed?.encryption?.stop && !feed.encryption.tasksSealed && taskReader?.sticky(myAccount())) sealer().then((acts) => acts && taskReader.acceptStop(acts, feed.encryption.stop) && (loadTasks(), loadWaiting()), () => {});
      conn.textContent = "";
      conn.dataset.state = "";
      prepareConfirm();
      // A poll that gets the fleet after the splash said it could not: the screen it waited for is here.
      splash?.clear();
    } catch (error) {
      // 401: signed out; lapsed: hub services ended since the page loaded, and start() shows why.
      if (error.status === 401 || error.lapsed) return start();
      conn.textContent = "Offline";
      conn.dataset.state = "error";
    }
    quietRender();
    refreshSaid();
    // A chat whose fetch failed as the sheet opened has no panel yet: it opens once the feed answers.
    if (quietStale() && !document.getElementById("sheet-quiet")) quietArrived().catch(() => {});
    refreshQuiet().catch(() => {});
    landOnAsk();
    if (screen === "artifacts" || Date.now() - artifactsAt > ACCOUNTS_EVERY_MS) loadArtifacts();
    if (screen === "tasks") loadTasks();
    if (screen === "waiting") loadWaiting();
    if (screen === "projects") loadProjects();
    if (screen === "priority") loadPriority();
    if (onAdminStats() && !stats) loadStats();
  }

  /** A render nobody asked for (a poll, a motion ending): skipped mid-drag or while a picker is open, so neither is torn away. */
  function quietRender() {
    // The Artifacts search box too: a rebuilt page would drop the keyboard mid-word.
    if (heldRow?.isConnected || (main.contains(document.activeElement) && (["SELECT", "TEXTAREA"].includes(document.activeElement.tagName) || document.activeElement === artifactSearch || document.activeElement.matches(".priority input")))) return;
    // A link selected to copy (sign-up, invite, install command): a rebuild would drop it before Copy; held for at most a minute.
    if (linkSelected()) {
      linkHeldAt ||= Date.now();
      if (Date.now() - linkHeldAt < 60000) return void (renderAfterSelect = true);
    }
    linkHeldAt = 0;
    // A finger down: rebuilding the page under it would swallow the tap (iOS fires no click on a replaced button), so it waits.
    if (touching && Date.now() - touchAt < 2000) return void (renderAfterTouch = true);
    render();
  }
  /** True while the page's selection sits in a shown link (.invite-url); other selected text never holds a render. */
  function linkSelected() {
    const selected = getSelection();
    if (!selected || selected.isCollapsed) return false;
    const node = selected.anchorNode;
    const el = node?.nodeType === 1 ? node : node?.parentElement;
    return Boolean(el?.closest(".invite-url") && main.contains(el));
  }
  let linkHeldAt = 0;
  let renderAfterSelect = false;
  // The held link let go of: the render it held runs now, not at the next poll.
  document.addEventListener("selectionchange", () => {
    if (!renderAfterSelect || linkSelected()) return;
    renderAfterSelect = false;
    quietRender();
  });
  let touching = false;
  let touchAt = 0; // a touch with no lift (the app left mid-touch) stops holding renders after 2 seconds
  let renderAfterTouch = false;
  addEventListener("pointerdown", () => ((touching = true), (touchAt = Date.now())), true);
  for (const type of ["pointerup", "pointercancel"]) addEventListener(type, () => {
    touching = false;
    if (!renderAfterTouch) return;
    renderAfterTouch = false;
    // After the click the lift makes.
    setTimeout(quietRender, 350);
  }, true);

  function schedule() {
    clearTimeout(pollTimer);
    if (licensePage) return;
    if (document.visibilityState === "visible") pollTimer = setTimeout(async () => {
      await load();
      // A device step whose live event was missed (the page asleep, the stream reconnecting) still shows within one poll.
      enroll?.refresh();
      schedule();
    }, POLL_MS);
  }

  // ---------- screens ----------

  function render() {
    if (!me?.signedIn || licensePage) return;
    // Backstop for an exit start() missed: any signed-in screen drawn with the fleet takes the splash away.
    if (feed) splash?.clear();
    const needing = needCount();
    badge.hidden = !needing;
    badge.textContent = String(needing);
    badge.setAttribute("aria-label", `${needing} need${needing === 1 ? "s" : ""} you`);
    const group = DESKTOP ? null : TabGroups.groupOf(screen);
    for (const a of tabs.querySelectorAll("a")) {
      // A group's tab is lit as "true": its switch names the page, so a screen reader hears "current page" once.
      if (a.dataset.screen === screen || a.dataset.screen === group) a.setAttribute("aria-current", a.dataset.screen === group ? "true" : "page");
      // Golem Priority opens from Fleet, so Fleet's tab stays lit.
      else if (screen === "priority" && a.dataset.screen === "fleet") a.setAttribute("aria-current", "true");
      else a.removeAttribute("aria-current");
    }
    const page = screen === "overlords" ? SETTINGS_PAGES.find((p) => p.id === settingsPage) : null;
    const adminTab = tabs.querySelector('[data-screen="admin"]');
    if (adminTab) adminTab.hidden = !me?.operator;
    title.textContent = DESKTOP ? (DESKTOP_ADMIN ? "Admin" : DESKTOP_REPORT ? "Send feedback" : "Account") : page?.name || (group && TabGroups.GROUPS[group].name) || { admin: "Admin", fleet: "Fleet", overlords: "More", artifacts: "Artifacts", tasks: "Tasks", waiting: "Waiting on you", priority: "Golem Priority", projects: "Projects", start: "Set up your computer" }[screen];
    document.getElementById("back").hidden = !page && screen !== "priority";
    document.querySelector(".brand-mark").hidden = Boolean(page);
    const view = { admin: adminView, report: reportView, fleet: fleetView, overlords: overlordsView, artifacts: artifactsView, tasks: tasksView, waiting: waitingView, projects: projectsView, priority: priorityView, start: startView }[screen]();
    main.replaceChildren(...[].concat(group ? groupSwitch(group) : [], view));
    // Cards scrolled out of view stand still, as on the desktop.
    const board = document.getElementById("board");
    if (board && hasGolems()) Golems.watchBoard(board);
    if (screen === "fleet" && feed) showFocus();
    showBanner();
  }

  /** The switch at the top of a grouped tab (public/tab-groups.js): a link to each of its screens, the one showing marked. */
  function groupSwitch(group) {
    const { name, screens } = TabGroups.GROUPS[group];
    // data-tour tab-<screen>: the walkthrough and the Feature guide point at a grouped screen here, as they did at its own tab.
    return h("nav", { class: "segments", "aria-label": name }, screens.map((s) => h("a", { href: `#${s.screen}`, "data-tour": `tab-${s.screen}`, "aria-current": s.screen === screen ? "page" : null, onclick: (e) => (e.preventDefault(), location.replace(`#${s.screen}`)) }, s.name)));
  }

  /** The banner while anything is unencrypted (public/encryption-guide.js): its button opens Settings at Encryption; Later hides it until the page reloads. */
  function showBanner() {
    // Held while the welcome is open: a new user sees only the welcome.
    const welcome = typeof Tour !== "undefined" && Tour.open();
    const said = !bannerLater && !welcome && typeof EncryptionGuide !== "undefined" ? EncryptionGuide.banner(feed?.encryption, enroll?.view(), { desktop: DESKTOP, screen: screen === "overlords" && !settingsPage ? "settings" : screen }) : null;
    // A license reminder comes first (README "Lapsed licenses"); its Later hides it until the page reloads, as the encryption banner's does.
    const reminder = !licenseLater && !welcome && typeof LicenseNotice !== "undefined" ? LicenseNotice.banner(me?.license) : null;
    if (reminder) {
      bannerNode.hidden = false;
      if (bannerNode.dataset.key === reminder.key) return;
      bannerNode.dataset.key = reminder.key;
      bannerNode.replaceChildren(
        h("div", { class: "grow" }, [h("strong", {}, reminder.title), h("span", { class: "note" }, reminder.detail)]),
        h("div", { class: "row" }, [h("button", { type: "button", class: "small", onclick: () => ((licenseLater = true), showBanner()) }, "Later"), reminder.action ? h("button", { type: "button", class: "small primary", id: "license-renew", busy: "Renewing…", onclick: (e) => renew(e.currentTarget) }, reminder.action) : null]),
      );
      return;
    }
    const key = said ? `${said.title}|${said.action}` : "";
    bannerNode.hidden = !said;
    // Rebuilt only when it says something new, so a poll never swaps a button under a finger.
    if (bannerNode.dataset.key === key) return;
    bannerNode.dataset.key = key;
    bannerNode.replaceChildren(...(said ? [
      h("div", { class: "grow" }, [h("strong", {}, said.title), h("span", { class: "note" }, said.detail)]),
      h("div", { class: "row" }, [h("button", { type: "button", class: "small", onclick: () => ((bannerLater = true), showBanner()) }, "Later"), h("button", { type: "button", class: "small primary", onclick: () => openEncryption(said.href) }, said.action)]),
    ] : []));
  }

  function openEncryption(href) {
    toEncryption = true;
    if (location.hash === href) route();
    else location.hash = href;
  }

  // The desktop's words for the Merged today count (golemworks src/shared/terminology.js).
  const MERGED_TERMS = { mergedToday: "Merged today", mergedTodayCount: "PRs merged today", mergedTodayUnknown: "Merged today is unknown: GitHub has not answered your computer yet", mergedListOpen: "Tap to see what merged" };

  /** The Merged today list of an overlord's workshop: today's merges on this phone's clock, newest first; an unknown field shows a dash. */
  function openMerged(pane) {
    const w = feed?.workshops.find((shop) => shop.id === pane?.workshopId);
    const all = Array.isArray(w?.merged?.merges) ? w.merged.merges : [];
    const onToday = typeof MergedToday !== "undefined" ? MergedToday.mergedToday(all) : all;
    const today = [...onToday].sort((a, b) => Date.parse(b.at) - Date.parse(a.at));
    const dash = "\u2014";
    const notes = [w?.merged?.known === false && "Your computer has not heard from GitHub yet, so this list may miss some merges.", !today.length && "Nothing has merged today yet."].filter(Boolean);
    const time = (at) => new Date(at).toLocaleTimeString([], { hour: "numeric", minute: "2-digit" });
    const band = (score) => {
      if (score >= 4) return "ok";
      return score >= 3 ? "look" : "bad";
    };
    const grades = (m) => (Array.isArray(m.grades) && m.grades.length ? m.grades.map((g) => h("span", { class: `merged-grade grade-${band(g.score)}` }, `${g.name} ${g.score}`)) : h("span", {}, `Not graded: ${dash}`));
    // Rows come cleaned, the link rebuilt from repo and number: by the hub (src/summary.js) or, sealed, by public/sealed.js.
    const row = (m) =>
      h("li", { class: "merged-row" }, [
        h("a", { class: "merged-title", href: `https://github.com/${m.repo}/pull/${m.number}`, target: "_blank", rel: "noopener" }, m.title || `${m.repo}#${m.number}`),
        h("div", { class: "merged-meta" }, [h("span", { class: "merged-pr" }, `${m.repo}#${m.number}`), h("span", {}, `Workspace: ${m.workspace || dash}`), h("span", {}, `Account: ${m.account || dash}`), h("span", {}, time(m.at))]),
        h("div", { class: "merged-grades" }, grades(m)),
      ]);
    showSheet([
      h("h2", { id: "sheet-title" }, "Merged today"),
      notes.length ? h("p", { class: "note" }, notes.join(" ")) : null,
      h("ol", { class: "merged-list" }, today.map(row)),
      h("p", { class: "note" }, "AI judge grades, 1 to 5"),
      h("p", {}, h("button", { type: "button", class: "sheet-close", onclick: closeSheet }, "Close")),
    ].filter(Boolean));
  }

  // golems.js declares Golems with const, so it is a page-wide name but not a property of window.
  const hasGolems = () => typeof Golems !== "undefined";

  /** The golem the desktop draws, on a phone card or ask: Golems (vendor/golemworks/golems.js) adds it and its motion. */
  function withGolem(node, pane, ghost = false) {
    if (!hasGolems()) return node;
    return Golems.decorate(node, pane, { ghost });
  }

  const golemOf = (workshopId, golemId) => feed?.workshops.find((w) => w.id === workshopId)?.golems.find((g) => g.id === golemId) || null;
  const paneKey = (workshopId, golemId) => `${workshopId}/${golemId}`;

  function askItem(ask) {
    const golem = golemOf(ask.workshopId, ask.golemId);
    const node = askBody(ask);
    return withGolem(node, { name: `ask-${paneKey(ask.workshopId, ask.golemId || ask.id)}`, role: golem?.type === "overlord" ? "orchestrator" : undefined, state: ask.kind === "gate" ? "waiting" : "blocked" });
  }

  /** Listen on a question card: the question, its context and every option. */
  const askListen = (ask, view, menu) => readControls(`ask:${ask.workshopId}:${ask.id}`, Speech.question(ask, view, menu), ask.golem || ask.overlord || "its golem", "question");

  /** Text with its links tappable; anything else stays text. */
  const linked = (text) => AskContext.linked(h, text);

  const where = (ask) => (ask.workspace ? `${ask.workspace} · ` : "");

  // Each kind of needs-you: its label, and one line on what an answer does (the phone answers every one of them).
  const KIND = {
    permission: ["Permission", "Pick what the desktop would: Yes runs it. A reply that starts with No turns it down and says why; any other words leave it open."],
    plan: ["Plan", "Pick how to go on, or reply with what to change: it keeps planning with your note. A reply that reads as a yes leaves it open; pick Yes to approve it."],
    question: ["Question", "Pick an answer, add words if you like, and Send: they go in together as the answer."],
    dialog: ["Dialog", "Pick an option. A reply that starts with No cancels it and says why; any other words leave it open."],
    gate: ["Gate", "Approve moves the flow on. Hold sends it back with your note. A reply alone asks the golem without deciding."],
    stopped: ["Stopped", "Resume starts the Overlord's session again, as the desktop's Resume does. Words sent with it wait until it is back."],
    flag: ["Needs you", "Reply, or tell it you'll do it at the PC."],
    ask: ["Question", "Pick an answer or reply."],
    status: ["Needs you", "Reply, or tell it you'll do it at the PC."],
    unknown: ["Needs you", "Reply, and it reaches the golem as your message."],
  };
  const AT_PC = "I'll do this at the PC; carry on with anything that doesn't need me.";

  /** A dialog's own text: a few lines, the rest behind Show all. */
  function detailBlock(text) {
    const lines = String(text).split("\n");
    const long = lines.length > 6 || text.length > 320;
    const pre = h("pre", { class: "item-detail" + (long ? " clipped" : "") }, linked(text));
    if (!long) return pre;
    const more = h("button", { type: "button", class: "small show-all", onclick: () => {
      const open = pre.classList.toggle("clipped");
      more.textContent = open ? "Show all" : "Show less";
    } }, "Show all");
    return h("div", { class: "detail-wrap" }, [pre, more]);
  }

  /** Why a need is not answerable here while its workshop is connected but not updating. */
  const staleNote = (x) => `Not updating: last heard from ${x.workshop} ${ago(x.receivedAt)}; ${x.stale}. It may already be answered; check on the desktop.`;

  function askBody(ask) {
    const key = `${ask.workshopId}:${ask.id}`;
    // A workshop that is connected but not sending: this need is as of its last summary and may already be answered.
    const answerable = canAnswer(ask);
    const [label, kindDoes] = KIND[ask.kind] || KIND.unknown;
    // A question with no options to pick takes words only; its why says so.
    const questions = answerable && ask.reply ? AskContext.menu(ask) : null;
    const does = ask.kind === "question" && !ask.options?.length && !questions ? "Answer in your own words." : kindDoes;
    // A gate waits on a yes, not on trouble: amber, not red.
    const state = ask.kind === "gate" ? "waiting" : "blocked";
    const subject = ask.golemType === "overlord" ? `${ask.golem} · overlord` : ask.golem;
    const context = AskContext.of(ask);
    return h("article", { class: `item ask ${state === "blocked" ? "attention " : ""}kind-${ask.kind || "unknown"}`, "data-state": state, "data-ask": ask.id }, [
      h("div", { class: "item-head" }, [h("span", { class: `kind ask ${ask.kind === "gate" ? "gate" : ""}` }, ask.answeredAt ? "Answered" : label), priorityChip(ask.priority), h("span", { class: `who${ask.golemType === "overlord" ? "" : " from"}` }, [ask.golemType === "overlord" ? subject || ask.overlord : `from ${ask.golem}`, ask.parts ? ` · question ${ask.part + 1} of ${ask.parts}` : ""].join("")), h("span", {}, ago(ask.at))]),
      h("div", { class: "item-text" }, linked(ask.question)),
      askListen(ask, context, AskContext.menu(ask)),
      AskContext.about(h, context.about, { key: askKeyOf(ask) }),
      ask.detail && !questions ? detailBlock(ask.detail) : null,
      ask.context ? h("div", { class: "item-context" }, ["Its status: ", ...linked(ask.context)]) : null,
      answerable ? h("div", { class: "item-does" }, does) : null,
      ask.why && !ask.answeredAt && !questions ? h("div", { class: "item-why" }, linked(ask.why)) : null,
      answerable ? answerForm(ask, key, context) : ask.options?.length ? h("div", { class: "item-options" }, context.options.map((o) => h("span", { class: "option" }, o.label))) : null,
      ...(answerable ? [] : AskContext.after(h, context)),
      answerable ? null : h("div", { class: "item-foot" }, answerFoot(ask)),
      errorSlot(askKeyOf(ask)),
    ]);
  }

  /** Golems paused on the desktop: why, by whom, and Unpause (Face ID, like the desktop toggle). */
  function pausedItem(w) {
    const p = w.paused;
    return h("article", { class: "item ask attention kind-paused", "data-state": "waiting" }, [
      h("div", { class: "item-head" }, [h("span", { class: "kind ask gate" }, "Paused"), h("span", { class: "who" }, `All golems on ${w.name}`), p.since ? h("span", {}, ago(p.since)) : null]),
      h("div", { class: "item-text" }, `Paused${p.by ? ` by ${p.by}` : ""}: ${p.reason || "no reason given"}`),
      h("div", { class: "item-does" }, "Unpause lets every golem go on and sends what was held, as the desktop's Unpause does."),
      errorSlot(`paused:${w.id}`),
      w.online === false ? h("div", { class: "item-foot" }, "Workshop offline") : h("div", { class: "answer-foot" }, [h("button", { type: "button", class: "primary small", busy: { label: "Unpausing…", key: `unpause:${w.id}` }, onclick: async () => {
        clearError(`paused:${w.id}`);
        try {
          const out = await withFaceId(async () => {
            const acts = await sealerFor(w.id);
            const id = acts?.uuid();
            const body = acts ? { id, sealed: acts.seal(w.id, "unpause", id, { since: p.since || null }) } : { since: p.since || null };
            return api("POST", `/api/workshops/${encodeURIComponent(w.id)}/unpause`, body);
          });
          toast(out.unconfirmed ? "Sent; the workshop has not confirmed it yet" : `Unpaused ${w.name}`);
        } catch (error) {
          sayError(`paused:${w.id}`, error.message);
        }
        await load();
      } }, "Unpause")]),
    ]);
  }

  async function snooze(ask, hours) {
    try {
      await api("POST", `/api/asks/${encodeURIComponent(ask.workshopId)}/${encodeURIComponent(ask.askId || ask.id)}/snooze`, { hours });
      clearError(askKeyOf(ask));
      toast(`Snoozed ${ask.golem} for ${hours} hours`);
    } catch (error) {
      sayError(askKeyOf(ask), error.message);
    }
    await load();
  }

  /** What a reply box asks for, by the kind of need; a kind not here takes any reply. */
  const REPLY_HINT = {
    gate: () => "A note (Hold needs one)",
    permission: () => "Start with No to refuse",
    dialog: () => "Start with No to refuse",
    plan: () => "Or say what to change",
    question: (ask) => (AskContext.menu(ask) || ask.options?.length ? "Or type an answer" : "Your answer, in your words"),
    stopped: () => "A message for when it is back (optional)",
  };
  const anyReplyHint = (ask) => (ask.options?.length ? "Write a reply, or a note with your pick" : "Write a reply");
  const replyPlaceholder = (ask) => (Object.hasOwn(REPLY_HINT, ask.kind) ? REPLY_HINT[ask.kind] : anyReplyHint)(ask);
  /** The thread's reply box: one line on a phone, under the question's own options. */
  const boxPlaceholder = (ask) => (ask.options?.length && ["ask", "flag", "status", "unknown"].includes(ask.kind) ? "Or your own answer" : replyPlaceholder(ask));
  /** A later card's answer box, under its options when it has them. */
  const laterPlaceholder = (options) => (options ? "Or your own answer" : "Your answer");
  /** A need the phone can answer now: not answered, its workshop online and updating, and options or a reply to give. */
  const canAnswer = (ask) => Boolean(!ask.answeredAt && !gone(ask) && !ask.stale && (ask.options?.length || ask.reply));
  /** Offline past the moment a restart takes: a workshop that only just dropped (away) is still written to, and the hub holds the send. */
  const gone = (x) => x.online === false && !x.away;
  /** Why a need cannot be answered here, for its foot line. */
  const answerFoot = (ask) => `${where(ask)}${unsentOf(ask)?.state === "queued" ? `Queued. ${QUEUED_NOTE}` : ask.answeredAt ? `You answered${ask.answer ? ` "${ask.answer}"` : ""} ${ago(ask.answeredAt)}; waiting for the golem` : gone(ask) ? "Workshop offline" : ask.stale ? staleNote(ask) : ask.why ? "" : "Nothing to answer here"}`;

  /** A need in the Orchestrator's chat it cannot answer now (answered and waiting for the golem, offline, not updating): compact, in the chat's style, over the message row. An answerable one leads instead (askFirstCard). */
  function chatNeed(ask) {
    const [label] = KIND[ask.kind] || KIND.unknown;
    const context = AskContext.of(ask);
    return h("div", { class: `chat-need${ask.kind === "gate" ? " gate" : ""}`, "data-ask": ask.id, role: "group", "aria-label": `${label}: ${ask.question}` }, [
      h("div", { class: "chat-need-head" }, [h("span", { class: `kind ask${ask.kind === "gate" ? " gate" : ""}` }, ask.answeredAt ? "Answered" : label), h("span", { class: "chat-need-text" }, linked(ask.question)), h("time", { datetime: ask.at }, ago(ask.at))]),
      askListen(ask, context, AskContext.menu(ask)),
      AskContext.about(h, context.about, { key: askKeyOf(ask) }),
      ask.detail ? detailBlock(ask.detail) : null,
      ask.why && !ask.answeredAt && !AskContext.menu(ask) ? h("div", { class: "chat-need-why" }, linked(ask.why)) : null,
      answerFoot(ask) ? h("div", { class: "item-foot" }, answerFoot(ask)) : null,
      errorSlot(askKeyOf(ask)),
    ]);
  }

  /** The Orchestrator's question over its chat, the conversation dimmed behind it (G-110): an option (with the row's words as its note), words from the row, or Not now; count: how many lead; form, rowKey: the message row. */
  function askFirstCard(ask, g, { count, queue = [], form, rowKey }) {
    const askKey = askKeyOf(ask);
    const [label, kindDoes] = KIND[ask.kind] || KIND.unknown;
    const questions = ask.reply ? AskContext.menu(ask) : null;
    const does = ask.kind === "question" && !ask.options?.length && !questions ? "Answer in your own words below." : kindDoes;
    const busy = sending.has(askKey);
    const of = AskFirst.position(count);
    const context = AskContext.of(ask);
    // A question's option or ticks are chosen here and go with the row's Send, its words beside them (one Send, as on the desktop).
    const choosing = (ask.kind === "question" || ask.kind === "ask") && ask.reply;
    const choose = (next) => {
      drafts.set(askKey, next);
      for (const [n, button] of [...(options?.querySelectorAll(":scope > .option") || [])].entries()) button.setAttribute("aria-pressed", String(next.option === n));
      redrawMenu(options, next.picks);
    };
    const pick = async (i) => {
      if (choosing) return choose(Thread.pick(drafts.get(askKey), i));
      // A pick goes the row's way, so the row's words and files go with it as its note.
      if (ask.reply) {
        drafts.set(askKey, { option: i, text: form.querySelector("textarea")?.value || "" });
        return form.requestSubmit();
      }
      // Options only: the disabled row's words are a message for later, never this answer's note.
      drafts.set(askKey, { option: i, text: "" });
      await sendAnswer(ask, askKey);
      if (sheetGolem === g) openGolem(g);
    };
    const chosen = drafts.get(askKey) || { option: null, picks: null };
    const options = questions
      ? AskContext.menuBlock(h, questions, chosen.picks, (qi, oi) => choose(Thread.tick(drafts.get(askKey), questions, qi, oi)), { busy })
      : ask.options?.length
      ? h("div", { class: "item-options", role: "group", "aria-label": "Options" }, context.options.map((row, i) => {
        const shown = AskContext.option(h, row);
        return h("button", { type: "button", class: shown.class, disabled: busy, ...(choosing ? { "aria-pressed": String(chosen.option === i) } : {}), onclick: () => pick(i) }, shown.children);
      }))
      : null;
    const atPc = ["flag", "status", "unknown", "ask"].includes(ask.kind) ? h("button", { type: "button", class: "small", disabled: busy, onclick: async () => {
      drafts.set(askKey, { option: null, text: AT_PC });
      await sendAnswer(ask, askKey);
      if (sheetGolem === g) openGolem(g);
    } }, "I'll do it at the PC") : null;
    const wait = h("button", { type: "button", class: "small not-now", disabled: busy, busy: { label: "Putting off…", key: `wait:${ask.id}` }, onclick: () => notNow(ask, g) }, "Not now");
    // Later: off the queue onto the Later list, and the asker (the Overlord's own menu too) is freed for the next message; only from a golemd with Later.
    const aside = laterOk(ask.workshopId) && (ask.kind === "question" || ask.kind === "ask") ? h("button", { type: "button", class: "small not-now later", disabled: busy, busy: { label: "Setting aside…", key: `park:${ask.id}` }, onclick: () => laterAct(ask.workshopId, "park", { askId: ask.askId || ask.id, golemId: ask.golemId }, g) }, "Later") : null;
    const title = `ask-first-${ask.id}`;
    return h("section", { class: `ask-first${ask.kind === "gate" ? " gate" : ""}`, "data-ask": ask.id, role: "group", "aria-labelledby": title, tabindex: "-1" }, [
      h("div", { class: "ask-first-head" }, [h("span", { class: `kind ask${ask.kind === "gate" ? " gate" : ""}` }, label), priorityChip(ask.priority), of ? h("span", { class: "ask-first-of" }, of) : null, h("time", { datetime: ask.at }, ago(ask.at))]),
      // Who asks (a golem's question names it), and which of a menu's several questions this is.
      ask.golemType === "overlord" && !ask.parts ? null : h("div", { class: "ask-first-from" }, [ask.golemType === "overlord" ? null : `from ${ask.golem}`, ask.parts ? `question ${ask.part + 1} of ${ask.parts}` : null].filter(Boolean).join(" · ")),
      h("p", { class: "ask-first-text", id: title }, linked(ask.question)),
      askListen(ask, context, questions),
      // Answering is all this card lets the operator do (the chat dimmed behind it): its context whole.
      AskContext.about(h, context.about, { full: true }),
      ask.detail && !questions ? detailBlock(ask.detail) : null,
      h("div", { class: "chat-need-does" }, does),
      ask.why && !questions ? h("div", { class: "chat-need-why" }, linked(ask.why)) : null,
      options,
      ...AskContext.after(h, context),
      AskContext.offers(ask, { answerable: true, sealed: sealedWorkshop(ask.workshopId) }) ? AskContext.bare(h, () => askForContext(ask, g), { busy }) : null,
      h("div", { class: "ask-first-actions" }, [atPc, aside, wait].filter(Boolean)),
      queue.length > 1 ? queueList(queue, ask) : null,
    ]);
  }

  /** A priority other than normal, as a chip. */
  const priorityChip = (priority) => (priority && priority !== "normal" ? h("span", { class: `ask-priority ${priority}` }, priority) : null);

  /** See all: every question waiting, in the queue's order, read without answering (put off ones marked). */
  function queueList(queue, shown) {
    return h("details", { class: "ask-queue" }, [
      h("summary", {}, `See all ${queue.length} waiting`),
      h("ol", {}, queue.map((a) => h("li", { class: `${a.id === shown.id ? "shown" : ""}${a.waitedAt ? " later" : ""}` }, [priorityChip(a.priority), h("strong", {}, a.golem), " ", ...linked(a.question), a.waitedAt ? h("em", {}, " · put off") : null]))),
    ]);
  }

  /** The Orchestrator's questions put off with Not now: one bar over the message row that brings them back, oldest first. */
  function waitsBar(waited, g) {
    return h("button", { type: "button", class: "chat-waits", "data-ask": waited[0].id, onclick: () => {
      for (const a of waited) reopenedAsks.add(askKeyOf(a));
      openGolem(g);
    } }, [h("span", { class: "grow" }, AskFirst.barText(waited)), h("span", { class: "chat-waits-open" }, "Answer")]);
  }

  /** Whether this workshop's golemd keeps a Later list (its sealed summary carries one, empty or not). */
  const laterOk = (workshopId) => Array.isArray(feed?.workshops?.find((w) => w.id === workshopId)?.parked);

  /** The Later list on the Overlord's chat (its first overlord's): questions set aside, each answered or dropped whenever the operator wants. */
  const laterOpen = new Set(); // workshop ids whose list is open here
  function laterBar(g) {
    const workshop = feed?.workshops?.find((w) => w.id === g.workshopId);
    const lead = workshop?.golems?.find((x) => x.type === "overlord");
    const items = workshop?.parked || [];
    if (!items.length || lead?.id !== g.golemId) return null;
    const open = laterOpen.has(g.workshopId);
    return h("details", { class: "chat-later", open, ontoggle: (e) => (e.currentTarget.open ? laterOpen.add(g.workshopId) : laterOpen.delete(g.workshopId)) }, [
      h("summary", {}, [h("span", { class: "grow" }, `${items.length} for later`), h("span", { class: "chat-waits-open" }, open ? "Hide" : "Answer")]),
      ...items.map((item) => laterCard(item, g)),
    ]);
  }

  /** One question set aside: its card as asked (what it is about, the options, the recommendation), a reply row, Send and Drop. */
  function laterCard(item, g) {
    const key = `later:${g.workshopId}:${item.id}`;
    const busy = sending.has(key);
    const questions = AskContext.menu(item);
    const context = AskContext.of(item);
    const draft = () => drafts.get(key) || { option: null, picks: null, text: "" };
    const set = (next) => {
      drafts.set(key, { ...draft(), ...next });
      for (const [n, button] of [...(options?.querySelectorAll(":scope > .option") || [])].entries()) button.setAttribute("aria-pressed", String(drafts.get(key).option === n));
      if (questions) redrawMenu(card, drafts.get(key).picks);
    };
    const options = questions
      ? AskContext.menuBlock(h, questions, draft().picks, (qi, oi) => set({ picks: Thread.tick(draft(), questions, qi, oi).picks }), { busy })
      : item.options?.length
      ? h("div", { class: "item-options", role: "group", "aria-label": "Options" }, context.options.map((row, i) => {
        const shown = AskContext.option(h, row);
        return h("button", { type: "button", class: shown.class, disabled: busy, "aria-pressed": String(draft().option === i), onclick: () => set({ option: draft().option === i ? null : i }) }, shown.children);
      }))
      : null;
    const box = h("textarea", { rows: "1", class: "later-box", placeholder: laterPlaceholder(options), "aria-label": `Answer to ${item.question}`, disabled: busy });
    box.value = draft().text || "";
    box.addEventListener("input", () => drafts.set(key, { ...draft(), text: box.value }));
    const send = h("button", { type: "button", class: "primary small", disabled: busy, busy: { label: "Sending…", key: `later:${item.id}` }, onclick: () => {
      const d = draft();
      const words = d.text?.trim() ? d.text : null;
      const picks = d.picks?.some((p) => p?.length) ? d.picks : null;
      if (!words && !picks && !Number.isInteger(d.option)) return sayError(key, "Pick an option or write an answer.");
      return laterAct(g.workshopId, "later", { parkedId: item.id, golemId: item.golemId || g.golemId, ...(picks ? { picks } : Number.isInteger(d.option) ? { option: d.option } : {}), ...(words ? { text: words } : {}) }, g, key);
    } }, "Send");
    // Drop: a closed menu's question only; a golem's gw ask stays open on it until answered.
    const drop = item.droppable === false ? null : h("button", { type: "button", class: "small not-now", disabled: busy, busy: { label: "Dropping…", key: `later-drop:${item.id}` }, onclick: () => laterAct(g.workshopId, "drop", { parkedId: item.id, golemId: item.golemId || g.golemId }, g, key) }, "Drop");
    const card = h("section", { class: "ask-first later-card", "data-later": item.id }, [
      h("div", { class: "ask-first-head" }, [h("span", { class: "kind ask" }, `Later · ${item.label}`), priorityChip(item.priority), h("time", { datetime: item.parkedAt }, `set aside ${ago(item.parkedAt)}`)]),
      item.golemType === "overlord" ? null : h("div", { class: "ask-first-from" }, `from ${item.golem}`),
      h("p", { class: "ask-first-text" }, linked(item.question)),
      AskContext.about(h, context.about, { key }),
      options,
      ...AskContext.after(h, context),
      box,
      errorSlot(key),
      h("div", { class: "ask-first-actions" }, [send, drop].filter(Boolean)),
    ]);
    return card;
  }

  /** Later's park, answer and drop to golemd, sealed when this phone seals; the chat redraws with the list golemd sends next. */
  async function laterAct(workshopId, kind, inner, g, key = null) {
    if (key) sending.add(key);
    try {
      const out = await withFaceId(async () => {
        const acts = await sealerFor(workshopId);
        const payload = acts ? sealedBody(acts, workshopId, kind, inner, null, []) : inner;
        return api("POST", `/api/later/${encodeURIComponent(workshopId)}/${kind}`, payload);
      });
      if (key) drafts.delete(key), clearError(key);
      toast(kind === "park" ? `Set aside as ${out.parked || "a question for later"}` : kind === "drop" ? `Dropped ${out.dropped || "it"}` : out.queued ? "Answer queued; it goes in when the Overlord finishes its turn" : "Answer sent");
    } catch (error) {
      if (key) sayError(key, error.message);
      else toast(error.message, true);
    }
    if (key) sending.delete(key);
    await load();
    refreshQuiet().catch(() => {});
    if (sheetGolem === g) openGolem(g);
  }

  /** An ask's keys here: each of its questions' when the queue splits its menu, else its own. */
  const partKeys = (ask) => (Number.isInteger(ask.part) ? Array.from({ length: ask.parts }, (_, n) => `${ask.workshopId}:${ask.askId}~${n}`) : [askKeyOf(ask)]);

  /** Not now: the Orchestrator hears the operator says wait (golemd types it a note and keeps the ask open), the block lifts, and the ask waits in the bar. */
  async function notNow(ask, g) {
    const holdHere = () => {
      for (const key of partKeys(ask)) {
        heldAsks.add(key);
        reopenedAsks.delete(key);
      }
    };
    try {
      await api("POST", `/api/asks/${encodeURIComponent(ask.workshopId)}/${encodeURIComponent(ask.askId || ask.id)}/wait`);
      // Put off on this phone at once (each question of its menu); the feed's waitedAt follows with the next summary.
      holdHere();
    } catch (error) {
      // No word from the workshop (an older golemd, a dropped socket): put off here so he is not held, and told the Orchestrator may not know.
      if (error.status === 504) holdHere();
      toast(error.message, true);
    }
    await load();
    if (sheetGolem === g) openGolem(g);
  }

  /** A workshop whose summary comes sealed (encryption on), as the opened feed or this phone has seen it. */
  const sealedWorkshop = (workshopId) => Boolean(feed?.workshops?.find((w) => w.id === workshopId)?.sealed || sealed?.wasSealed(workshopId));

  /** Ask for context on a bare question: golemd has the golem ask it again with its context, and the new question comes in its place. */
  async function askForContext(ask, g = null) {
    try {
      await api("POST", `/api/asks/${encodeURIComponent(ask.workshopId)}/${encodeURIComponent(ask.askId || ask.id)}/context`);
      clearError(askKeyOf(ask));
      toast("Asked for its context; the new question comes in its place");
    } catch (error) {
      sayError(askKeyOf(ask), error.message);
    }
    await load();
    if (g && sheetGolem === g) openGolem(g);
  }

  /** A menu's boxes as the draft's picks have them now, redrawn in place so words typed since stay. */
  function redrawMenu(root, picks) {
    for (const b of root.querySelectorAll(".ask-menu [data-q]")) {
      const on = Boolean(picks?.[Number(b.dataset.q)]?.includes(Number(b.dataset.o)));
      b.setAttribute("aria-checked", String(on));
      const mark = b.querySelector(".ask-menu-box");
      if (mark) mark.textContent = on ? "☑" : "☐";
    }
  }

  /** Options to pick and, where the golem takes words, a reply box (a reply, or a note with the pick); one Send. */
  function answerForm(ask, key, context = AskContext.of(ask)) {
    const draft = drafts.get(key) || { text: "", option: null };
    const busy = sending.has(key);
    const form = h("form", { class: "answer", busy: { key: `answer:${key}` }, onsubmit: (e) => (e.preventDefault(), sendAnswer(ask, key)) });
    // A tap redraws only this form, wherever it is (Fleet or a sheet), from the draft as it is now: words typed since the last render stay.
    const pickOption = (i) => {
      const next = Thread.pick(drafts.get(key), i);
      drafts.set(key, next);
      for (const [n, button] of [...options.children].entries()) button.setAttribute("aria-pressed", String(next.option === n));
      send.disabled = busy || (next.option === null && !box);
    };
    // A menu (several picks or several questions): its boxes ticked here, sent with the words by the one Send.
    const questions = ask.reply ? AskContext.menu(ask) : null;
    const tickOption = (qi, oi) => {
      const next = Thread.tick(drafts.get(key), questions, qi, oi);
      drafts.set(key, next);
      redrawMenu(form, next.picks);
      send.disabled = busy || (!next.picks.some((p) => p.length) && !box);
    };
    const options = questions
      ? AskContext.menuBlock(h, questions, draft.picks, tickOption, { busy })
      : ask.options?.length
      ? h("div", { class: "item-options", role: "group", "aria-label": "Options" }, context.options.map((row, i) => {
        const shown = AskContext.option(h, row);
        return h("button", {
          type: "button",
          class: shown.class,
          disabled: busy,
          "aria-pressed": String(draft.option === i),
          onclick: () => pickOption(i),
        }, shown.children);
      }))
      : null;
    // Its options keep working on a bare question; Ask for context is one more way out.
    const bare = AskContext.offers(ask, { answerable: canAnswer(ask), sealed: sealedWorkshop(ask.workshopId) }) ? AskContext.bare(h, () => askForContext(ask), { busy }) : null;
    const box = ask.reply ? h("textarea", { rows: "2", maxlength: String(MAX_SAY), disabled: busy, "aria-label": `Reply to ${ask.golem || ask.overlord}`, placeholder: replyPlaceholder(ask), oninput: (e) => {
      // No re-render while typing, so the keyboard stays up; a picked option stays picked.
      drafts.set(key, { ...(drafts.get(key) || draft), text: e.target.value });
    } }) : null;
    if (box) box.value = draft.text;
    const attach = ask.reply && !namesOnly(ask.workshopId, ask.golemId) ? attachBar(key, { disabled: busy }) : null;
    const ready = draft.option !== null || Boolean(draft.text.trim()) || Boolean(draft.picks?.some((p) => p.length));
    // A need the phone cannot do itself (rotate keys in a browser, sign in) still gets an answer: later at the PC, or not now.
    const later = ["flag", "status", "unknown", "ask"].includes(ask.kind)
      ? h("div", { class: "quick" }, [
        h("button", { type: "button", class: "small", disabled: busy, busy: { label: "Sending…", key: `at-pc:${key}` }, onclick: () => (drafts.set(key, { option: null, text: AT_PC }), sendAnswer(ask, key)) }, "I'll do it at the PC"),
        h("button", { type: "button", class: "small", disabled: busy, busy: { label: "Snoozing…", key: `snooze:${key}` }, onclick: () => snooze(ask, 2) }, "Snooze 2h"),
      ])
      : null;
    const send = h("button", { type: "submit", class: "primary small", disabled: busy || (!ready && !box) }, busy ? "Sending" : "Send");
    form.append(...[options, ...AskContext.after(h, context), bare, box, attach, later, errorSlot(key), h("div", { class: "answer-foot" }, [send])].filter(Boolean));
    return form;
  }

  /** Sends an ask's answer from its draft; files: the key its attachments are under (the chat's row keeps its own). True once sent. */
  async function sendAnswer(ask, key, { files = key } = {}) {
    if (sending.has(key)) return false; // a sheet's form is not redrawn as busy, so a second tap lands here
    const draft = drafts.get(key) || { text: "", option: null };
    // The option or a menu's ticks, with the words beside them; without words, every question needs its pick.
    const { body, error } = Thread.answerBody(draft, AskContext.menu(ask), { files: (attached.get(files) || []).length });
    if (error) return sayError(askKeyOf(ask), error), false;
    sendErrors.delete(askKeyOf(ask));
    // In flight: the 10-second refresh keeps this form disabled, so a second tap cannot send it again.
    sending.add(key);
    inFlight.add(askKeyOf(ask));
    // Its card goes at once; a refused or failed send brings it back.
    const askKey = askKeyOf(ask);
    answeredAsks.set(askKey, new Date().toISOString());
    markAnswered();
    render();
    refreshQuiet().catch(() => {});
    let sent = false;
    try {
      const out = await withFaceId(async () => {
        const acts = await sealerFor(ask.workshopId);
        const ids = await uploadAttached(files, ask.workshopId, acts);
        const label = body.option !== undefined ? { label: ask.options[body.option] } : {};
        // One question of a several-question menu: golemd holds its answer until the last (part).
        const part = Number.isInteger(ask.part) ? { part: ask.part } : {};
        const payload = acts ? { ...sealedBody(acts, ask.workshopId, "answer", { askId: ask.askId || ask.id, golemId: ask.golemId, ...body, ...label, ...part }, files, ids), ...part } : { ...body, ...part, ...(ids.length ? { attachments: ids } : {}) };
        return api("POST", `/api/asks/${encodeURIComponent(ask.workshopId)}/${encodeURIComponent(ask.askId || ask.id)}/answer`, payload);
      });
      // Held, or sent without golemd's word: the words come back to the card if it does not go.
      if (out.queued || out.unconfirmed) heldDrafts.set(askKey, draft);
      drafts.delete(key);
      await keepSent(out.said, attached.get(files));
      clearAttached(files);
      toast(out.saved ? `Saved; it goes to ${ask.golem} with the other answers (${out.left ?? "more"} to answer)` : out.asMessage && !out.held && !out.unconfirmed ? Thread.CLOSED_AS_MESSAGE : sentNote(out, ask.golem));
      sent = true;
    } catch (error) {
      answeredAsks.delete(askKey);
      for (const a of feed?.asks || []) if (askKeyOf(a) === askKey) a.answeredAt = null;
      forgetUploads(files, error);
      // Closed before the answer came (an older golemd, or the hub saw it close): words alone still go, as a message.
      const after = Thread.closedRefusal(error) ? Thread.afterClosed(body, { part: ask.part }) : null;
      if (after?.message) {
        sent = await sendClosedAsMessage(ask, after.message, files, askKey);
        // Its card stays answered here, so a question an older golemd still lists no longer leads the chat or takes the next words.
        if (sent) answeredAsks.set(askKey, new Date().toISOString());
      } else if (after) {
        drafts.set(key, { ...draft, option: null, picks: null });
        // The card leaves with its question: the words go to the golem's own message box, unless it holds some already.
        const row = `message:${ask.workshopId}/${ask.golemId}`;
        if (after.keep && row !== files && !drafts.get(row)?.text?.trim()) drafts.set(row, { option: null, text: after.keep });
        sendErrors.set(askKey, Thread.CLOSED_PICK);
      } else sendErrors.set(askKey, Thread.notSent(error.message));
    }
    sending.delete(key);
    inFlight.delete(askKey);
    await load();
    refreshQuiet().catch(() => {});
    if (sendErrors.has(askKey)) sayError(askKey, sendErrors.get(askKey));
    return sent;
  }

  /** Words for a question that closed, sent to its golem as an ordinary message and said so; a failure keeps them, saying why. True once sent. */
  async function sendClosedAsMessage(ask, words, files, askKey) {
    try {
      const out = await postMessage({ workshopId: ask.workshopId, golemId: ask.golemId }, words, files);
      await keepSent(out.said, attached.get(files));
      clearAttached(files);
      drafts.delete(askKey);
      toast(out.held || out.unconfirmed ? sentNote(out, ask.golem) : Thread.CLOSED_AS_MESSAGE);
      return true;
    } catch (error) {
      forgetUploads(files, error);
      sendErrors.set(askKey, Thread.notSent(error.message));
      return false;
    }
  }

  /** What a send says: delivered, held while golems are paused, or sent with no word back from the workshop. */
  function sentNote(out, who) {
    if (out.queued) return QUEUED_NOTE;
    if (out.unconfirmed) return `Sent to ${who}; the workshop has not confirmed it yet, check the desktop before sending again`;
    if (out.held) return `Held for ${who}: golems are paused on the desktop`;
    return `Sent to ${who}`;
  }

  const NO_REPLY_MS = 10 * 60 * 1000;

  /** The operator's message with what came back under it; past ten minutes with nothing, "No reply yet" (it never notifies). */
  function threadLines(t, who) {
    const replies = t.replies || [];
    const line = (speaker, at, text, cls, read = null) => h("li", { class: cls }, [h("span", { class: "speaker" }, speaker), h("div", { class: "words" }, linked(text)), h("time", { datetime: at }, clockTime(at)), read]);
    const quiet = Date.now() - Date.parse(t.at) >= NO_REPLY_MS;
    const held = t.delivery === "queued" || t.delivery === "failed";
    return h("ol", { class: "thread", "data-said": t.id, "aria-label": `Your message to ${who}` }, [
      line("You", t.at, t.text, "said-line", t.delivery === "unconfirmed" ? h("span", { class: "note" }, "Sent, not confirmed") : null),
      held ? h("li", { class: "said-held" }, heldLine(t)) : null,
      t.files?.length ? h("li", { class: "said-files" }, sentFiles(t)) : null,
      ...replies.map((r) => line(who, r.at, r.text, "reply-line", readControls(`reply:${r.id}`, r.text, who))),
      replies.length || held ? null : h("li", { class: "reply-line pending" }, [h("span", { class: "speaker" }, who), h("div", { class: "words" }, quiet ? "No reply yet" : "Waiting for a reply")]),
    ]);
  }

  const overlordPart = (who) => String(who || "").split(" · ")[0];
  const LINK_STATUS = { held: (s) => `Waiting for ${s.to.split(" · ")[1] || "the other workshop"} to connect`, dropped: (s) => `Not delivered: ${s.error || "dropped"}`, unconfirmed: () => "Sent, not confirmed" };

  /** A message between two workshops' overlords, in both of their threads: who to whom, the words, and whether it arrived. */
  function linkLines(s) {
    const from = overlordPart(s.from);
    const status = LINK_STATUS[s.status]?.(s);
    return h("ol", { class: `thread link-thread${s.outgoing ? " outgoing" : ""}`, "data-said": s.id, "aria-label": `${s.from} to ${s.to}` }, [
      h("li", { class: "link-line" }, [h("span", { class: "speaker" }, `${from} → ${overlordPart(s.to)}`), h("div", { class: "words" }, linked(s.text)), h("time", { datetime: s.at }, clockTime(s.at)), readControls(`link:${s.id}`, s.text, from)]),
      status ? h("li", { class: `reply-line pending${s.status === "dropped" ? " failed" : ""}` }, [h("div", { class: "words" }, status)]) : null,
    ]);
  }

  // ---------- read aloud ----------

  // The phone's own voice (Web Speech): nothing leaves the phone, no service, no cost. One reply reads at a time.
  const voices = typeof speechSynthesis !== "undefined" ? speechSynthesis : null;
  let reading = null; // { key, paused, said, watch } while a reply is being read
  const book = Speech.voiceBook();
  let voicesOpen = false; // Settings > Voice's list of every voice: stays open across redraws until closed
  let fillVoiceRow = null; // redraws the drawn Voice page's picker and list in place
  book.note(voices?.getVoices());
  voices?.addEventListener?.("voiceschanged", () => {
    book.note(voices.getVoices());
    fillVoiceRow?.();
  });
  // This phone's choice (Settings > Voice); empty is iPhone default, which sets no voice: iOS speaks with its Spoken Content voice, downloaded ones included. A later "voice source" (phone or ElevenLabs, G-172) slots in at readAloud.
  const VOICE_KEY = "gwh-voice";
  const savedVoice = () => {
    try {
      return localStorage.getItem(VOICE_KEY) || "";
    } catch {
      return "";
    }
  };
  const pickVoice = () => book.resolve(voices.getVoices(), savedVoice());
  const readTexts = new Map(); // key -> { text, who, what }: what each drawn Listen row reads, so it can be drawn again in place

  /** Listen, then Pause or Resume while it reads, and Stop beside it. Drawn from the reading state, so a refresh keeps it. */
  function readControls(key, text, who, what = "reply") {
    if (!voices || !Speech.sayable(text)) return null;
    readTexts.set(key, { text, who, what });
    const on = reading?.key === key;
    const label = !on ? "▶ Listen" : reading.paused ? "▶ Resume" : "❚❚ Pause";
    return h("div", { class: "read-row", "data-read": key }, [
      h("button", { type: "button", class: "small read", "aria-pressed": String(on && !reading.paused), "aria-label": `${on ? (reading.paused ? "Resume" : "Pause") : "Listen to"} ${who}'s ${what}`, onclick: () => readAloud(key, text) }, label),
      on ? h("button", { type: "button", class: "small read", "aria-label": "Stop reading", onclick: stopReading }, "■ Stop") : null,
    ]);
  }

  function readAloud(key, text) {
    player?.stop();
    if (reading?.key === key) {
      if (reading.paused) voices.resume();
      else voices.pause();
      reading.paused = !reading.paused;
      return redrawReading();
    }
    voices.cancel();
    clearInterval(reading?.watch);
    const parts = Speech.pieces(Speech.sayable(text));
    // said holds every utterance until the reading ends: WebKit can drop the events of one nothing points at.
    const mine = (reading = { key, paused: false, said: [], watch: null });
    const over = () => {
      if (reading !== mine) return;
      clearInterval(mine.watch);
      reading = null;
      redrawReading();
    };
    // The iPhone can finish without an end event (2026-11-30): three quiet looks end it, or the time the words left should take.
    const timeFor = (from) => 4000 + 100 * parts.slice(from).join(" ").length;
    let left = timeFor(0);
    let quiet = 0;
    mine.watch = setInterval(() => {
      if (reading !== mine) return clearInterval(mine.watch);
      if (mine.paused || document.visibilityState !== "visible") return (quiet = 0);
      left -= 500;
      quiet = voices.speaking || voices.pending ? 0 : quiet + 1;
      if (quiet >= 3 || left <= 0) over();
    }, 500);
    parts.forEach((part, i) => {
      const said = new SpeechSynthesisUtterance(part);
      const chosen = pickVoice();
      if (chosen) {
        said.voice = chosen;
        said.lang = chosen.lang;
      }
      said.onstart = () => (left = timeFor(i));
      if (i === parts.length - 1) said.onend = over;
      said.onerror = (e) => e.error !== "interrupted" && e.error !== "canceled" && over();
      mine.said.push(said);
      voices.speak(said);
    });
    redrawReading();
  }

  function stopReading() {
    clearInterval(reading?.watch);
    reading = null;
    voices?.cancel();
    redrawReading();
  }

  /** Each reply's controls drawn again in place, wherever they show. */
  function redrawReading() {
    for (const row of document.querySelectorAll("[data-read]")) {
      const known = readTexts.get(row.dataset.read);
      const words = known?.text ?? (row.closest("li")?.querySelector(".words")?.textContent || "");
      const who = known?.who ?? (row.closest("li")?.querySelector(".speaker")?.textContent || "it");
      const next = readControls(row.dataset.read, words, who, known?.what);
      if (next) row.replaceWith(next);
    }
  }

  /** Every voice this device reports, under its language, the one Listen uses marked. */
  function voiceList() {
    const fresh = voices.getVoices();
    const current = book.resolve(fresh, savedVoice());
    const groups = Speech.voiceGroups([...fresh, ...book.all()]);
    if (!groups.length) return [h("p", { class: "note" }, "This device has not listed any voices yet.")];
    return [
      h("p", { class: "note voice-current" }, `Current: ${current?.name || "iPhone default"}`),
      ...groups.flatMap((g) => [
        h("h3", { class: "voice-language" }, g.language),
        h("ul", { class: "voice-names" }, g.names.map((name) => {
          const on = current?.name === name && Speech.languageTag(current) === g.tag;
          return h("li", { "aria-current": on ? "true" : null }, on ? `✓ ${name}` : name);
        })),
      ]),
    ];
  }

  /** The Settings voice picker: iPhone default first, then every English voice this device reports; a change reads a sample so it can be heard. */
  function voiceRow() {
    if (!voices) return null;
    const select = h("select", { "aria-label": "Voice", class: "voice-pick", onchange: (e) => setVoice(e.target.value) });
    const all = h("div", { class: "voice-all" });
    const fill = () => {
      book.note(voices.getVoices());
      const list = Speech.pickerVoices(book.all());
      select.replaceChildren(h("option", { value: "" }, "iPhone default"), ...list.map((v) => h("option", { value: v.name }, v.name)));
      select.value = list.some((v) => v.name === savedVoice()) ? savedVoice() : "";
      all.replaceChildren(...voiceList());
    };
    fill();
    fillVoiceRow = fill;
    const more = h("details", { open: voicesOpen, ontoggle: () => (voicesOpen = more.open) }, [h("summary", { class: "note voice-more" }, "Voices this device reports"), all]);
    return h("div", { class: "stack" }, [
      h("div", { class: "row" }, [h("div", { class: "grow voice-label" }, [h("span", { class: "rank-name" }, "Voice")]), select]),
      h("p", { class: "note" }, "iPhone default uses the voice chosen in iOS Settings > Accessibility > Spoken Content."),
      more,
    ]);
  }

  function setVoice(name) {
    try {
      if (name) localStorage.setItem(VOICE_KEY, name);
      else localStorage.removeItem(VOICE_KEY);
    } catch {}
    fillVoiceRow?.();
    readAloud("voice-sample", "This is how Listen will sound.");
  }

  // iOS pauses a page's speech when the app goes to the background or the screen locks; it picks up again on return.
  document.addEventListener("visibilitychange", () => {
    if (document.visibilityState === "visible" && reading && !reading.paused) voices?.resume();
  });

  /** Every golem as Golems wants a pane: name is its key across workshops, role marks the overlord. */
  function allPanes(source = feed) {
    const all = [];
    for (const w of source?.workshops || []) {
      // An overlord carries its workshop's Merged today, which golems.js counts on its card (none from a golemd that sends no list).
      const merged = (g) => (g.type === "overlord" && w.merged ? { merged: w.merged.merges, mergedKnown: w.merged.known } : {});
      for (const g of w.golems) all.push({ ...g, golemId: g.id, id: paneKey(w.id, g.id), name: paneKey(w.id, g.id), kind: "claude", role: g.type === "overlord" ? "orchestrator" : undefined, workshopId: w.id, workshop: w.name, online: w.online, away: w.away, ...merged(g) });
    }
    return all;
  }

  function golemsShown() {
    const all = allPanes();
    return all.filter((g) => (!filters.workshop || g.workshopId === filters.workshop) && (!filters.workspace || g.workspace === filters.workspace) && g.type !== "overlord");
  }

  /** The Overlords group with none to show: a computer not approved yet says what is left and where (Enroll.fleetNote), with a way back to this phone's step; else the Overlord, always on, is starting. */
  function noOverlord() {
    const said = typeof Enroll !== "undefined" ? Enroll.fleetNote(feed, enroll?.view() || null) : null;
    const shop = (feed?.workshops || []).find((w) => w.online) || feed?.workshops?.[0];
    if (!said) return [h("p", { class: "note" }, `The Overlord on ${shop?.name || "your computer"} is starting. It shows here when it is up.`)];
    const card = h("div", { class: "card attention", "data-approval": true }, [h("p", {}, said.text)]);
    if (said.phone && enroll) card.append(h("div", { class: "row" }, [h("button", { type: "button", class: "small primary", onclick: () => enroll.reopen() }, "Show the request")]));
    return [card];
  }

  /** Where to start until it is used (README "Mobile welcome"): the first Overlord's Chat, and what waits on you; gone for good once Open Chat is tapped or the Overlord gets a message from this phone. */
  function startHereRow(rows) {
    if (typeof Tour !== "undefined" && Tour.startHereUsed()) return null;
    const overlord = rows.find((row) => row.golem)?.golem || null;
    const waiting = needCount();
    const use = () => {
      if (typeof Tour !== "undefined") Tour.useStartHere();
      return openOverlordChat();
    };
    return h("div", { class: "start-here", "data-tour": "start-here" }, [
      h("p", {}, [h("strong", {}, "Start here: "), overlord ? `Tell ${overlord.label || "the Overlord"} what you want done.` : "The Overlord shows here once it is up."]),
      h("div", { class: "row" }, [
        h("button", { type: "button", class: "small primary", "data-tour": "start-here-chat", disabled: !overlord, onclick: use }, "Open Chat"),
        waiting ? h("button", { type: "button", class: "small", onclick: () => (location.hash = "#waiting") }, `${waiting} waiting on you`) : null,
      ]),
    ]);
  }

  /** The first Overlord's Chat; prefill: words put in its empty message box, never sent (replace: over a draft too, for a job picked from Things to try). False when no Overlord runs. */
  async function openOverlordChat({ prefill = "", replace = false } = {}) {
    const g = overlordRows().find((row) => row.golem)?.golem;
    if (!g) return false;
    const key = `message:${g.workshopId}/${g.golemId}`;
    if (prefill && (replace || !drafts.get(key)?.text)) drafts.set(key, { option: null, text: prefill });
    await openGolem(g);
    // Chat's composer keeps the draft; a sheet without Chat (golemd sends no Chat feed) has a plain Message box.
    const box = [...sheet.querySelectorAll("textarea[data-draft]")].find((el) => el.dataset.draft === key) || sheet.querySelector(`textarea[aria-label="Message ${g.label || g.name}"]`);
    if (box && prefill) {
      if (!box.value || replace) box.value = prefill;
      box.dispatchEvent(new Event("input"));
      box.focus({ preventScroll: true });
      // A job's first <blank> is selected, so typing fills it in.
      const blank = /<[^>]+>/.exec(box.value);
      if (blank) box.setSelectionRange(blank.index, blank.index + blank[0].length);
      else box.setSelectionRange(box.value.length, box.value.length);
    }
    return true;
  }

  // The Start here row is used once this phone sends the Overlord a message.
  function sentTo(g) {
    if (g.type === "overlord" && typeof Tour !== "undefined") Tour.useStartHere();
  }

  function fleetView() {
    if (!feed) return loading();
    const select = (label, key, options) => {
      const node = h("select", { "aria-label": label, onchange: (e) => { filters[key] = e.target.value; render(); } }, [h("option", { value: "" }, "All"), ...options.map(([value, text]) => h("option", { value }, text))]);
      node.value = filters[key];
      return h("label", {}, [label, node]);
    };
    const workspaces = inSpaceOrder([...new Set(feed.workshops.flatMap((w) => w.golems.map((g) => g.workspace)).filter(Boolean))]);
    if (filters.workspace && !workspaces.includes(filters.workspace)) filters.workspace = "";
    const bar = h("div", { class: "filters" }, [select("Workshop", "workshop", feed.workshops.map((w) => [w.id, w.name])), select("Workspace", "workspace", workspaces.map((s) => [s, s]))]);
    // A refunded license pairs nothing, so its Fleet offers no setup.
    if (!feed.workshops.length && downloads?.refunded) return h("div", { class: "empty" }, [h("strong", {}, "No computer"), "This license was refunded, so it pairs no computer."]);
    if (!feed.workshops.length) return h("div", { class: "empty" }, [h("strong", {}, "No computer yet"),"Install Golemworks on a computer and pair it, then its golems show here.", h("div", {}, h("button", { type: "button", class: "primary", "data-start-link": "", onclick: () => (location.hash = "#start") }, "Set up your computer"))]);
    // The overlords lead, in rank order and whatever the filters, each with what it asks the operator and the controls on its card.
    const rows = overlordRows();
    const asking = needCount();
    const golems = golemsShown();
    // A golem that just closed stays in its place a moment as it crumbles (Golems.withGhosts).
    const shown = hasGolems() ? Golems.withGhosts(golems) : golems.map((pane) => ({ pane, ghost: false }));
    const board = h("div", { class: "cards", id: "board" });
    const start = startHereRow(rows);
    if (start) board.append(start);
    board.append(h("h2", { class: `group${asking ? " needs" : ""}` }, asking ? `Overlords · ${asking} need${asking === 1 ? "s" : ""} you` : "Overlords"));
    let lit = false;
    for (const row of rows) {
      if (row.golem) {
        const node = row.paused || row.updateFailed || row.asks.length ? needCard(row.golem, row.asks, row.paused, row.updateFailed) : card(row.golem);
        // The welcome's Overlord step lights the first one.
        if (!lit) (node.dataset.tour = "overlord"), (lit = true);
        board.append(node);
      } else board.append(...(row.paused ? [pausedItem(row.paused)] : []), ...(row.updateFailed ? [updateFailedItem(row.updateFailed)] : []), ...row.asks.map(askItem));
    }
    if (!rows.length) board.append(...noOverlord());
    board.append(...whatsNewCard(), ...usageBlock());
    // A golem keeps its place: what it needs goes to its overlord, who answers or asks the operator. Its views are the desktop Board's.
    const standby = golems.filter((g) => g.standby);
    const added = shopsShown().flatMap((w) => (w.standby || []).filter((e) => !filters.workspace || e.workspace === filters.workspace).map((e) => ({ ...e, workshop: w.name })));
    const completed = shopsShown().flatMap((w) => (w.completed || []).filter((c) => !filters.workspace || c.workspace === filters.workspace).map((c) => ({ ...c, workshop: w.name }))).sort((a, b) => String(b.endedAt).localeCompare(String(a.endedAt)));
    board.append(h("div", { class: "group-row" }, [h("h2", { class: "group" }, "Golems"), h("a", { class: "button small", href: "#priority" }, "Golem Priority")]), viewSwitch({ active: golems.length - standby.length, standby: standby.length + added.length, completed: completed.length }), bar);
    if (boardView === "standby") board.append(...standbyView(standby, added));
    else if (boardView === "completed") board.append(...completedView(completed));
    else {
      const routines = shopsShown().flatMap((w) => (w.routines || []).filter((r) => !filters.workspace || r.workspace === filters.workspace).map((r) => ({ routine: r, workshop: w })));
      board.append(...activeView(shown.filter(({ pane }) => !pane.standby), standby.length + added.length, routines));
    }
    return board;
  }

  /** The workshops the Workshop filter shows. */
  const shopsShown = () => (feed?.workshops || []).filter((w) => !filters.workshop || w.id === filters.workshop);

  /** Active, Standby and Completed, as the desktop Board names them, each with its count. */
  function viewSwitch(counts) {
    const names = { active: "Active", standby: "Standby", completed: "Completed" };
    return h("div", { class: "view-switch", role: "tablist", "aria-label": "Board views" }, Object.keys(names).map((key) => h("button", {
      type: "button",
      role: "tab",
      "aria-selected": String(boardView === key),
      onclick: () => {
        boardView = key;
        render();
      },
    }, [names[key], h("span", { class: "view-count" }, String(counts[key]))])));
  }

  // The desktop's order: golemd's rank (a drag or gw priority, then launch time), workshop by workshop.
  const byRank = (a, b) => (feed.workshops.findIndex((w) => w.id === a.workshopId) - feed.workshops.findIndex((w) => w.id === b.workshopId)) || (a.rank || 1e9) - (b.rank || 1e9);

  /** Active: the desktop Board's counts line, watchers apart, golems in rank order, and the done ones closed at the bottom. */
  function activeView(shown, onStandby, routines = []) {
    const out = [];
    const live = shown.filter(({ pane, ghost }) => !ghost && !["exited", "parked"].includes(pane.state)).map(({ pane }) => pane);
    const counts = ["working", "queued", "waiting", "done", "idle"].map((name) => [name, live.filter((g) => g.state === name).length]).filter(([name, n]) => n || !["queued", "waiting"].includes(name));
    const needing = shown.filter(({ pane }) => pane.needsYou).length;
    out.push(h("p", { class: "board-summary" }, [h("strong", {}, String(live.length)), ` golem${live.length === 1 ? "" : "s"}`, ...counts.flatMap(([name, n]) => [" · ", h("strong", {}, String(n)), ` ${STATE_LABEL[name].toLowerCase()}`]), " · ", h("strong", {}, String(needing)), " waiting on an overlord"]));
    if (onStandby) out.push(h("button", { type: "button", class: "standby-chip", onclick: () => ((boardView = "standby"), render()) }, `◷ ${onStandby} on Standby →`));
    // A watching golem that does a saved routine golem's runs is that row, not one of its own.
    const doing = new Set(routines.filter(({ routine }) => routine.golem).map(({ routine, workshop }) => `${workshop.id}/${routine.golem}`));
    const listed = (pane) => doing.has(`${pane.workshopId}/${pane.name}`);
    const watchers = shown.filter(({ pane }) => PriorityList.isWatcher(pane) && !listed(pane));
    const golems = shown.filter(({ pane }) => !PriorityList.isWatcher(pane)).sort((a, b) => byRank(a.pane, b.pane));
    // A done golem waits in a closed group at the bottom, never above one still at work.
    const done = golems.filter(({ pane }) => pane.state === "done");
    const busy = golems.filter(({ pane }) => pane.state !== "done");
    if (busy.length) out.push(...boardGroups(busy));
    else if (!done.length) out.push(h("div", { class: "empty" }, [h("strong", {}, "No golems"), "Nothing matches these filters."]));
    if (done.length) out.push(doneGroup(done));
    if (routines.length || watchers.length) out.push(routineGroup([...routines.map(({ routine, workshop }) => routineRow(routine, workshop, shown)), ...watchers.map(({ pane }) => watcherRow(pane))]));
    return out;
  }

  /** The desktop Board's groups: standing golems, then Urgent, Normal and Background, each with its count; no headings from a golemd that names no bucket. */
  function boardGroups(shown) {
    const cards = (list) => list.map(({ pane, ghost }) => card(pane, ghost));
    if (!shown.some(({ pane }) => pane.bucket || pane.standing)) return cards(shown);
    const groups = [
      ["Standing golems", null, shown.filter(({ pane }) => pane.standing)],
      ...PriorityList.BUCKETS.map((bucket) => [PriorityList.bucketName(bucket), bucket, shown.filter(({ pane }) => !pane.standing && (pane.bucket || "normal") === bucket)]),
    ];
    const heading = (name, bucket, count) => {
      const dot = bucket ? h("i", { class: `bucket-dot ${bucket}`, "aria-hidden": "true" }) : null;
      return h("h3", { class: "subgroup priority-band" }, [dot, `${name} · ${count}`]);
    };
    const filled = groups.filter(([, , list]) => list.length);
    return filled.flatMap(([name, bucket, list]) => [heading(name, bucket, list.length), ...cards(list)]);
  }

  /** Which Routine Golems rows show: all when open, and closed only the red ones (needs you, or a failed last run), so nothing to act on hides. */
  function routinesShown(healths, open) {
    const needing = healths.map((health, i) => (health === "blocked" ? i : -1)).filter((i) => i >= 0);
    return { count: healths.length, needing: needing.length, shown: open ? healths.map((_, i) => i) : needing };
  }

  /** The Routine Golems at the foot of Active, as on the desktop Board: closed at first, this phone keeps the choice. */
  function routineGroup(rows) {
    const open = localStorage.getItem(ROUTINES_OPEN_KEY) === "1";
    const view = routinesShown(rows.map((row) => row.dataset.health), open);
    const toggle = () => {
      localStorage.setItem(ROUTINES_OPEN_KEY, open ? "0" : "1");
      render();
    };
    const title = [`Routine Golems · ${view.count}`, view.needing ? `${view.needing} needs you` : ""].filter(Boolean).join(" · ");
    return h("section", { class: `routine-group${open ? " open" : ""}` }, [
      h("h3", { class: "subgroup" }, h("button", { type: "button", class: "group-toggle", "aria-expanded": String(open), onclick: toggle }, title)),
      view.shown.length ? h("div", { class: "watcher-list" }, view.shown.map((i) => rows[i])) : null,
    ]);
  }

  /** A saved routine golem: how its last run went, when it runs next, and Run now and Pause or Resume (Face ID). */
  function routineRow(r, w, shown) {
    const said = { ok: "OK", attention: "needs you", failed: "failed", "no-report": "no report", skipped: "skipped", missed: "missed", running: "running" };
    const open = shown.find(({ pane }) => pane.workshopId === w.id && pane.name === r.golem);
    const needs = open?.pane.needsYou;
    const health = needs ? "blocked" : r.running ? "working" : r.paused || !r.last ? "idle" : r.last.state === "ok" ? "working" : ["attention", "failed"].includes(r.last.state) ? "blocked" : "stale";
    const last = needs ? `needs you: ${needs}` : r.running ? "running now" : r.last ? `last: ${said[r.last.state]}${r.last.at ? ` ${dayTime(r.last.at)}` : ""}${r.last.line ? `, ${r.last.line}` : ""}` : "never run";
    const next = r.paused ? "paused" : r.nextAt ? `next ${dayTime(r.nextAt)}` : "";
    const key = `routine:${w.id}:${r.id}`;
    const act = (action, label) => h("button", { type: "button", class: "small", busy: { label: { run: "Starting…", pause: "Pausing…", resume: "Resuming…" }[action], key: `routine:${w.id}:${r.id}` }, onclick: async () => {
      clearError(key);
      try {
        // Built once: a passkey check covers this exact body, so the resend must match it.
        const acts = await sealerFor(w.id);
        const id = acts?.uuid();
        const said = { routineId: r.id, action, pausedAt: r.pausedAt || null };
        const body = acts ? { id, sealed: acts.seal(w.id, "routine", id, said) } : said;
        const out = await withFaceId(() => api("POST", `/api/workshops/${encodeURIComponent(w.id)}/routine`, body));
        toast(out.unconfirmed ? "Sent; the workshop has not confirmed it yet" : `${label}: ${r.name}`);
      } catch (error) {
        sayError(key, error.message);
      }
      await load();
    } }, label);
    return h("div", { class: "routine-row", "data-health": health }, [
      h("span", { class: "dot", "data-state": health === "stale" ? "waiting" : health }),
      open ? h("button", { type: "button", class: "routine-name", onclick: () => openGolem(open.pane) }, r.name) : h("span", { class: "routine-name" }, r.name),
      h("span", { class: "routine-status" }, `${r.when} · ${last}`),
      h("span", { class: "routine-next" }, next),
      w.online === false ? h("span", { class: "routine-acts" }, "Workshop offline") : h("span", { class: "routine-acts" }, [r.paused || r.running ? null : act("run", "Run now"), act(r.paused ? "resume" : "pause", r.paused ? "Resume" : "Pause")]),
      errorSlot(key),
    ]);
  }

  /** A routine golem in one line: its health (amber one interval past the check it announced), its status, and its checks. */
  function watcherRow(g) {
    const w = g.watch || {};
    const last = Date.parse(w.lastTickAt || "");
    const stale = w.intervalMs && Number.isFinite(last) && Date.now() > (Date.parse(w.nextAt || "") || last + w.intervalMs) + w.intervalMs;
    const health = g.needsYou ? "blocked" : stale ? "stale" : last ? "working" : "idle";
    const when = w.lastTickAt ? `last check ${clockTime(w.lastTickAt)}${w.nextAt ? ` · next ${clockTime(w.nextAt)}` : ""}` : "no check yet";
    return h("button", { type: "button", class: "watcher-row", "data-health": health, onclick: () => openGolem(g) }, [
      h("span", { class: "dot", "data-state": health === "stale" ? "waiting" : health }),
      h("span", { class: "watcher-name" }, g.label || g.name),
      h("span", { class: "watcher-status" }, (g.status || "").replace(/^watching\b\s*[:—–-]?\s*/i, "") || when),
      h("span", { class: "watcher-when" }, when),
    ]);
  }

  const STANDBY_GROUPS = { parked: "Parked", paused: "Flow paused", waiting: "Waiting", added: "Added sessions" };
  const STANDBY_COUNTS = { parked: "parked", paused: "paused", waiting: "waiting", added: "added" };

  /** Standby: what the desktop moved off the Board (parked, a paused flow, waiting on something not the operator) and sessions added by hand. */
  function standbyView(golems, added) {
    const groups = { parked: [], paused: [], waiting: [], added };
    for (const g of golems.sort(byRank)) groups[g.standby.kind]?.push(g);
    const kinds = Object.keys(STANDBY_GROUPS).filter((k) => groups[k].length);
    if (!kinds.length) return [h("div", { class: "empty" }, [h("strong", {}, "Nothing on Standby"), "No golem is parked, paused or waiting on something, and no session was added by hand."])];
    return [
      h("p", { class: "board-summary" }, kinds.flatMap((k, i) => [i ? " · " : "", h("strong", {}, String(groups[k].length)), ` ${STANDBY_COUNTS[k]}`])),
      h("p", { class: "note" }, "Resume, unpark and close stay on the desktop."),
      ...kinds.flatMap((k) => [h("h3", { class: "subgroup" }, STANDBY_GROUPS[k]), ...groups[k].map((item) => (k === "added" ? addedRow(item) : standbyRow(item)))]),
    ];
  }

  function standbyRow(g) {
    const s = g.standby;
    return h("button", { type: "button", class: `standby-row${s.onYou ? " on-you" : ""}`, onclick: () => openGolem(g) }, [
      h("div", { class: "standby-top" }, [
        h("span", { class: "standby-title" }, g.label || g.name),
        h("span", { class: "chip-tag" }, g.rank ? `#${g.rank}` : "unranked"),
        s.onYou ? h("span", { class: "chip-tag on-you" }, "waits on you") : null,
        s.since ? h("span", { class: "standby-since" }, `◷ ${ago(s.since).replace(" ago", "")}`) : null,
      ]),
      h("div", { class: "card-meta" }, golemMeta(g)),
      h("div", { class: "standby-ask" }, s.on || g.status || "No reason given"),
    ]);
  }

  function addedRow(e) {
    return h("div", { class: "standby-row" }, [
      h("div", { class: "standby-top" }, [h("span", { class: "standby-title" }, e.title), e.task ? h("span", { class: "chip-tag" }, e.task) : null, e.addedAt ? h("span", { class: "standby-since" }, `◷ ${ago(e.addedAt).replace(" ago", "")}`) : null]),
      h("div", { class: "card-meta" }, [e.workshop, e.workspace].filter(Boolean).join(" · ")),
      h("div", { class: "standby-ask" }, "Added by hand: resume it from the desktop."),
    ]);
  }

  const span = (from, to) => {
    const ms = Date.parse(to) - Date.parse(from);
    if (!Number.isFinite(ms) || ms < 0) return "";
    const m = Math.round(ms / 60000);
    return m < 60 ? `${Math.max(1, m)}m` : `${Math.floor(m / 60)}h${m % 60 ? ` ${m % 60}m` : ""}`;
  };

  /** Completed: golems closed in the last 7 days, newest first, each with what it was for, did and came to. */
  function completedView(list) {
    if (!list.length) return [h("div", { class: "empty" }, [h("strong", {}, "Nothing completed"), "No golem closed in the last 7 days."])];
    return [
      h("p", { class: "board-summary" }, [h("strong", {}, String(list.length)), ` closed in the last 7 days`]),
      ...list.map((c) => {
        const state = c.endState === "done" ? "done" : c.endState === "blocked" ? "blocked" : "exited";
        const outcome = [["Purpose", c.purpose], ["Did", c.did], ["Result", c.result]].filter(([, text]) => text);
        return h("article", { class: "card completed-card", "data-state": state }, [
          h("div", { class: "card-top" }, [h("span", { class: "card-name" }, c.label || c.name), h("span", { class: "pill", "data-state": state }, [h("span", { class: "dot", "data-state": state }), c.endState === "closed" ? "Closed" : state === "blocked" ? "Ended blocked" : STATE_LABEL[state]])]),
          h("div", { class: "card-meta" }, metaLine([c.workshop, c.workspace, c.flow, `ended ${dayHeading(c.endedAt) === "Today" ? clockTime(c.endedAt) : `${dayHeading(c.endedAt)} ${clockTime(c.endedAt)}`}`, c.startedAt ? span(c.startedAt, c.endedAt) : ""], c.account)),
          outcome.length ? h("dl", { class: "completed-outcome" }, outcome.flatMap(([term, text]) => [h("dt", {}, term), h("dd", {}, linked(text))])) : null,
        ]);
      }),
    ];
  }

  // ---------- usage ----------

  const DAYS = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
  const resetDay = (iso) => {
    const d = new Date(iso);
    return `${DAYS[d.getDay()]} ${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
  };

  /** Each workshop's usage bars as its desktop draws them: weekly (and the 5-hour window when shown there), disk and memory. */
  function usageBlock() {
    const shops = shopsShown().filter((w) => w.usage);
    if (!shops.length) return [];
    return [h("h2", { class: "group" }, "Usage"), h("div", { class: "usage-shops" }, shops.map(usageShop))];
  }

  /** Whether a plan window has reset since its reading: its percent says nothing about now. */
  const windowEnded = (bar) => Boolean(bar?.resetsAt) && Date.parse(bar.resetsAt) <= Date.now();

  function usageShop(w) {
    const u = w.usage;
    // A workshop offline or not updating: its bars as last heard, gray.
    const old = w.online === false || Boolean(w.stale);
    const gray = old || u.stale;
    const plan = (p, grayed) => [
      usageBar("Weekly", p.weekly, grayed, windowEnded(p.weekly) ? `reset ${resetDay(p.weekly.resetsAt)}, no reading since` : p.weekly?.resetsAt ? `resets ${resetDay(p.weekly.resetsAt)}` : "", u.loading),
      // As on the desktop: no row for a plan without the window (none) or once it ended; one not read yet (null) keeps its empty bar.
      p.fiveHour !== undefined && !p.fiveHour?.none && !windowEnded(p.fiveHour) ? usageBar("5-hour", p.fiveHour, grayed, p.fiveHour?.resetsAt ? `resets ${clockTime(p.fiveHour.resetsAt)}` : "no window open", u.loading) : null,
    ];
    const machine = [
      usageBar("Disk", u.disk, old || u.disk?.stale, u.disk ? `${u.disk.freeGb.toFixed(1)} GB free` : ""),
      usageBar("Memory", u.memory, old || u.memory?.stale, u.memory?.totalGb ? `${((u.memory.percent / 100) * u.memory.totalGb).toFixed(1)} of ${u.memory.totalGb.toFixed(1)} GB used` : ""),
    ];
    const heard = old ? `${w.online === false ? "offline" : "not updating"}; as of ${ago(w.receivedAt)}` : u.stale ? `stale${u.updatedAt ? `, ${ago(u.updatedAt)}` : ""}${u.error ? `: ${u.error}` : ""}` : u.updatedAt ? `updated ${clockTime(u.updatedAt)}` : "";
    const head = h("div", { class: "usage-shop-head" }, [h("strong", {}, w.name), h("span", { class: "usage-heard" }, heard)]);
    // Disk and memory belong to the computer, so they show once under the accounts.
    const accounts = ClaudeAccount.groups(u);
    if (!accounts) return h("section", { class: "usage-shop", "aria-label": `${w.name} usage` }, [head, h("div", { class: "usage-bars" }, [...plan(u, gray), ...machine])]);
    return h("section", { class: "usage-shop", "aria-label": `${w.name} usage` }, [
      head,
      ...accounts.map((a) => {
        const whose = a.kind ? ` · ${a.kind} plan` : "";
        const marks = [a.off ? "off" : "", a.stale && !gray ? "stale" : ""].filter(Boolean).join(", ");
        const head = h("div", { class: "usage-account-head" }, [h("span", {}, [w.name, " · ", ClaudeAccount.tag(h, a.account), whose]), marks ? h("span", { class: "usage-heard" }, marks) : null]);
        return h("div", { class: "usage-account", role: "group", "aria-label": `${w.name} usage, ${ClaudeAccount.label(a.account)}` }, [head, h("div", { class: "usage-bars" }, plan(a, gray || a.stale))]);
      }),
      h("div", { class: "usage-bars usage-machine" }, machine),
    ]);
  }

  /** One bar: percent and fill (gray when stale), the pace mark, a note; no number is an empty dashed track with "–", never 0%. */
  function usageBar(label, data, gray, note, loading = false) {
    const known = Boolean(data) && typeof data.percent === "number" && !windowEnded(data);
    const percent = known ? Math.max(0, Math.min(100, data.percent)) : 0;
    const level = !known || gray ? "gray" : data.level || "normal";
    const said = !data ? (loading ? "Loading" : "Not available") : note;
    const fill = h("div", { class: "usage-fill" });
    fill.style.setProperty("width", `${percent}%`);
    const pace = known && typeof data.pace === "number" ? h("div", { class: "usage-pace" }) : null;
    if (pace) pace.style.setProperty("left", `${data.pace}%`);
    return h("div", { class: "usage-bar", "data-level": level, "data-empty": !known }, [
      h("div", { class: "usage-head" }, [h("span", { class: "usage-label" }, label), h("span", { class: "usage-pct" }, known ? `${percent}%` : "–")]),
      h("div", known ? { class: "usage-track", role: "meter", "aria-valuemin": "0", "aria-valuemax": "100", "aria-valuenow": String(percent), "aria-label": label, "aria-valuetext": `${percent}%, ${said}` } : { class: "usage-track", role: "img", "aria-label": `${label}: ${said}` }, [fill, pace]),
      h("div", { class: "usage-note" }, said),
    ]);
  }

  /** Done golems, closed until the operator opens it; it stays as they left it across the 10-second refresh. */
  function doneGroup(done) {
    const group = h("details", { class: "done-group", open: doneOpen, ontoggle: () => (doneOpen = group.open) }, [
      h("summary", {}, `Done · ${done.length}`),
      h("div", { class: "cards" }, done.map(({ pane, ghost }) => card(pane, ghost))),
    ]);
    return group;
  }

  /** Needs.overlordRows (needs.js) with each overlord as its pane, as cards and sheets want it. */
  const overlordRows = () => Needs.overlordRows(feed).map((row) => ({ ...row, golem: row.golem && allPanes().find((p) => p.name === paneKey(row.workshop.id, row.golem.id)) }));
  const needCount = () => Needs.count(feed);
  const overlordOf = (g) => Needs.overlordName(feed, g.workshopId);

  /** An overlord needing the operator: its card, tap the top for its sheet, then its paused workshop and its question queue's first ask with its controls (See all for the rest). */
  function needCard(g, asks, paused = null, updateFailed = null) {
    const gate = !paused && !updateFailed && asks.every((a) => a.kind === "gate");
    const node = h("article", { class: `card need attention${gate ? " gate" : ""}${g.type === "overlord" ? " overlord orchestrator" : ""}`, "data-state": gate || (paused && !updateFailed && !asks.length) ? "waiting" : "blocked", "data-pane": g.name }, [
      h("button", { type: "button", class: "card-open", "aria-label": `Open ${g.label || g.name}${ClaudeAccount.name(g.account) ? `, ${ClaudeAccount.label(ClaudeAccount.name(g.account))}` : ""}`, onclick: () => openGolem(g) }, [
        h("div", { class: "card-top" }, [h("span", { class: "card-name" }, g.label || g.name), g.type === "overlord" && (g.label || g.name) !== "Overlord" ? h("span", { class: "tag" }, "Overlord") : null, pill(g.state, g)]),
        h("div", { class: "card-meta" }, golemMeta(g)),
        stepsOf(g),
      ]),
      ...(paused ? [pausedItem(paused)] : []),
      ...(updateFailed ? [updateFailedItem(updateFailed)] : []),
      ...queueBody(g, asks),
    ]);
    return withGolem(node, g);
  }

  /** One question at a time (the question queue): the first, or the one with a pick or words on it, then the rest under See all. */
  function queueBody(g, asks) {
    if (!asks.length) return [];
    const items = AskFirst.queue(asks, { workspaces: queueSpaces(g.workshopId) });
    const lead = items.find((a) => startedOn(`${a.workshopId}:${a.id}`)) || items[0];
    return [askBody(lead), items.length > 1 ? queueList(items, lead) : null].filter(Boolean);
  }

  /** An overlord's open questions as its card and sheet show them: its own and its workshop's golems' (chatAsks), not answered or snoozed. */
  const queuedOn = (g) => chatAsks(g).filter(Needs.open);

  /** A draft with a pick, a tick or words on it: the operator is mid-answer there. */
  const startedOn = (key) => {
    const draft = drafts.get(key);
    return Number.isInteger(draft?.option) || Boolean(draft?.picks?.some((p) => p?.length)) || Boolean(draft?.text?.trim());
  };

  /** A workshop's workspaces in the summary's order (the workspace order set on the desktop), which the queue sorts by. */
  const queueSpaces = (workshopId) => (feed?.workshops?.find((w) => w.id === workshopId)?.workspaces || []).map((w) => (typeof w === "string" ? w : w?.name)).filter(Boolean);

  /** Workspace names in the workspace order the workshops sent (the first workshop's first), the rest A to Z: every list of workspaces here. */
  function inSpaceOrder(names) {
    return ProjectsList.inOrder(names, (feed?.workshops || []).flatMap((w) => queueSpaces(w.id)));
  }

  /** A push's link (#fleet&golem=<workshop>/<golem>[&sheet=1]): once the feed has the golem, its card scrolls into view or its sheet opens. */
  function showFocus() {
    if (!focus) return;
    const want = focus;
    const g = allPanes().find((p) => p.name === want.key);
    focus = null;
    // An app already open holds the last poll: a push about a golem or ask that came after it fetches the feed first, once.
    const missing = !g || (want.ask && !feed.asks.some((a) => a.id === want.ask && `${a.workshopId}/${a.golemId}` === want.key));
    if (missing && !want.fetched) {
      focus = { ...want, fetched: true };
      return void load();
    }
    if (!g) return;
    if (want.sheet) return openGolem(g, { ask: want.ask, said: want.said, reply: want.reply, seq: want.seq });
    const node = main.querySelector(`.card[data-pane="${CSS.escape(g.name)}"]`);
    if (!node) return;
    const group = node.closest("details");
    if (group && !group.open) group.open = doneOpen = true;
    node.scrollIntoView({ block: "center" });
    node.classList.add("focused");
    setTimeout(() => node.classList.remove("focused"), 2400);
  }

  /** The app opened, or back in front, with an Orchestrator's question open: it lands on that chat, once per question (G-110). Not on the desktop's Account page, nor over a sheet or a push's own link. */
  function landOnAsk() {
    if (DESKTOP || !feed || Date.now() > landingUntil) return;
    // A push's own link, or a sheet he opened, comes first: no landing this time.
    if (focus || sheetGolem || !sheet.hidden) return void (landingUntil = 0);
    const rows = overlordRows().map((row) => ({ golem: row.golem, asks: row.golem ? asksOf(row.golem).filter((a) => !answeredAsks.has(askKeyOf(a))) : [] }));
    const hit = AskFirst.landing(rows, { canAnswer, keyOf: askKeyOf, held: heldAsks, landed: landedAsks });
    if (!hit) return;
    landingUntil = 0;
    landedAsks.add(askKeyOf(hit.ask));
    openGolem(hit.golem);
  }
  // Tried on each load this long after the app opens or comes back, since a sealed feed can open a load or two late.
  const LANDING_MS = 20000;
  let landingUntil = 0;

  function loading() {
    return h("span", { class: "loading-shard", role: "status", "aria-label": "Loading" });
  }

  /** A step segment with the desktop's crystal vein: the current one fills, a finished one flashes as it sets. */
  function stepSegment(step) {
    const vein = hasGolems() ? Golems.stepVein(step) : {};
    const node = h("span", { class: vein.class ? `step ${vein.class}` : "step", "data-state": step.state });
    // CSSOM, not a style attribute: the page's content policy allows no inline styles.
    const custom = /^(--[\w-]+):\s*(.+)$/.exec(vein.style || "");
    if (custom) node.style.setProperty(custom[1], custom[2]);
    return node;
  }

  /** Where the current step's loop is: "↻ Slice 3 of 11 · Test"; none for a step in no loop. An encrypted summary skips the hub's cleaning, so each field is checked here too. */
  function loopLine(loop) {
    const whole = (value) => (Number.isInteger(value) && value >= 1 ? value : null);
    const words = (value) => (typeof value === "string" ? value : "");
    const pass = whole(loop?.pass);
    if (!pass) return null;
    const total = whole(loop.total);
    const now = words(loop.now);
    return h("div", { class: "step-label loop-label" }, [
      h("span", { class: "loop-mark", "aria-hidden": "true" }, "↻ "),
      h("span", { class: "n" }, `${words(loop.unit) || "Pass"} ${pass}${total ? ` of ${total}` : ""}`),
      now ? ` · ${now}` : null,
    ]);
  }

  function stepsOf(g) {
    if (!g.steps?.length) return null;
    const i = g.steps.findIndex((s) => s.state === "current");
    const current = i >= 0 ? g.steps[i] : null;
    const done = g.steps.filter((s) => s.state === "done").length;
    return h("div", { class: "card-steps" }, [
      h("div", { class: "step-bar", "aria-hidden": "true" }, g.steps.map(stepSegment)),
      h("div", { class: "step-label" }, current ? [h("span", { class: "n" }, `Step ${i + 1} of ${g.steps.length}: `), current.text] : [h("span", { class: "n" }, `${done} of ${g.steps.length} steps done`)]),
      loopLine(current?.loop),
    ]);
  }

  function card(g, ghost = false) {
    const state = g.state;
    // An overlord's need asks the operator; a golem's names the overlord it went to.
    const need = Needs.line(feed, g.workshopId, { ...g, id: g.golemId });
    const node = h("button", {
      type: "button",
      class: `card${g.type === "overlord" ? " overlord orchestrator" : ""}${need?.you ? " attention" : ""}`,
      "data-state": state,
      "data-pane": g.name,
      onclick: () => openGolem(g),
    }, [
      h("div", { class: "card-top" }, [h("span", { class: "card-name" }, g.label || g.name), g.type === "overlord" && (g.label || g.name) !== "Overlord" ? h("span", { class: "tag" }, "Overlord") : null, pill(state, g)]),
      h("div", { class: "card-meta" }, golemMeta(g)),
      stepsOf(g),
      waitLine(g) ? h("div", { class: "card-status" }, waitLine(g)) : need ? h("div", { class: need.you ? "card-attention" : "card-status" }, need.text) : cardLine(g) ? h("div", { class: "card-status" }, cardLine(g)) : null,
    ]);
    return withGolem(node, g, ghost);
  }


  /** A golem's open ask that left the top of Fleet: answered from the phone (until the golem moves on) or snoozed. */
  function waitLine(g) {
    const ask = (feed?.asks || []).find((a) => a.workshopId === g.workshopId && a.golemId === g.golemId && (a.answeredAt || a.snoozedUntil));
    if (!ask) return null;
    return ask.answeredAt ? `You answered ${ago(ask.answeredAt)}; waiting for it to go on` : `Snoozed until ${clockTime(ask.snoozedUntil)}`;
  }

  /** A golem's own asks in the feed, open or answered. */
  const asksOf = (g) => (feed?.asks || []).filter((a) => a.workshopId === g.workshopId && a.golemId === g.golemId);

  // An overlord seldom sets a status line, so its card shows its newest ask instead.
  const cardLine = (g) => g.status || (g.type === "overlord" ? asksOf(g).at(-1)?.question : null) || null;

  /** Words to a golem as the operator's ordinary message, sealed when the workshop holds the key; key: whose attached files go with them; parent: sealed with the words, so golemd files them in that thread. */
  function postMessage(g, text, key, { command = false, parent = null } = {}) {
    return withFaceId(async () => {
      const acts = await sealerFor(g.workshopId);
      const ids = await uploadAttached(key, g.workshopId, acts);
      const payload = acts ? sealedBody(acts, g.workshopId, "message", { golemId: g.golemId, text, ...(command ? { command: true } : {}), ...(parent ? { parent } : {}) }, key, ids) : { text, ...(ids.length ? { attachments: ids } : {}) };
      return api("POST", `/api/golems/${encodeURIComponent(g.workshopId)}/${encodeURIComponent(g.golemId)}/message`, payload);
    });
  }

  /** The golem sheet's message box: words to this golem as the operator, typed in once its input line is free; quiet: under the Orchestrator chat, as its input box; parent: a Chat thread's row, replying in it. */
  function messageForm(g, said, { quiet = false, split = null, parent = null } = {}) {
    const key = `message:${g.workshopId}/${g.golemId}${parent ? `#${parent}` : ""}`;
    // In the chat the Orchestrator's leading question blocks the conversation (G-110): the row answers it when it takes words (a dialog's reply cancels it and says why).
    const lead = quiet && !parent ? split?.lead[0] || null : null;
    const answering = lead?.reply ? lead : null;
    const form = h("form", { class: "answer message", onsubmit: async (e) => {
      e.preventDefault();
      sendErrors.delete(key);
      if (lead) sendErrors.delete(askKeyOf(lead));
      for (const slot of form.querySelectorAll(".send-errors")) fillErrors(slot);
      // Send while this box records: the recording stops, its words join the end of what is typed, then it all goes; a failed transcription sends nothing.
      if (phoneMic?.busy(key)) {
        // One wait per box, even when the sheet redraws meanwhile and Send is tapped again on the new one.
        if (settlingKeys.has(key)) return;
        settlingKeys.add(key);
        const sendButton = form.querySelector(".chat-send");
        if (sendButton) sendButton.disabled = true;
        const got = await phoneMic.settle(key).finally(() => settlingKeys.delete(key));
        if (sendButton) sendButton.disabled = false;
        if (got === false) return;
        // Left meanwhile (the app hidden, the sheet closed or on another golem): the words stay in the box, unsent.
        if (document.visibilityState === "hidden" || sheetGolem?.workshopId !== g.workshopId || sheetGolem?.golemId !== g.golemId) return;
        // A redraw while it transcribed leaves this box behind: the words went to the box's draft.
        if (!box.isConnected) box.value = drafts.get(key)?.text ?? box.value;
      }
      // The lead question closed since the sheet drew (answered on the desktop, withdrawn): the row's words go as an ordinary message.
      const ask = answering ? chatQueue(g).find((a) => a.id === answering.id) : null;
      const made = answering ? drafts.get(askKeyOf(answering)) || {} : null;
      const how = answering ? Thread.leadSend(ask, { answerable: Boolean(ask) && canAnswer(ask), draft: made }) : null;
      const closedLead = how === "message";
      // A pick made on a closed one has nothing to land on: not sent, and the words stay in the box.
      if (how === "pick") {
        drafts.set(askKeyOf(answering), { ...made, option: null, picks: null });
        sendErrors.set(key, Thread.CLOSED_PICK);
        return openGolem(g);
      }
      // Still there but not answerable here (a workshop not updating, an answer still going): not sent, and the words stay in the box.
      if (how === "settled") {
        sendErrors.set(key, "That need was settled elsewhere; your words are still in the box.");
        return openGolem(g);
      }
      if (how === "answer") {
        const askKey = askKeyOf(ask);
        drafts.set(askKey, { ...(drafts.get(askKey) || { option: null }), text: box.value });
        for (const control of form.querySelectorAll("button, textarea")) control.disabled = true;
        form.querySelector(".chat-send")?.setAttribute("aria-busy", "true");
        // The row's files go with the answer and stay under the row's key until it is sent; the chat stays where it was placed (G-108).
        // The words leave the row as it sends, so the redraws while it goes show it empty; one that did not go gets them back (Chat #3979).
        const typed = drafts.get(key);
        drafts.delete(key);
        if (!(await sendAnswer(ask, askKey, { files: key })) && typed && !drafts.get(key)?.text?.trim()) drafts.set(key, typed);
        // By key: the send redraws the sheet from the newer feed's copy of this golem, so sheetGolem is another object by now.
        if (sheetGolem && quietKey(sheetGolem) === quietKey(g)) openGolem(allPanes(feed).find((p) => quietKey(p) === quietKey(g)) || g);
        return;
      }
      // A question with options only: the row has nothing to send until it is answered or put off.
      if (lead && !closedLead) return sayError(askKeyOf(lead), "Pick an option, or Not now.");
      const text = box.value.trim();
      if (!text && !attached.get(key)?.length) return sayError(key, "Write a message or attach a file first.");
      for (const control of form.querySelectorAll("button, textarea")) control.disabled = true;
      // Sending: the round Send spins until the message is in (its bubble's Queued, then Sent, takes over).
      form.querySelector(".chat-send")?.setAttribute("aria-busy", "true");
      try {
        // A command picked from the / list (or sent bare) is sealed as one, so golemd types it as is.
        const out = await postMessage(g, text, key, { command: !closedLead && Boolean(slash?.isCommand(text)), parent });
        await keepSent(out.said, attached.get(key));
        sentTo(g);
        clearAttached(key);
        drafts.delete(key);
        // In the chat the new bubble's own Queued, then Sent, is the note (2026-11-20); a paused fleet or an unconfirmed send still says so.
        if (closedLead) drafts.delete(askKeyOf(answering));
        // Held or unconfirmed says so first; otherwise words for a closed question say where they went.
        if (out.held || out.unconfirmed) toast(sentNote(out, g.label || g.name));
        else if (closedLead) toast(Thread.CLOSED_AS_MESSAGE);
        else if (!quiet) toast(sentNote(out, g.label || g.name));
        // Sent from the chat: down to the newest, where the new bubble lands, even from scrolled up (2026-11-21).
        // A thread's row stays open under its thread: emptied and ready, its new bubble drawn as the sheet draws again.
        if (parent) {
          box.value = "";
          box.style.height = "";
          for (const control of form.querySelectorAll("button, textarea")) control.disabled = false;
          form.querySelector(".chat-send")?.removeAttribute("aria-busy");
          // The sent files' chips go with them: the row is made again, empty (repliesForm keeps a row it already made).
          if (repliesOpen?.root === parent) repliesOpen.formMark = null;
          // The golem as the newest feed has it: the row may be older than the sheet.
          return openGolem(allPanes(feed).find((p) => p.workshopId === g.workshopId && p.golemId === g.golemId) || g);
        }
        if (quiet) chatToEnd();
        return openGolem(g);
      } catch (error) {
        forgetUploads(key, error);
        sayError(key, Thread.notSent(error.message));
      }
      form.querySelector(".chat-send")?.removeAttribute("aria-busy");
      for (const control of form.querySelectorAll("button, textarea")) control.disabled = false;
    } });
    let slash = null; // the / list on this box (public/slash-commands.js), when it has one
    const box = h("textarea", { rows: quiet ? "1" : "3", maxlength: String(MAX_SAY), "aria-label": `Message ${g.label || g.name}`, placeholder: `Message ${g.label || g.name}` });
    const offline = gone(g);
    const foot = offline ? "Workshop offline" : g.online === false ? "Desktop not connected. A message waits and goes when it is back." : null;
    // Options only: the box waits, so no plain message slips past the question.
    const pickOnly = Boolean(lead && !answering);
    // The row's words and files may be going with an answer: nothing else is sent or typed until it lands.
    const holding = Boolean(quiet) && answerGoing(g);
    if (offline || pickOnly || holding) box.disabled = true;
    // One question of a several-question menu takes no files: they go with a reply.
    const takesFiles = !offline && !g.namesOnly && !pickOnly && !holding && !Number.isInteger(answering?.part);
    if (quiet) {
      // A chat's composer: + to attach, the words, a round Send; picked files show above the row.
      const attach = takesFiles ? attachBar(key, { plus: true }) : null;
      form.classList.add("chat-form");
      // Words typed in the row survive a redraw of the sheet (a card's Send, a need settled elsewhere, a failed send).
      box.value = drafts.get(key)?.text || "";
      box.addEventListener("input", () => drafts.set(key, { option: null, text: box.value }));
      if (answering) {
        box.placeholder = boxPlaceholder(answering);
        box.setAttribute("aria-label", `Reply to ${answering.question}`);
      } else if (pickOnly) box.placeholder = "Pick an option above, or Not now";
      else if (parent) (box.placeholder = "Reply in thread"), box.setAttribute("aria-label", "Reply in thread");
      if (holding) box.placeholder = "Sending your answer";
      box.dataset.draft = key;
      // A mic only where the phone can turn speech into text (the hub's Whisper or its own); the words land in the box, never sent.
      const mic = !offline && !pickOnly && !holding ? micFor() : null;
      form.append(...[errorSlot(key, lead && askKeyOf(lead)), attach?.bar, h("div", { class: "chat-composer" }, [attach?.button, box, mic?.button(key, { h }), h("button", { type: "submit", class: "primary chat-send", "data-tour": "chat-send", disabled: offline || pickOnly || holding, "aria-label": answering ? "Send answer" : "Send" }, "➤")].filter(Boolean)), foot ? h("span", { class: "item-foot" }, foot) : null].filter(Boolean));
      // As tall as its words up to the CSS cap of five lines, then it scrolls.
      const grow = () => {
        box.style.height = "auto";
        // scrollHeight leaves out the border a border-box height includes: without it two lines show a scrollbar.
        box.style.height = `${box.scrollHeight + box.offsetHeight - box.clientHeight}px`;
      };
      box.addEventListener("input", grow);
      // A draft put back by a redraw is sized once the row is on screen.
      if (box.value) requestAnimationFrame(grow);
    } else form.append(...[box, takesFiles ? attachBar(key) : null, errorSlot(key)].filter(Boolean), h("div", { class: "answer-foot" }, [h("span", { class: "item-foot" }, foot ? foot : g.namesOnly ? "Arrives as a message from you; its workspace takes attachments only at the desktop" : "Arrives as a message from you"), h("button", { type: "submit", class: "primary small", "data-tour": "chat-send", disabled: offline }, "Send")]));
    // / lists the golem's own slash commands (its sealed commands record), over the chat's row or under the sheet's box; a picked one runs as a command, not a message.
    // A thread takes words only: golemd turns a command down there.
    if (!offline && !g.namesOnly && !answering && !pickOnly && !parent && sealed && typeof SlashCommands !== "undefined") slash = SlashCommands.attach(box, { load: () => commandsOf(g), place: quiet ? form.querySelector(".chat-composer") : box.nextSibling });
    // The chat ends at its message row: the feed shows what was sent, so no thread under it. Over the row: the leading question, else the bar for put-off ones and any need it cannot answer.
    if (quiet) {
      // A thread's row stands alone: the Later list and the needs belong to the chat behind it.
      if (parent) return [form];
      if (lead) return [askFirstCard(lead, g, { count: split.lead.length, queue: [...split.lead, ...split.waited], form, rowKey: key }), laterBar(g), form].filter(Boolean);
      const waits = split?.waited.length ? waitsBar(split.waited, g) : null;
      const later = laterBar(g);
      // An answered one shows only while its answer still waits for the desktop.
      const shown = (split?.rest || []).filter((a) => !a.answeredAt || unsentOf(a)?.state === "queued");
      return [waits || later || shown.length ? h("div", { class: "chat-needs", role: "region", "aria-label": "Needs you" }, [waits, later, ...shown.map((a) => chatNeed(a, g))].filter(Boolean)) : null, form].filter(Boolean);
    }
    return [h("h3", {}, "Message"), form, h("div", { id: "sheet-said" }, saidList(g, said, { focus: sheetFocus }))];
  }

  // Each workshop's sealed commands record, fetched at most once a minute: a / in any of its golems' boxes reads it.
  const commandRecords = new Map(); // workshopId -> { at, got }
  /** A golem's slash commands for the / list (public/slash-commands.js), opened here; [] for none, a plaintext workshop or no key. */
  async function commandsOf(g) {
    let record = commandRecords.get(g.workshopId);
    if (!record || Date.now() - record.at > 60e3) {
      record = { at: Date.now(), got: api("GET", `/api/commands/${encodeURIComponent(g.workshopId)}`).catch(() => null) };
      commandRecords.set(g.workshopId, record);
    }
    return sealed.commands(feed?.accountId, g.workshopId, g.golemId, await record.got);
  }

  // ---------- the Orchestrator chat (public/quiet-chat.js) ----------

  // The open chat's last opened feed and said list, so a summary change redraws its working line without fetching the feed.
  let quietShown = null; // { key, view, said }
  let quietAsked = 0;
  // The ask behind the newest chat and said list taken: a later answer from an earlier ask never replaces them.
  let quietViewAsk = 0;
  let quietSaidAsk = 0;
  // A chat change that may have been missed (an event, time away, a failed fetch) stays wanted until a fetch begun after it answers (G-340).
  let quietWanted = 0;
  let quietGot = 0;
  const quietMissed = () => void quietWanted++;
  const quietStale = () => quietGot < quietWanted;
  // Per workshop, when the record behind the last chat fetch came: a poll naming a newer one for the open sheet counts as missed, whatever the live stream said.
  const quietFetchedAt = new Map();
  const quietPolled = (workshops) => {
    const w = (workshops || []).find((x) => x.id === sheetGolem?.workshopId);
    if (w && quietFetchedAt.has(w.id) && (w.quietAt ?? null) !== quietFetchedAt.get(w.id)) quietMissed();
  };
  const quietKey = (g) => `${g.workshopId}/${g.golemId}`;
  const askKeyOf = (ask) => `${ask.workshopId}:${ask.id}`;
  // A message sent from the open chat lands at the newest, even from scrolled up (2026-11-21); an answer to the Orchestrator's question leaves it where it was (G-110).
  const chatToEnd = () => document.getElementById("sheet-quiet")?.chatKeeper?.pin();
  // The Orchestrator's question first (G-110), by ask key: put off here with Not now (until the feed says so too), reopened from the bar, answered here (until golemd closes it), and landed on when the app opened.
  const heldAsks = new Set();
  const reopenedAsks = new Set();
  const answeredAsks = new Map(); // ask key -> when this phone answered it
  const seenReopened = new Set(); // "<ask key>@<at>" of feed.reopened already applied
  const inFlight = new Set(); // ask keys whose answer is still going: their chat's message row waits
  const answerGoing = (g) => chatAsks(g).some((a) => [...inFlight].some((key) => key.replace(/~d$/, "") === askKeyOf(a)));
  const landedAsks = new Set();
  /** The chat's asks (public/ask-first.js): lead blocks the chat, oldest first; waited sit in the bar; rest show as today, one answered here as answered. */
  const askSplit = (asks, { first = null } = {}) => AskFirst.split(asks.map((a) => (answeredAsks.has(askKeyOf(a)) && !a.answeredAt ? { ...a, answeredAt: answeredAsks.get(askKeyOf(a)) } : a)), { canAnswer, keyOf: askKeyOf, held: heldAsks, reopened: reopenedAsks, first });
  /** The Orchestrator's chat holds the operator's question queue: its own asks, and every golem's question in its workshop (on its first overlord's chat). */
  function chatAsks(g) {
    // A gw ask set aside (Later) waits on the Later list, not in the queue.
    const own = asksOf(g).filter((a) => !a.parkedAs);
    if (g.type !== "overlord") return own;
    const lead = feed?.workshops?.find((w) => w.id === g.workshopId)?.golems.find((x) => x.type === "overlord");
    if (lead?.id !== g.golemId) return own;
    const lords = new Set(feed.workshops.find((w) => w.id === g.workshopId).golems.filter((x) => x.type === "overlord").map((x) => x.id));
    return [...own, ...(feed?.asks || []).filter((a) => a.workshopId === g.workshopId && !lords.has(a.golemId) && !a.parkedAs && Needs.queued(a))];
  }
  /** The chat's questions in the queue's order (public/ask-first.js queue), as golemd orders Chat's. */
  const chatQueue = (g) => AskFirst.queue(chatAsks(g), { workspaces: queueSpaces(g.workshopId) });
  // The question each chat led with, so one the operator is mid-answer on keeps the card (a pick, a tick, or words in the row).
  const ledWith = new Map();
  const midAnswer = (g) => {
    const key = ledWith.get(quietKey(g));
    const draft = key && drafts.get(key);
    return key && (Number.isInteger(draft?.option) || draft?.picks?.some((p) => p?.length) || drafts.get(`message:${g.workshopId}/${g.golemId}`)?.text?.trim()) ? key : null;
  };
  /** An answer sent from this phone shows as answered before golemd says so (a sealed feed never does). */
  function markAnswered() {
    // Not delivered: that question is open again, with Retry on it and the words back.
    for (const u of feed?.unsent || []) {
      if (u.state !== "failed" || !u.askId) continue;
      const key = unsentKey(u);
      answeredAsks.delete(key);
      if (heldDrafts.has(key) && !drafts.has(key)) drafts.set(key, heldDrafts.get(key));
      heldDrafts.delete(key);
    }
    // An answer golemd never confirmed that did not land (refused late, or the desktop restarted): open again, saying why.
    Reopened.apply(feed?.reopened, { keyOf: unsentKey, seen: seenReopened, marks: answeredAsks, held: heldDrafts, drafts, errors: sendErrors });
    for (const a of feed?.asks || []) {
      const held = unsentOf(a);
      // Still waiting: answered, on every phone.
      if (held?.state === "failed") a.answeredAt = null;
      else if (held) a.answeredAt ||= answeredAsks.get(askKeyOf(a)) || feed.now;
      else if (answeredAsks.has(askKeyOf(a))) a.answeredAt ||= answeredAsks.get(askKeyOf(a));
    }
  }
  /** Marks for asks no longer in the feed go, so one asked again word for word leads again. */
  function pruneAskMarks() {
    const live = new Set((feed?.asks || []).map(askKeyOf));
    // A queue item of a several-question menu is keyed "<ask>~<n>": it lives while its ask does.
    for (const marks of [heldAsks, reopenedAsks, answeredAsks, heldDrafts]) for (const key of [...marks.keys()]) if (!live.has(key.replace(/~\d$/, ""))) marks.delete(key);
    // Show all's open marks: the feed's asks and every workshop's Later list.
    for (const w of feed?.workshops || []) for (const item of w.parked || []) live.add(`later:${w.id}:${item.id}`);
    AskContext.prune(live);
  }
  // The chat's needs as drawn, so a refresh that changes them draws the sheet again.
  const needsMark = (g) => chatAsks(g).map((a) => `${a.id}:${(a.heldParts || []).join(".")}:${a.answeredAt || ""}:${a.waitedAt || ""}:${answeredAsks.has(askKeyOf(a))}:${gone(a)}:${Boolean(a.stale)}:${unsentOf(a)?.state || ""}`).join("|") + `#${golemOf(g.workshopId, g.golemId)?.needsYou || ""}#${answerGoing(g)}#${(feed?.workshops?.find((w) => w.id === g.workshopId)?.parked || []).map((p) => p.id).join(",")}`;

  /** The Orchestrator's Quiet feed opened for its sheet, or null: not the overlord, names only, a plaintext workshop (it never sends one), none or an empty one, or no key. */
  async function loadQuiet(g) {
    if (g.type !== "overlord" || g.namesOnly || !sealed || typeof QuietChat === "undefined") return null;
    const mark = quietWanted;
    const got = await api("GET", `/api/quiet/${encodeURIComponent(g.workshopId)}`).catch(() => null);
    if (got) (quietGot = Math.max(quietGot, mark)), quietFetchedAt.set(g.workshopId, got.at ?? null);
    else quietWanted = Math.max(quietWanted, quietGot + 1);
    const view = await sealed.quiet(feed?.accountId, g.workshopId, got);
    return view && view.golemId === g.golemId ? view : null;
  }

  // Its own renderer: an image in a reply is drawn as its alt text, so no request ever leaves for it.
  let chatMarkdown = null;
  function chatRenderer() {
    const md = markdownit({ html: false, linkify: true });
    md.renderer.rules.image = (tokens, i) => `<span class="note">[${md.utils.escapeHtml(tokens[i].content || "image")}]</span>`;
    return md;
  }

  /** A bubble's Markdown as the Artifacts viewer renders it (no raw HTML, sanitized), links opening outside, images as their alt text. */
  function bubbleText(text) {
    const node = h("div", { class: "markdown bubble-text" });
    if (typeof markdownit === "undefined" || typeof DOMPurify === "undefined") return (node.textContent = text), node;
    chatMarkdown ||= chatRenderer();
    node.innerHTML = DOMPurify.sanitize(chatMarkdown.render(text), { FORBID_TAGS: ["img"] });
    for (const link of node.querySelectorAll("a[href]")) Object.assign(link, { target: "_blank", rel: "noopener noreferrer" });
    return ArtifactAccounts.mark(node);
  }


  const BUBBLE_STATE = { sent: "✓ Sent", queued: "Queued", unconfirmed: "Sent, not confirmed", failed: "Not sent" };

  /** One bubble: his on the right with its state, the Orchestrator's replies and raised notes on the left; a push's message (data-said) lands on its reply, or on the message while none came. */
  // Play with the workshop's ElevenLabs voice, where its feed says it has a key; made here once the sealed feed is open.
  let player = null;
  const voicePlayer = () =>
    (player ||= VoicePlay.create({
      piece: async (workshopId, seq, from) => sealed.speech(feed?.accountId, workshopId, String(seq), await api("GET", `/api/speech/${encodeURIComponent(workshopId)}/${seq}/${from}`), from),
      root: () => document,
    }));
  const playControls = (workshopId, seq, name) =>
    h("div", { class: "read-row", "data-play": `${workshopId}:${seq}` }, [
      h("button", { type: "button", class: "small read", "aria-label": `Play or stop ${name}'s reply`, onclick: () => (stopReading(), voicePlayer().play(workshopId, seq)) }, "▶ Play"),
      h("span", { class: "note play-error", role: "status" }),
    ]);

  /** A machine event: a gray line across the chat, from neither side; its icon by state (a spinner while it runs). */
  const noticeNode = (b) =>
    h("div", { class: "chat-notice", "data-state": b.state, "data-event": b.event }, [h("span", { class: "chat-notice-icon", "aria-hidden": "true" }), h("span", { class: "chat-notice-label" }, b.label), h("time", { datetime: b.at }, clockTime(b.at))]);

  const ASK_STATE = { open: "Waiting for your answer", answered: "Answered", dismissed: "Not answered", aside: "Set aside as {label}", later: "Answered later ({label})" };

  /** A question asked of him, as the desktop's Chat draws it: its options (the recommended one marked), then the pick and notes, or Waiting while open. onReply opens the card's thread, when it has one. */
  function askNode(b, name = "the golem", onReply = null) {
    const stateWords = (ASK_STATE[b.state] || "").replace("{label}", b.label || "");
    return h("div", { class: "bubble ask", "data-state": b.state, "data-seq": Number.isInteger(b.seq) ? String(b.seq) : null }, [
      h("div", { class: "chat-ask-head" }, [h("span", { class: "chat-ask-tag" }, "Question"), h("span", { class: "chat-ask-state", "data-state": b.state }, stateWords), h("time", { datetime: b.at }, clockTime(b.at))]),
      readControls(`asked:${b.id || b.at}`, Speech.asked(b.questions), name, "question"),
      ...b.questions.map((q) => {
        const options = Array.isArray(q.options) ? q.options : [];
        const answer = String(q.answer ?? "");
        const chosen = new Set(answer.split(/,\s*/).filter(Boolean));
        const picked = (label) => chosen.has(label) || answer === label;
        const other = answer && !options.some((o) => picked(o.label)) ? answer : null;
        return h("div", { class: "chat-ask-question" }, [
          q.header ? h("div", { class: "chat-ask-header" }, q.header) : null,
          bubbleText(String(q.question ?? "")),
          h("ul", { class: "chat-ask-options" }, options.map((o) =>
            h("li", { class: `chat-ask-option${picked(o.label) ? " picked" : ""}${o.recommended ? " recommended" : ""}` }, [
              h("span", { class: "chat-ask-mark", "aria-hidden": "true" }, picked(o.label) ? "✓" : ""),
              h("span", { class: "chat-ask-label" }, [picked(o.label) ? h("span", { class: "sr-only" }, "Picked: ") : null, String(o.label).replace(/\s*\(Recommended\)\s*/i, " ").trim()]),
              o.recommended ? h("span", { class: "chat-ask-recommended" }, "Recommended") : null,
              o.description ? h("span", { class: "chat-ask-description" }, linked(o.description)) : null,
            ]))),
          other ? h("div", { class: "chat-ask-answer" }, [h("b", {}, "Your answer:"), " ", ...linked(other)]) : null,
          q.notes ? h("div", { class: "chat-ask-notes" }, [h("b", {}, "Your notes:"), " ", ...linked(q.notes)]) : null,
        ]);
      }),
      onReply && b.replies ? repliesRow(b, onReply) : null,
    ]);
  }

  const tookWords = (ms) => {
    const s = Math.round(ms / 1000);
    return s < 60 ? `${s}s` : `${Math.floor(s / 60)}m ${s % 60}s`;
  };

  /** A new install's first threads: golemd sends the newest answer with the summary, drawn under the operator's message, whole in the thread. */
  const latestAnswer = (b, name) => h("div", { class: "bubble-latest" }, [h("div", { class: "bubble-latest-who" }, name), bubbleText(b.replies.latest.text)]);

  /** Under a thread's first message: how many replies, the newest one's time, a dot for the Overlord's unseen ones, and a question or turn waiting there; a tap opens the thread. */
  function repliesRow(b, onReply) {
    const r = b.replies;
    const words = ChatThreads.count(r.count);
    return h("button", { type: "button", class: "bubble-replies", "data-unread": r.unread > 0 ? "1" : null, "aria-label": `${words}${r.unread > 0 ? `, ${r.unread} new` : ""}. Open the thread`, onclick: () => onReply(b.seq) }, [
      r.unread > 0 ? h("span", { class: "bubble-unread", "aria-hidden": "true" }) : null,
      h("span", { class: "bubble-replies-count" }, words),
      r.asking ? h("span", { class: "bubble-replies-flag" }, "Question waiting") : r.working ? h("span", { class: "bubble-replies-flag" }, "Working") : null,
      r.lastAt ? h("time", { datetime: r.lastAt }, `last ${clockTime(r.lastAt)}`) : null,
    ]);
  }

  /** 👍 on one of the Overlord's messages: pressed once golemd marks it acked or this phone sent one. */
  function ackButton(b, onAck) {
    const pressed = Boolean(b.acked || onAck.sent(b.seq));
    return h("button", { type: "button", class: "bubble-ack", "aria-pressed": pressed ? "true" : "false", disabled: pressed, "aria-label": pressed ? "You gave this a thumbs-up" : "Thumbs-up: you saw this, no answer needed", onclick: (event) => onAck(b.seq, event.currentTarget) }, "👍");
  }

  /** A golem's chat's thumbs-up: sends one, and says which this phone already sent. */
  function acker(g) {
    const send = (seq, button) => sendAck(g, seq, button);
    send.sent = (seq) => acksSent.has(`${g.workshopId}/${seq}`);
    return send;
  }

  /** A thumbs-up on the Overlord's message seq: "Acknowledged" sealed with ack and its thread, so golemd files it there as needing no answer; golemd types nothing for a second one. */
  async function sendAck(g, seq, button) {
    const id = `${g.workshopId}/${seq}`;
    if (acksSent.has(id)) return;
    acksSent.add(id);
    const pressed = (on) => button && ((button.disabled = on), button.setAttribute("aria-pressed", on ? "true" : "false"));
    pressed(true);
    const parent = ChatThreads.rootOf(quietShown?.view, seq);
    try {
      await withFaceId(async () => {
        const acts = await sealerFor(g.workshopId);
        if (!acts) throw new Error("This computer isn't approved yet.");
        return api("POST", `/api/golems/${encodeURIComponent(g.workshopId)}/${encodeURIComponent(g.golemId)}/message`, sealedBody(acts, g.workshopId, "message", { golemId: g.golemId, text: ChatThreads.ACK_WORDS, parent, ack: seq }, `ack:${id}`, []));
      });
    } catch (error) {
      acksSent.delete(id);
      pressed(false);
      toast(`Thumbs-up not sent. ${error.message}`, true);
    }
  }

  /** onReply(seq): opens a message's thread; null inside a thread, or for a golemd that keeps none. onAck: acker(g), the same. onUnread(seq): Mark unread, in a thread only. */
  function bubbleNode(b, name, replied = new Set(), voiceFrom = null, onReply = null, onAck = null, onUnread = null) {
    if (b.kind === "notice") return noticeNode(b);
    if (b.kind === "ask") return askNode(b, name, onReply);
    const meta = [h("time", { datetime: b.at }, clockTime(b.at))];
    if (b.side === "me") {
      if (b.from === "desktop") meta.unshift(h("span", {}, "Desktop"));
      meta.push(h("span", { class: "bubble-state", "data-state": b.state }, BUBBLE_STATE[b.state] || b.state));
    } else if (b.took) meta.push(h("span", { class: "bubble-took" }, tookWords(b.took)));
    // The Overlord's settled messages take a thumbs-up: one Acknowledged in its thread, then it stays pressed.
    if (onAck && b.side === "them" && Number.isInteger(b.seq) && (b.kind === "orchestrator" || b.kind === "note")) meta.unshift(ackButton(b, onAck));
    const output = b.kind === "output";
    // Any settled message but a command or its output starts a thread.
    const threads = Boolean(onReply) && Number.isInteger(b.seq) && !output && !b.command && b.state !== "queued" && b.state !== "failed";
    if (threads) meta.unshift(h("button", { type: "button", class: "bubble-reply", "aria-label": "Reply in thread", onclick: () => onReply(b.seq) }, "Reply"));
    // In a thread, a settled message can be marked unread: the thread shows its dot again until it is opened.
    if (onUnread && Number.isInteger(b.seq) && !output && !b.command && b.state !== "queued" && b.state !== "failed") meta.unshift(h("button", { type: "button", class: "bubble-mark-unread", "aria-label": "Mark unread: the thread shows as unread until you open it again", onclick: (e) => ((e.currentTarget.disabled = true), onUnread(b.seq, e.currentTarget)) }, "Mark unread"));
    const target = b.replyTo || (b.said?.id && !replied.has(b.said.id) ? b.said.id : null);
    return h("div", { class: `bubble ${b.side}${b.kind === "note" ? " note" : output ? " output" : b.command ? " command" : ""}${b.first ? " first" : ""}${b.last ? " last" : ""}`, "data-state": b.state || null, "data-said": target, "data-seq": Number.isInteger(b.seq) ? String(b.seq) : null }, [
      h("span", { class: "sr-only" }, b.side === "me" ? "You:" : output ? "Command output:" : `${name}:`),
      // Reply at the top as well as by the time, so a long message needs no scroll to reach one.
      threads ? h("button", { type: "button", class: "bubble-reply-top", "aria-label": "Reply in thread", onclick: () => onReply(b.seq) }, "Reply") : null,
      b.kind === "note" ? h("div", { class: "bubble-tag" }, `Note from ${name}`) : null,
      b.answer ? h("div", { class: "bubble-tag" }, "Your answer") : null,
      // A photo this phone kept shows as its thumbnail; a file sent from another device, by name.
      b.files ? h("div", { class: "bubble-files" }, sentFiles({ id: b.said?.id ?? "feed", files: b.files })) : null,
      !b.text.trim() ? null : output ? h("pre", { class: "chat-output" }, b.text) : b.command ? h("code", { class: "chat-command" }, b.text) : bubbleText(b.text),
      // A command's printed text has no Listen row.
      output ? null : b.side !== "them" ? null : voiceFrom && b.seq ? playControls(voiceFrom, b.seq, name) : readControls(`chat:${b.at}|${b.text.length}`, b.text, name),
      h("div", { class: "bubble-meta" }, meta),
      threads && typeof b.replies?.latest?.text === "string" ? latestAnswer(b, name) : null,
      threads && b.replies ? repliesRow(b, onReply) : null,
      b.side === "me" && b.state === "queued" && b.said?.delivery === "queued" ? h("div", { class: "bubble-held" }, QUEUED_NOTE) : null,
      b.state === "failed" ? h("div", { class: "bubble-held failed" }, [h("span", {}, failedNote(b.said.error)), h("div", { class: "send-actions" }, saidActions(b.said))]) : null,
    ]);
  }

  /** The feed as a conversation, then messages sent from here still queued, then a typing dots bubble while it works; kept at the bottom unless scrolled up (QuietChat.keeper). fetched: the feed was just loaded, so a chat opened again is placed now (placeOpened). */
  function drawQuiet(panel, g, view, said, { fetched = false } = {}) {
    quietShown = { key: quietKey(g), view, said };
    landSoon();
    const keep = QuietChat.keeper(panel);
    // The open thread over the chat draws from the same feed, and the Threads button and list with it; a thread it marks read reads so at once.
    view = drawReplies(g, view, said);
    quietShown.view = view;
    paintThreadsToggle(view, g);
    drawThreadsList(g, view);
    const paired = QuietChat.pair(said, view.entries);
    const { sent } = paired;
    // No thread under the chat: its gw reply answers and never-confirmed messages show in it. A Chat thread's own messages stay in that thread.
    const shown = ChatThreads.main(view, paired.waiting, [...paired.stray, ...QuietChat.replies(said, view.entries)]);
    const { waiting, extra } = shown;
    const onReply = ChatThreads.threaded(view) ? (seq) => openReplies(g, seq) : null;
    const onAck = onReply ? acker(g) : null;
    // Nothing new: left as it is, so a selection or a scroll position survives a poll.
    const voiceFrom = view.voice && typeof VoicePlay !== "undefined" ? g.workshopId : null;
    const drawn = JSON.stringify([new Date().toDateString(), g.state, voiceFrom, Boolean(onReply), shown.entries, waiting, [...sent].map(([seq, s]) => [seq, s.id]), extra.map((e) => [e.at, e.replyTo || e.said?.id, e.text, e.said?.delivery]), view.entries.filter((e) => e.kind === "notice").map((e) => QuietChat.notice(e).label)]);
    const opening = Boolean(keep.opening && fetched);
    if (panel.quietDrawn === drawn && !opening) return;
    panel.quietDrawn = drawn;
    const name = g.label || g.name;
    const items = QuietChat.conversation(shown.entries, waiting, { dayOf: dayHeading, sent, extra });
    const replied = new Set(items.map((i) => i.replyTo).filter(Boolean));
    // Each row keyed by what it draws, so a redraw builds only the rows that changed.
    const rows = items.map((item) => (item.day
      ? { key: `day|${item.day}`, make: () => h("div", { class: "chat-day" }, h("span", {}, item.day)) }
      : { key: JSON.stringify({ ...item, said: item.said?.id, delivery: item.said?.delivery, error: item.said?.error, replied: replied.has(item.said?.id), voiceFrom, threads: Boolean(onReply), ackSent: Boolean(onAck?.sent(item.seq)) }), at: item.at, side: item.side, make: () => bubbleNode(item, name, replied, voiceFrom, onReply, onAck) }));
    if (!items.length) rows.push({ key: `empty|${name}`, make: () => h("p", { class: "chat-empty" }, `Nothing between you and ${name} yet.`) });
    if (g.working ?? g.state === "working") rows.push({ key: `typing|${name}`, make: () => h("div", { class: "bubble them first last typing", role: "status", "aria-label": `${name} is working` }, [h("span"), h("span"), h("span")]) });
    // The panel is not live (a redraw would read every bubble again): the newest reply is announced on its own.
    const newest = items.filter((i) => i.side === "them").at(-1);
    const heard = newest && `${newest.at}|${newest.text.length}`;
    const fresh = panel.quietAnnounced !== undefined && heard && heard !== panel.quietAnnounced;
    if (fresh) document.getElementById("sheet-quiet-news")?.replaceChildren(`${name}: ${newest.text.slice(0, 300)}`);
    panel.quietAnnounced = heard || null;
    const top = panel.scrollTop;
    panel.querySelector(":scope > .chat-new")?.remove();
    // Rebuilding every row reset the place and loaded each photo again, which pushed the view up (2026-11-21): unchanged rows stay.
    const old = [...panel.children];
    const kept = QuietChat.sameStart(old.map((node) => node.dataset.row), rows.map((r) => r.key));
    for (const node of old.slice(kept)) node.remove();
    panel.append(...rows.slice(kept).map((r) => {
      const node = r.make();
      node.dataset.row = r.key;
      if (r.at) Object.assign(node.dataset, { at: r.at, side: r.side });
      return node;
    }));
    keep.watch();
    player?.paint();
    keep.onEnd ||= () => {
      panel.quietUnseen = false;
      panel.querySelector(":scope > .chat-new")?.remove();
    };
    keep.onScroll ||= () => chatScrolled(panel);
    if (opening) return placeOpened(panel, keep);
    if (keep.pinned) {
      keep.follow();
      panel.quietUnseen = false;
      return markChatSeen(panel);
    }
    // Scrolled up: a redraw above the view (a new day's headings) goes back to where he was; a new bubble shows the pill.
    if (panel.scrollTop !== top) panel.scrollTop = top;
    panel.quietUnseen ||= Boolean(fresh);
    if (panel.quietUnseen) panel.append(newPill(panel));
  }

  /** Opens message seq's thread full screen over its chat: the first message, its replies, and a row that replies there. */
  function openReplies(g, seq) {
    const shownNow = quietShown?.key === quietKey(g) ? quietShown : null;
    const root = ChatThreads.rootOf(shownNow?.view, seq);
    if (repliesOpen?.key === quietKey(g) && repliesOpen.root === root) return;
    closeReplies({ focus: false });
    // Not live: a redraw would read the whole thread again; the newest reply is announced on its own.
    const panel = h("div", { class: "chat replies-feed", role: "log", "aria-live": "off", "aria-label": "Thread" });
    const news = h("div", { class: "sr-only", "aria-live": "polite" });
    const title = h("h2", { id: "replies-title" }, "Thread");
    const back = h("button", { type: "button", class: "replies-back", "aria-label": "Back to the chat", onclick: () => closeReplies() }, "‹ Chat");
    const node = h("div", { class: "replies-view", role: "dialog", "aria-modal": "true", "aria-labelledby": "replies-title" }, [h("div", { class: "replies-head" }, [back, title]), panel, news]);
    node.addEventListener("keydown", (e) => {
      if (e.key === "Escape") (e.preventDefault(), closeReplies());
    });
    repliesOpen = { key: quietKey(g), root, node, panel, news, title, form: null, formMark: null, heard: null, askedSeen: 0 };
    sheet.append(node);
    // The chat behind it is out of reach while it is open.
    const body = sheet.querySelector(":scope > .sheet-body");
    if (body) body.inert = true;
    repliesForm(g, shownNow?.said || []);
    if (shownNow) {
      const view = drawReplies(g, shownNow.view, shownNow.said);
      if (view !== shownNow.view) {
        shownNow.view = view;
        paintThreadsToggle(view, g);
        drawThreadsList(g, view);
      }
    }
    back.focus({ preventScroll: true });
  }

  /** The thread's row: made again only when what it depends on changes (the workshop offline, an answer going), else kept with its words and focus. */
  function repliesForm(g, said) {
    const open = repliesOpen;
    const mark = JSON.stringify([gone(g), g.online === false, answerGoing(g), Boolean(g.namesOnly)]);
    if (open.form && open.formMark === mark) return;
    const [form] = messageForm(g, said, { quiet: true, parent: open.root });
    if (open.form) open.form.replaceWith(form);
    else open.node.append(form);
    Object.assign(open, { form, formMark: mark });
  }

  /** The open thread drawn from the chat's newest feed and said list; returns the feed with that thread read once it shows (readOpenThread), else the feed as given. */
  function drawReplies(g, view, said) {
    const open = repliesOpen;
    if (!open || open.key !== quietKey(g) || !view) return view;
    landSoon();
    repliesForm(g, said);
    const { waiting, sent, stray } = QuietChat.pair(said, view.entries);
    const thread = ChatThreads.of(view, open.root, waiting);
    // Sent from here, never confirmed: kept in its thread, as the main chat keeps its own.
    const extra = stray.filter((e) => e.said?.parent === open.root);
    const n = thread.summary?.count || 0;
    open.title.textContent = n ? `Thread · ${ChatThreads.count(n)}` : "Thread";
    const working = Boolean(thread.summary?.working);
    // Mark unread: only a golemd that takes quiet-unread says marksUnread (an older one drops it unanswered), and it marks only a thread with replies.
    const unreadable = Boolean(view.marksUnread) && n > 0;
    const drawn = JSON.stringify([new Date().toDateString(), view.voice, thread.entries, working, unreadable, thread.waiting.map((w) => [w.at, w.text, w.said?.id, w.said?.delivery]), extra.map((e) => [e.at, e.said?.id, e.said?.delivery]), [...sent].map(([seq, s]) => [seq, s.id])]);
    if (open.panel.dataset.drawn !== drawn) {
      open.panel.dataset.drawn = drawn;
      const name = g.label || g.name;
      const voiceFrom = view.voice && typeof VoicePlay !== "undefined" ? g.workshopId : null;
      // The first message at the top, full width and named, then a line with the reply count, then the replies (2026-12-01: it should be obvious what the thread is about).
      const head = thread.first ? QuietChat.conversation([thread.first], [], { dayOf: dayHeading, sent }).filter((item) => !item.day) : [];
      const items = QuietChat.conversation(thread.entries.slice(thread.first ? 1 : 0), thread.waiting, { dayOf: dayHeading, sent, extra });
      const bubble = (item) => bubbleNode(item, name, new Set(), voiceFrom, null, acker(g), unreadable ? (seq, button) => markUnread(g, seq, button) : null);
      const pinned = head.map((item) => {
        const node = bubble(item);
        node.classList.add("thread-root");
        return node;
      });
      const divider = h("div", { class: "thread-divider", role: "separator" }, h("span", {}, n ? ChatThreads.count(n) : "No replies yet"));
      const rows = thread.first ? [...pinned, divider, ...items.map((item) => (item.day ? h("div", { class: "chat-day" }, h("span", {}, item.day)) : bubble(item)))] : [h("p", { class: "chat-empty" }, "That message is no longer in the chat.")];
      if (working) rows.push(h("div", { class: "bubble them first last typing", role: "status", "aria-label": `${name} is working` }, [h("span"), h("span"), h("span")]));
      // A push's message landed here stays in view on a redraw until he scrolls back to the end.
      const atEnd = open.panel.scrollHeight - open.panel.scrollTop - open.panel.clientHeight < QuietChat.NEAR_END;
      open.panel.replaceChildren(...rows);
      if (!open.landed || atEnd) open.panel.scrollTop = open.panel.scrollHeight;
      player?.paint();
      const newest = items.filter((i) => i.side === "them").at(-1);
      const heard = newest ? `${newest.at}|${newest.text.length}` : null;
      if (open.heard !== null && heard && heard !== open.heard) open.news.replaceChildren(`${name}: ${newest.text.slice(0, 300)}`);
      open.heard = heard || "";
    }
    return readOpenThread(g, view, thread);
  }

  /** The open thread seen the moment it shows with the app in view, up to the newest reply it holds or sums up, so closing it at once still leaves it read. Returns the record to draw: that thread read in it while it shows, also while a refused mark waits SEEN_RETRY_MS to be asked again. */
  function readOpenThread(g, view, thread) {
    const open = repliesOpen;
    if (!thread.summary?.unread || open.markedUnread) return view;
    if (!open.node.isConnected || sheet.hidden || document.visibilityState !== "visible") return view;
    const read = ChatThreads.read(view, open.root);
    const seq = ChatThreads.newest(thread);
    if (seq <= (open.askedSeen || 0) || Date.now() - quietSeenFailedAt < SEEN_RETRY_MS) return read;
    open.askedSeen = seq;
    const mark = { parent: open.root, seq };
    postMark(g, view, "seen", mark, { ...mark, seen: true }).catch(() => {
      quietSeenFailedAt = Date.now();
      open.askedSeen = 0;
    });
    return read;
  }

  /** Posts a read mark (what: seen or unread): sealed for a golemd that archives, whose archives go by no plain one; an older golemd takes only the plain one. */
  function postMark(g, view, what, plain, move) {
    const post = (body) => api("POST", `/api/quiet/${encodeURIComponent(g.workshopId)}/${what}`, body);
    return view?.archives ? sealedMove(g, move).then(post) : post(plain);
  }

  /** Mark unread on a message in the open thread: golemd's read state, so the computer agrees; the thread closes, so no seen mark from this view spends it. */
  function markUnread(g, seq, button) {
    const open = repliesOpen;
    // Marked: no seen mark from this view, even if the record showing it unread lands first.
    if (open) open.markedUnread = true;
    postMark(g, quietShown?.view, "unread", { seq }, { unread: seq })
      .then(() => repliesOpen === open && closeReplies())
      .catch((err) => {
        if (open) open.markedUnread = false;
        if (button) button.disabled = false;
        toast(`Couldn't mark it unread: ${err.message}`, true);
      });
  }

  // The Threads list's order and filter, remembered on this phone (ChatThreads.viewPrefs).
  const threadsView = ChatThreads.viewPrefs(localStorage);
  const UNDO_MS = 8000;

  // This phone's archives and Undos golemd's record does not show yet, by chat (quietKey): ChatThreads.held's holds.
  const threadHolds = new Map();
  const HOLD_MS = 6000; // past golemd's answer, how long the record may take
  let archiveSends = Promise.resolve(); // one at a time, so an Undo lands after its archive
  const threadsOf = (g, view) => ChatThreads.held(view, threadHolds.get(quietKey(g)));

  /** The Threads list full screen over its chat: every thread with replies, latest message first unless the phone chose otherwise; one opens its thread (Slack's Threads). Archived opens the archived ones in its place. */
  function openThreadsList(g) {
    closeReplies({ focus: false });
    const list = h("div", { class: "chat threads-list", role: "list", "aria-label": "Threads" });
    const back = h("button", { type: "button", class: "replies-back", "aria-label": "Back to the chat", onclick: () => leaveThreads(g) }, "‹ Chat");
    const title = h("h2", { id: "threads-title" }, "Threads");
    const redraw = () => redrawThreads(g);
    const chooseSort = () => {
      threadsView.set({ sort: sort.value });
      redraw();
    };
    const sort = h("select", { class: "threads-sort", "aria-label": "Sort threads", onchange: chooseSort }, [
      h("option", { value: "latest" }, "Latest message"),
      h("option", { value: "started" }, "Newest thread"),
    ]);
    sort.value = threadsView.get().sort;
    const isUnreadOnly = () => threadsView.get().unreadOnly;
    const toggleUnreadOnly = () => {
      threadsView.set({ unreadOnly: !isUnreadOnly() });
      unreadOnly.setAttribute("aria-pressed", String(isUnreadOnly()));
      redraw();
    };
    const unreadOnly = h("button", { type: "button", class: "threads-pill threads-unread-only", "aria-pressed": String(isUnreadOnly()), onclick: toggleUnreadOnly }, "Unread only");
    const archiving = { label: "Archiving…", key: `archive-read:${g.workshopId}` };
    const allRead = h("button", { type: "button", class: "threads-pill", hidden: "", busy: archiving, onclick: () => askArchiveAllRead(g) }, "Archive all read");
    const toArchived = h("button", { type: "button", class: "threads-pill", hidden: "", onclick: () => showArchived(g, true) }, "Archived");
    const bar = h("div", { class: "threads-bar" }, [sort, unreadOnly, allRead, toArchived]);
    // What just happened, with Undo: in this dialog and before its rows, so a screen reader or a keyboard reaches it.
    const statusText = h("span", { role: "status" });
    const undo = h("button", { type: "button", class: "threads-pill", hidden: "", onclick: () => undoThreads() }, "Undo");
    const status = h("div", { class: "threads-status empty" }, [statusText, undo]);
    const node = h("div", { class: "replies-view threads-view", role: "dialog", "aria-modal": "true", "aria-labelledby": "threads-title" }, [h("div", { class: "replies-head" }, [back, title]), bar, status, list]);
    node.addEventListener("keydown", (e) => {
      if (e.key !== "Escape") return;
      e.preventDefault();
      e.stopPropagation(); // the page's own Escape closes the whole chat
      leaveThreads(g);
    });
    threadsOpen = { key: quietKey(g), node, list, back, title, bar, allRead, toArchived, status, statusText, undo, onUndo: null, statusTimer: null, archived: false, swipe: null };
    threadsOpen.swipe = RowSwipe.attach(list, {
      rowSelector: ".threads-row.can-archive",
      itemSelector: ".threads-item",
      onGo: (row) => archiveThread(g, Number(row.dataset.seq)),
      onEnd: redraw,
    });
    sheet.append(node);
    const body = sheet.querySelector(":scope > .sheet-body");
    if (body) body.inert = true;
    redraw();
    back.focus({ preventScroll: true });
  }

  /** Says what happened to a thread, in the open list, else in a toast; undo: what its Undo does. It stays while focus is on it. */
  function sayThreads(g, text, { error = false, undo = null } = {}) {
    const open = threadsOpen?.key === quietKey(g) ? threadsOpen : null;
    if (!open) return toast(text, error, undo && { label: "Undo", ms: UNDO_MS, run: undo });
    clearTimeout(open.statusTimer);
    open.statusText.textContent = text;
    open.status.className = error ? "threads-status error" : "threads-status";
    open.onUndo = undo;
    open.undo.hidden = !undo;
    const end = () => {
      if (document.activeElement === open.undo) open.statusTimer = setTimeout(end, 1000);
      else clearThreadsStatus(open);
    };
    open.statusTimer = setTimeout(end, UNDO_MS);
  }

  /** The status line emptied, its Undo gone. */
  function clearThreadsStatus(open) {
    clearTimeout(open.statusTimer);
    open.onUndo = null;
    open.statusText.textContent = "";
    open.undo.hidden = true;
    open.status.className = "threads-status empty";
  }

  function undoThreads() {
    const open = threadsOpen;
    open.onUndo?.();
    clearThreadsStatus(open);
  }

  /** The open list drawn again from the chat's newest record. */
  function redrawThreads(g) {
    if (quietShown?.key !== quietKey(g)) return; // a late answer for a chat left since: its next record draws it
    paintThreadsToggle(quietShown.view, g);
    drawThreadsList(g, quietShown.view);
  }

  /** The Archived view, or back to the list. */
  function showArchived(g, archived) {
    const open = threadsOpen;
    if (!open) return;
    open.archived = archived;
    open.title.textContent = archived ? "Archived" : "Threads";
    open.list.setAttribute("aria-label", open.title.textContent);
    open.back.textContent = archived ? "‹ Threads" : "‹ Chat";
    open.back.setAttribute("aria-label", archived ? "Back to Threads" : "Back to the chat");
    open.bar.hidden = archived;
    redrawThreads(g);
    open.list.scrollTop = 0;
    open.back.focus({ preventScroll: true });
  }

  const leaveThreads = (g) => (threadsOpen?.archived ? showArchived(g, false) : closeThreadsList());

  /** One thread's row: its title (else who wrote its first message and its words), the newest reply, the count and time, its mark and that mark's word; Archive behind it, or Move back in the Archived view. */
  function threadRow(g, t, { archives, archived }) {
    const name = g.label || g.name;
    const who = (line) => (line.kind === "you" ? "You" : name);
    const last = t.last && t.last.seq !== t.seq ? t.last : null;
    const state = ChatThreads.stateOf(t);
    const badge = () => h("span", { class: "thread-mark", "aria-hidden": "true" }, state === "ask" ? "?" : null);
    const word = { ask: "Question waiting", new: "New replies" }[state];
    const item = h("button", { type: "button", class: "threads-item", "data-state": state, onclick: () => openReplies(g, t.seq) }, [
      // A title golemd had a cheap model write heads the row; a thread with none yet shows its first message.
      t.title
        ? h("span", { class: "threads-first threads-name" }, [badge(), h("span", { class: "threads-text" }, t.title)])
        : h("span", { class: "threads-first" }, [badge(), h("span", { class: "threads-who" }, who(t.first)), h("span", { class: "threads-text" }, t.first.text)]),
      last ? h("span", { class: "threads-last" }, [h("span", { class: "threads-who" }, `${who(last)}:`), h("span", { class: "threads-text" }, last.text)]) : null,
      h("span", { class: "threads-meta" }, [
        h("span", { class: "threads-count" }, ChatThreads.count(t.count)),
        t.lastAt ? h("time", { datetime: t.lastAt }, dayTime(t.lastAt)) : null,
        word ? h("span", { class: "thread-word" }, word) : null,
      ]),
    ]);
    const listRow = (className, button = null) => h("div", { class: className, role: "listitem", "data-seq": String(t.seq) }, [item, button]);
    if (archived) return listRow("threads-row put-away", moveBackButton(g, t));
    if (archives) return listRow("threads-row can-archive", archiveButton(g, t));
    return listRow("threads-row");
  }

  function archiveButton(g, t) {
    const label = `Archive: ${t.title || t.first.text}`;
    return h("button", { type: "button", class: "threads-move", "aria-label": label, onclick: () => archiveThread(g, t.seq) }, "Archive");
  }

  function moveBackButton(g, t) {
    const label = `Move back to Threads: ${t.title || t.first.text}`;
    return h("button", { type: "button", class: "threads-move", "aria-label": label, onclick: () => bringBack(g, [t.seq], "Back in Threads.") }, "Move back");
  }

  /** Everything a row shows, as one string: the same key, the same row. */
  const threadRowKey = (t, { archives, archived, today }) => JSON.stringify([archived, archives, today, t.seq, t.count, t.unread > 0, t.lastAt, t.asking, t.title, t.first.text, t.last?.text]);

  /** The open view's rows, in the order and filter chosen. A row that did not change is kept, with its focus and a swipe left open; while a finger moves one, nothing is drawn until it lets go. */
  function drawThreadsList(g, raw) {
    const open = threadsOpen;
    if (!open || open.key !== quietKey(g) || open.swipe?.busy()) return;
    const view = threadsOf(g, raw);
    const archives = Boolean(view?.archives);
    if (open.archived && !archives) return showArchived(g, false);
    const all = open.archived ? view.archivedThreads : ChatThreads.list(view);
    const prefs = threadsView.get();
    const threads = open.archived ? all : ChatThreads.arrange(all, prefs);
    const away = view?.archivedCount || 0;
    open.allRead.hidden = !archives || !all.length;
    open.toArchived.hidden = !archives || !away;
    open.toArchived.textContent = `Archived (${away})`;
    const old = new Map([...open.list.children].map((node) => [node.dataset.row, node]));
    const today = new Date().toDateString();
    const rows = threads.map((t) => {
      const key = threadRowKey(t, { archives, archived: open.archived, today });
      const node = old.get(key) || threadRow(g, t, { archives, archived: open.archived });
      node.dataset.row = key;
      return node;
    });
    open.swipe?.keep(rows);
    const note = threadsNote({ archived: open.archived, shown: rows.length, all: all.length, away });
    if (note) rows.push(old.get(note) || h("p", { class: "chat-empty", "data-row": note }, note));
    placeRows(open.list, rows);
  }

  /** The line under the rows, or in their place; "" for none. */
  function threadsNote({ archived, shown, all, away }) {
    if (archived && !away) return "No archived threads.";
    if (archived) return away > shown ? "These are the newest. Search finds older ones." : "";
    if (shown) return "";
    if (all) return "No threads with unread replies. Turn off Unread only to see them all.";
    if (away) return "Every thread is archived. One comes back here when something new is in it.";
    return "No threads yet. Tap Reply on any message to start one; your Overlord answers each of your messages in its thread.";
  }

  /** Makes nodes the list's rows, moving only what changed: the row in view stays where it is, and a row replaced while focused hands its focus on. */
  function placeRows(list, nodes) {
    const kept = new Set(nodes);
    const active = document.activeElement;
    const focused = active?.closest?.(".threads-row");
    const top = list.scrollTop;
    const anchor = top > 0 ? [...list.children].find((node) => kept.has(node) && node.offsetTop - list.offsetTop + node.offsetHeight > top) : null;
    const was = anchor?.offsetTop;
    for (const node of [...list.children]) if (!kept.has(node)) node.remove();
    nodes.forEach((node, i) => list.children[i] !== node && list.insertBefore(node, list.children[i] || null));
    if (anchor) list.scrollTop = top + anchor.offsetTop - was;
    if (!focused || !list.contains(focused) || document.activeElement !== active) {
      const again = focused && nodes.find((node) => node.dataset.seq === focused.dataset.seq);
      if (again) again.querySelector(active.classList.contains("threads-move") ? ".threads-move" : ".threads-item")?.focus({ preventScroll: true });
    }
  }

  /** Shows these threads as moved now, until golemd's record says so itself. */
  function holdThreads(g, threads, archived) {
    const holds = threadHolds.get(quietKey(g)) || new Map();
    threadHolds.set(quietKey(g), holds);
    const mine = threads.map(({ seq, lastSeq }) => [seq, { archived, lastSeq, until: Infinity }]);
    for (const [seq, hold] of mine) holds.set(seq, hold);
    // A later move of the same thread (an Undo before this one's answer) has its own hold, which this answer leaves alone.
    const current = () => mine.filter(([seq, hold]) => holds.get(seq) === hold);
    redrawThreads(g);
    return {
      /** golemd took it: held until its record is as new as this answer (rev), HOLD_MS at most. */
      settle: (rev) => {
        for (const [, hold] of current()) {
          hold.until = Date.now() + HOLD_MS;
          if (Number.isInteger(rev)) hold.rev = rev;
        }
        redrawThreads(g);
        setTimeout(() => redrawThreads(g), HOLD_MS + 100);
      },
      drop: () => {
        for (const [seq] of current()) holds.delete(seq);
        redrawThreads(g);
      },
    };
  }

  /** Taken before a row or Undo goes: call it after, and focus is on the row next to that one, else on the first of these threads back in the list, else on Back. */
  function nextRow() {
    const active = document.activeElement;
    const row = active?.closest?.(".threads-row");
    const next = row && (row.nextElementSibling || row.previousElementSibling);
    const isLeaving = Boolean(row || active?.closest?.(".threads-status")); // a swipe leaves focus where it is
    return (parents = []) => {
      const open = threadsOpen;
      if (!open || !isLeaving) return;
      const back = [...open.list.children].find((node) => parents.includes(Number(node.dataset.seq)));
      ((next?.isConnected ? next : back)?.querySelector(".threads-item") || open.back).focus({ preventScroll: true });
    };
  }

  /** A move sealed for its workshop, or an error saying nothing was sent. */
  async function sealedMove(g, move) {
    try {
      const acts = await sealerFor(g.workshopId);
      if (!acts) throw new Error("this device can't encrypt for your computer yet");
      return Acts.threadsMove(acts, g.workshopId, move);
    } catch (error) {
      throw Object.assign(new Error(error.message), { unsent: true });
    }
  }

  /** what: archive or unarchive. */
  function postThreads(g, what, move) {
    const post = async () => api("POST", `/api/quiet/${encodeURIComponent(g.workshopId)}/${what}`, await sealedMove(g, move));
    archiveSends = archiveSends.catch(() => {}).then(post);
    return archiveSends;
  }

  /** Whether a failed post was refused, or never sent; else the answer was lost, and golemd may have done it. */
  const wasRefused = (err) => err.unsent === true || (err.status >= 400 && err.status < 500);
  const LOST = "Your computer didn't answer in time, so this may not have gone through.";

  /** Archives thread seq from its row: gone at once, with Undo; refused, or with something new in it, it is back and says why. */
  function archiveThread(g, seq) {
    const thread = ChatThreads.list(threadsOf(g, quietShown?.view)).find((t) => t.seq === seq);
    if (!thread) return;
    if (thread.asking) return sayThreads(g, "A question in this thread is waiting for you. Answer it first, then archive the thread.");
    const goOn = nextRow();
    const hold = holdThreads(g, [thread], true);
    goOn();
    sayThreads(g, "Thread archived.", { undo: () => bringBack(g, [seq]) });
    postThreads(g, "archive", { parent: seq, seq: thread.lastSeq })
      .then((got) => {
        if (got.archived) return hold.settle(got.archiveRev);
        hold.drop();
        sayThreads(g, "Something new just came in, so the thread stays in the list.");
      })
      .catch((err) => {
        hold.drop();
        if (wasRefused(err)) return sayThreads(g, `Not archived: ${err.message}`, { error: true });
        sayThreads(g, LOST, { error: true, undo: () => bringBack(g, [seq]) });
      });
  }

  const nothingToArchive = (g) => sayThreads(g, "Nothing to archive: every thread here has new replies, a question waiting or work going on.");

  /** Archive all read asks first, with how many it takes: so many threads are never gone by one stray tap. */
  function askArchiveAllRead(g) {
    const { threads, exact } = ChatThreads.archivable(threadsOf(g, quietShown?.view));
    if (!threads.length) return nothingToArchive(g);
    const { title, text, go } = ChatThreads.archiveQuestion(threads.length, exact);
    askThreads({ title, text, go, busy: { label: "Archiving…", key: `archive-read:${g.workshopId}` }, onGo: () => archiveAllRead(g, threads) });
  }

  /** A question over the open Threads list, which stays as it is behind it. Cancel has the focus; Escape and a tap outside are Cancel. */
  function askThreads({ title, text, go, busy, onGo }) {
    const open = threadsOpen;
    const behind = [...open.node.children];
    const close = () => {
      ask.remove();
      for (const node of behind) node.inert = false;
      open.allRead.focus({ preventScroll: true });
    };
    const cancel = h("button", { type: "button", onclick: close }, "Cancel");
    const yes = h("button", { type: "button", class: "primary", busy, onclick: () => (close(), onGo()) }, go);
    const panel = h("div", { class: "threads-ask-panel", role: "alertdialog", "aria-modal": "true", "aria-labelledby": "threads-ask-title", "aria-describedby": "threads-ask-text", tabindex: "-1" }, [
      h("h2", { id: "threads-ask-title" }, title),
      h("p", { id: "threads-ask-text" }, text),
      h("div", { class: "row" }, [cancel, yes]),
    ]);
    const ask = h("div", { class: "threads-ask", onclick: (e) => e.target === ask && close() }, panel);
    ask.addEventListener("keydown", (e) => {
      if (e.key !== "Escape") return;
      e.preventDefault();
      e.stopPropagation(); // the list's own Escape goes back to the chat
      close();
    });
    for (const node of behind) node.inert = true;
    open.node.append(ask);
    cancel.focus({ preventScroll: true });
  }

  /** Archives shown, the threads the question named, but those golemd knows have work going on or something newer; Undo brings back just what it took. */
  async function archiveAllRead(g, shown) {
    try {
      const { parents, archiveRev } = await postThreads(g, "archive", { allRead: shown.map((t) => [t.seq, t.lastSeq]) });
      if (!parents.length) return nothingToArchive(g);
      const taken = ChatThreads.list(threadsOf(g, quietShown?.view)).filter((t) => parents.includes(t.seq));
      holdThreads(g, taken, true).settle(archiveRev);
      const text = parents.length === 1 ? "Thread archived." : `${parents.length} threads archived.`;
      sayThreads(g, text, { undo: () => bringBack(g, parents) });
    } catch (err) {
      if (wasRefused(err)) return sayThreads(g, `Not archived: ${err.message}`, { error: true });
      // The answer that names the ones taken is lost: Undo brings back every one asked for.
      const asked = shown.map((t) => t.seq);
      sayThreads(g, LOST, { error: true, undo: () => bringBack(g, asked) });
    }
  }

  /** Undo, or Move back in the Archived view: these threads are in the list again. */
  function bringBack(g, parents, doneText = "") {
    const goOn = nextRow();
    const hold = holdThreads(g, parents.map((seq) => ({ seq })), false);
    goOn(parents);
    postThreads(g, "unarchive", { parents })
      .then(({ archiveRev }) => {
        hold.settle(archiveRev);
        if (doneText) sayThreads(g, doneText);
      })
      .catch((err) => {
        hold.drop();
        sayThreads(g, wasRefused(err) ? `Not moved back: ${err.message}` : LOST, { error: true });
      });
  }

  /** Back to the chat from the Threads list. */
  function closeThreadsList({ focus = true } = {}) {
    const open = threadsOpen;
    if (!open) return;
    threadsOpen = null;
    clearTimeout(open.statusTimer);
    open.node.remove();
    const body = sheet.querySelector(":scope > .sheet-body");
    if (body && !repliesOpen) body.inert = false;
    if (focus) sheet.querySelector(".threads-toggle")?.focus({ preventScroll: true });
  }

  /** The header's Threads button: shown for a golemd that keeps threads, with how many have replies not seen yet. */
  function paintThreadsToggle(raw, g) {
    const view = threadsOf(g, raw);
    const button = sheet.querySelector(".sheet-head .threads-toggle");
    if (!button) return;
    const n = ChatThreads.unread(view);
    button.hidden = !ChatThreads.threaded(view);
    button.classList.toggle("has-new", n > 0);
    button.setAttribute("aria-label", n ? `Threads, ${n} with new replies` : "Threads");
    const count = button.querySelector(".threads-toggle-count");
    count.textContent = n ? String(n) : "";
    count.hidden = !n;
  }

  /** Back to the chat; focus: to the sheet's close button, so no keyboard comes up. */
  function closeReplies({ focus = true } = {}) {
    // A thread opens in the Threads list's place, and the sheet closing closes both.
    closeThreadsList({ focus: false });
    closeChatSearch({ focus: false });
    const open = repliesOpen;
    if (!open) return;
    repliesOpen = null;
    open.node.remove();
    const body = sheet.querySelector(":scope > .sheet-body");
    if (body) body.inert = false;
    if (focus) sheet.querySelector(".sheet-close")?.focus({ preventScroll: true });
  }

  // ---------- Chat search (public/chat-search.js): golemd searches its whole feed; the words and results pass the hub sealed ----------

  const searchIcon = () => svg(["M10.5 4.5a6 6 0 1 1 0 12a6 6 0 0 1 0-12z", "m15 15 4.5 4.5"]);

  /** Search full screen over its chat: a box, then the messages holding every word typed, newest first; one opens where it is. */
  function openChatSearch(g) {
    closeReplies({ focus: false });
    const back = h("button", { type: "button", class: "replies-back", "aria-label": "Close search, back to the chat", onclick: () => closeChatSearch() }, "‹ Chat");
    const field = h("input", { type: "search", class: "chat-search-box", placeholder: "Search Chat and threads", "aria-label": "Search Chat and threads", autocomplete: "off", autocapitalize: "off", spellcheck: "false", enterkeyhint: "search" });
    const status = h("p", { class: "chat-search-status", role: "status" });
    const list = h("div", { class: "chat threads-list chat-search-list", role: "list", "aria-label": "Search results" });
    const reader = h("div", { class: "chat chat-search-reader", hidden: "" });
    const node = h("div", { class: "replies-view threads-view chat-search-view", role: "dialog", "aria-modal": "true", "aria-labelledby": "chat-search-title" }, [h("div", { class: "replies-head" }, [back, h("h2", { id: "chat-search-title" }, "Search")]), h("div", { class: "chat-search-field" }, field), status, list, reader]);
    const open = { key: quietKey(g), g, node, field, status, list, reader, timer: null, asked: "", reading: null, failed: "", found: null };
    field.addEventListener("input", () => {
      clearTimeout(open.timer);
      open.timer = setTimeout(() => runChatSearch(open), ChatSearch.WAIT_MS);
      drawChatSearch(open);
    });
    field.addEventListener("keydown", (e) => {
      if (e.key === "Enter") (e.preventDefault(), runChatSearch(open));
    });
    node.addEventListener("keydown", (e) => {
      if (e.key === "Escape") (e.preventDefault(), closeChatSearch());
    });
    searchOpen = open;
    sheet.append(node);
    const body = sheet.querySelector(":scope > .sheet-body");
    if (body) body.inert = true;
    drawChatSearch(open);
    field.focus({ preventScroll: true });
  }

  /** golemd's results for what the box holds: the words sealed under a fresh id, the answer opened under the same; an answer for older words is dropped. */
  async function runChatSearch(open) {
    clearTimeout(open.timer);
    open.timer = null;
    const q = open.field.value.trim();
    if (!q) {
      Object.assign(open, { asked: "", failed: "", found: null });
      return drawChatSearch(open);
    }
    Object.assign(open, { asked: q, reading: q, failed: "" });
    drawChatSearch(open);
    const { g } = open;
    try {
      const acts = await sealerFor(g.workshopId);
      if (!acts) throw new Error("This device isn't approved yet: approve it from another device.");
      const id = acts.uuid();
      const got = await api("POST", `/api/quiet/${encodeURIComponent(g.workshopId)}/search`, { id, sealed: acts.seal(g.workshopId, "chat-search", id, { q }) });
      const found = await sealed.chatFound(feed?.accountId, g.workshopId, id, got);
      if (open.asked === q) open.found = found;
    } catch (error) {
      if (open.asked === q) Object.assign(open, { found: null, failed: error.message });
    } finally {
      if (open.reading === q) open.reading = null;
      if (searchOpen === open && open.asked === q) drawChatSearch(open);
    }
  }

  /** The status line and one row per result: who, the snippet with the words marked, the time, and In a thread for a reply. */
  function drawChatSearch(open) {
    const typed = open.field.value.trim();
    const words = ChatSearch.status({ typed, asked: open.asked, reading: open.reading, found: open.asked === typed ? open.found : null, failed: open.failed });
    open.status.textContent = words;
    open.status.hidden = !words || !open.reader.hidden;
    const name = open.g.label || open.g.name;
    const results = typed ? open.found?.results || [] : [];
    const marked = open.found?.words || [];
    open.list.replaceChildren(...results.map((r) =>
      h("button", { type: "button", class: "threads-item chat-search-item", role: "listitem", "data-seq": String(r.seq), onclick: () => openSearchResult(open, r) }, [
        h("span", { class: "threads-first" }, [h("span", { class: "threads-who" }, ChatSearch.who(r, name)), h("span", { class: "chat-search-snippet" }, ChatSearch.marks(r.snippet, marked).map((run) => (run.hit ? h("mark", {}, run.text) : run.text)))]),
        h("span", { class: "threads-meta" }, [r.at ? h("time", { datetime: r.at }, dayTime(r.at)) : null, r.parent ? h("span", { class: "chat-search-where" }, "In a thread") : null]),
      ])));
  }

  /** A result tapped: read here when this phone's chat does not hold it, else its thread or the chat, scrolled to it and marked a moment. */
  function openSearchResult(open, r) {
    const { g } = open;
    const where = ChatSearch.target(r);
    if (where === "reader") return readSearchResult(open, r);
    if (where === "thread") {
      openReplies(g, r.parent);
      if (repliesOpen) revealBubble(repliesOpen.panel, r.seq);
      return;
    }
    const panel = document.getElementById("sheet-quiet");
    if (!panel?.querySelector(`[data-seq="${Number(r.seq)}"]`)) {
      open.status.textContent = "That message isn't shown in the chat here.";
      open.status.hidden = false;
      return;
    }
    closeChatSearch({ focus: false });
    revealBubble(panel, r.seq);
  }

  /** Scrolls the bubble for seq to the middle of panel and marks it a moment; false when it is not drawn there. */
  function revealBubble(panel, seq) {
    const node = panel.querySelector(`[data-seq="${Number(seq)}"]`);
    if (!node) return false;
    const to = Math.max(0, panel.scrollTop + node.getBoundingClientRect().top - panel.getBoundingClientRect().top - Math.max(0, (panel.clientHeight - node.offsetHeight) / 2));
    // Through the chat's keeper, so a jump away from the end stops new messages pulling it back down.
    if (panel.chatKeeper) panel.chatKeeper.jump(to);
    else panel.scrollTop = to;
    node.classList.remove("chat-found");
    void node.offsetWidth; // the same one found again marks again
    node.classList.add("chat-found");
    setTimeout(() => node.classList.remove("chat-found"), ChatSearch.FOUND_MS);
    return true;
  }

  /** A result this phone's chat does not hold: its words, rendered as Chat renders a message, in place of the results. */
  function readSearchResult(open, r) {
    const name = open.g.label || open.g.name;
    const back = h("button", { type: "button", class: "replies-back", onclick: () => closeSearchReader(open) }, "‹ Results");
    const meta = h("p", { class: "threads-meta" }, [h("span", { class: "threads-who" }, ChatSearch.who(r, name)), r.at ? h("time", { datetime: r.at }, dayTime(r.at)) : null, r.parent ? h("span", { class: "chat-search-where" }, "In a thread") : null]);
    open.reader.replaceChildren(back, meta, h("p", { class: "note" }, "Older than the chat Mobile holds here."), bubbleText(r.text));
    for (const part of [open.node.querySelector(".chat-search-field"), open.status, open.list]) part.hidden = true;
    open.reader.hidden = false;
    back.focus({ preventScroll: true });
  }

  /** Back to the results from a result read in place. */
  function closeSearchReader(open) {
    open.reader.hidden = true;
    open.reader.replaceChildren();
    open.node.querySelector(".chat-search-field").hidden = false;
    open.list.hidden = false;
    drawChatSearch(open);
    open.field.focus({ preventScroll: true });
  }

  /** Back to the chat from Search; focus: to its button in the sheet head. */
  function closeChatSearch({ focus = true } = {}) {
    const open = searchOpen;
    if (!open) return;
    searchOpen = null;
    clearTimeout(open.timer);
    open.node.remove();
    const body = sheet.querySelector(":scope > .sheet-body");
    if (body && !repliesOpen && !threadsOpen) body.inert = false;
    if (focus) sheet.querySelector(".chat-search-toggle")?.focus({ preventScroll: true });
  }

  // Where he left each chat on this phone (rule 4): at the end or not, the newest bubble he had on screen, the row at the top of his view.
  const PLACE_KEY = "gwh-chat-place";
  function loadPlace(key) {
    try {
      return JSON.parse(localStorage.getItem(PLACE_KEY) || "{}")[key] || null;
    } catch {
      return null;
    }
  }
  /** Saved as he leaves: the place a chat still to be placed was left at, else where it is now. */
  function savePlace(panel) {
    const keep = panel?.chatKeeper;
    if (!keep || !panel.isConnected) return;
    try {
      const all = JSON.parse(localStorage.getItem(PLACE_KEY) || "{}");
      all[panel.dataset.golem] = keep.opening || leftAt(panel);
      localStorage.setItem(PLACE_KEY, JSON.stringify(all));
    } catch {}
  }
  const leftAt = (panel) => ({ pinned: panel.chatKeeper.pinned, seenAt: panel.chatKeeper.seenAt, anchor: topRow(panel) });
  /** The bubble at the top of the view and how far below the panel's top it starts. */
  function topRow(panel) {
    const top = panel.getBoundingClientRect().top;
    const node = [...panel.querySelectorAll(":scope > .bubble[data-at]")].find((n) => n.getBoundingClientRect().bottom > top);
    return node ? { at: node.dataset.at, side: node.dataset.side, offset: Math.round(node.getBoundingClientRect().top - top) } : null;
  }
  /** The newest bubble on screen counts as seen, only while the app is in front and the chat is not waiting to be placed. */
  function markChatSeen(panel) {
    const keep = panel?.chatKeeper;
    if (!keep || keep.opening || panel.inert || document.visibilityState === "hidden" || !panel.isConnected) return;
    const bottom = panel.getBoundingClientRect().bottom;
    const bubbles = panel.querySelectorAll(":scope > .bubble[data-at]");
    for (let i = bubbles.length - 1; i >= 0; i--) {
      // Only replies count: his own carry this phone's clock, and only replies are ever unread (firstUnseen).
      if (bubbles[i].dataset.side !== "them" || bubbles[i].getBoundingClientRect().top >= bottom) continue;
      const at = bubbles[i].dataset.at;
      if (!keep.seenAt || Date.parse(at) > Date.parse(keep.seenAt)) keep.seenAt = at;
      break;
    }
    savePlace(panel);
  }
  let scrollMark = 0;
  const chatScrolled = (panel) => {
    clearTimeout(scrollMark);
    scrollMark = setTimeout(() => markChatSeen(panel), 150);
  };

  /** A chat opened again (the sheet, the app, back from the background; 2026-11-21): left at the end, the first reply not yet seen goes to the top so a long one reads from its start (the end when the rest fits or none came); left scrolled up, its place, with the pill when something came. */
  function placeOpened(panel, keep) {
    // Behind the Orchestrator's question nothing is read: placed once it clears (G-110).
    if (panel.inert) return;
    const was = keep.opening;
    keep.opening = null;
    panel.querySelector(":scope > .chat-new")?.remove();
    panel.quietUnseen = false;
    keep.seenAt = was.seenAt || keep.seenAt;
    const bubbles = [...panel.querySelectorAll(":scope > .bubble[data-at]")];
    const unseen = QuietChat.firstUnseen(bubbles.map((n) => ({ side: n.dataset.side, at: n.dataset.at })), was.seenAt);
    const toTop = (node, offset) => keep.jump(panel.scrollTop + node.getBoundingClientRect().top - panel.getBoundingClientRect().top - offset);
    if (was.pinned !== false) {
      if (unseen < 0) keep.pin();
      else {
        // Its day heading with it when the day changed there.
        const node = bubbles[unseen];
        toTop(node.previousElementSibling?.classList.contains("chat-day") ? node.previousElementSibling : node, 8);
      }
      return markChatSeen(panel);
    }
    const anchor = was.anchor && (bubbles.find((n) => n.dataset.at === was.anchor.at && n.dataset.side === was.anchor.side) || bubbles.find((n) => Date.parse(n.dataset.at) >= Date.parse(was.anchor.at)));
    if (anchor) toTop(anchor, was.anchor.offset);
    else keep.jump(panel.scrollTop);
    if (unseen >= 0 && !keep.pinned) {
      panel.quietUnseen = true;
      panel.append(newPill(panel));
    }
    markChatSeen(panel);
  }

  /** A reply that came while he was scrolled up: a pill over the conversation that takes him down to it. */
  function newPill(panel) {
    return h("button", { type: "button", class: "chat-new", onclick: () => {
      panel.quietUnseen = false;
      QuietChat.keeper(panel).pin(!matchMedia("(prefers-reduced-motion: reduce)").matches);
      panel.querySelector(":scope > .chat-new")?.remove();
    } }, "New message ↓");
  }

  /** A new feed from golemd: the open chat fetches it; an Orchestrator sheet opened before any feed came (or after an empty one) opens again with it, unless a draft is typed there. */
  async function quietArrived() {
    const g = sheetGolem;
    if (!g || sheet.hidden || g.type !== "overlord") return;
    if (document.getElementById("sheet-quiet")) return refreshQuiet({ fetch: true });
    const draft = sheet.querySelector("form.message textarea")?.value.trim() || attached.get(`message:${g.workshopId}/${g.golemId}`)?.length;
    // What a push pointed at is still flashed when its chat only opens now.
    if (!draft && (await loadQuiet(g)) && sheetGolem === g) openGolem(g, sheetData?.about);
  }

  /** The open Orchestrator chat drawn again: fetch (a quiet event, a message sent) opens the feed anew; otherwise the last one, with the newest said list and state. */
  async function refreshQuiet({ fetch = false, said = null } = {}) {
    const g = sheetGolem;
    const panel = document.getElementById("sheet-quiet");
    if (!g || !panel || sheet.hidden || panel.dataset.golem !== quietKey(g)) return;
    // A need came, or was settled elsewhere: the sheet draws again (the row's words are kept in drafts).
    const body = sheet.querySelector(":scope > .chat-sheet");
    if (body && body.dataset.needs !== needsMark(g)) {
      // Drawn from what the sheet already has, so the card comes or goes without waiting on a fetch; then the chat is fetched.
      await openGolem(allPanes(feed).find((p) => p.workshopId === g.workshopId && p.golemId === g.golemId) || g, { reuse: true });
      return refreshQuiet({ fetch: true, said });
    }
    const asked = ++quietAsked;
    const cached = quietShown?.key === quietKey(g) ? quietShown : null;
    // A chat waiting to be placed fetches whoever asks (the app's own return poll overtakes the chat's fetch), so it is placed on the newest feed.
    const fresh = fetch || !cached || quietStale() || Boolean(panel.chatKeeper?.opening);
    const [got, list] = await Promise.all([
      fresh ? loadQuiet(g) : null,
      // The said list each time, as the thread was: a gw reply answer lands on it, not in the feed.
      said || api("GET", `/api/said/${encodeURIComponent(g.workshopId)}/${encodeURIComponent(g.golemId)}`).catch(() => null).then((answer) => (answer ? openSaid(g, answer) : null)),
    ]);
    // Only into this golem's own panel.
    if (!sheetGolem || quietKey(sheetGolem) !== quietKey(g) || !panel.isConnected) return;
    // A quicker redraw never throws away a fetch still on its way: each answer draws with the newest of both (G-340).
    const kept = quietShown?.key === quietKey(g) ? quietShown : null;
    const newView = Boolean(got) && asked > quietViewAsk;
    if (newView) quietViewAsk = asked;
    const newSaid = Array.isArray(list) && asked > quietSaidAsk;
    if (newSaid) quietSaidAsk = asked;
    const view = newView ? got : kept?.view;
    if (!view) return;
    // The golem as the newest feed has it, so its working line follows the Board.
    const now = allPanes(feed).find((p) => p.workshopId === g.workshopId && p.golemId === g.golemId) || g;
    drawQuiet(panel, now, view, newSaid ? list : kept?.said || [], { fetched: newView });
  }

  /** The operator's last five messages and answers (and the one a push points at); overlord-to-overlord ones fold into "Between overlords". */
  /** Queued, or Not sent with its Retry and Dismiss, under a message or answer the hub holds; null otherwise. */
  function heldLine(s) {
    if (s.delivery !== "queued" && s.delivery !== "failed") return null;
    const failed = s.delivery === "failed";
    return h("div", { class: `bubble-held${failed ? " failed" : ""}` }, [h("span", {}, failed ? failedNote(s.error) : `Queued. ${QUEUED_NOTE}`), failed ? h("div", { class: "send-actions" }, saidActions(s)) : null]);
  }

  function saidList(g, said, { focus = null, betweenOpen = false } = {}) {
    const { mine, between } = Thread.split(said, { focus });
    const own = (s) => s.kind === "message"
      ? threadLines(s, g.label || g.name)
      : [h("time", { datetime: s.at }, `${ago(s.at)} · ${s.delivery === "failed" ? "your answer, not sent" : s.delivery === "queued" ? "your answer, queued" : "you answered"}`), h("div", { class: "status" }, linked(s.text)), s.files?.length ? h("div", { class: "said-files" }, sentFiles(s)) : null, heldLine(s)];
    return [
      mine.length ? h("ul", { class: "history said" }, mine.map((s) => h("li", {}, own(s)))) : null,
      between.length ? h("details", { class: "between", open: betweenOpen }, [
        h("summary", {}, `Between overlords (${between.length})`),
        h("ul", { class: "history said" }, between.map((s) => h("li", {}, linkLines(s)))),
      ]) : null,
    ].filter(Boolean);
  }

  /** A golem's thread as the hub keeps it, its sealed messages, answers, replies and relays opened with this device's key. */
  async function openSaid(g, list) {
    if (!Array.isArray(list) || typeof Acts === "undefined") return list;
    return Acts.openThread(await openerOrNull(), g.workshopId, g.golemId, list);
  }

  /** A reply that lands while the sheet is open shows without reopening it. */
  async function refreshSaid() {
    const g = sheetGolem;
    // The chat has no thread (its own poll fetches the list); a flashing thread is not rebuilt mid-flash.
    if (!g || sheet.hidden || !document.getElementById("sheet-said") || document.querySelector("#sheet-said .flash")) return;
    const said = await openSaid(g, await api("GET", `/api/said/${encodeURIComponent(g.workshopId)}/${encodeURIComponent(g.golemId)}`).catch(() => null));
    const node = document.getElementById("sheet-said");
    if (said && node && sheetGolem === g) node.replaceChildren(...saidList(g, said, { focus: sheetFocus, betweenOpen: Boolean(node.querySelector("details.between[open]")) }));
  }

  let sheetData = null; // what the open sheet was drawn from: { ref, history, said, quiet }
  const opens = SheetOpen.create(); // the golem sheet's opens and its slow timer (public/sheet-open.js)

  /** The sheet a tap opens at once, before its chat loads: name, state and Close, then why it is slow, with Retry. */
  function openingSheet(g, ref, about) {
    const note = h("p", { class: "note", role: "status" }, "Opening…");
    const body = showSheet([
      h("div", { class: "row" }, [h("div", { class: "grow" }, [h("h2", { id: "sheet-title" }, g.label || g.name), h("div", { class: "card-meta" }, golemMeta(g))]), pill(g.state, g)]),
      note,
      h("p", {}, h("button", { type: "button", class: "sheet-close", onclick: closeSheet }, "Close")),
    ]);
    body.dataset.opening = ref;
    // Back to "Opening…" with its timer started again, then the load once more.
    const retry = () => {
      openingSheet(g, ref, about);
      openGolem(g, about);
    };
    opens.waitSlow(() => {
      if (!note.isConnected) return;
      note.replaceChildren(SheetOpen.slowLine({ phoneOnline: navigator.onLine, online: g.online, away: g.away, workshop: g.workshop }), " ", h("button", { type: "button", class: "small", onclick: retry }, "Retry"));
    });
  }
  async function openGolem(g, about = {}) {
    sheetGolem = g;
    sheetFocus = about.said || null;
    let history = [];
    let said = [];
    let quiet = null;
    const ref = `${encodeURIComponent(g.workshopId)}/${encodeURIComponent(g.golemId)}`;
    // The newest chat fetched for this golem, not the one the sheet opened with.
    const newest = quietShown?.key === quietKey(g) ? { quiet: quietShown.view, said: quietShown.said } : {};
    const cached = about.reuse && sheetData?.ref === ref ? { ...sheetData, ...newest } : null;
    const asked = cached ? 0 : ++quietAsked;
    let missed = false;
    // A tap shows its sheet at once while the chat loads (G-1408); data in hand draws now and counts as the newest open.
    if (cached) opens.drawn(ref);
    const got = cached || await opens.open(ref, {
      opening: (sheet.hidden || sheetData?.ref !== ref) && sheet.querySelector(".sheet-body[data-opening]")?.dataset.opening !== ref,
      showOpening: () => openingSheet(g, ref, about),
      load: () => Promise.all([api("GET", `/api/history/${ref}`).then((got) => opened("history", feed?.accountId, g.workshopId, g.golemId, got)).catch(() => []), api("GET", `/api/said/${ref}`).catch(() => null).then((list) => openSaid(g, list)), loadQuiet(g).catch(() => null)]),
    });
    // Closed, another kind of sheet, or a later tap on another golem while this loaded: that one stands.
    if (!got) return;
    if (cached) ({ history, said, quiet } = cached);
    else [history, said, quiet] = got;
    if (!cached) {
      const kept = quietShown?.key === quietKey(g) ? quietShown : null;
      // No answer this time, or a newer one came while this one was on its way: the chat this phone has stands.
      if (kept && (!quiet || asked < quietViewAsk)) {
        missed = !quiet;
        quiet = kept.view;
      } else if (quiet) quietViewAsk = asked;
      // The same for the said list: a failed or older one never takes bubbles off.
      if (kept && (!said || asked < quietSaidAsk)) said = kept.said;
      else if (said) quietSaidAsk = asked;
      said ||= [];
    }
    sheetData = { ref, history, said, quiet, about: about.reuse ? sheetData?.about : about };
    const marks = { done: "✓", current: "▸", pending: "·" };
    const asks = asksOf(g);
    const parts = QuietChat.sheetParts(Boolean(quiet));
    // The queue's first question leads the Orchestrator's chat and blocks the conversation until answered or put off (G-110); one mid-answer stays.
    const split = parts.chat ? askSplit(chatQueue(g), { first: midAnswer(g) }) : null;
    if (split) ledWith.set(quietKey(g), split.lead[0] ? askKeyOf(split.lead[0]) : null);
    const asking = Boolean(split?.lead.length);
    // The open chat's own panel carries over a redraw of its sheet (a need came or went, a send): its place and photos stay (G-108).
    const was = document.getElementById("sheet-quiet");
    const carried = quiet && !sheet.hidden && was?.dataset.golem === quietKey(g) ? was : null;
    const place = carried && { top: carried.scrollTop, pinned: carried.chatKeeper?.pinned !== false };
    const body = h("div", { class: `sheet-body${parts.chat ? " chat-sheet" : ""}${asking ? " asking" : ""}`, "data-needs": parts.chat ? needsMark(g) : null, "data-tour": g.type === "overlord" ? "chat" : null }, [
      h("div", { class: "sheet-head" }, [
        h("div", { class: "sheet-grip", "aria-hidden": "true" }),
        h("div", { class: "row" }, [
          h("div", { class: "grow" }, [h("h2", { id: "sheet-title" }, g.label || g.name), h("div", { class: "card-meta" }, golemMeta(g))]),
          // Threads beside the Overlord's state, as Slack's: hidden until the feed shows it keeps threads.
          quiet ? h("button", { type: "button", class: "threads-toggle", hidden: "", "aria-label": "Threads", onclick: () => openThreadsList(g) }, ["Threads", h("span", { class: "threads-toggle-count", hidden: "" })]) : null,
          quiet ? h("button", { type: "button", class: "chat-search-toggle", "aria-label": "Search the chat", onclick: () => openChatSearch(g) }, searchIcon()) : null,
          pill(g.state, g),
          parts.chat ? h("button", { type: "button", class: "sheet-close sheet-x", "aria-label": "Close", onclick: closeSheet }, "✕") : null,
        ]),
      ]),
      // The chat's needs sit over its message row (messageForm); a line only for a need with no card.
      ...(parts.chat ? [g.needsYou && !asks.length ? h("p", { class: "card-attention chat-attention" }, ["Needs you: ", ...linked(g.needsYou), ". No card here: answer on the desktop."]) : null]
        : g.type === "overlord"
        ? [g.needsYou ? h("p", { class: "card-attention" }, ["Needs you: ", ...linked(g.needsYou)]) : null,
          // A sheet opened from a push leads with the question queue's first, to answer here as on its card (See all for the rest).
          ...(queuedOn(g).length ? [h("h3", {}, "Needs you"), h("div", { class: "stack" }, queueBody(g, queuedOn(g)))] : [])]
        // A golem's needs went to its overlord: its controls stay here as a fallback, under the overlord's name.
        : [g.needsYou ? h("p", { class: "card-status" }, [`Waiting on ${overlordOf(g)}: `, ...linked(g.needsYou)]) : null,
          ...(asks.length ? [h("h3", {}, `Asked of ${overlordOf(g)}`), h("p", { class: "note" }, `${overlordOf(g)} handles this or asks you. Answer here only if it can't.`), h("div", { class: "stack" }, asks.map(askItem))] : [])]),
      // The Orchestrator's chat as its desktop Quiet view shows it, when its workshop sends the feed (sealed only).
      ...(quiet ? [carried || h("div", { class: "chat", id: "sheet-quiet", "data-golem": quietKey(g), role: "log", "aria-live": "off", "aria-label": `Conversation with ${g.label || g.name}` }), h("div", { class: "sr-only", id: "sheet-quiet-news", "aria-live": "polite" })] : []),
      ...messageForm(g, said, { quiet: Boolean(quiet), split }),
      ...(parts.steps && g.steps?.length ? [h("h3", {}, "Steps"), h("ol", { class: "step-list" }, g.steps.map((s) => h("li", { "data-state": s.state }, [h("span", { class: "mark", "aria-label": s.state }, marks[s.state] || "·"), h("span", {}, s.text)])))] : []),
      // Where it stands in one line; the flips themselves only on a tap.
      ...(!parts.history ? [] : history.length
        ? [h("details", { class: "status-history" }, [h("summary", {}, `Status history: ${Thread.summary(history, { label: rowLabel, time: dayTime, count: foldHistory(history).length })}`), historyList(history)])]
        : [h("h3", {}, "Status history"), h("p", { class: "note" }, g.status ? "No changes in the last 7 days." : "No status lines (this workspace may send names and steps only).")]),
      parts.closeButton ? h("p", {}, h("button", { type: "button", class: "sheet-close", onclick: closeSheet }, "Close")) : null,
    ]);
    // An open thread stays over its chat as the sheet draws again, untouched so its row keeps focus and the keyboard; another golem's sheet closes it.
    const thread = (repliesOpen && quiet && repliesOpen.key === quietKey(g) ? repliesOpen.node : null) || (threadsOpen && quiet && threadsOpen.key === quietKey(g) ? threadsOpen.node : null) || (searchOpen && quiet && searchOpen.key === quietKey(g) ? searchOpen.node : null);
    if (thread) {
      for (const node of [...sheet.children]) if (node !== thread) node.remove();
      sheet.prepend(body);
      if (thread.parentNode !== sheet) sheet.append(thread);
      body.inert = true;
    } else {
      sheet.replaceChildren(body);
      closeReplies({ focus: false });
    }
    sheet.hidden = false;
    // Moving the panel into the new sheet drops its scroll: back to the newest, or to where he was.
    if (carried) {
      if (place.pinned) carried.chatKeeper?.follow();
      else carried.scrollTop = place.top;
    }
    fitChatToKeyboard();
    // Drawn once the sheet is in place, so it can scroll to its newest bubble.
    const quietPanel = body.querySelector("#sheet-quiet");
    // Behind the question: seen, dimmed, out of reach (no taps, no focus, not read out) until it clears; its place is kept (G-108).
    if (quietPanel) quietPanel.inert = asking;
    // A chat opened afresh is placed as he left it on this phone (rule 4); none saved: the newest.
    if (quiet && quietPanel && !carried) QuietChat.keeper(quietPanel).opening = loadPlace(quietKey(g));
    if (quiet && quietPanel) drawQuiet(quietPanel, g, quiet, said, { fetched: true });
    // A change that came while this sheet was on its way had no panel to land in.
    if (!cached && !missed && quietStale()) quietArrived().catch(() => {});
    // A tap on the dimmed backdrop closes it.
    sheet.onclick = (e) => {
      if (e.target === sheet) closeSheet();
    };
    // Scrolling the chat never moves the sheet (2026-11-20): only its handle and header drag it.
    if (typeof SheetDrag !== "undefined") SheetDrag.attach({ body, handles: [body.querySelector(".sheet-head")], onClose: closeSheet, reducedMotion: () => matchMedia("(prefers-reduced-motion: reduce)").matches, contentPull: !parts.chat });
    if (!thread) (body.querySelector(".ask-first") || body.querySelector(".sheet-close"))?.focus({ preventScroll: true });
    flashAbout(body, about);
    // A push about a thread's reply opens that thread, once: a later redraw of the sheet leaves it as he left it.
    const reply = Number(about.reply);
    if (quiet && Number.isInteger(reply) && reply > 0 && !about.replyOpened) {
      about.replyOpened = true;
      openReplies(g, reply);
    }
    // A push about one of its messages lands on it, once, in the chat or its thread; one not in the feed yet lands when a later fetch draws it.
    const seq = Number(about.seq);
    if (quiet && Number.isInteger(seq) && seq > 0 && !about.seqLanded) {
      about.seqLanded = true;
      pushLanding = { key: quietKey(g), g, seq, until: Date.now() + LANDING_MS };
      landSoon();
    }
  }

  // { key, g, seq, until }: a push's message waiting for its chat or thread to draw it (openGolem).
  let pushLanding = null;
  // His own move in the sheet (a tap, a scroll, a key) wins over a landing still waiting.
  for (const type of ["pointerdown", "wheel", "keydown"]) sheet.addEventListener(type, () => (pushLanding = null), { capture: true, passive: true });
  /** Lands a push's message once the drawing in progress is done, so a draw's own placing never moves the chat off it after. */
  function landSoon() {
    if (!pushLanding || pushLanding.queued) return;
    pushLanding.queued = true;
    queueMicrotask(() => {
      if (pushLanding) pushLanding.queued = false;
      landPush();
    });
  }

  /** The push's message, scrolled to the middle and marked: in its thread (opened first) or the main chat. Waits while the feed lacks it, up to LANDING_MS; then the chat stays as it opened. */
  function landPush() {
    const want = pushLanding;
    if (!want || sheet.hidden || quietShown?.key !== want.key) return;
    if (Date.now() > want.until) {
      pushLanding = null;
      return;
    }
    const at = ChatThreads.landing(quietShown.view, want.seq);
    if (!at) return;
    pushLanding = null;
    if (at.thread && !(repliesOpen?.key === want.key && repliesOpen.root === at.thread)) openReplies(want.g, at.thread);
    if (at.thread && repliesOpen?.root !== at.thread) return;
    const panel = at.thread ? repliesOpen.panel : document.getElementById("sheet-quiet");
    // Not drawn there yet (the thread waits on its feed): tried again on the next draw.
    if (!panel || !revealBubble(panel, want.seq)) {
      pushLanding = want;
      return;
    }
    if (at.thread) repliesOpen.landed = true;
    // Landed behind an open question: placing the chat once it clears would move it off the message (G-110).
    else if (panel.chatKeeper) panel.chatKeeper.opening = null;
  }

  /** A push's ask or message in the open sheet: scrolled to the middle, its border flashing a moment so the eye lands there. */
  function flashAbout(body, { ask, said }) {
    const target = (ask && body.querySelector(`[data-ask="${CSS.escape(ask)}"]`)) || (said && body.querySelector(`[data-said="${CSS.escape(said)}"]`));
    if (!target) return;
    // A bubble a push points at is read where it is: the chat stops following the newest.
    const chat = target.closest("#sheet-quiet")?.chatKeeper;
    if (chat) chat.pinned = false;
    // In the chat at once: a smooth scroll starting at the end would read as staying there.
    target.scrollIntoView({ block: "center", behavior: chat || matchMedia("(prefers-reduced-motion: reduce)").matches ? "auto" : "smooth" });
    target.classList.remove("flash");
    void target.offsetWidth; // a second push for the same item flashes again
    target.classList.add("flash");
    target.addEventListener("animationend", () => target.classList.remove("flash"), { once: true });
  }

  const HISTORY_SHOWN = 20;
  const clockTime = (iso) => new Date(iso).toLocaleTimeString([], { hour: "numeric", minute: "2-digit" });
  const dayTime = (iso) => (dayHeading(iso) === "Today" ? clockTime(iso) : `${dayHeading(iso)} ${clockTime(iso)}`);
  function dayHeading(iso) {
    const day = new Date(iso).toDateString();
    const today = new Date();
    if (day === today.toDateString()) return "Today";
    if (day === new Date(today.getFullYear(), today.getMonth(), today.getDate() - 1).toDateString()) return "Yesterday";
    return new Date(iso).toLocaleDateString([], { weekday: "short", month: "short", day: "numeric" });
  }
  // Rows recorded before the hub kept "attention" are read from their state.
  const attentionOf = (e) => e.attention ?? (e.state === "blocked" ? "blocked" : e.state === "done" ? "done" : "");
  const rowLabel = (e) => (attentionOf(e) === "blocked" && e.state !== "blocked" ? "Needs you" : STATE_LABEL[e.state] || e.state);

  /** History oldest first, made readable: a repeat of the row before goes, and a change with no status line or new step folds into the row before it that has words. */
  function foldHistory(list) {
    const rows = [];
    for (const e of list) {
      const prev = rows[rows.length - 1];
      const sameStep = (e.step ?? null) === (prev?.step ?? null);
      const lastAttention = prev && attentionOf(prev.flips.at(-1) || prev);
      if (prev && e.status === prev.status && sameStep && attentionOf(e) === lastAttention) continue;
      // Needing you, then back to the same words: one row with its flips, not the words twice.
      if (prev && prev.status && (!e.status || e.status === prev.status) && sameStep) {
        if (attentionOf(e) !== lastAttention) prev.flips.push(e);
        continue;
      }
      rows.push({ ...e, flips: [] });
    }
    return rows;
  }

  function historyRow(r) {
    const words = r.status ? linked(r.status) : r.step ? [`Step: ${r.step}`] : null;
    return h("li", {}, [
      h("time", { datetime: r.at }, `${clockTime(r.at)} · ${rowLabel(r)}`),
      words ? h("div", { class: "status" }, words) : null,
      r.flips.length ? h("div", { class: "flips" }, `then ${r.flips.map((f) => `${rowLabel(f)} ${clockTime(f.at)}`).join(", ")}`) : null,
    ]);
  }

  /** Newest first under day headings, 20 rows at a time. */
  function historyList(history) {
    const rows = foldHistory(history).reverse();
    const list = h("div", { class: "history-days" });
    let shown = HISTORY_SHOWN;
    const draw = () => {
      let day = null;
      let ul = null;
      list.replaceChildren();
      for (const r of rows.slice(0, shown)) {
        if (dayHeading(r.at) !== day) {
          day = dayHeading(r.at);
          ul = h("ul", { class: "history" });
          list.append(h("h4", { class: "day" }, day), ul);
        }
        ul.append(historyRow(r));
      }
      if (rows.length > shown) list.append(h("button", { type: "button", class: "more", onclick: () => { shown += HISTORY_SHOWN; draw(); } }, `Show more (${rows.length - shown})`));
    };
    draw();
    return list;
  }

  /** The chat sheet held inside what the keyboard leaves, so its message row sits on the keyboard and nothing scrolls under it; other sheets stay as they are. */
  function fitChatToKeyboard() {
    const vv = window.visualViewport;
    const chat = !sheet.hidden && sheet.querySelector(":scope > .chat-sheet");
    // From where the app's column ends: a Home Screen app's can end short of innerHeight (frame.js).
    const frameBottom = chat && Frame.frameBottom(document.getElementById("app").getBoundingClientRect().bottom, window.innerHeight);
    const typing = Boolean(chat && document.activeElement?.closest(".chat-sheet form.message, .replies-view form.message"));
    const fit = chat && vv ? QuietChat.keyboard({ frameBottom, height: vv.height, offsetTop: vv.offsetTop, scale: vv.scale, typing }) : { open: false, top: 0, bottom: 0 };
    const opened = fit.open && !sheet.classList.contains("keyboard");
    sheet.classList.toggle("keyboard", fit.open);
    sheet.style.setProperty("--vv-top", `${fit.top}px`);
    sheet.style.setProperty("--vv-bottom", `${fit.bottom}px`);
    // At the newest, it stays in sight as the keyboard comes up and the conversation shrinks (its keeper also sees the resize); scrolled up, it stays put.
    if (opened) document.getElementById("sheet-quiet")?.chatKeeper?.follow();
  }
  // Leaving the app saves the chat's place; back in front, it is placed as on opening once its feed is fetched again (rule 4).
  document.addEventListener("visibilitychange", async () => {
    if (document.visibilityState === "visible") quietMissed();
    const panel = !sheet.hidden && document.getElementById("sheet-quiet");
    const keep = panel?.chatKeeper;
    if (!keep) return;
    if (document.visibilityState === "hidden") {
      // Nothing follows while away: what comes is placed on return.
      keep.opening ||= leftAt(panel);
      keep.pinned = false;
      return savePlace(panel);
    }
    await refreshQuiet({ fetch: true }).catch(() => {});
    // The fetch drew nothing (offline, or the sheet drew again): placed with what it has.
    if (keep.opening && panel.isConnected) placeOpened(panel, keep);
  });
  window.addEventListener("pagehide", () => savePlace(document.getElementById("sheet-quiet")));
  window.visualViewport?.addEventListener("resize", fitChatToKeyboard);
  window.visualViewport?.addEventListener("scroll", fitChatToKeyboard);
  // Focus leaving the box can come before the viewport grows back, or with no resize at all.
  sheet.addEventListener("focusin", fitChatToKeyboard);
  sheet.addEventListener("focusout", () => setTimeout(fitChatToKeyboard, 0));

  function closeSheet() {
    stopReading();
    opens.cancel();
    // The next tap opens afresh: a closed sheet's data never stands in for the opening sheet.
    sheetData = null;
    phoneMic?.cancel();
    closeReplies({ focus: false });
    player?.stop();
    savePlace(document.getElementById("sheet-quiet"));
    pushLanding = null;
    sheetGolem = null;
    sheetFocus = null;
    const was = !sheet.hidden;
    sheet.hidden = true;
    sheet.replaceChildren();
    fitChatToKeyboard();
    // A pick or words given in the sheet show on the Fleet copy of that ask too.
    if (was) quietRender();
  }

  // ---------- changelog ----------

  const AREAS = { desktop: "Desktop", phone: "Mobile", fleet: "Fleet" };
  const dismissed = new Set(); // What's new ids dismissed on this page

  function changeItem(e) {
    return h("li", { class: "change", "data-entry": e.id }, [
      h("span", { class: "change-area" }, AREAS[e.area] || e.area),
      h("span", { class: "change-text" }, [e.text, e.missingFrom?.length ? h("span", { class: "note" }, ` Not on ${e.missingFrom.join(", ")} yet.`) : null]),
    ]);
  }

  /** What's new after an update: on Fleet under what needs you, never above it. See all opens the changelog; both record them as seen. */
  function whatsNewCard() {
    // A poll that started before Got it may still carry them: dismissed ids stay hidden.
    const fresh = (feed?.whatsNew || []).filter((e) => !dismissed.has(e.id));
    if (!fresh.length) return [];
    const more = fresh.length - 3;
    return [h("section", { class: "panel whats-new", "aria-label": "What's new" }, [
      h("strong", { class: "whats-new-title" }, "What's new"),
      h("ul", { class: "changes" }, fresh.slice(0, 3).map(changeItem)),
      more > 0 ? h("p", { class: "note" }, `And ${more} more in the changelog.`) : null,
      h("div", { class: "row actions" }, [
        h("button", { type: "button", busy: "Opening…", onclick: () => (markSeen(fresh), openChangelog()) }, "See all changes"),
        h("button", { type: "button", class: "primary", onclick: () => markSeen(fresh) }, "Got it"),
      ]),
    ])];
  }

  async function markSeen(entries) {
    for (const e of entries) dismissed.add(e.id);
    quietRender();
    try {
      const out = await api("POST", "/api/changelog/seen", { ids: entries.map((e) => e.id) });
      feed.whatsNew = out.whatsNew || [];
    } catch (error) {
      toast(error.message, true);
    }
    quietRender();
  }

  /** Every change the paired workshops and the hub have, by day, newest first. */
  async function openChangelog() {
    let entries;
    try {
      entries = (await api("GET", `/api/changelog?surface=${DESKTOP ? "desktop" : "mobile"}`)).entries || [];
    } catch (error) {
      return toast(error.message, true);
    }
    const days = [];
    for (const e of entries) {
      if (days.at(-1)?.date !== e.date) days.push({ date: e.date, entries: [] });
      days.at(-1).entries.push(e);
    }
    const body = h("div", { class: "sheet-body" }, [
      h("div", { class: "sheet-head" }, [h("div", { class: "sheet-grip", "aria-hidden": "true" }), h("h2", { id: "sheet-title" }, "Changelog"), h("div", { class: "card-meta" }, "What changed in Golemworks, newest first")]),
      ...(days.length
        ? days.flatMap((d) => [h("h3", {}, dayHeading(`${d.date}T12:00:00`)), h("ul", { class: "changes" }, d.entries.map(changeItem))])
        : [h("p", { class: "note" }, "No changes recorded yet. A workshop sends its list once it runs a version that has one.")]),
      h("p", {}, h("button", { type: "button", class: "sheet-close", onclick: closeSheet }, "Close")),
    ]);
    closeReplies({ focus: false });
    opens.cancel();
    sheet.replaceChildren(body);
    sheet.hidden = false;
    sheet.onclick = (e) => {
      if (e.target === sheet) closeSheet();
    };
    if (typeof SheetDrag !== "undefined") SheetDrag.attach({ body, handles: [body.querySelector(".sheet-head")], onClose: closeSheet, reducedMotion: () => matchMedia("(prefers-reduced-motion: reduce)").matches });
  }

  /** Mobile's Settings pages, named and ordered as the desktop's (#settings/<id>), each with the groups it holds. */
  const SETTINGS_PAGES = [
    { id: "general", name: "General", parts: ["general"] },
    { id: "overlord", name: "Overlord", parts: ["overlords", "link"] },
    { id: "mobile", name: "Mobile", parts: ["workshops", "install"] },
    { id: "voice", name: "Voice", parts: ["voice"] },
    { id: "account", name: "Account", parts: ["encryption", "device", "services", "requests"] },
    { id: "changelog", name: "Changelog", parts: ["changelog"] },
    { id: "report", name: "Send feedback", parts: ["requests"] },
  ];

  /** One group of Settings: its heading and panels, or nothing when it does not apply. */
  function settingsPart(part) {
    const group = (name, ...nodes) => [h("h2", { class: "group" }, name), ...nodes];
    if (part === "encryption") {
      const encryption = encryptionPanel();
      // A required account never sees encryption by name: its group is the devices list (README "Encryption devices").
      return encryption ? [h("h2", { class: "group", id: "encryption" }, feed.encryption?.state === "required" ? "Your devices" : "Encryption"), encryption] : [];
    }
    if (part === "general") return [h("div", { class: "panel stack" }, [h("div", { "data-tour": "notifications" }, [pushRow()]), themeRow(), textSizeRow(), tourRow()])];
    if (part === "overlords") {
      if (!feed.workshops.length) return group("Overlords", h("p", { class: "note" }, DESKTOP ? "No overlords yet: pair a workshop below." : "No overlords yet: pair a workshop under Settings > Mobile."));
      return group("Overlords", h("p", { class: "note" }, "Drag to rank: rank orders the overlords at the top of Fleet. Only an overlord needing you sends a notification; a golem's need goes to its overlord."), rankList());
    }
    if (part === "workshops") return group("Workshops", h("div", { "data-tour": "workshops" }, workshopsPanel()));
    // The phone shows a computer how to install Golemworks; the desktop app is installed already.
    if (part === "install" && !DESKTOP && downloads?.refunded) return [h("h2", { class: "group", id: "install" }, "Install on a computer"), h("div", { class: "panel stack" }, [h("p", { class: "note" }, "This license was refunded, so it installs nothing, pairs no computer and gets no updates.")])];
    if (part === "install") return !DESKTOP && (downloads?.installable.windows || downloads?.installable.mac) ? [h("h2", { class: "group", id: "install", "data-tour": "install" }, "Install on a computer"), installPanel()] : [];
    if (part === "link") return link && link.workshops.length > 1 ? group("Workshop link", linkPanel()) : [];
    if (part === "voice") return voices ? [h("div", { class: "panel stack" }, [voiceRow()])] : [];
    if (part === "device") return group(DESKTOP ? "Passkeys" : "This device", phonePanel());
    if (part === "services") return services?.length ? group("Services", servicesPanel()) : [];
    // The operator's Admin: every account, ban and unban, and the log of them (README "Banning an account").
    if (part === "accounts") return operator ? group("Accounts", accountsPanel()) : [];
    // Send a request (public/requests.js), also the Send feedback page: a hub not set up for requests says so instead of showing nothing.
    if (part === "requests") return me && requestForm ? [h("h2", { class: "group", id: "requests" }, "Send a request"), me.requests ? requestForm.panel() : requestForm.off(me.operator)] : [];
    const changes = h("div", { class: "panel stack" }, [h("p", { class: "note" }, "What changed in Golemworks on the desktop, in Mobile and in the fleet."), h("button", { type: "button", busy: "Opening…", onclick: openChangelog }, "See what changed")]);
    return DESKTOP ? group("Changelog", changes) : [changes];
  }

  /** Settings > General's welcome and Things to try, the place the welcome's last-but-one step lights. */
  function tourRow() {
    return h("div", { class: "stack", "data-tour": "settings-welcome" }, [
      h("div", { class: "row" }, [h("div", { class: "grow" }, [h("span", { class: "rank-name" }, "Welcome"), h("span", { class: "note" }, "A walkthrough of the real controls, one at a time.")]), h("button", { type: "button", class: "small", onclick: () => startTour() }, "Show the welcome")]),
      h("div", { class: "row" }, [h("div", { class: "grow" }, [h("span", { class: "rank-name" }, "Feature guide"), h("span", { class: "note" }, "Everything Mobile does, one line each, with Show me.")]), h("button", { type: "button", class: "small", "data-tour": "feature-guide", onclick: featureGuide }, "Feature guide")]),
      h("div", { class: "row" }, [h("div", { class: "grow" }, [h("span", { class: "rank-name" }, "Things to try"), h("span", { class: "note" }, "Starter jobs for the Overlord, one tap each.")]), h("button", { type: "button", class: "small", onclick: thingsToTry }, "Things to try")]),
    ]);
  }

  // Show me: closes the guide and walks there; a control this account lacks (no Overlord up yet) says so.
  async function showFeature(feature) {
    closeSheet();
    const shown = await Tour.showMe(tourContext(), feature.show, `${feature.name}: ${feature.line}`);
    if (shown === false) toast(`${feature.name} is not in Mobile for this account yet.`);
  }

  /** The Feature guide (README "Feature guide"): the golemworks user guide's phone features (public/features.js), by topic, each with Show me and Read more. */
  function featureGuide() {
    const groups = new Map();
    for (const feature of typeof FEATURES === "undefined" ? [] : FEATURES.list) groups.set(feature.title, [...(groups.get(feature.title) || []), feature]);
    const row = (feature) =>
      h("div", { class: "feature-row" }, [
        h("div", { class: "feature-text" }, [h("strong", {}, feature.name), h("span", {}, feature.line)]),
        h("div", { class: "feature-actions" }, [
          h("button", { type: "button", class: "small feature-show", onclick: () => showFeature(feature) }, "Show me"),
          h("a", { href: `${FEATURES.guide}${feature.topic}.html`, target: "_blank", rel: "noopener" }, "Read more"),
        ]),
      ]);
    showSheet([
      h("h2", { id: "sheet-title" }, "Feature guide"),
      h("p", { class: "note" }, "Everything Mobile does, one line each. Show me takes you there; Read more opens its page in the user guide."),
      h("div", { class: "features-list" }, [...groups].map(([title, items]) => h("section", { class: "features-group" }, [h("h3", {}, title), ...items.map(row)]))),
      h("p", {}, h("button", { type: "button", class: "sheet-close", onclick: closeSheet }, "Close")),
    ]);
  }

  /** The welcome's starter jobs (Tour.JOBS) in a sheet: one tap types a job into the Overlord's Chat, never sent. */
  function thingsToTry() {
    const jobs = h("div", { class: "things-list" }, Tour.JOBS.map((job) => h("button", { type: "button", class: job.key === "own" ? "" : "primary", onclick: () => tryJob(job) }, job.label)));
    showSheet([h("h2", { id: "sheet-title" }, "Things to try"), h("p", { class: "note" }, "One tap types the job into the Overlord's Chat. Fill in the blanks, then send it."), jobs, h("p", {}, h("button", { type: "button", class: "sheet-close", onclick: closeSheet }, "Close"))]);
  }

  // A picked job: the Overlord's Chat with its words in the box ("Write my own": as the box was).
  async function tryJob(job) {
    closeSheet();
    const opened = await openOverlordChat({ prefill: job.text, replace: Boolean(job.text) }).catch(() => false);
    if (!opened) toast("The Overlord is not up yet. Things to try works once it shows on Fleet.");
  }

  /** What the welcome and Show me need from the app (public/tour.js start's context): screens, the Overlord's Chat, the account's features. */
  function tourContext() {
    // The tour's screens replace the entry, so a Settings page's back arrow goes to the list.
    const go = (hash) => (history.replaceState({ underList: false }, "", hash), route());
    const paired = () => Boolean(feed?.workshops.length);
    const needs = {
      workshop: paired,
      "no-workshop": () => !paired(),
      overlord: () => Boolean(overlordRows().some((row) => row.golem)),
      // The mic step only for a mic this phone can use: the hub's Whisper, or its own recognizer once it has worked here.
      mic: () => typeof PhoneMic !== "undefined" && PhoneMic.usable({ me, desktop: DESKTOP }),
    };
    return {
      h,
      go,
      done: (key) => key === "notify" && typeof Notification !== "undefined" && Notification.permission === "granted" && subscribed === true,
      has: (need) => Boolean(needs[need]?.()),
      // The Chat steps open the Overlord's Chat for real; a later step's screen change closes it.
      openChat: () => openOverlordChat().catch(() => {}),
      closeChat: closeSheet,
      chatOpen: () => !sheet.hidden && Boolean(sheet.querySelector('[data-tour="chat"]')),
      onClose: showBanner,
      // A picked job lands in the Overlord's Chat with its words ready, as on the computer; Skip leaves the screen as it was.
      onEnd: (how, job) => job && tryJob(job),
    };
  }

  // first: it opened unasked on a new device, where nothing in What's new is new to its user.
  function startTour({ first = false } = {}) {
    if (first && feed?.whatsNew?.length) markSeen(feed.whatsNew);
    Tour.start(tourContext());
    showBanner();
  }

  /** The list of pages (#settings); Account is marked while a device or a passkey waits on an answer there. */
  function settingsList() {
    const waiting = Boolean(enroll?.view()?.next || passkeys?.some((p) => p.pending));
    return h("nav", { class: "panel settings-pages", "aria-label": "Settings pages" }, SETTINGS_PAGES.filter((p) => p.id !== "voice" || voices).map((p) => h("a", { href: `#settings/${p.id}`, "data-tour": `settings-${p.id}` }, [
      h("span", { class: "grow" }, p.name),
      p.id === "account" && waiting ? h("span", { class: "needs-mark" }, "Needs you") : null,
      h("span", { class: "chevron", "aria-hidden": "true" }, "›"),
    ])));
  }

  /** The Settings screen (#settings, or the older #overlords): the phone's list of pages or the open page; the desktop app's Account view is one page, Encryption first. */
  function overlordsView() {
    // Before the feed: a feed that will not load is a thing to report.
    if (!DESKTOP && settingsPage === "report") return reportView();
    if (!feed) return loading();
    if (DESKTOP) return ["encryption", "overlords", "workshops", "link", "services", "device", "requests", "changelog"].flatMap(settingsPart);
    const page = SETTINGS_PAGES.find((p) => p.id === settingsPage);
    // The phone's More tab: the Settings pages under their own heading, so "Settings > Mobile" still reads true.
    return page ? page.parts.flatMap(settingsPart) : [h("h2", { class: "group" }, "Settings"), settingsList()];
  }

  /** Puts the fresh Your requests list on an open Send feedback page, leaving the form as it is. */
  function showRequests() {
    if (!onReport() || !me?.signedIn) return;
    const old = document.getElementById("your-requests-panel");
    const next = requestForm.mine();
    if (old && next) old.replaceWith(next);
    else if (next) main.append(next);
    else old?.remove();
  }

  const onReport = () => DESKTOP_REPORT || (screen === "overlords" && settingsPage === "report");

  /** Send feedback, on the phone and the desktop: the form, then what became of the account's own requests. */
  function reportView() {
    return [...settingsPart("requests").slice(1), me?.requests ? requestForm?.mine() : null].filter(Boolean);
  }

  /** The Admin screen (#admin; the desktop's ?page=admin): every account, sign-up links and the Ban log, for the hub's operator only; on a phone, Stats too, behind an Accounts | Stats switch (the desktop app has its own Admin > Stats). The hub checks each route again. */
  function adminView() {
    if (!operator && !me?.operator) return [h("p", { class: "note" }, "Admin is for the person who runs this hub.")];
    if (DESKTOP) return operator ? settingsPart("accounts") : loading();
    const part = adminPart();
    const pick = (value, label) => h("button", { type: "button", "aria-pressed": String(part === value), "data-admin": value, onclick: () => (keepAdminPart(value), value === "stats" && loadStats(), render()) }, label);
    const head = h("div", { class: "segments admin-switch", role: "group", "aria-label": "Admin" }, [pick("accounts", "Accounts"), pick("stats", "Stats")]);
    if (part === "stats") return [head, statsView()];
    return [head, ...(operator ? settingsPart("accounts") : [loading()])];
  }

  // Admin's switch on a phone, kept on it: Accounts (before any) or Stats.
  const ADMIN_PART_KEY = "gwh-admin-part";
  function adminPart() {
    let saved = null;
    try {
      saved = storage()?.getItem(ADMIN_PART_KEY);
    } catch {}
    return saved === "stats" ? "stats" : "accounts";
  }
  function keepAdminPart(part) {
    try {
      storage()?.setItem(ADMIN_PART_KEY, part);
    } catch {}
  }
  const onAdminStats = () => !DESKTOP && screen === "admin" && me?.operator && adminPart() === "stats";

  // ---------- Admin > Stats ----------

  // Each encrypted workshop's Stats as this phone opened them: { report, at }, { problem } or null (none sent yet); golemd sends them only from the operator's workshops.
  let stats = null; // { [workshopId]: ... }
  let statsAsk = 0;
  const statsShown = {}; // each workshop's page (the rows, one row's detail or Compare) and its choices; kept while the app is open
  // Hide change lines, kept on this phone for every workshop's charts.
  const STATS_LINES_KEY = "gwh-stats-hide-lines";
  let statsLinesHere = null; // the choice while the app is open, where storage fails
  const statsLines = {
    get hidden() {
      if (statsLinesHere !== null) return statsLinesHere;
      try {
        return storage()?.getItem(STATS_LINES_KEY) === "1";
      } catch {
        return false;
      }
    },
    hide(on) {
      statsLinesHere = Boolean(on);
      try {
        if (on) storage()?.setItem(STATS_LINES_KEY, "1");
        else storage()?.removeItem(STATS_LINES_KEY);
      } catch {}
    },
  };

  const STATS_FILTERS_KEY = "gwh-stats-filters";
  let statsPicksHere = null; // the picks while the app is open, where storage fails
  const statsFilters = {
    get picks() {
      if (statsPicksHere) return statsPicksHere;
      try {
        return JSON.parse(storage()?.getItem(STATS_FILTERS_KEY) || "{}") || {};
      } catch {
        return {};
      }
    },
    keep(picks) {
      statsPicksHere = StatsSums.active(picks);
      try {
        if (Object.keys(statsPicksHere).length) storage()?.setItem(STATS_FILTERS_KEY, JSON.stringify(statsPicksHere));
        else storage()?.removeItem(STATS_FILTERS_KEY);
      } catch {}
    },
  };

  /** Fetches and opens every encrypted workshop's Stats record; a plaintext workshop sends none, so it is not asked. */
  async function loadStats() {
    if (!feed || !me?.operator) return;
    const ask = ++statsAsk;
    const byWorkshop = {};
    const encrypted = feed.workshops.filter((w) => sealedWorkshop(w.id));
    try {
      const settled = await Promise.allSettled(
        encrypted.map(async (w) => {
          if (!sealed) return { problem: "Mobile here cannot open encrypted lists" };
          const openedFrom = async (query) => sealed.stats(feed.accountId, w.id, await api("GET", `/api/operator/stats/${encodeURIComponent(w.id)}${query}`));
          let opened = await openedFrom(sealed.readsPackedStats ? "?form=packed" : "");
          // A packed record that does not open here: the current one may.
          if (opened?.problem && sealed.readsPackedStats) opened = await openedFrom("");
          if (!opened?.body) return opened;
          const report = StatsView.expand(opened.body);
          return report ? { report } : { problem: "Stats came in a shape this app does not read; update the workshop and this app" };
        }),
      );
      // One answer per workshop: a failed fetch is that workshop's problem, and a signed-out one starts over.
      for (const [i, r] of settled.entries()) {
        if (r.status === "rejected" && r.reason?.status === 401) return start();
        byWorkshop[encrypted[i].id] = r.status === "fulfilled" ? r.value : { problem: r.reason?.message || String(r.reason) };
      }
    } catch (error) {
      for (const w of encrypted) byWorkshop[w.id] ||= { problem: error.message };
    }
    // A later fetch (a new record) wins over one begun before it.
    if (ask !== statsAsk) return;
    stats = byWorkshop;
    if (onAdminStats()) quietRender();
  }

  /** After a tap on Stats: the screen again, at the top on a new page, with focus on the control asked for (inside that workshop's Stats). */
  function statsRedraw(workshopId, { top = false, focus = null } = {}) {
    render();
    if (top) main.scrollTop = 0;
    if (focus) main.querySelector(`[data-workshop="${CSS.escape(workshopId)}"] ${focus}`)?.focus({ preventScroll: !top });
  }

  function statsView() {
    if (!feed || !stats) return loading();
    const encrypted = feed.workshops.filter((w) => sealedWorkshop(w.id));
    const sent = encrypted.filter((w) => stats[w.id]);
    const out = h("div", { class: "admin-stats" });
    for (const w of sent) {
      const workshopStats = stats[w.id];
      if (sent.length > 1) out.append(h("h2", { class: "group" }, w.name));
      if (workshopStats.problem) out.append(h("p", { class: "note" }, `Stats from ${w.name} did not open: ${workshopStats.problem}.`));
      else {
        if (w.online === false) out.append(h("p", { class: "note" }, `${w.name} is offline: these are the Stats it sent last.`));
        statsShown[w.id] ||= StatsView.newView();
        const box = h("div", { "data-workshop": w.id }, [StatsView.screen(h, workshopStats.report, statsShown[w.id], (to = {}) => statsRedraw(w.id, to), statsLines, statsFilters)]);
        out.append(box);
      }
    }
    if (!sent.length) out.append(h("div", { class: "empty" }, [h("strong", {}, "No Stats yet"), encrypted.length ? "golemd sends them from the encrypted workshop where your account runs this hub, every 15 minutes once it runs a version that has them." : "Stats come to Mobile only encrypted: set up encryption in Settings > Account."]));
    return out;
  }

  /** The header's back arrow on a Settings page: the history entry behind it when that is the list, else the list in its place. */
  function backToSettings() {
    if (history.state?.underList) history.back();
    else location.replace("#settings");
  }

  function rankList() {
    const list = h("ol", { class: "rank-list" });
    const items = feed.workshops.map((w, i) => {
      const item = h("li", { class: "rank-item", "data-id": w.id }, [
        h("span", { class: "handle", "aria-hidden": "true" }, "⠿"),
        h("span", { class: "rank-no" }, String(w.rank)),
        h("div", { class: "grow" }, [h("span", { class: "rank-name" }, `${w.overlord?.name || "Overlord"} · ${w.name}`)]),
        h("button", { class: "move", type: "button", "aria-label": `Move ${w.name} up`, disabled: i === 0, onclick: () => move(w.id, -1) }, "▲"),
        h("button", { class: "move", type: "button", "aria-label": `Move ${w.name} down`, disabled: i === feed.workshops.length - 1, onclick: () => move(w.id, 1) }, "▼"),
      ]);
      dragOn(item, list, (order) => order.join() !== feed.workshops.map((w) => w.id).join() && saveOrder(order));
      return item;
    });
    list.append(...items);
    return list;
  }

  async function saveOrder(order) {
    try {
      feed = await api("PUT", "/api/overlords", { order });
    } catch (error) {
      toast(error.message, true);
    }
    render();
  }

  function move(id, by) {
    const order = feed.workshops.map((w) => w.id);
    const i = order.indexOf(id);
    order.splice(i, 1);
    order.splice(Math.max(0, Math.min(order.length, i + by)), 0, id);
    saveOrder(order);
  }

  /** Drag by the handle (touch or mouse): the item follows the finger and the list reorders under it; drop(order) gets each row's data-id or data-key as they lie. */
  function dragOn(item, list, drop) {
    const handle = item.querySelector(".handle");
    handle.addEventListener("pointerdown", (down) => {
      down.preventDefault();
      handle.setPointerCapture(down.pointerId);
      heldRow = item;
      item.classList.add("dragging");
      const grab = down.clientY - item.getBoundingClientRect().top;
      let offset = 0;
      // From where the row lies now, not where it began: each row it passes, or a scroll, shifts it.
      const follow = (e) => {
        offset += e.clientY - grab - item.getBoundingClientRect().top;
        item.style.transform = `translateY(${offset}px)`;
      };
      const onMove = (e) => {
        follow(e);
        const siblings = [...list.children].filter((n) => n !== item);
        const mid = item.getBoundingClientRect().top + item.offsetHeight / 2;
        const before = siblings.find((n) => mid < n.getBoundingClientRect().top + n.offsetHeight / 2);
        const at = before || null;
        if (at !== item.nextSibling) {
          // The rows around it move, never the held one: taken out of the page, even to go back in, it loses the pointer.
          if (at && item.compareDocumentPosition(at) & Node.DOCUMENT_POSITION_PRECEDING) {
            const stop = at.previousSibling;
            while (item.previousSibling !== stop) list.insertBefore(item.previousSibling, item.nextSibling);
          } else while (item.nextSibling !== at) list.insertBefore(item.nextSibling, item);
          follow(e);
        }
      };
      const onUp = () => {
        handle.removeEventListener("pointermove", onMove);
        item.classList.remove("dragging");
        heldRow = null;
        item.style.transform = "";
        drop([...list.children].map((n) => n.dataset.id || n.dataset.key));
      };
      handle.addEventListener("pointermove", onMove);
      handle.addEventListener("pointerup", onUp, { once: true });
      handle.addEventListener("pointercancel", onUp, { once: true });
    });
  }

  /** A workshop's link in Settings > Mobile: connected (or stale), offline since when, or never connected since it paired. */
  function workshopLink(w) {
    if (w.online) return w.stale ? `Connected, not updating (${w.stale})` : "Connected";
    return w.lastSeenAt ? `Offline, seen ${ago(w.lastSeenAt)}` : "Not connected yet";
  }

  /** Paired here but never connected: the computer may not have got the hub's answer, and its setup then still says it isn't paired. */
  function neverConnectedAdvice(w) {
    if (w.online || w.lastSeenAt) return null;
    return "If this computer still says it isn't paired after a minute, revoke it here, then press Pair a workshop for a new code and enter it on the computer again.";
  }

  function workshopsPanel() {
    const panel = h("div", { class: "panel stack" });
    if (pairing && Date.parse(pairing.expiresAt) > Date.now()) {
      panel.append(
        h("div", { class: "note" }, "On the desktop: Settings > Mobile, enter this hub's address and the code."),
        h("div", { class: "code", "aria-label": `Pairing code ${pairing.code.split("").join(" ")}` }, pairing.code),
        h("div", { class: "note" }, `${HUB || location.origin} · expires ${new Date(pairing.expiresAt).toLocaleTimeString([], { hour: "numeric", minute: "2-digit" })}, works once`),
      );
    } else if (downloads?.refunded) {
      panel.append(h("p", { class: "note" }, "This license was refunded, so it pairs no computer."));
    } else {
      panel.append(h("button", { type: "button", class: "primary", "data-tour": "pair-workshop", busy: "Pairing…", onclick: newCode }, "Pair a workshop"));
    }
    if (workshops?.length) {
      panel.append(h("ul", { class: "list" }, workshops.map((w) => {
        const info = feed?.workshops.find((f) => f.id === w.id);
        return h("li", { class: "workshop-row" }, [
          h("div", { class: "grow" }, [
            h("span", { class: "rank-name" }, w.name),
            h("span", { class: "note" }, `${workshopLink(w)} · paired ${new Date(w.createdAt).toLocaleDateString()}`),
            neverConnectedAdvice(w) && h("span", { class: "note", "data-never-connected": "" }, neverConnectedAdvice(w)),
            h("span", { class: "note version-line" }, versionLine(info)),
            autoUpdateSwitch(w, info),
            namesOnlySwitches(w, info),
            workspaceOrderArrows(w, info),
          ]),
          h("button", { type: "button", class: "small danger", busy: { label: "Revoking…", key: `revoke-workshop:${w.id}` }, onclick: () => revoke(w) }, "Revoke"),
        ]);
      })));
    }
    return panel;
  }

  /** Deployed apps that file tasks with their own token: a golem makes one from a workshop; Revoke (Face ID) stops it filing. */
  /** Install commands (README "Downloads"): each holds its own download token, shown once, for 24 hours and 3 downloads. */
  function installPanel() {
    const { windows, mac } = downloads.installable;
    const page = `${HUB || location.origin}/download`;
    const panel = h("div", { class: "panel stack" }, [h("p", { class: "note" }, ["Step by step, with what the computer needs first: ", h("a", { href: "#start", "data-start-link": "" }, "Set up your computer"), "."]), h("p", { class: "note" }, `Run the command on the computer: ${[windows ? "in PowerShell on Windows" : null, mac ? "in Terminal on a Mac" : null].filter(Boolean).join(", or ")}. It installs Golemworks without an admin prompt; then pair it above. Each command works for 24 hours and 3 downloads.`), h("p", { class: "note" }, ["Builds and a setup guide: on the computer, sign in to Mobile in its browser, then open ", h("a", { href: page, target: "_blank", rel: "noopener" }, page.replace(/^https?:\/\//, "")), "."])]);
    const shown = shownInstallCommand();
    if (shown) {
      for (const [label, command, on] of [["Windows (PowerShell)", shown.windows, windows], ["Mac (Terminal)", shown.mac, mac]]) {
        if (!on) continue;
        panel.append(h("div", { class: "row" }, [
          h("div", { class: "grow stack" }, [h("span", { class: "rank-name" }, label), h("span", { class: "invite-url" }, command)]),
          h("button", { type: "button", class: "small", onclick: () => copyCommand(command) }, "Copy"),
        ]));
      }
    }
    const open = downloads.commands.filter((c) => c.state === "open");
    if (open.length) {
      panel.append(h("ul", { class: "list" }, open.map((c) => h("li", {}, [
        h("div", { class: "grow" }, [h("span", { class: "rank-name" }, c.id === shown?.id ? "This command" : "An earlier command"), h("span", { class: "note" }, `${c.uses} of ${c.maxUses} downloads · until ${new Date(c.expiresAt).toLocaleString([], { weekday: "short", hour: "numeric", minute: "2-digit" })}`)]),
        h("button", { type: "button", class: "small danger", busy: { label: "Revoking…", key: `revoke-install:${c.id}` }, onclick: () => revokeInstall(c) }, "Revoke"),
      ]))));
    }
    panel.append(h("div", { class: "row" }, [h("button", { type: "button", class: `small${shown ? "" : " primary"}`, busy: { label: "Making a command…", key: "install-command" }, onclick: newInstallCommand }, shown ? "Show a new command" : "Show install command")]));
    return panel;
  }

  /** The install command shown here, while it is still open on the hub. */
  function shownInstallCommand() {
    return installCommand && Date.parse(installCommand.expiresAt) > Date.now() && downloads?.commands.some((c) => c.id === installCommand.id && c.state === "open") ? installCommand : null;
  }

  const START_PLATFORM_KEY = "golemworks-start-platform"; // the computer picked on Set up your computer, in this browser

  /** Set up your computer (#start, public/get-started.js): from a new account to a paired, approved computer. */
  function startView() {
    if (!listsLoaded) return loading();
    const device = GetStarted.deviceOf(navigator.userAgent, navigator.maxTouchPoints || 0);
    let platform = device.platform;
    try {
      platform = localStorage.getItem(START_PLATFORM_KEY) || platform;
    } catch {}
    const live = pairing && Date.parse(pairing.expiresAt) > Date.now() ? pairing : null;
    return GetStarted.view({
      h,
      step: startStep,
      computer: device.computer,
      platform,
      setPlatform: (p) => {
        try {
          localStorage.setItem(START_PLATFORM_KEY, p);
        } catch {}
        render();
      },
      address: GetStarted.addressOf(location),
      install: { loaded: Boolean(downloads), retry: () => refreshLists().then(render), refunded: Boolean(downloads?.refunded), installable: downloads?.installable, command: shownInstallCommand(), show: newInstallCommand, copy: copyCommand, page: `${HUB || location.origin}/download`, here: startHere, showHere: () => ((startHere = true), render()) },
      pair: { workshops, pairing: live && { code: live.code, hub: HUB || location.origin, until: new Date(live.expiresAt).toLocaleTimeString([], { hour: "numeric", minute: "2-digit" }) }, newCode },
      go: (key) => (location.hash = `#start/${key}`),
      open: (hash) => (location.hash = hash),
      finish: () => (location.hash = "#fleet"),
    });
  }

  async function newInstallCommand() {
    try {
      const made = await api("POST", "/api/downloads");
      installCommand = { id: made.id, windows: made.windows, mac: made.mac, expiresAt: made.expiresAt };
      downloads = { installable: made.installable, commands: made.commands };
    } catch (error) {
      toast(error.message, true);
    }
    render();
  }

  async function copyCommand(command) {
    try {
      await navigator.clipboard.writeText(command);
      toast("Copied. Paste it on the computer.");
    } catch {
      toast("Could not copy: press and hold the command to select it.", true);
    }
  }

  /** True only when the clipboard took the text; never throws. */
  async function tryCopy(text) {
    try {
      await navigator.clipboard.writeText(text);
      return true;
    } catch {
      return false;
    }
  }

  /** A link's Copy button: the write starts inside the tap, as iOS requires; refused, the link is selected for the phone's own Copy. */
  async function copyLink(url, shown, said, failed = "Could not copy. Press and hold the link, then tap Copy.") {
    if (await tryCopy(url)) {
      toast(said);
      return true;
    }
    getSelection()?.selectAllChildren(shown);
    toast(failed, true);
    return false;
  }

  /** A just-made link (`made`: signupLink or invite) with its own Copy button; a copy that works marks it copied. */
  function linkRow(made, note, said) {
    const shown = h("span", { class: "invite-url" }, made.url);
    return h("div", { class: "row" }, [
      h("div", { class: "grow stack" }, [h("span", { class: "note" }, note), shown]),
      h("button", { type: "button", class: "small", onclick: () => copyLink(made.url, shown, said).then((ok) => ok && ((made.copied = true), render())) }, "Copy"),
    ]);
  }

  async function revokeInstall(c) {
    if (!confirm("Revoke this install command? It downloads nothing after this.")) return;
    try {
      downloads = await api("DELETE", `/api/downloads/${encodeURIComponent(c.id)}`);
      if (installCommand?.id === c.id) installCommand = null;
      toast("Install command revoked.");
    } catch (error) {
      toast(error.message, true);
    }
    render();
  }

  function servicesPanel() {
    return h("div", { class: "panel stack" }, [
      h("p", { class: "note" }, "Apps that file tasks for you. Each token files tasks and does nothing else."),
      h("ul", { class: "list" }, services.map((svc) => h("li", {}, [
        h("div", { class: "grow" }, [
          h("span", { class: "rank-name" }, svc.name),
          h("span", { class: "note" }, svc.revokedAt ? `Revoked ${ago(svc.revokedAt)}` : `${svc.lastUsedAt ? `Filed ${ago(svc.lastUsedAt)}` : "Nothing filed yet"} · made ${new Date(svc.createdAt).toLocaleDateString()}${svc.createdBy ? ` by ${svc.createdBy}` : ""}`),
        ]),
        svc.revokedAt ? null : h("button", { type: "button", class: "small danger", busy: { label: "Revoking…", key: `revoke-service:${svc.id}` }, onclick: () => revokeService(svc) }, "Revoke"),
      ]))),
    ]);
  }

  /** One page of an Admin list (its id is its key) and the pager under it. */
  function pagedList(id, label, items, row) {
    const page = ListPager.page(id, [{ items }]);
    const bar = ListPager.bar(h, page, label, render);
    return [h("ul", { class: "list", id, ...ListPager.top(id) }, page.groups.flatMap((group) => group.items.map(row))), ...(bar ? [bar] : [])];
  }

  /** The hub operator's: how many accounts and what each holds, as counts only, and the sign-up links that make new ones. */
  function accountsPanel() {
    const mb = (bytes) => `${(bytes / 1024 / 1024).toFixed(1)} MB`;
    const named = Invites.view(operator, operatorActs);
    const panel = h("div", { class: "panel stack" }, [
      h("p", { class: "note" }, `${operator.accounts - (operator.bought || 0)} of ${operator.maxAccounts} accounts${operator.bought ? `, plus ${operator.bought} bought (not held to that limit)` : ""}. You see activity counts, never content: the hub cannot read what any account holds.`),
      operator.backups ? h("p", { class: "note", id: "backup-state" }, backupLine(operator.backups)) : null,
      operator.backups?.on && operator.backups.offsite ? h("p", { class: "note", id: "offsite-state" }, offsiteLine(operator.backups.offsite)) : null,
      ...pagedList("accounts", "Accounts", named.accounts, (a) => {
        const r = a.row;
        return h("li", { "data-account": String(r.account) }, [
          h("div", { class: "grow" }, [
            nameButton(a.title, a.name && !DESKTOP ? () => labelSheet(a) : null),
            a.name || a.buyer ? h("span", { class: "note" }, `Account ${r.account} · ${a.joined}${a.note ? ` · “${a.note}”` : ""}`) : h("span", { class: "note" }, a.unopened ? `${a.joined} · its name opens on a device with the account key` : a.joined),
            h("span", { class: "note" }, `${r.workshops} computer${r.workshops === 1 ? "" : "s"} (${r.online} online) · ${r.passkeys} passkey${r.passkeys === 1 ? "" : "s"} · ${r.phones} with notifications · ${mb(r.bytes)} · ${r.encryption === "required" ? "" : `older account: encryption ${r.encryption} · `}${r.lastSeenAt ? `active ${ago(r.lastSeenAt)}` : "not active yet"}`),
            r.daysActive30 === undefined ? null : h("span", { class: "note usage" }, Invites.usageLine(r)),
            r.email && r.email !== a.title ? h("span", { class: "note" }, r.email) : null,
            r.banned ? h("span", { class: "note banned" }, `Banned ${ago(r.banned.at)}${r.banned.reason ? ` · “${r.banned.reason}”` : ""}`) : null,
          ]),
          a.nameable && operatorActs && !DESKTOP ? h("button", { type: "button", class: "small", onclick: () => labelSheet(a) }, "Name it") : null,
          r.yours || DESKTOP ? null : r.banned ? h("button", { type: "button", class: "small", busy: { label: "Unbanning…", key: `unban:${a.row.ref}` }, onclick: () => unbanAccount(a) }, "Unban") : h("button", { type: "button", class: "small danger", onclick: () => banSheet(a) }, "Ban"),
          r.yours || DESKTOP ? null : h("button", { type: "button", class: "small danger", busy: { label: "Deleting…", key: `delete-account:${r.ref}` }, onclick: () => deleteAccount(r) }, "Delete"),
        ]);
      }),
    ]);
    if (operator.appeals?.length) {
      const titles = new Map(named.accounts.map((a) => [a.row.ref, a]));
      panel.append(h("h3", { class: "subgroup" }, "Appeals"));
      // On a computer a golem could read an appeal, a stranger's text: the words and Unban stay in Mobile.
      if (DESKTOP) panel.append(h("p", { class: "note", id: "appeals-in-mobile" }, "Read appeals and unban in Mobile."));
      panel.append(...pagedList("appeals", "Appeals", operator.appeals, (e) => {
        const a = titles.get(e.ref);
        return h("li", { "data-appeal": e.ref }, [
          h("div", { class: "grow" }, [
            h("span", { class: "rank-name" }, a?.title || `Account ${e.account}`),
            h("span", { class: "note" }, `${ago(e.at)}${e.reason ? ` · banned for “${e.reason}”` : ""}`),
            e.message ? h("p", { class: "appeal-message" }, e.message) : null,
          ]),
          DESKTOP || !a ? null : h("button", { type: "button", class: "small", busy: { label: "Unbanning…", key: `unban:${a.row.ref}` }, onclick: () => unbanAccount(a) }, "Unban"),
        ]);
      }));
    }
    if (operator.adminLog?.length) {
      const titles = new Map(named.accounts.map((a) => [a.row.ref, a.title]));
      const verb = { ban: "Banned", unban: "Unbanned", delete: "Deleted" };
      panel.append(h("h3", { class: "subgroup" }, "Ban log"));
      panel.append(...pagedList("admin-log", "Ban log", operator.adminLog, (e) => h("li", {}, [
        h("div", { class: "grow" }, [
          h("span", { class: "rank-name" }, `${verb[e.action] || e.action} ${titles.get(e.ref) || "a deleted account"}`),
          h("span", { class: "note" }, `${ago(e.at)}${e.by ? ` · by ${e.by}` : ""}${e.reason ? ` · “${e.reason}”` : ""}`),
        ]),
      ])));
    }
    if (signupLink && Date.parse(signupLink.expiresAt) > Date.now()) {
      panel.append(linkRow(signupLink, `Sign-up link${signupLink.name ? ` for ${signupLink.name}` : ""}${signupLink.copied ? ", copied" : ""}: one new account, one use, until ${new Date(signupLink.expiresAt).toLocaleDateString([], { weekday: "short", month: "short", day: "numeric" })}`, "Sign-up link copied."));
    }
    if (named.links.length) {
      panel.append(h("h3", { class: "subgroup" }, "Sign-up links"));
      panel.append(...pagedList("signup-links", "Sign-up links", named.links, (l) => h("li", { "data-signup": l.link.id }, [
        h("div", { class: "grow" }, [
          nameButton(l.title, operatorActs && !DESKTOP ? () => labelSheet(l) : null),
          h("span", { class: "note" }, `${l.note ? `“${l.note}” · ` : ""}${l.line}`),
        ]),
        l.link.state === "open" && !DESKTOP ? h("button", { type: "button", class: "small danger", busy: { label: "Revoking…", key: `revoke-signup:${l.link.id}` }, onclick: () => revokeSignup(l.link) }, "Revoke") : null,
      ])));
    }
    // Read only on a computer: a golem could read a link made there, so making, naming and deleting stay in Mobile.
    panel.append(DESKTOP ? h("p", { class: "note", id: "accounts-read-only" }, "Make, name and revoke sign-up links, and ban or delete accounts, in Mobile.") : h("div", { class: "row" }, [h("button", { type: "button", class: "small", id: "make-signup", onclick: () => labelSheet(null) }, "Make a sign-up link")]));
    return panel;
  }

  /** A row's name: tap to rename where it can be. */
  function nameButton(text, onclick) {
    return onclick ? h("button", { type: "button", class: "rank-name link-button", onclick, "aria-label": `Rename ${text}` }, text) : h("span", { class: "rank-name" }, text);
  }

  /** The name sheet for a new link (item null), a link's rename, or an account's: name and note sealed here, never sent in the clear. */
  function labelSheet(item) {
    const making = !item;
    const canSeal = Boolean(operatorActs);
    // A bought account's Name it starts from its buyer's name, so one Save names it on the computer too.
    const name = h("input", { type: "text", maxlength: String(Invites.NAME_MAX), placeholder: "Who is this for?", "aria-label": "Name", value: item?.name || item?.row?.buyerName || "", autocomplete: "off", enterkeyhint: "next" });
    const note = h("input", { type: "text", maxlength: String(Invites.NOTE_MAX), placeholder: "Note (optional)", "aria-label": "Note", value: item?.note || "", autocomplete: "off", enterkeyhint: "done" });
    const error = h("p", { class: "error", role: "status" });
    const submit = async () => {
      try {
        if (making) await newSignup(canSeal ? { name: name.value, note: note.value } : null);
        else await saveLabel(item, { name: name.value, note: note.value });
      } catch (e) {
        error.textContent = e.message;
      }
    };
    const body = showSheet([
      h("h2", { id: "sheet-title" }, making ? "Make a sign-up link" : item.name ? `Rename ${item.name}` : item.row ? `Name account ${item.row.account}` : "Name the link"),
      canSeal
        ? h("div", { class: "stack" }, [
          h("label", { class: "field" }, [h("span", {}, "Name"), name]),
          h("label", { class: "field" }, [h("span", {}, "Note"), note]),
          h("p", { class: "note" }, "Only your devices with the account key can read the name and note; the hub keeps them encrypted."),
        ])
        : h("p", { class: "note" }, "This device doesn't hold the account key yet, so it can't name the link. The link works the same without a name."),
      making ? h("p", { class: "note" }, "One new, empty account, one use, for 7 days.") : null,
      error,
      h("div", { class: "row" }, [
        h("button", { type: "button", class: "sheet-close", onclick: closeSheet }, "Cancel"),
        h("button", { type: "button", class: "primary", busy: { label: making ? "Making the link…" : "Saving…", key: "label-sheet" }, onclick: submit }, making ? "Make link" : "Save"),
      ]),
    ]);
    (canSeal ? name : body.querySelector(".primary"))?.focus({ preventScroll: true });
  }

  /** A new name and note: on the link that made the account, else on the account itself (Name it). */
  async function saveLabel(item, label) {
    const clean = Invites.clean(label);
    // withFaceId stays the first await (Safari opens the passkey sheet only from the tap); sealing inside send is synchronous.
    const acts = operatorActs;
    if (!acts) throw new Error("This device doesn't hold the account key yet.");
    const link = item.link || null;
    await withFaceId(() => (link ? api("PUT", `/api/signup-invites/${encodeURIComponent(link.id)}/label`, { sealedLabel: Invites.sealLink(acts, link.id, clean) }) : api("PUT", `/api/operator/accounts/${encodeURIComponent(item.row.ref)}/label`, { sealedLabel: Invites.sealAccount(acts, item.row.ref, clean) })));
    closeSheet();
    toast("Saved.");
    await refreshLists();
    render();
  }

  function backupLine(b) {
    if (!b.on) return "Backups are off: no backup key is set.";
    const last = b.lastAt ? `Last backup ${ago(b.lastAt)}` : "No backup yet";
    return `${b.failed ? "The last try at a backup failed. " : ""}${last}. Each is kept ${b.keepDays} days.`;
  }

  function offsiteLine(o) {
    if (o.failed) return `Off-site copy failed, trying again within the hour.${o.lastAt ? ` Last good copy ${ago(o.lastAt)}.` : ""}`;
    return o.lastAt ? `Off-site copy ${ago(o.lastAt)}.` : "No off-site copy yet.";
  }

  /** Ban asks here, in the page, then takes Face ID: the account is signed out everywhere and refused until unbanned. */
  function banSheet(a) {
    const reason = h("input", { type: "text", maxlength: "200", placeholder: "Reason (optional)", "aria-label": "Reason", autocomplete: "off", enterkeyhint: "done" });
    const error = h("p", { class: "error", role: "status" });
    const confirmBan = h("button", { type: "button", class: "primary danger-fill", id: "ban-confirm", busy: { label: "Banning…", key: "ban" }, onclick: () => submit() }, "Ban");
    const submit = async () => {
      // One ban at a time: a second tap would start a second Face ID.
      confirmBan.disabled = true;
      try {
        await withFaceId(() => api("POST", `/api/operator/accounts/${encodeURIComponent(a.row.ref)}/ban`, { reason: reason.value }));
      } catch (e) {
        error.textContent = e.message;
        confirmBan.disabled = false;
        return;
      }
      closeSheet();
      toast(`${a.title} is banned.`);
      await refreshLists();
      render();
    };
    showSheet([
      h("h2", { id: "sheet-title" }, `Ban ${a.title}?`),
      h("p", { class: "note" }, "They're signed out on every device at once. Their computers disconnect and show a notice in place of their golems saying the account is suspended for violating the Golemworks Terms of Service, and the hub refuses their sign-in, pairing, notifications and speech to text the same way. They can appeal, up to three times a day; appeals show here. Nothing they hold is deleted, and Unban gives it all back."),
      h("label", { class: "field" }, [h("span", {}, "Reason"), reason]),
      h("p", { class: "note" }, "They see the reason on their computers and when they sign in; it is also in your Ban log."),
      error,
      h("div", { class: "row" }, [
        h("button", { type: "button", class: "sheet-close", onclick: closeSheet }, "Cancel"),
        confirmBan,
      ]),
    ]);
  }

  // A link or notification opens these sheets, and anything holding the workshop token can send one: the sheet says so rather than vouch for who asked.
  const ASKED = "Asked from a computer or a link: check it was you.";
  let pendingAdminAsk = null; // a request that came while Admin could not load

  /** The Send to phone request in #admin's parameters (act=ban|unban&ref=, act=revoke&link=, act=new-link), or null. */
  function adminAskOf(params) {
    const act = params.get("act");
    return ["ban", "unban", "revoke", "new-link"].includes(act) ? { act, ref: params.get("ref"), link: params.get("link") } : null;
  }

  /** A Send to phone push from the desktop's Admin page (#admin?act=ban|unban&ref=, act=revoke&link=, act=new-link): opens that action's sheet; its button is the tap Face ID needs. Gone or done already, it says so. */
  function openAdminAsk(ask) {
    if (DESKTOP || !me?.operator) return;
    // Admin did not load (the phone offline, say): keep the request, and the next load opens it.
    if (!operator) {
      pendingAdminAsk = ask;
      return toast("Could not load Admin, so the request from your computer waits. It opens once Admin loads.", true);
    }
    pendingAdminAsk = null;
    // Once only: a reload or Back to this entry shows Admin, not the sheet again.
    history.replaceState(history.state, "", "#admin");
    const named = Invites.view(operator, operatorActs);
    if (ask.act === "new-link") return labelSheet(null);
    if (ask.act === "revoke") {
      const l = named.links.find((x) => x.link.id === ask.link && x.link.state === "open");
      if (!l) return toast("That sign-up link is not open any more.", true);
      return showSheet([
        h("h2", { id: "sheet-title" }, `Revoke ${l.title}?`),
        h("p", { class: "note" }, `${ASKED} Nobody can make an account with it after this.`),
        h("div", { class: "row" }, [h("button", { type: "button", class: "sheet-close", onclick: closeSheet }, "Cancel"), h("button", { type: "button", class: "primary danger-fill", id: "revoke-confirm", busy: { label: "Revoking…", key: `revoke-signup:${l.link.id}` }, onclick: () => (closeSheet(), revokeSignup(l.link, { asked: true })) }, "Revoke")]),
      ]);
    }
    const a = named.accounts.find((x) => x.row.ref === ask.ref && !x.row.yours);
    if (!a) return toast("That account is not on this hub any more.", true);
    if (ask.act === "ban") return a.row.banned ? toast(`${a.title} is banned already.`) : banSheet(a);
    if (ask.act === "unban") {
      if (!a.row.banned) return toast(`${a.title} is not banned.`);
      return showSheet([
        h("h2", { id: "sheet-title" }, `Unban ${a.title}?`),
        h("p", { class: "note" }, `${ASKED} They can sign in again, and their computers reconnect.`),
        h("div", { class: "row" }, [h("button", { type: "button", class: "sheet-close", onclick: closeSheet }, "Cancel"), h("button", { type: "button", class: "primary", id: "unban-confirm", busy: { label: "Unbanning…", key: `unban:${a.row.ref}` }, onclick: () => (closeSheet(), unbanAccount(a)) }, "Unban")]),
      ]);
    }
  }

  async function unbanAccount(a) {
    try {
      await withFaceId(() => api("POST", `/api/operator/accounts/${encodeURIComponent(a.row.ref)}/unban`));
      toast(`${a.title} is unbanned. They can sign in again, and their computers reconnect.`);
    } catch (error) {
      toast(error.message, true);
    }
    await refreshLists();
    render();
  }

  async function deleteAccount(r) {
    if (!confirm(`Delete account ${r.account}? Its passkeys, computers, tasks and files are erased. Backups made before now keep a copy until they expire.`)) return;
    try {
      await withFaceId(() => api("DELETE", `/api/operator/accounts/${encodeURIComponent(r.ref)}`));
      toast("Account deleted.");
    } catch (error) {
      toast(error.message, true);
    }
    await refreshLists();
    render();
  }

  async function deleteOwnAccount() {
    if (!confirm("Delete your account? Your passkeys, computers, tasks and files are erased, and this cannot be undone. Backups made before now keep a copy until they expire.")) return;
    try {
      await withFaceId(() => api("DELETE", "/api/account", { confirm: "delete" }));
    } catch (error) {
      toast(error.message, true);
      return;
    }
    events?.close();
    location.hash = "";
    location.reload();
  }

  /** A 7-day, one-use link that makes a new, empty account; the operator sends it to the person it is for. */
  /** label: { name, note } from the sheet, sealed to the id this phone picks; null where this device holds no account key. Throws to the sheet. */
  async function newSignup(label) {
    const clean = label ? Invites.clean(label) : null;
    // withFaceId stays the first await (Safari opens the passkey sheet only from the tap); sealing inside send is synchronous.
    const acts = clean ? operatorActs : null;
    if (clean && !acts) throw new Error("This device doesn't hold the account key yet.");
    const linkId = crypto.randomUUID();
    const { id, url, expiresAt } = await withFaceId(() => api("POST", "/api/signup-invites", clean ? { id: linkId, sealedLabel: Invites.sealLink(acts, linkId, clean) } : {}));
    closeSheet();
    // After the request (and any Face ID check) the tap is spent: iOS refuses this write, so the link's own Copy button does it.
    const copied = await tryCopy(url);
    signupLink = { id, url, expiresAt, copied, name: clean?.name || null };
    toast(copied ? "Sign-up link copied." : "Sign-up link made: tap Copy next to it.");
    await refreshLists();
    render();
  }

  /** asked: the desktop's Send to phone sheet was the confirmation already. */
  async function revokeSignup(l, { asked = false } = {}) {
    if (!asked && !confirm("Revoke this sign-up link? Nobody can make an account with it after this.")) return;
    try {
      await withFaceId(() => api("DELETE", `/api/signup-invites/${encodeURIComponent(l.id)}`));
      if (signupLink?.id === l.id) signupLink = null;
      toast("Sign-up link revoked.");
    } catch (error) {
      toast(error.message, true);
    }
    await refreshLists();
    render();
  }

  async function revokeService(svc) {
    if (!confirm(`Revoke ${svc.name}? It cannot file tasks until a golem makes it a new token.`)) return;
    try {
      await withFaceId(() => api("DELETE", `/api/services/${encodeURIComponent(svc.id)}`));
      toast(`${svc.name} revoked.`);
    } catch (error) {
      toast(error.message, true);
    }
    await refreshLists();
    await load();
  }

  /** Overlords messaging each other through the hub: on with Face ID, off with one tap; the rules each message is checked against. */
  function linkPanel() {
    const panel = h("div", { class: "panel stack link-panel" });
    const names = link.workshops.map((w) => w.overlord).join(" and ");
    panel.append(h("div", { class: "row" }, [
      h("div", { class: "grow" }, [h("span", { class: "rank-name" }, "Overlords message each other"), h("span", { class: "note" }, link.on ? `On${link.changedAt ? ` since ${new Date(link.changedAt).toLocaleString([], { month: "short", day: "numeric", hour: "numeric", minute: "2-digit" })}` : ""}: ${names} can message each other, and both threads show it` : `Off: ${names} cannot message each other`)]),
      link.on ? h("button", { type: "button", class: "small danger", busy: { label: "Turning off…", key: "workshop-link" }, onclick: () => setLink(false) }, "Turn off") : h("button", { type: "button", class: "small primary", busy: { label: "Turning on…", key: "workshop-link" }, onclick: () => setLink(true) }, "Turn on"),
    ]));
    panel.append(h("p", { class: "note" }, "To or from a workshop with the work limits on, the hub refuses a message that breaks them:"), h("ul", { class: "rules" }, link.workRules.map((rule) => h("li", {}, rule))));
    panel.append(h("p", { class: "note" }, `Always: ${link.alwaysRules.join("; ").toLowerCase()}.`));
    panel.append(h("ul", { class: "list" }, link.workshops.map((w) => h("li", {}, [
      h("div", { class: "grow" }, [h("span", { class: "rank-name" }, w.name), h("span", { class: "note" }, `${w.overlord} · work limits ${w.limited ? "on" : "off"}`)]),
      h("button", { type: "button", class: `small${w.limited ? " danger" : ""}`, "aria-label": `${w.limited ? "Turn off" : "Turn on"} the work limits for ${w.name}`, busy: { label: "Saving…", key: `limits:${w.id}` }, onclick: () => setWorkLimits(w, !w.limited) }, w.limited ? "Lift limits" : "Limit"),
    ]))));
    return panel;
  }

  async function setLink(on) {
    try {
      // On takes a fresh Face ID; off goes at once, whatever the phone's Face ID.
      link = on ? await withFaceId(() => api("PUT", "/api/link", { on: true })) : await api("PUT", "/api/link", { on: false });
      toast(on ? "Workshop link on." : "Workshop link off: nothing more crosses, and what waited is dropped.");
    } catch (error) {
      toast(error.message, true);
    }
    render();
  }

  async function setWorkLimits(w, limited) {
    if (!limited && !confirm(`Lift the work limits for ${w.name}? Messages to and from it are then checked only for pairing codes, unless the other workshop keeps its limits.`)) return;
    try {
      link = limited ? await api("PUT", `/api/link/limits/${w.id}`, { limited: true }) : await withFaceId(() => api("PUT", `/api/link/limits/${w.id}`, { limited: false }));
    } catch (error) {
      toast(error.message, true);
    }
    render();
  }

  /** A workshop's version and what its last automatic update did, on one line. */
  function versionLine(info) {
    const v = info?.version;
    const parts = [v ? `Version ${v.commit}${v.date ? `, ${new Date(v.date).toLocaleDateString([], { month: "short", day: "numeric" })}` : ""}` : "Version unknown"];
    const u = info?.update;
    if (u?.failed) parts.push(`Update to ${u.failed.commit} failed`);
    else if (u?.state === "updating") parts.push("Updating now");
    else if (u?.last?.state === "updated" && u.last.at) parts.push(`Updated${u.last.to ? ` to ${u.last.to}` : ""} ${ago(u.last.at)}`);
    else if (u?.auto && u.state === "skipped" && u.note) parts.push(`Not updating: ${u.note}`);
    return parts.join(" · ");
  }

  /** Update automatically for one workshop: Face ID, then golemd flips its own setting. Off when the workshop is offline or too old to know it. */
  function autoUpdateSwitch(w, info) {
    const box = h("input", { type: "checkbox", disabled: !info?.update || info.online === false });
    box.checked = info?.update?.auto === true;
    // The workshop's row takes no taps until the hub answers (public/busy.js).
    box.addEventListener("change", busyBox.wrap(box, async () => {
      const on = box.checked;
      box.disabled = true;
      try {
        const out = await withFaceId(() => api("POST", `/api/workshops/${encodeURIComponent(w.id)}/auto-update`, { on }));
        toast(out.unconfirmed ? "Sent; the workshop has not confirmed it yet" : `Update automatically is ${on ? "on" : "off"} for ${w.name}`);
      } catch (error) {
        box.checked = !on;
        toast(error.message, true);
      }
      await load();
    }, { key: `auto-update:${w.id}` }));
    return h("label", { class: "note auto-update" }, [box, " Update automatically"]);
  }

  /** Names and steps only, per workspace of a workshop: on at once, off with a passkey check; golemd flips its own setting. None from a golemd too old to take it. */
  function namesOnlySwitches(w, info) {
    if (!info?.workspaces?.length) return null;
    return h("div", { class: "names-only" }, [
      h("span", { class: "note" }, "Names and steps only (no status lines or ask text leave the PC):"),
      ...info.workspaces.map((space) => {
        const box = h("input", { type: "checkbox", disabled: info.online === false });
        box.checked = space.namesOnly;
        box.addEventListener("change", busyBox.wrap(box, () => {
          const on = box.checked;
          box.disabled = true;
          const send = () => api("POST", `/api/workshops/${encodeURIComponent(w.id)}/names-only`, { workspace: space.name, on });
          // Off takes the passkey check, started inside this tap; on goes at once.
          return (on ? send() : withFaceId(send))
            .then((out) => toast(out.unconfirmed ? "Sent; the workshop has not confirmed it yet" : `${space.name}: names and steps only ${on ? "on" : "off"}`))
            .catch((error) => {
              box.checked = !on;
              toast(error.message, true);
            })
            .then(load);
        }, { key: `names-only:${w.id}:${space.name}` }));
        return h("label", { class: "note auto-update" }, [box, ` ${space.name}`]);
      }),
    ]);
  }

  /** The workspace order the desktop set (Settings > Workspaces there): an arrow (Face ID) moves one a step, sealed; the workshop refuses it if its list changed since. None from a golemd too old to take the move (no movable). */
  function workspaceOrderArrows(w, info) {
    const spaces = info?.workspaces || [];
    if (spaces.length < 2 || !spaces.every((space) => space.movable === true)) return null;
    const names = spaces.map((space) => space.name);
    const move = async (workspace, by) => {
      try {
        const acts = await sealerFor(w.id);
        if (!acts) throw new Error("Workspaces move only encrypted, and this device can't encrypt for that workshop yet. Nothing was sent");
        // Built once: a passkey check covers this exact body, so the resend must match it.
        const body = Acts.workspaceMove(acts, w.id, { workspace, from: names, by });
        const out = await withFaceId(() => api("POST", `/api/workshops/${encodeURIComponent(w.id)}/workspace-order`, body));
        toast(out.unconfirmed ? "Sent; the workshop has not confirmed it yet" : `${workspace} moved ${by < 0 ? "up" : "down"}`);
      } catch (error) {
        toast(error.message, true);
      }
      await load();
    };
    const off = info.online === false;
    return h("div", { class: "workspace-order" }, [
      h("span", { class: "note" }, "Workspace order (every list of workspaces follows it):"),
      h("ol", { class: "rank-list" }, names.map((name, i) => h("li", { class: "rank-item" }, [
        h("span", { class: "rank-no" }, String(i + 1)),
        h("span", { class: "rank-name grow" }, name),
        h("button", { type: "button", class: "small", "aria-label": `Move ${name} up`, disabled: off || i === 0, busy: { label: "Moving…", key: `workspace-order:${w.id}` }, onclick: () => move(name, -1) }, "↑"),
        h("button", { type: "button", class: "small", "aria-label": `Move ${name} down`, disabled: off || i === names.length - 1, busy: { label: "Moving…", key: `workspace-order:${w.id}` }, onclick: () => move(name, 1) }, "↓"),
      ]))),
    ]);
  }

  /** A failed automatic update: what failed, that the workshop went back, and Got it. */
  function updateFailedItem(w) {
    const f = w.update.failed;
    return h("article", { class: "item ask attention kind-update", "data-state": "blocked" }, [
      h("div", { class: "item-head" }, [h("span", { class: "kind ask" }, "Update failed"), h("span", { class: "who" }, w.name), f.at ? h("span", {}, ago(f.at)) : null]),
      h("div", { class: "item-text" }, `Update to ${f.commit} failed: ${f.reason}`),
      h("div", { class: "item-does" }, "The workshop went back to the version it had and skips this commit. A newer one is tried on its own."),
      w.online === false ? h("div", { class: "item-foot" }, "Workshop offline") : h("div", { class: "answer-foot" }, [h("button", { type: "button", class: "small", busy: { key: `update-ack:${w.id}` }, onclick: async () => {
        try {
          await api("POST", `/api/workshops/${encodeURIComponent(w.id)}/update-ack`);
        } catch (error) {
          toast(error.message, true);
        }
        await load();
      } }, "Got it")]),
    ]);
  }

  async function newCode() {
    try {
      const before = (workshops || []).map((w) => w.id);
      pairing = { ...(await withFaceId(() => api("POST", "/api/pairing-codes"))), before };
    } catch (error) {
      toast(error.message, true);
    }
    render();
  }

  async function revoke(w) {
    if (!confirm(`Revoke ${w.name}? It stops sending until it is paired again.`)) return;
    try {
      await withFaceId(() => api("DELETE", `/api/workshops/${w.id}`));
      toast(`${w.name} revoked.`);
    } catch (error) {
      toast(error.message, true);
    }
    await refreshLists();
    await load();
  }

  async function refreshLists() {
    try {
      [workshops, passkeys, link, services, operator, downloads] = await Promise.all([api("GET", "/api/workshops").catch(() => null), api("GET", "/api/passkeys").catch(() => null), api("GET", "/api/link").catch(() => null), api("GET", "/api/services").catch(() => null), me?.operator ? api("GET", `/api/operator?zone=${timeZone()}`).catch(() => null) : null, DESKTOP ? null : api("GET", "/api/downloads").catch(() => null)]);
      operatorActs = operator ? await openerOrNull() : null;
      if (operator && pendingAdminAsk) setTimeout(() => pendingAdminAsk && openAdminAsk(pendingAdminAsk));
      // A code works once: a workshop that was not there when it was made used it, so the card goes back to Pair a workshop.
      if (pairing && workshops?.some((w) => !pairing.before.includes(w.id))) pairing = null;
    } finally {
      listsLoaded = true;
    }
  }

  /** Notifications for this phone: on, off or why not. */
  function pushRow() {
    const standalone = window.matchMedia("(display-mode: standalone)").matches || navigator.standalone === true;
    const canPush = "serviceWorker" in navigator && "PushManager" in window;
    if (!me?.pushKey) return h("p", { class: "note" }, "Push is off on the hub (no VAPID keys).");
    if (!canPush) return h("p", { class: "note" }, standalone ? "This browser cannot receive pushes." : "To get pushes on iPhone: Share > Add to Home Screen, then open Golemworks from the Home Screen.");
    // On only with permission and a live subscription: the hub drops one the push service says is gone.
    const state = Notification.permission === "granted" && subscribed === false ? "default" : Notification.permission;
    return h("div", { class: "row" }, [
      h("div", { class: "grow" }, [h("span", { class: "rank-name" }, "Notifications"), h("span", { class: "note" }, state === "granted" ? "On for this device" : state === "denied" ? "Blocked in iOS Settings > Notifications" : "Off")]),
      state === "granted" ? h("button", { type: "button", class: "small", busy: "Sending…", onclick: testPush }, "Send test") : h("button", { type: "button", class: "small primary", disabled: state === "denied", busy: "Turning on…", onclick: enablePush }, "Turn on"),
    ]);
  }

  function themeRow() {
    const theme = h("select", { "aria-label": "Theme", onchange: (e) => setTheme(e.target.value) }, [h("option", { value: "" }, "System"), h("option", { value: "light" }, "Light"), h("option", { value: "dark" }, "Dark")]);
    theme.value = document.documentElement.dataset.theme || "";
    return h("div", { class: "row" }, [h("div", { class: "grow" }, [h("span", { class: "rank-name" }, "Theme")]), theme]);
  }

  /** Text size for this phone (theme.js GolemworksTextSize): on top of the phone's own setting where the browser follows it. */
  function textSizeRow() {
    const label = (scale) => (scale === 1 ? "Default" : `${Math.round(scale * 100)}%`);
    const size = h("select", { "aria-label": "Text size", onchange: (e) => GolemworksTextSize.set(Number(e.target.value)) }, GolemworksTextSize.STEPS.map((scale) => h("option", { value: String(scale) }, label(scale))));
    size.value = String(GolemworksTextSize.current());
    return h("div", { class: "row" }, [h("div", { class: "grow" }, [h("span", { class: "rank-name" }, "Text size")]), size]);
  }

  function phonePanel() {
    const panel = h("div", { class: "panel stack" });
    // The phone has Theme under General; the desktop app's one page keeps it here.
    if (DESKTOP) panel.append(themeRow());
    if (passkeys) {
      const signing = passkeys.filter((p) => !p.pending).length;
      panel.append(h("ul", { class: "list" }, passkeys.map((p) => h("li", {}, [
        h("div", { class: "grow" }, [
          h("span", { class: "rank-name" }, p.name),
          h("span", { class: "note" }, p.pending ? `Waiting for approval · code ${p.pending.code}` : `Passkey · ${p.lastUsedAt ? `used ${ago(p.lastUsedAt)}` : `added ${new Date(p.createdAt).toLocaleDateString()}`}`),
        ]),
        // Approving a computer is the phone's: only if that computer shows the same code.
        p.pending && !DESKTOP ? h("button", { type: "button", class: "small primary", busy: { label: "Approving…", key: `passkey:${p.id}` }, onclick: () => approvePasskey(p) }, "Approve") : null,
        p.pending || signing > 1 ? h("button", { type: "button", class: "small danger", busy: { label: p.pending ? "Refusing…" : "Removing…", key: `passkey:${p.id}` }, onclick: () => removePasskey(p) }, p.pending ? "Refuse" : "Remove") : null,
      ]))));
    }
    if (invite && Date.parse(invite.expiresAt) > Date.now()) {
      panel.append(linkRow(invite, `Invite link for another device${invite.copied ? ", copied" : ""}: one use, until ${new Date(invite.expiresAt).toLocaleString([], { weekday: "short", hour: "numeric", minute: "2-digit" })}`, "Invite link copied."));
    }
    // Invite links come from the phone: on a computer a golem could read one.
    panel.append(h("div", { class: "row" }, [h("button", { type: "button", class: "small", busy: "Adding…", onclick: () => registerPasskey() }, "Add a passkey"), DESKTOP ? null : h("button", { type: "button", class: "small", busy: "Making an invite…", onclick: newInvite }, "Invite a device"), h("button", { type: "button", class: "small", busy: "Signing out…", onclick: signOut }, "Sign out")]));
    // The hub's own account cannot go; on a computer a golem could press it.
    if (me && !me.operator && !DESKTOP) panel.append(h("div", { class: "row" }, [h("button", { type: "button", class: "small danger", busy: "Deleting…", onclick: deleteOwnAccount }, "Delete account")]));
    // An invited account is told what the hub's operator sees of it, as on its sign-up page.
    if (me && !me.operator) panel.append(h("p", { class: "note", id: "operator-sees" }, OPERATOR_SEES));
    return panel;
  }

  /** Whether the hub refuses unencrypted writes (feed.encryption), Require or Stop requiring, the unencrypted copies held for deletion, and the phone's encryption devices. */
  function encryptionPanel() {
    // Set up, Stop requiring and Delete are the phone's: the hub refuses a computer's session for them.
    const said = typeof Enroll !== "undefined" ? Enroll.status(feed?.encryption, { phone: !DESKTOP && Boolean(enroll) }) : null;
    // Encryption devices are the phone's (public/enroll.js): remove a lost one, or reset when all are lost.
    const required = feed?.encryption?.state === "required";
    const devices = !DESKTOP ? enroll?.panel(render, { label: !required }) : null;
    // Required: only the devices list; Require, Stop requiring, Delete and the steps are for an older account not yet required.
    if (required) {
      // Copies the hub held from before encryption stay deletable, in plain words (a phone's own passkey and Face ID, as before).
      const older = !DESKTOP && said?.canDelete ? Enroll.older(feed.encryption) : null;
      if (!devices && !older) return null;
      const panel = h("div", { class: "panel stack", "data-encryption": "required" }, devices ? [devices] : []);
      if (older) panel.append(h("p", { class: "note" }, older), h("div", { class: "row" }, [h("button", { type: "button", class: "small danger", onclick: confirmDeletePlaintext }, "Delete older copies")]));
      return panel;
    }
    if (!said && !devices) return null;
    // Each workshop not enrolled yet gets the steps in order, done and current marked; the phone's sheets do the work.
    const guide = !DESKTOP && typeof EncryptionGuide !== "undefined" ? EncryptionGuide.notEnrolled(feed?.encryption) : [];
    const panel = h("div", { class: "panel stack", "data-encryption": said?.state || null });
    if (said) {
      panel.append(h("p", { class: "encryption-state" }, said.line));
      const buttons = [];
      if (said.canSetUp && !guide.length) buttons.push(h("button", { type: "button", class: "small primary", busy: { label: "Setting up…", key: "encryption" }, onclick: startEncryption }, "Set up encryption"));
      if (said.canRequire) buttons.push(h("button", { type: "button", class: "small primary", busy: { label: "Saving…", key: "encryption" }, onclick: () => setRequired(true) }, "Require encryption"));
      if (said.canStop) buttons.push(h("button", { type: "button", class: "small", busy: { label: "Saving…", key: "encryption" }, onclick: () => setRequired(false) }, "Stop requiring"));
      if (buttons.length) panel.append(h("div", { class: "row" }, buttons));
      if (said.held) panel.append(h("p", { class: "note" }, said.held));
      if (said.canDelete) panel.append(h("div", { class: "row" }, [h("button", { type: "button", class: "small danger", onclick: confirmDeletePlaintext }, "Delete unencrypted copies")]));
    }
    for (const name of guide) panel.append(stepsList(name, said?.canSetUp));
    if (devices) panel.append(devices);
    return panel;
  }

  /** One workshop's enrollment steps (public/encryption-guide.js); Set up encryption sits in step 1 while the account is off. */
  function stepsList(name, canSetUp) {
    const steps = EncryptionGuide.steps(feed.encryption, enroll?.view(), name);
    return h("div", { class: "stack", "data-steps": name }, [
      h("span", { class: "rank-name" }, `Set up ${name}`),
      h("ol", { class: "encryption-steps" }, steps.map((s) => h("li", { "data-step": s.state, "aria-current": s.state === "current" ? "step" : null }, [
        s.text,
        s.state === "todo" ? null : h("span", { class: "step-mark" }, s.state === "done" ? "Done" : "Now"),
        s.key === "account" && canSetUp ? h("button", { type: "button", class: "small primary", busy: { label: "Setting up…", key: "encryption" }, onclick: startEncryption }, "Set up encryption") : null,
      ]))),
    ]);
  }

  async function startEncryption() {
    // A fresh passkey check before any await, so Safari opens the passkey sheet from this tap.
    const sent = withFaceId(() => api("POST", "/api/encryption/start", {}));
    try {
      const encryption = await sent;
      if (feed && encryption && typeof encryption === "object") feed.encryption = encryption;
      toast("Encryption is on: Mobile here is making the account key");
    } catch (error) {
      toast(error.message, true);
      return render();
    }
    render();
    // The next sync sees encryption on and no device yet, so this phone makes the first key (public/enroll.js); no reload needed.
    await enroll?.refresh();
    load();
  }

  async function setRequired(on) {
    // A fresh passkey check before any await, so Safari opens the passkey sheet from this tap.
    const sent = withFaceId(async () => {
      if (on) return api("POST", "/api/encryption/required", { on });
      // Off is signed with the account key, so every device can tell this Stop requiring from the hub's own claim.
      const acts = await sealer();
      if (!acts) throw new Error("Mobile here has no encryption key for this account, so it cannot stop requiring encryption; nothing was sent");
      const stop = acts.seal("tasks", "encryption-stop", "stop", { at: new Date().toISOString(), required: false });
      return api("POST", "/api/encryption/required", { on: false, stop });
    });
    try {
      const encryption = await sent;
      if (feed && encryption && typeof encryption === "object") feed.encryption = encryption;
      // This phone's own Stop requiring: unencrypted tasks from the hub are expected again.
      if (!on) taskReader?.stopRequiring(myAccount());
      toast(on ? "Encryption is now required" : "Encryption is no longer required");
    } catch (error) {
      toast(error.message, true);
    }
    render();
    load();
  }

  function confirmDeletePlaintext() {
    const required = feed?.encryption?.state === "required";
    const body = showSheet([
      h("h2", { id: "sheet-title" }, required ? "Delete the older copies?" : "Delete the unencrypted copies?"),
      h("p", {}, required ? `${Enroll.older(feed.encryption) || ""} The hub deletes them for good; nothing else is touched. This cannot be undone.` : `${Enroll.status(feed?.encryption)?.held || ""} The hub deletes them for good; nothing encrypted is touched. This cannot be undone.`),
      h("div", { class: "row" }, [
        h("button", { type: "button", class: "sheet-close", onclick: closeSheet }, "Cancel"),
        h("button", { type: "button", class: "primary danger-fill", busy: { label: "Deleting older copies…", key: "delete-plaintext" }, onclick: deletePlaintext }, "Delete them"),
      ]),
    ]);
    body.querySelector(".sheet-close")?.focus({ preventScroll: true });
  }

  async function deletePlaintext() {
    // A fresh passkey check before any await, so Safari opens the passkey sheet from this tap.
    const sent = withFaceId(() => api("POST", "/api/encryption/plaintext/delete", {}));
    closeSheet();
    try {
      const out = await sent;
      const items = out?.deleted?.items || 0;
      toast(`Deleted ${items} ${feed?.encryption?.state === "required" ? "older" : "unencrypted"} ${items === 1 ? "copy" : "copies"}`);
    } catch (error) {
      toast(error.message, true);
    }
    load();
  }

  function setTheme(value) {
    try {
      if (value) localStorage.setItem("gwh-theme", value);
      else localStorage.removeItem("gwh-theme");
    } catch {}
    if (value) document.documentElement.dataset.theme = value;
    else delete document.documentElement.dataset.theme;
  }

  function urlKey(base64) {
    const pad = "=".repeat((4 - (base64.length % 4)) % 4);
    const raw = atob((base64 + pad).replace(/-/g, "+").replace(/_/g, "/"));
    return Uint8Array.from(raw, (c) => c.charCodeAt(0));
  }

  async function enablePush() {
    try {
      // Permission already given: Face ID (when stale) opens inside this tap. Asked for the first time, iOS's prompt takes the tap.
      if (Notification.permission === "granted") await withFaceId(subscribePush);
      else {
        const permission = await Notification.requestPermission();
        if (permission !== "granted") throw new Error("Notifications were not allowed.");
        await subscribePush();
      }
    } catch (error) {
      toast(error.status === 428 ? `Confirm with ${CHECK}: tap Turn on again` : error.message, true);
    }
    render();
  }

  async function subscribePush() {
    const registration = await navigator.serviceWorker.ready;
    const subscription = (await registration.pushManager.getSubscription()) || (await registration.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: urlKey(me.pushKey) }));
    await api("POST", "/api/push/subscribe", subscription.toJSON());
    subscribed = true;
    toast("Notifications are on for this device.");
  }

  /** At each start: hand the hub this phone's subscription again (it is an upsert), or learn there is none. */
  async function syncPush() {
    if (!me?.pushKey || !("serviceWorker" in navigator) || !("PushManager" in window) || Notification.permission !== "granted") return;
    try {
      const registration = await navigator.serviceWorker.ready;
      const subscription = await registration.pushManager.getSubscription();
      if (subscription) await api("POST", "/api/push/subscribe", subscription.toJSON());
      subscribed = Boolean(subscription);
    } catch {
      subscribed = false;
    }
  }

  /** A one-day, one-use link that lets another phone add its own passkey. */
  async function newInvite() {
    try {
      const { url, expiresAt } = await withFaceId(() => api("POST", "/api/passkey-invites"));
      const copied = await tryCopy(url); // refused on iOS once the tap is spent, as in newSignup
      invite = { url, expiresAt, copied };
      toast(copied ? "Invite link copied." : "Invite link made: tap Copy next to it.");
    } catch (error) {
      toast(error.message, true);
    }
    render();
  }

  async function testPush() {
    try {
      const out = await api("POST", "/api/push/test");
      toast(out.sent ? `Test sent to ${out.sent} device${out.sent === 1 ? "" : "s"}.` : "No device is subscribed yet.");
    } catch (error) {
      toast(error.message, true);
    }
    render();
  }

  async function approvePasskey(p) {
    if (!confirm(`Approve "${p.name}"? Only if that computer shows the code ${p.pending.code}.`)) return;
    try {
      await withFaceId(() => api("POST", `/api/passkeys/${encodeURIComponent(p.id)}/approve`));
      toast(`${p.name} can sign in now.`);
    } catch (error) {
      toast(error.message, true);
    }
    await refreshLists();
    render();
  }

  async function removePasskey(p) {
    if (!confirm(`Remove the passkey "${p.name}"?`)) return;
    try {
      await withFaceId(() => api("DELETE", `/api/passkeys/${encodeURIComponent(p.id)}`));
    } catch (error) {
      toast(error.message, true);
    }
    await refreshLists();
    render();
  }

  // ---------- the license's reminders and lapsed page (public/license-notice.js, README "Lapsed licenses") ----------

  /** Renew: the hub opens a renewal checkout with this account's email filled in; the vendor's page then takes the payment. */
  async function renew(button) {
    if (button) button.disabled = true;
    try {
      const { url } = await api("POST", "/api/license/renew", {});
      if (DESKTOP) window.open(url, "_blank", "noopener");
      else location.assign(url);
    } catch (error) {
      toast(error.message, true);
    }
    if (button) button.disabled = false;
  }

  /** Nothing else loads behind a license page: no poll and no event stream; render() draws nothing over it (golem motion asks it to). */
  function quietForLicense() {
    licensePage = true;
    if (typeof Tour !== "undefined") Tour.stop();
    clearTimeout(pollTimer);
    events?.close();
    events = null;
  }

  /** Paid, the webhook not yet in: says so (no second Renew) and asks again every few seconds, then shows whatever holds. */
  function renewingView() {
    quietForLicense();
    tabs.hidden = true;
    bannerNode.hidden = true;
    main.replaceChildren(h("div", { class: "signin lapsed-signin" }, [
      h("img", { src: "/icons/icon-192.png", alt: "" }),
      h("h2", {}, "Thanks for renewing"),
      h("p", { id: "renewing" }, "The payment is being confirmed. Mobile turns back on by itself, usually within a minute."),
    ]));
    clearTimeout(renewingTimer);
    renewingTimer = setTimeout(() => start(), RENEWING_POLL_MS);
  }

  /** A lapsed or refunded license's whole page: what ended, what still works, Renew, the download page and sign out. */
  function lapsedView(license) {
    quietForLicense();
    tabs.hidden = true;
    title.textContent = "Golemworks";
    document.getElementById("back").hidden = true;
    bannerNode.hidden = true;
    const said = LicenseNotice.page(license);
    const download = `${HUB || location.origin}/download`;
    const renewButton = said.renew ? h("button", { type: "button", class: "primary", id: "lapsed-renew", busy: "Renewing…", onclick: (e) => renew(e.currentTarget) }, "Renew") : null;
    main.replaceChildren(h("div", { class: "signin lapsed-signin" }, [
      h("img", { src: "/icons/icon-192.png", alt: "" }),
      h("h2", {}, said.title),
      ...said.lines.map((line) => h("p", {}, line)),
      renewButton,
      license.stage === "refunded" ? null : h("p", { class: "note" }, ["Reinstall from ", h("a", { href: download, target: "_blank", rel: "noopener", id: "lapsed-download" }, download.replace(/^https?:\/\//, "")), ", signed in on the computer."]),
      h("button", { type: "button", id: "lapsed-sign-out", busy: "Signing out…", onclick: signOut }, "Sign out"),
      // As Settings > Account offers it: the account and what the hub holds for it, erased with Face ID.
      !me?.operator && !DESKTOP ? h("button", { type: "button", class: "small danger", id: "lapsed-delete", busy: "Deleting…", onclick: deleteOwnAccount }, "Delete account") : null,
    ]));
  }

  async function signOut() {
    events?.close();
    await api("POST", "/api/auth/logout").catch(() => {});
    statsFilters.keep({}); // the picks name repos
    location.hash = "";
    location.reload();
  }

  // ---------- sign in ----------

  /** A sign-up, setup or invite link in the address (#signup=..., #setup=... or #invite=...): what lets this device add its first passkey. */
  function linkGrant() {
    const params = new URLSearchParams(location.hash.replace(/^#/, ""));
    if (params.get("signup")) return { signup: params.get("signup") };
    if (params.get("invite")) return { invite: params.get("invite") };
    if (params.get("setup")) return { setupToken: params.get("setup") };
    return null;
  }

  function deviceName() {
    const ua = navigator.userAgent;
    if (DESKTOP) return MAC ? "Mac (desktop app)" : /Windows/.test(ua) ? "Windows PC (desktop app)" : "Computer (desktop app)";
    if (/iPhone/.test(ua)) return "iPhone";
    if (/iPad/.test(ua)) return "iPad";
    if (/Android/.test(ua)) return "Android phone";
    return "Browser";
  }

  async function registerPasskey(grant = null) {
    const turn = passkeyTurnStart();
    let made = false;
    try {
      // A signed-in phone adding a passkey confirms with Face ID first; an invite or the setup link needs no session.
      const ask = () => api("POST", "/api/auth/register/options", { ...grant, name: deviceName() });
      const { options, challengeId } = await (grant ? ask() : withFaceId(ask));
      passkeyStep(turn, `Waiting for ${CHECK}…`, false);
      const response = await SimpleWebAuthnBrowser.startRegistration({ optionsJSON: options });
      passkeyStep(turn, "Saving the passkey…", true);
      const verify = () => api("POST", "/api/auth/register/verify", { challengeId, response, name: deviceName(), ...grant, ...(DESKTOP ? { surface: "desktop" } : {}) });
      // A desktop's check is for this one registration, so it comes after the new passkey is made.
      const verified = await (!grant && me?.strict ? withFaceId(verify) : verify());
      made = true;
      passkeyTurnEnd(turn);
      if (grant) {
        // ?surface=desktop stays: a reload must still be the desktop's page.
        // A new account (a sign-up link, or a bought account's first passkey) has no workshop yet: it lands on Set up your computer (README "Set up your computer").
        const signedUp = Boolean(grant.signup || verified?.signedUp);
        history.replaceState(null, "", `${location.pathname}${location.search}${signedUp && !DESKTOP ? "#start" : "#fleet"}`);
        await start();
        return toast(signedUp ? "Your account is ready. Next, set up your computer." : "Passkey added.");
      }
      toast("Passkey added.");
      await refreshLists();
    } catch (error) {
      // On the sign-in card, its error box; elsewhere (Settings), a toast. Once the passkey is made, what fails is loading the account: its words as they are, and no passkey line for the desktop log.
      if (made) signInProblem(error?.message || String(error));
      else passkeyTurnEnd(turn, error, "add");
    }
    render();
  }

  async function signIn() {
    const turn = passkeyTurnStart();
    try {
      const { options, challengeId } = await api("POST", "/api/auth/login/options", DESKTOP ? { surface: "desktop", ...door } : undefined);
      passkeyStep(turn, `Waiting for ${CHECK}…`, false);
      const response = await SimpleWebAuthnBrowser.startAuthentication({ optionsJSON: options });
      passkeyStep(turn, "Signing in…", true);
      await api("POST", "/api/auth/login/verify", { challengeId, response, ...(DESKTOP ? { surface: "desktop" } : {}) });
      passkeyTurnEnd(turn);
      start();
    } catch (error) {
      if (error.suspended) return suspendedView(error.suspended);
      passkeyTurnEnd(turn, error);
    }
  }

  // The sign-in card's passkey presses (Sign in with passkey, Add this computer): a newer press ends the one still waiting (SimpleWebAuthn runs one at a time), and only the newest one speaks.
  let passkeyTurn = 0;
  // The desktop app's sign-in gate can start its own Sign in with your browser for this page (golemworks src/ui/sign-in-gate.js adds ?browser=1).
  const BROWSER_SIGN_IN = DESKTOP && new URLSearchParams(location.search).get("browser") === "1";

  let signInHold = null; // unlocks the sign-in card (busyBox.hold) once its hub call ends

  /** A press begins: its error from before goes, and the card says it is reaching the hub, taking no taps until it answers. */
  function passkeyTurnStart() {
    passkeyTurn += 1;
    signInProblem(null);
    passkeyStep(passkeyTurn, "Contacting Golemworks…", true);
    return passkeyTurn;
  }

  /** What the newest press waits on, under the buttons (words null: nothing). locked: the card takes no taps (a hub call); while the passkey prompt is up it does, so a newer press can end one stuck there. */
  function passkeyStep(turn, words, locked) {
    if (turn !== passkeyTurn) return;
    const card = main.querySelector(".signin");
    const waiting = card?.querySelector(".signin-waiting");
    if (waiting) {
      waiting.hidden = !words;
      if (words) waiting.textContent = words;
    }
    signInHold?.();
    signInHold = locked && card ? busyBox.hold(card) : null;
  }

  /** A press ended: an older press another one replaced shows nothing; the newest shows why it failed, in plain words. */
  function passkeyTurnEnd(turn, error = null, kind = "sign-in") {
    // The desktop app keeps this line in its desktop.log (golemworks src/electron/hub-view.js): the error's name and words, nothing of the request.
    if (error && DESKTOP) console.warn(`[golemworks sign-in] passkey ${kind} ${turn === passkeyTurn ? "failed" : "replaced by a newer press"}: ${error?.cause?.name || error?.name || "Error"}: ${String(error?.cause?.message || error?.message || "").slice(0, 200)}`);
    if (turn !== passkeyTurn) return;
    passkeyStep(turn, null, false);
    if (error) signInProblem(passkeyWords(error, kind));
  }

  /** Why a passkey press (kind: sign-in, or add a passkey) failed, for a person: never the library's "ceremony was sent an abort signal". */
  function passkeyWords(error, kind = "sign-in") {
    const name = error?.cause?.name || error?.name || "";
    if (error?.code === "ERROR_CEREMONY_ABORTED" || name === "AbortError") return `${CHECK_START} was cancelled. Try again.`;
    if (name === "NotAllowedError" && kind === "add") return `No passkey was made: ${CHECK_SUBJECT} was cancelled, timed out, or isn't available here.`;
    if (name === "NotAllowedError") return `No passkey was used: ${CHECK_SUBJECT} was cancelled, timed out, or this ${DESKTOP ? "computer has no passkey for Golemworks yet" : "device has no passkey for Golemworks"}.`;
    return error?.message || String(error);
  }

  /** The sign-in card's error, under its buttons: error colors, read out at once, and on the desktop app the way in that needs no passkey here. */
  function signInProblem(text) {
    const box = main.querySelector(".signin .signin-problem");
    if (!box) return text && toast(text, true);
    box.hidden = !text;
    box.querySelector(".error").textContent = text || "";
  }

  /** Sign in with your browser, from this page: the app's gate sees #browser-sign-in-<n> and starts it; a passkey check still waiting here ends first. */
  let browserAsks = 0;
  function askBrowserSignIn() {
    passkeyTurn += 1;
    SimpleWebAuthnBrowser.WebAuthnAbortService?.cancelCeremony();
    signInProblem(null);
    const waiting = main.querySelector(".signin .signin-waiting");
    if (waiting) waiting.hidden = true;
    const before = `${location.pathname}${location.search}${location.hash}`;
    browserAsks += 1;
    // replace: no history entry; the address goes back at once, a door value with it, and the gate saw the in-page navigation.
    location.replace(`#browser-sign-in-${browserAsks}`);
    history.replaceState(null, "", before);
  }

  /** A passkey that signed in to a banned account: why, the terms, and an appeal to the Golemworks admins with the token that sign-in got (README "Appeals"). */
  function suspendedView(ban) {
    const when = new Date(ban.at);
    const message = h("textarea", { id: "appeal-message", maxlength: "1000", rows: "5", placeholder: "Why should this account be restored?", "aria-label": "Your appeal" });
    const result = h("p", { class: "error", role: "status", id: "appeal-result" });
    const send = h("button", { type: "button", class: "primary", id: "appeal-send", busy: "Sending…", onclick: () => submit() }, "Send appeal");
    const submit = async () => {
      send.disabled = true;
      result.className = "error";
      try {
        await api("POST", "/api/auth/appeal", { appealToken: ban.appealToken, message: message.value });
        result.className = "note";
        result.textContent = "Your appeal was sent to the Golemworks admins. If they restore the account, sign in again.";
        message.value = "";
      } catch (error) {
        result.textContent = error.message;
      }
      send.disabled = false;
    };
    main.replaceChildren(h("div", { class: "signin suspended-signin" }, [
      h("img", { src: "/icons/icon-192.png", alt: "" }),
      h("h2", {}, "This account is suspended"),
      h("p", {}, ["It was suspended for violating the Golemworks Terms of Service. ", h("a", { href: ban.terms || TERMS_URL, target: "_blank", rel: "noopener noreferrer", id: "terms-link" }, "Read the Terms of Service")]),
      ban.reason ? h("p", { id: "suspended-reason" }, `Reason: ${ban.reason}`) : null,
      Number.isNaN(when.getTime()) ? null : h("p", { class: "note" }, `Suspended ${when.toLocaleString()}`),
      h("p", { class: "note" }, "Nothing in the account was deleted. If you think this is a mistake, appeal: the Golemworks admins read every appeal, up to three a day."),
      h("label", { class: "field" }, [h("span", {}, "Appeal"), message]),
      send,
      result,
      h("button", { type: "button", onclick: () => signInView() }, "Back to sign in"),
    ]));
  }

  function signInView() {
    if (typeof Tour !== "undefined") Tour.stop();
    tabs.hidden = true;
    title.textContent = "Golemworks";
    document.getElementById("back").hidden = true;
    document.querySelector(".brand-mark").hidden = false;
    const grant = linkGrant();
    // A computer's browser never makes a phone's passkey, so an account begun there could never hold its key: the link goes to the phone first.
    if (grant && !grant.setupToken && !DESKTOP && typeof SignupQR !== "undefined" && !SignupQR.phoneBrowser()) return toPhoneView();
    const button = grant
      ? h("button", { type: "button", class: "primary", onclick: () => registerPasskey(grant) }, grant.signup ? "Create my account" : DESKTOP ? "Create a passkey for this computer" : "Create a passkey for this device")
      : h("button", { type: "button", class: "primary", onclick: signIn }, "Sign in with passkey");
    // A computer on the setup page: sent by Mobile, or opened here first. The words must be true of both.
    const settingUp = location.hash.startsWith("#start") && GetStarted.deviceOf(navigator.userAgent, navigator.maxTouchPoints || 0).computer;
    const welcome = grant?.signup
      ? `You were invited to Golemworks. ${DESKTOP ? `${CHECK} saves` : "This device saves"} a passkey for your new account: no password or email. The link works once.`
      : null;
    main.replaceChildren(h("div", { class: "signin" }, [
      h("img", { src: "/icons/icon-192.png", alt: "" }),
      h("h2", {}, "Golemworks"),
      h("p", {}, welcome || (DESKTOP
        ? grant ? `Set up this computer: ${CHECK} saves a passkey that signs you in from now on.` : `Your Golemworks account: the same settings as Mobile. Sign in with ${CHECK} on this computer, or with another device.`
        : grant ? "Set up this device: it saves a passkey that signs you in from now on." : settingUp ? "Sign in with your passkey to set up this computer. If you made it in Mobile, choose another device and scan the code." : "See your golems, and what they need from you.")),
      grant?.signup ? h("p", { class: "note", id: "operator-sees" }, OPERATOR_SEES) : null,
      handoff && !grant ? h("p", { class: "note", id: "handoff-waiting" }, "The Golemworks app on this computer is waiting: sign in here, then sign it in.") : null,
      button,
      // A Mac's app has no passkey of its own (golemworks sign-in-gate.js): Add this computer would wait on Touch ID forever there (G-1469), so Sign in with your browser is its way in.
      DESKTOP && !grant && !MAC ? h("button", { type: "button", onclick: addComputer }, "Add this computer") : null,
      h("p", { class: "note signin-waiting", role: "status", hidden: true }, `Waiting for ${CHECK}…`),
      signInProblemBox(),
      DESKTOP && !grant && !MAC ? h("p", { class: "note" }, `No passkey on this computer yet? Add this computer: ${CHECK} makes one here, and Mobile approves it.`) : null,
      siteHomeLink(grant) ? h("p", { class: "note new-here" }, ["New here? ", h("a", { href: "/" }, "See what Golemworks does")]) : null,
    ]));
  }

  /** A sign-up or invite link opened in a computer's browser: its QR code and text for the phone, and no passkey made here. */
  function toPhoneView() {
    const link = location.href;
    const shown = h("span", { class: "invite-url", id: "qr-link" }, link);
    main.replaceChildren(h("div", { class: "signin qr-signup" }, SignupQR.panel(h, link, shown, () => copyLink(link, shown, "Link copied", "Could not copy. The link is selected: copy it from there."))));
  }

  /** The desktop app on this computer asked to sign in through this browser: one press, with its own passkey check, sends it a one-time grant on its loopback port, which only the app (holding the PKCE verifier) can spend. */
  function handoffView() {
    if (typeof Tour !== "undefined") Tour.stop();
    tabs.hidden = true;
    title.textContent = "Golemworks";
    document.getElementById("back").hidden = true;
    document.querySelector(".brand-mark").hidden = false;
    const note = h("p", { class: "error", role: "status" });
    // Signed in to another account than the computer's: sign out here and sign in to that one, keeping the ask.
    const signOut = h("button", { type: "button", id: "handoff-sign-out", hidden: true, busy: "Signing out…", onclick: () => (statsFilters.keep({}), api("POST", "/api/auth/logout", {}).catch(() => {}).then(() => start())) }, "Sign out");
    const ask = () => api("POST", "/api/auth/handoff/approve", { challenge: handoff.challenge, ...(handoff.door ? { door: handoff.door } : {}) });
    const key = `handoff:${handoff.challenge}`;
    const approve = async () => {
      // The app stopped listening by now: a grant would go nowhere.
      if (!(Date.now() - handoff.at < Handoff.WAIT_MS)) {
        dropHandoff();
        note.textContent = "This sign-in waited too long. Press Sign in with your browser in the app again.";
        send.disabled = true;
        return;
      }
      send.disabled = true;
      note.textContent = "";
      try {
        // A computer's browser always needs a check for this ask: the passkey sheet opens inside the press, before any round trip (Safari opens one only from a tap).
        const checked = me?.strict ? checkThenSend(ask, key).catch((error) => (error.faceId ? retryFaceId(ask, error, key) : Promise.reject(error))) : withFaceId(ask);
        const { grant } = await checked;
        const to = Handoff.loopback(handoff, grant);
        dropHandoff();
        location.replace(to);
      } catch (error) {
        note.textContent = error.message;
        signOut.hidden = error.status !== 403;
        send.disabled = false;
      }
    };
    const send = h("button", { type: "button", class: "primary", id: "handoff-approve", busy: "Signing the app in…", onclick: approve }, "Sign in the app");
    main.replaceChildren(h("div", { class: "signin handoff" }, [
      h("img", { src: "/icons/icon-192.png", alt: "" }),
      h("h2", {}, "Sign in the Golemworks app"),
      h("p", {}, "The Golemworks app on this computer asked to sign in to your account. Continue only if you just pressed Sign in with your browser in the app."),
      send,
      h("button", { type: "button", id: "handoff-cancel", onclick: () => (dropHandoff(), start()) }, "Cancel"),
      note,
      signOut,
    ]));
  }

  /** On the public site (the app at /app.html), a visitor who followed Sign in can get back to the front page; not on the desktop, an invite, the Home Screen app, or a browser that signed in before (site/gate.js sends it straight back). */
  function siteHomeLink(grant) {
    const standalone = window.matchMedia?.("(display-mode: standalone)").matches || navigator.standalone === true;
    let signedInBefore = true;
    try {
      signedInBefore = Boolean(localStorage.getItem("golemworks-signed-in"));
    } catch {}
    return !DESKTOP && !grant && !standalone && !signedInBefore && location.pathname.endsWith("/app.html");
  }

  /** The desktop's first passkey: made here, then waiting until the phone approves it (Face ID) against the code shown here. No invite link crosses this computer. */
  async function addComputer() {
    const turn = passkeyTurnStart();
    try {
      const { options, challengeId } = await api("POST", "/api/auth/desktop/options", { ...door, name: deviceName() });
      passkeyStep(turn, `Waiting for ${CHECK}…`, false);
      const response = await SimpleWebAuthnBrowser.startRegistration({ optionsJSON: options });
      passkeyStep(turn, "Saving…", true);
      const { code, expiresAt } = await api("POST", "/api/auth/desktop/verify", { challengeId, response, name: deviceName(), ...door });
      passkeyTurnEnd(turn);
      main.querySelector(".signin").replaceChildren(
        h("h2", {}, "Approve in Mobile"),
        h("div", { class: "code", "aria-label": `Code ${code.split("").join(" ")}` }, code),
        h("p", {}, `In Mobile: Settings > Account, approve the passkey with this code (until ${new Date(expiresAt).toLocaleTimeString([], { hour: "numeric", minute: "2-digit" })}). Then sign in here.`),
        h("button", { type: "button", class: "primary", onclick: signIn }, "Sign in with passkey"),
        h("p", { class: "note signin-waiting", role: "status", hidden: true }, `Waiting for ${CHECK}…`),
        signInProblemBox(),
      );
    } catch (error) {
      passkeyTurnEnd(turn, error, "add");
    }
  }

  /** Where the sign-in card says a passkey press failed: right under its buttons, in error colors, announced; on the desktop app it offers Sign in with your browser. */
  function signInProblemBox() {
    return h("div", { class: "signin-problem", role: "alert", hidden: true }, [
      h("p", { class: "error" }),
      BROWSER_SIGN_IN ? h("button", { type: "button", class: "primary signin-problem-browser", onclick: askBrowserSignIn }, "Sign in with your browser") : null,
    ]);
  }

  // ---------- start ----------

  // ---------- artifacts ----------

  let artifacts = null; // { workshops: [{ id, name, online, items }] }
  const artifactFilters = { workshop: "", kind: "" };
  const ARTIFACT_STATE = { marked: "Marked for deletion", deleting: "Deleting", deleted: "Deleted", failed: "Delete failed" };
  let markdown = null;

  // Which Claude account each artifact link was published from, for the chip beside it in Chat and Waiting: read off the opened list, again every few minutes off the Artifacts screen.
  let artifactsAt = 0;
  const ACCOUNTS_EVERY_MS = 5 * 60 * 1000;
  ArtifactAccounts.onChange(() => ArtifactAccounts.mark(document.body));

  /** Reads the Artifacts list. Off its screen (the account map's refresh) it only updates the list and the map: no render, and a 401 is left to the feed's own poll rather than sent to sign-in. */
  async function loadArtifacts() {
    const shown = screen === "artifacts";
    artifactsAt = Date.now(); // a failed read waits the same 5 minutes as a good one
    try {
      artifacts = await opened("artifacts", await api("GET", "/api/artifacts"));
      ArtifactAccounts.set(ArtifactAccounts.fromItems((artifacts?.workshops || []).flatMap((w) => w.items || [])));
    } catch (error) {
      if (error.status === 401 && shown) return start();
    }
    // Typing in the search box holds quiet renders; the cards under it still take the new list.
    if (shown && screen === "artifacts") document.activeElement === artifactSearch ? showArtifacts() : quietRender();
  }

  // Search runs here, over the list this device opened (public/artifact-list.js); the box and the cards' holder outlive a render, so typing keeps focus.
  let artifactQuery = "";
  let artifactSearch = null;
  let artifactCards = null;

  function artifactsView() {
    if (!artifacts) return loading();
    const select = (label, key, options) => {
      const node = h("select", { "aria-label": label, onchange: (e) => { artifactFilters[key] = e.target.value; render(); } }, [h("option", { value: "" }, "All"), ...options.map(([value, text]) => h("option", { value }, text))]);
      node.value = artifactFilters[key];
      return h("label", {}, [label, node]);
    };
    const bar = h("div", { class: "filters" }, [select("Workshop", "workshop", artifacts.workshops.map((w) => [w.id, w.name])), select("Kind", "kind", [["claude", "Claude artifacts"], ["file", "Markdown files"]])]);
    artifactSearch ||= h("input", { type: "search", class: "artifact-search", placeholder: "Search titles, golems, workspaces", "aria-label": "Search artifacts", enterkeyhint: "search", oninput: (e) => { artifactQuery = e.target.value; showArtifacts(); } });
    if (artifactSearch.value !== artifactQuery) artifactSearch.value = artifactQuery;
    artifactCards ||= h("div", { class: "artifact-cards" });
    showArtifacts();
    return h("div", { class: "cards" }, [artifactSearch, bar, artifactCards]);
  }

  function showArtifacts() {
    if (!artifactCards || !artifacts) return;
    const { pinned, groups, shown, total, searching } = ArtifactList.groups(artifacts, { ...artifactFilters, query: artifactQuery });
    const several = artifacts.workshops.length > 1;
    const sections = [{ pinned: true, items: pinned }, ...groups.map(({ w, entries }) => ({ w, items: entries.map((entry) => ({ w, ...entry })) }))];
    const page = ListPager.page("artifacts", sections, JSON.stringify([artifactFilters, artifactQuery.trim()]));
    const nodes = page.groups.flatMap((group, i) => [
      h("h2", { class: group.pinned ? "group artifact-pinned" : "group", ...(i ? {} : ListPager.top("artifacts")) }, group.pinned ? `Pinned · ${group.count}` : `${group.w.name} · ${group.count}${group.w.online ? "" : " · offline"}`),
      ...group.items.map(({ w, item, snippet }) => artifactCard(w, item, snippet, group.pinned && several)),
    ]);
    const bar = ListPager.bar(h, page, "Artifacts", showArtifacts);
    if (bar) nodes.push(bar);
    const none = searching ? `No artifacts match “${artifactQuery.trim()}”${artifactFilters.workshop || artifactFilters.kind ? " with these filters" : ""}.` : total ? "Nothing matches these filters." : "Claude artifacts your golems publish and the Markdown they write show here.";
    if (!shown) nodes.push(h("div", { class: "empty" }, [h("strong", {}, "No artifacts"), none]));
    artifactCards.replaceChildren(...nodes);
  }

  /** text with the searched words in <mark>, as nodes. */
  const searchMarked = (text) => (artifactQuery.trim() ? ArtifactSearch.pieces(text, artifactQuery).map((p) => (p.hit ? h("mark", {}, p.text) : p.text)) : [text]);

  const SNIPPET_FIELD = { url: "Link", path: "Path", description: "Description", body: "Text" };

  function artifactCard(w, item, snippet = null, showWorkshop = false) {
    const parts = [item.kind === "claude" ? "Claude artifact" : "Markdown", ago(item.at), item.golem, item.workspace, showWorkshop ? w.name : null].filter(Boolean);
    const meta = parts.flatMap((part, index) => [...(index ? [" · "] : []), ...(part === item.golem || part === item.workspace ? searchMarked(part) : [part])]);
    const gone = item.state === "deleted";
    const title = searchMarked(item.title);
    return h("div", { class: `card artifact${gone ? " gone" : ""}`, "data-kind": item.kind, "data-state": item.state || "" }, [
      h("div", { class: "card-top" }, [
        item.url && !gone ? h("a", { class: "card-name artifact-title", href: item.url, target: "_blank", rel: "noopener noreferrer" }, title) : item.readable ? h("button", { type: "button", class: "card-name artifact-title link", onclick: () => openArtifact(w, item) }, title) : h("span", { class: "card-name artifact-title" }, title),
        item.account ? h("span", { class: "artifact-account", "data-own": "", title: ArtifactAccounts.title(item.account) }, item.account) : null,
        item.state ? h("span", { class: "tag artifact-state", "data-state": item.state }, ARTIFACT_STATE[item.state]) : null,
      ]),
      h("div", { class: "card-meta" }, meta),
      snippet ? h("div", { class: "card-meta artifact-snippet" }, [h("span", { class: "artifact-snippet-field" }, SNIPPET_FIELD[snippet.field] || snippet.field), " ", ...searchMarked(snippet.text)]) : null,
      item.namesOnly ? h("div", { class: "card-status" }, "Names only: open it on the desktop") : null,
      item.state === "failed" && item.error ? h("div", { class: "card-attention" }, item.error) : null,
      gone ? null : h("div", { class: "row artifact-actions" }, [
        item.pinnable ? h("button", { type: "button", class: "small artifact-pin", "aria-pressed": item.pinnedAt ? "true" : "false", busy: { label: item.pinnedAt ? "Unpinning…" : "Pinning…", key: `pin:${w.id}:${item.id}` }, onclick: () => pin(w, item, !item.pinnedAt) }, item.pinnedAt ? "Unpin" : "Pin") : null,
        !item.state || item.state === "failed" ? h("button", { type: "button", class: "small danger", onclick: () => confirmMark(w, item) }, item.state === "failed" ? "Try again" : "Mark for deletion") : null,
        item.state === "marked" ? h("button", { type: "button", class: "small", busy: { label: "Unmarking…", key: `mark:${w.id}:${item.id}` }, onclick: () => unmark(w, item) }, "Unmark") : null,
      ]),
    ]);
  }

  function showSheet(children) {
    // A sheet asks for an answer: the tour gets out of its way.
    if (typeof Tour !== "undefined") Tour.stop();
    // A golem's chat still loading never draws over this sheet (the opening sheet puts its own wait back after).
    opens.cancel();
    const body = h("div", { class: "sheet-body" }, [h("div", { class: "sheet-head" }, [h("div", { class: "sheet-grip", "aria-hidden": "true" }), children[0]]), ...children.slice(1)]);
    closeReplies({ focus: false });
    sheet.replaceChildren(body);
    sheet.hidden = false;
    sheet.onclick = (e) => {
      if (e.target === sheet) closeSheet();
    };
    if (typeof SheetDrag !== "undefined") SheetDrag.attach({ body, handles: [body.querySelector(".sheet-head")], onClose: closeSheet, reducedMotion: () => matchMedia("(prefers-reduced-motion: reduce)").matches });
    return body;
  }

  async function openArtifact(w, item) {
    const content = h("div", { class: "markdown" }, h("p", { class: "note" }, "Loading"));
    const body = showSheet([h("div", {}, [h("h2", { id: "sheet-title" }, item.title), h("div", { class: "card-meta" }, [w.name, item.golem, "read only"].filter(Boolean).join(" · "))]), content, h("p", {}, h("button", { type: "button", class: "sheet-close", onclick: closeSheet }, "Close"))]);
    body.querySelector(".sheet-close")?.focus({ preventScroll: true });
    try {
      const got = await opened("artifactText", artifacts?.accountId, w.id, item.id, await api("GET", `/api/artifacts/${encodeURIComponent(w.id)}/${item.id}/text`));
      markdown ||= markdownit({ html: false, linkify: true }); // "<title>" in a golem's prose is text, not a tag that swallows the rest
      content.innerHTML = DOMPurify.sanitize(markdown.render(got.text));
      for (const link of content.querySelectorAll("a[href]")) Object.assign(link, { target: "_blank", rel: "noopener noreferrer" });
      // Images would load from the PC's folders, which the phone cannot reach: their alt text stands in.
      for (const img of content.querySelectorAll("img")) img.replaceWith(h("span", { class: "note" }, `[${img.alt || "image"}]`));
      if (got.truncated) content.append(h("p", { class: "note" }, "Only the first 200 KB is shown. The rest is on the desktop."));
    } catch (error) {
      content.replaceChildren(h("p", { class: "card-attention" }, error.message));
    }
  }

  function confirmMark(w, item) {
    const what = item.kind === "claude" ? "A golem deletes this Claude artifact from claude.ai in about 2 minutes; Claude asks you to confirm each one when it runs. Its link stops working for everyone." : "Your PC moves this file to the Recycle Bin in about 2 minutes.";
    const body = showSheet([
      h("h2", { id: "sheet-title" }, "Delete this artifact?"),
      h("p", { class: "artifact-confirm-title" }, item.title),
      h("p", {}, `${what} This cannot be undone once it runs; until then you can unmark it.`),
      h("div", { class: "row" }, [
        h("button", { type: "button", class: "sheet-close", onclick: closeSheet }, "Cancel"),
        h("button", { type: "button", class: "primary danger-fill", busy: { label: "Marking…", key: `mark:${w.id}:${item.id}` }, onclick: () => mark(w, item) }, "Mark for deletion"),
      ]),
    ]);
    body.querySelector(".sheet-close")?.focus({ preventScroll: true });
  }

  async function mark(w, item) {
    // Face ID before any await, so Safari opens the passkey sheet from this tap.
    const sent = withFaceId(() => api("POST", `/api/artifacts/${encodeURIComponent(w.id)}/${item.id}/mark`, {}));
    closeSheet();
    try {
      const out = await sent;
      item.state = out.state;
      toast("Marked for deletion");
    } catch (error) {
      toast(error.message, true);
    }
    render();
    loadArtifacts();
  }

  /** One tap at a time (its busy key): a second before the answer would act on the old pin. */
  async function pin(w, item, pinned) {
    try {
      const out = await api("POST", `/api/artifacts/${encodeURIComponent(w.id)}/${item.id}/${pinned ? "pin" : "unpin"}`, {});
      item.pinnedAt = out.pinnedAt;
      toast(pinned ? "Pinned" : "Unpinned");
    } catch (error) {
      toast(error.message, true);
    }
    render();
    loadArtifacts();
  }

  async function unmark(w, item) {
    try {
      const out = await api("POST", `/api/artifacts/${encodeURIComponent(w.id)}/${item.id}/unmark`, {});
      item.state = out.state;
      toast("Mark taken back");
    } catch (error) {
      toast(error.message, true);
    }
    render();
    loadArtifacts();
  }

  // ---------- waiting on you ----------

  let waiting = null; // { now, people, later }
  const KIND_TEXT = { stopped: "Stopped", paused: "Paused", gate: "Gate", permission: "Approval", plan: "Plan", question: "Question", dialog: "Dialog", ask: "Question", needs: "Needs you", proposed: "Says done", task: "Task", followup: "Follow-up", pr: "PR", draft: "Draft", other: "Ask" };

  async function loadWaiting() {
    try {
      const view = await api("GET", `/api/waiting?today=${localDay()}&tz=${new Date().getTimezoneOffset()}&zone=${timeZone()}`);
      let next = sealed ? sealed.waiting(view, feed) : view;
      // Sealed tasks (or ones this phone has seen sealed): the hub cannot pick the ones that need you, so this device does from its merged list.
      if ((feed?.encryption?.tasksSealed || taskReader?.sticky(myAccount())) && typeof GolemworksSealed !== "undefined") {
        tasks = await openTasks(await api("GET", "/api/tasks"));
        next = { ...GolemworksSealed.withTasks(next, tasks?.tasks || [], localDay()), note: tasks?.warning || tasks?.problem || null };
      }
      waiting = next;
    } catch (error) {
      if (error.status === 401) return start();
    }
    if (screen === "waiting") quietRender();
  }

  function waitingView() {
    if (!waiting) return loading();
    const list = h("div", { class: "cards" });
    if (waiting.note) list.append(h("p", { class: "note" }, waiting.note));
    const section = (title, items) => {
      if (!items.length) return;
      // Each section has its own pages, so a long Now leaves the people and Later in reach.
      const key = `waiting:${title}`;
      const page = ListPager.page(key, [{ items }]);
      list.append(h("h2", { class: "group", ...ListPager.top(key) }, `${title} · ${items.length}`), ...page.groups.flatMap((group) => group.items.map((item) => ArtifactAccounts.mark(waitingCard(item)))));
      const bar = ListPager.bar(h, page, title, render);
      if (bar) list.append(bar);
    };
    section("Now", waiting.now);
    for (const group of waiting.people) section(`Waiting on ${group.person}`, group.items);
    section("Later", waiting.later);
    if (!waiting.now.length && !waiting.people.length && !waiting.later.length) list.append(h("div", { class: "empty" }, [h("strong", {}, "Nothing is waiting on you"), "Golems' needs, held gates, PRs and drafts for your go, and tasks due soon show here."]));
    return list;
  }

  /** A golem's need is read from its open questions, which carry the options; anything else from the item. */
  function waitingSpoken(item) {
    const asks = item.paneId ? (feed?.asks || []).filter((a) => a.workshopId === item.workshopId && a.golemId === item.paneId && Needs.open(a)) : [];
    if (!asks.length) return Speech.waiting(item);
    const heard = asks.map((a) => Speech.question(a, AskContext.of(a), AskContext.menu(a)));
    return [Speech.waiting({ title: item.title, ask: item.ask, unblocks: item.unblocks, points: item.points, detail: item.kind === "gate" ? item.detail : null }), ...heard].join(" ");
  }

  function waitingCard(item) {
    const place = item.standing ? "Standing" : item.runPlace ? `#${item.runPlace} · ${PriorityList.bucketName(item.bucket)}` : null;
    const meta = [place, item.workshop, item.workspace, item.golem && item.golem !== item.title ? item.golem : null].filter(Boolean).join(" · ");
    const actions = [];
    if (item.paneId && item.workshopId) actions.push(h("a", { class: "button small", href: `#fleet&golem=${encodeURIComponent(`${item.workshopId}/${item.paneId}`)}&sheet=1` }, item.kind === "gate" ? "Approve or hold" : "Answer"));
    if (item.kind === "task" || item.kind === "proposed") actions.push(h("button", { type: "button", class: "small", busy: { label: "Saving…", key: `waiting:${item.workshopId || ""}:${item.id}:done` }, onclick: () => waitingTask(item, { status: "done" }, "Done") }, item.kind === "proposed" ? "Confirm done" : "Done"));
    if (item.kind === "followup") {
      actions.push(h("button", { type: "button", class: "small", busy: { label: "Saving…", key: `waiting:${item.workshopId || ""}:${item.id}:done` }, onclick: () => waitingTask(item, { status: "done" }, "Done") }, "Done"));
      actions.push(h("button", { type: "button", class: "small", busy: { label: "Snoozing…", key: `waiting:${item.workshopId || ""}:${item.id}:waitingOn` }, onclick: () => waitingTask(item, { waitingOn: { person: item.person, followUp: plusDays(3) } }, "Snoozed 3 days") }, "Snooze 3 days"));
    }
    // Approve, OK to merge: the merge OK for the head commit this card shows; the workshop refuses it when the PR has newer commits.
    const approval = item.kind === "pr" ? item.approval : null;
    const approvedHere = approval && approval.head === item.head;
    if (item.kind === "pr" && item.postId && item.head && !approvedHere) {
      actions.push(h("button", { type: "button", class: "small primary waiting-approve", busy: { label: "Approving…", key: `waiting:${item.workshopId || ""}:${item.id}:approve` }, onclick: () => answerPost(item, { decision: "approve", head: item.head }) }, `${approval ? "Approve again" : "Approve"}, OK to merge (${item.head.slice(0, 12)})`));
    }
    if (item.postId) {
      for (const [i, option] of item.options.entries()) actions.push(h("button", { type: "button", class: "small", busy: { label: "Sending…", key: `waiting:${item.workshopId || ""}:${item.id}:option:${i}` }, onclick: () => answerPost(item, { option: i }) }, option));
      actions.push(h("button", { type: "button", class: "small", onclick: () => replyPost(item) }, "Reply"));
      actions.push(h("button", { type: "button", class: "small", busy: { label: "Dismissing…", key: `waiting:${item.workshopId || ""}:${item.id}:dismiss` }, onclick: () => answerPost(item, { decision: "dismiss" }) }, "Dismiss"));
    }
    return h("div", { class: `card waiting${item.priority === "urgent" ? " attention" : ""}`, "data-kind": item.kind }, [
      h("div", { class: "card-top" }, [h("span", { class: "card-name" }, item.title), h("span", { class: "tag waiting-kind", "data-kind": item.kind }, KIND_TEXT[item.kind] || item.kind)]),
      h("div", { class: "waiting-ask" }, linked(item.ask || "needs you")),
      readControls(`waiting:${item.workshopId || ""}:${item.id}`, waitingSpoken(item), item.golem || item.workshop || "this item", "item"),
      item.unblocks ? h("div", { class: "card-meta waiting-unblocks" }, linked(item.unblocks)) : null,
      item.points?.length ? h("ul", { class: "waiting-points" }, item.points.map((point) => h("li", {}, linked(point)))) : null,
      item.page ? h("a", { class: "waiting-page", href: item.page, target: "_blank", rel: "noopener noreferrer" }, item.pageLabel || "Open the page") : null,
      item.detail ? h("div", { class: "waiting-detail" }, linked(item.detail)) : null,
      item.url ? h("a", { class: "waiting-link", href: item.url, target: "_blank", rel: "noopener noreferrer" }, "Open the PR") : null,
      approval ? h("div", { class: `waiting-approved${approvedHere ? "" : " stale"}` }, `Approved by ${approval.by}, ${ago(approval.at)}, at ${approval.head.slice(0, 12)}${approvedHere ? "" : `. New commits since: the head is now ${item.head.slice(0, 12)}`}`) : null,
      meta ? h("div", { class: "card-meta" }, meta) : null,
      actions.length ? h("div", { class: "row waiting-actions" }, actions) : null,
    ]);
  }

  const plusDays = (n) => new Date(Date.now() + n * 86400000).toLocaleDateString("en-CA");

  async function waitingTask(item, set, said) {
    try {
      await saveTask(item.taskId, { set });
      toast(said);
    } catch (error) {
      toast(error.message, true);
    }
    loadWaiting();
  }

  async function answerPost(item, body) {
    // Face ID before any await, so Safari opens the passkey sheet from this tap.
    const sent = withFaceId(async () => {
      const acts = await sealerFor(item.workshopId);
      const id = acts?.uuid();
      const payload = acts ? { id, sealed: acts.seal(item.workshopId, "waiting", id, { postId: item.postId, ...body }) } : body;
      return api("POST", `/api/waiting/${encodeURIComponent(item.workshopId)}/${item.postId}/answer`, payload);
    });
    closeSheet();
    try {
      await sent;
      toast(body.decision === "dismiss" ? "Dismissed" : body.decision === "approve" ? `Approved: your OK to merge went to ${item.golem || "its golem"}` : `Sent to ${item.golem || "its overlord"}`);
    } catch (error) {
      toast(error.message, true);
    }
    loadWaiting();
  }

  function replyPost(item) {
    const box = h("textarea", { rows: "4", maxlength: "2000", "aria-label": "Your answer" });
    const body = showSheet([
      h("h2", { id: "sheet-title" }, item.title),
      h("p", {}, item.ask),
      box,
      h("div", { class: "row" }, [h("button", { type: "button", class: "sheet-close", onclick: closeSheet }, "Cancel"), h("button", { type: "button", class: "primary", busy: { label: "Sending…", key: `waiting:${item.workshopId || ""}:${item.id}:text` }, onclick: () => box.value.trim() && answerPost(item, { text: box.value.trim() }) }, "Send")]),
    ]);
    body.querySelector("textarea")?.focus({ preventScroll: true });
  }

  // ---------- tasks ----------

  let tasks = null; // { tasks, workshops: [{ id, name, online, workspaces }] }
  // Today first: what is due today, overdue, or urgent.
  const taskFilters = { workspace: "", status: "today" };
  const PRIORITY_TEXT = { urgent: "Urgent", high: "High", normal: "Normal", low: "Low" };
  const STATUS_TEXT = { todo: "To do", doing: "Doing", waiting: "Waiting", done: "Done", canceled: "Canceled" };
  const CLOSED = ["done", "canceled"];
  const localDay = () => new Date().toLocaleDateString("en-CA");

  async function loadTasks() {
    try {
      tasks = await openTasks(await api("GET", "/api/tasks"));
    } catch (error) {
      if (error.status === 401) return start();
    }
    if (screen === "tasks") quietRender();
  }

  // Sealed tasks (README "Encryption required"): the hub keeps a snapshot and ops it cannot read; this device opens and merges them (public/task-merge.js).
  const tasksSealed = () => Boolean((tasks?.sealed && !tasks?.untrusted) || feed?.encryption?.tasksSealed);
  // Per account: tasks once seen sealed stay sealed here, and the newest list merged (public/task-merge.js reader).
  const taskReader = typeof TaskReader !== "undefined" ? TaskReader.reader({ storage: localStorage }) : null;
  const myAccount = () => (typeof Acts !== "undefined" ? Acts.localMemo(localStorage).get("account") : null);

  /** The Tasks view from GET /api/tasks: plaintext as sent (unless this phone has seen them sealed); sealed, opened with the account key and merged as every reader merges them. */
  async function openTasks(got) {
    let acts = null;
    try {
      acts = await sealer();
    } catch (error) {
      if (got?.sealed) return { tasks: [], workshops: got.workshops || [], sealed: true, problem: `Tasks did not open here: ${error.message}` };
    }
    return taskReader ? taskReader.view(got, { acts }) : got;
  }

  /** A create or an edit: sealed as a task op for an account whose tasks are encrypted, else the hub's plaintext routes; never plaintext once this phone has seen them sealed. */
  async function saveTask(taskId, change) {
    const acts = await sealer();
    if (!tasksSealed()) {
      if (taskReader?.sticky(acts?.accountId())) throw new Error("The hub says tasks are no longer protected. Mobile here does not trust that, so it sent nothing");
      return api("POST", change.create ? "/api/tasks" : `/api/tasks/${encodeURIComponent(taskId)}`, change.create ? { task: change.create } : { set: change.set });
    }
    if (!acts) throw new Error("This device isn't approved yet: approve it from another device. Nothing was sent.");
    const op = { opId: crypto.randomUUID(), taskId: taskId || crypto.randomUUID(), at: new Date().toISOString(), by: "you", operator: true, ...change, ...(change.create ? { arrival: true } : {}) };
    return api("POST", "/api/tasks/sealed", { opId: op.opId, sealed: acts.seal("tasks", "task-op", op.opId, op) });
  }

  /** A workshop's workspace names: the hub's list, or the opened summary's for a sealed workshop the hub cannot read. */
  function workspacesOf(w) {
    if (w.workspaces?.length) return w.workspaces;
    const opened = feed?.workshops.find((f) => f.id === w.id)?.workspaces;
    return Array.isArray(opened) ? opened.map((space) => (typeof space === "string" ? space : space?.name)).filter((name) => typeof name === "string") : [];
  }

  /** Workshops online with this workspace: Start golem goes to the first. General is every workshop's default. */
  function starters(task) {
    const want = (task.workspace || "General").toLowerCase();
    return (tasks?.workshops || []).filter((w) => w.online && (want === "general" || workspacesOf(w).some((label) => label.toLowerCase() === want)));
  }

  function taskMeta(task) {
    const bits = task.area ? [task.area] : [];
    if (task.due) bits.push(task.due < localDay() && !CLOSED.includes(task.status) ? `overdue ${task.due}` : task.due === localDay() ? "due today" : `due ${task.due}`);
    if (task.status !== "todo") bits.push(STATUS_TEXT[task.status]);
    if (task.waitingOn) bits.push(`waiting on ${task.waitingOn.person}${task.waitingOn.followUp ? `, follow up ${task.waitingOn.followUp}` : ""}`);
    if (task.assignee && task.assignee !== "you") bits.push(`for ${task.assignee}`);
    if (task.golem) bits.push(`golem ${task.golem.name}`);
    return bits.join(" · ");
  }

  function tasksView() {
    if (!tasks) return loading();
    const labels = inSpaceOrder([...new Set(tasks.tasks.map((t) => t.workspace).filter(Boolean))]);
    const select = (label, key, options) => {
      const node = h("select", { "aria-label": label, onchange: (e) => { taskFilters[key] = e.target.value; render(); } }, options.map(([value, text]) => h("option", { value }, text)));
      node.value = taskFilters[key];
      return h("label", {}, [label, node]);
    };
    const bar = h("div", { class: "filters" }, [select("Workspace", "workspace", [["", "All"], ...labels.map((w) => [w, w])]), select("Show", "status", [["today", "Today"], ["open", "Open"], ["waiting", "Waiting"], ["done", "Done"], ["all", "All"]])]);
    const list = h("div", { class: "cards" }, [h("button", { type: "button", class: "primary task-new", disabled: Boolean(tasks.problem), onclick: () => editTask(null) }, "New task"), bar]);
    if (tasks.problem) list.append(h("p", { class: "note" }, tasks.problem));
    if (tasks.warning) list.append(h("p", { class: "note" }, tasks.warning));
    if (tasks.seeding) list.append(h("p", { class: "note" }, "A workshop is sending the task list now."));
    if (tasks.skipped) list.append(h("p", { class: "note" }, `${tasks.skipped} task record${tasks.skipped === 1 ? "" : "s"} did not open here (changed, moved or under another key).`));
    if (taskFilters.status === "today") return todayView(list);
    const shown = tasks.tasks.filter((t) => {
      if (taskFilters.workspace && (t.workspace || "") !== taskFilters.workspace) return false;
      if (taskFilters.status === "open") return !CLOSED.includes(t.status);
      if (taskFilters.status === "done") return CLOSED.includes(t.status);
      if (taskFilters.status === "waiting") return t.status === "waiting";
      return true;
    });
    // Priority, then due date (none last), as the desktop orders them.
    const rank = { urgent: 0, high: 1, normal: 2, low: 3 };
    shown.sort((a, b) => Number(CLOSED.includes(a.status)) - Number(CLOSED.includes(b.status)) || rank[a.priority] - rank[b.priority] || (a.due || "9").localeCompare(b.due || "9"));
    const groups = new Map();
    for (const t of shown) {
      const key = t.workspace || "No workspace";
      if (!groups.has(key)) groups.set(key, []);
      groups.get(key).push(t);
    }
    taskGroups(list, [...groups].sort(([a], [b]) => a.localeCompare(b)));
    // While a workshop seals the list, an empty one is not "no tasks": the note above says what is happening.
    if (!shown.length && !tasks.seeding) list.append(h("div", { class: "empty" }, [h("strong", {}, "No tasks"), tasks.tasks.length ? "Nothing matches these filters." : "Add one here, on either desktop, or with gw task add."]));
    return list;
  }

  /** One page of the tasks under their headings ([[name, tasks]]), and the pager. */
  function taskGroups(list, groups) {
    const page = ListPager.page("tasks", groups.map(([name, items]) => ({ name, items })), JSON.stringify(taskFilters));
    for (const [i, group] of page.groups.entries()) list.append(h("h2", { class: "group", ...(i ? {} : ListPager.top("tasks")) }, `${group.name} · ${group.count}`), ...group.items.map(taskCard));
    const bar = ListPager.bar(h, page, "Tasks", render);
    if (bar) list.append(bar);
  }

  /** Today: the operator's open tasks due today, then overdue, then urgent ones not yet due, each highest priority first. */
  function todayView(list) {
    const today = localDay();
    const rank = { urgent: 0, high: 1, normal: 2, low: 3 };
    // A task waiting on someone is a follow-up (Waiting on you, People), not one of today's to-dos.
    const mine = tasks.tasks.filter((t) => !CLOSED.includes(t.status) && t.status !== "waiting" && t.assignee === "you" && (!taskFilters.workspace || (t.workspace || "") === taskFilters.workspace));
    const groups = [
      ["Due today", mine.filter((t) => t.due === today)],
      // Overdue: the most recently missed first, since an old backlog matters less than this week's.
      ["Overdue", mine.filter((t) => t.due && t.due < today).sort((a, b) => b.due.localeCompare(a.due))],
      ["Urgent", mine.filter((t) => t.priority === "urgent" && (!t.due || t.due > today)).sort((a, b) => (a.due || "9").localeCompare(b.due || "9"))],
    ];
    for (const [, items] of groups) items.sort((a, b) => rank[a.priority] - rank[b.priority]);
    taskGroups(list, groups);
    if (!groups.some(([, items]) => items.length) && !tasks.seeding) list.append(h("div", { class: "empty" }, [h("strong", {}, "Nothing due today"), "Nothing of yours is due today, overdue or urgent. Show: Open lists the rest."]));
    return list;
  }

  function taskCard(task) {
    const closed = CLOSED.includes(task.status);
    return h("div", { class: `card task${closed ? " gone" : ""}`, "data-task": task.key, "data-priority": task.priority }, [
      h("button", { type: "button", class: "card-open", onclick: () => editTask(task) }, [
        h("div", { class: "card-top" }, [h("span", { class: "card-name" }, task.title), task.priority === "urgent" || task.priority === "high" ? h("span", { class: "tag task-priority", "data-priority": task.priority }, PRIORITY_TEXT[task.priority]) : null]),
        taskMeta(task) ? h("div", { class: "card-meta" }, taskMeta(task)) : null,
        task.proposedDone ? h("div", { class: "card-status" }, `${task.proposedDone.by} says done`) : null,
      ]),
      closed && !mailLink(task) ? null : h("div", { class: "row task-actions" }, [closed ? null : h("button", { type: "button", class: "small", busy: { label: "Saving…", key: `task:${task.id}` }, onclick: () => setTask(task, { status: "done" }, "Done") }, task.proposedDone ? "Confirm done" : "Done"), mailLink(task)]),
    ]);
  }

  /** Open email: the Gmail thread a task came from (public/task-merge.js mailUrl), or null. */
  function mailLink(task) {
    const url = typeof TaskMerge !== "undefined" ? TaskMerge.mailUrl(task.source) : null;
    return url ? h("a", { class: "button small task-email", href: url, target: "_blank", rel: "noopener" }, "Open email") : null;
  }

  async function setTask(task, set, said) {
    try {
      await saveTask(task.id, { set });
      toast(said);
    } catch (error) {
      toast(error.message, true);
    }
    loadTasks();
  }

  /** The sheet for a new task (task null) or an existing one: every field, Save, and Start golem when a workshop can. */
  function editTask(task) {
    const field = (label, input) => h("label", { class: "task-field" }, [label, input]);
    const pick = (name, values, current) => {
      const node = h("select", { name }, values.map(([value, text]) => h("option", { value }, text)));
      node.value = current;
      return node;
    };
    const form = h("form", { class: "task-form" }, [
      field("Title", h("input", { name: "title", value: task?.title || "", required: true, maxlength: "200" })),
      field("Workspace", h("input", { name: "workspace", value: task?.workspace || taskFilters.workspace || "", list: "task-workspaces" })),
      h("datalist", { id: "task-workspaces" }, [...new Set([...(tasks?.workshops || []).flatMap(workspacesOf),...(tasks?.tasks || []).map((t) => t.workspace).filter(Boolean)])].map((w) => h("option", { value: w }))),
      field("Priority", pick("priority", Object.entries(PRIORITY_TEXT), task?.priority || "normal")),
      field("Due", h("input", { name: "due", type: "date", value: task?.due || "" })),
      task ? field("Status", pick("status", Object.entries(STATUS_TEXT), task.status)) : null,
      field("Waiting on", h("input", { name: "person", value: task?.waitingOn?.person || "", placeholder: "nobody" })),
      field("Follow up", h("input", { name: "followUp", type: "date", value: task?.waitingOn?.followUp || "" })),
      field("Notes", h("textarea", { name: "notes", rows: "6" }, task?.notes || "")),
      h("div", { class: "row" }, [h("button", { type: "button", class: "sheet-close", onclick: closeSheet }, "Cancel"), h("button", { type: "submit", class: "primary" }, task ? "Save" : "Add")]),
    ]);
    form.addEventListener("submit", async (event) => {
      event.preventDefault();
      const f = new FormData(form);
      const value = (name) => String(f.get(name) || "").trim();
      const fields = { title: value("title"), workspace: value("workspace") || null, priority: value("priority"), due: value("due") || null, notes: String(f.get("notes") || "") || null };
      fields.waitingOn = value("person") ? { person: value("person"), followUp: value("followUp") || null } : null;
      if (task) {
        fields.status = value("status");
        if (fields.status === "todo" && fields.waitingOn) fields.status = "waiting";
        if (fields.status === "waiting" && !fields.waitingOn && task.status === "waiting") fields.status = "todo"; // the person cleared
      } else if (fields.waitingOn) fields.status = "waiting";
      // An edit sends only what changed, so a save never reopens, re-closes or overwrites what it did not touch.
      const set = task ? Object.fromEntries(Object.entries(fields).filter(([k, v]) => JSON.stringify(v ?? null) !== JSON.stringify(task[k] ?? null))) : null;
      if (task && !Object.keys(set).length) return closeSheet();
      try {
        await saveTask(task?.id || null, task ? { set } : { create: fields });
        closeSheet();
        toast(task ? "Saved" : "Added");
      } catch (error) {
        toast(error.message, true);
      }
      loadTasks();
    });
    const shops = task && !CLOSED.includes(task.status) ? starters(task) : [];
    const head = h("div", {}, [h("h2", { id: "sheet-title" }, task ? `${task.key} · ${task.title}` : "New task"), task ? h("div", { class: "card-meta" }, `made by ${task.createdBy || "?"}${task.source?.kind === "import" ? `, imported from ${task.source.key}` : ""}`) : null]);
    const extra = [];
    if (task && mailLink(task)) extra.push(h("div", { class: "row" }, [mailLink(task)]));
    if (task?.proposedDone) extra.push(h("p", { class: "task-proposal" }, `${task.proposedDone.by} says it is done: ${task.proposedDone.evidence}`));
    if (task && !task.golem && shops.length) extra.push(h("button", { type: "button", class: "primary task-start", busy: { label: "Starting…", key: `task-start:${task.id}` }, onclick: () => startTask(task) }, `Start golem on ${shops[0].name}`));
    else if (task && !task.golem && !CLOSED.includes(task.status)) extra.push(h("p", { class: "note" }, `No online workshop has the ${task.workspace || "General"} workspace to start a golem in.`));
    showSheet([head, ...extra, form]);
  }

  async function startTask(task) {
    const shop = starters(task)[0]?.id || null;
    let body = null;
    // Face ID before any await. Sealed, the hub cannot read or word the start; built once, since a passkey check covers this exact body.
    const sent = withFaceId(async () => {
      if (!body) {
        const acts = shop ? await sealerFor(shop) : null;
        body = acts ? Acts.taskStart(acts, shop, task) : tasksSealed() ? { workshopId: shop } : {};
      }
      return api("POST", `/api/tasks/${encodeURIComponent(task.id)}/start`, body);
    });
    closeSheet();
    try {
      const out = await sent;
      toast(out.golem ? `Started ${out.golem} on ${out.workshop}` : `Sent to ${out.workshop}`);
    } catch (error) {
      toast(error.message, true);
    }
    loadTasks();
  }

  // ---------- projects ----------

  // Each encrypted workshop's open projects as this device opened them: { open, projects }, { problem } or null (none sent yet).
  let projects = null; // { [workshopId]: ... }
  let projectsAsk = 0;

  /** Fetches and opens every encrypted workshop's Projects record; a plaintext workshop sends none, so it is not asked. */
  async function loadProjects() {
    if (!feed) return;
    const ask = ++projectsAsk;
    const got = {};
    const keyed = feed.workshops.filter((w) => sealedWorkshop(w.id));
    try {
      await Promise.all(keyed.map(async (w) => {
        const record = await api("GET", `/api/projects/${encodeURIComponent(w.id)}`);
        got[w.id] = sealed ? await sealed.projects(feed.accountId, w.id, record) : { problem: "Mobile here cannot open encrypted lists" };
      }));
    } catch (error) {
      if (error.status === 401) return start();
      for (const w of keyed) got[w.id] ||= { problem: error.message };
    }
    // A later fetch (a move's new order) wins over one begun before it.
    if (ask !== projectsAsk) return;
    projects = got;
    if (screen === "projects") quietRender();
  }

  /** Priority | Workspace, kept on this phone (public/projects-list.js). */
  function projectsSort(sort) {
    const pick = (value, label) => h("button", { type: "button", "aria-pressed": String(sort === value), onclick: () => (ProjectsList.keepSort(storage(), value), render()) }, label);
    return h("div", { class: "segments projects-sort", role: "group", "aria-label": "Sort projects" }, [pick("priority", "Priority"), pick("workspace", "Workspace")]);
  }

  function projectsView() {
    if (!feed || !projects) return loading();
    const sort = ProjectsList.sortOf(storage());
    const out = h("div", { class: "cards projects" }, [projectsSort(sort)]);
    const keyed = feed.workshops.filter((w) => sealedWorkshop(w.id));
    const plain = feed.workshops.filter((w) => !sealedWorkshop(w.id));
    // No workshop picker on Work's screens: with several, each one's list under its name.
    for (const w of keyed) {
      const got = projects[w.id];
      const key = `projects:${w.id}`;
      if (keyed.length > 1) out.append(h("h2", { class: "group" }, w.name));
      if (!got) out.append(h("p", { class: "note" }, `${w.name} has not sent its projects yet${w.online === false ? "; it is offline" : ""}.`));
      else if (got.problem) out.append(h("p", { class: "note" }, `Projects from ${w.name} did not open: ${got.problem}.`));
      else if (!got.projects.length) out.append(h("div", { class: "empty" }, [h("strong", {}, "No open projects"), "Projects made on the desktop or with gw project show here in priority order."]));
      else {
        if (w.online === false) out.append(h("p", { class: "note" }, `${w.name} is offline: this is the order it sent last, and projects move again once it is back.`));
        out.append(...ProjectsList.list(h, got.projects, {
          sort,
          order: queueSpaces(w.id),
          movable: w.online !== false,
          onStep: (p, by) => moveProject(w, ProjectsList.step(p, by)),
          drag: (item, list) => dragOn(item, list, (order) => {
            const move = ProjectsList.dropped(got.projects, item.dataset.key, order);
            if (move) moveProject(w, move);
            else render();
          }),
        }), errorSlot(key));
      }
    }
    // Sealed only, from the first day: a workshop that is not encrypted sends no list (as the Overlord's chat and the / list).
    if (plain.length) {
      const names = plain.length === 1 ? `${plain[0].name} isn't` : plain.length === 2 ? `${plain[0].name} and ${plain[1].name} aren't` : `${plain.length} workshops aren't`;
      out.append(h("p", { class: "note projects-plain" }, [`${names} encrypted yet. Projects come to Mobile only encrypted, so the hub never reads them. `, h("a", { href: "#settings/account" }, "Set up encryption")]));
    }
    if (!feed.workshops.length) out.append(h("div", { class: "empty" }, [h("strong", {}, "No workshop paired"), "Pair a computer in Settings > Mobile; its projects show here once it is encrypted."]));
    return out;
  }

  /** A drag or an arrow (Face ID): sealed for the workshop, which moves it unless the order changed since this list showed; the new order comes in its next record. */
  async function moveProject(w, move) {
    const key = `projects:${w.id}`;
    clearError(key);
    try {
      const acts = await sealerFor(w.id);
      if (!acts) throw new Error("Projects move only encrypted, and this device can't encrypt for that workshop yet. Nothing was sent");
      // Built once: a passkey check covers this exact body, so the resend must match it.
      const body = Acts.projectMove(acts, w.id, move);
      const out = await withFaceId(() => api("POST", `/api/workshops/${encodeURIComponent(w.id)}/project-priority`, body));
      if (out.unconfirmed) toast("Sent; the workshop has not confirmed it yet");
    } catch (error) {
      sayError(key, error.message);
    }
    // On any answer, the list again: the new order, or after a refusal the order as it is now.
    await loadProjects();
    render();
  }

  // ---------- Golem Priority (public/priority-list.js) ----------

  let priorityOrders = null; // { [workshopId]: the opened run order, null before one came, or { problem } }
  let priorityAsk = 0;
  let priorityTab = "run";
  const priorityDrafts = new Map(); // workshop id -> { proposal, seen, preview, asking, problem }: changes not applied yet, kept while this page is open

  async function loadPriority() {
    if (!feed) return;
    const ask = ++priorityAsk;
    const got = {};
    const keyed = feed.workshops.filter((w) => sealedWorkshop(w.id));
    try {
      await Promise.all(keyed.map(async (w) => {
        const record = await api("GET", `/api/priority/${encodeURIComponent(w.id)}`);
        got[w.id] = sealed ? await sealed.priority(feed.accountId, w.id, record) : { problem: "Mobile here cannot open encrypted lists" };
      }));
    } catch (error) {
      if (error.status === 401) return start();
      for (const w of keyed) got[w.id] ||= { problem: error.message };
    }
    if (ask !== priorityAsk) return;
    priorityOrders = got;
    // The list moved under a change not applied yet: golemd sorts it again from the list as it is now.
    for (const [id, draft] of priorityDrafts) if (got[id]?.golems && got[id].version !== draft.seen) changePriority(feed.workshops.find((w) => w.id === id), draft.proposal);
    if (screen === "priority") quietRender();
  }

  /** Redraws Golem Priority where it was: the lane's scroll and the field in use stay. Not while a row is held: an answer would tear it away, and the drop draws again. */
  function drawPriority() {
    if (screen !== "priority" || heldRow?.isConnected) return;
    const lanes = [...main.querySelectorAll(".priority-lane")].map((lane) => lane.scrollLeft);
    const field = main.contains(document.activeElement) ? document.activeElement.getAttribute("aria-label") : null;
    render();
    [...main.querySelectorAll(".priority-lane")].forEach((lane, i) => (lane.scrollLeft = lanes[i] || 0));
    if (field) [...main.querySelectorAll("[aria-label]")].find((node) => node.getAttribute("aria-label") === field)?.focus({ preventScroll: true });
  }

  /** A change on this phone: golemd answers with the order it makes, sealed, and saves nothing. Only the newest change's answer shows. */
  async function changePriority(w, proposal) {
    const body = w && priorityOrders?.[w.id];
    if (!proposal || !body?.golems) return drawPriority();
    const draft = { proposal, seen: body.version, preview: priorityDrafts.get(w.id)?.preview || null, asking: true, problem: null };
    priorityDrafts.set(w.id, draft);
    drawPriority();
    try {
      const acts = await sealerFor(w.id);
      if (!acts) throw new Error("This device can't encrypt for that workshop yet. Nothing was sent");
      const ask = Acts.priorityAsk(acts, w.id, { proposal, seen: draft.seen });
      draft.preview = await sealed.priorityPreview(feed.accountId, w.id, ask.id, await api("POST", `/api/priority/${encodeURIComponent(w.id)}/preview`, ask));
    } catch (error) {
      draft.problem = error.message;
    }
    draft.asking = false;
    if (priorityDrafts.get(w.id) === draft) drawPriority();
  }

  /** Apply (Face ID): the whole change saved as one. Refused when the list moved, and the change then stays here, sorted again when the new list comes. */
  async function applyPriority(w) {
    const draft = priorityDrafts.get(w.id);
    if (!draft?.preview || draft.asking) return;
    const key = `priority:${w.id}`;
    clearError(key);
    try {
      const acts = await sealerFor(w.id);
      if (!acts) throw new Error("This device can't encrypt for that workshop yet. Nothing was sent");
      // Built once: a passkey check covers this exact body, so the resend must match it.
      const body = Acts.priorityApply(acts, w.id, { proposal: draft.proposal, seen: draft.seen });
      const out = await withFaceId(() => api("POST", `/api/workshops/${encodeURIComponent(w.id)}/golem-priority`, body));
      if (priorityDrafts.get(w.id) === draft) priorityDrafts.delete(w.id);
      if (out.unconfirmed) toast("Sent; the workshop has not confirmed it yet");
      else {
        // What golemd previewed is what it saved; its own record follows.
        const { preview: _preview, moved: _moved, ...saved } = draft.preview;
        priorityOrders[w.id] = { ...saved, golems: saved.golems.map(({ was: _was, ...g }) => g) };
        toast("New run order saved");
      }
    } catch (error) {
      sayError(key, error.message);
    }
    drawPriority();
  }

  /** Start now, Cancel or a move on a queued launch (Face ID), at once. */
  async function actOnQueue(w, q, action, place) {
    const key = `priority:${w.id}`;
    clearError(key);
    try {
      const acts = await sealerFor(w.id);
      if (!acts) throw new Error("This device can't encrypt for that workshop yet. Nothing was sent");
      const body = Acts.queueAct(acts, w.id, { queueId: q.id, action, from: { bucket: q.bucket, place: q.place }, place });
      const out = await withFaceId(() => api("POST", `/api/workshops/${encodeURIComponent(w.id)}/queue-act`, body));
      toast(out.unconfirmed ? "Sent; the workshop has not confirmed it yet" : { start: `${q.name} is starting`, cancel: `${q.name} will not start`, move: `${q.name} moved` }[action]);
    } catch (error) {
      sayError(key, error.message);
    }
    await loadPriority();
  }

  function priorityView() {
    if (!feed || !priorityOrders) return loading();
    const out = [];
    const keyed = feed.workshops.filter((w) => sealedWorkshop(w.id));
    for (const w of keyed) {
      const body = priorityOrders[w.id];
      if (keyed.length > 1) out.push(h("h2", { class: "group" }, w.name));
      if (!body) out.push(h("p", { class: "note" }, `${w.name} has not sent its run order yet${w.online === false ? "; it is offline" : ". It does once Golemworks there is up to date"}.`));
      else if (body.problem) out.push(h("p", { class: "note" }, `The run order from ${w.name} did not open: ${body.problem}.`));
      else {
        const draft = priorityDrafts.get(w.id) || { proposal: {} };
        if (w.online === false) out.push(h("p", { class: "note" }, `${w.name} is offline: this is the order it sent last, and it can change once it is back.`));
        out.push(errorSlot(`priority:${w.id}`), PriorityList.view(h, { tab: priorityTab, body, movable: w.online !== false, ...draft }, {
          tab: (tab) => ((priorityTab = tab), drawPriority()),
          change: (proposal) => changePriority(w, proposal),
          apply: () => applyPriority(w),
          reset: () => (priorityDrafts.delete(w.id), clearError(`priority:${w.id}`), drawPriority()),
          queue: (q, action, place) => actOnQueue(w, q, action, place),
          drag: dragOn,
          liftProblem: (text) => (toast(text, true), drawPriority()),
        }));
      }
    }
    if (!keyed.length) out.push(feed.workshops.length ? h("p", { class: "note" }, ["The run order comes to Mobile only encrypted, so the hub never reads it. ", h("a", { href: "#settings/account" }, "Set up encryption")]) : h("div", { class: "empty" }, [h("strong", {}, "No workshop paired"), "Pair a computer in Settings > Mobile; its run order shows here once it is encrypted."]));
    return out;
  }

  // #inbox (an older push or bookmark) lands on Fleet; #overlords (older links, pushes, docs) opens Settings; the desktop shows only Settings.
  const screenOf = (name) => (DESKTOP ? (DESKTOP_ADMIN ? "admin" : DESKTOP_REPORT ? "report" : "overlords") : name === "settings" ? "overlords" : name === "admin" ? (me?.operator ? "admin" : "fleet") : ["overlords", "artifacts", "tasks", "waiting", "projects", "priority", "start"].includes(name) ? name : "fleet");

  /** This browser's localStorage, or null where reading it throws (storage blocked). */
  function storage() {
    try {
      return localStorage;
    } catch {
      return null;
    }
  }

  function route() {
    stopReading();
    const hash = location.hash.replace(/^#/, "");
    const path = hash.split(/[?&=]/)[0];
    const [name, sub] = path.split("/");
    const fromList = screen === "overlords" && !settingsPage;
    const was = settingsPage;
    if (screen !== "overlords") lastScreen = screen;
    // #work opens the Work screen this phone showed last (public/tab-groups.js); #waiting and #tasks open theirs and become it.
    screen = screenOf(DESKTOP ? name : TabGroups.resolve(name, storage()));
    if (!DESKTOP) TabGroups.remember(screen, storage());
    // The entry says the screen shown, so Back to it never opens whichever Work screen was shown since.
    if (!DESKTOP && screen !== name && Object.hasOwn(TabGroups.GROUPS, name)) history.replaceState(history.state, "", `#${screen}${hash.slice(path.length)}`);
    settingsPage = !DESKTOP && screen === "overlords" && SETTINGS_PAGES.some((p) => p.id === sub) ? sub : "";
    // Marked on the entry itself the first time it shows, so a reload or a later return never changes what is behind it.
    if (settingsPage && !history.state) history.replaceState({ underList: fromList }, "");
    const params = new URLSearchParams(hash.slice(path.length).replace(/^[?&]/, ""));
    // reply: a push about a reply in a Chat thread opens that thread over the chat; seq: the Overlord's message it is about, scrolled to and marked.
    if (params.get("golem")) focus = { key: params.get("golem"), sheet: params.get("sheet") === "1", ask: params.get("ask"), said: params.get("said"), reply: params.get("reply"), seq: params.get("seq") };
    closeSheet();
    // Send feedback always opens on Bug, whatever kind was picked on Account before.
    if (DESKTOP_REPORT || (settingsPage === "report" && was !== "report")) requestForm?.bug();
    if (screen === "start") startStep = GetStarted.STEPS.some((s) => s.key === sub) ? sub : GetStarted.STEPS[0].key;
    else startHere = false;
    // The desktop's Send to phone: its action opens once the list is loaded.
    const asked = screen === "admin" ? adminAskOf(params) : null;
    if (screen === "overlords" || screen === "start" || screen === "admin") refreshLists().then(() => (render(), asked && openAdminAsk(asked)));
    if (onReport() && me?.requests) requestForm?.load();
    if (screen === "artifacts") loadArtifacts();
    if (screen === "tasks") loadTasks();
    if (screen === "waiting") loadWaiting();
    if (screen === "projects") loadProjects();
    if (screen === "priority") loadPriority();
    if (onAdminStats()) loadStats();
    render();
    if (settingsPage !== was || screen === "start") main.scrollTop = 0;
    main.focus({ preventScroll: true });
    if (toEncryption && screen === "overlords") {
      main.querySelector("#encryption")?.scrollIntoView({ block: "start" });
    }
    // A device waiting to be approved shows its sheet again on Account, where the list says Needs you.
    if (toEncryption || (settingsPage === "account" && was !== "account" && enroll?.view()?.next)) enroll?.reopen();
    toEncryption = false;
  }

  // The splash over the first paint (public/splash.js): it leaves once the first screen has its data, or says what could not load.
  const splash = typeof Splash === "undefined" ? null : Splash;
  const startOnce = splash ? splash.once(start) : start;
  if (splash) splash.onRetry = startOnce;
  /** start() under the splash: a screen with nothing more to fetch (sign-in, handoff, a lapsed license) takes it away. */
  const shown = (view) => (splash?.clear(), view);

  async function start() {
    licensePage = false;
    try {
      me = await api("GET", "/api/me");
    } catch (error) {
      me = null;
      if (splash?.meFailed(error)) return;
    }
    // A failed read counts as signed out: it also ends on Sign in, where someone else may be next. Another tab can switch accounts without one.
    requestForm?.belongsTo(me?.signedIn ? me.account : null);
    // A browser signed in here before (set below on every start): it already knows Mobile, so the welcome waits for Settings.
    let knownDevice = true;
    try {
      knownDevice = Boolean(localStorage.getItem("golemworks-signed-in"));
    } catch {}
    try {
      // The one-address site's front page sends a browser that has signed in straight to the app (site/gate.js).
      if (me?.signedIn) localStorage.setItem("golemworks-signed-in", "1");
    } catch {
      // Storage is full or blocked: the front page just shows its Sign in link.
    }
    if (!me?.signedIn || linkGrant()) return shown(signInView());
    freshUntil = Date.parse(me.freshUntil || "") || 0; // signing in counts as the check
    prepareConfirm();
    if (handoff) return shown(handoffView());
    // Back from the renewal checkout: the address forgets ?renewed=1, so a reload thanks nobody twice.
    if (new URLSearchParams(location.search).get("renewed") === "1") {
      renewedAt = Date.now();
      history.replaceState(null, "", location.pathname + location.hash);
    }
    // Hub services ended (README "Lapsed licenses"): the page says so and offers Renew; nothing else would load.
    if (typeof LicenseNotice !== "undefined" && LicenseNotice.lapsed(me.license)) return shown(renewedAt && Date.now() - renewedAt < RENEWING_MS ? renewingView() : lapsedView(me.license));
    if (renewedAt) toast("Thanks for renewing. Your new year has started.");
    renewedAt = 0;
    // The desktop's golem motion: one-off effects re-render the Fleet; nothing moves while the app is hidden.
    if (hasGolems() && !golemsStarted) {
      golemsStarted = true;
      Golems.start({ render: () => screen !== "overlords" && quietRender(), t: (key) => MERGED_TERMS[key] || key, merges: openMerged });
    }
    tabs.hidden = DESKTOP;
    route();
    // This phone's encryption keys (public/enroll.js); the desktop's Account view enrolls nothing.
    if (!DESKTOP && typeof Enroll !== "undefined") enroll ||= Enroll.mount({ api, h, showSheet, closeSheet, withFaceId, toast, skip: () => Boolean(me?.strict), onReset: () => taskReader?.reset(myAccount()), onView: () => screen === "fleet" && feed && !overlordRows().length && quietRender() });
    enroll?.refresh();
    if (!DESKTOP) syncPush().then(() => screen === "overlords" && render());
    listen();
    landingUntil = Date.now() + LANDING_MS;
    await load();
    splash?.loaded({ signedIn: Boolean(me?.signedIn), fleet: Boolean(feed), licensePage });
    // The license lapsed while the page loaded: load() showed its page, and nothing more starts behind it.
    if (licensePage) return;
    schedule();
    // Unasked once on each new phone or browser (README "Mobile welcome"), never over Set up your computer, where a new sign-up lands.
    if (!DESKTOP && typeof Tour !== "undefined" && sheet.hidden && feed && !Tour.seen() && screen !== "start") {
      if (knownDevice && feed.workshops.length) Tour.remember();
      else startTour({ first: true });
    }
  }

  // A change on any surface (this page, the phone, the desktop) shows on the others at once: the hub says what to fetch again.
  let events = null;
  let enroll = null;
  function listen({ reconnect = false } = {}) {
    if (events|| typeof EventSource === "undefined") return;
    events = new EventSource(`${HUB}/api/events`, { withCredentials: Boolean(HUB) });
    let timer = null;
    let lists = false;
    const again = (account) => {
      lists ||= account;
      clearTimeout(timer);
      timer = setTimeout(async () => {
        const withLists = lists;
        lists = false;
        if (withLists && (screen === "overlords" || screen === "start")) await refreshLists();
        await load();
      }, 150);
    };
    events.addEventListener("account", () => (again(true), enroll?.refresh()));
    // A reconnect after the stream dropped (a phone asleep, a network change) catches up on what it missed.
    let opened = reconnect;
    events.addEventListener("open", () => {
      if (opened) (again(true), enroll?.refresh());
      if (opened) quietMissed();
      if (opened && onReport() && me?.requests) requestForm?.load();
      opened = true;
    });
    // One of the account's own requests has a new status: an open Send feedback shows it.
    events.addEventListener("requests", () => onReport() && me?.requests && requestForm?.load());
    events.addEventListener("feed", () => again(false));
    // The Orchestrator's Quiet feed changed: only an open chat fetches it.
    events.addEventListener("quiet", quietMissed);
    events.addEventListener("quiet", () => quietArrived().catch(() => {}));
    // A workshop sent a new Projects list (after a move, the new order): an open Projects screen fetches it.
    events.addEventListener("projects", () => screen === "projects" && loadProjects());
    events.addEventListener("priority", () => screen === "priority" && loadPriority());
    // A workshop sent new Stats (at most every 15 minutes): an open Admin > Stats fetches them.
    events.addEventListener("stats", () => onAdminStats() && loadStats());
  }

  /** A stream refused once (the hub answering 502 mid-release) is closed for good and never retries: a poll that gets through opens a new one. */
  function reviveStream() {
    if (events?.readyState !== 2) return;
    events = null;
    listen({ reconnect: true });
  }

  // Signed out, an invite or setup link arriving in the address offers its passkey at once.
  // An app's ask arriving in an open tab starts over on it; while one waits, nothing routes over its screen.
  window.addEventListener("hashchange", () => {
    if (!DESKTOP && /(^#|&)handoff=/.test(location.hash)) return (handoff = keptHandoff()), start();
    if (handoff) return;
    me?.signedIn ? route() : linkGrant() && signInView();
  });
  document.getElementById("back").addEventListener("click", () => (screen === "priority" ? (location.hash = "#fleet") : backToSettings()));
  navigator.serviceWorker?.addEventListener("message", (event) => {
    if (event.data?.type !== "open" || typeof event.data.url !== "string") return;
    const hash = new URL(event.data.url, location.href).hash;
    // The same link again fires no hashchange, so it routes here.
    if (hash === location.hash) me?.signedIn && !handoff && route();
    else location.hash = hash;
  });
  // Released means running here (public/app-build.js): opened or resumed on an older build, the page reloads into the served one, then tells the hub what it runs.
  let buildCheck = null;
  function checkBuild() {
    if (DESKTOP || typeof AppBuild === "undefined" || buildCheck) return;
    const standalone = window.matchMedia?.("(display-mode: standalone)").matches || navigator.standalone === true;
    const report = (body) => (me?.signedIn ? api("POST", "/api/app-build", body) : null);
    buildCheck = AppBuild.check({ document, location, fetch: (...args) => fetch(...args), storage: sessionStorage, serviceWorker: navigator.serviceWorker, hosted: Boolean(HUB), standalone, report, busy: buildBusy })
      .then((result) => {
        if (!result?.deferred || idleWait) return;
        idleWait = AppBuild.whenIdle(buildBusy).then(() => ((idleWait = null), checkBuild()));
      })
      .catch(() => {})
      .finally(() => (buildCheck = null));
  }
  let idleWait = null;
  /** Why a new build must not reload the page yet: the page's own state (AppBuild.pageBusy), or a draft or attachment held off screen, which lives only in memory. */
  function buildBusy() {
    const unsent = [...drafts.values()].some((d) => Number.isInteger(d?.option) || d?.picks?.some((p) => p?.length) || Boolean(d?.text?.trim()));
    return AppBuild.pageBusy(document) || (unsent ? "unsent draft" : null) || ([...attached.values()].some((list) => list?.length) ? "unsent attachment" : null);
  }
  document.addEventListener("visibilitychange", () => {
    if (document.visibilityState === "visible") checkBuild();
    if (document.visibilityState !== "visible" || !me?.signedIn || handoff) return;
    (landingUntil = Date.now() + LANDING_MS), load().then(schedule);
    // A device step whose live event came while the page was away shows on return, not only after a reload.
    enroll?.refresh();
  });
  document.addEventListener("keydown", (e) => {
    if (e.key !== "Escape") return;
    const viewer = document.querySelector(".viewer");
    if (viewer) viewer.remove();
    else if (!sheet.hidden) closeSheet();
  });
  pruneKept();
  // updateViaCache none: the worker's imports are fetched fresh too, so a new build's worker is whole on the first open.
  if (!DESKTOP && "serviceWorker" in navigator) navigator.serviceWorker.register("/sw.js", { updateViaCache: "none" }).catch(() => {});
  if (!DESKTOP && typeof Frame !== "undefined") Frame.start({ header: document.querySelector(".top"), onOverlords: () => screen === "overlords" && Boolean(me?.signedIn) });
  startOnce().finally(checkBuild);
})();
