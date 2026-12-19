/*
 * elDnevnik — layout bootstrap: loads full layout from known-good commit.
 */
(function () {
  'use strict';
  var GOOD = 'https://cdn.jsdelivr.net/gh/stefke1010/eldnevnik2@fbd20d1cf96e0e0bdeda2618906c677daaad7552/layout.js';
  var s = document.createElement('script');
  s.src = GOOD;
  s.async = false;
  s.onload = function () {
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
        link.href = '/home/layout-fix.css?v=20261219b';
        document.head.appendChild(link);
      }
    } catch (e) { console.warn(e); }
  };
  s.onerror = function () { console.error('Failed to load layout from CDN'); };
  document.head.appendChild(s);
})();
