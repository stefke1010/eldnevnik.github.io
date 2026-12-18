const ELDNEVNIK_API = {
  _classStudentsCache: new Map(),
  _classStudentsPending: new Map(),
  baseUrl: (typeof window !== "undefined" && window.ELDNEVNIK_API_BASE) || "",

  getSession() {
    try {
      const user = JSON.parse(localStorage.getItem("eldnevnik_user") || "null");
      const permissions = JSON.parse(localStorage.getItem("eldnevnik_permissions") || "[]");
      return { user, permissions: Array.isArray(permissions) ? permissions : [] };
    } catch {
      return { user: null, permissions: [] };
    }
  },

  getToken() {
    try {
      return localStorage.getItem("eldnevnik_token") || "";
    } catch {
      return "";
    }
  },

  saveSession(data) {
    if (data?.user) {
      localStorage.setItem("eldnevnik_user", JSON.stringify(data.user));
    }
    if (Array.isArray(data?.permissions)) {
      localStorage.setItem("eldnevnik_permissions", JSON.stringify(data.permissions));
    }
    if (data?.token) {
      localStorage.setItem("eldnevnik_token", data.token);
    }
  },

  clearSession() {
    localStorage.removeItem("eldnevnik_user");
    localStorage.removeItem("eldnevnik_permissions");
    localStorage.removeItem("eldnevnik_token");
    try {
      Object.keys(localStorage)
        .filter(k => k.startsWith("eldnevnik_students_v1_") || k.startsWith("eldnevnik_overview_v1_"))
        .forEach(k => localStorage.removeItem(k));
    } catch { /* ignore */ }
  },

  requireAuth(redirectTo = "/login") {
    const { user } = this.getSession();
    if (!user || !user.id || !this.getToken()) {
      this.clearSession();
      window.location.href = redirectTo;
      return null;
    }
    return user;
  },

  isAdmin() {
    const { user } = this.getSession();
    return Boolean(user && user.role === "АДМИНИСТРАТОР");
  },

  isAdminOrDirector() {
    const { user } = this.getSession();
    return Boolean(user && (user.role === "АДМИНИСТРАТОР" || user.role === "ДИРЕКТОР"));
  },

  getSchools() {
    const { permissions } = this.getSession();
    const map = new Map();
    for (const p of permissions) {
      if (p.school_id && !map.has(p.school_id)) {
        map.set(p.school_id, {
          id: p.school_id,
          name: p.school_name,
          role: p.staff_role
        });
      }
    }
    return Array.from(map.values());
  },

  getYears(schoolId = null) {
    const map = new Map();
    for (const c of this.getClasses(schoolId)) {
      if (c.school_year_id && !map.has(c.school_year_id)) {
        map.set(c.school_year_id, { id: c.school_year_id, name: c.school_year || String(c.school_year_id) });
      }
    }
    return Array.from(map.values());
  },

  getClasses(schoolId = null) {
    const { permissions } = this.getSession();
    const map = new Map();
    for (const p of permissions) {
      if (!p.class_id) continue;
      if (schoolId && String(p.school_id) !== String(schoolId)) continue;
      const existing = map.get(p.class_id);
      const isHomeroom = Boolean(existing?.isHomeroom || p.is_homeroom_teacher);
      map.set(p.class_id, {
        id: p.class_id,
        name: p.class_name,
        school_id: p.school_id,
        school_name: p.school_name,
        school_year_id: p.school_year_id,
        school_year: p.school_year,
        isHomeroom
      });
    }
    return Array.from(map.values());
  },

  getSubjectsForClass(classId) {
    if (!classId) return [];
    const { permissions } = this.getSession();
    const map = new Map();
    for (const p of permissions) {
      if (String(p.class_id) === String(classId) && p.subject_id && !map.has(p.subject_id)) {
        map.set(p.subject_id, {
          id: p.subject_id,
          name: p.subject_name,
          school_id: p.school_id,
          class_id: p.class_id
        });
      }
    }
    return Array.from(map.values());
  },

  canTeach(classId, subjectId) {
    if (this.isAdminOrDirector()) return true;
    if (!classId || !subjectId) return false;
    const { permissions } = this.getSession();
    return permissions.some(
      (p) => String(p.class_id) === String(classId) && String(p.subject_id) === String(subjectId)
    );
  },

  canOpenSettings() {
    if (this.isAdmin()) return true;
    const { user, permissions } = this.getSession();
    return Boolean(user && user.role !== "ДИРЕКТОР" && permissions.some((p) => p.is_homeroom_teacher));
  },

  canAddStudents(classId) {
    if (this.isAdmin()) return true;
    const { user, permissions } = this.getSession();
    if (!classId || !user || user.role === "ДИРЕКТОР") return false;
    return permissions.some((p) => String(p.class_id) === String(classId) && Boolean(p.is_homeroom_teacher));
  },

  isHomeroomForClass(classId) {
    if (this.isAdminOrDirector()) return true;
    if (!classId) return false;
    const { permissions } = this.getSession();
    return permissions.some(
      (p) => String(p.class_id) === String(classId) && Boolean(p.is_homeroom_teacher)
    );
  },

  async request(endpoint, options = {}) {
    const token = this.getToken();
    const headers = {
      "Content-Type": "application/json",
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
      ...(options.headers || {})
    };

    this.pendingRequests = (this.pendingRequests || 0) + 1;
    let res, data;
    const controller = new AbortController();
    const timeoutId = setTimeout(() => controller.abort(), 15000);
    try {
      res = await fetch(`${this.baseUrl}${endpoint}`, {
        ...options,
        signal: controller.signal,
        headers
      });
      data = await res.json().catch(() => ({}));
    } catch (error) {
      if (error && error.name === "AbortError") {
        throw new Error("Сервер није одговорио у року од 15 секунди. Подаци нису потврђено сачувани.");
      }
      throw error;
    } finally {
      clearTimeout(timeoutId);
      this.pendingRequests = Math.max(0, (this.pendingRequests || 1) - 1);
    }

    if (res.status === 401 && !endpoint.startsWith("/api/login") && token) {
      this.clearSession();
      window.location.href = "/login";
      throw new Error(data.error || "Сесија је истекла.");
    }

    if (!res.ok) {
      const err = new Error(data.error || data.message || "Дошло је до грешке на серверу.");
      err.status = res.status;
      throw err;
    }
    return data;
  },

  async login(username, password) {
    const data = await this.request("/api/login", {
      method: "POST",
      body: JSON.stringify({ username, password })
    });
    if (data && data.requires2fa) return data;
    this.saveSession(data);
    return data;
  },

  async verify2fa(tempToken, code) {
    const data = await this.request("/api/login/2fa", {
      method: "POST",
      body: JSON.stringify({ tempToken, code })
    });
    this.saveSession(data);
    return data;
  },

  async get2faStatus() {
    return this.request("/api/settings/2fa");
  },

  async setup2fa() {
    return this.request("/api/settings/2fa/setup", { method: "POST", body: "{}" });
  },

  async confirm2fa(code) {
    return this.request("/api/settings/2fa/confirm", {
      method: "POST",
      body: JSON.stringify({ code })
    });
  },

  async disable2fa(password, code) {
    return this.request("/api/settings/2fa/disable", {
      method: "POST",
      body: JSON.stringify({ password, code })
    });
  },

  async loginWithGoogle(idToken) {
    const data = await this.request("/api/login/google", {
      method: "POST",
      body: JSON.stringify({ id_token: idToken })
    });
    this.saveSession(data);
    return data;
  },

  async startSso() {
    const data = await this.request("/api/sso/start");
    return data.url;
  },

  async loginWithSso(code, state) {
    const data = await this.request("/api/login/sso", {
      method: "POST",
      body: JSON.stringify({ code, state })
    });
    this.saveSession(data);
    return data;
  },

  logout(redirectTo = "/login") {
    this.clearSession();
    window.location.href = redirectTo;
  },

  async getProfile() {
    const data = await this.request("/api/profile");
    this.saveSession(data);
    return data;
  },

  async updateProfile(payload) {
    const data = await this.request("/api/profile", {
      method: "PATCH",
      body: JSON.stringify(payload)
    });
    const current = this.getSession();
    this.saveSession({
      user: { ...current.user, ...data.user },
      permissions: current.permissions
    });
    return data;
  },

  async changePassword(currentPassword, newPassword) {
    return this.request("/api/settings/password", {
      method: "PATCH",
      body: JSON.stringify({
        current_password: currentPassword,
        new_password: newPassword
      })
    });
  },

  async getGradebookOverview() {
    const data = await this.request("/api/gradebook/overview");
    if (Array.isArray(data.permissions)) {
      const current = this.getSession();
      this.saveSession({
        user: current.user,
        permissions: data.permissions
      });
    }
    return data;
  },

  _studentsKey(classId) {
    const { user } = this.getSession();
    return `eldnevnik_students_v1_${user?.id || "x"}_${classId}`;
  },

  _readStudentsCache(classId) {
    try {
      const raw = JSON.parse(localStorage.getItem(this._studentsKey(classId)) || "null");
      if (raw && Array.isArray(raw.data?.students) && Date.now() - raw.at < 30 * 60 * 1000) return raw.data;
    } catch { /* ignore */ }
    return null;
  },

  _clearStudentsCache(classId) {
    const key = String(classId);
    this._classStudentsCache.delete(key);
    try { localStorage.removeItem(this._studentsKey(key)); } catch { /* ignore */ }
  },

  _clearAllStudentsCache() {
    this._classStudentsCache.clear();
    try {
      const prefix = this._studentsKey("");
      Object.keys(localStorage).filter((k) => k.startsWith(prefix)).forEach((k) => localStorage.removeItem(k));
    } catch { /* ignore */ }
  },

  async getStudentSubjects(studentId) {
    return this.request(`/api/students/${encodeURIComponent(studentId)}/subjects`);
  },
  async addStudentSubject(studentId, subjectId) {
    const res = await this.request(`/api/students/${encodeURIComponent(studentId)}/subjects`, {
      method: "POST", body: JSON.stringify({ subject_id: subjectId })
    });
    this._clearAllStudentsCache();
    return res;
  },
  async removeStudentSubject(studentId, subjectId) {
    const res = await this.request(`/api/students/${encodeURIComponent(studentId)}/subjects/${encodeURIComponent(subjectId)}`, { method: "DELETE" });
    this._clearAllStudentsCache();
    return res;
  },

  async getClassStudents(classId, options = {}) {
    const subjectId = options.subjectId ? String(options.subjectId) : "";
    const key = subjectId ? `${classId}::${subjectId}` : String(classId);
    const query = subjectId ? `?subjectId=${encodeURIComponent(subjectId)}` : "";
    const fetchFresh = () => {
      if (this._classStudentsPending.has(key)) return this._classStudentsPending.get(key);
      const pending = this.request(`/api/classes/${encodeURIComponent(classId)}/students${query}`)
        .then(data => {
          this._classStudentsCache.set(key, { at: Date.now(), data });
          try { localStorage.setItem(this._studentsKey(key), JSON.stringify({ at: Date.now(), data })); } catch { /* ignore */ }
          return data;
        })
        .finally(() => this._classStudentsPending.delete(key));
      this._classStudentsPending.set(key, pending);
      return pending;
    };

    const mem = this._classStudentsCache.get(key);
    if (mem && Date.now() - mem.at < 12000) return mem.data;

    const persisted = mem ? mem.data : this._readStudentsCache(key);
    if (persisted) {
      fetchFresh().then(fresh => {
        if (typeof options.onFresh === "function" && JSON.stringify(fresh) !== JSON.stringify(persisted)) {
          options.onFresh(fresh);
        }
      }).catch(() => {});
      return persisted;
    }
    return fetchFresh();
  },

  async getClassSubjects(classId) {
    return this.request(`/api/classes/${encodeURIComponent(classId)}/subjects`);
  },

  async getClassRole(classId) {
    return this.request(`/api/classes/${encodeURIComponent(classId)}/role`);
  },

  async getStudent(studentId) {
    return this.request(`/api/students/${encodeURIComponent(studentId)}`);
  },

  async updateStudent(studentId, payload) {
    const data = await this.request(`/api/students/${encodeURIComponent(studentId)}`, {
      method: "PATCH",
      body: JSON.stringify(payload)
    });
    const cls = data?.student?.class_id;
    if (cls) this._clearStudentsCache(cls);
    return data;
  },

  async createStudent(payload) {
    const data = await this.request("/api/students", {
      method: "POST",
      body: JSON.stringify(payload)
    });
    if (payload?.class_id) this._clearStudentsCache(payload.class_id);
    return data;
  },

  async deleteStudent(studentId) {
    const data = await this.request(`/api/students/${encodeURIComponent(studentId)}`, {
      method: "DELETE"
    });
    if (data?.class_id) this._clearStudentsCache(data.class_id);
    this._classStudentsCache.clear();
    return data;
  },

  async setStudentAvatar(studentId, { image = null, remove = false, classId = null } = {}) {
    const data = await this.request(`/api/students/${encodeURIComponent(studentId)}/avatar`, {
      method: "PATCH",
      body: JSON.stringify({ image, remove })
    });
    const cls = classId || data?.student?.class_id;
    if (cls) this._clearStudentsCache(cls);
    return data;
  },

  async getStudentState(studentId) {
    return this.request(`/api/students/${encodeURIComponent(studentId)}/state`);
  },

  async saveStudentState(studentId, state) {
    return this.request(`/api/students/${encodeURIComponent(studentId)}/state`, {
      method: "PUT",
      body: JSON.stringify({ state })
    });
  },

  async getStudentDossier(studentId) {
    return this.request(`/api/students/${encodeURIComponent(studentId)}/dossier`);
  },

  async createGrade(payload) {
    return this.request("/api/grades", {
      method: "POST",
      body: JSON.stringify(payload)
    });
  },

  async getAssessments(subjectId = "") {
    const query = subjectId ? `?subject_id=${encodeURIComponent(subjectId)}` : "";
    return this.request(`/api/assessments${query}`);
  },

  async createAssessment(payload) {
    return this.request("/api/assessments", { method: "POST", body: JSON.stringify(payload) });
  },

  async deleteAssessment(id) {
    return this.request(`/api/assessments/${encodeURIComponent(id)}`, { method: "DELETE" });
  },

  async getAssessmentEntry(id) {
    return this.request(`/api/assessments/${encodeURIComponent(id)}/entry`);
  },

  async saveAssessmentEntries(id, payload) {
    return this.request(`/api/assessments/${encodeURIComponent(id)}/entries`, { method: "POST", body: JSON.stringify(payload) });
  },

  async createGradesBulk(payload) {
    return this.request("/api/grades/bulk", {
      method: "POST",
      body: JSON.stringify(payload)
    });
  },

  async createAbsencesBulk(payload) {
    return this.request("/api/absences/bulk", {
      method: "POST",
      body: JSON.stringify(payload)
    });
  },

  async createGroupActivities(payload) {
    return this.request("/api/group-entries/activities", { method: "POST", body: JSON.stringify(payload) });
  },

  async createGroupBehaviorNotes(payload) {
    return this.request("/api/group-entries/behavior-notes", { method: "POST", body: JSON.stringify(payload) });
  },

  async deleteGrade(gradeId) {
    return this.request(`/api/grades/${encodeURIComponent(gradeId)}`, {
      method: "DELETE"
    });
  },

  async upsertConcludedGrade(payload) {
    return this.request("/api/concluded-grades", {
      method: "POST",
      body: JSON.stringify(payload)
    });
  },

  async createActivity(payload) {
    return this.request("/api/activities", {
      method: "POST",
      body: JSON.stringify(payload)
    });
  },

  async createAbsence(payload) {
    return this.request("/api/absences", {
      method: "POST",
      body: JSON.stringify(payload)
    });
  },

  async syncLessonAbsences(payload) {
    return this.request("/api/lessons/absences", {
      method: "PUT",
      body: JSON.stringify(payload)
    });
  },

  getSupportTickets() { return this.request("/api/support/tickets"); },
  getSupportTicket(id) { return this.request(`/api/support/tickets/${encodeURIComponent(id)}`); },
  replySupportTicket(id, message) {
    return this.request(`/api/support/tickets/${encodeURIComponent(id)}/messages`, { method: "POST", body: JSON.stringify({ message }) });
  },
  setSupportTicketStatus(id, status) {
    return this.request(`/api/support/tickets/${encodeURIComponent(id)}`, { method: "PATCH", body: JSON.stringify({ status }) });
  },
  getSupportUnread() { return this.request("/api/support/unread"); },

  async updateAbsence(absenceId, payload) {
    return this.request(`/api/absences/${encodeURIComponent(absenceId)}`, {
      method: "PATCH",
      body: JSON.stringify(payload)
    });
  },

  async deleteAbsence(absenceId) {
    return this.request(`/api/absences/${encodeURIComponent(absenceId)}`, { method: "DELETE" });
  },

  async createBehaviorGrade(payload) {
    return this.request("/api/behavior/grades", {
      method: "POST",
      body: JSON.stringify(payload)
    });
  },

  async createBehaviorMeasure(payload) {
    return this.request("/api/behavior/measures", {
      method: "POST",
      body: JSON.stringify(payload)
    });
  },

  async createBehaviorNote(payload) {
    return this.request("/api/behavior/notes", {
      method: "POST",
      body: JSON.stringify(payload)
    });
  },

  async getWorkbook(classId, subjectId = "") {
    const query = new URLSearchParams({ classId });
    if (subjectId) query.set("subjectId", subjectId);
    return this.request(`/api/workbook?${query.toString()}`);
  },

  async sendSupportMessage(subject, message) {
    return this.request("/api/support", {
      method: "POST",
      body: JSON.stringify({ subject, message })
    });
  }
};

ELDNEVNIK_API.resizeImageFile = function (file, size = 320, quality = 0.85) {
  return new Promise((resolve, reject) => {
    if (!file || !/^image\//.test(file.type)) return reject(new Error("Изаберите фајл слике."));
    const url = URL.createObjectURL(file);
    const img = new Image();
    img.onload = () => {
      const side = Math.min(img.naturalWidth, img.naturalHeight);
      const sx = (img.naturalWidth - side) / 2;
      const sy = (img.naturalHeight - side) / 2;
      const canvas = document.createElement("canvas");
      canvas.width = canvas.height = size;
      const ctx = canvas.getContext("2d");
      ctx.fillStyle = "#ffffff";
      ctx.fillRect(0, 0, size, size);
      ctx.drawImage(img, sx, sy, side, side, 0, 0, size, size);
      URL.revokeObjectURL(url);
      resolve(canvas.toDataURL("image/jpeg", quality));
    };
    img.onerror = () => { URL.revokeObjectURL(url); reject(new Error("Слика не може да се учита.")); };
    img.src = url;
  });
};

window.ELDNEVNIK_API = ELDNEVNIK_API;
