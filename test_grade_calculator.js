/**
 * Comprehensive Unit Test Runner for GradeCalculator, FormValidator & StorageManager
 */

const assert = require('assert');
const GradeCalculator = require('./js/calculator.js');
const FormValidator = require('./js/validator.js');
const StorageManager = require('./js/storage.js');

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

console.log('\nAll 6 test suites passed with 100% success!');
