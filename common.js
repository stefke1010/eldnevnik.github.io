(function () {
    const SUBSCRIPT_DIGITS = {
        '0': '₀', '1': '₁', '2': '₂', '3': '₃', '4': '₄',
        '5': '₅', '6': '₆', '7': '₇', '8': '₈', '9': '₉'
    };
    const SUPERSCRIPT_TO_NORMAL = {
        '⁰': '0', '¹': '1', '²': '2', '³': '3', '⁴': '4',
        '⁵': '5', '⁶': '6', '⁷': '7', '⁸': '8', '⁹': '9'
    };

    function toSubscriptDigits(digits) {
        return String(digits).split('').map(d => SUBSCRIPT_DIGITS[d] || d).join('');
    }

    function formatClassName(rawName) {
        let value = String(rawName || '').trim();
        if (!value) return '';

        // Pretvori superskript cifre u obične pa u subscript (VI³ -> VI₃)
        value = value.replace(/[⁰¹²³⁴⁵⁶⁷⁸⁹]/g, ch => SUPERSCRIPT_TO_NORMAL[ch] || ch);

        // "VI-3" ili "VI - 3" -> "VI₃"
        value = value.replace(/\s*-\s*(\d+)$/, (_, digits) => toSubscriptDigits(digits));

        // "VI 3" na kraju (bez crtice) -> "VI₃" samo ako je rimski razred + cifra
        value = value.replace(/([IVXivx]+)\s+(\d+)$/, (_, roman, digits) => roman + toSubscriptDigits(digits));

        // Već postojeći obični oblik "VI3" (bez separatora)
        value = value.replace(/([IVXivx]+)(\d+)$/, (_, roman, digits) => roman + toSubscriptDigits(digits));

        return value;
    }

    window.formatClassName = formatClassName;

    function getLoader() {
        return document.getElementById('page-loader');
    }

    function showPageLoader() {
        const loader = getLoader();
        if (!loader) return;
        loader.style.display = 'flex';
        loader.classList.remove('is-hidden', 'hidden');
    }

    function hidePageLoader() {
        const loader = getLoader();
        if (!loader) return;
        loader.classList.add('is-hidden', 'hidden');
        setTimeout(() => {
            if (loader.classList.contains('is-hidden')) {
                loader.style.display = 'none';
            }
        }, 230);
    }

    window.elDnevnikLoader = {
        show: showPageLoader,
        hide: hidePageLoader
    };

    function applyClassFormatting(root = document) {
        const classSelect = root.getElementById ? root.getElementById('class') : document.getElementById('class');
        if (classSelect) {
            Array.from(classSelect.options).forEach(opt => {
                if (opt.value && opt.textContent) {
                    const formatted = formatClassName(opt.textContent);
                    if (opt.textContent !== formatted) {
                        opt.textContent = formatted;
                    }
                }
            });
        }

        root.querySelectorAll?.('[data-class-name], .class-name-fmt').forEach(el => {
            const formatted = formatClassName(el.textContent);
            if (el.textContent !== formatted) {
                el.textContent = formatted;
            }
        });
    }

    document.addEventListener('click', (e) => {
        const link = e.target.closest('a[href]');
        if (!link) return;
        const href = link.getAttribute('href');
        if (!href || href.startsWith('#') || href.startsWith('javascript:')) return;
        if (link.target === '_blank' || e.ctrlKey || e.metaKey || e.shiftKey || e.altKey) return;
        showPageLoader();
    });

    window.addEventListener('load', hidePageLoader);
    window.addEventListener('pageshow', (e) => {
        if (e.persisted) hidePageLoader();
    });

    document.addEventListener('DOMContentLoaded', () => {
        applyClassFormatting(document);
        const classSelect = document.getElementById('class');
        if (classSelect && window.MutationObserver) {
            const observer = new MutationObserver(() => applyClassFormatting(document));
            observer.observe(classSelect, { childList: true, subtree: true });
        }
    });
})();

// ----------------------------------------------------------------------------
// Brave pregledač: obavezno upozorenje ispod headera (posle prijave), bez zatvaranja.
// navigator.brave postoji samo u Brave-u.
// ----------------------------------------------------------------------------
(function () {
    const isBrave = Boolean(navigator.brave);

    function browserLabel() {
        const m = (navigator.userAgent || '').match(/Chrome\/([\d.]+)/);
        return m ? `Brave (Chrome ${m[1]})` : 'Brave';
    }

    function buildWarning() {
        const wrap = document.createElement('div');
        wrap.id = 'brave-warning';
        wrap.setAttribute('role', 'alert');
        wrap.style.cssText = 'position:fixed;left:0;right:0;bottom:0;z-index:100000;overflow:auto;box-sizing:border-box;' +
            'padding:20px 14px;background:#f7f4f2;font-family:"Segoe UI",Inter,Arial,Helvetica,sans-serif;';

        const link = 'color:#8a1538;font-weight:700;text-decoration:underline;';
        wrap.innerHTML =
            '<div style="max-width:720px;margin:0 auto;background:#fff1ec;border:1px solid #f3b8a5;border-left:6px solid #e0533d;' +
                'border-radius:8px;padding:20px 22px;box-sizing:border-box;color:#b3261e;display:flex;gap:16px;align-items:flex-start;">' +
              '<div style="flex:0 0 40px;width:40px;height:40px;border-radius:50%;background:#e0533d;display:flex;align-items:center;justify-content:center;">' +
                '<svg viewBox="0 0 24 24" width="22" height="22" fill="#fff" aria-hidden="true"><path d="M11 6h2v8h-2V6Zm0 10h2v2h-2v-2Z"/></svg>' +
              '</div>' +
              '<div>' +
                '<h2 style="margin:0 0 6px;font-size:20px;font-weight:600;">Важно упозорење</h2>' +
                '<p style="margin:0;font-size:16px;line-height:1.55;"><strong>' + browserLabel() + '</strong> није званично подржан, па неке функције (нпр. пријава преко Google налога) можда неће радити. ' +
                  'Препоручујемо ' +
                  `<a href="https://www.google.com/chrome/" target="_blank" rel="noopener" style="${link}">Chrome</a>, ` +
                  `<a href="https://www.mozilla.org/firefox/new/" target="_blank" rel="noopener" style="${link}">Firefox</a>, ` +
                  `<a href="https://www.opera.com/download" target="_blank" rel="noopener" style="${link}">Opera</a> или ` +
                  `<a href="https://www.microsoft.com/edge" target="_blank" rel="noopener" style="${link}">Edge</a>.</p>` +
              '</div>' +
            '</div>';
        return wrap;
    }

    function placeBelowHeader(el) {
        const header = document.querySelector('header.topbar');
        el.style.top = (header ? Math.max(0, Math.round(header.getBoundingClientRect().bottom)) : 0) + 'px';
    }

    function show() {
        // Samo na stranicama sa headerom (posle prijave); na loginu se ne prikazuje
        if (!isBrave || !document.querySelector('header.topbar') || document.getElementById('brave-warning')) return;
        const el = buildWarning();
        placeBelowHeader(el);
        document.body.appendChild(el);
        document.documentElement.style.overflow = 'hidden';
        window.addEventListener('resize', () => placeBelowHeader(el));

        // Ne može da se ukloni: ako se obriše iz stranice, odmah se vraća
        new MutationObserver(() => {
            if (!document.getElementById('brave-warning')) document.body.appendChild(el);
        }).observe(document.body, { childList: true });
    }

    if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', show);
    else show();
})();
