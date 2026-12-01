/**
 * Theme and width switch for the LOCAL-243 mockups.
 *
 * @remarks Sets data-theme on html, which is the selector the real tokens.css keys the light palette on, and swaps every before capture to the matching real screenshot.
 */
(() => {
  const root = document.documentElement;
  const params = new URLSearchParams(location.search);
  const state = {
    theme: params.get("theme") ?? localStorage.getItem("taste.theme") ?? "dark",
    w: params.get("w") ?? localStorage.getItem("taste.w") ?? "1440",
  };

  function apply() {
    root.dataset.theme = state.theme;
    root.dataset.w = state.w;
    localStorage.setItem("taste.theme", state.theme);
    localStorage.setItem("taste.w", state.w);
    for (const img of document.querySelectorAll("img[data-shot]")) {
      const width = img.dataset.width ?? state.w;
      img.src = `../captures/before/${img.dataset.shot}.${state.theme}-${width}.png`;
      img.alt = `Before: real capture of ${img.dataset.shot}, ${state.theme} theme, ${width} px`;
    }
    for (const btn of document.querySelectorAll("[data-set]")) {
      const [key, value] = btn.dataset.set.split("=");
      btn.setAttribute("aria-pressed", String(state[key] === value));
    }
  }

  document.addEventListener("click", (event) => {
    const btn = event.target.closest("[data-set]");
    if (!btn) return;
    const [key, value] = btn.dataset.set.split("=");
    state[key] = value;
    apply();
  });
  document.addEventListener("DOMContentLoaded", apply);
})();
