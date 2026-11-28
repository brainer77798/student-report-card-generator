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

  console.log('\nAll 11 Enterprise test suites passed with 100% success!');
})();
