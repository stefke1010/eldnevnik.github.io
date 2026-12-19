/**
 * elDnevnik UI fix — sidebar offset + header dropdowns (always-on safety net)
 */
(function () {
  'use strict';
  if (window.__eldnevnikUiFix) return;
  window.__eldnevnikUiFix = true;

  function hideLoader() {
    var l = document.getElementById('page-loader');
    if (!l) return;
    l.classList.remove('active');
    l.classList.add('is-hidden', 'hidden');
    l.style.pointerEvents = 'none';
    l.style.opacity = '0';
    l.style.visibility = 'hidden';
    l.style.display = 'none';
    try { if (window.elDnevnikLoader) window.elDnevnikLoader.hide(); } catch (e) {}
  }

  function injectCss() {
    if (document.getElementById('eld-ui-fix-css')) return;
    var st = document.createElement('style');
    st.id = 'eld-ui-fix-css';
    st.textContent = [
      '.loader-overlay:not(.active),.loader-overlay.is-hidden,.loader-overlay.hidden{pointer-events:none!important;opacity:0!important;visibility:hidden!important;z-index:-1!important;}',
      'header.topbar{overflow:visible!important;z-index:10000!important;}',
      'header.topbar .filters-wrapper,header.topbar .group-item,header.topbar .custom-dropdown{position:relative!important;z-index:10001!important;pointer-events:auto!important;overflow:visible!important;}',
      'header.topbar .custom-dropdown-trigger{pointer-events:auto!important;cursor:pointer!important;z-index:10002!important;position:relative!important;}',
      'header.topbar .custom-dropdown-menu{z-index:10050!important;pointer-events:auto!important;background:#fff!important;border:1px solid #cbd5e1!important;border-radius:8px!important;box-shadow:0 8px 24px rgba(0,0,0,.15)!important;max-height:280px!important;overflow:auto!important;min-width:160px!important;}',
      'header.topbar .custom-dropdown.open .custom-dropdown-menu{display:block!important;}',
      'header.topbar .custom-dropdown-menu button,header.topbar .custom-dropdown-menu .custom-dropdown-option{display:block!important;width:100%!important;text-align:left!important;padding:8px 12px!important;border:0!important;background:transparent!important;cursor:pointer!important;color:#0f172a!important;}',
      'header.topbar .custom-dropdown-menu button:hover,header.topbar .custom-dropdown-menu .custom-dropdown-option:hover{background:#eef2ff!important;}',
      '@media (min-width:769px){',
      'body:has(.sidebar),body:has(aside.sidebar),body.has-sidebar{padding-left:0!important;padding-top:0!important;}',
      'body:has(.sidebar) .sidebar,body:has(aside.sidebar) aside.sidebar,body.has-sidebar .sidebar,body.has-sidebar aside.sidebar{',
      'position:fixed!important;left:0!important;top:var(--header-h,64px)!important;bottom:0!important;width:210px!important;z-index:900!important;}',
      'body.sidebar-collapsed .sidebar,body.sidebar-collapsed aside.sidebar{width:60px!important;}',
      'body:has(.sidebar) main.main-container,body:has(.sidebar) main,body:has(aside.sidebar) main.main-container,body.has-sidebar main.main-container,body.has-sidebar main{',
      'margin-left:210px!important;width:auto!important;max-width:none!important;box-sizing:border-box!important;position:relative!important;z-index:1!important;}',
      'body.sidebar-collapsed main.main-container,body.sidebar-collapsed main{margin-left:60px!important;}',
      'body:has(.sidebar) header.topbar,body.has-sidebar header.topbar{margin-left:0!important;width:100%!important;}',
      '}'
    ].join('');
    (document.head || document.documentElement).appendChild(st);
  }

  function forceOffset() {
    try {
      if (!window.matchMedia('(min-width: 769px)').matches) {
        document.querySelectorAll('main.main-container, main').forEach(function (m) {
          m.style.removeProperty('margin-left');
        });
        return;
      }
      var sb = document.querySelector('.sidebar, aside.sidebar');
      if (!sb) return;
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
        header.style.setProperty('margin-left', '0', 'important');
        header.style.setProperty('width', '100%', 'important');
        header.style.setProperty('overflow', 'visible', 'important');
        header.style.setProperty('z-index', '10000', 'important');
        var h = Math.ceil(header.getBoundingClientRect().height || header.offsetHeight || 64);
        document.documentElement.style.setProperty('--header-h', h + 'px');
        sb.style.setProperty('top', h + 'px', 'important');
      }
    } catch (e) {}
  }

  function closeAllDropdowns(except) {
    document.querySelectorAll('header.topbar .custom-dropdown.open').forEach(function (w) {
      if (w !== except) w.classList.remove('open');
    });
  }

  function fillMenuFromSelect(wrapper) {
    var selectId = wrapper.getAttribute('data-for');
    var selectEl = selectId ? document.getElementById(selectId) : null;
    var menu = wrapper.querySelector('.custom-dropdown-menu');
    var label = wrapper.querySelector('.custom-dropdown-label');
    if (!selectEl || !menu) return;
    menu.innerHTML = '';
    Array.from(selectEl.options).forEach(function (opt) {
      var btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'custom-dropdown-option';
      btn.textContent = opt.textContent;
      btn.dataset.value = opt.value;
      if (opt.selected) btn.setAttribute('aria-selected', 'true');
      btn.addEventListener('click', function (e) {
        e.preventDefault();
        e.stopPropagation();
        selectEl.value = opt.value;
        Array.from(selectEl.options).forEach(function (o) { o.selected = (o === opt); });
        if (label) label.textContent = opt.textContent;
        selectEl.dispatchEvent(new Event('change', { bubbles: true }));
        wrapper.classList.remove('open');
      });
      menu.appendChild(btn);
    });
    if (!menu.children.length) {
      var empty = document.createElement('div');
      empty.style.padding = '8px 12px';
      empty.style.color = '#64748b';
      empty.textContent = 'Нема опција';
      menu.appendChild(empty);
    }
  }

  function bindDropdowns() {
    document.querySelectorAll('header.topbar .custom-dropdown').forEach(function (wrapper) {
      if (wrapper.dataset.uiFixBound === '1') return;
      wrapper.dataset.uiFixBound = '1';
      var trigger = wrapper.querySelector('.custom-dropdown-trigger');
      if (!trigger) return;
      trigger.addEventListener('click', function (e) {
        e.preventDefault();
        e.stopPropagation();
        hideLoader();
        var willOpen = !wrapper.classList.contains('open');
        closeAllDropdowns(wrapper);
        if (!willOpen) {
          wrapper.classList.remove('open');
          return;
        }
        fillMenuFromSelect(wrapper);
        wrapper.classList.add('open');
      });
    });
  }

  document.addEventListener('click', function (e) {
    if (!e.target.closest || !e.target.closest('header.topbar .custom-dropdown')) {
      closeAllDropdowns(null);
    }
  });

  function tick() {
    injectCss();
    forceOffset();
    bindDropdowns();
    hideLoader();
  }

  injectCss();
  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', tick);
  } else {
    tick();
  }
  window.addEventListener('load', tick);
  setInterval(forceOffset, 1000);
  setTimeout(tick, 100);
  setTimeout(tick, 500);
  setTimeout(tick, 1500);
  setTimeout(tick, 3000);

  if (window.MutationObserver) {
    try {
      new MutationObserver(function () { forceOffset(); bindDropdowns(); }).observe(document.documentElement, {
        childList: true,
        subtree: true,
        attributes: true,
        attributeFilter: ['class']
      });
    } catch (e) {}
  }
})();
