"use strict";
// Before first paint: the desktop app's theme (?theme=, Settings > Account), else one chosen on this phone (Settings > General > Theme), else the system's.
(() => {
  let theme = new URLSearchParams(location.search).get("theme");
  try {
    if (theme !== "light" && theme !== "dark") theme = localStorage.getItem("gwh-theme");
  } catch {}
  if (theme === "light" || theme === "dark") document.documentElement.dataset.theme = theme;
})();

// Text size (Settings > General): fonts are in rem, so the root's size scales them all; unset, it is the browser's own (a phone's text size, where passed on).
const GolemworksTextSize = (() => {
  const KEY = "gwh-text-size";
  const STEPS = [1, 1.15, 1.3, 1.5, 1.75, 2];
  const apply = (scale) => {
    if (scale === 1) document.documentElement.style.removeProperty("font-size");
    else document.documentElement.style.fontSize = `${scale * 100}%`;
  };
  const current = () => {
    try {
      const saved = Number(localStorage.getItem(KEY));
      return STEPS.includes(saved) ? saved : 1;
    } catch {
      return 1;
    }
  };
  const set = (scale) => {
    if (!STEPS.includes(scale)) return;
    try {
      if (scale === 1) localStorage.removeItem(KEY);
      else localStorage.setItem(KEY, String(scale));
    } catch {}
    apply(scale);
  };
  apply(current());
  return { STEPS, KEY, current, set };
})();
