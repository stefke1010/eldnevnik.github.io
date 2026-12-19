/*
 * elDnevnik — layout bootstrap (sync CDN + critical CSS inject).
 */
(function () {
  'use strict';

  // Critical CSS so content is never under the sidebar even if style.css is slow/broken
  if (!document.getElementById('eldnevnik-critical-layout')) {
    var style = document.createElement('style');
    style.id = 'eldnevnik-critical-layout';
    style.textContent = [
      '@media (min-width:769px){',
      'html body.has-sidebar{padding-left:210px!important;box-sizing:border-box!important;}',
      'html body.has-sidebar.sidebar-collapsed{padding-left:60px!important;}',
      'html body.has-sidebar>aside.sidebar,html body.has-sidebar aside.sidebar,html body.has-sidebar .sidebar{',
      'position:fixed!important;left:0!important;top:var(--header-h,64px)!important;bottom:0!important;width:210px!important;z-index:900!important;}',
      'html body.has-sidebar.sidebar-collapsed>aside.sidebar,html body.has-sidebar.sidebar-collapsed .sidebar{width:60px!important;}',
      'html body.has-sidebar>header.topbar{margin-left:-210px!important;width:calc(100% + 210px)!important;box-sizing:border-box!important;position:sticky!important;top:0!important;z-index:5000!important;overflow:visible!important;}',
      'html body.has-sidebar.sidebar-collapsed>header.topbar{margin-left:-60px!important;width:calc(100% + 60px)!important;}',
      'html body.has-sidebar>main.main-container,html body.has-sidebar main.main-container{position:relative!important;z-index:1!important;margin-left:0!important;max-width:none!important;width:auto!important;}',
      '}',
      '.loader-overlay:not(.active),.loader-overlay.is-hidden,.loader-overlay.hidden{pointer-events:none!important;opacity:0!important;visibility:hidden!important;z-index:-1!important;}',
      'header.topbar .custom-dropdown-trigger,header.topbar .custom-dropdown{pointer-events:auto!important;cursor:pointer!important;position:relative!important;z-index:5002!important;}',
      'header.topbar .custom-dropdown-menu{z-index:7000!important;pointer-events:auto!important;}',
      'header.topbar{overflow:visible!important;}'
    ].join('');
    (document.head || document.documentElement).appendChild(style);
  }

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
  (0, eval)(src);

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
        link.href = '/home/layout-fix.css?v=20261219f';
        document.head.appendChild(link);
      }
    } catch (e) { console.warn(e); }
  }
  afterLayout();
})();
