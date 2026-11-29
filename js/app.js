/**
 * Student Grade & Report Card Generator
 * Master Application Controller (app.js)
 *
 * - Sign-in gate (see auth.js / auth-ui.js): the gradebook only loads once an account is active
 * - Classroom Gradebook Roster management & cohort statistical analytics
 * - Single-student interactive studio with real-time reactive calculations
 * - Multi-template official report cards (Ivy Prestige, Modern Executive, STEM Apex)
 * - Real, scannable QR verification stamps (qrcode.js) tied to a SHA-256 record hash
 * - HTML5 Digital Signature Pad (pointer events, persisted per account)
 * - CSV roster import/export & JSON backup / restore
 * - Challenge Feature: Strongest & Weakest subject diagnostics with target deficits
 *
 * Every piece of user-supplied text is rendered with textContent / escaped, never as raw HTML.
 */

document.addEventListener('DOMContentLoaded', () => {
  // ==========================================================================
  // 1. Application State
  // ==========================================================================
  function safeStorageGet(key) {
    try { return window.localStorage.getItem(key); } catch (e) { return null; }
  }
  function safeStorageSet(key, value) {
    try { window.localStorage.setItem(key, value); } catch (e) { /* storage blocked */ }
  }

  const state = {
    user: null,
    classData: null,
    activeStudentIndex: 0,
    activeTab: 'studio-panel',
    theme: safeStorageGet('gradeapp_theme') === 'dark' ? 'dark' : 'light',
    searchFilter: '',
    saveFailed: false
  };

  const SAMPLE_PRESETS = {
    stem: [
      { name: 'Advanced Mathematics', max: 100, credits: 4 },
      { name: 'Physics & Lab', max: 100, credits: 4 },
      { name: 'Computer Science & AI', max: 100, credits: 3 },
      { name: 'Chemistry', max: 100, credits: 3 },
      { name: 'English Literature', max: 100, credits: 2 }
    ],
    humanities: [
      { name: 'World History', max: 100, credits: 3 },
      { name: 'English Literature', max: 100, credits: 3 },
      { name: 'Sociology & Ethics', max: 100, credits: 3 },
      { name: 'Economics', max: 100, credits: 3 },
      { name: 'Philosophy', max: 100, credits: 2 }
    ],
    cbse: [
      { name: 'English Core', max: 100, credits: 4 },
      { name: 'Mathematics', max: 100, credits: 4 },
      { name: 'Science & Technology', max: 100, credits: 4 },
      { name: 'Social Studies', max: 100, credits: 3 },
      { name: 'Second Language (Spanish)', max: 100, credits: 3 }
    ]
  };

  // ==========================================================================
  // 2. DOM references
  // ==========================================================================
  const $ = (id) => document.getElementById(id);

  const tabButtons = document.querySelectorAll('.tab-btn');
  const viewPanels = document.querySelectorAll('.view-panel');
  const themeToggleBtn = $('theme-toggle-btn');
  const themeIcon = $('theme-icon');
  const saveStatusIndicator = $('save-status-indicator');
  const settingsModalBtn = $('settings-modal-btn');
  const studentSelectorDropdown = $('student-selector-dropdown');
  const welcomeBanner = $('welcome-banner');

  // Studio inputs
  const studentNameInput = $('student-name');
  const studentRollInput = $('student-roll');
  const studentClassInput = $('student-class');
  const studentTermInput = $('student-term');
  const schoolNameInput = $('school-name');
  const studentAttPresentInput = $('student-att-present');
  const studentAttTotalInput = $('student-att-total');
  const errStudentName = $('err-student-name');
  const errStudentRoll = $('err-student-roll');
  const errAttPresent = $('err-att-present');
  const errAttTotal = $('err-att-total');

  // Subject table
  const subjectRowsContainer = $('subject-rows-container');
  const creditsTh = $('credits-th');
  const addSubjectBtn = $('add-subject-btn');
  const addSubjectBtnSec = $('add-subject-btn-secondary');
  const resetSubjectsBtn = $('reset-subjects-btn');
  const presetButtons = document.querySelectorAll('.preset-btn');
  const generateReportBtn = $('generate-report-btn');
  const toggleWeightsBtn = $('toggle-weights-btn');

  // Live dashboard
  const livePercentageEl = $('live-percentage');
  const liveMarksRatioEl = $('live-marks-ratio');
  const liveStatusPill = $('live-status-pill');
  const liveGradeEl = $('live-grade');
  const liveGpaEl = $('live-gpa');
  const liveGpaLabelEl = $('live-gpa-label');
  const liveTierEl = $('live-tier');
  const livePassCountEl = $('live-pass-count');
  const strongestNameEl = $('strongest-name');
  const strongestPctEl = $('strongest-pct');
  const strongestAdviceEl = $('strongest-advice');
  const weakestNameEl = $('weakest-name');
  const weakestPctEl = $('weakest-pct');
  const weakestAdviceEl = $('weakest-advice');
  const liveSubjectBarsContainer = $('live-subject-bars');

  // Roster
  const rosterTableBody = $('roster-table-body');
  const rosterSearchInput = $('roster-search-input');
  const addStudentRosterBtn = $('add-student-roster-btn');
  const exportCsvBtn = $('export-csv-btn');
  const importCsvBtn = $('import-csv-btn');
  const restoreJsonBtn = $('restore-json-btn');
  const csvFileInput = $('csv-file-input');
  const jsonFileInput = $('json-file-input');
  const batchPrintBtn = $('batch-print-btn');
  const cohortAvgEl = $('cohort-avg');
  const cohortMedianEl = $('cohort-median');
  const cohortPassRateEl = $('cohort-pass-rate');
  const cohortTopScorerEl = $('cohort-top-scorer');
  const cohortCountEl = $('cohort-count');
  const histogramBarsContainer = $('histogram-bars');

  // Report card
  const printableReportCard = $('printable-report-card');
  const batchPrintContainer = $('batch-print-container');
  const rcBackBtn = $('rc-back-btn');
  const rcPrintBtn = $('rc-print-btn');
  const rcCopyBtn = $('rc-copy-btn');
  const rcExportJsonBtn = $('rc-export-json-btn');
  const tplSelectDropdown = $('template-select-dropdown');
  const remarksToneDropdown = $('remarks-tone-dropdown');

  // Settings & signature modals
  const settingsModal = $('settings-modal');
  const closeSettingsModalBtn = $('close-settings-modal-btn');
  const saveSettingsBtn = $('save-settings-btn');
  const resetDemoClassBtn = $('reset-demo-class-btn');
  const blankClassBtn = $('blank-class-btn');
  const sigModal = $('signature-modal');
  const closeSigModalBtn = $('close-sig-modal-btn');
  const clearSigPadBtn = $('clear-sig-pad-btn');
  const removeSigBtn = $('remove-sig-btn');
  const applySigBtn = $('apply-sig-btn');
  const sigCanvas = $('signature-canvas');
  const openTeacherSigBtn = $('open-teacher-sig-btn');
  const openPrincipalSigBtn = $('open-principal-sig-btn');

  const cfg = {
    schoolName: $('cfg-school-name'),
    schoolMotto: $('cfg-school-motto'),
    className: $('cfg-class-name'),
    term: $('cfg-term'),
    teacherName: $('cfg-teacher-name'),
    principalName: $('cfg-principal-name'),
    gradingSystem: $('cfg-grading-system'),
    passThreshold: $('cfg-pass-threshold')
  };

  // ==========================================================================
  // 3. Small helpers
  // ==========================================================================
  function escapeHtml(value) {
    if (value === null || value === undefined) return '';
    const map = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#039;' };
    return String(value).replace(/[&<>"']/g, m => map[m]);
  }

  /** Create an element with optional class / text (text is always set via textContent). */
  function el(tag, className, text) {
    const node = document.createElement(tag);
    if (className) node.className = className;
    if (text !== undefined && text !== null) node.textContent = text;
    return node;
  }

  function showToast(message, duration = 2800) {
    let container = document.querySelector('.toast-container');
    if (!container) {
      container = el('div', 'toast-container');
      container.setAttribute('role', 'status');
      container.setAttribute('aria-live', 'polite');
      document.body.appendChild(container);
    }
    const toast = el('div', 'toast', message); // textContent: names can never inject markup
    container.appendChild(toast);
    setTimeout(() => {
      toast.style.opacity = '0';
      toast.style.transition = 'opacity 0.3s ease';
      setTimeout(() => toast.remove(), 300);
    }, duration);
  }

  function safeFileName(text, fallback = 'gradebook') {
    const cleaned = String(text || '').trim().replace(/[^\w\-]+/g, '_').replace(/^_+|_+$/g, '');
    return cleaned || fallback;
  }

  function downloadBlob(blob, filename) {
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = filename;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  }

  function formatNumber(n) {
    return Number.isFinite(n) ? String(parseFloat(n.toFixed(2))) : '-';
  }

  // ==========================================================================
  // 4. Data accessors
  // ==========================================================================
  function newBlankStudent(templateSubjects) {
    const subjects = (templateSubjects && templateSubjects.length
      ? templateSubjects
      : [{ name: 'Subject 1', max: 100, credits: 1.0 }]
    ).map((s, i) => ({
      id: i + 1,
      name: s.name,
      obtained: '',
      max: s.max === '' || s.max === undefined ? 100 : s.max,
      credits: s.credits || 1.0
    }));
    return {
      id: 'std_' + Date.now().toString(36) + Math.random().toString(36).slice(2, 6),
      name: '',
      rollNo: '',
      className: '',
      term: '',
      schoolName: '',
      attendance: null,
      behavior: null,
      subjects
    };
  }

  function getCurrentStudent() {
    const cd = state.classData;
    if (!cd.students || cd.students.length === 0) {
      cd.students = [newBlankStudent()];
      state.activeStudentIndex = 0;
    }
    if (state.activeStudentIndex < 0 || state.activeStudentIndex >= cd.students.length) {
      state.activeStudentIndex = 0;
    }
    const student = cd.students[state.activeStudentIndex];
    if (!Array.isArray(student.subjects) || student.subjects.length === 0) {
      student.subjects = [{ id: 1, name: 'Subject 1', obtained: '', max: 100, credits: 1.0 }];
    }
    return student;
  }

  /** Per-student values win; class-level settings are the defaults. */
  function resolveStudentInfo(student) {
    const cd = state.classData;
    return {
      ...student,
      className: student.className || cd.name,
      term: student.term || cd.term,
      schoolName: student.schoolName || cd.schoolName
    };
  }

  /** Subjects with valid, complete marks - the only ones allowed into calculations. */
  function getGradableSubjects(student) {
    return (student.subjects || []).filter(s => {
      const r = FormValidator.validateSubjectRow(s);
      return !r.errors.obtained && !r.errors.max;
    });
  }

  function reportOptions(extra = {}) {
    const cd = state.classData;
    return {
      systemKey: cd.gradingSystem || 'standard',
      passingPercentage: cd.passingPercentage || 40.0,
      useWeights: !!cd.enableWeights,
      ...extra
    };
  }

  function buildReport(student, extra = {}) {
    return GradeCalculator.generateReportCard(
      resolveStudentInfo(student),
      getGradableSubjects(student),
      reportOptions(extra)
    );
  }

  function currentTone() {
    return remarksToneDropdown ? remarksToneDropdown.value : 'balanced';
  }

  function gpaLabel() {
    return state.classData.enableWeights ? 'Weighted GPA' : 'GPA';
  }

  function displayName(student) {
    return (student.name && student.name.trim()) || '(unnamed student)';
  }

  // ==========================================================================
  // 5. Sign-in bootstrap
  // ==========================================================================
  function enterApp(user, info) {
    state.user = user;
    StorageManager.setCurrentUser(user.id);

    if (info.isNew && info.isFirstAccount && StorageManager.hasLegacyData()) {
      // Gradebook created before accounts existed: hand it to the first account.
      if (StorageManager.adoptLegacyData(user.id)) {
        setTimeout(() => showToast('✓ Your existing gradebook was moved into this account.', 4500), 400);
      }
    }

    let loaded = StorageManager.loadActiveClass();
    if (!loaded) {
      loaded = StorageManager.createBlankClass({ schoolName: user.school, teacherName: user.name });
      StorageManager.saveActiveClass(loaded);
    }
    state.classData = loaded;
    state.activeStudentIndex = 0;

    applyTheme(state.theme);
    const nameEl = $('welcome-name');
    if (nameEl) nameEl.textContent = user.name ? `, ${user.name.split(' ')[0]}` : '';

    refreshAll();
    if (info.isNew) showToast(`Welcome, ${user.name.split(' ')[0]}! Your account is ready.`, 3500);
  }

  function refreshAll() {
    syncStudentDropdown();
    loadStudentIntoStudio(getCurrentStudent());
    renderRosterTable();
    updateLiveDashboard();
    if (tplSelectDropdown) tplSelectDropdown.value = state.classData.reportCardTemplate || 'ivy';
    updateWelcomeBanner();
    updateSignatureButtons();
    if (state.activeTab === 'report-card-panel') populateReportCard();
  }

  function updateWelcomeBanner() {
    if (welcomeBanner) welcomeBanner.hidden = !(state.classData && state.classData.firstRun);
  }

  function dismissWelcome() {
    if (state.classData.firstRun) {
      state.classData.firstRun = false;
      triggerAutoSave();
    }
    updateWelcomeBanner();
  }

  // ==========================================================================
  // 6. Tab switching
  // ==========================================================================
  function switchTab(targetId) {
    state.activeTab = targetId;

    tabButtons.forEach(btn => {
      const isTarget = btn.getAttribute('data-target') === targetId;
      btn.classList.toggle('active', isTarget);
      btn.setAttribute('aria-selected', String(isTarget));
    });

    viewPanels.forEach(panel => {
      panel.classList.toggle('active', panel.id === targetId);
    });

    if (targetId === 'report-card-panel') {
      populateReportCard();
    } else if (targetId === 'roster-panel') {
      renderRosterTable();
    }
    window.scrollTo({ top: 0, behavior: 'auto' });
  }

  tabButtons.forEach(btn => {
    btn.addEventListener('click', () => switchTab(btn.getAttribute('data-target')));
  });

  rcBackBtn?.addEventListener('click', () => switchTab('studio-panel'));

  generateReportBtn?.addEventListener('click', () => {
    const studentValid = validateStudentFields();
    const subjectsValid = validateSubjectInputs();

    if (!studentValid || !subjectsValid) {
      showToast('⚠️ Please correct the highlighted errors before generating the report card.', 3800);
      const firstBad = document.querySelector('#studio-panel .is-invalid');
      if (firstBad) firstBad.focus();
      return;
    }
    switchTab('report-card-panel');
  });

  // ==========================================================================
  // 7. Student dropdown & studio form
  // ==========================================================================
  function syncStudentDropdown() {
    if (!studentSelectorDropdown) return;
    studentSelectorDropdown.innerHTML = '';
    state.classData.students.forEach((std, idx) => {
      const opt = document.createElement('option');
      opt.value = String(idx);
      opt.textContent = `${displayName(std)}${std.rollNo ? ` (${std.rollNo})` : ''}`;
      if (idx === state.activeStudentIndex) opt.selected = true;
      studentSelectorDropdown.appendChild(opt);
    });
  }

  studentSelectorDropdown?.addEventListener('change', (e) => {
    const nextIdx = parseInt(e.target.value, 10);
    if (Number.isNaN(nextIdx) || !state.classData.students[nextIdx]) return;
    saveCurrentStudioToStudent();
    state.activeStudentIndex = nextIdx;
    loadStudentIntoStudio(getCurrentStudent());
    updateLiveDashboard();
    if (state.activeTab === 'report-card-panel') populateReportCard();
    showToast(`Switched to student: ${displayName(getCurrentStudent())}`);
  });

  function loadStudentIntoStudio(student) {
    const cd = state.classData;
    studentNameInput.value = student.name || '';
    studentRollInput.value = student.rollNo || '';
    studentClassInput.value = student.className || cd.name || '';
    studentTermInput.value = student.term || cd.term || '';
    schoolNameInput.value = student.schoolName || cd.schoolName || '';
    studentAttPresentInput.value = student.attendance ? student.attendance.present : '';
    studentAttTotalInput.value = student.attendance ? student.attendance.total : '';

    [errStudentName, errStudentRoll, errAttPresent, errAttTotal].forEach(e => { if (e) e.textContent = ''; });
    [studentNameInput, studentRollInput, studentAttPresentInput, studentAttTotalInput].forEach(i => i.classList.remove('is-invalid'));

    renderSubjectRows();
  }

  /** Store a studio value only when it differs from the class default, so Settings changes still flow through. */
  function overrideOrBlank(value, classDefault) {
    const v = value.trim();
    return v === (classDefault || '') ? '' : v;
  }

  function saveCurrentStudioToStudent() {
    const cd = state.classData;
    const student = getCurrentStudent();
    student.name = studentNameInput.value.trim();
    student.rollNo = studentRollInput.value.trim();
    student.className = overrideOrBlank(studentClassInput.value, cd.name);
    student.term = overrideOrBlank(studentTermInput.value, cd.term);
    student.schoolName = overrideOrBlank(schoolNameInput.value, cd.schoolName);

    const att = FormValidator.validateAttendance(studentAttPresentInput.value, studentAttTotalInput.value);
    const blank = studentAttPresentInput.value === '' && studentAttTotalInput.value === '';
    if (!blank && att.isValid) {
      const p = parseFloat(studentAttPresentInput.value);
      const t = parseFloat(studentAttTotalInput.value);
      student.attendance = { present: p, total: t, percentage: parseFloat(((p / t) * 100).toFixed(1)) };
    } else {
      student.attendance = null;
    }

    triggerAutoSave();
  }

  [studentNameInput, studentRollInput, studentClassInput, studentTermInput, schoolNameInput, studentAttPresentInput, studentAttTotalInput].forEach(inp => {
    inp?.addEventListener('input', () => {
      saveCurrentStudioToStudent();
      validateStudentFields();
      updateLiveDashboard();
      syncStudentDropdown();
    });
  });

  function setFieldError(input, errEl, message) {
    if (errEl) errEl.textContent = message || '';
    if (input) {
      input.classList.toggle('is-invalid', !!message);
      input.setAttribute('aria-invalid', message ? 'true' : 'false');
    }
  }

  function validateStudentFields() {
    const student = getCurrentStudent();
    const res = FormValidator.validateStudentInfo(student);
    const rollClash = !res.errors.rollNo
      ? FormValidator.validateRollUnique(student.rollNo, state.classData.students, state.activeStudentIndex)
      : '';
    const att = FormValidator.validateAttendance(studentAttPresentInput.value, studentAttTotalInput.value);

    setFieldError(studentNameInput, errStudentName, res.errors.name);
    setFieldError(studentRollInput, errStudentRoll, res.errors.rollNo || rollClash);
    setFieldError(studentAttPresentInput, errAttPresent, att.errors.present);
    setFieldError(studentAttTotalInput, errAttTotal, att.errors.total);

    return res.isValid && !rollClash && att.isValid;
  }

  // ==========================================================================
  // 8. Subject rows
  // ==========================================================================
  function renderSubjectRows() {
    subjectRowsContainer.innerHTML = '';
    const student = getCurrentStudent();
    const showCredits = !!state.classData.enableWeights;

    if (creditsTh) creditsTh.style.display = showCredits ? '' : 'none';
    if (toggleWeightsBtn) {
      toggleWeightsBtn.textContent = showCredits ? '⚖️ Weights: ON' : '⚖️ Weights: OFF';
      toggleWeightsBtn.classList.toggle('active', showCredits);
      toggleWeightsBtn.setAttribute('aria-pressed', String(showCredits));
    }

    student.subjects.forEach((subj) => {
      const tr = document.createElement('tr');
      tr.className = 'subject-row';
      tr.dataset.id = String(subj.id);

      const hasMarks = typeof subj.obtained === 'number' && typeof subj.max === 'number' && subj.max > 0;
      const pct = hasMarks ? Math.min(100, Math.max(0, (subj.obtained / subj.max) * 100)) : 0;
      const id = escapeHtml(subj.id);
      const creditField = showCredits
        ? `<td style="width: 14%;">
            <input type="number" step="0.5" min="0.1" max="20" class="form-control subj-input-credits" data-id="${id}" value="${escapeHtml(subj.credits === '' ? '' : subj.credits)}" placeholder="Credits" aria-label="Credits">
            <div class="feedback-error subj-err-credits" data-id="${id}"></div>
           </td>`
        : '';

      tr.innerHTML = `
        <td style="${showCredits ? 'width: 30%;' : 'width: 42%;'}">
          <input type="text" class="form-control subj-input-name" data-id="${id}" value="${escapeHtml(subj.name)}" placeholder="Subject Name" maxlength="60" aria-label="Subject name">
          <div class="feedback-error subj-err-name" data-id="${id}"></div>
          <div class="subject-progress">
            <div class="subject-progress-fill" style="width: ${pct.toFixed(1)}%;"></div>
          </div>
        </td>
        <td style="width: 22%;">
          <input type="number" step="any" min="0" max="1000" class="form-control subj-input-obtained" data-id="${id}" value="${escapeHtml(subj.obtained)}" placeholder="Obtained" aria-label="Marks obtained">
          <div class="feedback-error subj-err-obtained" data-id="${id}"></div>
        </td>
        <td style="width: 22%;">
          <input type="number" step="any" min="1" max="1000" class="form-control subj-input-max" data-id="${id}" value="${escapeHtml(subj.max)}" placeholder="Max (100)" aria-label="Maximum marks">
          <div class="feedback-error subj-err-max" data-id="${id}"></div>
        </td>
        ${creditField}
        <td style="width: 14%; text-align: right;">
          <button type="button" class="btn btn-danger-outline btn-sm delete-subj-btn" data-id="${id}" title="Delete Subject" aria-label="Delete subject">
            🗑️
          </button>
        </td>
      `;

      subjectRowsContainer.appendChild(tr);
    });
  }

  // Event delegation: handlers survive re-renders and are attached exactly once.
  subjectRowsContainer.addEventListener('input', (e) => {
    if (e.target.matches('.subj-input-name, .subj-input-obtained, .subj-input-max, .subj-input-credits')) {
      handleSubjectInputChange(e);
    }
  });

  subjectRowsContainer.addEventListener('click', (e) => {
    const btn = e.target.closest('.delete-subj-btn');
    if (!btn) return;
    const id = parseInt(btn.dataset.id, 10);
    const student = getCurrentStudent();
    if (student.subjects.length <= 1) {
      showToast('⚠️ A student needs at least one subject. Edit it instead, or use Reset.', 3200);
      return;
    }
    student.subjects = student.subjects.filter(s => s.id !== id);
    renderSubjectRows();
    updateLiveDashboard();
    triggerAutoSave();
  });

  function handleSubjectInputChange(e) {
    const id = parseInt(e.target.dataset.id, 10);
    const student = getCurrentStudent();
    const subj = student.subjects.find(s => s.id === id);
    if (!subj) return;

    const row = e.target.closest('tr');
    const obtainedVal = row.querySelector('.subj-input-obtained').value;
    const maxVal = row.querySelector('.subj-input-max').value;
    const creditsInput = row.querySelector('.subj-input-credits');

    subj.name = row.querySelector('.subj-input-name').value;
    subj.obtained = obtainedVal === '' ? '' : parseFloat(obtainedVal);
    subj.max = maxVal === '' ? '' : parseFloat(maxVal);
    if (creditsInput) {
      subj.credits = creditsInput.value === '' ? '' : parseFloat(creditsInput.value);
    }

    const progressFill = row.querySelector('.subject-progress-fill');
    if (progressFill) {
      const ok = typeof subj.obtained === 'number' && typeof subj.max === 'number' && subj.max > 0;
      progressFill.style.width = ok ? `${Math.min(100, Math.max(0, (subj.obtained / subj.max) * 100))}%` : '0%';
    }

    validateSubjectInputs();
    updateLiveDashboard();
    triggerAutoSave();
  }

  function validateSubjectInputs() {
    const student = getCurrentStudent();
    const res = FormValidator.validateAllSubjects(student.subjects);

    document.querySelectorAll('.subject-row .feedback-error').forEach(el => { el.textContent = ''; });
    document.querySelectorAll('.subject-row input').forEach(inp => {
      inp.classList.remove('is-invalid');
      inp.setAttribute('aria-invalid', 'false');
    });

    (res.rowErrors || []).forEach((err, idx) => {
      const subj = student.subjects[idx];
      if (!subj) return;
      const row = document.querySelector(`.subject-row[data-id="${subj.id}"]`);
      if (!row) return;
      [['name', 'name'], ['obtained', 'obtained'], ['max', 'max'], ['credits', 'credits']].forEach(([field, cls]) => {
        if (!err[field]) return;
        const msg = row.querySelector(`.subj-err-${cls}`);
        const inp = row.querySelector(`.subj-input-${cls}`);
        if (msg) msg.textContent = err[field];
        if (inp) {
          inp.classList.add('is-invalid');
          inp.setAttribute('aria-invalid', 'true');
        }
      });
    });

    return res.isValid;
  }

  function nextSubjectName(student) {
    const used = new Set(student.subjects.map(s => String(s.name || '').trim().toLowerCase()));
    let n = student.subjects.length + 1;
    while (used.has(`subject ${n}`)) n++;
    return `Subject ${n}`;
  }

  function addNewSubject() {
    const student = getCurrentStudent();
    if (student.subjects.length >= 30) {
      showToast('⚠️ A student can have at most 30 subjects.', 3000);
      return;
    }
    const nextId = student.subjects.reduce((max, s) => Math.max(max, s.id || 0), 0) + 1;
    student.subjects.push({
      id: nextId,
      name: nextSubjectName(student),
      obtained: '',
      max: 100,
      credits: 1.0
    });
    renderSubjectRows();
    updateLiveDashboard();
    triggerAutoSave();

    const newName = subjectRowsContainer.querySelector(`.subject-row[data-id="${nextId}"] .subj-input-name`);
    if (newName) {
      newName.focus();
      newName.select();
    }
  }

  addSubjectBtn?.addEventListener('click', addNewSubject);
  addSubjectBtnSec?.addEventListener('click', addNewSubject);

  toggleWeightsBtn?.addEventListener('click', () => {
    state.classData.enableWeights = !state.classData.enableWeights;
    renderSubjectRows();
    validateSubjectInputs();
    updateLiveDashboard();
    triggerAutoSave();
    showToast(state.classData.enableWeights
      ? 'Credit hours & weighting enabled - GPA is now credit-weighted.'
      : 'Credit hours disabled - every subject counts equally.');
  });

  function studentHasEnteredMarks(student) {
    return student.subjects.some(s => s.obtained !== '' && s.obtained !== null && s.obtained !== undefined);
  }

  presetButtons.forEach(btn => {
    btn.addEventListener('click', () => {
      const presetKey = btn.dataset.preset;
      const preset = SAMPLE_PRESETS[presetKey];
      const student = getCurrentStudent();
      if (!preset) return;

      if (studentHasEnteredMarks(student) &&
          !window.confirm('Loading a preset replaces this student\'s current subjects and marks. Continue?')) {
        return;
      }

      student.subjects = preset.map((item, idx) => ({
        id: idx + 1,
        name: item.name,
        obtained: '', // a preset is a subject template: marks must come from the teacher
        max: item.max,
        credits: item.credits
      }));
      renderSubjectRows();
      updateLiveDashboard();
      triggerAutoSave();
      showToast(`Loaded ${btn.textContent.trim()} subjects - now enter the marks obtained.`, 3500);
      const firstMarks = subjectRowsContainer.querySelector('.subj-input-obtained');
      if (firstMarks) firstMarks.focus();
    });
  });

  resetSubjectsBtn?.addEventListener('click', () => {
    const student = getCurrentStudent();
    if (studentHasEnteredMarks(student) &&
        !window.confirm('Remove all subjects and marks for this student?')) {
      return;
    }
    student.subjects = [{ id: 1, name: 'Subject 1', obtained: '', max: 100, credits: 1.0 }];
    renderSubjectRows();
    updateLiveDashboard();
    triggerAutoSave();
  });

  // ==========================================================================
  // 9. Live dashboard
  // ==========================================================================
  function updateLiveDashboard() {
    const student = getCurrentStudent();
    const report = buildReport(student);

    livePercentageEl.textContent = `${report.summary.overallPercentage.toFixed(2)}%`;
    liveMarksRatioEl.textContent = `${formatNumber(report.summary.totalObtained)} / ${formatNumber(report.summary.totalMax)} Total Marks`;

    liveStatusPill.textContent = report.summary.statusBadge;
    liveStatusPill.className = `status-pill ${report.summary.statusClass}`;

    liveGradeEl.textContent = report.summary.overallGrade;
    liveGpaEl.textContent = report.summary.subjectCount ? report.summary.weightedGpa.toFixed(2) : '-';
    if (liveGpaLabelEl) liveGpaLabelEl.textContent = gpaLabel();
    liveTierEl.textContent = report.summary.overallLabel;

    const passedCount = report.subjects.filter(s => s.isPassed).length;
    livePassCountEl.textContent = `${passedCount} / ${report.subjects.length}`;

    updateChallengeDiagnostics(report.insights);
    renderSubjectBars(report.subjects, report.summary.overallPercentage);
  }

  function updateChallengeDiagnostics(insights) {
    if (!insights || !insights.strongest || insights.strongest.length === 0) {
      strongestNameEl.textContent = 'None';
      strongestPctEl.textContent = '--%';
      strongestAdviceEl.textContent = 'Enter valid marks to calculate strengths.';
      weakestNameEl.textContent = 'None';
      weakestPctEl.textContent = '--%';
      weakestAdviceEl.textContent = 'Enter valid marks to calculate focus areas.';
      return;
    }

    if (insights.isUniform) {
      const single = insights.strongest.length === 1 && insights.weakest.length === 1 && insights.strongest[0] === insights.weakest[0];
      strongestNameEl.textContent = single ? insights.strongest[0].name : 'All Subjects Equal';
      strongestPctEl.textContent = `${insights.highestPercentage}%`;
      strongestAdviceEl.textContent = insights.recommendations.strengthTip;

      weakestNameEl.textContent = single ? insights.weakest[0].name : 'All Subjects Equal';
      weakestPctEl.textContent = `${insights.lowestPercentage}%`;
      weakestAdviceEl.textContent = insights.recommendations.weaknessTip;
      return;
    }

    strongestNameEl.textContent = insights.strongest.map(s => `${s.name} (${s.percentage}%)`).join(', ');
    strongestPctEl.textContent = `${insights.highestPercentage}%`;
    strongestAdviceEl.textContent = insights.recommendations.strengthTip;

    weakestNameEl.textContent = insights.weakest.map(s => `${s.name} (${s.percentage}%)`).join(', ');
    weakestPctEl.textContent = `${insights.lowestPercentage}%`;
    weakestAdviceEl.textContent = `${insights.recommendations.weaknessTip} ${insights.recommendations.actionPlan}`;
  }

  function renderSubjectBars(subjects, overallPct) {
    liveSubjectBarsContainer.innerHTML = '';
    if (!subjects || subjects.length === 0) {
      const empty = el('span', '', 'No valid subject marks yet');
      empty.style.fontSize = '0.75rem';
      empty.style.color = 'var(--text-subtle)';
      liveSubjectBarsContainer.appendChild(empty);
      return;
    }

    subjects.forEach(sub => {
      const barItem = el('div');
      barItem.style.cssText = 'display:flex;flex-direction:column;gap:0.2rem;';

      const dev = sub.deviation !== undefined ? sub.deviation : (sub.percentage - overallPct);
      const devText = `${dev >= 0 ? '+' : ''}${dev.toFixed(1)}% vs avg`;
      const devColor = dev >= 0 ? 'var(--success-primary)' : 'var(--danger-primary)';
      const pctColor = sub.isPassed ? 'var(--primary-600)' : 'var(--danger-primary)';

      barItem.innerHTML = `
        <div style="display: flex; justify-content: space-between; font-size: 0.775rem;">
          <span style="font-weight: 600; color: var(--text-main);">${escapeHtml(sub.name)}</span>
          <div style="display: flex; gap: 0.4rem; align-items: center;">
            <span style="color: ${devColor}; font-size: 0.68rem; font-weight: 700;">${escapeHtml(devText)}</span>
            <span style="font-weight: 700; color: ${pctColor};">${escapeHtml(sub.percentage)}% (${escapeHtml(sub.grade)})</span>
          </div>
        </div>
        <div class="subject-progress">
          <div class="subject-progress-fill" style="width: ${Math.min(100, Math.max(0, sub.percentage))}%; ${!sub.isPassed ? 'background: var(--danger-primary);' : ''}"></div>
        </div>
      `;
      liveSubjectBarsContainer.appendChild(barItem);
    });
  }

  // ==========================================================================
  // 10. Official report card (single view, clones for batch print)
  // ==========================================================================
  function qrPayload(report) {
    return `VERIFY|${report.verificationCode}|${report.student.rollNo}|${report.summary.overallPercentage}%`;
  }

  /**
   * Fills a report-card element (the live one, or a clone used for batch printing).
   * Uses textContent only - no user data is ever interpreted as HTML.
   */
  function fillReportCard(root, report, tplKey, tone) {
    const q = (id) => root.querySelector('#' + id);
    const cd = state.classData;
    const student = report.student;

    root.className = `report-card-wrapper tpl-${tplKey}`;

    q('rc-disp-school').textContent = student.schoolName;
    q('rc-disp-motto').textContent = cd.schoolMotto || '';
    q('rc-disp-term').textContent = student.term;

    q('rc-disp-name').textContent = student.name;
    q('rc-disp-roll').textContent = student.rollNo;
    q('rc-disp-class').textContent = student.className;
    q('rc-disp-date').textContent = student.date;
    const att = student.attendance;
    q('rc-disp-attendance').textContent = att && att.total
      ? `${att.present} / ${att.total} Days (${att.percentage}%)`
      : 'Not recorded';

    const tbody = q('rc-table-body');
    tbody.innerHTML = '';
    report.subjects.forEach((sub, i) => {
      const tr = el('tr');
      const cells = [
        [String(i + 1), 'center', '#64748b'],
        [sub.name, 'left', null, true],
        [formatNumber(sub.max), 'center'],
        [formatNumber(sub.obtained), 'center'],
        [`${sub.percentage.toFixed(2)}%`, 'center'],
        [sub.grade, 'center', sub.isPassed ? '#059669' : '#dc2626', false, true]
      ];
      cells.forEach(([text, align, color, bold, heavy]) => {
        const td = el('td');
        td.style.textAlign = align;
        if (color) td.style.color = color;
        if (heavy) td.style.fontWeight = '700';
        if (bold) {
          const strong = el('strong', '', text);
          td.appendChild(strong);
        } else {
          td.textContent = text;
        }
        tr.appendChild(td);
      });
      tbody.appendChild(tr);
    });

    q('rc-total-max').textContent = formatNumber(report.summary.totalMax);
    q('rc-total-obtained').textContent = formatNumber(report.summary.totalObtained);
    q('rc-total-percentage').textContent = `${report.summary.overallPercentage.toFixed(2)}%`;
    q('rc-total-grade').textContent = report.summary.overallGrade;

    q('rc-summary-pct').textContent = `${report.summary.overallPercentage.toFixed(2)}%`;
    q('rc-summary-gpa').textContent = report.summary.weightedGpa.toFixed(2);
    q('rc-summary-gpa-label').textContent = report.summary.weightsApplied ? 'Weighted GPA' : 'GPA';
    q('rc-summary-grade').textContent = report.summary.overallGrade;
    const statusEl = q('rc-summary-status');
    statusEl.textContent = report.summary.status;
    statusEl.style.color = report.summary.isPassed ? '#059669' : (report.summary.status === 'INCOMPLETE' ? '#64748b' : '#dc2626');

    const insights = report.insights;
    if (insights && insights.strongest.length > 0) {
      q('rc-strongest-sub').textContent = insights.strongest.map(s => `${s.name} (${s.percentage}%)`).join(', ');
      q('rc-strongest-text').textContent = insights.recommendations.strengthTip;
      q('rc-weakest-sub').textContent = insights.weakest.map(s => `${s.name} (${s.percentage}%)`).join(', ');
      q('rc-weakest-text').textContent = `${insights.recommendations.weaknessTip} ${insights.recommendations.actionPlan}`.trim();
    } else {
      ['rc-strongest-sub', 'rc-strongest-text', 'rc-weakest-sub', 'rc-weakest-text'].forEach(id => { q(id).textContent = '-'; });
    }

    q('rc-teacher-remarks').textContent = `"${report.summary.overallRemarks}"`;

    // Real QR code + tamper-evident verification code
    q('rc-qr-container').innerHTML = QRCodeGenerator.generateQRCodeSVG(qrPayload(report), 112);
    q('rc-verif-code').textContent = report.verificationCode;

    // Signatures / names
    q('rc-teacher-name-disp').textContent = cd.teacherName || ' ';
    q('rc-principal-name-disp').textContent = cd.principalName || ' ';
    fillSignatureSlot(q('rc-teacher-sig-slot'), cd.teacherSignature, 'Teacher Signature');
    fillSignatureSlot(q('rc-principal-sig-slot'), cd.principalSignature, 'Principal Signature');
  }

  function fillSignatureSlot(slot, dataUrl, alt) {
    slot.innerHTML = '';
    if (dataUrl) {
      slot.style.height = '';
      const img = el('img', 'rc-sig-img');
      img.src = dataUrl;
      img.alt = alt;
      slot.appendChild(img);
    } else {
      slot.style.height = '45px';
    }
  }

  function populateReportCard() {
    const student = getCurrentStudent();
    const tone = currentTone();
    const report = buildReport(student, { remarksTone: tone });
    const templateKey = tplSelectDropdown ? tplSelectDropdown.value : (state.classData.reportCardTemplate || 'ivy');
    fillReportCard(printableReportCard, report, templateKey, tone);
  }

  tplSelectDropdown?.addEventListener('change', () => {
    state.classData.reportCardTemplate = tplSelectDropdown.value;
    triggerAutoSave();
    populateReportCard();
  });
  remarksToneDropdown?.addEventListener('change', populateReportCard);

  // ==========================================================================
  // 11. Classroom roster & cohort analytics
  // ==========================================================================
  function renderRosterTable() {
    if (!rosterTableBody || !state.classData) return;
    rosterTableBody.innerHTML = '';
    const cd = state.classData;

    // `student` must be the raw roster record (the report carries its own normalised copy)
    const studentReports = cd.students.map((std, idx) => ({
      ...buildReport(std),
      index: idx,
      student: std
    }));

    // Only students with at least one valid mark take part in ranks and statistics
    const graded = studentReports.filter(r => r.summary.subjectCount > 0);
    const pending = studentReports.filter(r => r.summary.subjectCount === 0);
    const cohort = GradeCalculator.computeCohortAnalytics(graded, cd.gradingSystem || 'standard');

    if (cohortAvgEl) cohortAvgEl.textContent = `${cohort.classAverage}%`;
    if (cohortMedianEl) cohortMedianEl.textContent = `${cohort.classMedian}%`;
    if (cohortPassRateEl) cohortPassRateEl.textContent = `${cohort.passRate}%`;
    if (cohortCountEl) cohortCountEl.textContent = String(cd.students.length);
    if (cohortTopScorerEl) {
      cohortTopScorerEl.textContent = cohort.topPerformers.length > 0
        ? `${displayName(cohort.topPerformers[0].student)} (${cohort.topPerformers[0].summary.overallPercentage}%)`
        : '-';
    }

    renderGradeHistogram(cohort.gradeDistribution, cohort.gradeOrder);

    const filter = (state.searchFilter || '').toLowerCase();
    const rows = [...cohort.rankedStudents, ...pending].filter(r =>
      String(r.student.name || '').toLowerCase().includes(filter) ||
      String(r.student.rollNo || '').toLowerCase().includes(filter)
    );

    if (rows.length === 0) {
      const tr = el('tr');
      const td = el('td', '', filter ? 'No students match your search.' : 'No students yet.');
      td.colSpan = 7;
      td.style.cssText = 'text-align:center;color:var(--text-muted);padding:1.5rem;';
      tr.appendChild(td);
      rosterTableBody.appendChild(tr);
      return;
    }

    rows.forEach((item) => {
      const tr = document.createElement('tr');
      const hasMarks = item.summary.subjectCount > 0;
      const rank = item.summary.classRank;
      const rankBadge = !hasMarks
        ? '<span class="rank-badge">–</span>'
        : rank === 1 ? '<span class="rank-badge rank-1">🥇 1</span>'
        : rank === 2 ? '<span class="rank-badge rank-2">🥈 2</span>'
        : rank === 3 ? '<span class="rank-badge rank-3">🥉 3</span>'
        : `<span class="rank-badge">${rank}</span>`;
      const idx = escapeHtml(item.index);

      tr.innerHTML = `
        <td style="text-align: center;">${rankBadge}</td>
        <td><strong>${escapeHtml(displayName(item.student))}</strong></td>
        <td><code>${escapeHtml(item.student.rollNo || '-')}</code></td>
        <td style="text-align: center; font-weight: 700;">${hasMarks ? item.summary.overallPercentage.toFixed(2) + '%' : '-'}</td>
        <td style="text-align: center;"><span style="font-weight: 700;">${escapeHtml(item.summary.overallGrade)}</span></td>
        <td style="text-align: center;"><span class="status-pill ${escapeHtml(item.summary.statusClass)}" style="padding: 0.15rem 0.55rem; font-size: 0.725rem;">${escapeHtml(item.summary.statusBadge)}</span></td>
        <td style="text-align: right;">
          <button type="button" class="btn btn-outline btn-sm view-std-report-btn" data-index="${idx}">📜 View Card</button>
          <button type="button" class="btn btn-primary btn-sm edit-std-btn" data-index="${idx}">✏️ Edit</button>
          <button type="button" class="btn btn-danger-outline btn-sm delete-std-btn" data-index="${idx}" title="Remove Student" aria-label="Remove student">🗑️</button>
        </td>
      `;
      rosterTableBody.appendChild(tr);
    });
  }

  function openStudent(index, tab) {
    saveCurrentStudioToStudent();
    state.activeStudentIndex = index;
    syncStudentDropdown();
    loadStudentIntoStudio(getCurrentStudent());
    updateLiveDashboard();
    switchTab(tab);
  }

  rosterTableBody?.addEventListener('click', (e) => {
    const viewBtn = e.target.closest('.view-std-report-btn');
    const editBtn = e.target.closest('.edit-std-btn');
    const delBtn = e.target.closest('.delete-std-btn');

    if (viewBtn) {
      openStudent(parseInt(viewBtn.dataset.index, 10), 'report-card-panel');
    } else if (editBtn) {
      openStudent(parseInt(editBtn.dataset.index, 10), 'studio-panel');
    } else if (delBtn) {
      deleteStudent(parseInt(delBtn.dataset.index, 10));
    }
  });

  function deleteStudent(idx) {
    const students = state.classData.students;
    if (!students[idx]) return;
    if (students.length <= 1) {
      showToast('⚠️ Cannot delete the only student in the roster.', 3000);
      return;
    }
    const removedName = displayName(students[idx]);
    if (!window.confirm(`Remove ${removedName} and all of their marks from this gradebook?`)) return;

    const activeStudent = students[state.activeStudentIndex];
    students.splice(idx, 1);
    // Keep pointing at the same student when someone before them is removed
    const newIdx = students.indexOf(activeStudent);
    state.activeStudentIndex = newIdx >= 0 ? newIdx : Math.min(idx, students.length - 1);

    loadStudentIntoStudio(getCurrentStudent());
    syncStudentDropdown();
    renderRosterTable();
    updateLiveDashboard();
    triggerAutoSave();
    showToast(`Removed student: ${removedName}`);
  }

  rosterSearchInput?.addEventListener('input', (e) => {
    state.searchFilter = e.target.value.trim();
    renderRosterTable();
  });

  function nextFreeRollNumber() {
    const used = new Set(state.classData.students.map(s => String(s.rollNo || '').toLowerCase()));
    const year = new Date().getFullYear();
    let n = state.classData.students.length + 1;
    let candidate;
    do {
      candidate = `${year}-${String(n).padStart(3, '0')}`;
      n++;
    } while (used.has(candidate.toLowerCase()));
    return candidate;
  }

  addStudentRosterBtn?.addEventListener('click', () => {
    saveCurrentStudioToStudent();
    // New students inherit the current subject list (names, max marks, credits) with empty marks
    const template = getCurrentStudent().subjects.map(s => ({ name: s.name, max: s.max, credits: s.credits }));
    const student = newBlankStudent(template);
    student.rollNo = nextFreeRollNumber();
    state.classData.students.push(student);
    state.activeStudentIndex = state.classData.students.length - 1;

    syncStudentDropdown();
    loadStudentIntoStudio(student);
    updateLiveDashboard();
    renderRosterTable();
    triggerAutoSave();
    dismissWelcome();
    switchTab('studio-panel');
    studentNameInput.focus();
    showToast('New student added - enter their name and marks.');
  });

  function renderGradeHistogram(dist, gradeOrder) {
    if (!histogramBarsContainer) return;
    histogramBarsContainer.innerHTML = '';
    const grades = gradeOrder && gradeOrder.length ? gradeOrder : Object.keys(dist);
    const maxCount = Math.max(1, ...grades.map(g => dist[g] || 0));

    grades.forEach(g => {
      const count = dist[g] || 0;
      const heightPct = (count / maxCount) * 100;

      const col = el('div', 'histogram-bar-col');
      col.title = `${g}: ${count} student${count === 1 ? '' : 's'}`;
      col.appendChild(el('span', 'histogram-count', String(count)));
      const track = el('div', 'histogram-track');
      const bar = el('div', count === 0 ? 'histogram-bar is-empty' : 'histogram-bar');
      bar.style.height = count === 0 ? '4px' : `${Math.max(8, heightPct)}%`;
      track.appendChild(bar);
      col.appendChild(track);
      col.appendChild(el('span', 'histogram-label', g));
      histogramBarsContainer.appendChild(col);
    });
  }

  // ==========================================================================
  // 12. CSV / JSON import & export, batch print
  // ==========================================================================
  exportCsvBtn?.addEventListener('click', () => {
    saveCurrentStudioToStudent();
    const csvContent = StorageManager.exportRosterToCSV(state.classData);
    if (!csvContent) {
      showToast('⚠️ No student data to export.');
      return;
    }
    const blob = new Blob(['﻿' + csvContent], { type: 'text/csv;charset=utf-8;' });
    downloadBlob(blob, `Gradebook_${safeFileName(state.classData.name)}_${new Date().toISOString().slice(0, 10)}.csv`);
    showToast('✓ Gradebook exported as CSV.');
  });

  const MAX_IMPORT_BYTES = 2 * 1024 * 1024;

  importCsvBtn?.addEventListener('click', () => csvFileInput?.click());

  csvFileInput?.addEventListener('change', (e) => {
    const file = e.target.files[0];
    e.target.value = ''; // allow re-selecting the same file later
    if (!file) return;
    if (file.size > MAX_IMPORT_BYTES) {
      window.alert('CSV Import Failed: the file is larger than 2 MB.');
      return;
    }

    const reader = new FileReader();
    reader.onerror = () => window.alert('CSV Import Failed: the file could not be read.');
    reader.onload = (event) => {
      const parsed = FormValidator.parseCSVToRoster(String(event.target.result || ''), {
        className: state.classData.name,
        term: state.classData.term,
        schoolName: state.classData.schoolName
      });
      if (!parsed.success) {
        window.alert(`CSV Import Failed: ${parsed.error}`);
        return;
      }
      if (!window.confirm(`Import ${parsed.count} student(s)? This REPLACES the current roster of ${state.classData.students.length} student(s).`)) return;

      state.classData.students = parsed.students;
      state.activeStudentIndex = 0;
      refreshAll();
      triggerAutoSave();
      showToast(`✓ Successfully imported ${parsed.count} students from CSV!`);
    };
    reader.readAsText(file);
  });

  restoreJsonBtn?.addEventListener('click', () => jsonFileInput?.click());

  jsonFileInput?.addEventListener('change', (e) => {
    const file = e.target.files[0];
    e.target.value = '';
    if (!file) return;
    if (file.size > MAX_IMPORT_BYTES * 2) {
      window.alert('Restore Failed: the file is larger than 4 MB.');
      return;
    }
    const reader = new FileReader();
    reader.onerror = () => window.alert('Restore Failed: the file could not be read.');
    reader.onload = (event) => {
      const result = StorageManager.importClassFromJSON(String(event.target.result || ''));
      if (!result.success) {
        window.alert(`Restore Failed: ${result.error}`);
        return;
      }
      if (!window.confirm(`Restore "${result.classData.name}" with ${result.classData.students.length} student(s)? This REPLACES the current gradebook.`)) return;
      state.classData = result.classData;
      state.activeStudentIndex = 0;
      refreshAll();
      triggerAutoSave();
      showToast('✓ Gradebook restored from backup.');
    };
    reader.readAsText(file);
  });

  /** Print every student's card, each on its own page, without touching the on-screen card. */
  batchPrintBtn?.addEventListener('click', () => {
    saveCurrentStudioToStudent();
    const tpl = tplSelectDropdown ? tplSelectDropdown.value : (state.classData.reportCardTemplate || 'ivy');
    const tone = currentTone();

    batchPrintContainer.innerHTML = '';
    state.classData.students.forEach((std) => {
      const report = buildReport(std, { remarksTone: tone });
      const clone = printableReportCard.cloneNode(true);
      fillReportCard(clone, report, tpl, tone);
      // Cloned IDs would collide with the live card
      clone.removeAttribute('id');
      clone.querySelectorAll('[id]').forEach(n => n.removeAttribute('id'));
      batchPrintContainer.appendChild(clone);
    });

    document.body.classList.add('printing-batch');
    const cleanup = () => {
      document.body.classList.remove('printing-batch');
      batchPrintContainer.innerHTML = '';
      window.removeEventListener('afterprint', cleanup);
    };
    window.addEventListener('afterprint', cleanup);
    setTimeout(() => window.print(), 150);
  });

  rcPrintBtn?.addEventListener('click', () => window.print());

  function copyText(text) {
    if (navigator.clipboard && window.isSecureContext) {
      return navigator.clipboard.writeText(text);
    }
    // Fallback for plain-http pages where the async clipboard API is unavailable
    return new Promise((resolve, reject) => {
      const ta = document.createElement('textarea');
      ta.value = text;
      ta.setAttribute('readonly', '');
      ta.style.position = 'fixed';
      ta.style.opacity = '0';
      document.body.appendChild(ta);
      ta.select();
      try {
        document.execCommand('copy') ? resolve() : reject(new Error('copy failed'));
      } catch (err) {
        reject(err);
      } finally {
        document.body.removeChild(ta);
      }
    });
  }

  rcCopyBtn?.addEventListener('click', () => {
    const student = getCurrentStudent();
    const report = buildReport(student, { remarksTone: currentTone() });
    const cd = state.classData;
    const ins = report.insights;

    const summary = [
      `=== ACADEMIC REPORT CARD ===`,
      `Student: ${report.student.name} (Roll: ${report.student.rollNo})`,
      `School: ${report.student.schoolName} | Class: ${report.student.className}`,
      `Term: ${report.student.term}`,
      `---------------------------------------`,
      ...report.subjects.map(s => `${s.name.padEnd(22)}: ${formatNumber(s.obtained)}/${formatNumber(s.max)} (${s.percentage}%) - Grade ${s.grade}`),
      `---------------------------------------`,
      `Total Marks   : ${formatNumber(report.summary.totalObtained)} / ${formatNumber(report.summary.totalMax)}`,
      `Percentage    : ${report.summary.overallPercentage}%`,
      `Grade & GPA   : ${report.summary.overallGrade} (${gpaLabel()}: ${report.summary.weightedGpa})`,
      `Final Status  : ${report.summary.status}`,
      ...(ins.strongest.length ? [
        `Strongest Sub : ${ins.strongest.map(s => s.name).join(', ')} (${ins.highestPercentage}%)`,
        `Weakest Sub   : ${ins.weakest.map(s => s.name).join(', ')} (${ins.lowestPercentage}%)`
      ] : []),
      `Verification  : ${report.verificationCode}`,
      `Teacher Note  : ${report.summary.overallRemarks}`,
      `=======================================`
    ].join('\n');

    copyText(summary)
      .then(() => showToast('✓ Report Card copied to clipboard!'))
      .catch(() => window.alert('Could not copy to the clipboard. Your browser may be blocking it.'));
  });

  rcExportJsonBtn?.addEventListener('click', () => {
    saveCurrentStudioToStudent();
    const blob = new Blob([JSON.stringify(state.classData, null, 2)], { type: 'application/json' });
    downloadBlob(blob, `AcademicData_${safeFileName(state.classData.name)}_${new Date().toISOString().slice(0, 10)}.json`);
    showToast('✓ JSON backup downloaded.');
  });

  // ==========================================================================
  // 13. Digital signature pad (pointer events: mouse, touch and pen)
  // ==========================================================================
  let currentSigTarget = 'teacher';
  let sigDrawing = false;
  let sigHasInk = false;
  const sigCtx = sigCanvas ? sigCanvas.getContext('2d') : null;

  function sigPoint(e) {
    const rect = sigCanvas.getBoundingClientRect();
    return {
      x: (e.clientX - rect.left) * (sigCanvas.width / rect.width),
      y: (e.clientY - rect.top) * (sigCanvas.height / rect.height)
    };
  }

  function clearSigPad() {
    sigCtx.clearRect(0, 0, sigCanvas.width, sigCanvas.height);
    sigHasInk = false;
  }

  function updateSignatureButtons() {
    if (!state.classData) return;
    if (openTeacherSigBtn) openTeacherSigBtn.textContent = state.classData.teacherSignature ? '✍️ Teacher Signature ✓' : '✍️ Teacher Signature';
    if (openPrincipalSigBtn) openPrincipalSigBtn.textContent = state.classData.principalSignature ? '✍️ Principal Signature ✓' : '✍️ Principal Signature';
  }

  if (sigCanvas && sigCtx) {
    sigCtx.lineWidth = 2.5;
    sigCtx.lineCap = 'round';
    sigCtx.lineJoin = 'round';
    sigCtx.strokeStyle = '#0f172a';

    sigCanvas.addEventListener('pointerdown', (e) => {
      e.preventDefault();
      sigDrawing = true;
      sigCanvas.setPointerCapture?.(e.pointerId);
      const p = sigPoint(e);
      sigCtx.beginPath();
      sigCtx.moveTo(p.x, p.y);
      // a tap should leave a dot
      sigCtx.lineTo(p.x + 0.01, p.y + 0.01);
      sigCtx.stroke();
      sigHasInk = true;
    });

    sigCanvas.addEventListener('pointermove', (e) => {
      if (!sigDrawing) return;
      e.preventDefault();
      const p = sigPoint(e);
      sigCtx.lineTo(p.x, p.y);
      sigCtx.stroke();
      sigHasInk = true;
    });

    const stopDrawing = () => { sigDrawing = false; };
    sigCanvas.addEventListener('pointerup', stopDrawing);
    sigCanvas.addEventListener('pointercancel', stopDrawing);
    sigCanvas.addEventListener('pointerleave', stopDrawing);

    clearSigPadBtn?.addEventListener('click', clearSigPad);

    removeSigBtn?.addEventListener('click', () => {
      if (currentSigTarget === 'teacher') state.classData.teacherSignature = null;
      else state.classData.principalSignature = null;
      triggerAutoSave();
      closeModal(sigModal);
      updateSignatureButtons();
      populateReportCard();
      showToast('Signature removed.');
    });

    applySigBtn?.addEventListener('click', () => {
      if (!sigHasInk) {
        showToast('✍️ Please draw a signature in the box first.', 3000);
        return;
      }
      const dataUrl = sigCanvas.toDataURL('image/png');
      if (currentSigTarget === 'teacher') {
        state.classData.teacherSignature = dataUrl;
        showToast('✓ Class Teacher signature saved.');
      } else {
        state.classData.principalSignature = dataUrl;
        showToast('✓ Principal signature saved.');
      }
      triggerAutoSave();
      closeModal(sigModal);
      updateSignatureButtons();
      populateReportCard();
    });

    const openSigModal = (target, title) => {
      currentSigTarget = target;
      clearSigPad();
      const existing = target === 'teacher' ? state.classData.teacherSignature : state.classData.principalSignature;
      if (removeSigBtn) removeSigBtn.hidden = !existing;
      $('sig-modal-title').textContent = title;
      openModal(sigModal);
    };

    openTeacherSigBtn?.addEventListener('click', () => openSigModal('teacher', 'Draw Teacher Digital Signature'));
    openPrincipalSigBtn?.addEventListener('click', () => openSigModal('principal', 'Draw Principal / Dean Digital Signature'));
    closeSigModalBtn?.addEventListener('click', () => closeModal(sigModal));
  }

  // ==========================================================================
  // 14. Modals (settings, signature, account)
  // ==========================================================================
  function openModal(modal) {
    modal?.classList.add('active');
  }

  function closeModal(modal) {
    modal?.classList.remove('active');
  }

  [settingsModal, sigModal].forEach(modal => {
    modal?.addEventListener('click', (e) => {
      if (e.target === modal) closeModal(modal);
    });
  });

  document.addEventListener('keydown', (e) => {
    if (e.key !== 'Escape') return;
    const open = document.querySelector('.modal-backdrop.active');
    if (open) closeModal(open);
  });

  // ==========================================================================
  // 15. Settings
  // ==========================================================================
  function clearSettingsErrors() {
    ['err-cfg-school', 'err-cfg-class', 'err-cfg-term', 'err-cfg-pass'].forEach(id => {
      const e = $(id);
      if (e) e.textContent = '';
    });
    Object.values(cfg).forEach(i => i?.classList.remove('is-invalid'));
  }

  settingsModalBtn?.addEventListener('click', () => {
    const cd = state.classData;
    cfg.schoolName.value = cd.schoolName || '';
    cfg.schoolMotto.value = cd.schoolMotto || '';
    cfg.className.value = cd.name || '';
    cfg.term.value = cd.term || '';
    cfg.teacherName.value = cd.teacherName || '';
    cfg.principalName.value = cd.principalName || '';
    cfg.gradingSystem.value = cd.gradingSystem || 'standard';
    cfg.passThreshold.value = cd.passingPercentage || 40;
    clearSettingsErrors();
    openModal(settingsModal);
    cfg.schoolName.focus();
  });

  closeSettingsModalBtn?.addEventListener('click', () => closeModal(settingsModal));

  saveSettingsBtn?.addEventListener('click', () => {
    clearSettingsErrors();
    const draft = {
      schoolName: cfg.schoolName.value,
      name: cfg.className.value,
      term: cfg.term.value,
      passingPercentage: cfg.passThreshold.value
    };
    const res = FormValidator.validateSettings(draft);
    if (!res.isValid) {
      const map = { schoolName: ['err-cfg-school', cfg.schoolName], name: ['err-cfg-class', cfg.className], term: ['err-cfg-term', cfg.term], passingPercentage: ['err-cfg-pass', cfg.passThreshold] };
      Object.keys(res.errors).forEach(k => {
        $(map[k][0]).textContent = res.errors[k];
        map[k][1].classList.add('is-invalid');
      });
      return;
    }

    saveCurrentStudioToStudent(); // capture the studio before class defaults change
    const cd = state.classData;
    cd.schoolName = cfg.schoolName.value.trim();
    cd.schoolMotto = cfg.schoolMotto.value.trim();
    cd.name = cfg.className.value.trim();
    cd.term = cfg.term.value.trim();
    cd.teacherName = cfg.teacherName.value.trim();
    cd.principalName = cfg.principalName.value.trim();
    cd.gradingSystem = cfg.gradingSystem.value;
    cd.passingPercentage = parseFloat(cfg.passThreshold.value);

    closeModal(settingsModal);
    triggerAutoSave();
    refreshAll();
    showToast('✓ Academic settings saved!');
  });

  resetDemoClassBtn?.addEventListener('click', () => {
    if (!window.confirm('Replace this account\'s gradebook with the sample class? All current students and marks will be lost.')) return;
    state.classData = StorageManager.resetToDefault();
    state.activeStudentIndex = 0;
    closeModal(settingsModal);
    refreshAll();
    showToast('✓ Sample class loaded.');
  });

  blankClassBtn?.addEventListener('click', () => {
    if (!window.confirm('Replace this account\'s gradebook with an empty one? All current students and marks will be lost.')) return;
    const old = state.classData;
    state.classData = StorageManager.createBlankClass({
      schoolName: old.schoolName,
      teacherName: old.teacherName,
      name: old.name
    });
    state.classData.schoolMotto = old.schoolMotto;
    state.classData.principalName = old.principalName;
    state.classData.gradingSystem = old.gradingSystem;
    state.classData.passingPercentage = old.passingPercentage;
    state.classData.firstRun = false;
    StorageManager.saveActiveClass(state.classData);
    state.activeStudentIndex = 0;
    closeModal(settingsModal);
    refreshAll();
    showToast('✓ Blank gradebook ready.');
  });

  $('welcome-sample-btn')?.addEventListener('click', () => {
    state.classData = StorageManager.resetToDefault();
    state.activeStudentIndex = 0;
    refreshAll();
    showToast('✓ Sample class loaded - use ⚙️ Settings → Start Blank Gradebook when you are done exploring.', 5000);
  });
  $('welcome-dismiss-btn')?.addEventListener('click', dismissWelcome);

  // ==========================================================================
  // 16. Theme & auto-save
  // ==========================================================================
  function applyTheme(theme) {
    state.theme = theme;
    document.documentElement.setAttribute('data-theme', theme);
    safeStorageSet('gradeapp_theme', theme);
    if (themeIcon) themeIcon.textContent = theme === 'dark' ? '☀️' : '🌙';
  }

  themeToggleBtn?.addEventListener('click', () => applyTheme(state.theme === 'dark' ? 'light' : 'dark'));
  applyTheme(state.theme); // apply the saved theme to the sign-in screen too

  let autoSaveTimeout = null;
  let savePending = false;

  function setSaveIndicator(kind) {
    if (!saveStatusIndicator) return;
    if (kind === 'saving') {
      saveStatusIndicator.textContent = 'Saving...';
      saveStatusIndicator.style.opacity = '0.6';
    } else if (kind === 'failed') {
      saveStatusIndicator.textContent = '⚠️ Not saved';
      saveStatusIndicator.title = 'Browser storage is full or blocked. Download a JSON backup so nothing is lost.';
      saveStatusIndicator.style.opacity = '1';
    } else {
      saveStatusIndicator.textContent = '✓ Auto-Saved';
      saveStatusIndicator.title = '';
      saveStatusIndicator.style.opacity = '1';
    }
  }

  function flushSave() {
    clearTimeout(autoSaveTimeout);
    if (!savePending || !state.classData) return;
    savePending = false;
    const ok = StorageManager.saveActiveClass(state.classData);
    state.saveFailed = !ok;
    setSaveIndicator(ok ? 'saved' : 'failed');
  }

  function triggerAutoSave() {
    if (!state.classData) return;
    // Any edit means the teacher has started: retire the first-run welcome banner
    if (state.classData.firstRun) {
      state.classData.firstRun = false;
      updateWelcomeBanner();
    }
    savePending = true;
    setSaveIndicator('saving');
    clearTimeout(autoSaveTimeout);
    autoSaveTimeout = setTimeout(flushSave, 400);
  }

  // Never lose the last half-second of typing when the tab is closed or hidden
  window.addEventListener('pagehide', flushSave);
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'hidden') flushSave();
  });

  // ==========================================================================
  // 17. Start: sign-in gate
  // ==========================================================================
  AuthUI.init({
    onAuthenticated: enterApp,
    beforeSignOut: () => {
      if (state.classData) {
        try { saveCurrentStudioToStudent(); } catch (e) { /* ignore */ }
      }
      flushSave();
    },
    onAccountDeleted: (userId) => {
      clearTimeout(autoSaveTimeout);
      savePending = false;
      state.classData = null; // flushSave() ignores a missing gradebook
      StorageManager.deleteUserData(userId);
      StorageManager.setCurrentUser(null);
    },
    notify: showToast
  });
});
