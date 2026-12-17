"use strict";
// Mobile's Feature guide (README "Feature guide"), written by scripts/sync-features.js from the golemworks user guide's feature lines: do not edit by hand.
(function (root) {
  const FEATURES = { guide: "https://golemworks.app/docs/", list: [
    {
      "topic": "start-here",
      "title": "Start here",
      "name": "Golems and the Overlord",
      "line": "Golems are AI agents that do work for you; the Overlord hands them the work.",
      "show": "#fleet overlord"
    },
    {
      "topic": "sign-up",
      "title": "Buying and signing up",
      "name": "Admin",
      "line": "If you run the hub: accounts, sign-up links, the Ban log, site traffic and Stats.",
      "show": "#admin tab-admin"
    },
    {
      "topic": "first-run",
      "title": "First run",
      "name": "What's new",
      "line": "New features, newest first, each with a short intro.",
      "show": "#settings settings-changelog"
    },
    {
      "topic": "asks-and-approvals",
      "title": "Asks and approvals",
      "name": "Waiting on you",
      "line": "Questions and approvals from golems, most urgent first.",
      "show": "#waiting tab-waiting"
    },
    {
      "topic": "phone",
      "title": "Phone",
      "name": "Mobile",
      "line": "Pair your phone to chat with the Overlord and answer golems away from the computer.",
      "show": "#settings/mobile workshops"
    },
    {
      "topic": "phone",
      "title": "Phone",
      "name": "Notifications",
      "line": "A push on your phone when a golem needs you.",
      "show": "#settings/general notifications"
    },
    {
      "topic": "board",
      "title": "The Board",
      "name": "The Board",
      "line": "One card per golem: what it is doing and whether it needs you.",
      "show": "#fleet tab-fleet"
    },
    {
      "topic": "board",
      "title": "The Board",
      "name": "Artifacts",
      "line": "Pages and documents golems published for you.",
      "show": "#artifacts tab-artifacts"
    },
    {
      "topic": "tasks",
      "title": "Tasks",
      "name": "Tasks",
      "line": "Your to-do list: start a golem from a task, then confirm it done.",
      "show": "#tasks tab-tasks"
    },
    {
      "topic": "overlord",
      "title": "The Overlord and Chat",
      "name": "Chat",
      "line": "Tell the Overlord what you want in plain words; it answers in threads.",
      "show": "#fleet overlord"
    },
    {
      "topic": "privacy",
      "title": "Privacy and encryption",
      "name": "Encryption and devices",
      "line": "What your phone hub receives is encrypted; you approve each new device.",
      "show": "#settings settings-account"
    },
    {
      "topic": "requests",
      "title": "Requests",
      "name": "Send feedback",
      "line": "Send a bug, an idea or a question to the person who runs your hub.",
      "show": "#settings settings-report"
    }
  ] };
  root.FEATURES = FEATURES;
  if (typeof module !== "undefined") module.exports = FEATURES;
})(typeof window !== "undefined" ? window : globalThis);
