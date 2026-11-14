/**
 * Student Grade & Report Card Generator
 * Persistence & Data Management Module (storage.js)
 * 
 * Handles LocalStorage caching, auto-save debounce, class roster storage,
 * and JSON/CSV import & export utilities.
 */

const StorageManager = (() => {
  const STORAGE_KEY_ACTIVE_CLASS = 'gradeapp_active_class_v2';
  const STORAGE_KEY_CLASSES_LIST = 'gradeapp_classes_meta_v2';
  const STORAGE_KEY_PREFERENCES = 'gradeapp_prefs_v2';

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

  /**
   * Loads active class data from localStorage, falling back to default
   */
  function loadActiveClass() {
    try {
      const saved = localStorage.getItem(STORAGE_KEY_ACTIVE_CLASS);
      if (saved) {
        const parsed = JSON.parse(saved);
        if (parsed && Array.isArray(parsed.students) && parsed.students.length > 0) {
          return parsed;
        }
      }
    } catch (e) {
      console.warn('Failed to load active class from storage, using defaults:', e);
    }
    return JSON.parse(JSON.stringify(DEFAULT_INITIAL_CLASS));
  }

  /**
   * Save active class data to localStorage
   */
  function saveActiveClass(classData) {
    try {
      localStorage.setItem(STORAGE_KEY_ACTIVE_CLASS, JSON.stringify(classData));
      return true;
    } catch (e) {
      console.error('LocalStorage save error:', e);
      return false;
    }
  }

  /**
   * Reset to fresh default demo data
   */
  function resetToDefault() {
    const fresh = JSON.parse(JSON.stringify(DEFAULT_INITIAL_CLASS));
    saveActiveClass(fresh);
    return fresh;
  }

  /**
   * Export roster to CSV string
   */
  function exportRosterToCSV(classData) {
    if (!classData.students || classData.students.length === 0) return '';

    // Collect all unique subject names
    const subjectNames = [];
    classData.students.forEach(std => {
      std.subjects.forEach(sub => {
        if (!subjectNames.includes(sub.name)) subjectNames.push(sub.name);
      });
    });

    const headers = ['Student Name', 'Roll Number', 'Class', ...subjectNames];
    const rows = [headers.join(',')];

    classData.students.forEach(std => {
      const row = [
        `"${std.name}"`,
        `"${std.rollNo}"`,
        `"${std.className || classData.name}"`
      ];

      subjectNames.forEach(subName => {
        const found = std.subjects.find(s => s.name === subName);
        if (found) {
          row.push(`${found.obtained}/${found.max}`);
        } else {
          row.push('');
        }
      });

      rows.push(row.join(','));
    });

    return rows.join('\n');
  }

  return {
    loadActiveClass,
    saveActiveClass,
    resetToDefault,
    exportRosterToCSV
  };
})();

if (typeof module !== 'undefined' && module.exports) {
  module.exports = StorageManager;
}

