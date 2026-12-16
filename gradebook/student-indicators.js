(function () {
    function normalizeCurrentStudentLocation() {
        const path = window.location.pathname;
        const params = new URLSearchParams(window.location.search);
        const tabSlugs = ['grades', 'absences', 'behavior', 'contacts', 'subjects', 'achievement'];
        const tabMatch = path.match(/\/(?:gradebook\/)?student\/([^/?#]+)\/?$/);
        if (tabMatch && tabSlugs.includes(tabMatch[1])) {
            return (params.get('id') || '').trim();
        }
        const studentMatch = path.match(/\/(?:gradebook\/)?student\/([^/?#]+)\/?$/);
        if (studentMatch && studentMatch[1]) {
            const rawId = decodeURIComponent(studentMatch[1]);
            const targetUrl = `/student/grades?id=${encodeURIComponent(rawId)}`;
            window.history.replaceState(null, '', targetUrl);
            return rawId;
        }
        return (params.get('id') || '').trim();
    }

    function getStudentUrl(studentId, tab = 'grades') {
        const cleanId = encodeURIComponent(String(studentId || '').trim());
        const allowedTabs = ['grades', 'absences', 'behavior', 'contacts', 'subjects', 'achievement'];
        const safeTab = allowedTabs.includes(tab) ? tab : 'grades';
        return `/student/${safeTab}?id=${cleanId}`;
    }

    function getStudentStorageKey(studentId) {
        return `eldnevnik_student_state_${studentId || 'default'}`;
    }

    function loadStudentLocalState(studentId) {
        try {
            const raw = localStorage.getItem(getStudentStorageKey(studentId));
            return raw ? JSON.parse(raw) : null;
        } catch (_) {
            return null;
        }
    }

    function hasThreeOrMoreOnes(stateObj) {
        if (!stateObj) return false;

        if (stateObj.gradesBySubject && typeof stateObj.gradesBySubject === 'object') {
            const foundBySubj = Object.values(stateObj.gradesBySubject).some(list => {
                if (!Array.isArray(list)) return false;
                const ones = list.filter(g => Number(typeof g === 'object' ? g.value : g) === 1).length;
                return ones >= 3;
            });
            if (foundBySubj) return true;
        }

        const byMonth = stateObj.gradesByMonth || {};
        const totalOnes = Object.values(byMonth).reduce((acc, arr) => {
            if (!Array.isArray(arr)) return acc;
            return acc + arr.filter(g => Number(g?.value ?? g) === 1).length;
        }, 0);

        return totalOnes >= 3;
    }

    function evaluateStudentIndicators(studentId, fallbackData = {}) {
        const st = loadStudentLocalState(studentId) || {};

        const hasBehaviorNote =
            (Array.isArray(st.behaviorNotes) && st.behaviorNotes.length > 0) ||
            Boolean(fallbackData.hasBehaviorNote);

        const absences = Array.isArray(st.absences) ? st.absences : [];
        const hasUnregulatedAbsence =
            absences.some(a => {
                const status = String(a?.status || '').trim().toLowerCase();
                return status !== 'оправдан' && status !== 'оправдано' && status !== 'регулисан';
            }) || Boolean(fallbackData.hasUnregulatedAbsence);

        const hasManyOnes =
            hasThreeOrMoreOnes(st) || Boolean(fallbackData.hasManyOnes);

        return {
            hasBehaviorNote,
            hasUnregulatedAbsence,
            hasManyOnes
        };
    }

    function renderStudentIndicatorsHtml(studentId, fallbackData = {}) {
        const { hasBehaviorNote, hasUnregulatedAbsence, hasManyOnes } = evaluateStudentIndicators(studentId, fallbackData);
        const badges = [];

        if (hasBehaviorNote) {
            badges.push(`
                <span class="student-status-badge badge-note" title="Има белешку о владању" aria-label="Има белешку о владању">
                    <svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round">
                        <path d="M21 15a2 2 0 0 1-2 2H7l-4 4V5a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2z"></path>
                    </svg>
                </span>
            `);
        }

        if (hasUnregulatedAbsence) {
            badges.push(`
                <span class="student-status-badge badge-clock" title="Има нерегулисане изостанке" aria-label="Има нерегулисане изостанке">
                    <svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round">
                        <circle cx="12" cy="12" r="9"></circle>
                        <polyline points="12 7 12 12 15.5 14"></polyline>
                    </svg>
                </span>
            `);
        }

        if (hasManyOnes) {
            badges.push(`
                <span class="student-status-badge badge-alert" title="3 или више јединица (1)" aria-label="3 или више јединица">
                    <svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" stroke-width="2.6" stroke-linecap="round" stroke-linejoin="round">
                        <line x1="12" y1="5" x2="12" y2="14"></line>
                        <circle cx="12" cy="19" r="1.2" fill="currentColor"></circle>
                    </svg>
                </span>
            `);
        }

        if (!badges.length) return '';
        return `<span class="student-indicators-wrap">${badges.join('')}</span>`;
    }

    document.addEventListener('click', (e) => {
        const link = e.target.closest('a[href*="/student/"]');
        if (!link) return;
        try {
            const url = new URL(link.href, window.location.origin);
            const match = url.pathname.match(/\/(?:gradebook\/)?student\/([^/?#]+)\/?$/);
            if (match && match[1]) {
                e.preventDefault();
                e.stopImmediatePropagation();
                window.location.href = getStudentUrl(decodeURIComponent(match[1]));
            }
        } catch (_) {}
    }, true);

    function injectIndicatorStyles() {
        if (document.getElementById('student-indicators-style')) return;
        const style = document.createElement('style');
        style.id = 'student-indicators-style';
        style.textContent = `
            .student-indicators-wrap {
                display: inline-flex;
                align-items: center;
                gap: 0.3rem;
                margin-left: 0.45rem;
                vertical-align: middle;
            }
            .student-status-badge {
                display: inline-flex;
                align-items: center;
                justify-content: center;
                width: 22px;
                height: 22px;
                border-radius: 50%;
                line-height: 1;
                flex-shrink: 0;
            }
            .student-status-badge.badge-note {
                background: #e0f2fe;
                color: #0284c7;
                border: 1px solid #bae6fd;
            }
            .student-status-badge.badge-clock {
                background: #fef3c7;
                color: #b45309;
                border: 1px solid #fde68a;
            }
            .student-status-badge.badge-alert {
                background: #dc2626;
                color: #ffffff;
                border: 1px solid #b91c1c;
            }
        `;
        document.head.appendChild(style);
    }

    injectIndicatorStyles();

    window.elDnevnikStudentUI = {
        normalizeCurrentStudentLocation,
        getStudentUrl,
        getStudentStorageKey,
        loadStudentLocalState,
        evaluateStudentIndicators,
        renderStudentIndicatorsHtml
    };
})();