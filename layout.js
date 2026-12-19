/*
 * Loads the known-good layout. Geometry is handled by ui-fix.js.
 * No sync XHR. Init runs even if DOMContentLoaded already fired.
 */
(function () {
  'use strict';
  if (!document.querySelector('script[src*="ui-fix.js"]')) {
    var s = document.createElement('script');
    s.src = '/ui-fix.js?v=20261219n';
    document.head.appendChild(s);
  }

  function hideLoader() {
    var l = document.getElementById('page-loader');
    if (!l) return;
    l.classList.remove('active');
    l.classList.add('is-hidden');
    l.style.pointerEvents = 'none';
    l.style.display = 'none';
  }
  setTimeout(hideLoader, 6000);

  window.ELDNEVNIK_LAYOUT = window.ELDNEVNIK_LAYOUT || {
    escapeHtml: function (str) {
      return String(str == null ? '' : str).replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/>/g,'&gt;').replace(/"/g,'&quot;');
    },
    defaultAvatar: function () { return ''; },
    formatNameByOrder: function (n) { return n || ''; },
    getPrefs: function () { try { return JSON.parse(localStorage.getItem('eldnevnik_profile_prefs_v1') || '{}') || {}; } catch (e) { return {}; } }
  };
  window.waitForFiltersReady = window.waitForFiltersReady || function () { return Promise.resolve(); };
  window.getSelectedClassId = window.getSelectedClassId || function () { return ''; };
  window.getSelectedFilters = window.getSelectedFilters || function () { return {}; };
  window.fetchStudentsList = window.fetchStudentsList || function () { return Promise.resolve([]); };

  var GOOD = 'https://cdn.jsdelivr.net/gh/stefke1010/eldnevnik2@fbd20d1cf96e0e0bdeda2618906c677daaad7552/layout.js';
  fetch(GOOD).then(function (r) {
    if (!r.ok) throw new Error(String(r.status));
    return r.text();
  }).then(function (src) {
    src = src.replace(
      /document\.addEventListener\(\s*['\"]DOMContentLoaded['\"]\s*,\s*async\s*\(\)\s*=>\s*\{/,
      'Promise.resolve().then(async () => {'
    );
    (0, eval)(src);
    setTimeout(hideLoader, 400);
  }).catch(function (err) {
    console.error('layout load failed', err);
    hideLoader();
  });
})();
