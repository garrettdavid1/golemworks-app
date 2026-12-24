// Send a request (README "Requests"): a bug, idea, question or other note, filed for the person who runs this hub as written.
(function (root, factory) {
  const api = factory();
  if (typeof module === "object" && module.exports) module.exports = api;
  else root.RequestForm = api;
})(typeof self !== "undefined" ? self : this, () => {
  // The same types and fields as the hub's src/requests.js; the hub checks them again.
  const TYPES = [
    { id: "bug", label: "Bug", fields: [["happened", "What happened"], ["expected", "What you expected"]] },
    { id: "idea", label: "Idea", fields: [["want", "What you want to do"], ["why", "Why"]] },
    { id: "question", label: "Question", fields: [["question", "Your question"]] },
    { id: "other", label: "Other", fields: [["message", "Your message"]] },
  ];
  const MAX_FIELD = 4000;
  const SCREENS = { fleet: "Fleet", tasks: "Tasks", waiting: "Waiting on you", artifacts: "Artifacts", overlords: "More", start: "Set up your computer", report: "Send feedback" };

  // The reporter's statuses, as the hub names them (src/request-status.js).
  const STATUSES = { new: "New", planned: "Planned", "in-progress": "In progress", done: "Done", "not-planned": "Not planned", answered: "Answered", duplicate: "Same as another request" };
  /** A duplicate's line: where the request it repeats stands, never whose or which it is. */
  const SAME_AS = { new: "The other request is new.", planned: "The other request is planned.", "in-progress": "The other request is in progress.", done: "The other request is done.", "not-planned": "The other request is not planned.", answered: "The other request is answered." };
  const PAGE_SIZES = [10, 25, 50, 100];

  /** The form's state lives here, so a re-render keeps what was typed. api(method, path, body); rerender() redraws the page. */
  function create({ h, api, desktop = false, build = "dev", lastScreen = () => null, rerender = () => {}, relist = rerender, operator = () => false, pager }) {
    const state = { type: "bug", fields: {}, security: false, busy: false, error: "", sent: null };
    const list = { items: [], failed: false, visit: 0 };
    let owner = null; // the account the list and the typed words belong to
    const typeOf = () => TYPES.find((t) => t.id === state.type);
    const ready = () => typeOf().fields.every(([key]) => (state.fields[key] || "").trim());

    function pick(id) {
      state.type = id;
      state.error = "";
      state.sent = null;
      rerender();
    }

    async function send(event) {
      event?.preventDefault();
      if (state.busy || !ready()) return;
      state.busy = true;
      state.error = "";
      rerender();
      const visit = list.visit;
      const type = typeOf();
      const fields = Object.fromEntries(type.fields.map(([key]) => [key, state.fields[key].trim()]));
      try {
        const out = await api("POST", "/api/requests", { type: type.id, fields, security: type.id === "bug" && state.security, surface: desktop ? "desktop" : "mobile", screen: SCREENS[lastScreen()] || (desktop ? "Desktop Account" : "Settings"), build });
        if (visit !== list.visit) return;
        state.sent = { number: out.number, type: type.label };
        for (const [key] of type.fields) delete state.fields[key];
        state.security = false;
        load();
      } catch (error) {
        if (visit !== list.visit) return;
        state.error = error.message || "It did not send; try again.";
      }
      state.busy = false;
      rerender();
    }

    /** Back to Bug, keeping any words typed. */
    function bug() {
      Object.assign(state, { type: "bug", error: "", sent: null });
    }

    /** Shown in the form's place on a hub with no requests set up; its operator is told how to turn them on. */
    function off(operator) {
      return h("div", { class: "panel stack" }, [
        h("p", {}, operator ? "Requests are not turned on for this hub yet." : "The person who runs this hub has not turned requests on yet, so a bug cannot be sent from here. Tell them directly."),
        operator ? h("p", { class: "note" }, "To turn them on: make a fine-grained GitHub token with Issues read and write on one private repository. Set it on the hub as HUB_REQUESTS_GITHUB_TOKEN, set HUB_REQUESTS_REPO to owner/name, then run gw requests setup --repo owner/name on your computer.") : null,
      ].filter(Boolean));
    }

    /** The panel for Settings > Account and Send feedback. */
    function panel() {
      const type = typeOf();
      const picker = h("div", { class: "segmented", role: "group", "aria-label": "Kind of request" }, TYPES.map((t) => h("button", { type: "button", class: "small", "aria-pressed": String(t.id === state.type), disabled: state.busy, onclick: () => pick(t.id) }, t.label)));
      const boxes = type.fields.map(([key, name]) => {
        const box = h("textarea", { rows: "3", maxlength: String(MAX_FIELD), name: key, "aria-label": name, disabled: state.busy, oninput: (e) => {
          // No re-render while typing, so the keyboard stays up; Send turns on once every field has words.
          state.fields[key] = e.target.value;
          const sendButton = e.target.closest("form")?.querySelector("button[type=submit]");
          if (sendButton) sendButton.disabled = state.busy || !ready();
        } });
        box.value = state.fields[key] || "";
        return h("label", { class: "field" }, [h("span", {}, name), box]);
      });
      const security = type.id === "bug" ? h("label", { class: "check" }, [h("input", { type: "checkbox", checked: state.security, disabled: state.busy, onchange: (e) => (state.security = e.target.checked) }), h("span", {}, "This is a security problem")]) : null;
      const attached = h("p", { class: "note" }, `Sent with it: app build ${build}, the hub's version, ${desktop ? "this computer's" : "this device's"} browser and system, and the screen you were on. Nothing from your chats, files or golems is included.`);
      const sent = state.sent ? h("p", { class: "note", role: "status" }, `${state.sent.type} #${state.sent.number} sent. Thank you.`) : null;
      const error = state.error ? h("p", { class: "error", role: "alert" }, state.error) : null;
      return h("form", { class: "panel stack request-form", onsubmit: send }, [
        h("p", { class: "note" }, operator() ? "A bug, a feature idea, a question or anything else: ideas are welcome. It is filed as you write it in your hub's requests repository, and your Overlord hears of it." : "A bug, a feature idea, a question or anything else for the person who runs this hub. Ideas are welcome. It goes to them as you write it."),
        picker,
        ...boxes,
        security,
        attached,
        sent,
        error,
        h("div", { class: "answer-foot" }, [h("button", { type: "submit", class: "primary small", disabled: state.busy || !ready() }, state.busy ? "Sending" : "Send")]),
      ].filter(Boolean));
    }

    /** Fetches the account's own requests; a failed fetch keeps the ones shown. */
    async function load() {
      const visit = list.visit;
      try {
        const out = await api("GET", "/api/requests");
        if (visit !== list.visit) return;
        // Someone else signed in from another tab: the last person's typed words go too, so the whole page is redrawn.
        const changed = Boolean(out?.account) && belongsTo(out.account);
        list.items = Array.isArray(out?.requests) ? out.requests : [];
        list.failed = false;
        if (changed) return rerender();
      } catch {
        if (visit !== list.visit) return;
        list.failed = true;
      }
      // The list alone: a redraw of the form would close the keyboard of someone typing in it.
      relist();
    }

    /** Signed out: the next person to sign in on this page never sees this one's list or typed words, nor a late answer to either. */
    function forget() {
      Object.assign(list, { items: [], failed: false, visit: list.visit + 1 });
      Object.assign(state, { type: "bug", fields: {}, security: false, busy: false, error: "", sent: null });
    }

    /** Whose page this is now (null: nobody's). Anyone but the same account as before starts clean; the same one keeps their typed words. True when it changed. */
    function belongsTo(account) {
      const changed = account !== owner;
      if (changed || account === null) forget();
      owner = account;
      return changed;
    }

    function row(item) {
      const kind = TYPES.find((t) => t.id === item.type)?.label || "Other";
      const sentOn = new Date(item.at).toLocaleDateString(undefined, { month: "short", day: "numeric", year: "numeric" });
      return h("li", { class: "request-row" }, [
        h("div", { class: "request-head" }, [h("span", { class: "note" }, `${kind} #${item.number}, sent ${sentOn}`), h("span", { class: "pill request-status", "data-status": item.status }, STATUSES[item.status] || STATUSES.new)]),
        h("p", { class: "request-title" }, item.title),
        item.status === "duplicate" && SAME_AS[item.sameAs] ? h("p", {}, SAME_AS[item.sameAs]) : null,
        item.note ? h("p", { class: "request-note" }, item.note) : null,
        item.release ? h("p", { class: "note" }, `Released in ${item.release}`) : null,
      ].filter(Boolean));
    }

    /** Your requests, under the form on Send feedback; nothing for a person who has sent none. */
    function mine() {
      if (!list.items.length) return list.failed ? h("div", { class: "panel stack", id: "your-requests-panel" }, [h("p", { class: "note", role: "status" }, "Your requests did not load."), h("div", {}, [h("button", { type: "button", class: "small", busy: "Loading…", onclick: load }, "Try again")])]) : null;
      // The visit names the list, so the next person to sign in starts at the first page.
      const page = pager.page("requests", [{ items: list.items }], String(list.visit), PAGE_SIZES);
      return h("section", { class: "panel stack your-requests", id: "your-requests-panel", "aria-labelledby": "your-requests" }, [
        h("h2", { id: "your-requests", ...pager.top("requests") }, "Your requests"),
        h("ul", {}, page.groups.flatMap((group) => group.items.map(row))),
        pager.bar(h, page, "Your requests", relist),
      ].filter(Boolean));
    }

    return { panel, off, bug, load, belongsTo, mine, state };
  }

  return { TYPES, create };
});
