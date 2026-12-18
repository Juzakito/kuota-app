(function () {
  try {
    var saved = localStorage.getItem('kuota.pref.theme');
    var dark =
      saved === 'dark' ||
      ((!saved || saved === 'system') &&
        window.matchMedia &&
        window.matchMedia('(prefers-color-scheme: dark)').matches);
    var root = document.documentElement;
    root.setAttribute('data-theme', dark ? 'dark' : 'light');
    if (dark) root.classList.add('dark');
  } catch {}
})();
