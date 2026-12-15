// Mobile's bottom bar (README "Tab bar"): screens that share one tab behind a switch at the top, and the one each group last showed on this phone.
"use strict";

const TabGroups = (() => {
  // A group's tab links to #<key>, which opens the screen it last showed; the first screen until another has shown.
  const GROUPS = {
    work: { name: "Work", screens: [{ screen: "waiting", name: "Waiting on you" }, { screen: "tasks", name: "Tasks" }, { screen: "projects", name: "Projects" }] },
  };
  const KEY = (group) => `gwh-tab-${group}`;

  /** The group a screen sits in, or null for a screen with its own tab. */
  const groupOf = (screen) => Object.keys(GROUPS).find((key) => GROUPS[key].screens.some((s) => s.screen === screen)) || null;

  /** The screen a group's tab opens: the one it last showed here, else its first. Storage that throws counts as empty. */
  function remembered(group, storage) {
    const screens = GROUPS[group].screens;
    let saved = null;
    try {
      saved = storage?.getItem(KEY(group));
    } catch {}
    return screens.some((s) => s.screen === saved) ? saved : screens[0].screen;
  }

  /** Kept as its group's screen each time it shows, by a tap on the switch, a push or a link alike. */
  function remember(screen, storage) {
    const group = groupOf(screen);
    if (!group) return;
    try {
      storage?.setItem(KEY(group), screen);
    } catch {}
  }

  /** The screen a hash name opens: a group's name its remembered screen, anything else itself. */
  const resolve = (name, storage) => (Object.hasOwn(GROUPS, name) ? remembered(name, storage) : name);

  return { GROUPS, groupOf, remembered, remember, resolve };
})();

if (typeof module !== "undefined") module.exports = TabGroups;
