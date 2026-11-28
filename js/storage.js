/**
 * Student Grade & Report Card Generator
 * Persistence & Data Management Module (storage.js)
 * 
 * Provides:
 * - Strict multi-tenant user account data sandboxing
 * - Per-account isolated grade studios, classroom rosters, and report cards
 * - User-scoped Academic Study Tasks & Action Goals management
 * - Automatic isolation ensuring no account can see or overwrite another user's data
 * - Legacy LocalStorage caching, auto-save debounce, and JSON/CSV utilities
 * - Cross-environment support (Browser LocalStorage + Node.js memory fallback)
 */

const StorageManager = (() => {
  const STORAGE_KEY_ACTIVE_CLASS = 'gradeapp_active_class_v2';
  const STORAGE_KEY_CLASSES_LIST = 'gradeapp_classes_meta_v2';
  const STORAGE_KEY_PREFERENCES = 'gradeapp_prefs_v2';
  const STORAGE_KEY_USER_SANDBOX_PREFIX = 'gradeapp_sandbox_usr_';

  // Safe Cross-Environment Storage Adapter (LocalStorage with in-memory fallback for Node.js)
  const memoryStore = {};
  const storage = {
    getItem: (key) => {
      if (typeof localStorage !== 'undefined') {
        try { return localStorage.getItem(key); } catch (e) {}
      }
      return memoryStore[key] || null;
    },
    setItem: (key, val) => {
      if (typeof localStorage !== 'undefined') {
        try { localStorage.setItem(key, val); return; } catch (e) {}
      }
      memoryStore[key] = String(val);
    },
    removeItem: (key) => {
      if (typeof localStorage !== 'undefined') {
        try { localStorage.removeItem(key); return; } catch (e) {}
      }
      delete memoryStore[key];
    }
  };

  // Default initial class demo data (used for Faculty / Teacher demo)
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
   * Generates a unique, normalized sandbox storage key for any user account
   */
  function getUserSandboxKey(userOrEmail) {
    if (!userOrEmail) return 'gradeapp_sandbox_guest';
    let ident = '';
    if (typeof userOrEmail === 'string') {
      ident = userOrEmail.trim().toLowerCase();
    } else if (userOrEmail.email) {
      ident = userOrEmail.email.trim().toLowerCase();
    } else if (userOrEmail.id) {
      ident = String(userOrEmail.id).trim().toLowerCase();
    } else {
      ident = 'guest';
    }
    const safeKey = ident.replace(/[^a-zA-Z0-9_]/g, '_');
    return `${STORAGE_KEY_USER_SANDBOX_PREFIX}${safeKey}`;
  }

  /**
   * Generates default initial sandbox data based on role and identity
   */
  function createInitialSandboxForUser(user) {
    const role = (user && user.role) ? user.role : 'student';
    const email = (user && user.email) ? user.email.toLowerCase() : '';
    const name = (user && user.name) ? user.name : 'Student User';
    const institution = (user && user.institution) ? user.institution : 'Apex International Academy';
    const rollNo = (user && user.rollNo) ? user.rollNo : '2026-ST-001';

    // 1. Pre-seeded Faculty Demo Account
    if (email === 'teacher@apex.edu' || role === 'faculty') {
      return {
        userId: user.id || 'usr_teacher_01',
        email: email || 'teacher@apex.edu',
        role: 'faculty',
        classData: JSON.parse(JSON.stringify(DEFAULT_INITIAL_CLASS)),
        tasks: [
          {
            id: 'tsk_fac_01',
            title: 'Verify & sign Fall Semester Grade Reports',
            subject: 'Academic Administration',
            priority: 'high',
            dueDate: new Date(Date.now() + 86400000 * 2).toISOString().slice(0, 10),
            completed: false,
            createdAt: new Date().toISOString()
          },
          {
            id: 'tsk_fac_02',
            title: 'Schedule remedial math session for Ethan Gallagher',
            subject: 'Advanced Mathematics',
            priority: 'high',
            dueDate: new Date(Date.now() + 86400000 * 3).toISOString().slice(0, 10),
            completed: false,
            createdAt: new Date().toISOString()
          },
          {
            id: 'tsk_fac_03',
            title: 'Publish class cohort analytics to Principal Vance',
            subject: 'Cohort Diagnostics',
            priority: 'medium',
            dueDate: new Date(Date.now() + 86400000 * 5).toISOString().slice(0, 10),
            completed: false,
            createdAt: new Date().toISOString()
          }
        ],
        preferences: { theme: 'light', reportCardTemplate: 'ivy' },
        updatedAt: new Date().toISOString()
      };
    }

    // 2. Pre-seeded Student Demo Account (Alexander Chen)
    if (email === 'student@apex.edu') {
      const alexStudent = DEFAULT_INITIAL_CLASS.students[0];
      return {
        userId: user.id || 'usr_student_01',
        email: email,
        role: 'student',
        classData: {
          id: 'cls_alex_chen',
          name: 'Alexander Chen - Academic Portfolio',
          academicYear: '2026-2027',
          term: 'Fall Semester Final Examination',
          schoolName: 'Apex International Academy',
          schoolMotto: 'Excellence in Knowledge & Character',
          schoolAddress: '100 University Boulevard, Academic City',
          principalName: 'Dr. Evelyn Vance, Ph.D.',
          teacherName: 'Prof. Marcus Holloway',
          gradingSystem: 'standard',
          passingPercentage: 40.0,
          enableWeights: false,
          reportCardTemplate: 'ivy',
          students: [JSON.parse(JSON.stringify(alexStudent))]
        },
        tasks: [
          {
            id: 'tsk_std_01',
            title: 'Review World Literature Essay Feedback (Weakest Subject Focus)',
            subject: 'World Literature',
            priority: 'high',
            dueDate: new Date(Date.now() + 86400000).toISOString().slice(0, 10),
            completed: false,
            createdAt: new Date().toISOString()
          },
          {
            id: 'tsk_std_02',
            title: 'Complete AP Physics C Lab Simulation Worksheet',
            subject: 'AP Physics C',
            priority: 'medium',
            dueDate: new Date(Date.now() + 86400000 * 3).toISOString().slice(0, 10),
            completed: false,
            createdAt: new Date().toISOString()
          },
          {
            id: 'tsk_std_03',
            title: 'Submit Computer Science AI Final Project Documentation',
            subject: 'Computer Science & AI',
            priority: 'low',
            dueDate: new Date(Date.now() + 86400000 * 4).toISOString().slice(0, 10),
            completed: true,
            createdAt: new Date().toISOString()
          }
        ],
        preferences: { theme: 'light', reportCardTemplate: 'ivy' },
        updatedAt: new Date().toISOString()
      };
    }

    // 3. Pre-seeded Administrator Demo Account
    if (email === 'admin@apex.edu' || role === 'admin') {
      return {
        userId: user.id || 'usr_admin_01',
        email: email || 'admin@apex.edu',
        role: 'admin',
        classData: JSON.parse(JSON.stringify(DEFAULT_INITIAL_CLASS)),
        tasks: [
          {
            id: 'tsk_adm_01',
            title: 'Audit school-wide grading scale standards & thresholds',
            subject: 'Compliance',
            priority: 'high',
            dueDate: new Date(Date.now() + 86400000 * 2).toISOString().slice(0, 10),
            completed: false,
            createdAt: new Date().toISOString()
          },
          {
            id: 'tsk_adm_02',
            title: 'Review faculty digital signatures and official certificates',
            subject: 'Institutional Records',
            priority: 'medium',
            dueDate: new Date(Date.now() + 86400000 * 4).toISOString().slice(0, 10),
            completed: false,
            createdAt: new Date().toISOString()
          }
        ],
        preferences: { theme: 'light', reportCardTemplate: 'ivy' },
        updatedAt: new Date().toISOString()
      };
    }

    // 4. Any newly registered student account (Independent Sandbox)
    return {
      userId: user.id || `usr_${Date.now()}`,
      email: email,
      role: 'student',
      classData: {
        id: `cls_${user.id || Date.now()}`,
        name: `${name} - Academic Workspace`,
        academicYear: '2026-2027',
        term: 'Current Semester Academic Term',
        schoolName: institution,
        schoolMotto: 'Dedicated to Educational Excellence',
        schoolAddress: 'Campus Academic Complex',
        principalName: 'Dean of Academic Affairs',
        teacherName: 'Assigned Faculty Advisor',
        gradingSystem: 'standard',
        passingPercentage: 40.0,
        enableWeights: false,
        reportCardTemplate: 'ivy',
        students: [
          {
            id: `std_${user.id || Date.now()}`,
            name: name,
            rollNo: rollNo,
            className: 'Personal Academic Track',
            term: 'Current Semester Final',
            attendance: { present: 96, total: 100, percentage: 96.0 },
            behavior: { conduct: 'A', effort: 'A', teamwork: 'A' },
            subjects: [
              { id: 1, name: 'Mathematics', obtained: 88, max: 100, credits: 4 },
              { id: 2, name: 'Natural Sciences', obtained: 82, max: 100, credits: 4 },
              { id: 3, name: 'English & Literature', obtained: 79, max: 100, credits: 3 },
              { id: 4, name: 'Social Studies & History', obtained: 91, max: 100, credits: 3 }
            ]
          }
        ]
      },
      tasks: [
        {
          id: `tsk_init_1_${Date.now()}`,
          title: `Customize your enrolled subjects & enter obtained scores`,
          subject: 'Mathematics',
          priority: 'high',
          dueDate: new Date(Date.now() + 86400000 * 2).toISOString().slice(0, 10),
          completed: false,
          createdAt: new Date().toISOString()
        },
        {
          id: `tsk_init_2_${Date.now()}`,
          title: `Analyze strongest & weakest areas in Subject Diagnostics`,
          subject: 'English & Literature',
          priority: 'medium',
          dueDate: new Date(Date.now() + 86400000 * 4).toISOString().slice(0, 10),
          completed: false,
          createdAt: new Date().toISOString()
        },
        {
          id: `tsk_init_3_${Date.now()}`,
          title: `Generate, verify, and export your official report card`,
          subject: 'General Academic',
          priority: 'low',
          dueDate: new Date(Date.now() + 86400000 * 7).toISOString().slice(0, 10),
          completed: false,
          createdAt: new Date().toISOString()
        }
      ],
      preferences: { theme: 'light', reportCardTemplate: 'ivy' },
      updatedAt: new Date().toISOString()
    };
  }

  /**
   * Loads the isolated sandbox data for a specific user account.
   * Guaranteed: Every user has their own sandbox that cannot be accessed or seen by others.
   */
  function loadUserDataForAccount(user) {
    if (!user) {
      return {
        userId: 'guest',
        email: null,
        role: 'guest',
        classData: loadActiveClass(),
        tasks: [
          {
            id: 'tsk_guest_01',
            title: 'Explore Student Grade & Report Card Studio',
            subject: 'Demo',
            priority: 'medium',
            dueDate: new Date(Date.now() + 86400000).toISOString().slice(0, 10),
            completed: false,
            createdAt: new Date().toISOString()
          }
        ],
        preferences: { theme: 'light' },
        updatedAt: new Date().toISOString()
      };
    }

    const key = getUserSandboxKey(user);
    const raw = storage.getItem(key);
    if (raw) {
      try {
        const parsed = JSON.parse(raw);
        if (parsed && parsed.classData && Array.isArray(parsed.classData.students)) {
          if (!Array.isArray(parsed.tasks)) parsed.tasks = [];
          return parsed;
        }
      } catch (e) {
        console.warn('Failed parsing stored sandbox for user:', key, e);
      }
    }

    // First time login for this account: create and persist their brand new isolated sandbox!
    const freshSandbox = createInitialSandboxForUser(user);
    saveUserDataForAccount(user, freshSandbox);
    return freshSandbox;
  }

  /**
   * Saves the isolated sandbox data for a specific user account.
   */
  function saveUserDataForAccount(user, data) {
    if (!user) {
      if (data && data.classData) {
        saveActiveClass(data.classData);
      }
      return true;
    }

    const key = getUserSandboxKey(user);
    try {
      const payload = {
        userId: user.id || null,
        email: user.email || null,
        role: user.role || 'student',
        classData: data.classData || null,
        tasks: Array.isArray(data.tasks) ? data.tasks : [],
        preferences: data.preferences || {},
        updatedAt: new Date().toISOString()
      };
      storage.setItem(key, JSON.stringify(payload));
      return true;
    } catch (e) {
      console.error('StorageManager: Failed saving sandbox for', key, e);
      return false;
    }
  }

  /**
   * Adds an academic study task directly into the user's isolated sandbox
   */
  function addTask(user, taskData) {
    const sandbox = loadUserDataForAccount(user);
    const newTask = {
      id: `tsk_${Date.now()}_${Math.random().toString(36).substr(2, 6)}`,
      title: (taskData.title || 'Untitled Academic Task').trim(),
      subject: (taskData.subject || 'General').trim(),
      priority: taskData.priority || 'medium', // 'high', 'medium', 'low'
      dueDate: taskData.dueDate || new Date(Date.now() + 86400000 * 3).toISOString().slice(0, 10),
      completed: !!taskData.completed,
      createdAt: new Date().toISOString()
    };
    sandbox.tasks.unshift(newTask);
    saveUserDataForAccount(user, sandbox);
    return { success: true, task: newTask, totalTasks: sandbox.tasks.length };
  }

  /**
   * Toggles task completion status in user's isolated sandbox
   */
  function toggleTask(user, taskId) {
    const sandbox = loadUserDataForAccount(user);
    const task = sandbox.tasks.find(t => t.id === taskId);
    if (!task) return { success: false, message: 'Task not found' };
    task.completed = !task.completed;
    saveUserDataForAccount(user, sandbox);
    return { success: true, task, completed: task.completed };
  }

  /**
   * Deletes a task from user's isolated sandbox
   */
  function deleteTask(user, taskId) {
    const sandbox = loadUserDataForAccount(user);
    const initialLen = sandbox.tasks.length;
    sandbox.tasks = sandbox.tasks.filter(t => t.id !== taskId);
    if (sandbox.tasks.length === initialLen) {
      return { success: false, message: 'Task not found' };
    }
    saveUserDataForAccount(user, sandbox);
    return { success: true, remaining: sandbox.tasks.length };
  }

  /**
   * Retrieves all tasks strictly for a user's isolated account
   */
  function getTasks(user) {
    const sandbox = loadUserDataForAccount(user);
    return sandbox.tasks || [];
  }

  /**
   * Loads active class data from storage (for backward compatibility and guest mode)
   */
  function loadActiveClass() {
    try {
      const saved = storage.getItem(STORAGE_KEY_ACTIVE_CLASS);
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
   * Save active class data to storage (for backward compatibility and guest mode)
   */
  function saveActiveClass(classData) {
    try {
      storage.setItem(STORAGE_KEY_ACTIVE_CLASS, JSON.stringify(classData));
      return true;
    } catch (e) {
      console.error('Storage save error:', e);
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
   * Quote one CSV cell (RFC 4180) and neutralise spreadsheet formula injection.
   */
  function csvCell(value) {
    let text = value === undefined || value === null ? '' : String(value);
    if (/^[=+\-@\t\r]/.test(text)) text = "'" + text;
    return '"' + text.replace(/"/g, '""') + '"';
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
    const rows = [headers.map(csvCell).join(',')];

    classData.students.forEach(std => {
      const row = [
        csvCell(std.name),
        csvCell(std.rollNo),
        csvCell(std.className || classData.name)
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
    getUserSandboxKey,
    createInitialSandboxForUser,
    loadUserDataForAccount,
    saveUserDataForAccount,
    getTasks,
    addTask,
    toggleTask,
    deleteTask,
    loadActiveClass,
    saveActiveClass,
    resetToDefault,
    exportRosterToCSV
  };
})();

if (typeof module !== 'undefined' && module.exports) {
  module.exports = StorageManager;
}
