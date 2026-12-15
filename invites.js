// Named sign-up links on the operator's devices (README "Named sign-up links"): names and notes sealed with the account key, opened here, merged with Accounts.
(function (root, factory) {
  const api = factory();
  if (typeof module === "object" && module.exports) module.exports = api;
  else root.Invites = api;
})(typeof self !== "undefined" ? self : this, () => {
  const NAME_MAX = 60;
  const NOTE_MAX = 200;
  // Sealed under the operator's account key, bound to the link's id or the account's reference.
  const WHERE = "operator";
  const LINK = "signup-label";
  const ACCOUNT = "account-label";

  /** A name and note as typed: trimmed, cut to their most, and a name required. */
  function clean({ name, note } = {}) {
    const n = String(name || "").replace(/\s+/g, " ").trim().slice(0, NAME_MAX);
    const t = String(note || "").replace(/\s+/g, " ").trim().slice(0, NOTE_MAX);
    if (!n) throw new Error("Give the link a name: who is it for?");
    return t ? { name: n, note: t } : { name: n };
  }

  const sealLink = (acts, linkId, label) => acts.seal(WHERE, LINK, linkId, clean(label));
  const sealAccount = (acts, ref, label) => acts.seal(WHERE, ACCOUNT, ref, clean(label));

  /** What a sealed label holds, or null: no key here, another key, or not one this hub's link or account was given. */
  function opened(acts, kind, id, sealed) {
    if (!acts || !sealed) return null;
    const body = acts.open(WHERE, kind, id, sealed);
    if (!body || typeof body.name !== "string" || !body.name.trim()) return null;
    return { name: body.name.slice(0, NAME_MAX), note: typeof body.note === "string" ? body.note.slice(0, NOTE_MAX) : "" };
  }

  const day = (iso) => new Date(iso).toLocaleDateString([], { month: "short", day: "numeric" });

  /** GET /api/operator as Accounts shows it, each account named by its link or Name it, else by its buyer; acts null (no key) and no buyer: rows read Account N. */
  function view(operator, acts) {
    const links = operator?.signups || [];
    const byId = new Map(links.map((l) => [l.id, l]));
    const accounts = (operator?.rows || []).map((row) => {
      const link = row.signupId ? byId.get(row.signupId) : null;
      const label = link ? opened(acts, LINK, link.id, link.sealedLabel) : opened(acts, ACCOUNT, row.ref, row.sealedLabel);
      const sealed = Boolean(link ? link.sealedLabel : row.sealedLabel);
      return {
        row,
        link,
        name: label?.name || null,
        note: label?.note || "",
        // Who bought it, from its order (on a phone only): the title until the operator names it.
        buyer: label || sealed ? null : row.buyerName || row.email || null,
        // A name the hub holds but this device cannot open (no key, or another key).
        unopened: sealed && !label,
        title: label?.name || (sealed ? null : row.buyerName || row.email) || `Account ${row.account}${row.yours ? " (yours)" : ""}`,
        joined: row.createdAt ? `joined ${day(row.createdAt)}${link || row.yours ? "" : row.bought ? ", bought" : ", before links had names"}` : "made before accounts",
        // No name opens here (none given, or sealed with a key this device lacks, as after Reset encryption): Name it sets one.
        nameable: !row.yours && !label,
      };
    });
    const live = new Set(accounts.map((a) => a.row.ref));
    const rest = links
      // A used link whose account is listed is that account's row.
      .filter((l) => !(l.state === "used" && l.usedBy && live.has(l.usedBy) && !l.accountDeletedAt))
      .map((l) => {
        const label = opened(acts, LINK, l.id, l.sealedLabel);
        return { link: l, name: label?.name || null, note: label?.note || "", unopened: Boolean(l.sealedLabel) && !label, title: label?.name || `Sign-up link made ${day(l.createdAt)}`, line: stateLine(l) };
      });
    return { accounts, links: rest };
  }

  /** An account's activity counts, as Accounts reads them. */
  function usageLine(row) {
    const signIns = row.signInsWeek || 0;
    const stt = row.sttToday ? ` · ${row.sttToday} recording${row.sttToday === 1 ? "" : "s"} today` : "";
    return `Active ${row.daysActive7 || 0} of the last 7 days, ${row.daysActive30 || 0} of 30 · ${signIns} sign-in${signIns === 1 ? "" : "s"} this week${stt}`;
  }

  /** One link's state, as the operator reads it. */
  function stateLine(l) {
    if (l.state === "open") return `Open until ${day(l.expiresAt)}`;
    if (l.state === "used" && l.accountDeletedAt) return `Used ${day(l.usedAt)}, account since deleted`;
    if (l.state === "used") return `Used ${day(l.usedAt)}`;
    if (l.state === "revoked") return `Revoked ${day(l.revokedAt)}`;
    return `Expired ${day(l.expiresAt)}, never used`;
  }

  return { view, stateLine, usageLine, clean, opened, sealLink, sealAccount, NAME_MAX, NOTE_MAX, LINK, ACCOUNT, WHERE };
});
