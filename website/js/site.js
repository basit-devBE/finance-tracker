document.getElementById('theme').addEventListener('click', function () {
    var next = document.documentElement.getAttribute('data-theme') === 'night' ? 'violet' : 'night';
    document.documentElement.setAttribute('data-theme', next);
    try { localStorage.setItem('pebble-theme', next); } catch (e) {}
  });
