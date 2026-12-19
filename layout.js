/*
 * elDnevnik — layout bootstrap (sync): loads full layout before other page scripts run.
 */
(function () {
  'use strict';
  var GOOD = 'https://cdn.jsdelivr.net/gh/stefke1010/eldnevnik2@fbd20d1cf96e0e0bdeda2618906c677daaad7552/layout.js';
  var src = '';
  try {
    var xhr = new XMLHttpRequest();
    xhr.open('GET', GOOD, false);
    xhr.send(null);
    if (xhr.status >= 200 && xhr.status < 300) src = xhr.responseText;
  } catch (e) {
    console.error('layout sync fetch failed', e);
  }
  if (!src) {
    console.error('layout.js could not be loaded from CDN');
    return;
  }
  // document is still parsing (this script is in <head> without defer) -> DOMContentLoaded still pending
  (0, eval)(src);

  // After full layout is defined, measure header and load CSS fixes
  function afterLayout() {
    try {
      var header = document.querySelector('header.topbar');
      if (header) {
        var apply = function () {
          var h = Math.ceil(header.getBoundingClientRect().height || header.offsetHeight || 64);
          document.documentElement.style.setProperty('--header-h', h + 'px');
        };
        if (document.readyState === 'loading') {
          document.addEventListener('DOMContentLoaded', apply);
        } else {
          apply();
        }
        window.addEventListener('resize', apply);
      }
      if (!document.getElementById('eldnevnik-layout-fix-css')) {
        var link = document.createElement('link');
        link.id = 'eldnevnik-layout-fix-css';
        link.rel = 'stylesheet';
        link.href = '/home/layout-fix.css?v=20261219e';
        document.head.appendChild(link);
      }
    } catch (e) { console.warn(e); }
  }
  afterLayout();
})();
