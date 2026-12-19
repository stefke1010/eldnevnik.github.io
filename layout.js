/*
 * elDnevnik — layout bootstrap: sync CDN layout + force content clear of sidebar.
 */
(function () {
  'use strict';

  var SIDEBAR_W = 210;
  var SIDEBAR_W_COLLAPSED = 60;

  function injectCriticalCss() {
    if (document.getElementById('eldnevnik-critical-layout')) return;
    var style = document.createElement('style');
    style.id = 'eldnevnik-critical-layout';
    style.textContent = [
      '.loader-overlay:not(.active),.loader-overlay.is-hidden,.loader-overlay.hidden{pointer-events:none!important;opacity:0!important;visibility:hidden!important;z-index:-1!important;}',
      'header.topbar{overflow:visible!important;z-index:5000!important;}',
      'header.topbar .custom-dropdown,header.topbar .custom-dropdown-trigger{pointer-events:auto!important;cursor:pointer!important;position:relative!important;z-index:5002!important;}',
      'header.topbar .custom-dropdown-menu{z-index:7000!important;pointer-events:auto!important;}',
      '@media (min-width:769px){',
      'html body.has-sidebar{padding-left:0!important;padding-top:0!important;}',
      'html body.has-sidebar > aside.sidebar,html body.has-sidebar aside.sidebar,html body.has-sidebar .sidebar{',
      'position:fixed!important;left:0!important;top:var(--header-h,64px)!important;bottom:0!important;',
      'width:210px!important;z-index:900!important;}',
      'html body.has-sidebar.sidebar-collapsed > aside.sidebar,html body.has-sidebar.sidebar-collapsed .sidebar{width:60px!important;}',
      'html body.has-sidebar > header.topbar,html body.has-sidebar header.topbar{',
      'margin-left:0!important;width:100%!important;left:0!important;right:0!important;',
      'position:sticky!important;top:0!important;z-index:5000!important;overflow:visible!important;}',
      'html body.has-sidebar > main.main-container,html body.has-sidebar main.main-container,html body.has-sidebar main{',
      'margin-left:210px!important;width:auto!important;max-width:none!important;',
      'box-sizing:border-box!important;position:relative!important;z-index:1!important;}',
      'html body.has-sidebar.sidebar-collapsed > main.main-container,html body.has-sidebar.sidebar-collapsed main{',
      'margin-left:60px!important;}',
      '}'
    ].join('');
    (document.head || document.documentElement).appendChild(style);
  }

  function forceMainOffset() {
    if (!window.matchMedia || !window.matchMedia('(min-width: 769px)').matches) {
      var mains = document.querySelectorAll('main.main-container, main');
      mains.forEach(function (m) {
        m.style.marginLeft = '';
        m.style.width = '';
      });
      return;
    }
    var collapsed = document.body.classList.contains('sidebar-collapsed');
    var w = collapsed ? SIDEBAR_W_COLLAPSED : SIDEBAR_W;
    document.body.classList.add('has-sidebar');
    var mains = document.querySelectorAll('main.main-container, main');
    mains.forEach(function (m) {
      m.style.setProperty('margin-left', w + 'px', 'important');
      m.style.setProperty('width', 'auto', 'important');
      m.style.setProperty('max-width', 'none', 'important');
      m.style.setProperty('box-sizing', 'border-box', 'important');
    });
    // Kill body padding that was creating double-offset / broken layout
    document.body.style.setProperty('padding-left', '0', 'important');
    document.body.style.setProperty('padding-top', '0', 'important');
    var header = document.querySelector('header.topbar');
    if (header) {
      header.style.setProperty('margin-left', '0', 'important');
      header.style.setProperty('width', '100%', 'important');
      var h = Math.ceil(header.getBoundingClientRect().height || header.offsetHeight || 64);
      document.documentElement.style.setProperty('--header-h', h + 'px');
    }
  }

  injectCriticalCss();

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

  function boot() {
    forceMainOffset();
    // Re-apply after sidebar is injected / toggled
    setTimeout(forceMainOffset, 0);
    setTimeout(forceMainOffset, 100);
    setTimeout(forceMainOffset, 500);
    window.addEventListener('resize', forceMainOffset);
    document.addEventListener('click', function (e) {
      if (e.target && (e.target.closest && e.target.closest('#sidebar-collapse, .sidebar-toggle, .hamburger-btn'))) {
        setTimeout(forceMainOffset, 50);
        setTimeout(forceMainOffset, 250);
      }
    }, true);
    if (window.MutationObserver) {
      try {
        new MutationObserver(function () { forceMainOffset(); }).observe(document.body, {
          attributes: true,
          attributeFilter: ['class']
        });
      } catch (e) {}
    }
    if (!document.getElementById('eldnevnik-layout-fix-css')) {
      var link = document.createElement('link');
      link.id = 'eldnevnik-layout-fix-css';
      link.rel = 'stylesheet';
      link.href = '/home/layout-fix.css?v=20261219g';
      document.head.appendChild(link);
    }
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', boot);
  } else {
    boot();
  }
})();
