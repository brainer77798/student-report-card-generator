/**
 * Student Grade & Report Card Generator
 * Master Application Controller (app.js)
 * 
 * Production-ready software featuring:
 * - Enterprise cryptographic authentication, verification, and role-based access control
 * - Classroom Gradebook Roster management & cohort statistical analytics
 * - Single-student interactive studio with real-time reactive calculations
 * - Multi-template official report cards (Ivy Prestige, Modern Executive, STEM Apex)
 * - Anti-tamper dynamic QR Code verification stamps
 * - HTML5 Digital Signature Pad for authentic signing
 * - CSV Roster Import/Export & JSON persistence
 * - Enhanced Challenge Feature: Strongest & Weakest subject diagnostics with target deficits
 */

document.addEventListener('DOMContentLoaded', () => {
  // 1. Application State & User Sandboxing
  // Nobody signed in => a guest workspace (never silently the demo teacher)
  const initialUser = AuthManager.getCurrentUser();
  const initialSandbox = StorageManager.loadUserDataForAccount(initialUser);

  const state = {
    classData: initialSandbox.classData,
    tasks: initialSandbox.tasks || [],
    activeStudentIndex: 0,
    draftStudent: null, // a new student being typed in the Studio; joins the class only once it has content
    activeTab: 'studio-panel',
    taskFilter: 'all',
    taskSearch: '',
    theme: localStorage.getItem('gradeapp_theme') || 'light',
    currentUser: initialUser,
    searchFilter: '',
    otp: null // the sign-up, upgrade or password-recovery flow in progress (see initAuthUI)
  };

  // Helper to get currently active student
  // A new class has no students. The Studio edits a blank draft that joins the class only once it holds a name,
  // a roll number or a mark, so an empty record is never saved, counted, ranked or printed.
  function newDraftStudent() {
    return {
      id: `std_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`,
      name: '',
      rollNo: '',
      className: state.classData.name,
      term: state.classData.term,
      behavior: { conduct: 'A', effort: 'A', teamwork: 'A' },
      subjects: []
    };
  }

  function draftHasContent(draft) {
    const markEntered = (sub) => sub.obtained !== '' && sub.obtained !== null && sub.obtained !== undefined;
    return !!(String(draft.name || '').trim() || String(draft.rollNo || '').trim() || draft.subjects.some(markEntered));
  }

  // Moves the draft into the class once it has content. Returns true when a student was added.
  function adoptDraftStudent() {
    const draft = state.draftStudent;
    if (!draft || !draftHasContent(draft)) return false;
    state.classData.students.push(draft);
    state.activeStudentIndex = state.classData.students.length - 1;
    state.draftStudent = null;
    return true;
  }

  function getCurrentStudent() {
    if (!state.classData.students || state.classData.students.length === 0) {
      if (!state.draftStudent) state.draftStudent = newDraftStudent();
      state.activeStudentIndex = 0;
      return state.draftStudent;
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

  // DOM Elements - Auth & User Profile
  const userProfileBtn = document.getElementById('user-profile-btn');
  const userDropdownMenu = document.getElementById('user-dropdown-menu');
  const userAvatar = document.getElementById('user-avatar');
  const userNameDisp = document.getElementById('user-name-disp');
  const userRoleBadge = document.getElementById('user-role-badge');
  const ddUserName = document.getElementById('dd-user-name');
  const ddUserEmail = document.getElementById('dd-user-email');
  const ddUserRole = document.getElementById('dd-user-role');
  const menuSwitchAccount = document.getElementById('menu-switch-account');
  const menuChangePassword = document.getElementById('menu-change-password');
  const menuSignOut = document.getElementById('menu-sign-out');

  // DOM Elements - Auth Modal
  const authModal = document.getElementById('auth-modal');
  const closeAuthModalBtn = document.getElementById('close-auth-modal-btn');
  const authNavTabs = document.getElementById('auth-nav-tabs');
  const authAlertBox = document.getElementById('auth-alert-box');
  const authSubpanels = document.querySelectorAll('.auth-subpanel');
  const signinForm = document.getElementById('signin-form');
  const signupForm = document.getElementById('signup-form');
  const forgotForm = document.getElementById('forgot-form');
  const otpForm = document.getElementById('otp-form');
  const resetPasswordForm = document.getElementById('reset-password-form');
  const linkForgotPassword = document.getElementById('link-forgot-password');
  const otpCodeHint = document.getElementById('otp-code-hint');
  const otpInstructionText = document.getElementById('otp-instruction-text');
  const otpHintLabel = document.getElementById('otp-hint-label');
  const otpDemoHintBox = document.getElementById('otp-demo-hint-box');
  const btnResendOtp = document.getElementById('btn-resend-otp');
  const btnOtpGatewaySettings = document.getElementById('btn-otp-gateway-settings');
  const signupPwFill = document.getElementById('signup-pw-fill');
  const signupPwLabel = document.getElementById('signup-pw-label');
  const signupPasswordInput = document.getElementById('signup-password');
  const signupRoleSelect = document.getElementById('signup-role');
  const signupRollGroup = document.getElementById('signup-roll-group');
  const otpBoxes = document.querySelectorAll('.otp-box');
  const btnOtpChangeEmail = document.getElementById('btn-otp-change-email');
  const cloudConfigBanner = document.getElementById('cloud-config-banner');
  const upgradeForm = document.getElementById('upgrade-form');
  const changePasswordForm = document.getElementById('change-password-form');
  const deleteAccountForm = document.getElementById('delete-account-form');
  const resetNewPasswordInput = document.getElementById('reset-new-password');
  const resetPwFill = document.getElementById('reset-pw-fill');
  const resetPwLabel = document.getElementById('reset-pw-label');
  const menuUpgradeCloud = document.getElementById('menu-upgrade-cloud');
  const menuDeleteAccount = document.getElementById('menu-delete-account');
  const MODE_CLOUD = Account.CLOUD;
  const MODE_LOCAL = Account.LOCAL;

  // Demo Login Chips
  const demoLoginFaculty = document.getElementById('demo-login-faculty');
  const demoLoginStudent = document.getElementById('demo-login-student');
  const demoLoginAdmin = document.getElementById('demo-login-admin');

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
  const rcRestoreJsonBtn = document.getElementById('rc-restore-json-btn');
  const jsonFileInput = document.getElementById('json-file-input');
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

  // DOM Elements - Task Management & Sandboxing
  const taskCreateForm = document.getElementById('task-create-form');
  const taskInputTitle = document.getElementById('task-input-title');
  const taskInputSubject = document.getElementById('task-input-subject');
  const taskInputPriority = document.getElementById('task-input-priority');
  const taskInputDuedate = document.getElementById('task-input-duedate');
  const taskFilterPills = document.getElementById('task-filter-pills');
  const taskSearchInput = document.getElementById('task-search-input');
  const tasksListContainer = document.getElementById('tasks-list-container');
  const tasksPendingBadge = document.getElementById('tasks-pending-badge');
  const tasksUserOwnerName = document.getElementById('tasks-user-owner-name');
  const weakestConvertTaskBtn = document.getElementById('weakest-convert-task-btn');

  // KPI elements
  const taskStatTotal = document.getElementById('task-stat-total');
  const taskStatPending = document.getElementById('task-stat-pending');
  const taskStatCompleted = document.getElementById('task-stat-completed');
  const taskStatHigh = document.getElementById('task-stat-high');
  const taskCntAll = document.getElementById('task-cnt-all');
  const taskCntPending = document.getElementById('task-cnt-pending');
  const taskCntCompleted = document.getElementById('task-cnt-completed');
  const taskCntHigh = document.getElementById('task-cnt-high');

  let currentSigTarget = 'teacher';
  let sigDrawing = false;
  let sigCtx = sigCanvas ? sigCanvas.getContext('2d') : null;

  // Initialize Theme
  applyTheme(state.theme);

  // Initialize Auth State & UI
  // Cloud accounts (Supabase). init() is synchronous; restoring a saved session is not, so the sign-in dialog
  // waits for that check. Visitors who are not signed in start at the dialog; closing it browses as a guest.
  const cloudStatus = CloudAuth.init();
  if (cloudConfigBanner && !cloudStatus.configured) {
    cloudConfigBanner.textContent = `⚠️ ${cloudStatus.error}`;
    cloudConfigBanner.style.display = 'block';
  }
  initAuthUI();
  restoreCloudSession();

  // Initialize Application Data
  syncStudentDropdown();
  loadStudentIntoStudio(getCurrentStudent());
  renderRosterTable();
  updateLiveDashboard();
  renderTasksPanel();

  // =========================================================================
  // AUTHENTICATION & SECURITY CONTROLLER
  // =========================================================================
  function initAuthUI() {
    const sandbox = StorageManager.loadUserDataForAccount(state.currentUser); // null user = guest workspace
    state.classData = sandbox.classData;
    state.tasks = sandbox.tasks || [];
    if (state.currentUser) {
      updateUserProfileDisplay();
    } else {
      showGuestProfile();
    }
    renderTasksPanel();

    // Attach password toggle buttons
    document.querySelectorAll('.password-toggle-btn').forEach(btn => {
      btn.addEventListener('click', () => {
        const targetId = btn.dataset.target;
        const inp = document.getElementById(targetId);
        if (inp) {
          if (inp.type === 'password') {
            inp.type = 'text';
            btn.textContent = '🔒';
          } else {
            inp.type = 'password';
            btn.textContent = '👁️';
          }
        }
      });
    });

    // Password strength meter
    signupPasswordInput?.addEventListener('input', (e) => {
      const evaluation = AuthManager.evaluatePasswordStrength(e.target.value);
      if (signupPwFill && signupPwLabel) {
        signupPwFill.style.width = `${evaluation.percentage}%`;
        signupPwFill.style.backgroundColor = evaluation.color;
        signupPwLabel.textContent = evaluation.label;
        signupPwLabel.style.color = evaluation.color;
      }
    });

    // Role select change in Sign Up
    signupRoleSelect?.addEventListener('change', (e) => {
      if (signupRollGroup) {
        signupRollGroup.style.display = e.target.value === 'student' ? 'block' : 'none';
      }
    });

    // Subpanel switching in Auth Modal
    authNavTabs?.querySelectorAll('.auth-nav-btn').forEach(btn => {
      btn.addEventListener('click', () => {
        authNavTabs.querySelectorAll('.auth-nav-btn').forEach(b => b.classList.remove('active'));
        btn.classList.add('active');
        const target = btn.dataset.subpanel;
        switchAuthSubpanel(target);
      });
    });

    // Link: Forgot Password
    linkForgotPassword?.addEventListener('click', (e) => {
      e.preventDefault();
      switchAuthSubpanel('auth-sub-forgot');
    });

    // Back to Sign In links
    document.querySelectorAll('.back-to-signin-link').forEach(link => {
      link.addEventListener('click', (e) => {
        e.preventDefault();
        switchAuthSubpanel('auth-sub-signin');
        if (authNavTabs) {
          authNavTabs.querySelectorAll('.auth-nav-btn').forEach(b => b.classList.remove('active'));
          document.getElementById('auth-tab-signin')?.classList.add('active');
        }
      });
    });

    // OTP 6-box input: typing auto-advances; pasting (or one-time-code autofill) a whole code fills every box
    function fillOtpBoxes(startIndex, rawDigits) {
      const digits = String(rawDigits || '').replace(/[^0-9]/g, '');
      if (!digits) return;
      for (let i = 0; i < digits.length && startIndex + i < otpBoxes.length; i++) {
        otpBoxes[startIndex + i].value = digits[i];
      }
      otpBoxes[Math.min(startIndex + digits.length, otpBoxes.length - 1)].focus();
    }

    otpBoxes.forEach((box, index) => {
      box.removeAttribute('maxlength'); // a 1-character limit would cut a pasted / autofilled code down to one digit
      box.setAttribute('aria-label', `Digit ${index + 1} of ${otpBoxes.length}`);
      box.addEventListener('input', (e) => {
        const digits = e.target.value.replace(/[^0-9]/g, '');
        // typing into an already filled box yields e.g. "52": keep only the newly typed character
        const picked = e.inputType === 'insertText' ? digits.slice(-1) : digits;
        e.target.value = '';
        fillOtpBoxes(index, picked);
      });

      box.addEventListener('paste', (e) => {
        e.preventDefault();
        const pasted = ((e.clipboardData || window.clipboardData).getData('text') || '').replace(/[^0-9]/g, '');
        fillOtpBoxes(pasted.length >= otpBoxes.length ? 0 : index, pasted);
      });

      box.addEventListener('keydown', (e) => {
        if (e.key === 'Backspace' && !e.target.value && index > 0) {
          otpBoxes[index - 1].focus();
        }
      });
    });

    // ---- shared helpers for the sign-in, sign-up, recovery and account screens -----------------------
    // While a request runs, the button says what is happening and cannot be pressed twice.
    function busy(button, label) {
      if (!button) return () => {};
      const original = button.textContent;
      button.textContent = label;
      button.disabled = true;
      return () => { button.textContent = original; button.disabled = false; };
    }

    // Cloud codes are never shown on screen: they arrive by e-mail (the demo box stays hidden).
    function showCloudOtpScreen(email, message) {
      switchAuthSubpanel('auth-sub-otp');
      if (otpInstructionText) {
        otpInstructionText.textContent = `${message || ''} Enter the ${otpBoxes.length}-digit code sent to ${email}.`.trim();
      }
      if (otpDemoHintBox) otpDemoHintBox.style.display = 'none';
      if (otpCodeHint) otpCodeHint.textContent = '------';
      if (btnOtpGatewaySettings) btnOtpGatewaySettings.style.display = 'none';
      if (btnOtpChangeEmail) btnOtpChangeEmail.style.display = '';
      startResendCooldown(CloudAuth.RESEND_COOLDOWN_SECONDS);
    }

    function showResetStage() {
      switchAuthSubpanel('auth-sub-reset');
      ['reset-new-password', 'reset-confirm-password'].forEach((id) => {
        const field = document.getElementById(id);
        if (field) field.value = '';
      });
      if (resetNewPasswordInput) setTimeout(() => resetNewPasswordInput.focus(), 100);
    }

    // Demo Account Instant Sign-Ins (demo accounts are local accounts, so they always work offline)
    async function demoSignIn(email) {
      const res = await Account.signIn(email, 'Password123!', true);
      if (!res.success) {
        showAuthAlert(res.error || 'The demo sign-in did not work. Its password may have been changed; use "Forgot Password".', 'danger');
        return;
      }
      state.otp = null;
      handleSignInSuccess(res.user);
    }

    demoLoginFaculty?.addEventListener('click', () => demoSignIn('teacher@apex.edu'));
    demoLoginStudent?.addEventListener('click', () => demoSignIn('student@apex.edu'));
    demoLoginAdmin?.addEventListener('click', () => demoSignIn('admin@apex.edu'));

    // Sign In: the account type is decided from the e-mail address (local or cloud)
    signinForm?.addEventListener('submit', async (e) => {
      e.preventDefault();
      const email = document.getElementById('signin-email').value;
      const pw = document.getElementById('signin-password').value;
      const remember = document.getElementById('signin-remember').checked;
      const done = busy(document.getElementById('signin-submit-btn'), 'Verifying credentials...');
      let res;
      try {
        res = await Account.signIn(email, pw, remember);
      } finally {
        done();
      }
      if (!res.success) {
        if (res.requiresVerification) {
          state.otp = { kind: 'verify-legacy', mode: MODE_LOCAL, email: res.email };
          showOtpScreen(res.email, res.otpCode, 'Email Verification', res.delivery);
          return;
        }
        if (res.needsCode) {
          state.otp = { kind: 'signup', mode: MODE_CLOUD, email: res.email };
          showCloudOtpScreen(res.email, 'Your email address is not verified yet.');
          return;
        }
        showAuthAlert(res.error, 'danger');
        return;
      }
      state.otp = null;
      handleSignInSuccess(res.user);
    });

    // Create Account: always a cloud account (Supabase). The e-mailed code confirms the address.
    signupForm?.addEventListener('submit', async (e) => {
      e.preventDefault();
      const name = document.getElementById('signup-name').value;
      const email = document.getElementById('signup-email').value;
      const role = document.getElementById('signup-role').value;
      const rollNo = document.getElementById('signup-roll')?.value;
      const inst = document.getElementById('signup-inst').value;
      const pw = document.getElementById('signup-password').value;
      const confirmPw = document.getElementById('signup-confirm-password').value;

      if (pw !== confirmPw) {
        showAuthAlert('Passwords do not match. Please ensure both fields are identical.', 'danger');
        return;
      }
      const done = busy(document.getElementById('signup-submit-btn'), 'Creating account...');
      let res;
      try {
        res = await Account.signUp({ name, email, password: pw, role, institution: inst, rollNo });
      } finally {
        done();
      }
      if (!res.success) {
        showAuthAlert(res.error, 'danger');
        return;
      }
      if (res.user) {
        state.otp = null;
        handleSignInSuccess(res.user); // confirmation is turned off in Supabase: signed in straight away
        return;
      }
      state.otp = { kind: 'signup', mode: MODE_CLOUD, email: res.email };
      showCloudOtpScreen(res.email, res.message);
    });

    // Password recovery, step 1: the same generic answer for every address
    forgotForm?.addEventListener('submit', async (e) => {
      e.preventDefault();
      const email = document.getElementById('forgot-email').value;
      const done = busy(document.getElementById('forgot-submit-btn'), 'Sending code...');
      let res;
      try {
        res = await Account.requestReset(email);
      } finally {
        done();
      }
      if (!res.success) {
        showAuthAlert(res.error, 'danger');
        return;
      }
      state.otp = { kind: 'reset', mode: res.mode, email: res.email, verified: false, code: '' };
      if (res.mode === MODE_LOCAL) {
        showOtpScreen(res.email, res.otpCode, 'Password Reset', res.delivery);
      } else {
        showCloudOtpScreen(res.email, res.message);
      }
    });

    // Step 2: check the code (sign-up, upgrade, legacy verification or password recovery)
    otpForm?.addEventListener('submit', async (e) => {
      e.preventDefault();
      const flow = state.otp;
      if (!flow) {
        showAuthAlert('This code request has ended. Please start again.', 'danger');
        return;
      }
      const entered = Array.from(otpBoxes, (box) => box.value.trim()).join('');
      if (entered.length !== otpBoxes.length) {
        showAuthAlert(`Please enter all ${otpBoxes.length} digits of your code.`, 'danger');
        return;
      }
      const done = busy(otpForm.querySelector('button[type="submit"]'), 'Verifying...');
      try {
        if (flow.kind === 'signup' || flow.kind === 'upgrade') {
          const res = await Account.verifySignupCode({ email: flow.email, code: entered, upgrade: flow.kind === 'upgrade' });
          if (!res.success) {
            showAuthAlert(res.error, 'danger');
            return;
          }
          state.otp = null;
          showToast(res.upgraded ? `☁️ ${res.message}` : '✓ Email verified. Welcome!');
          handleSignInSuccess(res.user);
          return;
        }
        if (flow.kind === 'verify-legacy') {
          const verifyRes = AuthManager.confirmEmailVerification(flow.email, entered);
          if (!verifyRes.success) {
            showAuthAlert(verifyRes.error, 'danger');
            return;
          }
          state.otp = null;
          showToast('✓ Email successfully verified! Please sign in.');
          switchAuthSubpanel('auth-sub-signin');
          const signinEmailField = document.getElementById('signin-email');
          if (signinEmailField) signinEmailField.value = flow.email;
          document.getElementById('signin-password')?.focus();
          return;
        }
        if (flow.kind === 'reset') {
          const check = await Account.verifyResetCode({ mode: flow.mode, email: flow.email, code: entered });
          if (!check.success) {
            showAuthAlert(check.error, 'danger');
            return;
          }
          flow.verified = true;
          if (flow.mode === MODE_LOCAL) flow.code = entered; // a local reset checks the code again at the last step
          showResetStage();
        }
      } finally {
        done();
      }
    });

    // "Send a new code": the previous code stops working; cloud codes wait out Supabase's interval
    btnResendOtp?.addEventListener('click', async () => {
      const flow = state.otp;
      if (!flow) return;
      btnResendOtp.disabled = true;
      btnResendOtp.textContent = 'Sending...';
      let res;
      if (flow.mode === MODE_CLOUD && (flow.kind === 'signup' || flow.kind === 'upgrade')) {
        res = await Account.resendSignupCode(flow.email);
      } else if (flow.mode === MODE_CLOUD) {
        res = await Account.requestReset(flow.email);
      } else if (flow.kind === 'reset') {
        res = await AuthManager.resendCode(flow.email, 'password_reset');
      } else {
        res = await AuthManager.resendCode(flow.email, 'email_verification');
      }
      if (!res.success) {
        showAuthAlert(res.error, 'danger');
        startResendCooldown(res.retryAfter || 5);
        return;
      }
      if (flow.mode === MODE_CLOUD) {
        showCloudOtpScreen(flow.email, res.message);
        showAuthAlert('A new code was sent. The previous code no longer works.', 'success');
      } else {
        showOtpScreen(res.email, res.otpCode, flow.kind === 'reset' ? 'Password Reset' : 'Email Verification', res.delivery);
        showAuthAlert('A new code was issued. The previous code no longer works.', 'success');
      }
    });

    btnOtpChangeEmail?.addEventListener('click', () => {
      const flow = state.otp;
      state.otp = null;
      if (flow && (flow.kind === 'signup' || flow.kind === 'upgrade')) {
        switchAuthSubpanel(flow.kind === 'signup' ? 'auth-sub-signup' : 'auth-sub-upgrade');
      } else {
        switchAuthSubpanel('auth-sub-forgot');
        const forgotEmailField = document.getElementById('forgot-email');
        if (forgotEmailField && flow) forgotEmailField.value = flow.email;
      }
    });

    btnOtpGatewaySettings?.addEventListener('click', () => openGatewaySettings());

    // Password recovery, step 3: only reachable after a verified code in this tab
    resetNewPasswordInput?.addEventListener('input', (e) => {
      const evaluation = AuthManager.evaluatePasswordStrength(e.target.value);
      if (resetPwFill && resetPwLabel) {
        resetPwFill.style.width = `${evaluation.percentage}%`;
        resetPwFill.style.backgroundColor = evaluation.color;
        resetPwLabel.textContent = evaluation.label;
        resetPwLabel.style.color = evaluation.color;
      }
    });

    resetPasswordForm?.addEventListener('submit', async (e) => {
      e.preventDefault();
      const flow = state.otp;
      if (!flow || flow.kind !== 'reset' || !flow.verified) {
        showAuthAlert('Please verify the code from your email first.', 'danger');
        switchAuthSubpanel('auth-sub-forgot');
        return;
      }
      const newPw = document.getElementById('reset-new-password').value;
      const confirmPw = document.getElementById('reset-confirm-password').value;
      if (newPw !== confirmPw) {
        showAuthAlert('New passwords do not match.', 'danger');
        return;
      }
      const done = busy(document.getElementById('reset-submit-btn'), 'Updating password...');
      let res;
      try {
        res = await Account.completeReset({ mode: flow.mode, email: flow.email, code: flow.code, password: newPw });
      } finally {
        done();
      }
      if (!res.success) {
        showAuthAlert(res.error, 'danger');
        if (res.needsVerification) {
          state.otp = null;
          switchAuthSubpanel('auth-sub-forgot');
        }
        return;
      }
      state.otp = null;
      showToast(`✓ ${res.message || 'Password updated. Please sign in with your new password.'}`);
      switchAuthSubpanel('auth-sub-signin');
      const signinEmailAfterReset = document.getElementById('signin-email');
      if (signinEmailAfterReset) signinEmailAfterReset.value = flow.email;
      document.getElementById('signin-password')?.focus();
    });

    // Leaving a reset half-way ends its recovery session (no-op when there is none)
    document.querySelectorAll('.back-to-signin-link').forEach((link) => {
      link.addEventListener('click', () => {
        state.otp = null;
        CloudAuth.cancelPasswordReset();
      });
    });

    // Upgrade a local account (password is checked once, never stored)
    menuUpgradeCloud?.addEventListener('click', () => {
      userDropdownMenu?.classList.remove('active');
      if (!state.currentUser || state.currentUser.provider === 'supabase') return;
      document.getElementById('upgrade-email').value = state.currentUser.email;
      document.getElementById('upgrade-password').value = '';
      openAuthModal('auth-sub-upgrade');
    });

    upgradeForm?.addEventListener('submit', async (e) => {
      e.preventDefault();
      const email = document.getElementById('upgrade-email').value;
      const passwordField = document.getElementById('upgrade-password');
      const pw = passwordField.value;
      passwordField.value = '';
      const done = busy(document.getElementById('upgrade-submit-btn'), 'Checking your account...');
      let res;
      try {
        res = await Account.upgradeLocal({ email, password: pw });
      } finally {
        done();
      }
      if (!res.success) {
        if (res.requiresVerification) {
          state.otp = { kind: 'verify-legacy', mode: MODE_LOCAL, email: res.email };
          showOtpScreen(res.email, res.otpCode, 'Email Verification', res.delivery);
          return;
        }
        showAuthAlert(res.error, 'danger');
        return;
      }
      if (res.upgraded) {
        showToast(`☁️ ${res.message}`);
        handleSignInSuccess(res.user);
        return;
      }
      state.otp = { kind: 'upgrade', mode: MODE_CLOUD, email: res.email };
      showCloudOtpScreen(res.email, res.message);
    });

    // Change password (cloud accounts): current password is checked again before the change
    changePasswordForm?.addEventListener('submit', async (e) => {
      e.preventDefault();
      const currentPw = document.getElementById('change-current-password');
      const newPw = document.getElementById('change-new-password');
      const confirmPw = document.getElementById('change-confirm-password');
      if (newPw.value !== confirmPw.value) {
        showAuthAlert('The new passwords do not match.', 'danger');
        return;
      }
      const current = currentPw.value;
      const next = newPw.value;
      [currentPw, newPw, confirmPw].forEach((field) => { field.value = ''; });
      const done = busy(document.getElementById('change-submit-btn'), 'Changing password...');
      let res;
      try {
        res = await Account.changeCloudPassword({ currentPassword: current, newPassword: next });
      } finally {
        done();
      }
      if (!res.success) {
        showAuthAlert(res.error, 'danger');
        return;
      }
      authModal?.classList.remove('active');
      showToast(`✓ ${res.message}`);
    });

    // Delete account (cloud accounts): password + typed confirmation, deletion happens on the server
    menuDeleteAccount?.addEventListener('click', () => {
      userDropdownMenu?.classList.remove('active');
      document.getElementById('delete-password').value = '';
      document.getElementById('delete-confirm-text').value = '';
      openAuthModal('auth-sub-delete');
    });

    deleteAccountForm?.addEventListener('submit', async (e) => {
      e.preventDefault();
      const passwordField = document.getElementById('delete-password');
      const confirmField = document.getElementById('delete-confirm-text');
      if (confirmField.value.trim() !== 'DELETE') {
        showAuthAlert('Type DELETE in capitals to confirm.', 'danger');
        return;
      }
      const pw = passwordField.value;
      passwordField.value = '';
      const done = busy(document.getElementById('delete-submit-btn'), 'Deleting account...');
      let res;
      try {
        res = await Account.deleteCloudAccount({ password: pw, user: state.currentUser });
      } finally {
        done();
      }
      if (!res.success) {
        showAuthAlert(res.error, 'danger');
        return;
      }
      signOutNow('Your account and its cloud data have been deleted.');
    });

    // User Profile Dropdown Toggle
    userProfileBtn?.addEventListener('click', (e) => {
      e.stopPropagation();
      userDropdownMenu?.classList.toggle('active');
    });

    document.addEventListener('click', () => {
      userDropdownMenu?.classList.remove('active');
    });

    menuSwitchAccount?.addEventListener('click', () => {
      userDropdownMenu?.classList.remove('active');
      openAuthModal('auth-sub-signin');
    });

    menuChangePassword?.addEventListener('click', () => {
      userDropdownMenu?.classList.remove('active');
      if (state.currentUser && state.currentUser.provider === 'supabase') {
        ['change-current-password', 'change-new-password', 'change-confirm-password'].forEach((id) => {
          const field = document.getElementById(id);
          if (field) field.value = '';
        });
        openAuthModal('auth-sub-change');
        return;
      }
      openAuthModal('auth-sub-forgot');
      const forgotEmailInput = document.getElementById('forgot-email');
      if (forgotEmailInput && state.currentUser) forgotEmailInput.value = state.currentUser.email;
    });

    menuSignOut?.addEventListener('click', () => {
      userDropdownMenu?.classList.remove('active');
      signOutNow();
    });

    // Sign-out from another tab, or a recovery started from a link, is handled here too
    CloudAuth.onChange((event) => {
      if (event.type === 'signed-out' && state.currentUser && state.currentUser.provider === 'supabase') {
        signOutNow('You were signed out in another tab.');
      } else if (event.type === 'recovery' && event.email) {
        state.otp = { kind: 'reset', mode: MODE_CLOUD, email: event.email, verified: true, code: '' };
        openAuthModal('auth-sub-reset');
        showAuthAlert('Choose a new password to finish resetting your account.', 'success');
      }
    });

    // Ends the current session: the workspace falls back to the guest sandbox and the sign-in dialog opens.
    // The user is cleared first so the sign-out event from the cloud client does not run this twice.
    function signOutNow(message) {
      flushAutoSave(); // keep the last edits of the account that is signing out
      state.currentUser = null;
      state.tasks = [];
      state.otp = null;
      state.draftStudent = null;
      const guestSandbox = StorageManager.loadUserDataForAccount(null);
      state.classData = guestSandbox.classData;
      state.activeStudentIndex = 0;
      showGuestProfile();

      syncStudentDropdown();
      loadStudentIntoStudio(getCurrentStudent());
      renderRosterTable();
      updateLiveDashboard();
      renderTasksPanel();

      Promise.resolve(Account.signOut()).catch(() => {});
      showToast(message || 'You have been signed out. Sandbox session cleared.');
      openAuthModal('auth-sub-signin');
    }

    closeAuthModalBtn?.addEventListener('click', () => {
      authModal?.classList.remove('active');
    });
  }

  // The account menu only offers what fits the signed-in account type
  function updateAccountMenu() {
    const user = state.currentUser;
    const isCloud = !!user && user.provider === 'supabase';
    const canUpgrade = !!user && !isCloud && Account.isUpgradable(user.email);
    if (menuUpgradeCloud) menuUpgradeCloud.style.display = canUpgrade ? '' : 'none';
    if (menuDeleteAccount) menuDeleteAccount.style.display = isCloud ? '' : 'none';
  }

  // Restores a saved cloud session. Until this finishes the workspace stays a guest workspace and the
  // sign-in dialog is not decided, so nobody is shown as signed in (or asked to sign in) on a guess.
  function restoreCloudSession() {
    const showSignIn = () => { if (!state.currentUser) openAuthModal('auth-sub-signin'); };
    CloudAuth.restore().then((cloudUser) => {
      if (state.currentUser) return; // a local session is already active
      if (cloudUser) {
        handleSignInSuccess(cloudUser);
        return;
      }
      const pendingEmail = CloudAuth.pendingRecoveryEmail();
      if (pendingEmail) {
        // a reload in the middle of a reset must not sign the user in: they finish the password step first
        state.otp = { kind: 'reset', mode: MODE_CLOUD, email: pendingEmail, verified: true, code: '' };
        openAuthModal('auth-sub-reset');
        showAuthAlert('Your code was verified. Choose a new password to finish resetting your account.', 'success');
        return;
      }
      showSignIn();
    }).catch(showSignIn);
  }

  function showGuestProfile() {
    updateAccountMenu();
    if (userAvatar) userAvatar.textContent = 'G';
    if (userNameDisp) userNameDisp.textContent = 'Guest';
    if (userRoleBadge) {
      userRoleBadge.textContent = 'GUEST';
      userRoleBadge.className = 'user-role-badge role-student';
    }
    if (ddUserName) ddUserName.textContent = 'Guest (not signed in)';
    if (ddUserEmail) ddUserEmail.textContent = 'Sign in to keep your work in a private account';
    if (ddUserRole) {
      ddUserRole.textContent = 'Guest';
      ddUserRole.className = 'user-role-badge role-student';
    }
  }

  // "Prof. Marcus Holloway" -> ["Marcus", "Holloway"]: leading titles are not a name
  function nameWithoutTitles(fullName) {
    const titles = /^(dr|prof|professor|mr|mrs|ms|miss|mx|sir|madam|rev)\.?$/i;
    const parts = String(fullName || '').trim().split(/\s+/).filter(Boolean);
    while (parts.length > 1 && titles.test(parts[0])) parts.shift();
    return parts;
  }

  function updateUserProfileDisplay() {
    if (!state.currentUser) return;
    const user = state.currentUser;
    updateAccountMenu();

    const initials = nameWithoutTitles(user.name).map(n => n[0]).join('').slice(0, 2).toUpperCase() || 'U';
    if (userAvatar) userAvatar.textContent = initials;
    if (userNameDisp) userNameDisp.textContent = nameWithoutTitles(user.name)[0] || user.name;
    if (userRoleBadge) {
      userRoleBadge.textContent = user.role.toUpperCase();
      userRoleBadge.className = `user-role-badge role-${user.role}`;
    }

    if (ddUserName) ddUserName.textContent = user.name;
    if (ddUserEmail) ddUserEmail.textContent = user.email;
    if (ddUserRole) {
      ddUserRole.textContent = user.roleLabel || user.role;
      ddUserRole.className = `user-role-badge role-${user.role}`;
    }

    // Role-specific adaptations
    if (user.role === 'student') {
      const matchIdx = state.classData.students.findIndex(s => 
        (user.rollNo && s.rollNo.toLowerCase() === user.rollNo.toLowerCase()) ||
        s.name.toLowerCase() === user.name.toLowerCase()
      );
      if (matchIdx !== -1) {
        state.activeStudentIndex = matchIdx;
      }
    }
  }

  function handleSignInSuccess(user) {
    flushAutoSave(); // save pending edits to whoever was active before switching workspace
    state.currentUser = user;
    state.draftStudent = null;
    const sandbox = StorageManager.loadUserDataForAccount(user);
    state.classData = sandbox.classData;
    state.tasks = sandbox.tasks || [];
    state.activeStudentIndex = 0;

    updateUserProfileDisplay();
    authModal?.classList.remove('active');

    syncStudentDropdown();
    loadStudentIntoStudio(getCurrentStudent());
    renderRosterTable();
    updateLiveDashboard();
    renderTasksPanel();

    showToast(`✓ Welcome, ${user.name}! Loaded your personal sandboxed workspace.`);

    if (user.role === 'student') {
      switchTab('studio-panel');
    } else {
      switchTab('roster-panel');
    }
  }

  function openAuthModal(initialSubpanel = 'auth-sub-signin') {
    switchAuthSubpanel(initialSubpanel);
    authModal?.classList.add('active');
  }

  function switchAuthSubpanel(subpanelId) {
    clearAuthAlert();
    authSubpanels.forEach(p => p.style.display = p.id === subpanelId ? 'block' : 'none');
    if (subpanelId === 'auth-sub-otp') {
      otpBoxes.forEach(b => b.value = '');
      setTimeout(() => otpBoxes[0]?.focus(), 100);
    }
  }

  const OTP_PURPOSE_TITLES = { email_verification: 'Account Verification', password_reset: 'Password Reset' };
  let resendTimer = null;

  function startResendCooldown(seconds = 30) {
    if (!btnResendOtp) return;
    clearInterval(resendTimer);
    let left = seconds;
    btnResendOtp.disabled = true;
    const tick = () => {
      if (left <= 0) {
        clearInterval(resendTimer);
        btnResendOtp.disabled = false;
        btnResendOtp.textContent = '📨 Send a new code';
        return;
      }
      btnResendOtp.textContent = `📨 Send a new code (${left}s)`;
      left -= 1;
    };
    tick();
    resendTimer = setInterval(tick, 1000);
  }

  /**
   * Tells the user exactly what happened: really e-mailed (code hidden), e-mail failed (reason + code shown so
   * nobody is locked out), or demo mode (nothing was e-mailed, code shown).
   */
  function showOtpScreen(email, otpCode, purposeTitle, delivery) {
    switchAuthSubpanel('auth-sub-otp');
    let message;
    let showCode = true;
    let hintLabel = 'Simulated Security Code: ';
    if (delivery && delivery.delivered) {
      message = `We emailed a 6-digit ${purposeTitle} code to ${email}. Check your inbox and spam folder; it expires in 10 minutes.`;
      showCode = false;
    } else if (delivery && delivery.mode === 'throttled') {
      message = `A code was sent to ${email} a moment ago. Check your inbox and spam folder; you can request a new one when the button below unlocks.`;
      showCode = false;
    } else if (delivery && delivery.mode === 'failed') {
      message = `We could NOT email a code to ${email}. ${delivery.error || ''}`.trim();
      hintLabel = 'Email failed, so your code is shown here: ';
    } else {
      message = `Demo mode: no email provider is configured, so NO email was sent to ${email}. Your ${purposeTitle} code is shown below. Connect EmailJS under Email settings to receive real emails.`;
    }
    if (otpInstructionText) otpInstructionText.textContent = message;
    if (otpDemoHintBox) otpDemoHintBox.style.display = showCode ? 'block' : 'none';
    if (otpHintLabel) otpHintLabel.textContent = hintLabel;
    if (otpCodeHint) otpCodeHint.textContent = showCode ? otpCode : '------';
    if (btnOtpGatewaySettings) btnOtpGatewaySettings.style.display = delivery && delivery.delivered ? 'none' : '';
    if (btnOtpChangeEmail) btnOtpChangeEmail.style.display = 'none';
    startResendCooldown(30);
  }

  function showAuthAlert(msg, type = 'danger') {
    if (!authAlertBox) return;
    authAlertBox.style.display = 'block';
    authAlertBox.className = type === 'danger' ? 'alert-danger' : 'alert-success';
    authAlertBox.textContent = msg;
  }

  function clearAuthAlert() {
    if (authAlertBox) authAlertBox.style.display = 'none';
  }

  // =========================================================================
  // TAB NAVIGATION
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
    } else if (targetId === 'tasks-panel') {
      renderTasksPanel();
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
  // STUDENT SELECTION & STUDIO CONTROLS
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
    if (studentAttPresentInput) studentAttPresentInput.value = student.attendance?.present ?? '';
    if (studentAttTotalInput) studentAttTotalInput.value = student.attendance?.total ?? '';

    renderSubjectRows();
    populateTaskSubjectDropdown();
  }

  function saveCurrentStudioToStudent() {
    const student = getCurrentStudent();
    student.name = studentNameInput.value.trim();
    student.rollNo = studentRollInput.value.trim();
    student.className = studentClassInput.value.trim();
    student.term = studentTermInput.value.trim();
    student.schoolName = schoolNameInput.value.trim();

    if (studentAttPresentInput && studentAttTotalInput) {
      // Attendance is only stored when it was really entered and makes sense; otherwise the report card
      // says "Not recorded" instead of showing an invented 95 / 100 (or a blank turning into 0%).
      const p = parseFloat(studentAttPresentInput.value);
      const t = parseFloat(studentAttTotalInput.value);
      if (Number.isFinite(p) && Number.isFinite(t) && t > 0 && p >= 0 && p <= t) {
        student.attendance = { present: p, total: t, percentage: GradeCalculator.roundHalfUp((p / t) * 100, 1) };
      } else {
        delete student.attendance;
      }
    }

    triggerAutoSave();
  }

  // =========================================================================
  // REAL-TIME INPUT VALIDATION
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
  // SUBJECT ROWS RENDERING & EVENTS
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
      obtained: '', // blank until the teacher enters a mark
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
  // LIVE DASHBOARD & REAL-TIME ANALYTICS
  // =========================================================================
  // Shown until at least one mark is entered: no 0%, no F and no GPA 0.00 for a student who has not been graded yet
  function showNoMarksYet() {
    livePercentageEl.textContent = '—';
    liveMarksRatioEl.textContent = 'No marks entered yet';
    liveStatusPill.textContent = 'Not started';
    liveStatusPill.className = 'status-pill status-warning';
    liveGradeEl.textContent = '—';
    liveGpaEl.textContent = '—';
    liveTierEl.textContent = 'Add subjects and marks';
    livePassCountEl.textContent = '0 / 0';
    updateChallengeDiagnostics(null);
    renderSubjectBars([]);
  }

  function updateLiveDashboard() {
    const student = getCurrentStudent();
    const validSubjects = student.subjects.filter(s => typeof s.obtained === 'number' && !isNaN(s.obtained) && typeof s.max === 'number' && s.max > 0);
    if (validSubjects.length === 0) {
      showNoMarksYet();
      return;
    }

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

    updateChallengeDiagnostics(report.insights);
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
  // OFFICIAL PRINTABLE REPORT CARD VIEW
  // =========================================================================
  function populateReportCard() {
    const student = getCurrentStudent();
    const validSubjects = student.subjects.filter(s => typeof s.obtained === 'number' && !isNaN(s.obtained) && typeof s.max === 'number' && s.max > 0);
    if (validSubjects.length === 0) {
      printableReportCard.className = 'report-card-wrapper';
      printableReportCard.innerHTML = `<div style="padding: 2.5rem 1.5rem; text-align: center; color: var(--text-muted);">
        <div style="font-size: 2rem;">📜</div>
        <h3 style="margin: 0.5rem 0;">No report card yet</h3>
        <p style="font-size: 0.9rem;">Add a student with at least one subject and mark in Student Studio. The official report card appears here.</p>
      </div>`;
      return;
    }

    const report = GradeCalculator.generateReportCard(student, validSubjects, {
      systemKey: state.classData.gradingSystem || 'standard',
      passingPercentage: state.classData.passingPercentage || 40.0,
      remarksTone: remarksToneDropdown ? remarksToneDropdown.value : 'balanced'
    });

    const templateKey = tplSelectDropdown ? tplSelectDropdown.value : (state.classData.reportCardTemplate || 'ivy');
    printableReportCard.className = `report-card-wrapper tpl-${templateKey}`;

    rcDispSchool.textContent = state.classData.schoolName || student.schoolName;
    if (rcDispMotto) rcDispMotto.textContent = state.classData.schoolMotto || 'Excellence in Knowledge & Character';
    rcDispTerm.textContent = state.classData.term || student.term;

    rcDispName.textContent = report.student.name;
    rcDispRoll.textContent = report.student.rollNo;
    rcDispClass.textContent = report.student.className;
    rcDispDate.textContent = report.student.date;
    if (rcDispAttendance) {
      const att = report.student.attendance;
      rcDispAttendance.textContent = att
        ? `${att.present} / ${att.total} Days (${att.percentage}%)`
        : 'Not recorded';
    }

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

    rcTotalMax.textContent = report.summary.totalMax;
    rcTotalObtained.textContent = report.summary.totalObtained;
    rcTotalPercentage.textContent = `${report.summary.overallPercentage.toFixed(2)}%`;
    rcTotalGrade.textContent = report.summary.overallGrade;

    rcSummaryPct.textContent = `${report.summary.overallPercentage.toFixed(2)}%`;
    rcSummaryGpa.textContent = report.summary.weightedGpa.toFixed(2);
    rcSummaryGrade.textContent = report.summary.overallGrade;
    rcSummaryStatus.textContent = report.summary.status;
    rcSummaryStatus.style.color = report.summary.isPassed ? '#059669' : '#dc2626';

    const insights = report.insights;
    if (insights && insights.strongest && insights.strongest.length > 0) {
      const strongNames = insights.strongest.map(s => `${s.name} (${s.percentage}%)`).join(', ');
      rcStrongestSub.textContent = strongNames;
      rcStrongestText.textContent = insights.recommendations.strengthTip;

      const weakNames = insights.weakest.map(s => `${s.name} (${s.percentage}%)`).join(', ');
      rcWeakestSub.textContent = weakNames;
      rcWeakestText.textContent = `${insights.recommendations.weaknessTip} ${insights.recommendations.actionPlan}`;
    }

    rcTeacherRemarks.textContent = `"${report.summary.overallRemarks}"`;

    if (rcQrContainer) {
      const qrSvg = QRCodeGenerator.generateQRCodeSVG(`VERIFY:${report.student.rollNo}:${report.verificationCode}:${report.summary.overallPercentage}%`, 100);
      rcQrContainer.innerHTML = qrSvg;
    }
    if (rcVerifCodeEl) rcVerifCodeEl.textContent = report.verificationCode;

    if (rcTeacherNameDisp) rcTeacherNameDisp.textContent = state.classData.teacherName || 'Class Teacher';
    if (rcPrincipalNameDisp) rcPrincipalNameDisp.textContent = state.classData.principalName || 'Principal / Dean';

    // Signatures are saved with the class; only a real PNG data URL is ever put into the page
    const showSignature = (slot, dataUrl, label) => {
      if (!slot || !StorageManager.isValidSignature(dataUrl)) return;
      const img = document.createElement('img');
      img.className = 'rc-sig-img';
      img.alt = label;
      img.src = dataUrl;
      slot.replaceChildren(img);
    };
    showSignature(rcTeacherSigSlot, state.classData.teacherSignature, 'Teacher Signature');
    showSignature(rcPrincipalSigSlot, state.classData.principalSignature, 'Principal Signature');
  }

  tplSelectDropdown?.addEventListener('change', populateReportCard);
  remarksToneDropdown?.addEventListener('change', populateReportCard);

  // =========================================================================
  // CLASSROOM ROSTER & COHORT ANALYTICS
  // =========================================================================
  function renderRosterTable() {
    if (!rosterTableBody) return;
    rosterTableBody.innerHTML = '';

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

    const cohort = GradeCalculator.computeCohortAnalytics(studentReports, state.classData.gradingSystem || 'standard');

    const anyGraded = cohort.gradedCount > 0;
    if (cohortAvgEl) cohortAvgEl.textContent = anyGraded ? `${cohort.classAverage}%` : '—';
    if (cohortMedianEl) cohortMedianEl.textContent = anyGraded ? `${cohort.classMedian}%` : '—';
    if (cohortPassRateEl) cohortPassRateEl.textContent = anyGraded ? `${cohort.passRate}%` : '—';
    if (cohortCountEl) cohortCountEl.textContent = cohort.studentCount;
    if (cohortTopScorerEl) {
      cohortTopScorerEl.textContent = cohort.topPerformers.length > 0
        ? `${cohort.topPerformers[0].student.name} (${cohort.topPerformers[0].summary.overallPercentage}%)`
        : '-';
    }

    renderGradeHistogram(cohort.gradeDistribution, cohort.gradeOrder);

    const filter = (state.searchFilter || '').toLowerCase();
    const filtered = cohort.rankedStudents.filter(r => 
      r.student.name.toLowerCase().includes(filter) ||
      r.student.rollNo.toLowerCase().includes(filter)
    );

    if (filtered.length === 0) {
      const empty = document.createElement('tr');
      const message = state.classData.students.length === 0
        ? 'No students yet. Add your first student in Student Studio, or import a CSV roster.'
        : 'No student matches this search.';
      empty.innerHTML = `<td colspan="7" style="text-align: center; padding: 1.5rem; color: var(--text-muted);">${message}</td>`;
      rosterTableBody.appendChild(empty);
    }

    filtered.forEach((item) => {
      const tr = document.createElement('tr');
      const graded = item.summary.status !== 'NO SUBJECTS';
      const rankBadge = item.summary.classRank === null
        ? '<span class="rank-badge" title="No marks entered yet">-</span>'
        : item.summary.classRank === 1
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
        <td style="text-align: center; font-weight: 700;">${graded ? `${item.summary.overallPercentage.toFixed(2)}%` : '—'}</td>
        <td style="text-align: center;"><span style="font-weight: 700;">${graded ? item.summary.overallGrade : '—'}</span></td>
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
    // First free roll number (deleting a student must never make the next new one collide with an existing roll)
    const usedRolls = new Set(state.classData.students.map(st => String(st.rollNo || '').trim().toLowerCase()));
    const year = new Date().getFullYear();
    let nextNum = state.classData.students.length + 1;
    while (usedRolls.has(`${year}-${String(nextNum).padStart(3, '0')}`.toLowerCase())) nextNum++;
    // The new student takes the same subjects as the student being edited, with the marks left blank
    const template = (getCurrentStudent().subjects || []).filter(sub => sub && String(sub.name || '').trim());
    const newStudent = {
      id: 'std_' + Date.now(),
      name: `Student ${state.classData.students.length + 1}`,
      rollNo: `${year}-${String(nextNum).padStart(3, '0')}`,
      className: state.classData.name,
      term: state.classData.term,
      behavior: { conduct: 'A', effort: 'A', teamwork: 'A' },
      subjects: template.length
        ? template.map((sub, i) => ({ id: i + 1, name: sub.name, obtained: '', max: sub.max || 100, credits: sub.credits || 1 }))
        : [{ id: 1, name: 'Subject 1', obtained: '', max: 100, credits: 1 }]
    };
    state.classData.students.push(newStudent);
    state.activeStudentIndex = state.classData.students.length - 1;
    syncStudentDropdown();
    renderRosterTable();
    loadStudentIntoStudio(getCurrentStudent());
    triggerAutoSave();
    showToast(`Added new student: ${newStudent.name}`);
  });

  function renderGradeHistogram(dist, gradeOrder) {
    if (!histogramBarsContainer) return;
    histogramBarsContainer.innerHTML = '';
    // One bar per grade of the ACTIVE grading scale (US, CBSE and UK classes have different grades)
    const grades = gradeOrder && gradeOrder.length ? gradeOrder : Object.keys(dist);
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
  // CSV IMPORT / EXPORT & BATCH PRINT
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
      if (!parsed.count) {
        alert('CSV Import Failed: no student rows were found.');
        return;
      }
      const seenRolls = new Map();
      const duplicateRolls = [];
      parsed.students.forEach((st) => {
        const key = String(st.rollNo).trim().toLowerCase();
        if (seenRolls.has(key)) duplicateRolls.push(st.rollNo);
        seenRolls.set(key, true);
      });
      if (duplicateRolls.length) {
        alert(`CSV Import Failed: roll numbers must be unique, but these appear more than once: ${[...new Set(duplicateRolls)].slice(0, 8).join(', ')}.`);
        return;
      }
      const existingCount = (state.classData.students || []).length;
      if (existingCount > 0 && !confirm(`Importing replaces the current roster (${existingCount} student${existingCount === 1 ? '' : 's'}) with ${parsed.count} imported student${parsed.count === 1 ? '' : 's'}. Continue?`)) {
        return;
      }
      state.classData.students = parsed.students;
      state.activeStudentIndex = 0;
      syncStudentDropdown();
      loadStudentIntoStudio(getCurrentStudent());
      renderRosterTable();
      triggerAutoSave();
      showToast(`✓ Successfully imported ${parsed.count} students from CSV!` + (parsed.warnings && parsed.warnings.length ? ` (${parsed.warnings.length} invalid score${parsed.warnings.length === 1 ? '' : 's'} skipped)` : ''), 4500);
    };
    reader.readAsText(file);
    e.target.value = '';
  });

  batchPrintBtn?.addEventListener('click', () => {
    let allHtml = '';
    const gradedStudents = state.classData.students.filter(std => std.subjects.some(s => typeof s.obtained === 'number' && !isNaN(s.obtained) && s.max > 0));
    if (gradedStudents.length === 0) {
      showToast('No report cards to print yet: enter marks for a student first.');
      return;
    }

    gradedStudents.forEach((std) => {
      const valid = std.subjects.filter(s => typeof s.obtained === 'number' && !isNaN(s.obtained) && typeof s.max === 'number' && s.max > 0);
      const rep = GradeCalculator.generateReportCard(std, valid, {
        systemKey: state.classData.gradingSystem || 'standard',
        passingPercentage: state.classData.passingPercentage || 40.0
      });

      const qrSvg = QRCodeGenerator.generateQRCodeSVG(`VERIFY:${std.rollNo}:${rep.verificationCode}:${rep.summary.overallPercentage}%`, 100);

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
        <div class="report-card-wrapper tpl-${state.classData.reportCardTemplate || 'ivy'} batch-card">
          <div class="rc-header">
            <div class="rc-school-emblem">🏛️</div>
            <h2 class="rc-school-name">${escapeHtml(state.classData.schoolName)}</h2>
            <p class="rc-card-subtitle">Official Student Academic Performance & Grade Report</p>
            <div class="rc-term-badge">${escapeHtml(state.classData.term)}</div>
          </div>
          <div class="rc-bio-grid">
            <div class="rc-bio-item"><span class="rc-bio-label">Student Name</span><span class="rc-bio-val">${escapeHtml(rep.student.name)}</span></div>
            <div class="rc-bio-item"><span class="rc-bio-label">Roll Number</span><span class="rc-bio-val">${escapeHtml(rep.student.rollNo)}</span></div>
            <div class="rc-bio-item"><span class="rc-bio-label">Class</span><span class="rc-bio-val">${escapeHtml(rep.student.className)}</span></div>
            <div class="rc-bio-item"><span class="rc-bio-label">Date</span><span class="rc-bio-val">${escapeHtml(rep.student.date)}</span></div>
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
            <div class="rc-summary-card"><div class="label">Result</div><div class="val">${escapeHtml(rep.summary.status)}</div></div>
          </div>
          <div class="rc-challenge-section">
            <div class="rc-insight-card strongest">
              <div class="rc-insight-title">🌟 Strongest Subject</div>
              <div class="rc-insight-subject">${escapeHtml(rep.insights.strongest.map(s => s.name).join(', '))}</div>
              <p class="rc-insight-text">${escapeHtml(rep.insights.recommendations.strengthTip)}</p>
            </div>
            <div class="rc-insight-card weakest">
              <div class="rc-insight-title">🎯 Weakest Subject</div>
              <div class="rc-insight-subject">${escapeHtml(rep.insights.weakest.map(s => s.name).join(', '))}</div>
              <p class="rc-insight-text">${escapeHtml(rep.insights.recommendations.weaknessTip)}</p>
            </div>
          </div>
          <div class="rc-remarks-box">
            <div class="rc-remarks-title">Teacher Remarks:</div>
            <p class="rc-remarks-text">"${escapeHtml(rep.summary.overallRemarks)}"</p>
          </div>
          <div class="rc-footer-area">
            <div class="rc-qr-stamp">${qrSvg}<div class="rc-qr-verif-code">${rep.verificationCode}</div></div>
            <div class="rc-signatures">
              <div><div class="rc-sig-line"></div><div class="rc-sig-label">Class Faculty</div></div>
              <div><div class="rc-sig-line"></div><div class="rc-sig-label">Principal / Dean</div></div>
              <div><div class="rc-sig-line"></div><div class="rc-sig-label">Parent Signature</div></div>
            </div>
          </div>
        </div>
      `;
    });

    // Print from a dedicated container. The old code replaced the live report card's innerHTML and then called
    // populateReportCard() on elements that were no longer in the page, so the card stayed broken until a reload.
    const batchContainer = document.getElementById('batch-print-container');
    if (!batchContainer || !allHtml) {
      showToast('⚠️ There are no students to print.', 3000);
      return;
    }
    batchContainer.innerHTML = allHtml;
    document.body.classList.add('printing-batch');
    const finishBatchPrint = () => {
      document.body.classList.remove('printing-batch');
      batchContainer.innerHTML = '';
      window.removeEventListener('afterprint', finishBatchPrint);
    };
    window.addEventListener('afterprint', finishBatchPrint);
    setTimeout(() => window.print(), 100);
  });

  // =========================================================================
  // ACTIONS: PRINT, COPY, JSON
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

  // A backup you cannot restore is not a backup: load a JSON file made by "JSON Backup" back into the app
  rcRestoreJsonBtn?.addEventListener('click', () => jsonFileInput?.click());
  jsonFileInput?.addEventListener('change', (e) => {
    const file = e.target.files[0];
    e.target.value = '';
    if (!file) return;
    const reader = new FileReader();
    reader.onerror = () => alert('JSON restore failed: the file could not be read.');
    reader.onload = (event) => {
      const result = StorageManager.importClassFromJSON(event.target.result);
      if (!result.success) {
        alert(`JSON restore failed: ${result.error}`);
        return;
      }
      const current = (state.classData.students || []).length;
      if (!confirm(`Restoring replaces the current class "${state.classData.name}" (${current} student${current === 1 ? '' : 's'}) with "${result.classData.name}" (${result.count} student${result.count === 1 ? '' : 's'}). Continue?`)) {
        return;
      }
      state.classData = result.classData;
      state.activeStudentIndex = 0;
      syncStudentDropdown();
      loadStudentIntoStudio(getCurrentStudent());
      renderRosterTable();
      if (state.activeTab === 'report-card-panel') populateReportCard();
      triggerAutoSave();
      showToast(`✓ Restored ${result.count} student${result.count === 1 ? '' : 's'} from the backup.`, 4000);
    };
    reader.readAsText(file);
  });

  // =========================================================================
  // DIGITAL SIGNATURE PAD
  // =========================================================================
  if (sigCanvas && sigCtx) {
    let sigHasInk = false;

    function sigPoint(e) {
      const rect = sigCanvas.getBoundingClientRect();
      return {
        x: (e.clientX - rect.left) * (sigCanvas.width / rect.width),
        y: (e.clientY - rect.top) * (sigCanvas.height / rect.height)
      };
    }

    function startDrawing(e) {
      e.preventDefault();
      sigDrawing = true;
      if (sigCanvas.setPointerCapture) { try { sigCanvas.setPointerCapture(e.pointerId); } catch (err) { /* ignore */ } }
      const { x, y } = sigPoint(e);
      sigCtx.lineWidth = 2.5;
      sigCtx.lineCap = 'round';
      sigCtx.lineJoin = 'round';
      sigCtx.strokeStyle = '#0f172a';
      sigCtx.beginPath();
      sigCtx.moveTo(x, y);
      sigCtx.lineTo(x + 0.01, y); // a tap leaves a dot
      sigCtx.stroke();
      sigHasInk = true;
    }

    function draw(e) {
      if (!sigDrawing) return;
      e.preventDefault();
      const { x, y } = sigPoint(e);
      sigCtx.lineTo(x, y);
      sigCtx.stroke();
    }

    function stopDrawing() {
      sigDrawing = false;
    }

    // Pointer events cover mouse, pen and touch with one code path (no double events on touch screens)
    sigCanvas.addEventListener('pointerdown', startDrawing);
    sigCanvas.addEventListener('pointermove', draw);
    sigCanvas.addEventListener('pointerup', stopDrawing);
    sigCanvas.addEventListener('pointercancel', stopDrawing);

    clearSigPadBtn?.addEventListener('click', () => {
      sigCtx.clearRect(0, 0, sigCanvas.width, sigCanvas.height);
      sigHasInk = false;
    });

    applySigBtn?.addEventListener('click', () => {
      if (!sigHasInk) {
        showToast('⚠️ Draw a signature first.', 3000);
        return;
      }
      const dataUrl = sigCanvas.toDataURL('image/png');
      if (currentSigTarget === 'teacher') {
        state.classData.teacherSignature = dataUrl;
        showToast('✓ Class Faculty signature applied.');
      } else {
        state.classData.principalSignature = dataUrl;
        showToast('✓ Principal / Dean signature applied.');
      }
      triggerAutoSave();
      sigModal.classList.remove('active');
      if (state.activeTab === 'report-card-panel') {
        populateReportCard();
      }
    });

    openTeacherSigBtn?.addEventListener('click', () => {
      currentSigTarget = 'teacher';
      sigCtx.clearRect(0, 0, sigCanvas.width, sigCanvas.height);
      sigHasInk = false;
      document.getElementById('sig-modal-title').textContent = 'Draw Faculty Signature';
      sigModal.classList.add('active');
    });

    openPrincipalSigBtn?.addEventListener('click', () => {
      currentSigTarget = 'principal';
      sigCtx.clearRect(0, 0, sigCanvas.width, sigCanvas.height);
      sigHasInk = false;
      document.getElementById('sig-modal-title').textContent = 'Draw Principal / Dean Signature';
      sigModal.classList.add('active');
    });

    closeSigModalBtn?.addEventListener('click', () => {
      sigModal.classList.remove('active');
    });
  }

  // =========================================================================
  // SETTINGS & CONFIGURATION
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
  // OFFICIAL THIRD-PARTY EMAIL SERVICE & LIVE DELIVERY INBOX
  // =========================================================================
  const openInboxBtn = document.getElementById('open-inbox-btn');
  const inboxBadgeCount = document.getElementById('inbox-badge-count');
  const inboxModal = document.getElementById('inbox-modal');
  const closeInboxModalBtn = document.getElementById('close-inbox-modal-btn');
  const closeInboxModalFooterBtn = document.getElementById('close-inbox-modal-footer-btn');
  const clearInboxBtn = document.getElementById('clear-inbox-btn');
  const inboxEmailList = document.getElementById('inbox-email-list');
  const inboxEmailViewer = document.getElementById('inbox-email-viewer');
  const btnConfigGatewayInline = document.getElementById('btn-config-gateway-inline');
  const btnOpenGatewaySettingsFromInbox = document.getElementById('btn-open-gateway-settings-from-inbox');
  const emailGatewayModal = document.getElementById('email-gateway-modal');
  const closeGatewayModalBtn = document.getElementById('close-gateway-modal-btn');
  const btnCancelGatewaySettings = document.getElementById('btn-cancel-gateway-settings');
  const btnSaveGatewaySettings = document.getElementById('btn-save-gateway-settings');
  const btnTestEmailDispatch = document.getElementById('btn-test-email-dispatch');
  const cfgEmailProvider = document.getElementById('cfg-email-provider');
  const cfgGroupEmailjs = document.getElementById('cfg-group-emailjs');
  const cfgEmailjsService = document.getElementById('cfg-emailjs-service');
  const cfgEmailjsTemplate = document.getElementById('cfg-emailjs-template');
  const cfgEmailjsPublickey = document.getElementById('cfg-emailjs-publickey');
  const forgotGatewayBadge = document.getElementById('forgot-gateway-badge');

  function updateGatewayBadgeDisplay() {
    if (!forgotGatewayBadge || typeof EmailService === 'undefined') return;
    const cfg = EmailService.getConfig();
    const names = {
      managed: 'Demo mode (no email is sent)',
      emailjs: EmailService.isLiveConfigured(cfg) ? 'EmailJS (real email)' : 'EmailJS (incomplete setup)'
    };
    forgotGatewayBadge.textContent = names[cfg.provider] || 'Demo mode (no email is sent)';
  }

  function updateInboxBadge() {
    if (!inboxBadgeCount || typeof EmailService === 'undefined') return;
    const inbox = EmailService.getInbox();
    if (inbox.length > 0) {
      inboxBadgeCount.style.display = 'flex';
      inboxBadgeCount.textContent = inbox.length;
    } else {
      inboxBadgeCount.style.display = 'none';
    }
  }

  function renderInboxList(selectedId = null) {
    if (!inboxEmailList || typeof EmailService === 'undefined') return;
    const inbox = EmailService.getInbox();
    inboxEmailList.innerHTML = '';

    if (inbox.length === 0) {
      inboxEmailList.innerHTML = '<div style="padding: 1.5rem; text-align: center; color: var(--text-muted); font-size: 0.8rem;">No emails dispatched yet.</div>';
      inboxEmailViewer.innerHTML = `
        <div style="padding: 2rem; text-align: center; color: var(--text-muted); margin: auto;">
          <div style="font-size: 2.2rem; margin-bottom: 0.5rem;">📬</div>
          <p style="font-size: 0.85rem;">Select an email on the left or send a password reset code to view delivery.</p>
        </div>
      `;
      return;
    }

    const activeId = selectedId || inbox[0].id;

    inbox.forEach(msg => {
      const row = document.createElement('div');
      row.className = `inbox-item-row ${msg.id === activeId ? 'active' : ''}`;
      row.dataset.id = msg.id;

      const providerBadgeClass = msg.provider.toLowerCase().includes('emailjs') ? 'badge-emailjs' : msg.provider.toLowerCase().includes('resend') ? 'badge-resend' : 'badge-managed';
      const timeStr = new Date(msg.dispatchedAt).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });

      row.innerHTML = `
        <div class="inbox-item-meta">
          <span style="font-weight: 700; color: var(--primary-600);">${escapeHtml(msg.to)}</span>
          <span>${timeStr}</span>
        </div>
        <div class="inbox-item-subject">${escapeHtml(msg.subject)}</div>
        <div style="display: flex; justify-content: space-between; align-items: center; margin-top: 0.2rem;">
          <span class="inbox-item-badge ${providerBadgeClass}">${escapeHtml(msg.provider)} · ${msg.status === 'delivered' ? '✓ emailed' : msg.status === 'failed' ? '✗ failed' : 'demo, not sent'}</span>
          <span style="font-size: 0.7rem; font-family: var(--font-mono); font-weight: 800; color: var(--text-main);">${msg.code ? 'OTP: ' + escapeHtml(msg.code) : 'sent by email'}</span>
        </div>
      `;

      row.addEventListener('click', () => {
        document.querySelectorAll('.inbox-item-row').forEach(r => r.classList.remove('active'));
        row.classList.add('active');
        renderEmailDetail(msg);
      });

      inboxEmailList.appendChild(row);
    });

    const activeMsg = inbox.find(m => m.id === activeId) || inbox[0];
    if (activeMsg) renderEmailDetail(activeMsg);
  }

  function renderEmailDetail(msg) {
    if (!inboxEmailViewer) return;
    const timeStr = new Date(msg.dispatchedAt).toLocaleString();

    inboxEmailViewer.innerHTML = `
      <div style="padding: 1rem 1.25rem; border-bottom: 1px solid var(--border-color); background: #f8fafc;">
        <div style="display: flex; justify-content: space-between; align-items: start; gap: 0.5rem; margin-bottom: 0.4rem;">
          <h4 style="font-size: 0.95rem; font-weight: 800; color: #0f172a; margin: 0;">${escapeHtml(msg.subject)}</h4>
          <span class="inbox-item-badge badge-managed">${escapeHtml(msg.provider)}</span>
        </div>
        <div style="font-size: 0.775rem; color: #64748b; line-height: 1.5;">
          <div><strong>To:</strong> ${escapeHtml(msg.toName)} &lt;${escapeHtml(msg.to)}&gt;</div>
          <div><strong>From:</strong> ${escapeHtml(msg.from)}</div>
          <div><strong>Dispatched:</strong> ${timeStr}</div>
        </div>
        <div style="display: flex; gap: 0.5rem; margin-top: 0.65rem;">
          ${msg.code ? `<button type="button" class="copy-otp-chip" id="btn-copy-email-code" data-code="${escapeHtml(msg.code)}">
            📋 Copy Code: <strong>${escapeHtml(msg.code)}</strong>
          </button>
          <button type="button" class="btn btn-primary btn-sm" id="btn-autofill-otp" data-code="${escapeHtml(msg.code)}">
            👉 Fill Code into Verification Form
          </button>` : `<span style="font-size: 0.75rem; color: var(--text-muted);">${msg.status === 'delivered' ? 'This code was sent by real email and is not stored here. Read it in the recipient inbox.' : 'No code stored.'}</span>`}
        </div>
      </div>
      <div style="flex: 1; overflow-y: auto; padding: 1rem; background: #ffffff;">
        <div style="border: 1px solid #e2e8f0; border-radius: 8px; overflow: hidden;">
          ${msg.html}
        </div>
      </div>
    `;

    document.getElementById('btn-copy-email-code')?.addEventListener('click', (e) => {
      const code = e.currentTarget.dataset.code;
      navigator.clipboard.writeText(code).then(() => showToast(`✓ Copied verification code: ${code}`));
    });

    document.getElementById('btn-autofill-otp')?.addEventListener('click', (e) => {
      const code = e.currentTarget.dataset.code;
      if (code && code.length === 6) {
        otpBoxes.forEach((b, idx) => b.value = code[idx] || '');
        inboxModal?.classList.remove('active');
        showToast(`✓ Auto-filled security code ${code} into form!`);
      }
    });
  }

  // Open & Close Inbox Modal
  openInboxBtn?.addEventListener('click', () => {
    renderInboxList();
    inboxModal?.classList.add('active');
  });

  closeInboxModalBtn?.addEventListener('click', () => inboxModal?.classList.remove('active'));
  closeInboxModalFooterBtn?.addEventListener('click', () => inboxModal?.classList.remove('active'));

  clearInboxBtn?.addEventListener('click', () => {
    if (confirm('Clear all dispatched email records from the live delivery center?')) {
      localStorage.removeItem('gradeapp_sent_emails_v2');
      updateInboxBadge();
      renderInboxList();
      showToast('Inbox delivery history cleared.');
    }
  });

  // Open Gateway Settings Modal
  function openGatewaySettings() {
    if (typeof EmailService === 'undefined') return;
    const cfg = EmailService.getConfig();

    if (cfgEmailProvider) cfgEmailProvider.value = cfg.provider;
    if (cfgEmailjsService) cfgEmailjsService.value = cfg.emailjs?.serviceId || '';
    if (cfgEmailjsTemplate) cfgEmailjsTemplate.value = cfg.emailjs?.templateId || '';
    if (cfgEmailjsPublickey) cfgEmailjsPublickey.value = cfg.emailjs?.publicKey || '';

    toggleGatewayFields(cfg.provider);
    emailGatewayModal?.classList.add('active');
  }

  function toggleGatewayFields(provider) {
    if (cfgGroupEmailjs) cfgGroupEmailjs.style.display = provider === 'emailjs' ? 'block' : 'none';
  }

  cfgEmailProvider?.addEventListener('change', (e) => toggleGatewayFields(e.target.value));
  btnConfigGatewayInline?.addEventListener('click', openGatewaySettings);
  btnOpenGatewaySettingsFromInbox?.addEventListener('click', () => {
    inboxModal?.classList.remove('active');
    openGatewaySettings();
  });
  closeGatewayModalBtn?.addEventListener('click', () => emailGatewayModal?.classList.remove('active'));
  btnCancelGatewaySettings?.addEventListener('click', () => emailGatewayModal?.classList.remove('active'));

  function collectGatewayConfig() {
    return {
      provider: cfgEmailProvider?.value === 'emailjs' ? 'emailjs' : 'managed',
      emailjs: {
        serviceId: cfgEmailjsService?.value.trim() || '',
        templateId: cfgEmailjsTemplate?.value.trim() || '',
        publicKey: cfgEmailjsPublickey?.value.trim() || ''
      }
    };
  }

  btnSaveGatewaySettings?.addEventListener('click', () => {
    if (typeof EmailService === 'undefined') return;
    const newConfig = collectGatewayConfig();
    EmailService.saveConfig(newConfig);
    updateGatewayBadgeDisplay();
    emailGatewayModal?.classList.remove('active');
    if (newConfig.provider === 'emailjs' && !EmailService.isLiveConfigured(newConfig)) {
      showToast('⚠️ Saved, but EmailJS needs all three values (Service ID, Template ID, Public Key) before it can send.', 6000);
    } else if (newConfig.provider === 'emailjs') {
      showToast('✓ EmailJS saved. Use "Send a test email" to confirm real delivery.', 4500);
    } else {
      showToast('✓ Saved: demo mode (no email is sent).');
    }
  });

  btnTestEmailDispatch?.addEventListener('click', async () => {
    if (typeof EmailService === 'undefined') return;
    const resultBox = document.getElementById('gateway-test-result');
    const showResult = (ok, text) => {
      if (!resultBox) return;
      resultBox.style.display = 'block';
      resultBox.className = ok ? 'alert-success' : 'alert-danger';
      resultBox.textContent = text;
    };

    const looksReal = state.currentUser && !/@apex\.edu$/i.test(state.currentUser.email);
    const to = (prompt('Send the test email to which address?', looksReal ? state.currentUser.email : '') || '').trim();
    if (!to) return;
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(to)) {
      showResult(false, `"${to}" is not a valid email address.`);
      return;
    }

    // Test with what is currently typed in the form, even if it has not been saved yet
    const formConfig = collectGatewayConfig();
    EmailService.saveConfig(formConfig);
    updateGatewayBadgeDisplay();

    btnTestEmailDispatch.textContent = 'Sending...';
    btnTestEmailDispatch.disabled = true;
    const testCode = Math.floor(100000 + Math.random() * 900000).toString();
    const res = await EmailService.sendVerificationEmail({
      purpose: 'test',
      recipientEmail: to,
      recipientName: 'Test Recipient',
      verificationCode: testCode,
      expiryMinutes: 10
    });
    btnTestEmailDispatch.textContent = '🧪 Send a test email';
    btnTestEmailDispatch.disabled = false;

    if (res.delivered) {
      showResult(true, `✓ EmailJS accepted the message for ${to}. Check that inbox (and the spam folder). If nothing arrives within a minute, check the connected email service in EmailJS.`);
    } else if (res.mode === 'failed') {
      showResult(false, `✗ NOT sent: ${res.error}`);
    } else {
      showResult(false, 'ℹ️ Demo mode is selected, so nothing was sent. Choose "EmailJS" and fill in the three values to send real email.');
      renderInboxList(res.messageId);
    }
  });

  // Listen to custom email dispatched event
  window.addEventListener('gradeapp:email-dispatched', (e) => {
    updateInboxBadge();
  });

  // Initial update
  updateGatewayBadgeDisplay();
  updateInboxBadge();

  // =========================================================================
  // ACADEMIC STUDY TASKS & SANDBOXED ACTION PLANNER CONTROLLER
  // =========================================================================
  function populateTaskSubjectDropdown() {
    if (!taskInputSubject) return;
    const currentVal = taskInputSubject.value;
    taskInputSubject.innerHTML = '<option value="General Academic">General Academic</option>';
    const std = getCurrentStudent();
    if (std && Array.isArray(std.subjects)) {
      std.subjects.forEach(sub => {
        if (sub.name) {
          const opt = document.createElement('option');
          opt.value = sub.name;
          opt.textContent = sub.name;
          if (sub.name === currentVal) opt.selected = true;
          taskInputSubject.appendChild(opt);
        }
      });
    }
  }

  function renderTasksPanel() {
    if (!tasksListContainer) return;
    populateTaskSubjectDropdown();

    if (tasksUserOwnerName) {
      if (state.currentUser) {
        tasksUserOwnerName.textContent = `${state.currentUser.name} (${state.currentUser.roleLabel || state.currentUser.role})`;
      } else {
        tasksUserOwnerName.textContent = 'Guest Workspace';
      }
    }

    const tasks = state.tasks || [];
    const total = tasks.length;
    const completed = tasks.filter(t => t.completed).length;
    const pending = total - completed;
    const high = tasks.filter(t => !t.completed && t.priority === 'high').length;

    if (taskStatTotal) taskStatTotal.textContent = total;
    if (taskStatPending) taskStatPending.textContent = pending;
    if (taskStatCompleted) taskStatCompleted.textContent = completed;
    if (taskStatHigh) taskStatHigh.textContent = high;

    if (taskCntAll) taskCntAll.textContent = total;
    if (taskCntPending) taskCntPending.textContent = pending;
    if (taskCntCompleted) taskCntCompleted.textContent = completed;
    if (taskCntHigh) taskCntHigh.textContent = high;

    if (tasksPendingBadge) {
      if (pending > 0) {
        tasksPendingBadge.textContent = pending;
        tasksPendingBadge.style.display = 'inline-block';
      } else {
        tasksPendingBadge.style.display = 'none';
      }
    }

    // Filter and search
    let filtered = tasks;
    if (state.taskFilter === 'pending') {
      filtered = filtered.filter(t => !t.completed);
    } else if (state.taskFilter === 'completed') {
      filtered = filtered.filter(t => t.completed);
    } else if (state.taskFilter === 'high') {
      filtered = filtered.filter(t => t.priority === 'high');
    }

    if (state.taskSearch) {
      const q = state.taskSearch.toLowerCase();
      filtered = filtered.filter(t => 
        (t.title && t.title.toLowerCase().includes(q)) ||
        (t.subject && t.subject.toLowerCase().includes(q))
      );
    }

    if (filtered.length === 0) {
      tasksListContainer.innerHTML = `
        <div class="task-empty-state">
          <span class="empty-icon">🎯</span>
          <p style="font-weight: 700; margin-bottom: 0.25rem;">No tasks found in this view</p>
          <p style="font-size: 0.85rem;">Create a new academic study goal above or convert your weakest subject challenge insights!</p>
        </div>
      `;
      return;
    }

    const todayStr = new Date().toISOString().slice(0, 10);

    tasksListContainer.innerHTML = filtered.map(task => {
      const isOverdue = !task.completed && task.dueDate && task.dueDate < todayStr;
      const priorityClass = `priority-${task.priority || 'medium'}`;
      const priorityLabel = (task.priority === 'high' ? 'High' : (task.priority === 'low' ? 'Low' : 'Medium'));

      return `
        <div class="task-item-card ${task.completed ? 'is-completed' : ''}" data-task-id="${escapeHtml(task.id)}">
          <div class="task-item-left">
            <input type="checkbox" class="task-checkbox-custom" data-action="toggle" ${task.completed ? 'checked' : ''} title="Mark as done/pending">
            <div class="task-text-body">
              <span class="task-title-text">${escapeHtml(task.title)}</span>
              <div class="task-meta-tags">
                <span class="task-subject-tag">📚 ${escapeHtml(task.subject || 'General')}</span>
                <span class="task-priority-tag ${priorityClass}">${priorityLabel}</span>
                ${task.dueDate ? `
                  <span class="task-due-tag ${isOverdue ? 'overdue' : ''}">
                    📅 ${isOverdue ? '⚠️ Overdue: ' : 'Due: '} ${escapeHtml(task.dueDate)}
                  </span>
                ` : ''}
              </div>
            </div>
          </div>
          <div class="task-action-btns">
            <button type="button" class="task-btn-delete" data-action="delete" title="Delete this task">
              🗑️ Delete
            </button>
          </div>
        </div>
      `;
    }).join('');
  }

  // Task Creation Form Submit
  taskCreateForm?.addEventListener('submit', (e) => {
    e.preventDefault();
    const title = taskInputTitle.value.trim();
    if (!title) return;

    const newTask = {
      id: `tsk_${Date.now()}_${Math.random().toString(36).substr(2, 6)}`,
      title: title,
      subject: taskInputSubject?.value || 'General Academic',
      priority: taskInputPriority?.value || 'medium',
      dueDate: taskInputDuedate?.value || '',
      completed: false,
      createdAt: new Date().toISOString()
    };

    if (!Array.isArray(state.tasks)) state.tasks = [];
    state.tasks.unshift(newTask);
    triggerAutoSave();
    renderTasksPanel();
    taskCreateForm.reset();
    showToast(`✓ Task saved to your account!`);
  });

  // Task Checkbox Toggle & Delete
  tasksListContainer?.addEventListener('click', (e) => {
    const target = e.target;
    const card = target.closest('.task-item-card');
    if (!card) return;
    const taskId = card.getAttribute('data-task-id');
    const task = (state.tasks || []).find(t => t.id === taskId);
    if (!task) return;

    if (target.getAttribute('data-action') === 'toggle' || target.classList.contains('task-checkbox-custom')) {
      task.completed = !task.completed;
      triggerAutoSave();
      renderTasksPanel();
      showToast(task.completed ? '✓ Task completed!' : 'Task marked as pending.');
    } else if (target.getAttribute('data-action') === 'delete' || target.closest('.task-btn-delete')) {
      state.tasks = state.tasks.filter(t => t.id !== taskId);
      triggerAutoSave();
      renderTasksPanel();
      showToast('🗑️ Task removed.');
    }
  });

  // Task Filter Pills
  taskFilterPills?.addEventListener('click', (e) => {
    const btn = e.target.closest('.task-pill-btn');
    if (!btn) return;
    const filter = btn.getAttribute('data-filter');
    state.taskFilter = filter;
    document.querySelectorAll('.task-pill-btn').forEach(b => b.classList.toggle('active', b === btn));
    renderTasksPanel();
  });

  // Task Search
  taskSearchInput?.addEventListener('input', (e) => {
    state.taskSearch = e.target.value.trim();
    renderTasksPanel();
  });

  // Weakest Area Convert to Task Action
  weakestConvertTaskBtn?.addEventListener('click', () => {
    const std = getCurrentStudent();
    const valid = (std.subjects || []).filter(s => typeof s.obtained === 'number' && !isNaN(s.obtained) && s.max > 0);
    const insights = GradeCalculator.generateReportCard(std, valid, {
      systemKey: state.classData.gradingSystem || 'standard',
      passingPercentage: state.classData.passingPercentage || 40.0
    }).insights;
    if (!insights || !insights.weakest || insights.weakest.length === 0) {
      showToast('⚠️ No subject data available yet to generate a focus task.');
      return;
    }
    const weakSub = insights.weakest[0];
    const taskTitle = `Focus Revision: Target ${weakSub.percentage.toFixed(1)}% in ${weakSub.name} (${(insights.recommendations && insights.recommendations.weaknessTip) || 'Focus on foundational topics'})`;

    const newTask = {
      id: `tsk_focus_${Date.now()}_${Math.random().toString(36).substr(2, 5)}`,
      title: taskTitle,
      subject: weakSub.name,
      priority: 'high',
      dueDate: new Date(Date.now() + 86400000 * 3).toISOString().slice(0, 10),
      completed: false,
      createdAt: new Date().toISOString()
    };

    if (!Array.isArray(state.tasks)) state.tasks = [];
    state.tasks.unshift(newTask);
    triggerAutoSave();
    switchTab('tasks-panel');
    showToast(`⚡ Converted ${weakSub.name} to High-Priority Study Task!`);
  });

  // =========================================================================
  // THEME & PERSISTENCE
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
  // Accessibility: give unlabeled controls an accessible name
  document.querySelectorAll('.modal-header button').forEach(btn => {
    if (!btn.getAttribute('aria-label')) btn.setAttribute('aria-label', 'Close dialog');
  });
  Object.entries({
    'csv-file-input': 'Choose a CSV roster file to import',
    'student-selector-dropdown': 'Select student',
    'task-search-input': 'Search tasks',
    'roster-search-input': 'Search students by name or roll number',
    'template-select-dropdown': 'Report card template',
    'remarks-tone-dropdown': 'Teacher remarks tone'
  }).forEach(([id, text]) => {
    const el = document.getElementById(id);
    if (el && !el.getAttribute('aria-label')) el.setAttribute('aria-label', text);
  });

  // Dialogs: focus moves in when one opens and returns to the opener on close; Escape closes the top-most one
  const dialogOpeners = new WeakMap();
  document.querySelectorAll('.modal-backdrop').forEach(modal => {
    new MutationObserver(() => {
      if (modal.classList.contains('active')) {
        dialogOpeners.set(modal, document.activeElement);
        const first = modal.querySelector('input:not([type=hidden]):not([type=checkbox]):not(.otp-box), select') || modal.querySelector('button.btn-primary');
        setTimeout(() => first && first.focus && first.focus(), 60);
      } else if (dialogOpeners.has(modal)) {
        const opener = dialogOpeners.get(modal);
        dialogOpeners.delete(modal);
        if (opener && opener.focus && opener.isConnected) opener.focus();
      }
    }).observe(modal, { attributes: true, attributeFilter: ['class'] });
  });
  document.addEventListener('keydown', (e) => {
    if (e.key !== 'Escape') return;
    const open = [...document.querySelectorAll('.modal-backdrop.active')].pop();
    if (open) open.querySelector('.modal-header button')?.click();
  });

  function performAutoSave() {
    const adopted = adoptDraftStudent();
    const payload = { classData: state.classData, tasks: state.tasks, preferences: { theme: state.theme } };
    const saved = state.currentUser
      ? StorageManager.saveUserDataForAccount(state.currentUser, payload)
      : StorageManager.saveActiveClass(state.classData);
    if (adopted) {
      syncStudentDropdown();
      renderRosterTable();
      updateLiveDashboard();
    }
    if (saveStatusIndicator) {
      saveStatusIndicator.textContent = saved ? '✓ Auto-Saved' : '⚠ Not saved: browser storage is full or disabled';
      saveStatusIndicator.style.opacity = '1';
    }
  }

  function flushAutoSave() {
    if (autoSaveTimeout) {
      clearTimeout(autoSaveTimeout);
      autoSaveTimeout = null;
      performAutoSave();
    }
  }
  window.addEventListener('pagehide', flushAutoSave);

  function triggerAutoSave() {
    if (saveStatusIndicator) {
      saveStatusIndicator.textContent = 'Saving...';
      saveStatusIndicator.style.opacity = '0.6';
    }
    clearTimeout(autoSaveTimeout);
    autoSaveTimeout = setTimeout(() => {
      autoSaveTimeout = null;
      performAutoSave();
    }, 400);
  }

  function showToast(message, duration = 2800) {
    let container = document.querySelector('.toast-container');
    if (!container) {
      container = document.createElement('div');
      container.className = 'toast-container';
      document.body.appendChild(container);
    }
    const toast = document.createElement('div');
    toast.className = 'toast';
    toast.textContent = message;
    container.appendChild(toast);
    setTimeout(() => {
      toast.style.opacity = '0';
      toast.style.transition = 'opacity 0.3s ease';
      setTimeout(() => toast.remove(), 300);
    }, duration);
  }

  function escapeHtml(text) {
    if (text === null || text === undefined) return '';
    const map = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#039;' };
    return text.toString().replace(/[&<>"']/g, m => map[m]);
  }
});
