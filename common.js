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
        loader.classList.add('active');
        loader.classList.remove('is-hidden', 'hidden');
        loader.style.display = 'flex';
        loader.style.pointerEvents = 'all';
        loader.style.opacity = '';
        loader.style.visibility = '';
    }

    function hidePageLoader() {
        const loader = getLoader();
        if (!loader) return;
        loader.classList.remove('active');
        loader.classList.add('is-hidden', 'hidden');
        // Sakriveni loader nikad ne sme da hvata klikove (dropdown-ovi u headeru)
        loader.style.pointerEvents = 'none';
        loader.style.opacity = '0';
        loader.style.visibility = 'hidden';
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
// Provera pretraživača: upozorenje ispod headera (samo posle prijave, na stranicama
// sa headerom). Podržani: Chrome, Edge (novi, Chromium), Brave, Opera - samo novije verzije.
// NAPOMENA: user-agent se može lažirati, pa je ovo upozorenje za korisnika, a ne zaštita.
// Zaštita je na serveru (sesije, prava, rate limit).
// ----------------------------------------------------------------------------
(function () {
    // Minimalne glavne verzije (menjaj po potrebi)
    const MIN = { Chrome: 140, Edge: 140, Brave: 140, Opera: 122 };

    async function detect() {
        const ua = navigator.userAgent || '';
        let m;
        // Stari (EdgeHTML) Edge ima "Edge/18", novi Chromium Edge "Edg/", "EdgA/", "EdgiOS/"
        if ((m = ua.match(/\bEdge\/(\d+)/))) return { name: 'Edge (стари)', version: +m[1], supported: false };
        if ((m = ua.match(/\b(?:Edg|EdgA|EdgiOS)\/(\d+)/))) return build('Edge', +m[1]);
        if ((m = ua.match(/\bOPR\/(\d+)/))) return build('Opera', +m[1]);
        if (/SamsungBrowser|UCBrowser|YaBrowser|Vivaldi|Whale|Puffin|Firefox|FxiOS|MiuiBrowser|HeadlessChrome/i.test(ua)) {
            return { name: 'Непознат прегледач', version: 0, supported: false };
        }
        if ((m = ua.match(/\b(?:Chrome|CriOS)\/(\d+)/))) {
            let brave = false;
            try { brave = Boolean(navigator.brave && (await navigator.brave.isBrave())); } catch (_) {}
            return build(brave ? 'Brave' : 'Chrome', +m[1]);
        }
        return { name: 'Непознат прегледач', version: 0, supported: false };
    }

    function build(name, version) {
        return { name, version, supported: version >= MIN[name] };
    }

    function buildWarning(info) {
        const wrap = document.createElement('div');
        wrap.id = 'browser-warning';
        wrap.setAttribute('role', 'alert');
        // Siva pozadina preko cele širine, isto kao na traženom izgledu
        wrap.style.cssText = 'width:100%;box-sizing:border-box;padding:24px 16px;background:#f5f5f5;' +
            'font-family:"Segoe UI",Inter,Arial,Helvetica,sans-serif;position:relative;z-index:50;';
        const link = 'color:#8a1538;font-weight:700;text-decoration:underline;';
        const label = info.version ? info.name + ' ' + info.version : info.name;
        wrap.innerHTML =
            '<div style="max-width:760px;margin:0 auto;background:#fdf1ec;border:1px solid #f4c7b4;' +
                'border-radius:10px;padding:22px 24px;box-sizing:border-box;color:#c0392b;display:flex;gap:16px;align-items:flex-start;">' +
              '<div style="flex:0 0 40px;width:40px;height:40px;border-radius:50%;background:#fbd8c9;display:flex;align-items:center;justify-content:center;">' +
                '<svg viewBox="0 0 24 24" width="24" height="24" fill="none" stroke="#e0533d" stroke-width="2" aria-hidden="true">' +
                  '<path d="M12 3 1 21h22L12 3Z" stroke-linejoin="round"/>' +
                  '<path d="M12 9.5v5" stroke-linecap="round"/><circle cx="12" cy="17.2" r="0.9" fill="#e0533d" stroke="none"/>' +
                '</svg>' +
              '</div>' +
              '<div style="min-width:0;overflow-wrap:anywhere;">' +
                '<h2 style="margin:0 0 10px;font-size:22px;font-weight:700;">Важно упозорење</h2>' +
                '<p style="margin:0 0 6px;font-size:17px;line-height:1.5;">Ваш интернет претраживач <strong></strong> није подржан. Уколико наставите са коришћењем тренутног претраживача, не можемо да гарантујемо исправно функционисање система.</p>' +
                '<p style="margin:0;font-size:17px;line-height:1.5;">Како бисте наставили са радом без проблема, молимо вас да инсталирате последњу верзију неких од подржаних бесплатних претраживача: ' +
                  `<a href="https://www.google.com/chrome/" target="_blank" rel="noopener noreferrer" style="${link}">Chrome</a>, ` +
                  `<a href="https://www.microsoft.com/edge" target="_blank" rel="noopener noreferrer" style="${link}">Edge</a>, ` +
                  `<a href="https://brave.com/download/" target="_blank" rel="noopener noreferrer" style="${link}">Brave</a>, ` +
                  `<a href="https://www.opera.com/download" target="_blank" rel="noopener noreferrer" style="${link}">Opera</a>.</p>` +
              '</div>' +
            '</div>';
        wrap.querySelector('strong').textContent = '(' + label + ')';
        return wrap;
    }

    async function show() {
        const header = document.querySelector('header.topbar');
        // Samo posle prijave (stranice sa headerom); na loginu se ne prikazuje
        if (!header || document.getElementById('browser-warning')) return;
        const info = await detect();
        if (info.supported) return;
        const el = buildWarning(info);
        header.insertAdjacentElement('afterend', el);

        // Ne može da se ukloni: ako se obriše iz stranice, odmah se vraća
        new MutationObserver(() => {
            if (!document.getElementById('browser-warning') && header.isConnected) header.insertAdjacentElement('afterend', el);
        }).observe(document.body, { childList: true, subtree: true });
    }

    if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', show);
    else show();
})();
