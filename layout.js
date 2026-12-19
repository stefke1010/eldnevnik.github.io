/*
 * elDnevnik — zajednički "layout" za sve stranice (osim /login).
 * Brine o: proveri prijave, popunjavanju headera (ime, uloga, avatar), padajućem meniju profila,
 * odjavi, mobilnom prekidaču filtera i filterima Škola / Година / Одељење / Предмет.
 *
 * Stranice koriste:
 *   window.waitForFiltersReady()   -> Promise koji se završi kad su filteri spremni
 *   window.getSelectedClassId()    -> izabrano odeljenje
 *   window.getSelectedFilters()    -> { schoolId, yearId, classId, subjectId }
 *   window.fetchStudentsList()     -> učenici izabranog odeljenja (sa poljem fullName)
 *   događaji na document-u:        "eldnevnik:filtersReady" i "eldnevnik:filtersChanged"
 */
(function () {
    'use strict';

    const FILTER_KEY_PREFIX = 'eldnevnik_selected_filters_v1';
    const PREFS_KEY_PREFIX = 'eldnevnik_profile_prefs_v1';

    const $ = (id) => document.getElementById(id);
    const schoolSelect = () => $('school');
    const yearSelect = () => $('year');
    const classSelect = () => $('class');
    const subjectSelect = () => $('subject');

    let overviewData = { schools: [], school_years: [], classes: [], subjects: [], permissions: [] };
    let currentUser = null;
    let resolveReady;
    const readyPromise = new Promise((resolve) => { resolveReady = resolve; });

    // ------------------------------------------------------------------------
    // Pomoćne funkcije
    // ------------------------------------------------------------------------
    function escapeHtml(str) {
        return String(str ?? '')
            .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
            .replace(/"/g, '&quot;').replace(/'/g, '&#39;');
    }

    function cssUrl(url) {
        return `url("${String(url).replace(/["\\\n\r]/g, (c) => encodeURIComponent(c))}")`;
    }

    function userKey(prefix) {
        return currentUser?.id ? `${prefix}_${currentUser.id}` : prefix;
    }

    function getPrefs() {
        try { return JSON.parse(localStorage.getItem(userKey(PREFS_KEY_PREFIX)) || '{}') || {}; } catch (_) { return {}; }
    }

    function savePrefs(prefs) {
        try { localStorage.setItem(userKey(PREFS_KEY_PREFIX), JSON.stringify(prefs || {})); } catch (_) {}
    }

    function formatNameByOrder(fullName, order = 'first_last') {
        const parts = String(fullName || '').trim().split(/\s+/).filter(Boolean);
        if (parts.length < 2) return parts.join(' ');
        return order === 'last_first' ? `${parts.slice(1).join(' ')} ${parts[0]}` : parts.join(' ');
    }

    /** "Стефан Михајловић" -> "С. Михајловић" */
    function formatShortName(fullName) {
        const parts = String(fullName || '').trim().split(/\s+/).filter(Boolean);
        if (!parts.length) return '';
        if (parts.length === 1) return parts[0];
        const first = parts[0];
        const last = parts[parts.length - 1];
        const initial = first.charAt(0).toUpperCase();
        return `${initial}. ${last}`;
    }

    function getInitials(name) {
        return String(name || '').trim().split(/\s+/).filter(Boolean).slice(0, 2)
            .map((p) => p[0].toUpperCase()).join('') || 'ЕД';
    }

    // Podrazumevana profilna slika po polu (nepoznat pol -> bez slike)
    function defaultAvatar(gender) {
        const g = String(gender || '').trim().toLowerCase()
            .normalize('NFD').replace(/[\\u0300-\\u036f]/g, '');
        if (['female', 'f', 'z', 'zensko', 'zenski', 'женско', 'женски'].includes(g) ||
            g.includes('жен') || g.includes('zens')) return '/2.jpeg';
        if (['male', 'm', 'musko', 'muski', 'мушки', 'мушко'].includes(g) ||
            g.includes('муш') || g.includes('mus')) return '/1.jpg';
        return '';
    }

    function setAvatar(el, url, initials) {
        if (!el) return;
        const fallback = () => {
            el.style.backgroundImage = '';
            el.textContent = initials;
        };
        if (!url) { fallback(); return; }
        const probe = new Image();
        probe.onload = () => {
            el.style.backgroundImage = cssUrl(url);
            el.textContent = '';
        };
        probe.onerror = () => {
            const genderFallback = defaultAvatar(currentUser?.gender);
            if (genderFallback && genderFallback !== url) {
                const backup = new Image();
                backup.onload = () => { el.style.backgroundImage = cssUrl(genderFallback); el.textContent = ''; };
                backup.onerror = fallback;
                backup.src = genderFallback;
            } else fallback();
        };
        probe.src = url;
    }

    // ------------------------------------------------------------------------
    // Header
    // ------------------------------------------------------------------------
    function renderHeaderUser() {
        const user = ELDNEVNIK_API.getSession().user;
        if (!user) return;
        currentUser = user;

        const prefs = getPrefs();
        const displayName = formatNameByOrder(user.full_name || user.username || 'Корисник', prefs.selfNameOrder || 'first_last') || 'Корисник';
        const role = user.role || 'НАСТАВНИК';
        const roleLabel = role.charAt(0) + role.slice(1).toLowerCase();

        if ($('user-role')) $('user-role').textContent = role;
        if ($('user-fullname')) $('user-fullname').textContent = displayName;
        if ($('dropdown-fullname')) $('dropdown-fullname').textContent = displayName;
        if ($('dropdown-role')) $('dropdown-role').textContent = roleLabel;

        const initials = getInitials(displayName);
        const avatar = prefs.avatarUrl || user.avatar_url || defaultAvatar(user.gender);
        setAvatar($('profile-trigger'), avatar, initials);
        setAvatar($('dropdown-avatar'), avatar, initials);
    }

    function setupHeaderInteractions() {
        const trigger = $('profile-trigger');
        const menu = $('profile-menu');
        const closeMenu = () => { menu?.classList.remove('open', 'active'); };

        trigger?.addEventListener('click', (e) => {
            e.stopPropagation();
            const willOpen = !menu.classList.contains('active');
            closeMenu();
            if (willOpen) menu.classList.add('open', 'active');
        });
        menu?.addEventListener('click', (e) => e.stopPropagation());
        document.addEventListener('click', () => {
            closeMenu();
            closeAllDropdowns();
        });
        document.addEventListener('keydown', (e) => {
            if (e.key === 'Escape') { closeMenu(); closeAllDropdowns(); }
        });

        document.querySelectorAll('.logout').forEach((el) => {
            el.addEventListener('click', (e) => {
                e.preventDefault();
                ELDNEVNIK_API.logout('/login');
            });
        });

        $('mobile-filters-toggle')?.addEventListener('click', function () {
            const panel = $('filters-panel');
            const isOpen = panel?.classList.toggle('open');
            this.classList.toggle('open', Boolean(isOpen));
            this.setAttribute('aria-expanded', String(Boolean(isOpen)));
        });
    }

    // ------------------------------------------------------------------------
    // Custom dropdown-ovi (nad skrivenim <select> elementima)
    // ------------------------------------------------------------------------
    function closeAllDropdowns() {
        document.querySelectorAll('.custom-dropdown.open').forEach((d) => d.classList.remove('open'));
    }

    // Mobilni header: dugme prikazuje izabranu školu/godinu (gore) i odeljenje · predmet (dole)
    function updateMobileContext() {
        const btn = $('mobile-filters-toggle');
        if (!btn) return;
        const txt = (id) => {
            const el = $(id);
            const o = el && el.options[el.selectedIndex];
            return o && o.value ? o.textContent.trim() : '';
        };
        const school = txt('school');
        const year = txt('year');
        const shortYear = year.replace(/^\d{2}(\d{2})\/\d{2}(\d{2})$/, '$1/$2');
        const top = school ? (shortYear && shortYear !== year ? `${school} (${shortYear})` : school) : 'Избор података';
        const main = [txt('class'), txt('subject')].filter(Boolean).join(' · ') || 'Одабери...';
        btn.innerHTML = `<span class="mobile-ctx-top">${escapeHtml(top)}</span><span class="mobile-ctx-main">${escapeHtml(main)}</span>`;
    }

    function syncCustomDropdown(selectEl) {
        if (!selectEl) return;
        updateMobileContext();
        const wrapper = document.querySelector(`.custom-dropdown[data-for="${selectEl.id}"]`);
        if (!wrapper) return;
        const labelEl = wrapper.querySelector('.custom-dropdown-label');
        const menuEl = wrapper.querySelector('.custom-dropdown-menu');
        const selectedOpt = selectEl.options[selectEl.selectedIndex];
        if (labelEl) labelEl.textContent = selectedOpt ? selectedOpt.textContent : 'Одаберите';
        if (!menuEl) return;

        menuEl.innerHTML = Array.from(selectEl.options).map((opt) =>
            `<div class="custom-dropdown-option ${opt.value === selectEl.value ? 'selected' : ''}" data-value="${escapeHtml(opt.value)}">${escapeHtml(opt.textContent)}</div>`
        ).join('');

        menuEl.querySelectorAll('.custom-dropdown-option').forEach((item) => {
            item.addEventListener('click', (e) => {
                e.stopPropagation();
                selectEl.value = item.dataset.value;
                wrapper.classList.remove('open');
                syncCustomDropdown(selectEl);
                selectEl.dispatchEvent(new Event('change'));
            });
        });
    }

    function showDropdownLoading(wrapper) {
        const menuEl = wrapper?.querySelector('.custom-dropdown-menu');
        if (!menuEl) return;
        menuEl.innerHTML = '<div class="custom-dropdown-loading"><span class="dd-spin" aria-hidden="true"></span><span>Учитавање...</span></div>';
    }

    function setupCustomDropdowns() {
        document.querySelectorAll('.custom-dropdown').forEach((wrapper) => {
            const trigger = wrapper.querySelector('.custom-dropdown-trigger');
            trigger?.addEventListener('click', (e) => {
                e.stopPropagation();
                const willOpen = !wrapper.classList.contains('open');
                closeAllDropdowns();
                $('profile-menu')?.classList.remove('open', 'active');
                if (!willOpen) return;

                wrapper.classList.add('open');

                // Ako filteri još nisu spremni, prikaži loading ring pa osveži meni kad stignu podaci
                const selectId = wrapper.getAttribute('data-for');
                const selectEl = selectId ? $(selectId) : null;
                if (!selectEl) return;

                if (wrapper.dataset.loading === '1' || !filtersReady) {
                    showDropdownLoading(wrapper);
                    readyPromise.then(() => {
                        if (!wrapper.classList.contains('open')) return;
                        syncCustomDropdown(selectEl);
                    });
                    return;
                }

                // Ako select još nema stvarne opcije (samo placeholder), prikaži ring kratko pa sync
                if (selectEl.options.length <= 1) {
                    showDropdownLoading(wrapper);
                    // mali delay da se ring vidi i dok se cascade učita
                    setTimeout(() => {
                        if (!wrapper.classList.contains('open')) return;
                        syncCustomDropdown(selectEl);
                    }, 180);
                }
            });
        });
    }

    let filtersReady = false;

    function populateSelect(selectEl, items, placeholder = 'Одаберите', selectedValue = '') {
        if (!selectEl) return;
        const prevVal = selectedValue || selectEl.value;
        const isClass = selectEl.id === 'class';
        selectEl.innerHTML = '';

        const first = document.createElement('option');
        first.value = '';
        first.textContent = placeholder;
        selectEl.appendChild(first);

        for (const item of items) {
            const opt = document.createElement('option');
            opt.value = String(item.id);
            const label = item.name || item.label || String(item.id);
            opt.textContent = isClass && window.formatClassName ? window.formatClassName(label) : label;
            selectEl.appendChild(opt);
        }

        if (prevVal && Array.from(selectEl.options).some((o) => o.value === String(prevVal))) {
            selectEl.value = String(prevVal);
        } else if (items.length === 1) {
            selectEl.value = String(items[0].id);
        } else {
            selectEl.value = '';
        }
        syncCustomDropdown(selectEl);
    }

    // ------------------------------------------------------------------------
    // Универзални избори ван заглавља: исти изглед као избор врсте часа.
    // Изворни select остаје синхронизован ради постојећег кода и валидације.
    function setupContentSelects() {
        const enhance = (selectEl) => {
            // Svim select kontrolama dajemo isti pravougaoni prikaz kao u svedočanstvima,
            // ali čuvamo originalnu logiku: single ostaje single, multiple ostaje multiple.
            if (!selectEl || selectEl.closest('.topbar') ||
                selectEl.classList.contains('sr-only-select') || selectEl.dataset.enhancedSelect === '1' ||
                selectEl.closest('[data-native-select]')) return;
            // Zapamti da li je HTML eksplicitno definisao početnu opciju.
            // Kod single-select kontrola bez eksplicitnog izbora ukloni podrazumevani
            // izbor prve opcije koji pregledač pravi kada se size postavi na 2.
            const hasExplicitDefault = Array.from(selectEl.options).some(option => option.defaultSelected);
            selectEl.size = 2;
            if (!selectEl.multiple && !hasExplicitDefault) {
                selectEl.selectedIndex = -1;
            }
            selectEl.dataset.enhancedSelect = '1';
            selectEl.classList.add('ed-native-select');
            selectEl.setAttribute('role', 'listbox');
            if (selectEl.multiple) selectEl.setAttribute('aria-multiselectable', 'true');
            const syncPlaceholder = () => {
                const placeholder = Array.from(selectEl.options).find(o => o.value === '');
                if (!placeholder || !selectEl.multiple) return;
                const hasSelection = Array.from(selectEl.options).some(o => o.value !== '' && o.selected);
                placeholder.selected = !hasSelection;
            };
            selectEl.addEventListener('change', syncPlaceholder, true);
            new MutationObserver(() => {
                syncPlaceholder();
                selectEl.size = 2;
                // Kada se opcije ubace naknadno, browser automatski izabere prvu.
                // Ukloni taj izbor ako nijedna opcija nema eksplicitni selected atribut.
                if (!selectEl.multiple &&
                    !Array.from(selectEl.options).some(option => option.defaultSelected)) {
                    selectEl.selectedIndex = -1;
                }
            }).observe(selectEl, {
                childList: true,
                subtree: true,
                attributes: true,
                attributeFilter: ['selected']
            });
            syncPlaceholder();
        };
        document.querySelectorAll('select').forEach(enhance);
        new MutationObserver(records => records.forEach(record =>
            record.addedNodes.forEach(node => {
                if (node.nodeType !== 1) return;
                if (node.matches?.('select')) enhance(node);
                node.querySelectorAll?.('select').forEach(enhance);
            })
        )).observe(document.body, { childList: true, subtree: true });
    }
    function getAvailableSchools() {
        return overviewData.schools?.length ? overviewData.schools : ELDNEVNIK_API.getSchools();
    }

    function getAvailableYears(schoolId) {
        if (overviewData.school_years?.length) {
            return overviewData.school_years.map((y) => ({ id: y.id, name: y.label || y.name || String(y.id) }));
        }
        return ELDNEVNIK_API.getYears(schoolId || null);
    }

    function getAvailableClasses(schoolId, yearId) {
        let classes = overviewData.classes?.length ? overviewData.classes : ELDNEVNIK_API.getClasses(schoolId || null);
        if (schoolId) classes = classes.filter((c) => !c.school_id || String(c.school_id) === String(schoolId));
        if (yearId) classes = classes.filter((c) => !c.school_year_id || String(c.school_year_id) === String(yearId));
        return classes;
    }

    // Predmeti se uzimaju lokalno (pregled za admina / dozvole za nastavnika) — bez mrežnog poziva.
    function getLocalSubjects(classId) {
        if (overviewData.subjects?.length) {
            const list = overviewData.subjects.filter((s) => String(s.class_id) === String(classId));
            if (list.length) return list;
        }
        return ELDNEVNIK_API.getSubjectsForClass(classId);
    }

    async function refreshSubjects(classId, preferredSubjectId = '') {
        const sel = subjectSelect();
        if (!sel) return;
        if (!classId) { populateSelect(sel, [], 'Одаберите', ''); return; }

        const subjWrapper = document.querySelector('.custom-dropdown[data-for="subject"]');
        if (subjWrapper) subjWrapper.dataset.loading = '1';

        let subjects = getLocalSubjects(classId);
        if (!subjects.length) {
            try {
                const res = await ELDNEVNIK_API.getClassSubjects(classId);
                subjects = Array.isArray(res?.subjects) ? res.subjects : [];
            } catch (_) { /* нема предмета */ }
        }
        populateSelect(sel, subjects, 'Одаберите', preferredSubjectId || sel.value);
        if (subjWrapper) {
            delete subjWrapper.dataset.loading;
            if (subjWrapper.classList.contains('open')) syncCustomDropdown(sel);
        }
    }

    // ------------------------------------------------------------------------
    // Stanje filtera
    // ------------------------------------------------------------------------
    function getSelectedFilters() {
        return {
            schoolId: (schoolSelect()?.value || '').trim(),
            yearId: (yearSelect()?.value || '').trim(),
            classId: (classSelect()?.value || '').trim(),
            subjectId: (subjectSelect()?.value || '').trim()
        };
    }

    function saveFilterState() {
        try { localStorage.setItem(userKey(FILTER_KEY_PREFIX), JSON.stringify(getSelectedFilters())); } catch (_) {}
    }

    function loadSavedFilterState() {
        const params = new URLSearchParams(window.location.search);
        let saved = {};
        try { saved = JSON.parse(localStorage.getItem(userKey(FILTER_KEY_PREFIX)) || '{}') || {}; } catch (_) {}
        return {
            schoolId: params.get('schoolId') || saved.schoolId || '',
            yearId: params.get('yearId') || saved.yearId || '',
            classId: params.get('classId') || saved.classId || '',
            subjectId: params.get('subjectId') || saved.subjectId || ''
        };
    }

    // Pri izboru u dropdown-u prikaži loader (SVG prsten) dok se ne završe svi zahtevi za podatke.
    function showLoaderUntilIdle() {
        const loader = window.elDnevnikLoader;
        if (!loader) return;
        loader.show();
        const started = Date.now();
        let quietTicks = 0;
        const timer = setInterval(() => {
            quietTicks = (ELDNEVNIK_API.pendingRequests || 0) > 0 ? 0 : quietTicks + 1;
            const elapsed = Date.now() - started;
            if ((quietTicks >= 3 && elapsed > 400) || elapsed > 8000) {
                clearInterval(timer);
                loader.hide();
            }
        }, 100);
    }

    function notifyChanged(changed) {
        showLoaderUntilIdle();
        saveFilterState();
        document.dispatchEvent(new CustomEvent('eldnevnik:filtersChanged', {
            detail: { ...getSelectedFilters(), changed }
        }));
    }

    async function initFilters(saved) {
        populateSelect(schoolSelect(), getAvailableSchools(), 'Одаберите', saved.schoolId);
        populateSelect(yearSelect(), getAvailableYears(schoolSelect()?.value || ''), 'Одаберите', saved.yearId);
        populateSelect(classSelect(), getAvailableClasses(schoolSelect()?.value || '', yearSelect()?.value || ''), 'Одаберите', saved.classId);
        await refreshSubjects(classSelect()?.value || '', saved.subjectId);
        saveFilterState();
    }

    function bindFilterEvents() {
        const rebuildClasses = async () => {
            populateSelect(classSelect(), getAvailableClasses(schoolSelect()?.value || '', yearSelect()?.value || ''), 'Одаберите', '');
            await refreshSubjects(classSelect()?.value || '', '');
        };

        schoolSelect()?.addEventListener('change', async () => {
            await rebuildClasses();
            notifyChanged('school');
        });
        yearSelect()?.addEventListener('change', async () => {
            await rebuildClasses();
            notifyChanged('year');
        });
        classSelect()?.addEventListener('change', async () => {
            await refreshSubjects(classSelect().value, '');
            notifyChanged('class');
        });
        subjectSelect()?.addEventListener('change', () => notifyChanged('subject'));
    }

    // ------------------------------------------------------------------------
    // Javni API
    // ------------------------------------------------------------------------
    window.waitForFiltersReady = () => readyPromise;
    window.getSelectedFilters = getSelectedFilters;
    window.getSelectedClassId = () => getSelectedFilters().classId;
    window.getSelectedSubjectId = () => getSelectedFilters().subjectId;
    window.fetchStudentsList = async () => {
        const classId = window.getSelectedClassId();
        if (!classId) return [];
        const res = await ELDNEVNIK_API.getClassStudents(classId, {
            subjectId: window.getSelectedSubjectId(),
            onFresh: () => document.dispatchEvent(new CustomEvent('eldnevnik:studentsUpdated', { detail: { classId } }))
        });
        return (Array.isArray(res?.students) ? res.students : []).map((st) => ({
            ...st,
            fullName: st.full_name || st.fullName || st.name || 'Ученик'
        }));
    };

    window.ELDNEVNIK_LAYOUT = {
        escapeHtml,
        getPrefs,
        savePrefs,
        formatNameByOrder,
        formatShortName,
        getInitials,
        renderHeaderUser,
        defaultAvatar,
        populateSelect,
        syncCustomDropdown,
        setRoleLabel(role, dropdownRole) {
            if ($('user-role') && role) $('user-role').textContent = role;
            if ($('dropdown-role') && dropdownRole) $('dropdown-role').textContent = dropdownRole;
        }
    };

    // ------------------------------------------------------------------------

    // ------------------------------------------------------------------------
    // Леви сајдбар (уместо хоризонталне навигације) + хамбургер на мобилном
    // ------------------------------------------------------------------------
    function setupSidebar() {
        const header = document.querySelector('header.topbar');
        if (!header || document.querySelector('.sidebar')) return;
        const ICONS = {
            '/home': '<path d="M3 10.5 12 3l9 7.5"/><path d="M5.5 9.5V21h13V9.5"/><path d="M9.5 21v-7h5v7"/>',
            '/dnevnik': '<path d="M5 3.5h13.5A1.5 1.5 0 0 1 20 5v16H7a3 3 0 0 1-3-3V5a1.5 1.5 0 0 1 1-1.5Z"/><path d="M4 17.5A3.5 3.5 0 0 1 7.5 14H20"/><path d="M8 7h8"/>',
            '/gradebook': '<circle cx="9" cy="7.5" r="3.25"/><path d="M2.5 20v-1a5 5 0 0 1 5-5h3a5 5 0 0 1 5 5v1"/><path d="M16 4.5a3.25 3.25 0 0 1 0 6.25"/><path d="M17 14.5a5 5 0 0 1 4.5 4.5v1"/>',
            '/control-table': '<rect x="5" y="3.5" width="14" height="17" rx="1.5"/><path d="M9 8h6M9 12h6M9 16h3"/>',
            '/settings': '<path d="M12 2.75 14 3.2l.55 1.9 1.7.98 1.9-.5 1.45 1.45-.5 1.9.98 1.7 1.9.55.45 2-.45 2-1.9.55-.98 1.7.5 1.9-1.45 1.45-1.9-.5-1.7.98-.55 1.9-2 .45-2-.45-.55-1.9-1.7-.98-1.9.5-1.45-1.45.5-1.9-.98-1.7-1.9-.55-.45-2 .45-2 1.9-.55.98-1.7-.5-1.9L5.3 5.58l1.9.5 1.7-.98.55-1.9 2-.45Z"/><circle cx="12" cy="12" r="3.2"/>',
        };
        const items = [
            ['/home', 'Почетна'], ['/dnevnik', 'Дневник'], ['/gradebook', 'Именик'],
            ['/control-table', 'Контролна табла'], ['/settings', 'Подешавања']
        ];
        const path = location.pathname.replace(/\/+$/, '') || '/';
        const isActive = (h) => path === h || (h !== '/home' && path.startsWith(h + '/'));
        const aside = document.createElement('aside');
        aside.className = 'sidebar';
        aside.setAttribute('aria-label', 'Главна навигација');
        const renderSidebarItems = () => {
            const filters = getSelectedFilters();
            const hasSubject = Boolean(filters.subjectId);
            const role = String(currentUser?.role || '').toLowerCase();
            const isAdminUser = ['admin', 'administrator', 'администратор'].includes(role) || Boolean(window.ELDNEVNIK_API?.isAdmin?.());
            const selectedClass = (ELDNEVNIK_API.getClasses?.() || []).find(cls => String(cls.id) === String(filters.classId || filters.class_id || ''));
            const visibleItems = items;
            const base = visibleItems.map(([h, t]) =>
                '<a href="' + h + '" class="sidebar-item' + (isActive(h) ? ' active' : '') + '" title="' + t + '" aria-label="' + t + '">' +
                '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.55" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">' + ICONS[h] + '</svg><span>' + t + '</span></a>').join('');
            const group = hasSubject
                ? '<a href="/group-entries/select" class="sidebar-item' + (path.startsWith('/group-entries') || path.startsWith('/gradebook/group-entry') ? ' active' : '') + '" title="Групни уноси" aria-label="Групни уноси">' +
                  '<svg viewBox="0 0 24 24"><rect x="3" y="4" width="18" height="16" rx="2"/><path d="M8 9h8M8 13h3M15 13h1M8 17h8"/></svg><span>Групни уноси</span></a>'
                : '';
            aside.innerHTML =
                '<button type="button" class="sidebar-item sidebar-toggle" id="sidebar-collapse" title="Мени" aria-label="Скупи мени">' +
                '<svg viewBox="0 0 24 24"><path d="M3 6h18M3 12h18M3 18h18"/></svg><span>Мени</span></button>' +
                base + group;
        };
        renderSidebarItems();
        const backdrop = document.createElement('div');
        backdrop.className = 'sidebar-backdrop';
        const burger = document.createElement('button');
        burger.type = 'button';
        burger.className = 'hamburger-btn';
        burger.setAttribute('aria-label', 'Мени');
        burger.innerHTML = '<svg viewBox="0 0 24 24"><path d="M3 6h18M3 12h18M3 18h18"/></svg>';
        header.insertBefore(burger, header.firstChild);
        document.body.append(aside, backdrop);
        document.body.classList.add('has-sidebar');
        document.querySelectorAll('nav.subnav').forEach((n) => n.remove());

        const place = () => {
            // Na računaru je visina headera fiksna u CSS-u (radi i sa zumom); na telefonu sidebar ide preko celog ekrana
            if (window.matchMedia('(min-width: 769px)').matches) document.documentElement.style.removeProperty('--header-h');
            else document.documentElement.style.setProperty('--header-h', header.offsetHeight + 'px');
        };
        place();
        window.addEventListener('resize', place);
        if (window.ResizeObserver) new ResizeObserver(place).observe(header);

        const close = () => document.body.classList.remove('sidebar-open');
        burger.addEventListener('click', (e) => { e.stopPropagation(); document.body.classList.toggle('sidebar-open'); });
        backdrop.addEventListener('click', close);
        aside.querySelectorAll('a').forEach((a) => a.addEventListener('click', close));
        document.addEventListener('keydown', (e) => { if (e.key === 'Escape') close(); });

        // Nova verzija podešavanja: stare sesije su često ostajale trajno skupljene.
        // Na računaru je podrazumevano otvoren sidebar; pamti se samo novo ručno podešavanje.
        const sidebarPreferenceKey = 'eldnevnik_sidebar_collapsed_v4';
        try {
            if (window.matchMedia('(min-width: 769px)').matches &&
                localStorage.getItem(sidebarPreferenceKey) === '1') {
                document.body.classList.add('sidebar-collapsed');
            } else {
                document.body.classList.remove('sidebar-collapsed');
            }
        } catch (_) {
            document.body.classList.remove('sidebar-collapsed');
        }
        aside.addEventListener('click', (event) => {
            if (!event.target.closest('#sidebar-collapse')) return;
            if (window.matchMedia('(max-width: 768px)').matches) { close(); return; }
            const collapsed = document.body.classList.toggle('sidebar-collapsed');
            try { localStorage.setItem(sidebarPreferenceKey, collapsed ? '1' : '0'); } catch (_) {}
        });
        document.addEventListener('eldnevnik:filtersChanged', renderSidebarItems);
        document.addEventListener('eldnevnik:filtersReady', renderSidebarItems);
    }

    // Pokretanje
    // ------------------------------------------------------------------------
    document.addEventListener('DOMContentLoaded', async () => {
        try {
            const user = ELDNEVNIK_API.requireAuth('/login');
            if (!user) return;
            currentUser = user;

            setupSidebar();

            // "Подешавања" (администрација) видљива је само администратору
            if (!ELDNEVNIK_API.canOpenSettings()) {
                document.querySelectorAll('a[href="/settings"]').forEach((a) => { a.style.display = 'none'; });
            }

            // Logo (slika) na mestu tekstualnog logoa
            document.querySelectorAll('.topbar .logo a').forEach((a) => {
                if (a.querySelector('img')) return;
                a.title = 'elDnevnik';
                // Slika već sadrži i znak i naziv "elDnevnik" — zato nema posebnog teksta pored nje.
                // Skupljen sidebar prikazuje samo znak (logo-icon.png).
                a.innerHTML = '<img src="/logo-header.png" alt="elDnevnik" class="brand-logo-img brand-logo-full">' +
                    '<img src="/logo-icon.png" alt="" class="brand-logo-img brand-logo-icon" aria-hidden="true">';
            });

            setupCustomDropdowns();
            setupContentSelects();
            setupHeaderInteractions();
            renderHeaderUser();

            // Starije prijave nemaju sačuvan pol: jednom osveži profil u pozadini
            if (user.gender === undefined && !sessionStorage.getItem('eldnevnik_profile_refreshed')) {
                try { sessionStorage.setItem('eldnevnik_profile_refreshed', '1'); } catch (_) {}
                ELDNEVNIK_API.getProfile().then(() => renderHeaderUser()).catch(() => {});
            }

            // Brzi start: ako postoji sačuvan pregled, filteri se crtaju odmah, a sveže podatke
            // učitavamo u pozadini (stale-while-revalidate). Tek pri prvoj poseti čeka se server.
            const overviewKey = userKey('eldnevnik_overview_v1');
            let cachedOverview = null;
            try { cachedOverview = JSON.parse(localStorage.getItem(overviewKey) || 'null'); } catch (_) {}
            const normalizeOverview = (data) => ({
                schools: data.schools || [],
                school_years: data.school_years || [],
                classes: data.classes || [],
                subjects: data.subjects || [],
                permissions: data.permissions || []
            });
            const freshPromise = ELDNEVNIK_API.getGradebookOverview()
                .then((data) => {
                    const fresh = normalizeOverview(data);
                    try { localStorage.setItem(overviewKey, JSON.stringify(fresh)); } catch (_) {}
                    return fresh;
                })
                .catch((err) => { console.error('Грешка при учитавању прегледа:', err); return null; });

            if (cachedOverview && Array.isArray(cachedOverview.schools)) {
                overviewData = normalizeOverview(cachedOverview);
            } else {
                const fresh = await freshPromise;
                if (fresh) overviewData = fresh;
            }

            await initFilters(loadSavedFilterState());
            bindFilterEvents();

            // Tiho osvežavanje filtera kad stigne novija verzija pregleda (bez događaja "change")
            if (cachedOverview) {
                freshPromise.then(async (fresh) => {
                    if (!fresh || JSON.stringify(fresh) === JSON.stringify(overviewData)) return;
                    overviewData = fresh;
                    const sel = getSelectedFilters();
                    populateSelect(schoolSelect(), getAvailableSchools(), 'Одаберите', sel.schoolId);
                    populateSelect(yearSelect(), getAvailableYears(schoolSelect()?.value || ''), 'Одаберите', sel.yearId);
                    populateSelect(classSelect(), getAvailableClasses(schoolSelect()?.value || '', yearSelect()?.value || ''), 'Одаберите', sel.classId);
                    await refreshSubjects(classSelect()?.value || '', sel.subjectId);
                });
            }
        } catch (err) {
            console.error('Грешка при припреми странице:', err);
        } finally {
            filtersReady = true;
            resolveReady();
            document.dispatchEvent(new CustomEvent('eldnevnik:filtersReady', { detail: getSelectedFilters() }));
            window.elDnevnikLoader?.hide();
        }
    });
})();
