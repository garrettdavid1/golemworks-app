"use strict";
// Set up your computer (#start, README "Set up your computer"), in the golemworks guide's words (docs/guide).
(function (root) {
  /** key: the screen's #start/<key>; topic: the guide page behind its "More in the guide" link (per platform where they differ). */
  const STEPS = [
    { key: "need", title: "What the computer needs first", topic: "before-you-install" },
    { key: "sac", title: "Check one Windows setting", topic: "install-windows", only: "windows" },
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
  const addressOf = (loc) => `${loc.host}${loc.pathname}#start`;

  /** The steps for one kind of computer: a Mac has no Smart App Control. */
  const stepsFor = (platform) => STEPS.filter((s) => !s.only || s.only === platform);
  const stepAt = (key, platform) => Math.max(0, stepsFor(platform).findIndex((s) => s.key === key));
  const topicOf = (step, platform) => (typeof step.topic === "string" ? step.topic : step.topic[platform]);

  /** The screen for one step; ctx is what app.js's startView passes (address: this page's, never a token). */
  function view(ctx) {
    const { h } = ctx;
    const steps = stepsFor(ctx.platform);
    const at = stepAt(ctx.step, ctx.platform);
    const step = steps[at];
    const body = { need, sac, install, pair, second }[step.key](ctx);
    const guide = h("a", { href: `${GUIDE}${topicOf(step, ctx.platform)}.html`, target: "_blank", rel: "noopener" }, "More in the guide");
    return [
      h("div", { class: "start", "data-start": step.key }, [
        h("p", { class: "start-count" }, `Step ${at + 1} of ${steps.length}`),
        h("h2", { class: "start-title" }, step.title),
        // The switch only where the computer changes the words: a phone sent to open this on the computer needs none.
        step.key === "need" || (step.key === "install" && (ctx.computer || ctx.install.here)) ? platformSwitch(ctx) : null,
        ...body,
        h("p", { class: "note" }, guide),
        h("div", { class: "start-actions" }, [
          at ? h("button", { type: "button", onclick: () => ctx.go(steps[at - 1].key) }, "Back") : h("button", { type: "button", onclick: ctx.finish }, "Later"),
          h("span", { class: "grow" }),
          at < steps.length - 1 ? h("button", { type: "button", class: "primary", onclick: () => ctx.go(steps[at + 1].key) }, "Next") : h("button", { type: "button", class: "primary", onclick: ctx.finish }, "Done"),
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

  const link = (h, href, words) => h("a", { href, target: "_blank", rel: "noopener" }, words);

  /** Both tools and the sign-in in one paste, each part as its maker's install page gives it (code.claude.com/docs/en/setup, git-scm.com/install). The full path: a new Claude Code is not on this terminal's PATH yet. */
  const SETUP_LINE = {
    windows: 'winget install --id Git.Git -e --source winget; irm https://claude.ai/install.ps1 | iex; & "$env:USERPROFILE\\.local\\bin\\claude.exe"',
    mac: "xcode-select --install; curl -fsSL https://claude.ai/install.sh | bash; ~/.local/bin/claude",
  };

  function need(ctx) {
    const { h, platform } = ctx;
    const line = SETUP_LINE[platform];
    return [
      h("p", {}, `Golems are AI helpers that run on ${ctx.computer ? "this computer" : "your computer"}. They need three things there first.`),
      h("ol", { class: "panel start-list" }, [
        item(h, "A paid Claude plan", ["Claude is the AI, made by Anthropic. Pro is $20 a month; Max, from $100, lets golems do more at once. The free plan does not include Claude Code. An API key works instead of a plan. ", link(h, "https://claude.com/pricing", "See the plans")]),
        item(h, "Claude Code", ["Anthropic's program that golems run on. It uses your plan. ", link(h, "https://code.claude.com/docs/en/setup", "Install page")]),
        item(h, "git", ["A free program that keeps every version of your files, so a change can be undone. ", link(h, `https://git-scm.com/install/${platform}`, "Install page")]),
      ]),
      h("p", {}, `One line installs Claude Code and git, then opens Claude Code so you can sign in.${ctx.computer ? "" : " No need to type it: a later step opens this page on the computer, where you can copy it."}`),
      h("div", { class: "panel stack" }, [
        h("div", { class: "row" }, [h("div", { class: "grow stack" }, [h("span", { class: "rank-name" }, `${PLATFORMS[platform]} (${TERMINAL[platform]})`), h("span", { class: "invite-url" }, line)]), h("button", { type: "button", class: "small primary", onclick: () => ctx.install.copy(line) }, "Copy")]),
      ]),
      h("ol", { class: "start-steps" }, [
        h("li", {}, `${ctx.computer ? "Open" : "On the computer, open"} ${TERMINAL[platform]}: ${OPEN_TERMINAL[platform]}.`),
        h("li", {}, [`Paste the line and press ${ENTER[platform]}. `, platform === "mac" ? "If Apple's window opens, choose Install and let it finish." : "If Windows asks whether to allow git, choose Yes."]),
        h("li", {}, "When Claude Code opens, sign in with your Claude account."),
      ]),
      h("p", { class: "note" }, ["Optional: the GitHub command line tool (gh, from ", link(h, "https://cli.github.com", "cli.github.com"), "). Only flows that open pull requests use it."]),
    ];
  }

  /** A drawing of where the setting is: Windows' own three screens, the last with its three choices. */
  const sacPicture = (h) => h("div", { class: "start-picture", role: "img", "aria-label": "Windows Security, then App & browser control, then Smart App Control settings, where one of On, Evaluation or Off is chosen" }, [
    h("div", { class: "start-picture-bar" }, "Windows Security"),
    h("div", { class: "start-picture-row" }, "App & browser control"),
    h("div", { class: "start-picture-row" }, "Smart App Control settings"),
    ...["On", "Evaluation", "Off"].map((name) => h("div", { class: `start-picture-choice${name === "Off" ? " picked" : ""}` }, name)),
  ]);

  /** Windows blocks the unsigned build while Smart App Control is on: its own screen, before the command runs. */
  function sac(ctx) {
    const { h } = ctx;
    return [
      h("p", {}, "Some Windows 11 PCs have Smart App Control, which blocks apps that are not code-signed. Golemworks is not signed yet, so look before you install."),
      h("ol", { class: "start-steps" }, [
        h("li", {}, "Press the Windows key, type Windows Security, press Enter."),
        h("li", {}, "Choose App & browser control."),
        h("li", {}, "Choose Smart App Control settings. If it is not there, this PC does not have it: press Next."),
      ]),
      sacPicture(h),
      h("ul", { class: "panel start-list" }, [
        item(h, "Off", "Nothing to do. Press Next."),
        item(h, "Evaluation", "Golemworks installs now, but Windows may block it later."),
        item(h, "On", "Golemworks can't install on this PC yet. You can turn it off here, which lowers protection for the whole PC, or wait for a signed version. If you are unsure, wait."),
      ]),
    ];
  }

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
      platform === "windows" ? h("p", { class: "note" }, ["If Smart App Control is on, the command stops and installs nothing. ", h("button", { type: "button", class: "link-button start-link", onclick: () => ctx.go("sac") }, "Check it first")]) : null,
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
        item(h, "This walkthrough opens on the computer", "With each line to paste and a Copy button."),
      ]),
      h("div", { class: "panel stack" }, [
        h("strong", {}, "If the QR code does not work"),
        h("p", { class: "note" }, "Turn on Bluetooth on both, keep the phone beside the computer, and try Chrome, Edge or Safari on the computer. Still stuck? Show the command here and type it there."),
      ]),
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
        item(h, "Pair", "On the computer's Mobile step, enter the code from here, then click \"Pair with Mobile\"."),
        item(h, "Approve", (ctx.computer ? "Mobile on your phone" : "This phone") + " then shows a request. Tap Start, check that both screens show the same 12-character code, and choose \"They match\" on both."),
        item(h, "Finish setup", "Golemworks adds three starter flows and starts your Overlord."),
      ]),
      paired
        ? h("div", { class: "panel stack" }, [h("p", { class: "start-done" }, `Paired: ${paired.map((w) => w.name).join(", ")}.`), h("p", { class: "note" }, "If it waits to be approved, Settings > Account is marked Needs you.")])
        : pairing
          ? h("div", { class: "panel stack" }, [
            h("div", { class: "code", "aria-label": `Pairing code ${pairing.code.split("").join(" ")}` }, pairing.code),
            // Setup already holds Golemworks' own hub; only another hub's address has to be typed.
            /^https:\/\/(hub\.)?golemworks\.app\/?$/.test(pairing.hub) ? null : h("div", { class: "note" }, `Hub address: ${pairing.hub}`),
            h("div", { class: "note" }, `Works once, until ${pairing.until}.`),
          ])
          : h("div", { class: "panel stack" }, [h("p", { class: "note" }, "When the computer asks for a code, press this. It works once, for 10 minutes."), h("div", { class: "row" }, [h("button", { type: "button", class: "primary", onclick: ctx.pair.newCode }, "Get the code")])]),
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

  const GetStarted = { STEPS, deviceOf, addressOf, view, stepsFor, stepAt, topicOf };
  root.GetStarted = GetStarted;
  if (typeof module !== "undefined") module.exports = GetStarted;
})(typeof window !== "undefined" ? window : globalThis);
