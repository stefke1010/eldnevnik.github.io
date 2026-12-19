/*
 * elDnevnik layout loader — non-blocking (no sync XHR).
 */
(function () {
  'use strict';

  function hideLoader() {
    try {
      var l = document.getElementById('page-loader');
      if (l) {
        l.classList.remove('active');
        l.classList.add('is-hidden', 'hidden');
        l.style.pointerEvents = 'none';
        l.style.opacity = '0';
        l.style.visibility = 'hidden';
        l.style.display = 'none';
      }
      if (window.elDnevnikLoader && window.elDnevnikLoader.hide) window.elDnevnikLoader.hide();
    } catch (e) {}
  }
  setTimeout(hideLoader, 3500);

  function escapeHtml(str) {
    return String(str == null ? '' : str)
      .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;').replace(/'/g, '&#39;');
  }
  function defaultAvatar() { return ''; }
  function formatNameByOrder(name) { return name || ''; }
  function getPrefs() {
    try { return JSON.parse(localStorage.getItem('eldnevnik_profile_prefs_v1') || '{}') || {}; }
    catch (e) { return {}; }
  }

  window.ELDNEVNIK_LAYOUT = window.ELDNEVNIK_LAYOUT || {
    escapeHtml: escapeHtml,
    defaultAvatar: defaultAvatar,
    formatNameByOrder: formatNameByOrder,
    getPrefs: getPrefs
  };
  window.waitForFiltersReady = window.waitForFiltersReady || function () { return Promise.resolve(); };
  window.getSelectedClassId = window.getSelectedClassId || function () { return ''; };
  window.getSelectedFilters = window.getSelectedFilters || function () { return {}; };
  window.fetchStudentsList = window.fetchStudentsList || function () { return Promise.resolve([]); };

  if (!document.getElementById('eldnevnik-critical-layout')) {
    var st = document.createElement('style');
    st.id = 'eldnevnik-critical-layout';
    st.textContent = '@media (min-width:769px){html body.has-sidebar{padding-left:0!important;padding-top:0!important;}html body.has-sidebar .sidebar,html body.has-sidebar aside.sidebar{position:fixed!important;left:0!important;top:var(--header-h,64px)!important;bottom:0!important;width:210px!important;z-index:900!important;}html body.has-sidebar.sidebar-collapsed .sidebar{width:60px!important;}html body.has-sidebar main.main-container,html body.has-sidebar main{margin-left:210px!important;width:auto!important;max-width:none!important;}html body.has-sidebar.sidebar-collapsed main.main-container,html body.has-sidebar.sidebar-collapsed main{margin-left:60px!important;}html body.has-sidebar header.topbar{margin-left:0!important;width:100%!important;}}.loader-overlay:not(.active),.loader-overlay.is-hidden,.loader-overlay.hidden{pointer-events:none!important;opacity:0!important;visibility:hidden!important;z-index:-1!important;}header.topbar{overflow:visible!important;}header.topbar .custom-dropdown-trigger{pointer-events:auto!important;cursor:pointer!important;}';
    (document.head || document.documentElement).appendChild(st);
  }

  function applyOffset() {
    try {
      if (!window.matchMedia('(min-width:769px)').matches) return;
      document.body.classList.add('has-sidebar');
      var w = document.body.classList.contains('sidebar-collapsed') ? 60 : 210;
      document.querySelectorAll('main.main-container, main').forEach(function (m) {
        m.style.setProperty('margin-left', w + 'px', 'important');
        m.style.setProperty('width', 'auto', 'important');
        m.style.setProperty('max-width', 'none', 'important');
      });
      document.body.style.setProperty('padding-left', '0', 'important');
      document.body.style.setProperty('padding-top', '0', 'important');
      var header = document.querySelector('header.topbar');
      if (header) {
        var h = Math.ceil(header.getBoundingClientRect().height || header.offsetHeight || 64);
        document.documentElement.style.setProperty('--header-h', h + 'px');
      }
    } catch (e) {}
  }

  function loadFull() {
    var s = document.createElement('script');
    s.src = 'https://cdn.jsdelivr.net/gh/stefke1010/eldnevnik2@fbd20d1cf96e0e0bdeda2618906c677daaad7552/layout.js';
    s.async = true;
    s.onload = function () {
      // Full layout registered DOMContentLoaded; if already past it, re-dispatch is unreliable.
      // Force offset + hide loader regardless.
      applyOffset();
      setTimeout(applyOffset, 100);
      setTimeout(applyOffset, 500);
      hideLoader();
      if (!document.getElementById('eldnevnik-layout-fix-css')) {
        var link = document.createElement('link');
        link.id = 'eldnevnik-layout-fix-css';
        link.rel = 'stylesheet';
        link.href = '/home/layout-fix.css?v=20261219h';
        document.head.appendChild(link);
      }
    };
    s.onerror = function () {
      console.error('CDN layout failed');
      applyOffset();
      hideLoader();
    };
    document.head.appendChild(s);
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', function () {
      applyOffset();
      loadFull();
    });
  } else {
    applyOffset();
    loadFull();
  }
  window.addEventListener('load', hideLoader);
})();
