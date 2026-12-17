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
// Brave pregledač: obavezno upozorenje preko celog ekrana (i na loginu, pre prijave).
// Brave Shields može da blokira prijavu, čuvanje podataka i deo skripti.
// navigator.brave postoji samo u Brave-u, pa se prepoznaje odmah (bez čekanja).
// ----------------------------------------------------------------------------
(function () {
    const isBraveSync = Boolean(navigator.brave);
    // Stranica za prijavu čita ovo pre preusmeravanja već prijavljenog korisnika
    window.__eldnevnikBraveBlocked = isBraveSync;

    function browserLabel() {
        const m = (navigator.userAgent || '').match(/Chrome\/([\d.]+)/);
        return m ? `Brave (Chrome ${m[1]})` : 'Brave';
    }

    function buildWarning() {
        const wrap = document.createElement('div');
        wrap.id = 'brave-warning';
        wrap.setAttribute('role', 'alertdialog');
        wrap.setAttribute('aria-modal', 'true');
        wrap.setAttribute('aria-labelledby', 'brave-warning-title');
        wrap.style.cssText = 'position:fixed;top:0;left:0;right:0;bottom:0;z-index:2147483647;overflow:auto;box-sizing:border-box;' +
            'display:flex;align-items:center;justify-content:center;padding:20px;' +
            'background:radial-gradient(1200px 600px at 20% 0%,#1b4fb8 0%,#0d348f 45%,#09193d 100%);' +
            'font-family:"Segoe UI",Inter,Arial,Helvetica,sans-serif;';

        const btn = 'display:inline-block;padding:10px 18px;border-radius:999px;background:#eef3fb;color:#0d348f;' +
            'font-weight:600;font-size:15px;text-decoration:none;border:1px solid #cfdcf3;';

        wrap.innerHTML =
            '<div style="width:100%;max-width:520px;background:#ffffff;border-radius:16px;padding:34px 30px 30px;' +
                'box-shadow:0 24px 70px rgba(0,0,0,.45);text-align:center;color:#1e293b;box-sizing:border-box;">' +
              '<div style="width:68px;height:68px;margin:0 auto 18px;border-radius:50%;background:#fff4e5;display:flex;align-items:center;justify-content:center;">' +
                '<svg viewBox="0 0 24 24" width="34" height="34" fill="none" stroke="#e8890c" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">' +
                  '<path d="M12 3 4 6v6c0 4.4 3.1 7.7 8 9 4.9-1.3 8-4.6 8-9V6l-8-3Z"/><path d="M12 8v5M12 16h.01"/></svg>' +
              '</div>' +
              '<h2 id="brave-warning-title" style="margin:0 0 12px;font-size:24px;font-weight:700;color:#0d2a6b;">Овај прегледач није подржан</h2>' +
              '<p style="margin:0 0 10px;font-size:16px;line-height:1.6;color:#475569;">Приступате преко прегледача <strong style="color:#1e293b;">' + browserLabel() + '</strong>. ' +
                'Његова заштита приватности (Brave Shields) ремети рад елДневника — пријава, чување оцена и учитавање страница не раде поуздано.</p>' +
              '<p style="margin:0 0 22px;font-size:16px;line-height:1.6;color:#475569;">Отворите елДневник у неком од препоручених прегледача:</p>' +
              '<div style="display:flex;flex-wrap:wrap;gap:10px;justify-content:center;">' +
                `<a href="https://www.google.com/chrome/" target="_blank" rel="noopener" style="${btn}">Chrome</a>` +
                `<a href="https://www.mozilla.org/firefox/new/" target="_blank" rel="noopener" style="${btn}">Firefox</a>` +
                `<a href="https://www.opera.com/download" target="_blank" rel="noopener" style="${btn}">Opera</a>` +
                `<a href="https://www.microsoft.com/edge" target="_blank" rel="noopener" style="${btn}">Edge</a>` +
              '</div>' +
            '</div>';
        return wrap;
    }

    function showBraveWarning() {
        if (document.getElementById('brave-warning')) return;
        const el = buildWarning();
        document.body.appendChild(el);
        document.documentElement.style.overflow = 'hidden';

        // Ne može da se ukloni: ako se obriše iz stranice, odmah se vraća
        new MutationObserver(() => {
            if (!document.getElementById('brave-warning')) document.body.appendChild(el);
        }).observe(document.body, { childList: true });
    }

    function run() {
        if (isBraveSync) showBraveWarning();
    }

    if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', run);
    else run();
})();
