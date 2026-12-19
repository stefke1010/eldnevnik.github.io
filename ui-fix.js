/**
 * Safety net only. Does not rewrite page HTML.
 */
(function () {
  'use strict';
  if (window.__eldnevnikUiFixV3) return;
  window.__eldnevnikUiFixV3 = true;

  function hideLoader() {
    var l = document.getElementById('page-loader');
    if (!l) return;
    l.classList.remove('active');
    l.classList.add('is-hidden', 'hidden');
    l.style.pointerEvents = 'none';
    l.style.opacity = '0';
    l.style.visibility = 'hidden';
    l.style.display = 'none';
  }

  function pinHeaderAndMain() {
    var header = document.querySelector('header.topbar');
    if (header) {
      header.style.setProperty('margin-left', '0', 'important');
      header.style.setProperty('margin-right', '0', 'important');
      header.style.setProperty('left', '0', 'important');
      header.style.setProperty('right', 'auto', 'important');
      header.style.setProperty('width', '100%', 'important');
      header.style.setProperty('max-width', '100%', 'important');
      header.style.setProperty('transform', 'none', 'important');
      header.style.setProperty('position', 'sticky', 'important');
      header.style.setProperty('top', '0', 'important');
      header.style.setProperty('overflow', 'visible', 'important');
      header.style.setProperty('z-index', '10000', 'important');
    }
    document.documentElement.style.setProperty('overflow-x', 'hidden', 'important');
    document.body.style.setProperty('overflow-x', 'hidden', 'important');
    document.body.style.setProperty('margin-left', '0', 'important');
    document.body.style.setProperty('padding-left', '0', 'important');
    document.body.style.setProperty('transform', 'none', 'important');

    var sb = document.querySelector('aside.sidebar, .sidebar');
    var desktop = window.matchMedia('(min-width: 769px)').matches;
    var w = 0;
    if (desktop && sb) {
      w = Math.round(sb.getBoundingClientRect().width) || 210;
      sb.style.setProperty('position', 'fixed', 'important');
      sb.style.setProperty('left', '0', 'important');
      sb.style.setProperty('top', (header ? Math.ceil(header.getBoundingClientRect().height) : 64) + 'px', 'important');
      sb.style.setProperty('bottom', '0', 'important');
      sb.style.setProperty('z-index', '900', 'important');
    }
    document.querySelectorAll('main.main-container, main').forEach(function (m) {
      m.style.setProperty('margin-left', w ? (w + 'px') : '0', 'important');
      m.style.setProperty('width', 'auto', 'important');
      m.style.setProperty('max-width', 'none', 'important');
      m.style.setProperty('transform', 'none', 'important');
      m.style.setProperty('position', 'relative', 'important');
    });
  }

  function closeAll(except) {
    document.querySelectorAll('header.topbar .custom-dropdown.open').forEach(function (w) {
      if (w !== except) w.classList.remove('open');
    });
  }

  function fillMenu(wrapper) {
    var id = wrapper.getAttribute('data-for');
    var selectEl = id && document.getElementById(id);
    var menu = wrapper.querySelector('.custom-dropdown-menu');
    var label = wrapper.querySelector('.custom-dropdown-label');
    if (!selectEl || !menu) return;
    menu.innerHTML = '';
    Array.prototype.forEach.call(selectEl.options, function (opt) {
      var btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'custom-dropdown-option';
      btn.textContent = opt.textContent;
      btn.addEventListener('click', function (e) {
        e.preventDefault();
        e.stopPropagation();
        if (e.stopImmediatePropagation) e.stopImmediatePropagation();
        selectEl.value = opt.value;
        if (label) label.textContent = opt.textContent;
        selectEl.dispatchEvent(new Event('change', { bubbles: true }));
        wrapper.classList.remove('open');
      });
      menu.appendChild(btn);
    });
  }

  function bindDropdowns() {
    document.querySelectorAll('header.topbar .custom-dropdown').forEach(function (wrapper) {
      if (wrapper.dataset.uiFixBound === '3') return;
      wrapper.dataset.uiFixBound = '3';
      wrapper.style.setProperty('position', 'relative', 'important');
      wrapper.style.setProperty('overflow', 'visible', 'important');
      var trigger = wrapper.querySelector('.custom-dropdown-trigger');
      if (!trigger) return;
      trigger.style.setProperty('pointer-events', 'auto', 'important');
      trigger.style.setProperty('cursor', 'pointer', 'important');
      trigger.addEventListener('click', function (e) {
        e.preventDefault();
        e.stopPropagation();
        if (e.stopImmediatePropagation) e.stopImmediatePropagation();
        hideLoader();
        var open = !wrapper.classList.contains('open');
        closeAll(wrapper);
        if (!open) { wrapper.classList.remove('open'); return; }
        fillMenu(wrapper);
        wrapper.classList.add('open');
      }, true);
    });
  }

  function injectCss() {
    if (document.getElementById('eld-ui-fix-v3')) return;
    var st = document.createElement('style');
    st.id = 'eld-ui-fix-v3';
    st.textContent = [
      '.loader-overlay:not(.active),.loader-overlay.is-hidden,.loader-overlay.hidden{pointer-events:none!important;opacity:0!important;visibility:hidden!important;display:none!important;}',
      'html body header.topbar .custom-dropdown-menu{display:none;position:absolute!important;top:100%!important;left:0!important;z-index:10050!important;background:#fff!important;color:#0f172a!important;min-width:180px!important;max-height:280px!important;overflow:auto!important;border:1px solid #cbd5e1!important;border-radius:8px!important;box-shadow:0 8px 24px rgba(0,0,0,.18)!important;}',
      'html body header.topbar .custom-dropdown.open .custom-dropdown-menu{display:block!important;}',
      'html body header.topbar .custom-dropdown-option{display:block!important;width:100%!important;text-align:left!important;padding:8px 12px!important;border:0!important;background:#fff!important;cursor:pointer!important;color:#0f172a!important;}',
      'html body header.topbar .custom-dropdown-option:hover{background:#eef2ff!important;}'
    ].join('');
    document.head.appendChild(st);
  }

  document.addEventListener('click', function (e) {
    if (!e.target.closest || !e.target.closest('header.topbar .custom-dropdown')) closeAll(null);
  });

  function tick() { injectCss(); pinHeaderAndMain(); bindDropdowns(); hideLoader(); }
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', tick);
  else tick();
  window.addEventListener('load', tick);
  window.addEventListener('resize', pinHeaderAndMain);
  setTimeout(tick, 200);
  setTimeout(tick, 800);
  setTimeout(tick, 2000);
  if (window.MutationObserver) {
    try {
      new MutationObserver(function () { pinHeaderAndMain(); bindDropdowns(); }).observe(document.body, { childList: true, subtree: true, attributes: true, attributeFilter: ['class'] });
    } catch (e) {}
  }
})();
