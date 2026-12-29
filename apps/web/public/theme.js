// Sets light or dark before the first paint, so it must stay a plain blocking
// script. A file, not inline, so a stricter script policy also allows it.
// src/ui/theme.ts takes over when the app starts. ui/theme.test.tsx holds the
// two together.
(function () {
  var choice = null;
  try {
    choice = window.localStorage.getItem('ucm.theme.v1');
  } catch {
    // Storage is blocked. Light is the default.
  }
  var dark =
    choice === 'dark' ||
    (choice === 'automatic' &&
      window.matchMedia('(prefers-color-scheme: dark)').matches);
  var theme = dark ? 'dark' : 'light';
  var page = document.documentElement;
  page.setAttribute('data-theme', theme);
  // The canvas is dark even before the stylesheet arrives.
  page.style.colorScheme = theme;
  var bar = document.querySelector('meta[name="theme-color"]');
  if (bar) bar.setAttribute('content', bar.getAttribute('data-' + theme));
})();
