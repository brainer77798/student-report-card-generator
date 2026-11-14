/**
 * Student Grade & Report Card Generator
 * Master Application Controller (app.js)
 * 
 * Production-ready software featuring:
 * - Classroom Gradebook Roster management & cohort statistical analytics
 * - Single-student interactive studio with real-time reactive calculations
 * - Multi-template official report cards (Ivy Prestige, Modern Executive, STEM Apex)
 * - Anti-tamper dynamic QR Code verification stamps
 * - HTML5 Digital Signature Pad for authentic signing
 * - CSV Roster Import/Export & JSON persistence
 * - Enhanced Challenge Feature: Strongest & Weakest subject diagnostics with target deficits
 */

document.addEventListener('DOMContentLoaded', () => {
  // 1. Application State
  const state = {
    classData: StorageManager.loadActiveClass(),
    activeStudentIndex: 0,
    activeTab: 'studio-panel',
    theme: localStorage.getItem('gradeapp_theme') || 'light',
    teacherSignatureDataUrl: null,
    principalSignatureDataUrl: null,
    searchFilter: ''
  };

  // Helper to get currently active student
  function getCurrentStudent() {
    if (!state.classData.students || state.classData.students.length === 0) {
      // Create fallback student if empty
      state.classData.students = [{
        id: 'std_default',
        name: 'New Student',
        rollNo: '2026-001',
        className: state.classData.name,
        term: state.classData.term,
        attendance: { present: 95, total: 100, percentage: 95.0 },
        behavior: { conduct: 'A', effort: 'A', teamwork: 'A' },
        subjects: [
          { id: 1, name: 'Mathematics', obtained: 85, max: 100, credits: 4 },
          { id: 2, name: 'Science', obtained: 80, max: 100, credits: 4 },
          { id: 3, name: 'English', obtained: 75, max: 100, credits: 3 }
        ]
      }];
      state.activeStudentIndex = 0;
    }
    if (state.activeStudentIndex >= state.classData.students.length) {
      state.activeStudentIndex = 0;
    }
    return state.classData.students[state.activeStudentIndex];
  }

  // DOM Elements - Navigation & Global Actions
  const tabButtons = document.querySelectorAll('.tab-btn');
  const viewPanels = document.querySelectorAll('.view-panel');
  const themeToggleBtn = document.getElementById('theme-toggle-btn');
  const themeIcon = document.getElementById('theme-icon');
  const saveStatusIndicator = document.getElementById('save-status-indicator');
  const settingsModalBtn = document.getElementById('settings-modal-btn');
  const studentSelectorDropdown = document.getElementById('student-selector-dropdown');

  // DOM Elements - Student Studio Inputs
  const studentNameInput = document.getElementById('student-name');
  const studentRollInput = document.getElementById('student-roll');
  const studentClassInput = document.getElementById('student-class');
  const studentTermInput = document.getElementById('student-term');
  const schoolNameInput = document.getElementById('school-name');
  const studentAttPresentInput = document.getElementById('student-att-present');
  const studentAttTotalInput = document.getElementById('student-att-total');

  // DOM Elements - Errors
  const errStudentName = document.getElementById('err-student-name');
  const errStudentRoll = document.getElementById('err-student-roll');
  const globalAlertContainer = document.getElementById('global-alert-container');

  // DOM Elements - Subject Table
  const subjectRowsContainer = document.getElementById('subject-rows-container');
  const addSubjectBtn = document.getElementById('add-subject-btn');
  const addSubjectBtnSec = document.getElementById('add-subject-btn-secondary');
  const resetSubjectsBtn = document.getElementById('reset-subjects-btn');
  const presetButtons = document.querySelectorAll('.preset-btn');
  const generateReportBtn = document.getElementById('generate-report-btn');
  const toggleWeightsBtn = document.getElementById('toggle-weights-btn');

  // DOM Elements - Studio Live Dashboard
  const livePercentageEl = document.getElementById('live-percentage');
  const liveMarksRatioEl = document.getElementById('live-marks-ratio');
  const liveStatusPill = document.getElementById('live-status-pill');
  const liveGradeEl = document.getElementById('live-grade');
  const liveGpaEl = document.getElementById('live-gpa');
  const liveTierEl = document.getElementById('live-tier');
  const livePassCountEl = document.getElementById('live-pass-count');
  const strongestNameEl = document.getElementById('strongest-name');
  const strongestPctEl = document.getElementById('strongest-pct');
  const strongestAdviceEl = document.getElementById('strongest-advice');
  const weakestNameEl = document.getElementById('weakest-name');
  const weakestPctEl = document.getElementById('weakest-pct');
  const weakestAdviceEl = document.getElementById('weakest-advice');
  const liveSubjectBarsContainer = document.getElementById('live-subject-bars');

  // DOM Elements - Classroom Roster
  const rosterTableBody = document.getElementById('roster-table-body');
  const rosterSearchInput = document.getElementById('roster-search-input');
  const addStudentRosterBtn = document.getElementById('add-student-roster-btn');
  const exportCsvBtn = document.getElementById('export-csv-btn');
  const importCsvBtn = document.getElementById('import-csv-btn');
  const csvFileInput = document.getElementById('csv-file-input');
  const batchPrintBtn = document.getElementById('batch-print-btn');
  const cohortAvgEl = document.getElementById('cohort-avg');
  const cohortMedianEl = document.getElementById('cohort-median');
  const cohortPassRateEl = document.getElementById('cohort-pass-rate');
  const cohortTopScorerEl = document.getElementById('cohort-top-scorer');
  const cohortCountEl = document.getElementById('cohort-count');
  const histogramBarsContainer = document.getElementById('histogram-bars');

  // DOM Elements - Official Report Card Sheet
  const printableReportCard = document.getElementById('printable-report-card');
  const rcDispSchool = document.getElementById('rc-disp-school');
  const rcDispMotto = document.getElementById('rc-disp-motto');
  const rcDispTerm = document.getElementById('rc-disp-term');
  const rcDispName = document.getElementById('rc-disp-name');
  const rcDispRoll = document.getElementById('rc-disp-roll');
  const rcDispClass = document.getElementById('rc-disp-class');
  const rcDispDate = document.getElementById('rc-disp-date');
  const rcDispAttendance = document.getElementById('rc-disp-attendance');
  const rcTableBody = document.getElementById('rc-table-body');
  const rcTotalMax = document.getElementById('rc-total-max');
  const rcTotalObtained = document.getElementById('rc-total-obtained');
  const rcTotalPercentage = document.getElementById('rc-total-percentage');
  const rcTotalGrade = document.getElementById('rc-total-grade');
  const rcSummaryPct = document.getElementById('rc-summary-pct');
  const rcSummaryGpa = document.getElementById('rc-summary-gpa');
  const rcSummaryGrade = document.getElementById('rc-summary-grade');
  const rcSummaryStatus = document.getElementById('rc-summary-status');
  const rcStrongestSub = document.getElementById('rc-strongest-sub');
  const rcStrongestText = document.getElementById('rc-strongest-text');
  const rcWeakestSub = document.getElementById('rc-weakest-sub');
  const rcWeakestText = document.getElementById('rc-weakest-text');
  const rcTeacherRemarks = document.getElementById('rc-teacher-remarks');
  const rcQrContainer = document.getElementById('rc-qr-container');
  const rcVerifCodeEl = document.getElementById('rc-verif-code');
  const rcTeacherSigSlot = document.getElementById('rc-teacher-sig-slot');
  const rcPrincipalSigSlot = document.getElementById('rc-principal-sig-slot');
  const rcTeacherNameDisp = document.getElementById('rc-teacher-name-disp');
  const rcPrincipalNameDisp = document.getElementById('rc-principal-name-disp');

  // Report Card Action Buttons
  const rcBackBtn = document.getElementById('rc-back-btn');
  const rcPrintBtn = document.getElementById('rc-print-btn');
  const rcCopyBtn = document.getElementById('rc-copy-btn');
  const rcExportJsonBtn = document.getElementById('rc-export-json-btn');
  const tplSelectDropdown = document.getElementById('template-select-dropdown');
  const remarksToneDropdown = document.getElementById('remarks-tone-dropdown');

  // Settings & Signature Modal Elements
  const settingsModal = document.getElementById('settings-modal');
  const closeSettingsModalBtn = document.getElementById('close-settings-modal-btn');
  const saveSettingsBtn = document.getElementById('save-settings-btn');
  const resetDemoClassBtn = document.getElementById('reset-demo-class-btn');
  const sigModal = document.getElementById('signature-modal');
  const closeSigModalBtn = document.getElementById('close-sig-modal-btn');
  const clearSigPadBtn = document.getElementById('clear-sig-pad-btn');
  const applySigBtn = document.getElementById('apply-sig-btn');
  const sigCanvas = document.getElementById('signature-canvas');
  const openTeacherSigBtn = document.getElementById('open-teacher-sig-btn');
  const openPrincipalSigBtn = document.getElementById('open-principal-sig-btn');

  let currentSigTarget = 'teacher'; // 'teacher' or 'principal'
  let sigDrawing = false;
  let sigCtx = sigCanvas ? sigCanvas.getContext('2d') : null;

  // Initialize Theme
  applyTheme(state.theme);

  // Initialize Application
  syncStudentDropdown();
  loadStudentIntoStudio(getCurrentStudent());
  renderRosterTable();
  updateLiveDashboard();

  // =========================================================================
  // Tab Switching
  // =========================================================================
  function switchTab(targetId) {
    state.activeTab = targetId;

    tabButtons.forEach(btn => {
      const isTarget = btn.getAttribute('data-target') === targetId;
      btn.classList.toggle('active', isTarget);
      btn.setAttribute('aria-selected', isTarget);
    });

    viewPanels.forEach(panel => {
      panel.classList.toggle('active', panel.id === targetId);
    });

    if (targetId === 'report-card-panel') {
      populateReportCard();
    } else if (targetId === 'roster-panel') {
      renderRosterTable();
    }
  }

  tabButtons.forEach(btn => {
    btn.addEventListener('click', () => {
      const targetId = btn.getAttribute('data-target');
      switchTab(targetId);
    });
  });

  rcBackBtn?.addEventListener('click', () => switchTab('studio-panel'));

  generateReportBtn?.addEventListener('click', () => {
    const studentValid = validateStudentFields();
    const subjectsValid = validateSubjectInputs();

    if (!studentValid || !subjectsValid) {
      showToast('⚠️ Please correct highlighted errors before generating the report card.', 3500);
      return;
    }
    switchTab('report-card-panel');
  });

  // =========================================================================
  // Student Dropdown & Switching
  // =========================================================================
  function syncStudentDropdown() {
    if (!studentSelectorDropdown) return;
    studentSelectorDropdown.innerHTML = '';
    state.classData.students.forEach((std, idx) => {
      const opt = document.createElement('option');
      opt.value = idx;
      opt.textContent = `${std.name} (${std.rollNo})`;
      if (idx === state.activeStudentIndex) opt.selected = true;
      studentSelectorDropdown.appendChild(opt);
    });
  }

  studentSelectorDropdown?.addEventListener('change', (e) => {
    const nextIdx = parseInt(e.target.value, 10);
    saveCurrentStudioToStudent();
    state.activeStudentIndex = nextIdx;
    loadStudentIntoStudio(getCurrentStudent());
    updateLiveDashboard();
    if (state.activeTab === 'report-card-panel') {
      populateReportCard();
    }
    showToast(`Switched to student: ${getCurrentStudent().name}`);
  });

  function loadStudentIntoStudio(student) {
    studentNameInput.value = student.name || '';
    studentRollInput.value = student.rollNo || '';
    studentClassInput.value = student.className || state.classData.name || '';
    studentTermInput.value = student.term || state.classData.term || '';
    schoolNameInput.value = student.schoolName || state.classData.schoolName || '';
    if (studentAttPresentInput) studentAttPresentInput.value = student.attendance?.present ?? 95;
    if (studentAttTotalInput) studentAttTotalInput.value = student.attendance?.total ?? 100;

    renderSubjectRows();
  }

  function saveCurrentStudioToStudent() {
    const student = getCurrentStudent();
    student.name = studentNameInput.value.trim();
    student.rollNo = studentRollInput.value.trim();
    student.className = studentClassInput.value.trim();
    student.term = studentTermInput.value.trim();
    student.schoolName = schoolNameInput.value.trim();

    if (studentAttPresentInput && studentAttTotalInput) {
      const p = parseFloat(studentAttPresentInput.value) || 0;
      const t = parseFloat(studentAttTotalInput.value) || 100;
      const pct = t > 0 ? parseFloat(((p / t) * 100).toFixed(1)) : 0;
      student.attendance = { present: p, total: t, percentage: pct };
    }

    triggerAutoSave();
  }

  // =========================================================================
  // Real-Time Input Handlers & Validation
  // =========================================================================
  [studentNameInput, studentRollInput, studentClassInput, studentTermInput, schoolNameInput, studentAttPresentInput, studentAttTotalInput].forEach(inp => {
    inp?.addEventListener('input', () => {
      saveCurrentStudioToStudent();
      validateStudentFields();
      updateLiveDashboard();
      syncStudentDropdown();
    });
  });

  function validateStudentFields() {
    const student = getCurrentStudent();
    const res = FormValidator.validateStudentInfo(student);
    if (errStudentName) {
      errStudentName.textContent = res.errors.name || '';
      studentNameInput.classList.toggle('is-invalid', !!res.errors.name);
    }
    if (errStudentRoll) {
      errStudentRoll.textContent = res.errors.rollNo || '';
      studentRollInput.classList.toggle('is-invalid', !!res.errors.rollNo);
    }
    return res.isValid;
  }

  // =========================================================================
  // Subject Rows Rendering & Events
  // =========================================================================
  function renderSubjectRows() {
    subjectRowsContainer.innerHTML = '';
    const student = getCurrentStudent();
    const showCredits = state.classData.enableWeights;

    student.subjects.forEach((subj) => {
      const tr = document.createElement('tr');
      tr.className = 'subject-row';
      tr.dataset.id = subj.id;

      const pct = subj.max > 0 ? Math.min(100, Math.max(0, (subj.obtained / subj.max) * 100)) : 0;
      const creditField = showCredits
        ? `<td style="width: 14%;">
            <input type="number" step="0.5" min="0.5" max="20" class="form-control subj-input-credits" data-id="${subj.id}" value="${subj.credits || 1.0}" placeholder="Credits">
           </td>`
        : '';

      tr.innerHTML = `
        <td style="${showCredits ? 'width: 34%;' : 'width: 42%;'}">
          <input type="text" class="form-control subj-input-name" data-id="${subj.id}" value="${escapeHtml(subj.name)}" placeholder="Subject Name">
          <div class="feedback-error subj-err-name" data-id="${subj.id}"></div>
          <div class="subject-progress">
            <div class="subject-progress-fill" style="width: ${pct.toFixed(1)}%;"></div>
          </div>
        </td>
        <td style="width: 22%;">
          <input type="number" step="0.5" min="0" max="1000" class="form-control subj-input-obtained" data-id="${subj.id}" value="${subj.obtained}" placeholder="Obtained">
          <div class="feedback-error subj-err-obtained" data-id="${subj.id}"></div>
        </td>
        <td style="width: 22%;">
          <input type="number" step="1" min="1" max="1000" class="form-control subj-input-max" data-id="${subj.id}" value="${subj.max}" placeholder="Max (100)">
          <div class="feedback-error subj-err-max" data-id="${subj.id}"></div>
        </td>
        ${creditField}
        <td style="width: 14%; text-align: right;">
          <button type="button" class="btn btn-danger-outline btn-sm delete-subj-btn" data-id="${subj.id}" title="Delete Subject">
            🗑️
          </button>
        </td>
      `;

      subjectRowsContainer.appendChild(tr);
    });

    attachSubjectRowEvents();
  }

  function attachSubjectRowEvents() {
    document.querySelectorAll('.subj-input-name').forEach(inp => inp.addEventListener('input', handleSubjectInputChange));
    document.querySelectorAll('.subj-input-obtained').forEach(inp => inp.addEventListener('input', handleSubjectInputChange));
    document.querySelectorAll('.subj-input-max').forEach(inp => inp.addEventListener('input', handleSubjectInputChange));
    document.querySelectorAll('.subj-input-credits').forEach(inp => inp.addEventListener('input', handleSubjectInputChange));

    document.querySelectorAll('.delete-subj-btn').forEach(btn => {
      btn.addEventListener('click', () => {
        const id = parseInt(btn.dataset.id, 10);
        const student = getCurrentStudent();
        if (student.subjects.length <= 1) {
          showToast('⚠️ Cannot delete the only subject.', 3000);
          return;
        }
        student.subjects = student.subjects.filter(s => s.id !== id);
        renderSubjectRows();
        updateLiveDashboard();
        triggerAutoSave();
      });
    });
  }

  function handleSubjectInputChange(e) {
    const id = parseInt(e.target.dataset.id, 10);
    const student = getCurrentStudent();
    const subj = student.subjects.find(s => s.id === id);
    if (!subj) return;

    const row = e.target.closest('tr');
    const nameVal = row.querySelector('.subj-input-name').value;
    const obtainedVal = row.querySelector('.subj-input-obtained').value;
    const maxVal = row.querySelector('.subj-input-max').value;
    const creditsInput = row.querySelector('.subj-input-credits');

    subj.name = nameVal;
    subj.obtained = obtainedVal === '' ? '' : parseFloat(obtainedVal);
    subj.max = maxVal === '' ? '' : parseFloat(maxVal);
    if (creditsInput) {
      subj.credits = parseFloat(creditsInput.value) || 1.0;
    }

    // Update row progress fill
    const progressFill = row.querySelector('.subject-progress-fill');
    if (progressFill && typeof subj.obtained === 'number' && typeof subj.max === 'number' && subj.max > 0) {
      const pct = Math.min(100, Math.max(0, (subj.obtained / subj.max) * 100));
      progressFill.style.width = `${pct}%`;
    }

    validateSubjectInputs();
    updateLiveDashboard();
    triggerAutoSave();
  }

  function validateSubjectInputs() {
    const student = getCurrentStudent();
    const res = FormValidator.validateAllSubjects(student.subjects);

    document.querySelectorAll('.subj-err-name').forEach(el => el.textContent = '');
    document.querySelectorAll('.subj-err-obtained').forEach(el => el.textContent = '');
    document.querySelectorAll('.subj-err-max').forEach(el => el.textContent = '');
    document.querySelectorAll('.subject-row input').forEach(inp => inp.classList.remove('is-invalid'));

    if (!res.isValid) {
      res.rowErrors.forEach((err, idx) => {
        const subj = student.subjects[idx];
        if (!subj) return;
        const row = document.querySelector(`.subject-row[data-id="${subj.id}"]`);
        if (!row) return;

        if (err.name) {
          const el = row.querySelector('.subj-err-name');
          const inp = row.querySelector('.subj-input-name');
          if (el) el.textContent = err.name;
          if (inp) inp.classList.add('is-invalid');
        }
        if (err.obtained) {
          const el = row.querySelector('.subj-err-obtained');
          const inp = row.querySelector('.subj-input-obtained');
          if (el) el.textContent = err.obtained;
          if (inp) inp.classList.add('is-invalid');
        }
        if (err.max) {
          const el = row.querySelector('.subj-err-max');
          const inp = row.querySelector('.subj-input-max');
          if (el) el.textContent = err.max;
          if (inp) inp.classList.add('is-invalid');
        }
      });
    }

    return res.isValid;
  }

  function addNewSubject() {
    const student = getCurrentStudent();
    const nextId = (student.subjects.reduce((max, s) => Math.max(max, s.id || 0), 0)) + 1;
    student.subjects.push({
      id: nextId,
      name: `Subject ${student.subjects.length + 1}`,
      obtained: 80,
      max: 100,
      credits: 1.0
    });
    renderSubjectRows();
    updateLiveDashboard();
    triggerAutoSave();
  }

  addSubjectBtn?.addEventListener('click', addNewSubject);
  addSubjectBtnSec?.addEventListener('click', addNewSubject);

  toggleWeightsBtn?.addEventListener('click', () => {
    state.classData.enableWeights = !state.classData.enableWeights;
    toggleWeightsBtn.textContent = state.classData.enableWeights ? '⚖️ Weights: ON' : '⚖️ Weights: OFF';
    toggleWeightsBtn.classList.toggle('active', state.classData.enableWeights);
    renderSubjectRows();
    updateLiveDashboard();
    triggerAutoSave();
    showToast(state.classData.enableWeights ? 'Credit hours & weighting enabled!' : 'Credit hours disabled.');
  });

  // Presets
  presetButtons.forEach(btn => {
    btn.addEventListener('click', () => {
      const presetKey = btn.dataset.preset;
      const student = getCurrentStudent();

      const PRESETS = {
        stem: [
          { name: 'Advanced Mathematics', obtained: 95, max: 100, credits: 4 },
          { name: 'Physics & Lab', obtained: 90, max: 100, credits: 4 },
          { name: 'Computer Science & AI', obtained: 98, max: 100, credits: 3 },
          { name: 'Chemistry', obtained: 84, max: 100, credits: 3 },
          { name: 'English Literature', obtained: 86, max: 100, credits: 2 }
        ],
        humanities: [
          { name: 'World History', obtained: 92, max: 100, credits: 3 },
          { name: 'English Literature', obtained: 94, max: 100, credits: 3 },
          { name: 'Sociology & Ethics', obtained: 85, max: 100, credits: 3 },
          { name: 'Economics', obtained: 81, max: 100, credits: 3 },
          { name: 'Philosophy', obtained: 89, max: 100, credits: 2 }
        ],
        cbse: [
          { name: 'English Core', obtained: 88, max: 100, credits: 4 },
          { name: 'Mathematics', obtained: 96, max: 100, credits: 4 },
          { name: 'Science & Technology', obtained: 91, max: 100, credits: 4 },
          { name: 'Social Studies', obtained: 86, max: 100, credits: 3 },
          { name: 'Second Language (Spanish)', obtained: 78, max: 100, credits: 3 }
        ]
      };

      if (PRESETS[presetKey]) {
        student.subjects = PRESETS[presetKey].map((item, idx) => ({
          id: idx + 1,
          name: item.name,
          obtained: item.obtained,
          max: item.max,
          credits: item.credits
        }));
        renderSubjectRows();
        updateLiveDashboard();
        triggerAutoSave();
        showToast(`Loaded ${presetKey.toUpperCase()} curriculum preset.`);
      }
    });
  });

  resetSubjectsBtn?.addEventListener('click', () => {
    const student = getCurrentStudent();
    student.subjects = [{ id: 1, name: 'Subject 1', obtained: 0, max: 100, credits: 1.0 }];
    renderSubjectRows();
    updateLiveDashboard();
    triggerAutoSave();
  });

  // =========================================================================
  // Live Dashboard & Real-Time Analytics
  // =========================================================================
  function updateLiveDashboard() {
    const student = getCurrentStudent();
    const validSubjects = student.subjects.filter(s => typeof s.obtained === 'number' && !isNaN(s.obtained) && typeof s.max === 'number' && s.max > 0);

    const report = GradeCalculator.generateReportCard(student, validSubjects, {
      systemKey: state.classData.gradingSystem || 'standard',
      passingPercentage: state.classData.passingPercentage || 40.0
    });

    livePercentageEl.textContent = `${report.summary.overallPercentage.toFixed(2)}%`;
    liveMarksRatioEl.textContent = `${report.summary.totalObtained} / ${report.summary.totalMax} Total Marks`;

    liveStatusPill.textContent = report.summary.statusBadge;
    liveStatusPill.className = `status-pill ${report.summary.statusClass}`;

    liveGradeEl.textContent = report.summary.overallGrade;
    liveGpaEl.textContent = report.summary.weightedGpa.toFixed(2);
    liveTierEl.textContent = report.summary.overallLabel;

    const passedCount = validSubjects.filter(s => {
      const evalData = GradeCalculator.evaluateSubject(s.obtained, s.max);
      return evalData.isPassed;
    }).length;
    livePassCountEl.textContent = `${passedCount} / ${validSubjects.length}`;

    // Update Challenge Feature: Strongest & Weakest Subjects
    updateChallengeDiagnostics(report.insights);

    // Render interactive subject bars
    renderSubjectBars(report.subjects, report.summary.overallPercentage);
  }

  function updateChallengeDiagnostics(insights) {
    if (!insights || !insights.strongest || insights.strongest.length === 0) {
      strongestNameEl.textContent = 'None';
      strongestPctEl.textContent = '--%';
      strongestAdviceEl.textContent = 'Enter marks to calculate strengths.';
      weakestNameEl.textContent = 'None';
      weakestPctEl.textContent = '--%';
      weakestAdviceEl.textContent = 'Enter marks to calculate focus areas.';
      return;
    }

    if (insights.isUniform) {
      strongestNameEl.textContent = 'All Subjects Equal';
      strongestPctEl.textContent = `${insights.highestPercentage}%`;
      strongestAdviceEl.textContent = insights.recommendations.strengthTip;

      weakestNameEl.textContent = 'All Subjects Equal';
      weakestPctEl.textContent = `${insights.lowestPercentage}%`;
      weakestAdviceEl.textContent = insights.recommendations.weaknessTip;
      return;
    }

    const strongNames = insights.strongest.map(s => `${s.name} (${s.percentage}%)`).join(', ');
    strongestNameEl.textContent = strongNames;
    strongestPctEl.textContent = `${insights.highestPercentage}%`;
    strongestAdviceEl.textContent = insights.recommendations.strengthTip;

    const weakNames = insights.weakest.map(s => `${s.name} (${s.percentage}%)`).join(', ');
    weakestNameEl.textContent = weakNames;
    weakestPctEl.textContent = `${insights.lowestPercentage}%`;
    weakestAdviceEl.textContent = `${insights.recommendations.weaknessTip} ${insights.recommendations.actionPlan}`;
  }

  function renderSubjectBars(subjects, overallPct) {
    liveSubjectBarsContainer.innerHTML = '';
    if (!subjects || subjects.length === 0) {
      liveSubjectBarsContainer.innerHTML = '<span style="font-size: 0.75rem; color: var(--text-subtle);">No subject data</span>';
      return;
    }

    subjects.forEach(sub => {
      const barItem = document.createElement('div');
      barItem.style.display = 'flex';
      barItem.style.flexDirection = 'column';
      barItem.style.gap = '0.2rem';

      const dev = sub.deviation !== undefined ? sub.deviation : (sub.percentage - overallPct);
      const devBadge = dev >= 0 
        ? `<span style="color: var(--success-primary); font-size: 0.68rem; font-weight: 700;">+${dev.toFixed(1)}% vs avg</span>`
        : `<span style="color: var(--danger-primary); font-size: 0.68rem; font-weight: 700;">${dev.toFixed(1)}% vs avg</span>`;

      barItem.innerHTML = `
        <div style="display: flex; justify-content: space-between; font-size: 0.775rem;">
          <span style="font-weight: 600; color: var(--text-main);">${escapeHtml(sub.name)}</span>
          <div style="display: flex; gap: 0.4rem; align-items: center;">
            ${devBadge}
            <span style="font-weight: 700; color: ${sub.isPassed ? 'var(--primary-600)' : 'var(--danger-primary)'};">${sub.percentage}% (${sub.grade})</span>
          </div>
        </div>
        <div class="subject-progress">
          <div class="subject-progress-fill" style="width: ${Math.min(100, Math.max(0, sub.percentage))}%; ${!sub.isPassed ? 'background: var(--danger-primary);' : ''}"></div>
        </div>
      `;

      liveSubjectBarsContainer.appendChild(barItem);
    });
  }

  // =========================================================================
  // Official Printable Report Card View
  // =========================================================================
  function populateReportCard() {
    const student = getCurrentStudent();
    const validSubjects = student.subjects.filter(s => typeof s.obtained === 'number' && !isNaN(s.obtained) && typeof s.max === 'number' && s.max > 0);

    const report = GradeCalculator.generateReportCard(student, validSubjects, {
      systemKey: state.classData.gradingSystem || 'standard',
      passingPercentage: state.classData.passingPercentage || 40.0,
      remarksTone: remarksToneDropdown ? remarksToneDropdown.value : 'balanced'
    });

    // Apply template class
    const templateKey = tplSelectDropdown ? tplSelectDropdown.value : (state.classData.reportCardTemplate || 'ivy');
    printableReportCard.className = `report-card-wrapper tpl-${templateKey}`;

    // Header Details
    rcDispSchool.textContent = state.classData.schoolName || student.schoolName;
    if (rcDispMotto) rcDispMotto.textContent = state.classData.schoolMotto || 'Excellence in Knowledge & Character';
    rcDispTerm.textContent = state.classData.term || student.term;

    // Student Bio
    rcDispName.textContent = report.student.name;
    rcDispRoll.textContent = report.student.rollNo;
    rcDispClass.textContent = report.student.className;
    rcDispDate.textContent = report.student.date;
    if (rcDispAttendance) {
      rcDispAttendance.textContent = `${report.student.attendance.present} / ${report.student.attendance.total} Days (${report.student.attendance.percentage}%)`;
    }

    // Academic Table
    rcTableBody.innerHTML = '';
    report.subjects.forEach((sub, i) => {
      const tr = document.createElement('tr');
      const passColor = sub.isPassed ? '#059669' : '#dc2626';

      tr.innerHTML = `
        <td style="text-align: center; color: #64748b;">${i + 1}</td>
        <td><strong>${escapeHtml(sub.name)}</strong></td>
        <td style="text-align: center;">${sub.max}</td>
        <td style="text-align: center;">${sub.obtained}</td>
        <td style="text-align: center;">${sub.percentage.toFixed(2)}%</td>
        <td style="text-align: center; font-weight: 700; color: ${passColor};">${sub.grade}</td>
      `;
      rcTableBody.appendChild(tr);
    });

    // Totals
    rcTotalMax.textContent = report.summary.totalMax;
    rcTotalObtained.textContent = report.summary.totalObtained;
    rcTotalPercentage.textContent = `${report.summary.overallPercentage.toFixed(2)}%`;
    rcTotalGrade.textContent = report.summary.overallGrade;

    // Summary Strip
    rcSummaryPct.textContent = `${report.summary.overallPercentage.toFixed(2)}%`;
    rcSummaryGpa.textContent = report.summary.weightedGpa.toFixed(2);
    rcSummaryGrade.textContent = report.summary.overallGrade;
    rcSummaryStatus.textContent = report.summary.status;
    rcSummaryStatus.style.color = report.summary.isPassed ? '#059669' : '#dc2626';

    // Challenge Diagnostics on Report Card
    const insights = report.insights;
    if (insights && insights.strongest && insights.strongest.length > 0) {
      const strongNames = insights.strongest.map(s => `${s.name} (${s.percentage}%)`).join(', ');
      rcStrongestSub.textContent = strongNames;
      rcStrongestText.textContent = insights.recommendations.strengthTip;

      const weakNames = insights.weakest.map(s => `${s.name} (${s.percentage}%)`).join(', ');
      rcWeakestSub.textContent = weakNames;
      rcWeakestText.textContent = `${insights.recommendations.weaknessTip} ${insights.recommendations.actionPlan}`;
    }

    // Teacher Remarks
    rcTeacherRemarks.textContent = `"${report.summary.overallRemarks}"`;

    // Anti-Tamper Dynamic QR Code Stamp
    if (rcQrContainer) {
      const qrSvg = QRCodeGenerator.generateQRCodeSVG(`VERIFY:${report.student.rollNo}:${report.verificationCode}:${report.summary.overallPercentage}%`, 80);
      rcQrContainer.innerHTML = qrSvg;
    }
    if (rcVerifCodeEl) rcVerifCodeEl.textContent = report.verificationCode;

    // Signatures
    if (rcTeacherNameDisp) rcTeacherNameDisp.textContent = state.classData.teacherName || 'Class Teacher';
    if (rcPrincipalNameDisp) rcPrincipalNameDisp.textContent = state.classData.principalName || 'Principal / Dean';

    if (rcTeacherSigSlot && state.teacherSignatureDataUrl) {
      rcTeacherSigSlot.innerHTML = `<img src="${state.teacherSignatureDataUrl}" class="rc-sig-img" alt="Teacher Signature">`;
    }
    if (rcPrincipalSigSlot && state.principalSignatureDataUrl) {
      rcPrincipalSigSlot.innerHTML = `<img src="${state.principalSignatureDataUrl}" class="rc-sig-img" alt="Principal Signature">`;
    }
  }

  // Template & Remarks Tone change
  tplSelectDropdown?.addEventListener('change', populateReportCard);
  remarksToneDropdown?.addEventListener('change', populateReportCard);

  // =========================================================================
  // Classroom Roster & Cohort Analytics
  // =========================================================================
  function renderRosterTable() {
    if (!rosterTableBody) return;
    rosterTableBody.innerHTML = '';

    // Calculate report cards for all students to compute cohort stats
    const studentReports = state.classData.students.map((std, idx) => {
      const valid = std.subjects.filter(s => typeof s.obtained === 'number' && !isNaN(s.obtained) && typeof s.max === 'number' && s.max > 0);
      return {
        index: idx,
        student: std,
        ...GradeCalculator.generateReportCard(std, valid, {
          systemKey: state.classData.gradingSystem || 'standard',
          passingPercentage: state.classData.passingPercentage || 40.0
        })
      };
    });

    const cohort = GradeCalculator.computeCohortAnalytics(studentReports);

    // Update Cohort Stat Cards
    if (cohortAvgEl) cohortAvgEl.textContent = `${cohort.classAverage}%`;
    if (cohortMedianEl) cohortMedianEl.textContent = `${cohort.classMedian}%`;
    if (cohortPassRateEl) cohortPassRateEl.textContent = `${cohort.passRate}%`;
    if (cohortCountEl) cohortCountEl.textContent = cohort.studentCount;
    if (cohortTopScorerEl) {
      cohortTopScorerEl.textContent = cohort.topPerformers.length > 0
        ? `${cohort.topPerformers[0].student.name} (${cohort.topPerformers[0].summary.overallPercentage}%)`
        : '-';
    }

    // Render Histogram
    renderGradeHistogram(cohort.gradeDistribution);

    // Filter students by search
    const filter = (state.searchFilter || '').toLowerCase();
    const filtered = cohort.rankedStudents.filter(r => 
      r.student.name.toLowerCase().includes(filter) ||
      r.student.rollNo.toLowerCase().includes(filter)
    );

    filtered.forEach((item) => {
      const tr = document.createElement('tr');
      const rankBadge = item.summary.classRank === 1 
        ? '<span class="rank-badge rank-1">🥇 1</span>'
        : item.summary.classRank === 2
        ? '<span class="rank-badge rank-2">🥈 2</span>'
        : item.summary.classRank === 3
        ? '<span class="rank-badge rank-3">🥉 3</span>'
        : `<span class="rank-badge">${item.summary.classRank}</span>`;

      tr.innerHTML = `
        <td style="text-align: center;">${rankBadge}</td>
        <td><strong>${escapeHtml(item.student.name)}</strong></td>
        <td><code>${escapeHtml(item.student.rollNo)}</code></td>
        <td style="text-align: center; font-weight: 700;">${item.summary.overallPercentage.toFixed(2)}%</td>
        <td style="text-align: center;"><span style="font-weight: 700;">${item.summary.overallGrade}</span></td>
        <td style="text-align: center;"><span class="status-pill ${item.summary.statusClass}" style="padding: 0.15rem 0.55rem; font-size: 0.725rem;">${item.summary.statusBadge}</span></td>
        <td style="text-align: right;">
          <button type="button" class="btn btn-outline btn-sm view-std-report-btn" data-index="${item.index}">
            📜 View Card
          </button>
          <button type="button" class="btn btn-primary btn-sm edit-std-btn" data-index="${item.index}">
            ✏️ Edit
          </button>
          <button type="button" class="btn btn-danger-outline btn-sm delete-std-btn" data-index="${item.index}" title="Remove Student">
            🗑️
          </button>
        </td>
      `;

      rosterTableBody.appendChild(tr);
    });

    // Attach actions
    document.querySelectorAll('.view-std-report-btn').forEach(btn => {
      btn.addEventListener('click', () => {
        state.activeStudentIndex = parseInt(btn.dataset.index, 10);
        syncStudentDropdown();
        loadStudentIntoStudio(getCurrentStudent());
        switchTab('report-card-panel');
      });
    });

    document.querySelectorAll('.edit-std-btn').forEach(btn => {
      btn.addEventListener('click', () => {
        state.activeStudentIndex = parseInt(btn.dataset.index, 10);
        syncStudentDropdown();
        loadStudentIntoStudio(getCurrentStudent());
        switchTab('studio-panel');
      });
    });

    document.querySelectorAll('.delete-std-btn').forEach(btn => {
      btn.addEventListener('click', () => {
        const idx = parseInt(btn.dataset.index, 10);
        if (state.classData.students.length <= 1) {
          showToast('⚠️ Cannot delete the only student in the roster.', 3000);
          return;
        }
        const removedName = state.classData.students[idx].name;
        state.classData.students.splice(idx, 1);
        if (state.activeStudentIndex >= state.classData.students.length) {
          state.activeStudentIndex = 0;
        }
        syncStudentDropdown();
        renderRosterTable();
        triggerAutoSave();
        showToast(`Removed student: ${removedName}`);
      });
    });
  }

  rosterSearchInput?.addEventListener('input', (e) => {
    state.searchFilter = e.target.value.trim();
    renderRosterTable();
  });

  addStudentRosterBtn?.addEventListener('click', () => {
    const nextNum = state.classData.students.length + 1;
    const newStudent = {
      id: 'std_' + Date.now(),
      name: `Student ${nextNum}`,
      rollNo: `2026-${String(nextNum).padStart(3, '0')}`,
      className: state.classData.name,
      term: state.classData.term,
      attendance: { present: 95, total: 100, percentage: 95.0 },
      behavior: { conduct: 'A', effort: 'A', teamwork: 'A' },
      subjects: [
        { id: 1, name: 'Advanced Mathematics', obtained: 85, max: 100, credits: 4 },
        { id: 2, name: 'Physics & Lab', obtained: 80, max: 100, credits: 4 },
        { id: 3, name: 'Computer Science & AI', obtained: 90, max: 100, credits: 3 }
      ]
    };
    state.classData.students.push(newStudent);
    state.activeStudentIndex = state.classData.students.length - 1;
    syncStudentDropdown();
    renderRosterTable();
    loadStudentIntoStudio(getCurrentStudent());
    triggerAutoSave();
    showToast(`Added new student: ${newStudent.name}`);
  });

  function renderGradeHistogram(dist) {
    if (!histogramBarsContainer) return;
    histogramBarsContainer.innerHTML = '';
    const grades = ['A+', 'A', 'B', 'C', 'D', 'E', 'F'];
    const maxCount = Math.max(1, ...Object.values(dist));

    grades.forEach(g => {
      const count = dist[g] || 0;
      const heightPct = (count / maxCount) * 100;

      const col = document.createElement('div');
      col.className = 'histogram-bar-col';
      col.innerHTML = `
        <span class="histogram-count">${count}</span>
        <div class="histogram-bar" style="height: ${Math.max(6, heightPct)}%;"></div>
        <span class="histogram-label">${g}</span>
      `;
      histogramBarsContainer.appendChild(col);
    });
  }

  // =========================================================================
  // CSV Import / Export & Batch Print
  // =========================================================================
  exportCsvBtn?.addEventListener('click', () => {
    const csvContent = StorageManager.exportRosterToCSV(state.classData);
    if (!csvContent) {
      showToast('⚠️ No student data to export.');
      return;
    }
    const blob = new Blob([csvContent], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `Gradebook_${state.classData.name.replace(/\s+/g, '_')}_${new Date().toISOString().slice(0, 10)}.csv`;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    URL.revokeObjectURL(url);
    showToast('✓ Gradebook exported as CSV.');
  });

  importCsvBtn?.addEventListener('click', () => {
    csvFileInput?.click();
  });

  csvFileInput?.addEventListener('change', (e) => {
    const file = e.target.files[0];
    if (!file) return;

    const reader = new FileReader();
    reader.onload = (event) => {
      const text = event.target.result;
      const parsed = FormValidator.parseCSVToRoster(text);
      if (!parsed.success) {
        alert(`CSV Import Failed: ${parsed.error}`);
        return;
      }
      state.classData.students = parsed.students;
      state.activeStudentIndex = 0;
      syncStudentDropdown();
      loadStudentIntoStudio(getCurrentStudent());
      renderRosterTable();
      triggerAutoSave();
      showToast(`✓ Successfully imported ${parsed.count} students from CSV!`);
    };
    reader.readAsText(file);
    e.target.value = ''; // Reset input
  });

  batchPrintBtn?.addEventListener('click', () => {
    // Generate all report cards sequentially inside a batch container
    const originalContent = printableReportCard.innerHTML;
    let allHtml = '';

    state.classData.students.forEach((std) => {
      const valid = std.subjects.filter(s => typeof s.obtained === 'number' && !isNaN(s.obtained) && typeof s.max === 'number' && s.max > 0);
      const rep = GradeCalculator.generateReportCard(std, valid, {
        systemKey: state.classData.gradingSystem || 'standard',
        passingPercentage: state.classData.passingPercentage || 40.0
      });

      const qrSvg = QRCodeGenerator.generateQRCodeSVG(`VERIFY:${std.rollNo}:${rep.verificationCode}:${rep.summary.overallPercentage}%`, 70);

      const rowsHtml = rep.subjects.map((sub, i) => `
        <tr>
          <td style="text-align: center;">${i + 1}</td>
          <td><strong>${escapeHtml(sub.name)}</strong></td>
          <td style="text-align: center;">${sub.max}</td>
          <td style="text-align: center;">${sub.obtained}</td>
          <td style="text-align: center;">${sub.percentage.toFixed(2)}%</td>
          <td style="text-align: center; font-weight: 700; color: ${sub.isPassed ? '#059669' : '#dc2626'};">${sub.grade}</td>
        </tr>
      `).join('');

      allHtml += `
        <div class="report-card-wrapper tpl-${state.classData.reportCardTemplate || 'ivy'}" style="page-break-after: always; margin-bottom: 2rem;">
          <div class="rc-header">
            <div class="rc-school-emblem">🏛️</div>
            <h2 class="rc-school-name">${state.classData.schoolName}</h2>
            <p class="rc-card-subtitle">Official Student Academic Performance & Grade Report</p>
            <div class="rc-term-badge">${state.classData.term}</div>
          </div>
          <div class="rc-bio-grid">
            <div class="rc-bio-item"><span class="rc-bio-label">Student Name</span><span class="rc-bio-val">${rep.student.name}</span></div>
            <div class="rc-bio-item"><span class="rc-bio-label">Roll Number</span><span class="rc-bio-val">${rep.student.rollNo}</span></div>
            <div class="rc-bio-item"><span class="rc-bio-label">Class</span><span class="rc-bio-val">${rep.student.className}</span></div>
            <div class="rc-bio-item"><span class="rc-bio-label">Date</span><span class="rc-bio-val">${rep.student.date}</span></div>
          </div>
          <table class="rc-table">
            <thead>
              <tr><th>#</th><th>Subject</th><th style="text-align:center;">Max</th><th style="text-align:center;">Obt</th><th style="text-align:center;">%</th><th style="text-align:center;">Grade</th></tr>
            </thead>
            <tbody>${rowsHtml}</tbody>
            <tfoot>
              <tr class="rc-table-total-row">
                <td colspan="2" style="text-align: right;">GRAND TOTAL:</td>
                <td style="text-align: center;">${rep.summary.totalMax}</td>
                <td style="text-align: center;">${rep.summary.totalObtained}</td>
                <td style="text-align: center;">${rep.summary.overallPercentage.toFixed(2)}%</td>
                <td style="text-align: center;">${rep.summary.overallGrade}</td>
              </tr>
            </tfoot>
          </table>
          <div class="rc-summary-strip">
            <div class="rc-summary-card"><div class="label">Percentage</div><div class="val">${rep.summary.overallPercentage.toFixed(2)}%</div></div>
            <div class="rc-summary-card"><div class="label">GPA</div><div class="val">${rep.summary.weightedGpa.toFixed(2)}</div></div>
            <div class="rc-summary-card"><div class="label">Grade</div><div class="val">${rep.summary.overallGrade}</div></div>
            <div class="rc-summary-card"><div class="label">Result</div><div class="val">${rep.summary.status}</div></div>
          </div>
          <div class="rc-challenge-section">
            <div class="rc-insight-card strongest">
              <div class="rc-insight-title">🌟 Strongest Subject</div>
              <div class="rc-insight-subject">${rep.insights.strongest.map(s => s.name).join(', ')}</div>
              <p class="rc-insight-text">${rep.insights.recommendations.strengthTip}</p>
            </div>
            <div class="rc-insight-card weakest">
              <div class="rc-insight-title">🎯 Weakest Subject</div>
              <div class="rc-insight-subject">${rep.insights.weakest.map(s => s.name).join(', ')}</div>
              <p class="rc-insight-text">${rep.insights.recommendations.weaknessTip}</p>
            </div>
          </div>
          <div class="rc-remarks-box">
            <div class="rc-remarks-title">Teacher Remarks:</div>
            <p class="rc-remarks-text">"${rep.summary.overallRemarks}"</p>
          </div>
          <div class="rc-footer-area">
            <div class="rc-qr-stamp">${qrSvg}<div class="rc-qr-verif-code">${rep.verificationCode}</div></div>
            <div class="rc-signatures">
              <div><div class="rc-sig-line"></div><div class="rc-sig-label">Class Teacher</div></div>
              <div><div class="rc-sig-line"></div><div class="rc-sig-label">Principal / Dean</div></div>
              <div><div class="rc-sig-line"></div><div class="rc-sig-label">Parent Signature</div></div>
            </div>
          </div>
        </div>
      `;
    });

    printableReportCard.innerHTML = allHtml;
    switchTab('report-card-panel');
    setTimeout(() => {
      window.print();
      // Restore single view
      populateReportCard();
    }, 250);
  });

  // =========================================================================
  // Report Card Actions: Print, Copy, Export
  // =========================================================================
  rcPrintBtn?.addEventListener('click', () => {
    window.print();
  });

  rcCopyBtn?.addEventListener('click', () => {
    const student = getCurrentStudent();
    const valid = student.subjects.filter(s => typeof s.obtained === 'number' && !isNaN(s.obtained) && typeof s.max === 'number' && s.max > 0);
    const report = GradeCalculator.generateReportCard(student, valid, {
      systemKey: state.classData.gradingSystem || 'standard',
      passingPercentage: state.classData.passingPercentage || 40.0
    });

    const summary = [
      `=== ACADEMIC REPORT CARD ===`,
      `Student: ${report.student.name} (Roll: ${report.student.rollNo})`,
      `School: ${state.classData.schoolName} | Class: ${report.student.className}`,
      `Term: ${state.classData.term}`,
      `---------------------------------------`,
      ...report.subjects.map(s => `${s.name.padEnd(22)}: ${s.obtained}/${s.max} (${s.percentage}%) - Grade ${s.grade}`),
      `---------------------------------------`,
      `Total Marks   : ${report.summary.totalObtained} / ${report.summary.totalMax}`,
      `Percentage    : ${report.summary.overallPercentage}%`,
      `Grade & GPA   : ${report.summary.overallGrade} (GPA: ${report.summary.weightedGpa})`,
      `Final Status  : ${report.summary.status}`,
      `Strongest Sub : ${report.insights.strongest.map(s => s.name).join(', ')} (${report.insights.highestPercentage}%)`,
      `Weakest Sub   : ${report.insights.weakest.map(s => s.name).join(', ')} (${report.insights.lowestPercentage}%)`,
      `Verification  : ${report.verificationCode}`,
      `Teacher Note  : ${report.summary.overallRemarks}`,
      `=======================================`
    ].join('\n');

    navigator.clipboard.writeText(summary)
      .then(() => showToast('✓ Report Card copied to clipboard!'))
      .catch(() => alert('Failed to copy to clipboard.'));
  });

  rcExportJsonBtn?.addEventListener('click', () => {
    const jsonStr = JSON.stringify(state.classData, null, 2);
    const blob = new Blob([jsonStr], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `AcademicData_${state.classData.name.replace(/\s+/g, '_')}.json`;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    URL.revokeObjectURL(url);
    showToast('✓ JSON backup downloaded.');
  });

  // =========================================================================
  // Digital Signature Canvas
  // =========================================================================
  if (sigCanvas && sigCtx) {
    function startDrawing(e) {
      sigDrawing = true;
      sigCtx.beginPath();
      const rect = sigCanvas.getBoundingClientRect();
      const x = (e.clientX || (e.touches && e.touches[0].clientX)) - rect.left;
      const y = (e.clientY || (e.touches && e.touches[0].clientY)) - rect.top;
      sigCtx.moveTo(x, y);
    }

    function draw(e) {
      if (!sigDrawing) return;
      e.preventDefault();
      const rect = sigCanvas.getBoundingClientRect();
      const x = (e.clientX || (e.touches && e.touches[0].clientX)) - rect.left;
      const y = (e.clientY || (e.touches && e.touches[0].clientY)) - rect.top;
      sigCtx.lineWidth = 2.5;
      sigCtx.lineCap = 'round';
      sigCtx.strokeStyle = '#0f172a';
      sigCtx.lineTo(x, y);
      sigCtx.stroke();
    }

    function stopDrawing() {
      sigDrawing = false;
    }

    sigCanvas.addEventListener('mousedown', startDrawing);
    sigCanvas.addEventListener('mousemove', draw);
    sigCanvas.addEventListener('mouseup', stopDrawing);
    sigCanvas.addEventListener('mouseleave', stopDrawing);

    sigCanvas.addEventListener('touchstart', startDrawing);
    sigCanvas.addEventListener('touchmove', draw);
    sigCanvas.addEventListener('touchend', stopDrawing);

    clearSigPadBtn?.addEventListener('click', () => {
      sigCtx.clearRect(0, 0, sigCanvas.width, sigCanvas.height);
    });

    applySigBtn?.addEventListener('click', () => {
      const dataUrl = sigCanvas.toDataURL('image/png');
      if (currentSigTarget === 'teacher') {
        state.teacherSignatureDataUrl = dataUrl;
        showToast('✓ Class Teacher signature applied.');
      } else {
        state.principalSignatureDataUrl = dataUrl;
        showToast('✓ Principal signature applied.');
      }
      sigModal.classList.remove('active');
      if (state.activeTab === 'report-card-panel') {
        populateReportCard();
      }
    });

    openTeacherSigBtn?.addEventListener('click', () => {
      currentSigTarget = 'teacher';
      sigCtx.clearRect(0, 0, sigCanvas.width, sigCanvas.height);
      document.getElementById('sig-modal-title').textContent = 'Draw Teacher Digital Signature';
      sigModal.classList.add('active');
    });

    openPrincipalSigBtn?.addEventListener('click', () => {
      currentSigTarget = 'principal';
      sigCtx.clearRect(0, 0, sigCanvas.width, sigCanvas.height);
      document.getElementById('sig-modal-title').textContent = 'Draw Principal / Dean Digital Signature';
      sigModal.classList.add('active');
    });

    closeSigModalBtn?.addEventListener('click', () => {
      sigModal.classList.remove('active');
    });
  }

  // =========================================================================
  // Settings & Institution Configuration Modal
  // =========================================================================
  const cfgSchoolName = document.getElementById('cfg-school-name');
  const cfgSchoolMotto = document.getElementById('cfg-school-motto');
  const cfgClassName = document.getElementById('cfg-class-name');
  const cfgTerm = document.getElementById('cfg-term');
  const cfgTeacherName = document.getElementById('cfg-teacher-name');
  const cfgPrincipalName = document.getElementById('cfg-principal-name');
  const cfgGradingSystem = document.getElementById('cfg-grading-system');
  const cfgPassThreshold = document.getElementById('cfg-pass-threshold');

  settingsModalBtn?.addEventListener('click', () => {
    if (cfgSchoolName) cfgSchoolName.value = state.classData.schoolName || '';
    if (cfgSchoolMotto) cfgSchoolMotto.value = state.classData.schoolMotto || '';
    if (cfgClassName) cfgClassName.value = state.classData.name || '';
    if (cfgTerm) cfgTerm.value = state.classData.term || '';
    if (cfgTeacherName) cfgTeacherName.value = state.classData.teacherName || '';
    if (cfgPrincipalName) cfgPrincipalName.value = state.classData.principalName || '';
    if (cfgGradingSystem) cfgGradingSystem.value = state.classData.gradingSystem || 'standard';
    if (cfgPassThreshold) cfgPassThreshold.value = state.classData.passingPercentage || 40.0;

    settingsModal?.classList.add('active');
  });

  closeSettingsModalBtn?.addEventListener('click', () => {
    settingsModal?.classList.remove('active');
  });

  saveSettingsBtn?.addEventListener('click', () => {
    if (cfgSchoolName) state.classData.schoolName = cfgSchoolName.value.trim();
    if (cfgSchoolMotto) state.classData.schoolMotto = cfgSchoolMotto.value.trim();
    if (cfgClassName) state.classData.name = cfgClassName.value.trim();
    if (cfgTerm) state.classData.term = cfgTerm.value.trim();
    if (cfgTeacherName) state.classData.teacherName = cfgTeacherName.value.trim();
    if (cfgPrincipalName) state.classData.principalName = cfgPrincipalName.value.trim();
    if (cfgGradingSystem) state.classData.gradingSystem = cfgGradingSystem.value;
    if (cfgPassThreshold) state.classData.passingPercentage = parseFloat(cfgPassThreshold.value) || 40.0;

    settingsModal?.classList.remove('active');
    triggerAutoSave();
    loadStudentIntoStudio(getCurrentStudent());
    updateLiveDashboard();
    renderRosterTable();
    showToast('✓ Academic settings saved!');
  });

  resetDemoClassBtn?.addEventListener('click', () => {
    if (confirm('Reset entire classroom to default sample dataset? Any unsaved edits will be lost.')) {
      state.classData = StorageManager.resetToDefault();
      state.activeStudentIndex = 0;
      settingsModal?.classList.remove('active');
      syncStudentDropdown();
      loadStudentIntoStudio(getCurrentStudent());
      renderRosterTable();
      updateLiveDashboard();
      showToast('✓ Class reset to default sample dataset.');
    }
  });

  // =========================================================================
  // Theme & Auto-Save
  // =========================================================================
  function applyTheme(theme) {
    state.theme = theme;
    document.documentElement.setAttribute('data-theme', theme);
    localStorage.setItem('gradeapp_theme', theme);
    if (themeIcon) {
      themeIcon.textContent = theme === 'dark' ? '☀️' : '🌙';
    }
  }

  themeToggleBtn?.addEventListener('click', () => {
    const nextTheme = state.theme === 'dark' ? 'light' : 'dark';
    applyTheme(nextTheme);
  });

  let autoSaveTimeout = null;
  function triggerAutoSave() {
    if (saveStatusIndicator) {
      saveStatusIndicator.textContent = 'Saving...';
      saveStatusIndicator.style.opacity = '0.6';
    }
    clearTimeout(autoSaveTimeout);
    autoSaveTimeout = setTimeout(() => {
      StorageManager.saveActiveClass(state.classData);
      if (saveStatusIndicator) {
        saveStatusIndicator.textContent = '✓ Auto-Saved';
        saveStatusIndicator.style.opacity = '1';
      }
    }, 400);
  }

  // Toast Notification System
  function showToast(message, duration = 2800) {
    let container = document.querySelector('.toast-container');
    if (!container) {
      container = document.createElement('div');
      container.className = 'toast-container';
      document.body.appendChild(container);
    }
    const toast = document.createElement('div');
    toast.className = 'toast';
    toast.innerHTML = message;
    container.appendChild(toast);
    setTimeout(() => {
      toast.style.opacity = '0';
      toast.style.transition = 'opacity 0.3s ease';
      setTimeout(() => toast.remove(), 300);
    }, duration);
  }

  function escapeHtml(text) {
    if (!text) return '';
    const map = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#039;' };
    return text.toString().replace(/[&<>"']/g, m => map[m]);
  }
});
