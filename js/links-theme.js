(() => {
  const button = document.querySelector('header button');
  const root = document.documentElement;
  function apply(theme) {
    root.dataset.theme = theme;
    button.textContent = theme === 'dark' ? '☼' : '☾';
    button.setAttribute('aria-label', theme === 'dark' ? 'Switch to light mode' : 'Switch to dark mode');
  }

  let theme = 'dark';
  try {
    const saved = localStorage.getItem('erosyn-theme');
    if (saved === 'light' || saved === 'dark') theme = saved;
  } catch { /* Use the dark default when storage is unavailable. */ }
  apply(theme);
  button.hidden = false;
  button.addEventListener('click', () => {
    apply(root.dataset.theme === 'dark' ? 'light' : 'dark');
    try { localStorage.setItem('erosyn-theme', root.dataset.theme); }
    catch { /* The selected theme still applies for this visit. */ }
  });
})();
