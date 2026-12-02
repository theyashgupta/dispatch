/**
 * Theme and width switch for the before and after pages of LOCAL-243.
 *
 * @remarks Each image names its folder in data-dir, so the same switch drives the before and the after capture of a shot.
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
      img.src = `${img.dataset.dir}/${img.dataset.shot}.${state.theme}-${state.w}.png`;
      img.alt = `${img.dataset.dir === "after" ? "After" : "Before"}: ${img.dataset.shot}, ${state.theme} theme, ${state.w} px`;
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
