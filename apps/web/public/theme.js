/* global document, matchMedia */
// Runs before first paint so the page never flashes in the wrong theme. Kept external for a strict CSP.
(function () {
  var theme = 'system';
  try {
    theme = localStorage.getItem('tf-theme') || theme;
  } catch {
    // Storage can be blocked. Follow the device.
  }
  if (theme === 'dark' || (theme === 'system' && matchMedia('(prefers-color-scheme: dark)').matches))
    document.documentElement.classList.add('dark');
})();
