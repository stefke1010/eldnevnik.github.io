/*
 * elDnevnik — layout bootstrap: loads full layout from known-good commit.
 * Must work even when this script loads after DOMContentLoaded.
 */
(function () {
  'use strict';
  var GOOD = 'https://cdn.jsdelivr.net/gh/stefke1010/eldnevnik2@fbd20d1cf96e0e0bdeda2618906c677daaad7552/layout.js';

  function afterLayout() {
    try {
      var header = document.querySelector('header.topbar');
      if (header) {
        var apply = function () {
          var h = Math.ceil(header.getBoundingClientRect().height || header.offsetHeight || 64);
          document.documentElement.style.setProperty('--header-h', h + 'px');
        };
        apply();
        window.addEventListener('resize', apply);
        if (window.ResizeObserver) {
          try { new ResizeObserver(apply).observe(header); } catch (e) {}
        }
      }
      if (!document.getElementById('eldnevnik-layout-fix-css')) {
        var link = document.createElement('link');
        link.id = 'eldnevnik-layout-fix-css';
        link.rel = 'stylesheet';
        link.href = '/home/layout-fix.css?v=20261219c';
        document.head.appendChild(link);
      }
    } catch (e) { console.warn(e); }
  }

  fetch(GOOD)
    .then(function (r) {
      if (!r.ok) throw new Error('layout fetch ' + r.status);
      return r.text();
    })
    .then(function (src) {
      // Ako je DOM već spreman, zameni DOMContentLoaded listener sa odmah-pokrenutim async IIFE
      if (document.readyState !== 'loading') {
        src = src.replace(
          /document\.addEventListener\(\s*['"]DOMContentLoaded['"]\s*,\s*async\s*\(\)\s*=>\s*\{/,
          '(async () => {'
        );
      }
      // Izvrši layout u globalnom kontekstu
      (0, eval)(src);
      afterLayout();
    })
    .catch(function (err) {
      console.error('Failed to load layout from CDN', err);
    });
})();
