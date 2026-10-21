// Apply the theme before Angular boots so the first paint uses the right palette.
// Kept as a file (not inline) because the production CSP only allows same-origin scripts.
(function () {
  var theme = null;
  try {
    var saved = window.localStorage.getItem('imani-theme');
    if (saved === 'light' || saved === 'dark') theme = saved;
  } catch (error) {
    // Storage can be blocked; fall back to the system preference.
  }
  if (!theme) {
    theme =
      window.matchMedia && window.matchMedia('(prefers-color-scheme: dark)').matches
        ? 'dark'
        : 'light';
  }
  document.documentElement.setAttribute('data-theme', theme);
})();
