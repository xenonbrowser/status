// The page's only script: the theme switch, and the out-of-date notice in a tab that stays open. The page is complete
// without it. It reads nothing from the network.
(() => {
  const root = document.documentElement;
  const key = 'xenon-status-theme';
  const stored = (() => {
    try {
      return localStorage.getItem(key);
    } catch {
      return null;
    }
  })();
  const light = stored ? stored === 'light' : matchMedia('(prefers-color-scheme: light)').matches;
  if (light) root.setAttribute('data-xn-theme', 'light');

  const label = (button) => {
    const text = root.getAttribute('data-xn-theme') === 'light' ? 'Switch to dark theme' : 'Switch to light theme';
    button.setAttribute('aria-label', text);
    button.setAttribute('data-xn-tooltip', text);
  };

  document.addEventListener('DOMContentLoaded', () => {
    const theme = document.getElementById('status-theme');
    label(theme);
    theme.hidden = false;
    theme.addEventListener('click', () => {
      const next = root.getAttribute('data-xn-theme') === 'light' ? 'dark' : 'light';
      if (next === 'light') root.setAttribute('data-xn-theme', 'light');
      else root.removeAttribute('data-xn-theme');
      try {
        localStorage.setItem(key, next);
      } catch {
        // The choice lasts for this page only.
      }
      label(theme);
    });

    // An open tab never fetches newer results, so it must turn itself out of date. It checks again when the tab or the
    // computer wakes, because timers may not have run.
    const headline = document.getElementById('status-headline');
    if (!headline) return;
    const expires = Number(document.body.dataset.expiresAt);
    const check = () => {
      if (Date.now() <= expires) return;
      document.getElementById('status-stale').hidden = false;
      document.getElementById('status-hero').dataset.status = 'stale';
      headline.textContent = headline.dataset.staleText;
    };
    check();
    setTimeout(check, Math.max(0, expires - Date.now()) + 1000);
    document.addEventListener('visibilitychange', check);
  });
})();
