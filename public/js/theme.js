// Applied before first paint so there is no flash of the wrong theme.
(function () {
  var saved = null;
  try { saved = localStorage.getItem('sw-theme'); } catch (e) {}
  var dark = saved ? saved === 'dark' : window.matchMedia('(prefers-color-scheme: dark)').matches;
  document.documentElement.dataset.theme = dark ? 'dark' : 'light';
})();
