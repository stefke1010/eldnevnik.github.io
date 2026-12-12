(function () {
    const SUPERSCRIPT_DIGITS = {
        '0': '⁰',
        '1': '¹',
        '2': '²',
        '3': '³',
        '4': '⁴',
        '5': '⁵',
        '6': '⁶',
        '7': '⁷',
        '8': '⁸',
        '9': '⁹'
    };

    function formatClassName(rawName) {
        const value = String(rawName || '').trim();
        if (!value) return '';

        // Претвара нпр. "VI-3" или "VI - 3" у "VI³"
        return value.replace(/\s*-\s*(\d+)$/, (_, digits) =>
            digits
                .split('')
                .map(d => SUPERSCRIPT_DIGITS[d] || d)
                .join('')
        );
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

    // Аутоматско форматирање #class опција и означених елемената кад се промени DOM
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

    // Прикажи loading ring чим се кликне на било који навигациони линк
    document.addEventListener('click', (e) => {
        const link = e.target.closest('a[href]');
        if (!link) return;
        const href = link.getAttribute('href');
        if (!href || href.startsWith('#') || href.startsWith('javascript:')) return;
        if (link.target === '_blank' || e.ctrlKey || e.metaKey || e.shiftKey || e.altKey) return;

        showPageLoader();
    });

    // Сакриј loading ring када се страница учита или врати из кеша прегледача
    window.addEventListener('load', hidePageLoader);
    window.addEventListener('pageshow', (e) => {
        if (e.persisted) hidePageLoader();
    });

    document.addEventListener('DOMContentLoaded', () => {
        applyClassFormatting(document);

        // Прати динамички убачене опције у #class (кад стигну из API-ја)
        const classSelect = document.getElementById('class');
        if (classSelect && window.MutationObserver) {
            const observer = new MutationObserver(() => applyClassFormatting(document));
            observer.observe(classSelect, { childList: true, subtree: true });
        }
    });
})();