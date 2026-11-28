/**
 * Comprehensive Unit Test Runner for GradeCalculator, FormValidator, StorageManager & AuthManager
 */

const assert = require('assert');
const GradeCalculator = require('./js/calculator.js');
const FormValidator = require('./js/validator.js');
const StorageManager = require('./js/storage.js');
const AuthManager = require('./js/auth.js');

(async () => {
  console.log('Running Enterprise Test Suite (Grades + Analytics + Security Auth)...');

  // Test 1: Standard Grade thresholds
  assert.strictEqual(GradeCalculator.getGradeInfo(95, 'standard').grade, 'A+');
  assert.strictEqual(GradeCalculator.getGradeInfo(85, 'standard').grade, 'A');
  assert.strictEqual(GradeCalculator.getGradeInfo(75, 'standard').grade, 'B');
  assert.strictEqual(GradeCalculator.getGradeInfo(65, 'standard').grade, 'C');
  assert.strictEqual(GradeCalculator.getGradeInfo(55, 'standard').grade, 'D');
  assert.strictEqual(GradeCalculator.getGradeInfo(45, 'standard').grade, 'E');
  assert.strictEqual(GradeCalculator.getGradeInfo(35, 'standard').grade, 'F');
  console.log('✓ Standard grade thresholds passed.');

  // Test 2: Multi-national scale conversions
  assert.strictEqual(GradeCalculator.getGradeInfo(94, 'us').grade, 'A');
  assert.strictEqual(GradeCalculator.getGradeInfo(91, 'cbse').grade, 'A1');
  assert.strictEqual(GradeCalculator.getGradeInfo(72, 'uk').grade, '1st');
  console.log('✓ Multi-national grading scale conversions passed.');

  // Test 3: Weighted GPA Calculation
  const subWeighted = GradeCalculator.evaluateSubject(90, 100, 4.0);
  assert.strictEqual(subWeighted.percentage, 90);
  assert.strictEqual(subWeighted.credits, 4.0);
  console.log('✓ Weighted subject evaluation passed.');

  // Test 4: Challenge Feature - Strongest and Weakest with Deficit & Deviation
  const testSubs = [
    { name: 'Advanced Mathematics', percentage: 98, obtained: 98, max: 100, credits: 4, nextTarget: { hasTarget: false } },
    { name: 'Physics', percentage: 65, obtained: 65, max: 100, credits: 4, nextTarget: { hasTarget: true, nextGrade: 'B', deficit: 5 } },
    { name: 'Computer Science', percentage: 92, obtained: 92, max: 100, credits: 3, nextTarget: { hasTarget: false } }
  ];
  const insights = GradeCalculator.identifyStrongestAndWeakest(testSubs, 85);
  assert.strictEqual(insights.strongest[0].name, 'Advanced Mathematics');
  assert.strictEqual(insights.weakest[0].name, 'Physics');
  assert.strictEqual(insights.isUniform, false);
  assert.ok(insights.recommendations.actionPlan);
  console.log('✓ Challenge strongest/weakest diagnostics with action plan passed.');

  // Test 5: Cohort / Classroom Analytics
  const cohortReports = [
    { summary: { overallPercentage: 90, overallGrade: 'A+', isPassed: true, status: 'PASSED WITH DISTINCTION' } },
    { summary: { overallPercentage: 80, overallGrade: 'A', isPassed: true, status: 'PASSED' } },
    { summary: { overallPercentage: 70, overallGrade: 'B', isPassed: true, status: 'PASSED' } },
    { summary: { overallPercentage: 35, overallGrade: 'F', isPassed: false, status: 'FAILED' } }
  ];
  const cohortStats = GradeCalculator.computeCohortAnalytics(cohortReports);
  assert.strictEqual(cohortStats.studentCount, 4);
  assert.strictEqual(cohortStats.classAverage, 68.75);
  assert.strictEqual(cohortStats.classMedian, 75);
  assert.strictEqual(cohortStats.passRate, 75.0);
  console.log('✓ Classroom cohort statistical analytics passed.');

  // Test 6: CSV Parser Validator
  const sampleCsv = `Name,Roll,Class,Math,Physics\nAlice,101,11A,95/100,88/100\nBob,102,11A,74/100,62/100`;
  const parsedCsv = FormValidator.parseCSVToRoster(sampleCsv);
  assert.strictEqual(parsedCsv.success, true);
  assert.strictEqual(parsedCsv.count, 2);
  assert.strictEqual(parsedCsv.students[0].name, 'Alice');
  console.log('✓ CSV Roster parsing & validation passed.');

  // Test 7: Authentication - Sign in with pre-seeded demo accounts
  const authLogin = await AuthManager.signIn('teacher@apex.edu', 'Password123!');
  assert.strictEqual(authLogin.success, true);
  assert.strictEqual(authLogin.user.email, 'teacher@apex.edu');
  assert.strictEqual(authLogin.user.role, 'faculty');
  console.log('✓ Authentication demo sign in passed.');

  // Test 8: Password Complexity Meter
  const pwWeak = AuthManager.evaluatePasswordStrength('abc');
  const pwStrong = AuthManager.evaluatePasswordStrength('P@ssw0rd2026!');
  assert.strictEqual(pwWeak.label, 'Weak');
  assert.strictEqual(pwStrong.label, 'Strong');
  console.log('✓ Password strength evaluation passed.');

  // Test 9: User Sign Up & OTP Verification Flow
  const signupRes = await AuthManager.signUp({
    name: 'Dr. Rebecca Shaw',
    email: 'r.shaw@apex.edu',
    password: 'SecurePassword123!',
    role: 'faculty',
    institution: 'Apex International Academy'
  });
  assert.strictEqual(signupRes.success, true);
  assert.strictEqual(signupRes.requiresVerification, true);
  assert.ok(signupRes.otpCode);

  // Confirm email with OTP
  const confirmRes = AuthManager.confirmEmailVerification('r.shaw@apex.edu', signupRes.otpCode);
  assert.strictEqual(confirmRes.success, true);

  // Now login with verified account
  const newLogin = await AuthManager.signIn('r.shaw@apex.edu', 'SecurePassword123!');
  assert.strictEqual(newLogin.success, true);
  assert.strictEqual(newLogin.user.name, 'Dr. Rebecca Shaw');
  console.log('✓ User Sign Up & OTP verification passed.');

  // Test 10: Forgot Password & Self-Service Reset Flow via Third-Party Email Service
  const forgotReq = await AuthManager.requestPasswordReset('r.shaw@apex.edu');
  assert.strictEqual(forgotReq.success, true);
  assert.ok(forgotReq.otpCode);
  assert.ok(forgotReq.delivery);
  assert.strictEqual(forgotReq.delivery.success, true);

  const resetRes = await AuthManager.resetPassword('r.shaw@apex.edu', forgotReq.otpCode, 'UpdatedSuperPass2026!');
  assert.strictEqual(resetRes.success, true);

  // Sign in with updated password
  const updatedLogin = await AuthManager.signIn('r.shaw@apex.edu', 'UpdatedSuperPass2026!');
  assert.strictEqual(updatedLogin.success, true);
  console.log('✓ Forgot Password & Reset flow passed.');

  // Test 11: Multi-Tenant Account Sandboxing & Task Isolation
  const userAlice = { id: 'usr_alice_99', email: 'alice@school.edu', name: 'Alice Walker', role: 'student' };
  const userBob = { id: 'usr_bob_88', email: 'bob@school.edu', name: 'Bob Roberts', role: 'faculty' };

  // Load Alice's sandbox and verify independent isolation
  const aliceSandbox = StorageManager.loadUserDataForAccount(userAlice);
  assert.ok(aliceSandbox.classData);
  assert.strictEqual(aliceSandbox.email, 'alice@school.edu');

  // Alice adds a private task
  const aliceTaskRes = StorageManager.addTask(userAlice, {
    title: "Alice's Private Biology Revision",
    subject: "Biology",
    priority: "high"
  });
  assert.strictEqual(aliceTaskRes.success, true);
  assert.ok(aliceTaskRes.task.id);

  // Load Bob's sandbox and verify Alice's task does NOT exist in Bob's sandbox
  const bobSandbox = StorageManager.loadUserDataForAccount(userBob);
  assert.ok(bobSandbox.classData);
  assert.strictEqual(bobSandbox.email, 'bob@school.edu');
  assert.strictEqual(bobSandbox.tasks.some(t => t.title.includes("Alice")), false);

  // Bob adds his own private task
  const bobTaskRes = StorageManager.addTask(userBob, {
    title: "Bob's Faculty Curriculum Meeting",
    subject: "Administration",
    priority: "medium"
  });
  assert.strictEqual(bobTaskRes.success, true);

  // Reload Alice's sandbox and verify Bob's task does NOT exist in Alice's sandbox
  const aliceReloaded = StorageManager.loadUserDataForAccount(userAlice);
  assert.strictEqual(aliceReloaded.tasks.some(t => t.title === "Alice's Private Biology Revision"), true);
  assert.strictEqual(aliceReloaded.tasks.some(t => t.title.includes("Bob")), false);

  // Toggle task completion
  const toggleRes = StorageManager.toggleTask(userAlice, aliceTaskRes.task.id);
  assert.strictEqual(toggleRes.success, true);
  assert.strictEqual(toggleRes.completed, true);

  // Delete task
  const delRes = StorageManager.deleteTask(userAlice, aliceTaskRes.task.id);
  assert.strictEqual(delRes.success, true);
  const aliceAfterDelete = StorageManager.getTasks(userAlice);
  assert.strictEqual(aliceAfterDelete.some(t => t.id === aliceTaskRes.task.id), false);

  console.log('✓ Multi-Tenant Account Sandboxing & Task Isolation passed.');

  // Test 12: Challenge diagnostics never crash on 0 / 1 subject (regression: missing `recommendations`)
  const emptyReport = GradeCalculator.generateReportCard({ name: 'Nobody', rollNo: 'E-0' }, [], {});
  assert.ok(emptyReport.insights.recommendations.strengthTip);
  assert.ok(emptyReport.insights.recommendations.weaknessTip);
  assert.ok(emptyReport.insights.recommendations.actionPlan);
  const soloReport = GradeCalculator.generateReportCard(
    { name: 'Solo', rollNo: 'S-1' },
    [{ id: 1, name: 'Physics', obtained: 72, max: 100, credits: 3 }],
    {}
  );
  assert.strictEqual(soloReport.insights.isUniform, true);
  assert.ok(soloReport.insights.recommendations.strengthTip.includes('Physics'));
  assert.ok(soloReport.insights.recommendations.actionPlan);

  // The "Convert to Study Action Task" handler needs evaluated subjects with numeric percentages
  const taskReport = GradeCalculator.generateReportCard(
    { name: 'Maya', rollNo: 'M-7' },
    [
      { id: 1, name: 'Math', obtained: 90, max: 100, credits: 4 },
      { id: 2, name: 'Art', obtained: 52, max: 100, credits: 2 }
    ],
    {}
  );
  assert.strictEqual(taskReport.insights.weakest[0].name, 'Art');
  assert.strictEqual(typeof taskReport.insights.weakest[0].percentage, 'number');
  assert.ok(taskReport.insights.recommendations.weaknessTip.includes('Art'));
  console.log('✓ Challenge diagnostics for empty / single-subject students passed.');

  // Test 13: OTP hardening (purpose binding, single use, attempt limit, secure format)
  const otpSignup = await AuthManager.signUp({
    name: 'Otto Tester',
    email: 'otto@apex.edu',
    password: 'SecurePassword123!',
    role: 'faculty'
  });
  assert.match(otpSignup.otpCode, /^[0-9]{6}$/);
  // A sign-up code must not be accepted as a password-reset code
  const wrongPurpose = AuthManager.verifyOTP('otto@apex.edu', otpSignup.otpCode, 'password_reset');
  assert.strictEqual(wrongPurpose.valid, false);
  // ...but it works for its own purpose, exactly once
  assert.strictEqual(AuthManager.confirmEmailVerification('otto@apex.edu', otpSignup.otpCode).success, true);
  assert.strictEqual(AuthManager.confirmEmailVerification('otto@apex.edu', otpSignup.otpCode).success, false);

  // Brute force: 5 wrong guesses revoke the code, even the right one afterwards
  const bruteReq = await AuthManager.requestPasswordReset('otto@apex.edu');
  const wrongGuess = bruteReq.otpCode === '000000' ? '000001' : '000000';
  for (let i = 0; i < 4; i++) {
    assert.strictEqual(AuthManager.verifyOTP('otto@apex.edu', wrongGuess, 'password_reset').valid, false);
  }
  const lastTry = AuthManager.verifyOTP('otto@apex.edu', wrongGuess, 'password_reset');
  assert.strictEqual(lastTry.valid, false);
  assert.ok(/too many/i.test(lastTry.error));
  assert.strictEqual(AuthManager.verifyOTP('otto@apex.edu', bruteReq.otpCode, 'password_reset').valid, false);
  console.log('✓ OTP purpose binding, single-use & brute-force lockout passed.');

  // Test 14: Email template escapes user-controlled values (no HTML injection)
  const EmailService = require('./js/emailService.js');
  const evilHtml = EmailService.generatePasswordResetEmailHTML({
    recipientName: '<img src=x onerror=alert(1)>',
    recipientEmail: 'a"><script>alert(2)</script>@x.edu',
    verificationCode: '123456',
    institution: '<b>Evil</b> & Co'
  });
  assert.ok(!evilHtml.includes('<img src=x'));
  assert.ok(!evilHtml.includes('<script>alert(2)'));
  assert.ok(!evilHtml.includes('<b>Evil</b>'));
  assert.ok(evilHtml.includes('&lt;img src=x onerror=alert(1)&gt;'));
  assert.ok(evilHtml.includes('&lt;b&gt;Evil&lt;/b&gt; &amp; Co'));
  console.log('✓ Email template HTML escaping passed.');

  // Test 15: CSV round trip (quoted commas/quotes, formula guard, blank vs invalid cells)
  const csvRoster = {
    name: 'Round Trip',
    students: [
      { name: 'Doe, Jane', rollNo: 'R1', className: '11A', subjects: [{ name: 'Math', obtained: 90, max: 100 }, { name: 'Art', obtained: 70, max: 100 }] },
      { name: '=HYPERLINK("x")', rollNo: 'R2', className: '11A', subjects: [{ name: 'Math', obtained: 50, max: 100 }] },
      { name: 'O"Brien', rollNo: 'R3', className: '11A', subjects: [{ name: 'Art', obtained: 33, max: 50 }] }
    ]
  };
  const csvOut = StorageManager.exportRosterToCSV(csvRoster);
  assert.ok(csvOut.includes('"\'=HYPERLINK'), 'formula-looking names must be neutralised on export');
  const csvBack = FormValidator.parseCSVToRoster(csvOut);
  assert.strictEqual(csvBack.success, true);
  assert.strictEqual(csvBack.count, 3);
  assert.strictEqual(csvBack.students[0].name, 'Doe, Jane');
  assert.strictEqual(csvBack.students[1].name, '=HYPERLINK("x")');
  assert.strictEqual(csvBack.students[2].name, 'O"Brien');
  assert.strictEqual(csvBack.students[1].subjects.length, 1, 'a blank cell is not a 0 mark');
  assert.deepStrictEqual(
    csvBack.students[2].subjects.map(s => [s.name, s.obtained, s.max]),
    [['Art', 33, 50]]
  );
  const badCsv = FormValidator.parseCSVToRoster('Name,Roll,Class,Math\nAl,1,A,abc\nCy,3,A,120/100\nDi,4,A,88');
  assert.strictEqual(badCsv.warnings.length, 2);
  assert.strictEqual(badCsv.students[2].subjects[0].obtained, 88);
  assert.strictEqual(FormValidator.parseCSVToRoster('a,b,c\n1,2,3').success, false);
  console.log('✓ CSV import/export round trip & formula-injection guard passed.');

  // Test 16: verification e-mail delivery is real, honest and covers sign-up (regression: sign-up never sent anything)
  const EmailService16 = require('./js/emailService.js');
  const realFetch = global.fetch;
  const calls = [];
  const mockFetch = (handler) => { global.fetch = async (url, init) => { calls.push({ url, body: JSON.parse(init.body) }); return handler(); }; };
  const respond = (status, text) => ({ ok: status >= 200 && status < 300, status, text: async () => text });
  const live = { provider: 'emailjs', emailjs: { serviceId: 'service_x', templateId: 'template_y', publicKey: 'pub_z' } };

  try {
    // demo mode: nothing is e-mailed and the result says so
    EmailService16.saveConfig({ provider: 'managed' });
    const demoSignup = await AuthManager.signUp({ name: 'Demo Dan', email: 'dan@school.edu', password: 'SecurePassword123!', role: 'faculty' });
    assert.strictEqual(demoSignup.success, true);
    assert.strictEqual(demoSignup.delivery.mode, 'demo');
    assert.strictEqual(demoSignup.delivery.delivered, false);
    assert.strictEqual(calls.length, 0, 'demo mode must not call any network API');
    const verifyHtml = EmailService16.generatePasswordResetEmailHTML({ recipientEmail: 'a@b.co', verificationCode: '123456', purpose: 'email_verification' });
    assert.ok(/verify/i.test(verifyHtml));
    assert.ok(!/reset the password/i.test(verifyHtml));

    // live: sign-up now really dispatches, with the recipient and code in the EmailJS payload
    EmailService16.saveConfig(live);
    mockFetch(() => respond(200, 'OK'));
    const liveSignup = await AuthManager.signUp({ name: 'Live Lia', email: 'lia@school.edu', password: 'SecurePassword123!', role: 'student' });
    assert.strictEqual(liveSignup.delivery.delivered, true);
    assert.strictEqual(liveSignup.delivery.mode, 'live');
    assert.strictEqual(calls.length, 1);
    assert.strictEqual(calls[0].url, 'https://api.emailjs.com/api/v1.0/email/send');
    assert.deepStrictEqual([calls[0].body.service_id, calls[0].body.template_id, calls[0].body.user_id], ['service_x', 'template_y', 'pub_z']);
    const sent = calls[0].body.template_params;
    assert.strictEqual(sent.to_email, 'lia@school.edu');
    assert.strictEqual(sent.email, 'lia@school.edu');
    assert.strictEqual(sent.verification_code, liveSignup.otpCode);
    assert.strictEqual(sent.passcode, liveSignup.otpCode);
    assert.ok(sent.message.includes(liveSignup.otpCode));
    assert.ok(/verify/i.test(sent.html));
    // a delivered code is not kept in the browser inbox
    const kept = EmailService16.getInbox()[0];
    assert.strictEqual(kept.status, 'delivered');
    assert.strictEqual(kept.code, '');
    assert.ok(!kept.html.includes(liveSignup.otpCode));
    // and that code verifies the account
    assert.strictEqual(AuthManager.confirmEmailVerification('lia@school.edu', liveSignup.otpCode).success, true);

    // failures are reported with an actionable reason (and never claimed as delivered)
    const failures = [
      [() => respond(422, 'The recipients address is empty'), /To Email.*\{\{to_email\}\}/],
      [() => respond(400, 'The Public Key is invalid'), /Public Key/],
      [() => respond(400, 'The Service ID not found'), /Service ID or Template ID/],
      [() => respond(412, 'Gmail_API: Invalid grant'), /Reconnect/],
      [() => respond(403, 'forbidden'), /403/],
      [() => { throw new TypeError('Failed to fetch'); }, /Could not reach EmailJS/]
    ];
    for (const [handler, pattern] of failures) {
      mockFetch(handler);
      const r = await EmailService16.sendVerificationEmail({ purpose: 'email_verification', recipientEmail: 'x@school.edu', recipientName: 'X', verificationCode: '111111' });
      assert.strictEqual(r.delivered, false);
      assert.strictEqual(r.mode, 'failed');
      assert.strictEqual(r.success, false);
      assert.match(r.error, pattern);
      assert.strictEqual(EmailService16.getInbox()[0].status, 'failed');
    }

    // a failed e-mail never blocks account creation, and the caller learns why
    mockFetch(() => respond(422, 'The recipients address is empty'));
    const failedSignup = await AuthManager.signUp({ name: 'Fail Finn', email: 'finn@school.edu', password: 'SecurePassword123!', role: 'faculty' });
    assert.strictEqual(failedSignup.success, true);
    assert.strictEqual(failedSignup.delivery.mode, 'failed');
    assert.match(failedSignup.delivery.error, /To Email/);

    // incomplete EmailJS setup is a failure, not a silent demo
    EmailService16.saveConfig({ provider: 'emailjs', emailjs: { serviceId: 'service_x', templateId: '', publicKey: '' } });
    const incomplete = await EmailService16.sendVerificationEmail({ purpose: 'test', recipientEmail: 'x@school.edu', verificationCode: '222222' });
    assert.strictEqual(incomplete.mode, 'failed');
    assert.match(incomplete.error, /Service ID, Template ID or Public Key/);
    assert.strictEqual(EmailService16.isLiveConfigured({ provider: 'emailjs', emailjs: { serviceId: 'a', templateId: 'b', publicKey: 'c' } }), true);
    assert.strictEqual(EmailService16.isLiveConfigured({ provider: 'managed' }), false);

    // resend: new code works, old code is revoked, verified accounts are refused, unverified sign-in re-sends
    EmailService16.saveConfig(live);
    mockFetch(() => respond(200, 'OK'));
    const resent = await AuthManager.resendCode('finn@school.edu', 'email_verification');
    assert.strictEqual(resent.success, true);
    assert.strictEqual(resent.delivery.delivered, true);
    if (resent.otpCode !== failedSignup.otpCode) {
      assert.strictEqual(AuthManager.verifyOTP('finn@school.edu', failedSignup.otpCode, 'email_verification').valid, false);
    }
    assert.strictEqual(AuthManager.verifyOTP('finn@school.edu', resent.otpCode, 'email_verification').valid, true);
    assert.strictEqual((await AuthManager.resendCode('lia@school.edu', 'email_verification')).success, false);
    assert.strictEqual((await AuthManager.resendCode('ghost@school.edu')).success, false);
    calls.length = 0;
    const pendingLogin = await AuthManager.signIn('finn@school.edu', 'SecurePassword123!');
    assert.strictEqual(pendingLogin.requiresVerification, true);
    assert.strictEqual(pendingLogin.delivery.delivered, true);
    assert.strictEqual(calls.length, 1, 'signing in to an unverified account sends a fresh code');
    const resetResend = await AuthManager.resendCode('lia@school.edu', 'password_reset');
    assert.strictEqual(AuthManager.verifyOTP('lia@school.edu', resetResend.otpCode, 'password_reset').valid, true);

    // a saved Resend config (never reachable from a browser) falls back to demo mode instead of failing silently
    EmailService16.saveConfig({ provider: 'resend' });
    assert.strictEqual(EmailService16.getConfig().provider, 'managed');
  } finally {
    global.fetch = realFetch;
    EmailService16.saveConfig({ provider: 'managed', emailjs: { serviceId: '', templateId: '', publicKey: '' } });
  }
  console.log('✓ Verification e-mail delivery (live / demo / failed), sign-up dispatch & resend passed.');

  console.log('\nAll 16 Enterprise test suites passed with 100% success!');
})();
