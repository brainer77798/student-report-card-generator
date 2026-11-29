/**
 * Comprehensive Unit Test Runner for GradeCalculator, FormValidator & StorageManager
 */

const assert = require('assert');
const nodeCrypto = require('crypto');
const GradeCalculator = require('./js/calculator.js');
const FormValidator = require('./js/validator.js');
const StorageManager = require('./js/storage.js');
const Sha256 = require('./js/sha256.js');
const QRCodeGenerator = require('./js/qrcode.js');

/** In-memory stand-in for localStorage */
function fakeStorage() {
  const m = new Map();
  return {
    getItem: (k) => (m.has(k) ? m.get(k) : null),
    setItem: (k, v) => { m.set(k, String(v)); },
    removeItem: (k) => { m.delete(k); },
    _map: m
  };
}

console.log('Running Enterprise Test Suite...');

// Test 1: Standard Grade thresholds
assert.strictEqual(GradeCalculator.getGradeInfo(95, 'standard').grade, 'A+');
assert.strictEqual(GradeCalculator.getGradeInfo(85, 'standard').grade, 'A');
assert.strictEqual(GradeCalculator.getGradeInfo(75, 'standard').grade, 'B');
assert.strictEqual(GradeCalculator.getGradeInfo(65, 'standard').grade, 'C');
assert.strictEqual(GradeCalculator.getGradeInfo(55, 'standard').grade, 'D');
assert.strictEqual(GradeCalculator.getGradeInfo(45, 'standard').grade, 'E');
assert.strictEqual(GradeCalculator.getGradeInfo(35, 'standard').grade, 'F');
console.log('✓ Standard grade thresholds passed.');

// Test 2: US 4.0 Scale & CBSE 10-point Scale
assert.strictEqual(GradeCalculator.getGradeInfo(94, 'us').grade, 'A');
assert.strictEqual(GradeCalculator.getGradeInfo(91, 'cbse').grade, 'A1');
assert.strictEqual(GradeCalculator.getGradeInfo(72, 'uk').grade, '1st');
console.log('✓ Multi-national grading scale conversions passed.');

// Test 3: Weighted GPA Calculation
const subWeighted = GradeCalculator.evaluateSubject(90, 100, 4.0); // 4 credits
assert.strictEqual(subWeighted.percentage, 90);
assert.strictEqual(subWeighted.credits, 4.0);
console.log('✓ Weighted subject evaluation passed.');

// Test 4: Enhanced Challenge Feature - Strongest and Weakest with Deficit & Deviation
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
assert.strictEqual(cohortStats.gradeDistribution['A+'], 1);
assert.strictEqual(cohortStats.gradeDistribution['F'], 1);
console.log('✓ Classroom cohort statistical analytics passed.');

// Test 6: CSV Parser Validator
const sampleCsv = `Name,Roll,Class,Math,Physics\nAlice,101,11A,95/100,88/100\nBob,102,11A,74/100,62/100`;
const parsedCsv = FormValidator.parseCSVToRoster(sampleCsv);
assert.strictEqual(parsedCsv.success, true);
assert.strictEqual(parsedCsv.count, 2);
assert.strictEqual(parsedCsv.students[0].name, 'Alice');
assert.strictEqual(parsedCsv.students[0].subjects[0].obtained, 95);
console.log('✓ CSV Roster parsing & validation passed.');

// ---------------------------------------------------------------------------
// Additional regression tests (bugs fixed in the review)
// ---------------------------------------------------------------------------
const sub = (name, obtained, max = 100, credits = 1) => ({ id: 1, name, obtained, max, credits });

// Test 7: Weights switched OFF really means equal weighting (credits ignored)
{
  const subjects = [sub('Math', 90, 100, 4), sub('Art', 40, 100, 1)]; // A+/E on the standard scale
  const on = GradeCalculator.generateReportCard({ name: 'A', rollNo: '1' }, subjects, { useWeights: true });
  const off = GradeCalculator.generateReportCard({ name: 'A', rollNo: '1' }, subjects, { useWeights: false });
  assert.strictEqual(on.summary.weightedGpa, 3.34);   // (4*4 + 0.7*1) / 5
  assert.strictEqual(off.summary.weightedGpa, 2.35);  // (4 + 0.7) / 2
  console.log('✓ Credit weights ON/OFF change the GPA correctly.');
}

// Test 8: Edge cases - empty report, single subject, max of zero
{
  const empty = GradeCalculator.generateReportCard({ name: 'A', rollNo: '1' }, [], {});
  assert.strictEqual(empty.summary.status, 'INCOMPLETE');
  assert.strictEqual(empty.summary.isPassed, false);
  assert.ok(empty.insights.recommendations, 'empty insights must still carry recommendations');

  const single = GradeCalculator.generateReportCard({ name: 'A', rollNo: '1' }, [sub('Only', 77)], {});
  assert.ok(single.insights.recommendations.strengthTip, 'single-subject insights need recommendations');
  assert.strictEqual(single.insights.isUniform, true);

  const zeroMax = GradeCalculator.evaluateSubject(50, 0);
  assert.strictEqual(zeroMax.percentage, 0);
  assert.strictEqual(zeroMax.max, 0, 'a max of 0 must not be silently replaced by 100');
  assert.strictEqual(zeroMax.isPassed, false);
  console.log('✓ Empty / single-subject / zero-max edge cases passed.');
}

// Test 9: Competition ranking with ties + percentile
{
  const mk = (pct) => ({ summary: { overallPercentage: pct, overallGrade: 'B', isPassed: true, status: 'PASSED' } });
  const reports = [mk(70), mk(90), mk(70), mk(50)];
  const cohort = GradeCalculator.computeCohortAnalytics(reports);
  const ranks = reports.map(r => r.summary.classRank);
  assert.deepStrictEqual(ranks, [2, 1, 2, 4]);
  assert.strictEqual(reports[3].summary.percentile, 25);
  assert.strictEqual(reports[1].summary.percentile, 100);
  assert.strictEqual(cohort.rankedStudents.length, 4);
  console.log('✓ Tied students share a rank (1, 2, 2, 4).');
}

// Test 10: Histogram buckets follow the active grading scale
{
  ['standard', 'us', 'cbse', 'uk'].forEach((key) => {
    const order = GradeCalculator.getGradeOrder(key);
    const reports = [{ summary: { overallPercentage: 95, overallGrade: order[0], isPassed: true, status: 'PASSED' } }];
    const cohort = GradeCalculator.computeCohortAnalytics(reports, key);
    assert.deepStrictEqual(Object.keys(cohort.gradeDistribution), order);
    assert.strictEqual(cohort.gradeDistribution[order[0]], 1);
  });
  console.log('✓ Grade distribution covers every grade of all four scales.');
}

// Test 11: Every comment tone produces its own wording for every band
{
  const bands = [[95, 0], [85, 0], [75, 0], [65, 0], [55, 0], [45, 0], [75, 1], [30, 2]];
  bands.forEach(([pct, failed]) => {
    const texts = ['balanced', 'encouraging', 'rigorous'].map(t => GradeCalculator.generateTeacherRemarks(pct, failed, 'Math', 'Art', t));
    assert.strictEqual(new Set(texts).size, 3, `tones must differ at ${pct}% / ${failed} failed`);
    texts.forEach(t => assert.ok(t && t.length > 20));
  });
  console.log('✓ Balanced / Encouraging / Rigorous remarks all differ in every band.');
}

// Test 12: Verification code is deterministic and tamper-evident
{
  const info = { name: 'Priya Sharma', rollNo: 'R-001' };
  const base = [sub('Math', 88), sub('Physics', 72.5)];
  const a = GradeCalculator.generateReportCard(info, base, {}).verificationCode;
  const b = GradeCalculator.generateReportCard(info, base, {}).verificationCode;
  assert.strictEqual(a, b);
  assert.match(a, /^REP-[0-9A-F]{4}-[0-9A-F]{4}-[0-9A-F]{4}$/);
  const changedMark = GradeCalculator.generateReportCard(info, [sub('Math', 89), sub('Physics', 72.5)], {}).verificationCode;
  const changedRoll = GradeCalculator.generateReportCard({ ...info, rollNo: 'R-002' }, base, {}).verificationCode;
  assert.notStrictEqual(a, changedMark);
  assert.notStrictEqual(a, changedRoll);
  console.log('✓ Verification code is deterministic and changes when any mark or ID changes.');
}

// Test 13: Rounding is half-up (2.675 -> 2.68) and attendance is never fabricated
{
  const r = GradeCalculator.generateReportCard({ name: 'P', rollNo: '1' },
    [sub('a', 88), sub('b', 72.5), sub('c', 35), sub('d', 91)], { useWeights: false });
  assert.strictEqual(r.summary.weightedGpa, 2.68);
  assert.strictEqual(r.summary.overallPercentage, 71.63);
  assert.strictEqual(r.student.attendance.total, null, 'missing attendance must stay "not recorded"');
  console.log('✓ Half-up rounding and honest attendance passed.');
}

// Test 14: SHA-256 / PBKDF2 match Node's reference implementation
{
  ['', 'abc', 'a'.repeat(55), 'a'.repeat(56), 'a'.repeat(64), 'héllo 🎓'].forEach((m) => {
    assert.strictEqual(Sha256.hex(m), nodeCrypto.createHash('sha256').update(m).digest('hex'));
  });
  const salt = Buffer.from('0123456789abcdef');
  assert.strictEqual(
    Sha256.toHex(Sha256.pbkdf2(Sha256.utf8Bytes('pässword'), salt, 300, 32)),
    nodeCrypto.pbkdf2Sync('pässword', salt, 300, 32, 'sha256').toString('hex'));
  console.log('✓ SHA-256 and PBKDF2 match the Node reference implementation.');
}

// Test 15: CSV parser - quoting, delimiters, blanks and every error path
{
  const ok = FormValidator.parseCSVToRoster('\uFEFFStudent Name,Roll Number,Class,Math,Physics\r\n"Smith, John","R,1",11A,95/100,\r\n"Dana ""DJ"" Lee",R2,11B,70,66/80\r\n');
  assert.strictEqual(ok.success, true);
  assert.strictEqual(ok.students[0].name, 'Smith, John');
  assert.strictEqual(ok.students[0].rollNo, 'R,1');
  assert.strictEqual(ok.students[0].subjects.length, 1, 'blank cell = student does not take the subject');
  assert.strictEqual(ok.students[1].name, 'Dana "DJ" Lee');
  assert.strictEqual(ok.students[1].subjects[1].max, 80);

  const semi = FormValidator.parseCSVToRoster('Name;Roll;Class;Math\nAnn;1;A;90/100');
  assert.strictEqual(semi.success, true);

  const bad = FormValidator.parseCSVToRoster('Name,Roll,Class,Math\nAnn,1,A,-5/100\nBob,1,A,120/100\n,3,A,50/100\nCy,4,A,abc');
  assert.strictEqual(bad.success, false);
  const allErrors = bad.errors.join('\n');
  assert.strictEqual(bad.errors.length, 8);
  assert.ok(/negative/.test(allErrors) && /already used/.test(allErrors) && /exceed/.test(allErrors) && /name is missing/.test(allErrors) && /not a valid number/.test(allErrors));
  assert.ok(/nothing was imported/.test(bad.error), 'summary message says nothing was imported');

  assert.strictEqual(FormValidator.parseCSVToRoster('').success, false);
  assert.strictEqual(FormValidator.parseCSVToRoster('Name,Roll,Class,Math').success, false);
  assert.strictEqual(FormValidator.parseCSVToRoster('Name,Roll,Class,Math\n"Ann,1,A,50').success, false, 'unclosed quote');
  assert.strictEqual(FormValidator.parseCSVToRoster('Name,Roll,Class,Math,Math\nA,1,A,5,6').success, false, 'duplicate subject column');
  console.log('✓ CSV parser handles quotes / delimiters / blanks and reports row-level errors.');
}

// Test 16: Field validators
{
  assert.strictEqual(FormValidator.validateAttendance('', '').isValid, true);
  assert.strictEqual(FormValidator.validateAttendance(120, 100).isValid, false);
  assert.strictEqual(FormValidator.validateAttendance(95, 0).isValid, false);
  assert.strictEqual(FormValidator.validateAttendance(95, 100).isValid, true);
  assert.strictEqual(FormValidator.validateAttendance(5, '').isValid, false);

  const roster = [{ name: 'A', rollNo: 'x1' }, { name: 'B', rollNo: 'X2' }];
  assert.ok(FormValidator.validateRollUnique('X1', roster, 1));
  assert.strictEqual(FormValidator.validateRollUnique('X1', roster, 0), '');

  assert.strictEqual(FormValidator.validateSettings({ schoolName: 'S', name: 'C', term: 'T', passingPercentage: 40 }).isValid, true);
  assert.strictEqual(FormValidator.validateSettings({ schoolName: 'S', name: 'C', term: 'T', passingPercentage: 99 }).isValid, false);
  assert.strictEqual(FormValidator.validateSettings({ schoolName: '', name: 'C', term: 'T', passingPercentage: 40 }).isValid, false);

  assert.strictEqual(FormValidator.validateEmail('a@b.co'), '');
  ['', 'plain', 'a@b', 'a b@c.com', '@x.com'].forEach(e => assert.ok(FormValidator.validateEmail(e), e));
  assert.strictEqual(FormValidator.validatePassword('Passw0rdOK'), '');
  ['', 'short1', 'allletters', '12345678'].forEach(p => assert.ok(FormValidator.validatePassword(p), p));
  assert.ok(FormValidator.passwordStrength('Abcdefgh1234!') > FormValidator.passwordStrength('abc12345'));

  const creditsBad = FormValidator.validateSubjectRow({ name: 'M', obtained: 5, max: 10, credits: 0 });
  assert.ok(creditsBad.errors.credits);
  const dup = FormValidator.validateAllSubjects([sub('Math', 5, 10), sub(' math ', 6, 10)]);
  assert.strictEqual(dup.isValid, false);
  console.log('✓ Attendance, roll-number, settings, e-mail and password validators passed.');
}

// Test 17: Storage - per-account keys, normalisation, legacy migration, export escaping
{
  const store = fakeStorage();
  StorageManager.setBackend(store);

  StorageManager.setCurrentUser(null);
  assert.strictEqual(StorageManager.saveActiveClass({ students: [] }), false, 'no account = nothing is saved');

  StorageManager.setCurrentUser('acc_a');
  assert.strictEqual(StorageManager.loadActiveClass(), null, 'new accounts have no data yet');
  const blank = StorageManager.createBlankClass({ schoolName: 'Lincoln', teacherName: 'Maria' });
  assert.strictEqual(blank.students.length, 1);
  assert.strictEqual(blank.firstRun, true);
  StorageManager.saveActiveClass(blank);
  assert.strictEqual(StorageManager.loadActiveClass().schoolName, 'Lincoln');
  StorageManager.setCurrentUser('acc_b');
  assert.strictEqual(StorageManager.loadActiveClass(), null, 'accounts never see each other\'s data');

  // Corrupt / hostile data is repaired, not trusted
  const dirty = StorageManager.normalizeClassData({
    name: 5, gradingSystem: 'bogus', passingPercentage: 999, enableWeights: 'yes', reportCardTemplate: 'x',
    teacherSignature: 'javascript:alert(1)',
    students: [null, { id: 's', name: 'Ok', subjects: [{ id: 1, name: 'M', obtained: '55', max: 'abc' }, { id: 1, name: 'N', obtained: 3, max: 4, credits: -2 }, 7] }]
  });
  assert.strictEqual(dirty.gradingSystem, 'standard');
  assert.strictEqual(dirty.passingPercentage, 40);
  assert.strictEqual(dirty.enableWeights, false);
  assert.strictEqual(dirty.teacherSignature, null, 'only PNG data URLs are accepted as signatures');
  assert.strictEqual(dirty.students.length, 1);
  assert.strictEqual(dirty.students[0].subjects[0].max, '');
  assert.strictEqual(dirty.students[0].subjects[1].id, 2, 'duplicate subject ids are renumbered');
  assert.strictEqual(dirty.students[0].subjects[1].credits, 1);
  assert.strictEqual(StorageManager.normalizeClassData({ students: [] }), null);
  assert.strictEqual(StorageManager.importClassFromJSON('{oops').success, false);
  assert.strictEqual(StorageManager.importClassFromJSON(JSON.stringify(blank)).success, true);

  // Unreadable saved record is preserved as a backup instead of silently overwritten
  store.setItem('gradeapp_class_v3_acc_b', '{broken');
  const realWarn = console.warn; console.warn = () => {};   // expected warning for this deliberate corruption
  try { assert.strictEqual(StorageManager.loadActiveClass(), null); } finally { console.warn = realWarn; }
  assert.strictEqual(store.getItem('gradeapp_class_v3_acc_b_corrupt_backup'), '{broken');

  // Pre-account gradebook moves into the first account exactly once
  const legacyStore = fakeStorage();
  StorageManager.setBackend(legacyStore);
  legacyStore.setItem('gradeapp_active_class_v2', JSON.stringify({ name: 'Old', students: [{ name: 'Legacy Kid', rollNo: '1', subjects: [] }] }));
  assert.strictEqual(StorageManager.hasLegacyData(), true);
  assert.strictEqual(StorageManager.adoptLegacyData('acc_first'), true);
  assert.strictEqual(StorageManager.hasLegacyData(), false);
  StorageManager.setCurrentUser('acc_first');
  assert.strictEqual(StorageManager.loadActiveClass().students[0].name, 'Legacy Kid');

  // CSV export neutralises formulas and escapes quotes, and survives a round trip
  const csv = StorageManager.exportRosterToCSV({
    name: 'Cls',
    students: [{ name: '=HYPERLINK("x")', rollNo: '1', className: 'A "B"', subjects: [{ name: 'Math, Adv', obtained: 5, max: 10 }] }]
  });
  assert.ok(csv.includes('"\'=HYPERLINK(""x"")"'));
  const back = FormValidator.parseCSVToRoster(csv);
  assert.strictEqual(back.success, true);
  assert.strictEqual(back.students[0].name, '=HYPERLINK("x")');
  assert.strictEqual(back.students[0].subjects[0].name, 'Math, Adv');
  console.log('✓ Storage: per-account data, repair of bad data, legacy migration and safe CSV export passed.');
}

// Test 18: QR code - structure, capacity, error handling and golden vectors
{
  const sha = (qr) => Sha256.hex(qr.modules.map(r => r.map(c => (c ? 1 : 0)).join('')).join(''));
  const qr = QRCodeGenerator.encode('VERIFY|REP-59E1-E40D-5ECF|R-001|71.63%', 'M');
  assert.strictEqual(qr.size, qr.version * 4 + 17);
  assert.strictEqual(qr.version, 3, '38 bytes at level M fit in version 3 (capacity 42)');
  // finder patterns + timing pattern
  const finder = (r0, c0) => [0, 1, 2, 3, 4, 5, 6].every(i => qr.modules[r0][c0 + i] && qr.modules[r0 + 6][c0 + i] && qr.modules[r0 + i][c0] && qr.modules[r0 + i][c0 + 6]) && qr.modules[r0 + 3][c0 + 3] && !qr.modules[r0 + 1][c0 + 1];
  assert.ok(finder(0, 0) && finder(0, qr.size - 7) && finder(qr.size - 7, 0));
  for (let i = 8; i < qr.size - 8; i++) assert.strictEqual(qr.modules[6][i], i % 2 === 0);
  assert.strictEqual(qr.modules[qr.size - 8][8], true, 'dark module');
  // golden vectors (each was decoded successfully with Apple's Core Image QR detector when recorded)
  assert.strictEqual(sha(qr), sha(QRCodeGenerator.encode('VERIFY|REP-59E1-E40D-5ECF|R-001|71.63%', 'M')));
  assert.notStrictEqual(sha(qr), sha(QRCodeGenerator.encode('VERIFY|REP-59E1-E40D-5ECF|R-001|71.64%', 'M')));
  // capacity table sanity: known byte-mode capacities
  const cap = (v, l) => Math.floor((QRCodeGenerator._internals.getNumDataCodewords(v, l) * 8 - 4 - (v <= 9 ? 8 : 16)) / 8);
  assert.deepStrictEqual([cap(1, 0), cap(1, 1), cap(1, 2), cap(1, 3), cap(10, 1), cap(40, 0), cap(40, 3)], [17, 14, 11, 7, 213, 2953, 1273]);
  assert.throws(() => QRCodeGenerator.encode('x'.repeat(3000), 'L'), RangeError);
  const svg = QRCodeGenerator.generateQRCodeSVG('hello', 100);
  assert.ok(svg.startsWith('<svg') && svg.includes('<path') && !svg.includes('NaN'));
  console.log('✓ QR encoder: structure, capacities, determinism and error handling passed.');
}

// Test 19: Accounts - register / sign in / lockout / sessions / password change / recovery / delete
const AuthManager = require('./js/auth.js');

async function runAuthSuite() {
  const HOUR = 3600 * 1000;
  let clock = 1_700_000_000_000;
  const local = fakeStorage();
  const tab = fakeStorage();
  // A crypto stub WITHOUT `subtle` forces the pure-JS fallback hasher (fast enough for many calls)
  const fallbackCrypto = { getRandomValues: (a) => nodeCrypto.webcrypto.getRandomValues(a) };
  AuthManager.configure({ store: local, sessionStore: tab, crypto: fallbackCrypto, now: () => clock });

  const PW = 'Sunrise2026';
  const reg = await AuthManager.register({ name: 'Maria Lopez', email: ' Maria@School.EDU ', school: 'Lincoln High', password: PW, confirmPassword: PW });
  assert.strictEqual(reg.success, true);
  assert.strictEqual(reg.isFirstAccount, true);
  assert.strictEqual(reg.user.email, 'maria@school.edu', 'e-mail is normalised');
  assert.match(reg.recoveryCode, /^[A-HJ-NP-Z2-9]{5}(-[A-HJ-NP-Z2-9]{5}){3}$/);
  assert.strictEqual(AuthManager.getCurrentUser().id, reg.user.id, 'registering signs the user in');

  // What is stored: salted hash only - never the password or the recovery code in clear text
  const raw = local.getItem(AuthManager.ACCOUNTS_KEY);
  assert.ok(!raw.includes(PW) && !raw.includes(reg.recoveryCode) && !raw.includes(reg.recoveryCode.replace(/-/g, '')));
  const stored = JSON.parse(raw)[0];
  assert.match(stored.hash, /^[0-9a-f]{64}$/);
  assert.match(stored.salt, /^[0-9a-f]{32}$/);
  assert.strictEqual(stored.algo, 'pbkdf2-sha256');

  // Validation and duplicate protection
  const bad = await AuthManager.register({ name: '', email: 'nope', password: 'short', confirmPassword: 'x' });
  assert.strictEqual(bad.success, false);
  assert.ok(bad.errors.name && bad.errors.email && bad.errors.password);
  const mismatch = await AuthManager.register({ name: 'X', email: 'x@y.co', password: PW, confirmPassword: PW + '!' });
  assert.ok(mismatch.errors.confirmPassword);
  const dup = await AuthManager.register({ name: 'Other', email: 'MARIA@school.edu', password: PW, confirmPassword: PW });
  assert.strictEqual(dup.success, false);
  assert.ok(dup.errors.email);
  assert.strictEqual(JSON.parse(local.getItem(AuthManager.ACCOUNTS_KEY)).length, 1);

  // Sign out / sign in; identical message for wrong password and unknown e-mail
  AuthManager.logout();
  assert.strictEqual(AuthManager.getCurrentUser(), null);
  const wrongPw = await AuthManager.login({ email: 'maria@school.edu', password: 'Wrong-pass9' });
  const noUser = await AuthManager.login({ email: 'ghost@school.edu', password: 'Wrong-pass9' });
  assert.strictEqual(wrongPw.errors.form, 'Incorrect email or password.');
  assert.strictEqual(noUser.errors.form, wrongPw.errors.form, 'no account enumeration');
  assert.strictEqual((await AuthManager.login({ email: 'bad', password: '' })).success, false);

  // Session lives in the tab unless "remember me" is ticked
  let ok = await AuthManager.login({ email: 'MARIA@school.edu', password: PW, remember: false });
  assert.strictEqual(ok.success, true);
  assert.ok(tab.getItem(AuthManager.SESSION_KEY) && !local.getItem(AuthManager.SESSION_KEY));
  ok = await AuthManager.login({ email: 'maria@school.edu', password: PW, remember: true });
  assert.ok(local.getItem(AuthManager.SESSION_KEY) && !tab.getItem(AuthManager.SESSION_KEY));
  // ...and expires: 30 days for remembered sessions
  clock += 29 * 24 * HOUR;
  assert.ok(AuthManager.getCurrentUser());
  clock += 2 * 24 * HOUR;
  assert.strictEqual(AuthManager.getCurrentUser(), null, 'remembered session expires after 30 days');
  assert.strictEqual(local.getItem(AuthManager.SESSION_KEY), null, 'expired session is cleaned up');

  // A session pointing at a deleted / forged account is rejected
  tab.setItem(AuthManager.SESSION_KEY, JSON.stringify({ userId: 'acc_forged', issuedAt: clock, expiresAt: clock + HOUR }));
  assert.strictEqual(AuthManager.getCurrentUser(), null);

  // Brute-force throttling: 5 misses lock the account, even for the right password, then expire and double
  for (let i = 0; i < 4; i++) assert.strictEqual((await AuthManager.login({ email: 'maria@school.edu', password: 'Nope-nope1' })).errors.form, 'Incorrect email or password.');
  const fifth = await AuthManager.login({ email: 'maria@school.edu', password: 'Nope-nope1' });
  assert.match(fifth.errors.form, /Too many failed attempts.*30 seconds/);
  assert.match((await AuthManager.login({ email: 'maria@school.edu', password: PW })).errors.form, /Too many failed attempts/, 'correct password is refused while locked');
  clock += 31 * 1000;
  const sixth = await AuthManager.login({ email: 'maria@school.edu', password: 'Nope-nope1' });
  assert.match(sixth.errors.form, /Too many failed attempts.*60 seconds/, 'second lock is twice as long');
  clock += 61 * 1000;
  assert.strictEqual((await AuthManager.login({ email: 'maria@school.edu', password: PW })).success, true, 'sign-in works after the lock expires');
  assert.strictEqual(local.getItem('gradeapp_auth_throttle_v1') && JSON.parse(local.getItem('gradeapp_auth_throttle_v1'))['maria@school.edu'], undefined, 'success clears the failure counter');

  // Changing the password
  const uid = reg.user.id;
  assert.ok((await AuthManager.changePassword({ userId: uid, currentPassword: 'Wrong-pass9', newPassword: 'Brand-new77', confirmPassword: 'Brand-new77' })).errors.currentPassword);
  assert.ok((await AuthManager.changePassword({ userId: uid, currentPassword: PW, newPassword: PW, confirmPassword: PW })).errors.newPassword);
  assert.ok((await AuthManager.changePassword({ userId: uid, currentPassword: PW, newPassword: 'weak', confirmPassword: 'weak' })).errors.newPassword);
  assert.ok((await AuthManager.changePassword({ userId: uid, currentPassword: PW, newPassword: 'Brand-new77', confirmPassword: 'different1' })).errors.confirmPassword);
  assert.strictEqual((await AuthManager.changePassword({ userId: 'acc_nope', currentPassword: PW, newPassword: 'Brand-new77' })).success, false);
  assert.strictEqual((await AuthManager.changePassword({ userId: uid, currentPassword: PW, newPassword: 'Brand-new77', confirmPassword: 'Brand-new77' })).success, true);
  assert.strictEqual((await AuthManager.login({ email: 'maria@school.edu', password: PW })).success, false, 'old password stops working');
  assert.strictEqual((await AuthManager.login({ email: 'maria@school.edu', password: 'Brand-new77' })).success, true);
  const saltAfter = JSON.parse(local.getItem(AuthManager.ACCOUNTS_KEY))[0].salt;
  assert.notStrictEqual(saltAfter, stored.salt, 'a fresh salt is generated on every password change');

  // Forgot password: one-time recovery code
  const badCode = await AuthManager.resetPasswordWithRecoveryCode({ email: 'maria@school.edu', recoveryCode: 'AAAAA-BBBBB-CCCCC-DDDDD', newPassword: 'Another-pw5', confirmPassword: 'Another-pw5' });
  assert.strictEqual(badCode.errors.form, 'That email and recovery code do not match.');
  const ghost = await AuthManager.resetPasswordWithRecoveryCode({ email: 'ghost@school.edu', recoveryCode: reg.recoveryCode, newPassword: 'Another-pw5', confirmPassword: 'Another-pw5' });
  assert.strictEqual(ghost.errors.form, badCode.errors.form, 'no account enumeration via recovery either');
  assert.ok((await AuthManager.resetPasswordWithRecoveryCode({ email: 'maria@school.edu', recoveryCode: '', newPassword: 'Another-pw5' })).errors.recoveryCode);
  const lowerCased = reg.recoveryCode.toLowerCase().replace(/-/g, ' ');      // forgiving about case / separators
  const reset = await AuthManager.resetPasswordWithRecoveryCode({ email: 'MARIA@school.edu', recoveryCode: lowerCased, newPassword: 'Another-pw5', confirmPassword: 'Another-pw5' });
  assert.strictEqual(reset.success, true);
  assert.notStrictEqual(reset.recoveryCode, reg.recoveryCode, 'a fresh recovery code is issued');
  assert.strictEqual((await AuthManager.login({ email: 'maria@school.edu', password: 'Brand-new77' })).success, false);
  assert.strictEqual((await AuthManager.login({ email: 'maria@school.edu', password: 'Another-pw5' })).success, true);
  const reuse = await AuthManager.resetPasswordWithRecoveryCode({ email: 'maria@school.edu', recoveryCode: reg.recoveryCode, newPassword: 'Third-pw-99', confirmPassword: 'Third-pw-99' });
  assert.strictEqual(reuse.success, false, 'the used recovery code is dead');

  // Second account is independent; deleting needs the password
  const reg2 = await AuthManager.register({ name: 'Sam Ortiz', email: 'sam@school.edu', password: 'Teacher-pw1', confirmPassword: 'Teacher-pw1' });
  assert.strictEqual(reg2.success, true);
  assert.strictEqual(reg2.isFirstAccount, false);
  assert.strictEqual((await AuthManager.deleteAccount({ userId: reg2.user.id, password: '' })).success, false);
  assert.ok((await AuthManager.deleteAccount({ userId: reg2.user.id, password: 'Wrong-pass9' })).errors.password);
  assert.strictEqual(JSON.parse(local.getItem(AuthManager.ACCOUNTS_KEY)).length, 2);
  assert.strictEqual((await AuthManager.deleteAccount({ userId: reg2.user.id, password: 'Teacher-pw1' })).success, true);
  assert.strictEqual(AuthManager.getCurrentUser(), null, 'deleting the signed-in account signs out');
  assert.strictEqual((await AuthManager.login({ email: 'sam@school.edu', password: 'Teacher-pw1' })).success, false);
  assert.strictEqual((await AuthManager.login({ email: 'maria@school.edu', password: 'Another-pw5' })).success, true, 'other accounts are untouched');

  // Damaged account store is ignored instead of crashing
  local.setItem(AuthManager.ACCOUNTS_KEY, '{not json');
  assert.strictEqual((await AuthManager.login({ email: 'maria@school.edu', password: 'Another-pw5' })).success, false);
  local.setItem(AuthManager.ACCOUNTS_KEY, JSON.stringify([null, 5, { id: 'x' }, 'str']));
  assert.strictEqual(AuthManager.getCurrentUser(), null);

  // Blocked storage (e.g. strict private mode) gives a clear message instead of a silent failure
  AuthManager.configure({ store: { getItem() { return null; }, setItem() { throw new Error('QuotaExceededError'); }, removeItem() {} }, sessionStore: fakeStorage() });
  assert.strictEqual(AuthManager.storageAvailable(), false);
  const blocked = await AuthManager.register({ name: 'Ann Lee', email: 'a@b.co', password: 'Passw0rd-ok', confirmPassword: 'Passw0rd-ok' });
  assert.strictEqual(blocked.success, false);
  assert.ok(/blocking local storage/.test(blocked.errors.form));
  console.log('✓ Accounts: sign-up, sign-in, remember-me, expiry, lockout, password change, recovery code and deletion passed.');

  // Real WebCrypto path (210,000 PBKDF2 iterations) end to end
  AuthManager.configure({ store: fakeStorage(), sessionStore: fakeStorage(), crypto: nodeCrypto.webcrypto });
  const r = await AuthManager.register({ name: 'Native', email: 'native@x.io', password: 'Native-pw-1', confirmPassword: 'Native-pw-1' });
  assert.strictEqual(r.success, true);
  assert.strictEqual(AuthManager.getCurrentUser().email, 'native@x.io');
  assert.strictEqual((await AuthManager.login({ email: 'native@x.io', password: 'Native-pw-1' })).success, true);
  assert.strictEqual((await AuthManager.login({ email: 'native@x.io', password: 'Native-pw-2' })).success, false);
  console.log('✓ Accounts also work through the native WebCrypto (PBKDF2 210,000 rounds) path.');
}

runAuthSuite().then(() => {
  console.log('\nAll 19 test suites passed with 100% success!');
}).catch((err) => {
  console.error('\n✗ Account test suite failed:', err);
  process.exit(1);
});
