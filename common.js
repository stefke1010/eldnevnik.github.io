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
// Upozorenje za Brave pregledač (njegova zaštita privatnosti — Shields — može da
// blokira prijavu preko Google naloga, čuvanje u pregledaču i deo skripti).
// Prikazuje se jednom po sesiji i može da se zatvori.
// ----------------------------------------------------------------------------
(function () {
    async function isBrave() {
        try {
            return Boolean(navigator.brave && (await navigator.brave.isBrave()));
        } catch (_) {
            return false;
        }
    }

    function showBraveWarning() {
        try { if (sessionStorage.getItem('eldnevnik_brave_warning_ok') === '1') return; } catch (_) {}
        if (document.getElementById('brave-warning')) return;

        const overlay = document.createElement('div');
        overlay.id = 'brave-warning';
        overlay.setAttribute('role', 'alertdialog');
        overlay.setAttribute('aria-labelledby', 'brave-warning-title');
        overlay.style.cssText = 'position:fixed;inset:0;z-index:100000;background:rgba(15,23,42,.55);display:flex;align-items:center;justify-content:center;padding:16px;font-family:Arial,Helvetica,sans-serif;';
        overlay.innerHTML =
            '<div style="max-width:520px;width:100%;background:#fdf1ec;border:2px solid #f5b9a6;border-radius:10px;padding:22px 22px 18px;color:#c62d2d;box-shadow:0 12px 40px rgba(0,0,0,.35);">' +
              '<div style="display:flex;align-items:center;gap:14px;margin-bottom:12px;">' +
                '<div style="flex:0 0 44px;width:44px;height:44px;border-radius:50%;background:#fbb9a6;display:flex;align-items:center;justify-content:center;">' +
                  '<svg viewBox="0 0 24 24" width="24" height="24" fill="#d32f2f" aria-hidden="true"><path d="M12 2 1 21h22L12 2Zm1 15h-2v-2h2v2Zm0-4h-2V9h2v4Z"/></svg>' +
                '</div>' +
                '<h2 id="brave-warning-title" style="margin:0;font-size:20px;font-weight:600;">Важно обавештење</h2>' +
              '</div>' +
              '<p style="margin:0 0 10px;font-size:15px;line-height:1.5;">Приступате преко прегледача <strong>Brave</strong>. Његова заштита приватности (Brave Shields) може да блокира делове елДневника, па пријава преко Google налога, чување података и учитавање појединих страница можда неће радити како треба.</p>' +
              '<p style="margin:0 0 14px;font-size:15px;line-height:1.5;">За најпоузданији рад препоручујемо најновију верзију прегледача <strong>Chrome</strong>, <strong>Firefox</strong>, <strong>Opera</strong> или <strong>Edge</strong>. Ако ипак остајете у Brave-у, искључите Shields за ову страницу (икона лава у адресној траци).</p>' +
              '<div style="text-align:right;"><button type="button" id="brave-warning-ok" style="background:#c62d2d;color:#fff;border:0;border-radius:6px;padding:9px 18px;font-size:14px;font-weight:600;cursor:pointer;">Разумем, настави</button></div>' +
            '</div>';
        document.body.appendChild(overlay);

        const close = () => {
            try { sessionStorage.setItem('eldnevnik_brave_warning_ok', '1'); } catch (_) {}
            overlay.remove();
        };
        overlay.querySelector('#brave-warning-ok').addEventListener('click', close);
        document.addEventListener('keydown', function onKey(e) {
            if (e.key === 'Escape') { close(); document.removeEventListener('keydown', onKey); }
        });
    }

    async function checkBrave() {
        if (await isBrave()) showBraveWarning();
    }

    if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', checkBrave);
    else checkBrave();
})();
