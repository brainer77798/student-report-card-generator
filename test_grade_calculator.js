/**
 * Unit tests for the grading engine, CSV validation, storage isolation and report-card helpers (accounts: test_cloud_auth.js)
 */

const assert = require('assert');
const GradeCalculator = require('./js/calculator.js');
const FormValidator = require('./js/validator.js');
const StorageManager = require('./js/storage.js');
const QRCodeGenerator = require('./js/qrcode.js');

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

  // Test 18: workspace isolation (collision-free keys, owner check)
  const collidingEmails = ['john.doe@school.edu', 'john_doe@school.edu', 'john-doe@school.edu', 'JOHN.DOE@school.edu'];
  const keys = collidingEmails.map(e => StorageManager.getUserSandboxKey(e));
  assert.strictEqual(new Set(keys.slice(0, 3)).size, 3, 'addresses that only differ by . _ - get different keys');
  assert.strictEqual(keys[0], keys[3], 'e-mail case does not matter');
  assert.strictEqual(StorageManager.getUserSandboxKey(null), 'gradeapp_sandbox_guest');
  const dot = { id: 'u1', email: 'john.doe@school.edu', name: 'John Dot', role: 'faculty' };
  const underscore = { id: 'u2', email: 'john_doe@school.edu', name: 'John Under', role: 'faculty' };
  const dotBox = StorageManager.loadUserDataForAccount(dot);
  dotBox.classData.name = 'Dot private class';
  assert.strictEqual(StorageManager.saveUserDataForAccount(dot, dotBox), true);
  const underBox = StorageManager.loadUserDataForAccount(underscore);
  assert.notStrictEqual(underBox.classData.name, 'Dot private class', 'a look-alike address must not read another account');
  assert.strictEqual(underBox.email, 'john_doe@school.edu');
  assert.strictEqual(StorageManager.loadUserDataForAccount(dot).classData.name, 'Dot private class');
  console.log('✓ Workspace isolation: look-alike e-mail addresses no longer share data.');

  // Test 19: rounding is half-up (2.675 -> 2.68), never half-to-even on the binary value
  assert.strictEqual(GradeCalculator.roundHalfUp(2.675, 2), 2.68);
  assert.strictEqual(GradeCalculator.roundHalfUp(71.625, 2), 71.63);
  assert.strictEqual(GradeCalculator.roundHalfUp(1.005, 2), 1.01);
  assert.strictEqual(GradeCalculator.roundHalfUp(0.5, 0), 1);
  assert.strictEqual(GradeCalculator.roundHalfUp(66.555, 1), 66.6);
  const rounded = GradeCalculator.evaluateSubject(2.675, 100, 1);
  assert.strictEqual(rounded.obtained, 2.68);
  console.log('✓ Half-up rounding passed.');

  // Test 20: report with no subjects / hostile numbers never fakes a grade
  const nobody = GradeCalculator.generateReportCard({ name: 'Nobody', rollNo: 'N-1' }, []);
  assert.strictEqual(nobody.summary.status, 'NO SUBJECTS');
  assert.strictEqual(nobody.summary.isPassed, false);
  const zeroMax = GradeCalculator.generateReportCard({ name: 'Zed', rollNo: 'Z-1' }, [{ id: 1, name: 'Void', obtained: 50, max: 0, credits: 1 }]);
  assert.strictEqual(zeroMax.subjects[0].percentage, 0, 'a maximum of 0 is not silently turned into "out of 100"');
  assert.strictEqual(zeroMax.subjects[0].isPassed, false);
  const blankName = GradeCalculator.generateReportCard({ name: 'Blank', rollNo: 'B-1' }, [{ id: 1, name: '   ', obtained: 80, max: 100, credits: 1 }]);
  assert.strictEqual(blankName.subjects[0].name, 'Subject 1');
  const overMax = GradeCalculator.generateReportCard({ name: 'Over', rollNo: 'O-1' }, [{ id: 1, name: 'Maths', obtained: 150, max: 100, credits: 1 }]);
  assert.strictEqual(overMax.subjects[0].percentage, 100, 'marks above the maximum are capped, not rewarded');
  const notEntered = GradeCalculator.generateReportCard({ name: 'Later', rollNo: 'L-1', attendance: null }, [{ id: 1, name: 'Maths', obtained: '', max: 100, credits: 1 }]);
  assert.strictEqual(notEntered.student.attendance, null);
  console.log('✓ Empty and hostile input handling passed.');

  // Test 21: tamper-evident verification code (SHA-256 of identity + marks)
  const baseStudent = { name: 'Alex Chen', rollNo: '2026-101' };
  const baseSubjects = [
    { id: 1, name: 'Mathematics', obtained: 88, max: 100, credits: 4 },
    { id: 2, name: 'Physics', obtained: 72.5, max: 100, credits: 3 }
  ];
  const codeA = GradeCalculator.generateReportCard(baseStudent, baseSubjects).verificationCode;
  const codeB = GradeCalculator.generateReportCard({ ...baseStudent }, baseSubjects.map(x => ({ ...x }))).verificationCode;
  assert.match(codeA, /^REP-[0-9A-F]{4}-[0-9A-F]{4}-[0-9A-F]{4}$/);
  assert.strictEqual(codeA, codeB, 'same record, same code (no clock or year in it)');
  assert.strictEqual(GradeCalculator.generateReportCard({ ...baseStudent, name: '  ALEX CHEN ' }, baseSubjects).verificationCode, codeA, 'case and padding do not matter');
  const bumped = baseSubjects.map(x => ({ ...x }));
  bumped[1].obtained = 73;
  assert.notStrictEqual(GradeCalculator.generateReportCard(baseStudent, bumped).verificationCode, codeA, 'changing one mark changes the code');
  assert.notStrictEqual(GradeCalculator.generateReportCard({ ...baseStudent, rollNo: '2026-102' }, baseSubjects).verificationCode, codeA, 'changing the roll number changes the code');
  assert.notStrictEqual(GradeCalculator.generateReportCard(baseStudent, baseSubjects, { systemKey: 'us' }).verificationCode, codeA, 'the grading scale is part of the code');
  console.log('✓ Verification code is deterministic and tamper-evident.');

  // Test 22: the QR code is a real, structurally valid ISO 18004 symbol
  const qr = QRCodeGenerator.encode('REP-ABCD-1234-5678 | Alex Chen', 'M');
  assert.ok(qr.size >= 21 && (qr.size - 17) % 4 === 0, 'size = 17 + 4 * version');
  assert.ok(qr.modules[0][0] && qr.modules[0][6] && qr.modules[6][0] && qr.modules[6][6], 'top-left finder corners are dark');
  assert.ok(!qr.modules[1][1] && qr.modules[2][2], 'finder pattern ring/center layout');
  const timing = qr.modules[6].slice(8, qr.size - 8).every((dark, i) => dark === ((i + 8) % 2 === 0));
  assert.ok(timing, 'the horizontal timing pattern alternates');
  const svg = QRCodeGenerator.generateQRCodeSVG('https://example.com/verify?code=REP-ABCD-1234-5678', 120, '#111', '#fff', 'M');
  assert.ok(svg.startsWith('<svg') && svg.includes('</svg>'));
  assert.deepStrictEqual(QRCodeGenerator.encode('same text', 'M').modules, QRCodeGenerator.encode('same text', 'M').modules, 'encoding is deterministic');
  assert.notDeepStrictEqual(QRCodeGenerator.encode('one', 'M').modules, QRCodeGenerator.encode('two', 'M').modules);
  console.log('✓ QR encoder passed structural checks.');

  // Test 23: ranking ties, pending students and histogram order
  const ranked = GradeCalculator.computeCohortAnalytics([
    { summary: { overallPercentage: 90, overallGrade: 'A', isPassed: true, status: 'PASSED' }, student: { name: 'A' } },
    { summary: { overallPercentage: 80, overallGrade: 'B', isPassed: true, status: 'PASSED' }, student: { name: 'B' } },
    { summary: { overallPercentage: 80, overallGrade: 'B', isPassed: true, status: 'PASSED' }, student: { name: 'C' } },
    { summary: { overallPercentage: 50, overallGrade: 'C', isPassed: true, status: 'PASSED' }, student: { name: 'D' } },
    { summary: { overallPercentage: 0, overallGrade: 'F', isPassed: false, status: 'NO SUBJECTS' }, student: { name: 'E' } }
  ], 'us');
  assert.deepStrictEqual(ranked.rankedStudents.map(r => r.summary.classRank), [1, 2, 2, 4, null], 'competition ranking: 1, 2, 2, 4, pending unranked');
  assert.strictEqual(ranked.rankedStudents[4].summary.percentile, null);
  assert.strictEqual(ranked.gradedCount, 4);
  assert.strictEqual(ranked.studentCount, 5);
  assert.strictEqual(ranked.classAverage, 75, 'the pending student does not drag the average to 60');
  assert.strictEqual(ranked.lowestScore, 50);
  assert.strictEqual(ranked.rankedStudents[0].summary.percentile, 100);
  assert.strictEqual(ranked.rankedStudents[3].summary.percentile, 25);
  assert.deepStrictEqual(ranked.gradeOrder, GradeCalculator.getGradeOrder('us'), 'histogram uses the active scale, not A-F');
  console.log('✓ Ranking ties, pending students and scale-aware histogram passed.');

  // Test 24: JSON backup restore is sanitised
  const goodBackup = JSON.stringify({
    name: 'Restored 10-B', gradingSystem: 'cbse', passingPercentage: 33, reportCardTemplate: 'stem',
    teacherSignature: 'data:image/png;base64,' + 'A'.repeat(40),
    principalSignature: 'javascript:alert(1)',
    students: [{
      name: '  Priya  ', rollNo: 'R-9', attendance: { present: 90, total: 100 },
      subjects: [
        { id: 4, name: 'Maths', obtained: 91, max: 100, credits: 4 },
        { id: 4, name: 'Science', obtained: 500, max: 100, credits: 'x' },
        { name: 'Blank marks', obtained: '', max: 50 }
      ]
    }, 'not a student', null]
  });
  const restored = StorageManager.importClassFromJSON('﻿' + goodBackup);
  assert.strictEqual(restored.success, true);
  assert.strictEqual(restored.count, 1, 'junk entries are skipped');
  const rc = restored.classData;
  assert.strictEqual(rc.gradingSystem, 'cbse');
  assert.strictEqual(rc.passingPercentage, 33);
  assert.ok(rc.teacherSignature && !rc.principalSignature, 'only a real PNG data URL survives as a signature');
  assert.strictEqual(rc.students[0].name, 'Priya');
  assert.strictEqual(rc.students[0].attendance.percentage, 90);
  const subs = rc.students[0].subjects;
  assert.strictEqual(new Set(subs.map(x => x.id)).size, 3, 'duplicate subject ids are made unique');
  assert.strictEqual(subs[1].obtained, 100, 'marks above the maximum are capped');
  assert.strictEqual(subs[1].credits, 1);
  assert.strictEqual(subs[2].obtained, '', 'a blank mark stays "not entered"');
  assert.strictEqual(StorageManager.importClassFromJSON('{oops').success, false);
  assert.strictEqual(StorageManager.importClassFromJSON('{"students": []}').success, false);
  assert.strictEqual(StorageManager.importClassFromJSON('[1,2]').success, false);
  assert.strictEqual(StorageManager.isValidSignature('data:image/png;base64,' + 'B'.repeat(30)), true);
  assert.strictEqual(StorageManager.isValidSignature('data:text/html;base64,AAAA'), false);
  assert.strictEqual(StorageManager.isValidSignature(42), false);
  const roundTrip = StorageManager.importClassFromJSON(JSON.stringify(rc));
  assert.strictEqual(roundTrip.success, true);
  assert.deepStrictEqual(roundTrip.classData.students[0].subjects, rc.students[0].subjects, 'restoring a restored backup changes nothing');
  console.log('✓ JSON backup restore and signature sanitising passed.');

  console.log('\nAll 15 grading, storage and report suites passed with 100% success!');
})();
