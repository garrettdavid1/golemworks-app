// Mobile's license reminders (hub README "Lapsed licenses"): the banner 30 and 7 days before updates end and during the grace period, and the page once hub services ended.
"use strict";

const LicenseNotice = (() => {
  /** A date as the reader's calendar shows it: "January 9, 2027". */
  const day = (iso) => {
    const at = new Date(iso);
    return Number.isNaN(at.getTime()) ? "" : at.toLocaleDateString("en-US", { year: "numeric", month: "long", day: "numeric", timeZone: "UTC" });
  };
  const days = (n) => `${n} day${n === 1 ? "" : "s"}`;

  /** The reminder banner, or null: only while a reminder is due (/api/me license.remind). */
  function banner(license) {
    if (!license?.remind) return null;
    const action = license.renew ? "Renew" : null;
    if (license.stage === "grace") {
      return { key: `grace:${license.servicesUntil}`, title: `Updates ended on ${day(license.updatesUntil)}`, detail: `Mobile, Chat, notifications and speech to text stop in ${days(license.daysLeft)}, on ${day(license.servicesUntil)}, unless you renew. The desktop app keeps working.`, action };
    }
    return { key: `${license.remind}:${license.updatesUntil}`, title: `Your year of updates ends in ${days(license.daysLeft)}`, detail: `On ${day(license.updatesUntil)}. Renew to keep getting new versions, and to keep Mobile after a ${license.graceDays ?? 14}-day grace period.`, action };
  }

  /** Whether the hub's services ended for this account: Mobile shows only the lapsed page. */
  const lapsed = (license) => license?.stage === "lapsed" || license?.stage === "refunded";

  /** The lapsed page's words. */
  function page(license) {
    if (license?.stage === "refunded") return { title: "This license was refunded", lines: ["A refund ends the license, so Mobile and the hub's services ended with it."], renew: false };
    return {
      title: "Hub services ended",
      lines: [
        `Your updates ended on ${day(license.updatesUntil)}, and after the grace period Mobile, Chat on the phone, notifications and speech to text stopped on ${day(license.servicesUntil)}.`,
        "The desktop app keeps working, with the version you have. You can still download and reinstall the newest version your year covered.",
        "Renew to get a new year of updates and turn everything back on.",
      ],
      renew: Boolean(license?.renew),
    };
  }

  return { banner, lapsed, page, day };
})();

if (typeof module !== "undefined") module.exports = LicenseNotice;
