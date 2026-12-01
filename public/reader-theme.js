(() => {
  const key = 'papermaster.theme';
  const system = window.matchMedia('(prefers-color-scheme: dark)');
  const valid = value => value === 'light' || value === 'dark' ? value : 'system';
  let preference = 'system';
  try {
    preference = valid(localStorage.getItem(key));
  } catch {
    // The current window can still switch themes when storage is unavailable.
  }

  const listeners = new Set();
  let transition;
  function apply() {
    const root = document.documentElement;
    const resolve = () => preference === 'system' ? (system.matches ? 'dark' : 'light') : preference;
    const update = () => {
      root.dataset.theme = resolve();
      for (const listener of listeners) listener();
    };
    transition?.skipTransition();
    if (!root.dataset.theme || root.dataset.theme === resolve() || document.hidden ||
        !document.startViewTransition || window.matchMedia('(prefers-reduced-motion: reduce)').matches) {
      update();
      return;
    }
    transition = document.startViewTransition(update);
    const current = transition;
    current.finished.finally(() => { if (transition === current) transition = null; });
  }
  // This same-origin script runs before the reader bundle and its first paint.
  apply();
  system.addEventListener('change', () => { if (preference === 'system') apply(); });
  window.addEventListener('storage', event => {
    if (event.storageArea === localStorage && (event.key === key || event.key === null)) {
      preference = valid(localStorage.getItem(key));
      apply();
    }
  });
  window.paperMasterTheme = {
    getPreference: () => preference,
    getResolved: () => document.documentElement.dataset.theme,
    subscribe(listener) {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    setPreference(value) {
      preference = valid(value);
      try {
        localStorage.setItem(key, preference);
      } catch {
        // Keep the choice for this window.
      }
      apply();
    },
  };
})();
