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
  function apply() {
    document.documentElement.dataset.theme = preference === 'system'
      ? (system.matches ? 'dark' : 'light') : preference;
    for (const listener of listeners) listener();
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
