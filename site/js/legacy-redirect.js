/* Public build only (build-public-release --reader-v3-home): the retired schedule.html and
   match.html shells forward to the Reader V3 views, keeping every other query parameter
   (lang, theme, utm_*, ...). A 10-digit game id in ?game= or ?schedule= opens that game's
   page; anything else opens the schedule view. The V3 page itself decides what it can show. */
(function (root) {
  'use strict';
  function target(search, hash) {
    var q = new URLSearchParams(search || '');
    var id = [q.get('game'), q.get('schedule')].filter(function (v) { return /^\d{10}$/.test(v || ''); })[0];
    q.delete('game'); q.delete('schedule'); q.delete('view');
    if (id) { q.set('game', id); q.set('schedule', id); }
    else q.set('view', 'schedule');
    return 'reader-v3.html?' + q.toString() + (hash || '');
  }
  if (typeof module !== 'undefined' && module.exports) { module.exports = { target: target }; return; }
  root.location.replace(target(root.location.search, root.location.hash));
})(typeof window !== 'undefined' ? window : globalThis);
