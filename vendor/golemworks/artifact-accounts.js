"use strict";
// The chip naming the Claude account a claude.ai artifact link was published from. One file in two places, byte for byte: golemworks src/shared/artifact-accounts.js and golemworks-hub public/vendor/golemworks/artifact-accounts.js (golemworks docs/architecture.md "Artifacts page").
(function (root, factory) {
  if (typeof module === "object" && module.exports) module.exports = factory();
  else root.ArtifactAccounts = factory();
})(typeof self !== "undefined" ? self : this, () => {
  const ARTIFACT_URL = /^https:\/\/claude\.ai\/(?:code\/)?artifact\/([A-Za-z0-9_-]{8,})/;
  const CHIP = "artifact-account";
  let accounts = Object.create(null); // link key -> account name: golemd's answer on the desktop, the opened Artifacts list on Mobile (set)
  const listeners = new Set();

  /** A claude.ai artifact link's key, or null for any other link. */
  const keyOf = (href) => ARTIFACT_URL.exec(String(href || ""))?.[1] || null;

  /** The account name known for a link, or null: unknown is no chip, never a guess. */
  const accountOf = (href, from = accounts) => {
    const key = keyOf(href);
    return key && Object.hasOwn(from, key) && typeof from[key] === "string" ? from[key] : null;
  };

  // The chip's tooltip; the desktop gives its own from terminology.js (useTitle).
  let titleOf = (name) => `Published from the ${name} Claude account: switch claude.ai to it to open this page`;
  const title = (name) => titleOf(name);
  const useTitle = (fn) => (titleOf = fn);

  /** The chip element for an account name. */
  function chip(doc, name) {
    const span = doc.createElement("span");
    span.className = CHIP;
    span.title = title(name);
    span.textContent = name;
    return span;
  }

  /** Puts the chip after each artifact link in node whose account is known, renames one whose account was renamed and drops one no longer known; a list row's own chip (data-own) is left alone. Returns node. */
  function mark(node, from = accounts) {
    if (!node?.querySelectorAll) return node;
    for (const link of node.querySelectorAll("a[href]")) {
      const name = accountOf(link.getAttribute("href"), from);
      const had = link.nextElementSibling?.classList?.contains(CHIP) ? link.nextElementSibling : null;
      if (had?.hasAttribute("data-own")) continue;
      if (had && !name) had.remove();
      else if (had && had.textContent !== name) Object.assign(had, { textContent: name, title: title(name) });
      else if (!had && name) link.after(chip(link.ownerDocument, name));
    }
    return node;
  }

  /** Takes a map ({ accounts: { key: name } }: golemd's answer, or fromItems on Mobile); listeners run when it changed. */
  function set(answer) {
    const next = Object.create(null);
    for (const [key, name] of Object.entries(answer?.accounts || {})) if (typeof name === "string" && name && /^[A-Za-z0-9_-]{8,}$/.test(key)) next[key] = name;
    const changed = JSON.stringify(Object.entries(next).sort()) !== JSON.stringify(Object.entries(accounts).sort());
    accounts = next;
    if (changed) for (const listener of listeners) listener();
    return changed;
  }

  const onChange = (listener) => listeners.add(listener);

  /** The same answer from an Artifacts list's items ({ url, account, state }), as Mobile builds it from the list it opened. */
  function fromItems(items) {
    const out = {};
    for (const item of Array.isArray(items) ? items : []) {
      const key = keyOf(item?.url);
      if (key && typeof item.account === "string" && item.account && item.state !== "deleted") out[key] = item.account;
    }
    return { accounts: out };
  }

  return { keyOf, accountOf, chip, mark, set, onChange, fromItems, title, useTitle, CHIP };
});
