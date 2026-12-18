"use strict";
// Set up your computer (#start, README "Set up your computer"), in the golemworks guide's words (docs/guide).
(function (root) {
  /** key: the screen's #start/<key>; topic: the guide page behind its "More in the guide" link (per platform where they differ). */
  const STEPS = [
    { key: "need", title: "What the computer needs first", topic: "before-you-install" },
    { key: "install", title: "Install Golemworks", topic: { mac: "install-mac", windows: "install-windows" } },
    { key: "pair", title: "Pair and approve it", topic: "first-run" },
    { key: "second", title: "Add a second way in", topic: "sign-up" },
  ];
  const GUIDE = "https://golemworks.app/docs/";
  const PLATFORMS = { mac: "Mac", windows: "Windows" };
  const TERMINAL = { mac: "Terminal", windows: "PowerShell" };
  const OPEN_TERMINAL = { mac: "press Command and Space, type Terminal, press Enter", windows: "press the Windows key, type PowerShell, press Enter" };
  const ENTER = { mac: "Return", windows: "Enter" };
  const COMPUTER = { mac: "Mac", windows: "Windows PC" };

  /** What this browser runs on: a phone or tablet, or a computer and which one. An iPad asking for desktop pages says Macintosh but has touch. */
  function deviceOf(userAgent = "", touchPoints = 0) {
    const tablet = /Macintosh/.test(userAgent) && touchPoints > 1;
    if (tablet || /iPhone|iPad|iPod|Android|Mobile/.test(userAgent)) return { computer: false, platform: /Android/.test(userAgent) ? "windows" : "mac" };
    return { computer: true, platform: /Mac/.test(userAgent) ? "mac" : "windows" };
  }

  /** The address the phone shows for the computer: this page's, never a token (the computer makes its own command). */
  const addressOf = (loc) => `${loc.host}${loc.pathname}#start/install`;

  const stepAt = (key) => Math.max(0, STEPS.findIndex((s) => s.key === key));
  const topicOf = (step, platform) => (typeof step.topic === "string" ? step.topic : step.topic[platform]);

  /** The screen for one step; ctx is what app.js's startView passes (address: this page's, never a token). */
  function view(ctx) {
    const { h } = ctx;
    const at = stepAt(ctx.step);
    const step = STEPS[at];
    const body = { need, install, pair, second }[step.key](ctx);
    const guide = h("a", { href: `${GUIDE}${topicOf(step, ctx.platform)}.html`, target: "_blank", rel: "noopener" }, "More in the guide");
    return [
      h("div", { class: "start", "data-start": step.key }, [
        h("p", { class: "start-count" }, `Step ${at + 1} of ${STEPS.length}`),
        h("h2", { class: "start-title" }, step.title),
        // The switch only where the computer changes the words: a phone sent to open this on the computer needs none.
        step.key === "need" || (step.key === "install" && (ctx.computer || ctx.install.here)) ? platformSwitch(ctx) : null,
        ...body,
        h("p", { class: "note" }, guide),
        h("div", { class: "start-actions" }, [
          at ? h("button", { type: "button", onclick: () => ctx.go(STEPS[at - 1].key) }, "Back") : h("button", { type: "button", onclick: ctx.finish }, "Later"),
          h("span", { class: "grow" }),
          at < STEPS.length - 1 ? h("button", { type: "button", class: "primary", onclick: () => ctx.go(STEPS[at + 1].key) }, "Next") : h("button", { type: "button", class: "primary", onclick: ctx.finish }, "Done"),
        ]),
      ]),
    ];
  }

  function platformSwitch(ctx) {
    const { h } = ctx;
    return h("div", { class: "view-switch start-platform", role: "tablist", "aria-label": "The computer" }, Object.entries(PLATFORMS).map(([key, name]) => h("button", {
      type: "button",
      role: "tab",
      "aria-selected": String(ctx.platform === key),
      onclick: () => ctx.setPlatform(key),
    }, name)));
  }

  const item = (h, title, ...lines) => h("li", {}, [h("strong", {}, title), ...lines.map((line) => h("p", { class: "note" }, line))]);
  const mono = (h, text) => h("code", {}, text);

  function need(ctx) {
    const { h, platform } = ctx;
    const where = ctx.computer ? "On this computer" : "On the computer that will run golems";
    return [
      h("p", {}, `${where}, set up these first. Golemworks checks them when it first opens.`),
      h("ol", { class: "panel start-list" }, [
        item(h, "Claude Code", "Install it with Anthropic's installer from code.claude.com.", [`Then open a new ${TERMINAL[platform]} (${OPEN_TERMINAL[platform]}), run `, mono(h, "claude"), " once and sign in with your Claude account or an API key."]),
        platform === "mac"
          ? item(h, "git", ["In Terminal, run ", mono(h, "git --version"), ". If macOS offers to install the command line developer tools, choose Install."], "Or get it from git-scm.com.")
          : item(h, "git", "Install it from git-scm.com. Its installer also brings Git Bash, which golems use."),
        item(h, "A Claude plan or API key of your own", "Golemworks runs several sessions at once on it."),
      ]),
      h("p", { class: "note" }, "Optional: the GitHub command line tool (gh, from cli.github.com). Only flows that open pull requests use it."),
    ];
  }

  /** Windows blocks the unsigned build while Smart App Control is on: said before the command runs, with where to look. */
  const smartAppControl = (h) =>
    h("p", { class: "note" }, "On Windows 11, check first: open Windows Security, then App & browser control, then Smart App Control settings. If it says On, Golemworks can't install on that PC yet: the command stops and installs nothing. You can turn it off there, which lowers protection for the whole PC, or wait for a signed build.");

  function install(ctx) {
    const { h, platform } = ctx;
    const { refunded, installable } = ctx.install;
    if (refunded) return [h("p", { class: "note" }, "This license was refunded, so it installs nothing, pairs no computer and gets no updates.")];
    // On a phone the computer makes its own command for itself, so whether this phone's guess has a build does not matter here.
    if (!ctx.computer && !ctx.install.here) return fromPhone(ctx);
    if (!ctx.install.loaded) return [h("p", { class: "note" }, "The list of builds didn't load."), h("div", { class: "row" }, [h("button", { type: "button", class: "small", onclick: ctx.install.retry }, "Try again")])];
    if (!installable?.[platform]) return [h("p", { class: "note" }, `There is no ${PLATFORMS[platform]} build to install yet. Try again later, or pick the other computer above.`)];
    return [
      ...(ctx.computer ? [] : [h("p", {}, [`Get this line to the computer yourself${platform === "mac" ? ", for example with AirDrop," : ""} or type it there. Don't send it in a message or email: anyone with it can install your copy.`])]),
      platform === "windows" ? smartAppControl(h) : null,
      commandPanel(ctx),
      h("ol", { class: "start-steps" }, [
        h("li", {}, `Open ${TERMINAL[platform]} on the ${COMPUTER[platform]}: ${OPEN_TERMINAL[platform]}.`),
        h("li", {}, `Paste the line and press ${ENTER[platform]}.`),
      ]),
      h("p", { class: "note" }, platform === "mac"
        ? "No administrator password is needed. The command picks the right build for your Mac, Apple silicon or Intel. The app goes into the Applications folder inside your home folder and opens."
        : "No administrator prompt is needed. Golemworks starts when it finishes and appears in the Start menu. If Windows says \"Windows protected your PC\", click \"More info\", then \"Run anyway\"."),
      h("p", { class: "note" }, ["Rather download a zip? ", h("a", { href: ctx.install.page, target: "_blank", rel: "noopener" }, "The download page"), " has the builds."]),
    ];
  }

  /** On a phone: the computer opens this same walkthrough, signed in with this phone's passkey, so the command never leaves the account. */
  function fromPhone(ctx) {
    const { h } = ctx;
    return [
      h("p", {}, "You are on your phone. The easiest way: open this page on the computer and sign in there with this phone."),
      h("ol", { class: "panel start-list" }, [
        item(h, "On the computer, open this address in a browser", h("span", { class: "start-address" }, ctx.address)),
        item(h, "Press \"Sign in with passkey\"", "Choose to use a phone or tablet when the browser asks. It shows a QR code."),
        item(h, "Scan the QR code with this phone's camera", "Confirm on the phone the way it asks: Face ID, a fingerprint, or your password manager. Bluetooth must be on, on the phone and the computer.", "If the computer offers your passkey without a QR code (iCloud Keychain on the same Apple Account), just choose it."),
        item(h, "This walkthrough opens on the computer", "With the install command and a Copy button."),
      ]),
      smartAppControl(h),
      h("div", { class: "row" }, [h("button", { type: "button", class: "small", onclick: ctx.install.showHere }, "Show the command on this phone instead")]),
    ];
  }

  function commandPanel(ctx) {
    const { h, platform } = ctx;
    const command = ctx.install.command?.[platform];
    if (!command) {
      return h("div", { class: "panel stack" }, [
        h("p", { class: "note" }, "The command works for 24 hours and 3 downloads. Do not share it."),
        h("div", { class: "row" }, [h("button", { type: "button", class: "primary", onclick: ctx.install.show }, "Show install command")]),
      ]);
    }
    return h("div", { class: "panel stack" }, [
      h("div", { class: "row" }, [
        h("div", { class: "grow stack" }, [h("span", { class: "rank-name" }, `${PLATFORMS[platform]} (${TERMINAL[platform]})`), h("span", { class: "invite-url" }, command)]),
        h("button", { type: "button", class: "small primary", onclick: () => ctx.install.copy(command) }, "Copy"),
      ]),
      h("p", { class: "note" }, "Works for 24 hours and 3 downloads. Do not share it."),
    ]);
  }

  function pair(ctx) {
    const { h } = ctx;
    const { workshops, pairing } = ctx.pair;
    const paired = workshops?.length ? workshops : null;
    return [
      h("p", {}, "When Golemworks first opens, it walks you through setup: the license, a check for Claude Code and git, and your workspace folder. Then it asks for your phone."),
      h("ol", { class: "panel start-list" }, [
        item(h, "Pair", "On the computer's Mobile step, enter the hub address and the code from here, then click \"Pair with Mobile\"."),
        item(h, "Approve", (ctx.computer ? "Mobile on your phone" : "This phone") + " then shows a request. Tap Start, check that both screens show the same 12-character code, and choose \"They match\" on both."),
        item(h, "Finish setup", "Golemworks adds three starter flows and starts your Overlord."),
      ]),
      paired
        ? h("div", { class: "panel stack" }, [h("p", { class: "start-done" }, `Paired: ${paired.map((w) => w.name).join(", ")}.`), h("p", { class: "note" }, "If it waits to be approved, Settings > Account is marked Needs you.")])
        : pairing
          ? h("div", { class: "panel stack" }, [
            h("div", { class: "code", "aria-label": `Pairing code ${pairing.code.split("").join(" ")}` }, pairing.code),
            h("div", { class: "note" }, `Hub address: ${pairing.hub}`),
            h("div", { class: "note" }, `Works once, until ${pairing.until}.`),
          ])
          : h("div", { class: "panel stack" }, [h("p", { class: "note" }, "When the computer asks, get a code here. It works once, for 10 minutes."), h("div", { class: "row" }, [h("button", { type: "button", class: "primary", onclick: ctx.pair.newCode }, "Pair a workshop")])]),
    ];
  }

  function second(ctx) {
    const { h } = ctx;
    return [
      h("p", {}, "Do this on the first day, so a lost phone does not lock you out. There is no password or email reset."),
      h("ol", { class: "panel start-list" }, [
        item(h, "Another phone or tablet", "In Mobile, under Settings > Account > This device, press \"Invite a device\" and open the link on the other device. The link works once."),
        item(h, "Your computer", "After pairing it, open Settings > Account in Golemworks. Press \"Add this computer\" if it is offered, then approve it in Mobile."),
      ]),
      h("div", { class: "row" }, [h("button", { type: "button", class: "small", onclick: () => ctx.open("#settings/account") }, "Open Settings > Account")]),
      ctx.computer ? null : h("p", { class: "note" }, "On iPhone, notifications need Mobile on the Home Screen: tap Share, then Add to Home Screen, and open Golemworks from the new icon. Then turn on Notifications under Settings > General."),
    ];
  }

  const GetStarted = { STEPS, deviceOf, addressOf, view, stepAt, topicOf };
  root.GetStarted = GetStarted;
  if (typeof module !== "undefined") module.exports = GetStarted;
})(typeof window !== "undefined" ? window : globalThis);
