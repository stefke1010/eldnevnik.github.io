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
// Brave pregledač: obavezno upozorenje (kartica ispod headera), bez mogućnosti zatvaranja.
// Brave Shields može da blokira prijavu preko Google naloga, čuvanje podataka i deo skripti.
// ----------------------------------------------------------------------------
(function () {
    async function isBrave() {
        try {
            return Boolean(navigator.brave && (await navigator.brave.isBrave()));
        } catch (_) {
            return false;
        }
    }

    function browserLabel() {
        const m = (navigator.userAgent || '').match(/Chrome\/([\d.]+)/);
        return m ? `Brave (Chrome ${m[1]})` : 'Brave';
    }

    function buildWarning() {
        const header = document.querySelector('header.topbar');
        const top = header ? Math.max(0, Math.round(header.getBoundingClientRect().bottom)) : 0;

        const wrap = document.createElement('div');
        wrap.id = 'brave-warning';
        wrap.setAttribute('role', 'alert');
        wrap.style.cssText = `position:fixed;left:0;right:0;bottom:0;top:${top}px;z-index:100000;background:#fafafa;overflow:auto;padding:18px 14px;box-sizing:border-box;font-family:Inter,"Segoe UI",Arial,Helvetica,sans-serif;`;

        const link = 'color:#7a1030;font-weight:700;text-decoration:underline;';
        wrap.innerHTML =
            '<div style="max-width:760px;margin:0 auto;background:#fdf1ec;border:3px solid #f5c0ae;border-radius:10px;padding:22px 22px 24px;color:#d32f2f;box-sizing:border-box;">' +
              '<div style="display:flex;align-items:center;gap:16px;margin-bottom:14px;">' +
                '<div style="flex:0 0 52px;width:52px;height:52px;border-radius:50%;background:#fbbcaa;display:flex;align-items:center;justify-content:center;">' +
                  '<svg viewBox="0 0 24 24" width="28" height="28" fill="#d32f2f" aria-hidden="true"><path d="M12 2 1 21h22L12 2Zm1 15h-2v-2h2v2Zm0-4h-2V9h2v4Z"/></svg>' +
                '</div>' +
                '<h2 style="margin:0;font-size:24px;font-weight:600;">Важно упозорење</h2>' +
              '</div>' +
              '<p style="margin:0 0 12px;font-size:18px;line-height:1.55;">Користите интернет прегледач <strong>' + browserLabel() + '</strong> који елДневник не подржава. Његова заштита приватности (Brave Shields) блокира делове система, па пријава, чување података и учитавање страница не раде поуздано.</p>' +
              '<p style="margin:0;font-size:18px;line-height:1.55;">Да бисте наставили са радом без проблема, отворите елДневник у једном од подржаних бесплатних прегледача: ' +
                `<a href="https://www.google.com/chrome/" target="_blank" rel="noopener" style="${link}">Chrome</a>, ` +
                `<a href="https://www.mozilla.org/firefox/new/" target="_blank" rel="noopener" style="${link}">Firefox</a>, ` +
                `<a href="https://www.opera.com/download" target="_blank" rel="noopener" style="${link}">Opera</a>, ` +
                `<a href="https://www.microsoft.com/edge" target="_blank" rel="noopener" style="${link}">Edge</a>.</p>` +
            '</div>';
        return wrap;
    }

    function showBraveWarning() {
        if (document.getElementById('brave-warning')) return;
        const el = buildWarning();
        document.body.appendChild(el);
        document.documentElement.style.overflow = 'hidden';

        // Upozorenje se ne može ukloniti: ako ga neko obriše iz stranice, odmah se vraća
        new MutationObserver(() => {
            if (!document.getElementById('brave-warning')) document.body.appendChild(el);
        }).observe(document.body, { childList: true });
    }

    async function checkBrave() {
        if (await isBrave()) showBraveWarning();
    }

    if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', checkBrave);
    else checkBrave();
})();
