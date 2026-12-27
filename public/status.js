// The page's only script: the theme switch, and new results in a tab that stays open. The page is complete without it.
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

    if (!document.getElementById('status-hero')) return;
    const partsOf = (page) => [...page.querySelector('#status-main > div').children];
    const update = async () => {
      if (document.hidden) return;
      try {
        const response = await fetch('/', { signal: AbortSignal.timeout(10_000) });
        if (!response.ok) throw new Error(`HTTP ${response.status}`);
        const page = new DOMParser().parseFromString(await response.text(), 'text/html');
        const [old, latest] = [partsOf(document), partsOf(page)];
        document.body.dataset.expiresAt = page.body.dataset.expiresAt;
        // Only what changed, so that the rest keeps its focus and text selection.
        if (old.length !== latest.length) old[0].parentElement.replaceChildren(...latest);
        else old.forEach((part, i) => part.isEqualNode(latest[i]) || part.replaceWith(latest[i]));
      } catch {
        // The server says when its results are old. Without it, the tab has to.
        if (Date.now() <= Number(document.body.dataset.expiresAt)) return;
        const headline = document.getElementById('status-headline');
        document.getElementById('status-stale').hidden = false;
        document.getElementById('status-hero').dataset.status = 'stale';
        headline.textContent = headline.dataset.staleText;
      }
    };
    // At once too, because a browser can restore a tab with a page it saved long ago.
    update();
    setInterval(update, 60_000);
    document.addEventListener('visibilitychange', update);
    addEventListener('online', update);
  });
})();
