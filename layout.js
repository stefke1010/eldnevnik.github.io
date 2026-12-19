/*
 * elDnevnik layout loader — fetches known-good layout, patches it, then runs it.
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
  setTimeout(hideLoader, 8000);
  window.addEventListener('load', hideLoader);

  window.ELDNEVNIK_LAYOUT = window.ELDNEVNIK_LAYOUT || {
    escapeHtml: function (str) {
      return String(str == null ? '' : str)
        .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
        .replace(/"/g, '&quot;').replace(/'/g, '&#39;');
    },
    defaultAvatar: function () { return ''; },
    formatNameByOrder: function (n) { return n || ''; },
    getPrefs: function () {
      try { return JSON.parse(localStorage.getItem('eldnevnik_profile_prefs_v1') || '{}') || {}; }
      catch (e) { return {}; }
    }
  };
  window.waitForFiltersReady = window.waitForFiltersReady || function () { return Promise.resolve(); };
  window.getSelectedClassId = window.getSelectedClassId || function () { return ''; };
  window.getSelectedFilters = window.getSelectedFilters || function () { return {}; };
  window.fetchStudentsList = window.fetchStudentsList || function () { return Promise.resolve([]); };

  function injectCss() {
    if (document.getElementById('eldnevnik-critical-layout')) return;
    var st = document.createElement('style');
    st.id = 'eldnevnik-critical-layout';
    st.textContent = [
      '.loader-overlay:not(.active),.loader-overlay.is-hidden,.loader-overlay.hidden{pointer-events:none!important;opacity:0!important;visibility:hidden!important;z-index:-1!important;}',
      'header.topbar{overflow:visible!important;z-index:10000!important;position:sticky!important;top:0!important;}',
      'header.topbar .filters-wrapper,header.topbar .group-item,header.topbar .custom-dropdown{position:relative!important;z-index:10001!important;pointer-events:auto!important;overflow:visible!important;}',
      'header.topbar .custom-dropdown-trigger{pointer-events:auto!important;cursor:pointer!important;z-index:10002!important;position:relative!important;}',
      'header.topbar .custom-dropdown-menu{z-index:10050!important;pointer-events:auto!important;}',
      'header.topbar .custom-dropdown.open .custom-dropdown-menu{display:block!important;pointer-events:auto!important;}',
      '@media (min-width:769px){',
      'html body.has-sidebar{padding-left:0!important;padding-top:0!important;}',
      'html body.has-sidebar .sidebar,html body.has-sidebar aside.sidebar{position:fixed!important;left:0!important;top:var(--header-h,64px)!important;bottom:0!important;width:210px!important;z-index:900!important;}',
      'html body.has-sidebar.sidebar-collapsed .sidebar{width:60px!important;}',
      'html body.has-sidebar main.main-container,html body.has-sidebar main{margin-left:210px!important;width:auto!important;max-width:none!important;box-sizing:border-box!important;position:relative!important;z-index:1!important;}',
      'html body.has-sidebar.sidebar-collapsed main.main-container,html body.has-sidebar.sidebar-collapsed main{margin-left:60px!important;}',
      'html body.has-sidebar header.topbar{margin-left:0!important;width:100%!important;left:0!important;right:auto!important;}',
      '}'
    ].join('');
    (document.head || document.documentElement).appendChild(st);
  }
  injectCss();

  function forceOffset() {
    try {
      if (!window.matchMedia('(min-width:769px)').matches) return;
      var hasSb = document.body.classList.contains('has-sidebar') || document.querySelector('.sidebar, aside.sidebar');
      if (!hasSb) return;
      document.body.classList.add('has-sidebar');
      var w = document.body.classList.contains('sidebar-collapsed') ? 60 : 210;
      document.querySelectorAll('main.main-container, main').forEach(function (m) {
        m.style.setProperty('margin-left', w + 'px', 'important');
        m.style.setProperty('width', 'auto', 'important');
        m.style.setProperty('max-width', 'none', 'important');
        m.style.setProperty('position', 'relative', 'important');
      });
      document.body.style.setProperty('padding-left', '0', 'important');
      document.body.style.setProperty('padding-top', '0', 'important');
      var header = document.querySelector('header.topbar');
      if (header) {
        header.style.setProperty('margin-left', '0', 'important');
        header.style.setProperty('width', '100%', 'important');
        header.style.setProperty('z-index', '10000', 'important');
        header.style.setProperty('overflow', 'visible', 'important');
        var h = Math.ceil(header.getBoundingClientRect().height || header.offsetHeight || 64);
        document.documentElement.style.setProperty('--header-h', h + 'px');
      }
      // Ensure dropdown triggers receive clicks
      document.querySelectorAll('header.topbar .custom-dropdown-trigger').forEach(function (btn) {
        btn.style.setProperty('pointer-events', 'auto', 'important');
        btn.style.setProperty('cursor', 'pointer', 'important');
        btn.style.setProperty('position', 'relative', 'important');
        btn.style.setProperty('z-index', '10002', 'important');
      });
    } catch (e) {}
  }

  var GOOD = 'https://cdn.jsdelivr.net/gh/stefke1010/eldnevnik2@fbd20d1cf96e0e0bdeda2618906c677daaad7552/layout.js';

  function patchAndRun(src) {
    // 1) Always run init even if DOMContentLoaded already fired
    src = src.replace(
      /document\.addEventListener\(\s*['"]DOMContentLoaded['"]\s*,\s*async\s*\(\)\s*=>\s*\{/,
      'Promise.resolve().then(async () => {'
    );

    // 2) Fix place() so it sets --header-h and offsets main
    src = src.replace(
      /const place = \(\) => \{[\s\S]*?window\.matchMedia\('\(min-width: 769px\)'\)\.matches\) document\.documentElement\.style\.removeProperty\('--header-h'\);[\s\S]*?else document\.documentElement\.style\.setProperty\('--header-h', header\.offsetHeight \+ 'px'\);\s*\};/,
      "const place = () => {\n" +
      "            const h = Math.ceil(header.getBoundingClientRect().height || header.offsetHeight || 64);\n" +
      "            document.documentElement.style.setProperty('--header-h', h + 'px');\n" +
      "            try {\n" +
      "              if (window.matchMedia('(min-width: 769px)').matches) {\n" +
      "                const w = document.body.classList.contains('sidebar-collapsed') ? 60 : 210;\n" +
      "                document.body.style.setProperty('padding-left', '0', 'important');\n" +
      "                document.body.style.setProperty('padding-top', '0', 'important');\n" +
      "                document.querySelectorAll('main.main-container, main').forEach((m) => {\n" +
      "                  m.style.setProperty('margin-left', w + 'px', 'important');\n" +
      "                  m.style.setProperty('width', 'auto', 'important');\n" +
      "                  m.style.setProperty('max-width', 'none', 'important');\n" +
      "                });\n" +
      "              }\n" +
      "            } catch (e) {}\n" +
      "        };"
    );

    try {
      (0, eval)(src);
    } catch (e) {
      console.error('layout eval failed', e);
      hideLoader();
      return;
    }

    forceOffset();
    setTimeout(forceOffset, 50);
    setTimeout(forceOffset, 200);
    setTimeout(forceOffset, 600);
    setTimeout(forceOffset, 1500);
    setTimeout(hideLoader, 400);

    if (!document.getElementById('eldnevnik-layout-fix-css')) {
      var link = document.createElement('link');
      link.id = 'eldnevnik-layout-fix-css';
      link.rel = 'stylesheet';
      link.href = '/home/layout-fix.css?v=20261219k';
      document.head.appendChild(link);
    }

    // Re-bind dropdown clicks at document level as safety net (capture phase)
    document.addEventListener('click', function (e) {
      var trigger = e.target && e.target.closest && e.target.closest('header.topbar .custom-dropdown-trigger');
      if (!trigger) return;
      // If something is blocking, ensure pointer events
      trigger.style.pointerEvents = 'auto';
    }, true);
  }

  fetch(GOOD)
    .then(function (r) {
      if (!r.ok) throw new Error('status ' + r.status);
      return r.text();
    })
    .then(patchAndRun)
    .catch(function (err) {
      console.error('layout fetch failed', err);
      forceOffset();
      hideLoader();
    });
})();
