// Night follows the phone or computer setting unless the visitor picked one.
  (function () {
    var t = null;
    try { t = localStorage.getItem('pebble-theme'); } catch (e) {}
    if (!t) t = window.matchMedia && matchMedia('(prefers-color-scheme: dark)').matches ? 'night' : 'violet';
    document.documentElement.setAttribute('data-theme', t);
  })();
