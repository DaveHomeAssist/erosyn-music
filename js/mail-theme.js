(() => {
  const button = document.getElementById('theme');
  const root = document.documentElement;
  function apply(theme) {
    root.dataset.theme = theme;
    button.setAttribute('aria-label', theme === 'dark' ? 'Switch to light mode' : 'Switch to dark mode');
    button.textContent = theme === 'dark' ? 'Light' : 'Dark';
  }
  let theme = 'light';
  try {
    const saved = localStorage.getItem('erosyn-theme');
    if (saved === 'light' || saved === 'dark') theme = saved;
  } catch { /* Keep the light default when storage is unavailable. */ }
  apply(theme);
  button.addEventListener('click', () => {
    apply(root.dataset.theme === 'dark' ? 'light' : 'dark');
    try { localStorage.setItem('erosyn-theme', root.dataset.theme); }
    catch { /* The selected theme still applies for this visit. */ }
  });
})();
