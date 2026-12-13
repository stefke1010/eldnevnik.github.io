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

    function setAvatar(el, url, initials) {
        if (!el) return;
        if (url) {
            el.style.backgroundImage = cssUrl(url);
            el.textContent = '';
        } else {
            el.style.backgroundImage = '';
            el.textContent = initials;
        }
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
        const avatar = prefs.avatarUrl || user.avatar_url || '';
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

    function syncCustomDropdown(selectEl) {
        if (!selectEl) return;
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
    // Izvori podataka za filtere
    // ------------------------------------------------------------------------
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
        populateSelect,
        syncCustomDropdown,
        setRoleLabel(role, dropdownRole) {
            if ($('user-role') && role) $('user-role').textContent = role;
            if ($('dropdown-role') && dropdownRole) $('dropdown-role').textContent = dropdownRole;
        }
    };

    // ------------------------------------------------------------------------
    // Pokretanje
    // ------------------------------------------------------------------------
    document.addEventListener('DOMContentLoaded', async () => {
        try {
            const user = ELDNEVNIK_API.requireAuth('/login');
            if (!user) return;
            currentUser = user;

            // "Подешавања" (администрација) видљива је само администратору
            if (!ELDNEVNIK_API.canOpenSettings()) {
                document.querySelectorAll('a[href="/settings"]').forEach((a) => { a.style.display = 'none'; });
            }

            // Logo (slika) na mestu tekstualnog logoa
            document.querySelectorAll('.topbar .logo a').forEach((a) => {
                if (a.querySelector('img')) return;
                a.title = 'elDnevnik';
                a.innerHTML = '<img src="/logo-header.png" alt="elDnevnik — електронски дневник" class="brand-logo-img">';
            });

            setupCustomDropdowns();
            setupHeaderInteractions();
            renderHeaderUser();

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
