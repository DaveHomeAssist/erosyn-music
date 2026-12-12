(() => {
  const button = document.querySelector('header button');
  const root = document.documentElement;
  function apply(theme) {
    root.dataset.theme = theme;
    button.textContent = theme === 'dark' ? 'Light mode' : 'Dark mode';
  }

  let theme = matchMedia('(prefers-color-scheme: light)').matches ? 'light' : 'dark';
  try {
    const saved = localStorage.getItem('erosyn-theme');
    if (saved === 'light' || saved === 'dark') theme = saved;
  } catch { /* Use the device preference when storage is unavailable. */ }
  apply(theme);
  button.hidden = false;
  button.addEventListener('click', () => {
    apply(root.dataset.theme === 'dark' ? 'light' : 'dark');
    try { localStorage.setItem('erosyn-theme', root.dataset.theme); }
    catch { /* The selected theme still applies for this visit. */ }
  });
})();
