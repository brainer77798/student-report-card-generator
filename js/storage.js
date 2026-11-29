/**
 * Student Grade & Report Card Generator
 * Persistence & Data Management Module (storage.js)
 * 
 * Handles LocalStorage caching, auto-save debounce, class roster storage,
 * and JSON/CSV import & export utilities.
 */

const StorageManager = (() => {
  // Gradebooks are stored per account:  gradeapp_class_v3_<accountId>
  // The pre-account key below is only read once, to migrate an existing gradebook
  // into the first account that gets created in this browser.
  const LEGACY_STORAGE_KEY = 'gradeapp_active_class_v2';
  const USER_KEY_PREFIX = 'gradeapp_class_v3_';
  const GRADING_SYSTEM_KEYS = ['standard', 'us', 'cbse', 'uk'];
  const TEMPLATE_KEYS = ['ivy', 'modern', 'stem'];

  // Currently signed-in account (set by the app after sign-in). Null = no account.
  let currentUserId = null;

  // Storage backend. Browsers use localStorage; tests can inject a fake.
  let backend = null;
  try {
    backend = (typeof window !== 'undefined' && window.localStorage) ? window.localStorage : null;
  } catch (e) {
    backend = null; // storage blocked (private mode / disabled cookies)
  }
  function setBackend(b) { backend = b; }

  // Default initial class demo data with realistic diverse students
  const DEFAULT_INITIAL_CLASS = {
    id: 'cls_apex_11a',
    name: 'Grade 11 - Advanced STEM Cohort',
    academicYear: '2026-2027',
    term: 'Fall Semester Final Examination',
    schoolName: 'Apex International Academy',
    schoolMotto: 'Excellence in Knowledge & Character',
    schoolAddress: '100 University Boulevard, Academic City',
    principalName: 'Dr. Evelyn Vance, Ph.D.',
    teacherName: 'Prof. Marcus Holloway',
    gradingSystem: 'standard', // 'standard', 'us', 'cbse', 'uk'
    passingPercentage: 40.0,
    enableWeights: false,
    reportCardTemplate: 'ivy', // 'ivy', 'modern', 'stem'
    students: [
      {
        id: 'std_101',
        name: 'Alexander Chen',
        rollNo: '2026-CS-101',
        className: 'Grade 11-A',
        term: 'Fall Semester Final',
        attendance: { present: 98, total: 100, percentage: 98.0 },
        behavior: { conduct: 'A+', effort: 'A+', teamwork: 'A' },
        subjects: [
          { id: 1, name: 'Advanced Mathematics', obtained: 98, max: 100, credits: 4 },
          { id: 2, name: 'AP Physics C', obtained: 94, max: 100, credits: 4 },
          { id: 3, name: 'Computer Science & AI', obtained: 100, max: 100, credits: 3 },
          { id: 4, name: 'Chemistry & Lab', obtained: 88, max: 100, credits: 3 },
          { id: 5, name: 'World Literature', obtained: 85, max: 100, credits: 2 }
        ]
      },
      {
        id: 'std_102',
        name: 'Samantha Rivera',
        rollNo: '2026-CS-102',
        className: 'Grade 11-A',
        term: 'Fall Semester Final',
        attendance: { present: 95, total: 100, percentage: 95.0 },
        behavior: { conduct: 'A', effort: 'A', teamwork: 'A+' },
        subjects: [
          { id: 1, name: 'Advanced Mathematics', obtained: 91, max: 100, credits: 4 },
          { id: 2, name: 'AP Physics C', obtained: 86, max: 100, credits: 4 },
          { id: 3, name: 'Computer Science & AI', obtained: 96, max: 100, credits: 3 },
          { id: 4, name: 'Chemistry & Lab', obtained: 79, max: 100, credits: 3 },
          { id: 5, name: 'World Literature', obtained: 92, max: 100, credits: 2 }
        ]
      },
      {
        id: 'std_103',
        name: 'Lucas Montgomery',
        rollNo: '2026-CS-103',
        className: 'Grade 11-A',
        term: 'Fall Semester Final',
        attendance: { present: 88, total: 100, percentage: 88.0 },
        behavior: { conduct: 'B+', effort: 'B', teamwork: 'B+' },
        subjects: [
          { id: 1, name: 'Advanced Mathematics', obtained: 72, max: 100, credits: 4 },
          { id: 2, name: 'AP Physics C', obtained: 64, max: 100, credits: 4 },
          { id: 3, name: 'Computer Science & AI', obtained: 85, max: 100, credits: 3 },
          { id: 4, name: 'Chemistry & Lab', obtained: 68, max: 100, credits: 3 },
          { id: 5, name: 'World Literature', obtained: 76, max: 100, credits: 2 }
        ]
      },
      {
        id: 'std_104',
        name: 'Maya Patel',
        rollNo: '2026-CS-104',
        className: 'Grade 11-A',
        term: 'Fall Semester Final',
        attendance: { present: 96, total: 100, percentage: 96.0 },
        behavior: { conduct: 'A', effort: 'A+', teamwork: 'A' },
        subjects: [
          { id: 1, name: 'Advanced Mathematics', obtained: 88, max: 100, credits: 4 },
          { id: 2, name: 'AP Physics C', obtained: 91, max: 100, credits: 4 },
          { id: 3, name: 'Computer Science & AI', obtained: 93, max: 100, credits: 3 },
          { id: 4, name: 'Chemistry & Lab', obtained: 95, max: 100, credits: 3 },
          { id: 5, name: 'World Literature', obtained: 89, max: 100, credits: 2 }
        ]
      },
      {
        id: 'std_105',
        name: 'Ethan Gallagher',
        rollNo: '2026-CS-105',
        className: 'Grade 11-A',
        term: 'Fall Semester Final',
        attendance: { present: 79, total: 100, percentage: 79.0 },
        behavior: { conduct: 'C+', effort: 'C', teamwork: 'B-' },
        subjects: [
          { id: 1, name: 'Advanced Mathematics', obtained: 48, max: 100, credits: 4 },
          { id: 2, name: 'AP Physics C', obtained: 34, max: 100, credits: 4 }, // Failed
          { id: 3, name: 'Computer Science & AI', obtained: 62, max: 100, credits: 3 },
          { id: 4, name: 'Chemistry & Lab', obtained: 51, max: 100, credits: 3 },
          { id: 5, name: 'World Literature', obtained: 58, max: 100, credits: 2 }
        ]
      }
    ]
  };

  // ------------------------------------------------------------------------
  // Data hygiene: anything read from storage / JSON / CSV is normalised so the UI
  // can never crash on a malformed or hand-edited record.
  // ------------------------------------------------------------------------
  function text(v, fallback = '') {
    return typeof v === 'string' ? v : (typeof v === 'number' ? String(v) : fallback);
  }

  function num(v, fallback = '') {
    if (v === '' || v === null || v === undefined) return fallback;
    const n = Number(v);
    return Number.isFinite(n) ? n : fallback;
  }

  function normalizeSubjects(rawSubjects) {
    const out = [];
    const usedIds = new Set();
    (Array.isArray(rawSubjects) ? rawSubjects : []).forEach((s) => {
      if (!s || typeof s !== 'object') return;
      let id = Number.isInteger(s.id) && s.id > 0 ? s.id : 0;
      if (!id || usedIds.has(id)) {
        id = out.reduce((m, x) => Math.max(m, x.id), 0) + 1;
        while (usedIds.has(id)) id++;
      }
      usedIds.add(id);
      const credits = num(s.credits, 1.0);
      out.push({
        id,
        name: text(s.name),
        obtained: num(s.obtained, ''),
        max: num(s.max, ''),
        credits: credits === '' || credits <= 0 ? 1.0 : credits
      });
    });
    return out;
  }

  function normalizeStudent(raw, index, usedIds) {
    const r = (raw && typeof raw === 'object') ? raw : {};
    let id = text(r.id) || `std_${Date.now().toString(36)}_${index}`;
    while (usedIds.has(id)) id += '_x';
    usedIds.add(id);

    let attendance = null;
    if (r.attendance && typeof r.attendance === 'object') {
      const total = num(r.attendance.total, '');
      const present = num(r.attendance.present, '');
      if (total !== '' && total > 0 && present !== '' && present >= 0) {
        attendance = {
          present,
          total,
          percentage: parseFloat(((present / total) * 100).toFixed(1))
        };
      }
    }

    return {
      id,
      name: text(r.name),
      rollNo: text(r.rollNo),
      className: text(r.className),
      term: text(r.term),
      schoolName: text(r.schoolName),
      attendance,
      behavior: (r.behavior && typeof r.behavior === 'object') ? r.behavior : null,
      subjects: normalizeSubjects(r.subjects)
    };
  }

  function normalizeSignature(v) {
    return (typeof v === 'string' && /^data:image\/png;base64,[A-Za-z0-9+/=]+$/.test(v) && v.length < 400000) ? v : null;
  }

  /**
   * Returns a clean class object, or null when the input is not a usable gradebook.
   */
  function normalizeClassData(raw) {
    if (!raw || typeof raw !== 'object' || !Array.isArray(raw.students)) return null;
    const defaults = DEFAULT_INITIAL_CLASS;
    const usedIds = new Set();
    const students = raw.students
      .filter(s => s && typeof s === 'object')
      .map((s, i) => normalizeStudent(s, i, usedIds));
    if (students.length === 0) return null;

    const pass = Number(raw.passingPercentage);
    return {
      id: text(raw.id, defaults.id) || defaults.id,
      name: text(raw.name, defaults.name) || defaults.name,
      academicYear: text(raw.academicYear, defaults.academicYear),
      term: text(raw.term, defaults.term) || defaults.term,
      schoolName: text(raw.schoolName, defaults.schoolName) || defaults.schoolName,
      schoolMotto: text(raw.schoolMotto, defaults.schoolMotto),
      schoolAddress: text(raw.schoolAddress, defaults.schoolAddress),
      principalName: text(raw.principalName, defaults.principalName),
      teacherName: text(raw.teacherName, defaults.teacherName),
      gradingSystem: GRADING_SYSTEM_KEYS.includes(raw.gradingSystem) ? raw.gradingSystem : 'standard',
      passingPercentage: Number.isFinite(pass) && pass >= 30 && pass <= 60 ? pass : 40.0,
      enableWeights: raw.enableWeights === true,
      reportCardTemplate: TEMPLATE_KEYS.includes(raw.reportCardTemplate) ? raw.reportCardTemplate : 'ivy',
      teacherSignature: normalizeSignature(raw.teacherSignature),
      principalSignature: normalizeSignature(raw.principalSignature),
      firstRun: raw.firstRun === true,
      students
    };
  }

  function cloneDefault() {
    return JSON.parse(JSON.stringify(DEFAULT_INITIAL_CLASS));
  }

  /** A completely empty gradebook (one blank student) for teachers who do not want the demo data. */
  function createBlankClass(overrides = {}) {
    const base = cloneDefault();
    return normalizeClassData({
      ...base,
      firstRun: true,
      name: overrides.name || 'My Class',
      schoolName: overrides.schoolName || 'My School',
      schoolMotto: '',
      schoolAddress: '',
      teacherName: overrides.teacherName || '',
      principalName: '',
      students: [{
        id: 'std_' + Date.now().toString(36),
        name: '',
        rollNo: '',
        className: '',
        term: '',
        attendance: null,
        subjects: [{ id: 1, name: 'Subject 1', obtained: '', max: 100, credits: 1.0 }]
      }]
    });
  }

  // ------------------------------------------------------------------------
  // Per-account persistence
  // ------------------------------------------------------------------------
  function setCurrentUser(userId) {
    currentUserId = userId || null;
  }

  function getCurrentUser() {
    return currentUserId;
  }

  function userKey(userId = currentUserId) {
    return userId ? USER_KEY_PREFIX + userId : null;
  }

  /**
   * Loads the signed-in account's gradebook.
   * Returns null when nothing has been saved yet (new account) so the caller can choose
   * what a fresh account starts with. If a saved record exists but is unreadable, the raw
   * text is kept under a "_corrupt_backup" key instead of being silently overwritten.
   */
  function loadActiveClass() {
    const key = userKey();
    if (!key || !backend) return null;
    let saved = null;
    try {
      saved = backend.getItem(key);
    } catch (e) {
      return null;
    }
    if (!saved) return null;
    try {
      const clean = normalizeClassData(JSON.parse(saved));
      if (clean) return clean;
    } catch (e) {
      console.warn('Failed to parse saved gradebook:', e);
    }
    try { backend.setItem(key + '_corrupt_backup', saved); } catch (e) { /* ignore */ }
    return null;
  }

  /**
   * Save the signed-in account's gradebook. Returns false (never throws) on failure,
   * e.g. when storage is full or blocked.
   */
  function saveActiveClass(classData) {
    const key = userKey();
    if (!key || !backend) return false;
    try {
      backend.setItem(key, JSON.stringify(classData));
      return true;
    } catch (e) {
      console.error('LocalStorage save error:', e);
      return false;
    }
  }

  /** Reset the signed-in account to the sample class. */
  function resetToDefault() {
    const fresh = cloneDefault();
    saveActiveClass(fresh);
    return fresh;
  }

  /** Remove everything stored for an account (used when an account is deleted). */
  function deleteUserData(userId) {
    try {
      if (backend && userId) {
        backend.removeItem(userKey(userId));
        backend.removeItem(userKey(userId) + '_corrupt_backup');
      }
    } catch (e) { /* ignore */ }
  }

  function hasLegacyData() {
    try {
      return !!(backend && backend.getItem(LEGACY_STORAGE_KEY));
    } catch (e) {
      return false;
    }
  }

  /**
   * Moves a pre-accounts gradebook into the given account (one-time migration).
   * Returns true when something was migrated.
   */
  function adoptLegacyData(userId) {
    if (!backend || !userId) return false;
    try {
      const saved = backend.getItem(LEGACY_STORAGE_KEY);
      if (!saved) return false;
      const clean = normalizeClassData(JSON.parse(saved));
      if (!clean) return false;
      backend.setItem(userKey(userId), JSON.stringify(clean));
      backend.removeItem(LEGACY_STORAGE_KEY);
      return true;
    } catch (e) {
      return false;
    }
  }

  /**
   * Parse a JSON backup (as produced by "JSON Backup"). Never throws.
   */
  function importClassFromJSON(jsonText) {
    let parsed;
    try {
      parsed = JSON.parse(jsonText);
    } catch (e) {
      return { success: false, error: 'That file is not valid JSON.' };
    }
    const clean = normalizeClassData(parsed);
    if (!clean) return { success: false, error: 'That file is not a valid gradebook backup (no students found).' };
    return { success: true, classData: clean };
  }

  // ------------------------------------------------------------------------
  // CSV export
  // ------------------------------------------------------------------------

  /**
   * Quote a CSV cell. Quotes are doubled, and text starting with = + - @ is prefixed
   * with an apostrophe so spreadsheet apps cannot execute it as a formula.
   */
  function csvCell(value, isText = true) {
    let s = value === null || value === undefined ? '' : String(value);
    if (isText && /^[=+\-@\t\r]/.test(s)) s = "'" + s;
    return `"${s.replace(/"/g, '""')}"`;
  }

  /**
   * Export roster to CSV string
   */
  function exportRosterToCSV(classData) {
    if (!classData || !classData.students || classData.students.length === 0) return '';

    // Collect all unique subject names
    const subjectNames = [];
    classData.students.forEach(std => {
      (std.subjects || []).forEach(sub => {
        if (!subjectNames.includes(sub.name)) subjectNames.push(sub.name);
      });
    });

    const headers = ['Student Name', 'Roll Number', 'Class', ...subjectNames];
    const rows = [headers.map(h => csvCell(h)).join(',')];

    classData.students.forEach(std => {
      const row = [
        csvCell(std.name),
        csvCell(std.rollNo),
        csvCell(std.className || classData.name)
      ];

      subjectNames.forEach(subName => {
        const found = (std.subjects || []).find(s => s.name === subName);
        if (found && found.obtained !== '' && found.max !== '') {
          row.push(csvCell(`${found.obtained}/${found.max}`, false));
        } else {
          row.push('""');
        }
      });

      rows.push(row.join(','));
    });

    return rows.join('\r\n');
  }

  return {
    setBackend,
    setCurrentUser,
    getCurrentUser,
    loadActiveClass,
    saveActiveClass,
    resetToDefault,
    createBlankClass,
    normalizeClassData,
    deleteUserData,
    hasLegacyData,
    adoptLegacyData,
    importClassFromJSON,
    exportRosterToCSV,
    csvCell
  };
})();

if (typeof module !== 'undefined' && module.exports) {
  module.exports = StorageManager;
}

