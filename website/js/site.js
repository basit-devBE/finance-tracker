var btn = document.getElementById('theme');
function sync() {
  var night = document.documentElement.getAttribute('data-theme') === 'night';
  btn.setAttribute('aria-pressed', night ? 'true' : 'false');
  document.querySelectorAll('meta[name="theme-color"]').forEach(function (m) { m.setAttribute('content', night ? '#141413' : '#fafaf8'); });
}
btn.addEventListener('click', function () {
  var next = document.documentElement.getAttribute('data-theme') === 'night' ? 'violet' : 'night';
  document.documentElement.setAttribute('data-theme', next);
  try { localStorage.setItem('pebble-theme', next); } catch (e) {}
  sync();
});
sync();
