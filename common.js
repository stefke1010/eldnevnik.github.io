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
