/**
 * Student Grade & Report Card Generator
 * Advanced Real-World Calculation & Analytics Engine (calculator.js)
 * 
 * Supports:
 * - Multiple international grading systems (US 4.0 GPA, CBSE 10-point CGPA, UK Honours, Percentage)
 * - Weighted GPAs & Subject Credit Hours
 * - Enhanced Challenge Feature: Strongest/Weakest deep diagnostics & deviation from mean
 * - Class / Cohort Analytics: Class Average, Median, Pass Rate, Distribution & Class Rankings
 * - Automated Context-Aware Teacher Remarks Generator
 */

const GradeCalculator = (() => {
  // SHA-256 for the tamper-evident verification code (js/sha256.js in the browser, require() in Node)
  const Hasher = (typeof Sha256 !== 'undefined')
    ? Sha256
    : (typeof require === 'function' ? require('./sha256.js') : null);

  /**
   * Round half-up to `digits` decimals (2.675 -> 2.68). Number.prototype.toFixed rounds the binary
   * value (2.675 is stored as 2.67499999...), which showed one cent too little in GPAs and averages.
   * app_backend.round_half_up uses the very same formula so both engines always agree.
   */
  function roundHalfUp(value, digits = 2) {
    const factor = Math.pow(10, digits);
    return Math.floor(value * factor + 0.5 + 1e-9) / factor;
  }

  /** Number as text for the verification code: 2 decimals, trailing zeros dropped (88, 72.5, 66.55). */
  function canonicalNumber(value) {
    return roundHalfUp(Number(value) || 0, 2).toFixed(2).replace(/\.?0+$/, '');
  }

  // 1. Grading Scale Systems
  const GRADING_SYSTEMS = {
    us: {
      name: 'US Standard (4.0 GPA Scale)',
      tiers: [
        { min: 93, grade: 'A',  gpa: 4.0, label: 'Outstanding' },
        { min: 90, grade: 'A-', gpa: 3.7, label: 'Excellent' },
        { min: 87, grade: 'B+', gpa: 3.3, label: 'Very Good' },
        { min: 83, grade: 'B',  gpa: 3.0, label: 'Good' },
        { min: 80, grade: 'B-', gpa: 2.7, label: 'Above Average' },
        { min: 77, grade: 'C+', gpa: 2.3, label: 'Average' },
        { min: 73, grade: 'C',  gpa: 2.0, label: 'Satisfactory' },
        { min: 70, grade: 'C-', gpa: 1.7, label: 'Minimal Pass' },
        { min: 65, grade: 'D+', gpa: 1.3, label: 'Marginal Pass' },
        { min: 60, grade: 'D',  gpa: 1.0, label: 'Near Fail' },
        { min: 0,  grade: 'F',  gpa: 0.0, label: 'Failing' }
      ]
    },
    cbse: {
      name: 'CBSE / 10-Point CGPA Scale',
      tiers: [
        { min: 91, grade: 'A1', gpa: 10.0, label: 'Top Tier' },
        { min: 81, grade: 'A2', gpa: 9.0,  label: 'Excellent' },
        { min: 71, grade: 'B1', gpa: 8.0,  label: 'Very Good' },
        { min: 61, grade: 'B2', gpa: 7.0,  label: 'Good' },
        { min: 51, grade: 'C1', gpa: 6.0,  label: 'Average' },
        { min: 41, grade: 'C2', gpa: 5.0,  label: 'Pass' },
        { min: 33, grade: 'D',  gpa: 4.0,  label: 'Marginal Pass' },
        { min: 0,  grade: 'E',  gpa: 0.0,  label: 'Essential Repeat' }
      ]
    },
    uk: {
      name: 'UK Honours Classification',
      tiers: [
        { min: 70, grade: '1st', gpa: 4.0, label: 'First Class Honours' },
        { min: 60, grade: '2:1', gpa: 3.3, label: 'Upper Second Class' },
        { min: 50, grade: '2:2', gpa: 2.7, label: 'Lower Second Class' },
        { min: 40, grade: '3rd', gpa: 2.0, label: 'Third Class' },
        { min: 0,  grade: 'Fail', gpa: 0.0, label: 'Fail' }
      ]
    },
    standard: {
      name: 'Academic 7-Tier Standard',
      tiers: [
        { min: 90, grade: 'A+', gpa: 4.0, label: 'Outstanding' },
        { min: 80, grade: 'A',  gpa: 3.7, label: 'Excellent' },
        { min: 70, grade: 'B',  gpa: 3.0, label: 'Very Good' },
        { min: 60, grade: 'C',  gpa: 2.0, label: 'Good' },
        { min: 50, grade: 'D',  gpa: 1.0, label: 'Pass' },
        { min: 40, grade: 'E',  gpa: 0.7, label: 'Marginal' },
        { min: 0,  grade: 'F',  gpa: 0.0, label: 'Fail' }
      ]
    }
  };

  const DEFAULT_PASSING_PERCENTAGE = 40.0;

  /**
   * Determine grade info based on selected scale
   */
  function getGradeInfo(percentage, systemKey = 'standard') {
    const scale = GRADING_SYSTEMS[systemKey] || GRADING_SYSTEMS.standard;
    const clamped = Math.max(0, Math.min(100, Number(percentage) || 0));

    for (const tier of scale.tiers) {
      if (clamped >= tier.min) {
        return { ...tier, scaleName: scale.name };
      }
    }
    return { ...scale.tiers[scale.tiers.length - 1], scaleName: scale.name };
  }

  /**
   * Find next grade target and deficit for improvement
   */
  function getNextGradeTarget(percentage, systemKey = 'standard') {
    const scale = GRADING_SYSTEMS[systemKey] || GRADING_SYSTEMS.standard;
    const clamped = Math.max(0, Math.min(100, Number(percentage) || 0));

    // Find the next tier above current score
    const higherTiers = scale.tiers.filter(t => t.min > clamped).sort((a, b) => a.min - b.min);
    if (higherTiers.length === 0) {
      return { hasTarget: false, message: 'Currently at peak grade tier.' };
    }
    const nextTier = higherTiers[0];
    const deficit = roundHalfUp(nextTier.min - clamped, 2);
    return {
      hasTarget: true,
      nextGrade: nextTier.grade,
      targetMin: nextTier.min,
      deficit,
      message: `Needs +${deficit}% more to reach Grade ${nextTier.grade} (${nextTier.label}).`
    };
  }

  /**
   * Evaluate single subject with optional weighting / credits
   */
  function evaluateSubject(marksObtained, maxMarks = 100, credits = 1.0, passThresholdPct = DEFAULT_PASSING_PERCENTAGE, systemKey = 'standard') {
    // A blank / unreadable maximum falls back to 100, but an explicit 0 (or negative) stays invalid:
    // that subject scores 0% and cannot pass instead of silently becoming "out of 100".
    const parsedMax = parseFloat(maxMarks);
    const max = Number.isFinite(parsedMax) ? parsedMax : 100;
    const parsedObtained = parseFloat(marksObtained);
    const rawObtained = Number.isFinite(parsedObtained) ? parsedObtained : 0;
    const obtained = max > 0 ? Math.min(Math.max(0, rawObtained), max) : 0;
    const parsedCredits = parseFloat(credits);
    const creditWeight = Math.max(0.1, Number.isFinite(parsedCredits) ? parsedCredits : 1.0);
    const percentage = max > 0 ? roundHalfUp((obtained / max) * 100, 2) : 0;
    const gradeInfo = getGradeInfo(percentage, systemKey);
    const isPassed = max > 0 && percentage >= passThresholdPct;
    const nextTarget = getNextGradeTarget(percentage, systemKey);

    return {
      obtained: roundHalfUp(obtained, 2),
      max: roundHalfUp(max, 2),
      credits: creditWeight,
      percentage,
      grade: gradeInfo.grade,
      gpa: gradeInfo.gpa,
      label: gradeInfo.label,
      isPassed,
      nextTarget
    };
  }

  /**
   * Challenge Feature:
   * Identifies student's strongest and weakest subjects with deep diagnostic analysis,
   * deviation from student's mean, and personalized action plans.
   */
  function identifyStrongestAndWeakest(evaluatedSubjects, overallPercentage = 0, systemKey = 'standard') {
    if (!evaluatedSubjects || evaluatedSubjects.length === 0) {
      return {
        strongest: [],
        weakest: [],
        isUniform: false,
        summary: 'No subject scores provided.',
        highestPercentage: 0,
        lowestPercentage: 0,
        spread: 0,
        subjectsWithDeviation: [],
        recommendations: {
          strengthTip: 'Add subjects and marks to unlock strength insights.',
          weaknessTip: 'Add subjects and marks to unlock improvement insights.',
          actionPlan: 'Enter at least two subjects to compare relative performance.'
        }
      };
    }

    // Attach personal mean deviation to all subjects
    const withDeviation = evaluatedSubjects.map(s => ({
      ...s,
      deviation: roundHalfUp(s.percentage - overallPercentage, 2)
    }));

    if (withDeviation.length === 1) {
      const single = withDeviation[0];
      return {
        strongest: [single],
        weakest: [single],
        isUniform: true,
        summary: `Single subject evaluated: ${single.name} (${single.percentage}%).`,
        highestPercentage: single.percentage,
        lowestPercentage: single.percentage,
        spread: 0,
        subjectsWithDeviation: withDeviation,
        recommendations: {
          strengthTip: `Only ${single.name} is evaluated so far (${single.percentage}%). Add more subjects to compare relative strengths.`,
          weaknessTip: 'Add additional subjects to identify a relative weakest area.',
          actionPlan: 'Enter at least two subjects to unlock a personalised recovery plan.'
        }
      };
    }

    let maxPct = -Infinity;
    let minPct = Infinity;

    for (const sub of withDeviation) {
      if (sub.percentage > maxPct) maxPct = sub.percentage;
      if (sub.percentage < minPct) minPct = sub.percentage;
    }

    const isUniform = Math.abs(maxPct - minPct) < 0.001;
    const strongest = withDeviation.filter(s => Math.abs(s.percentage - maxPct) < 0.001);
    const weakest = withDeviation.filter(s => Math.abs(s.percentage - minPct) < 0.001);

    // Enhanced Action Plans & Career / Academic Pathways
    const recommendations = generateDiagnosticRecommendations(strongest, weakest, isUniform, systemKey);

    return {
      strongest,
      weakest,
      highestPercentage: maxPct,
      lowestPercentage: minPct,
      isUniform,
      spread: roundHalfUp(maxPct - minPct, 2),
      subjectsWithDeviation: withDeviation,
      recommendations
    };
  }

  /**
   * Diagnostic study recommendations
   */
  function generateDiagnosticRecommendations(strongest, weakest, isUniform, systemKey) {
    if (isUniform) {
      return {
        strengthTip: 'Exemplary consistency! Your performance is uniform across all curricula domains.',
        weaknessTip: 'Raise your overall academic ceiling through advanced elective research and project-based challenges.',
        actionPlan: 'Maintain current study rhythm with weekly self-assessments.'
      };
    }

    const strongNames = strongest.map(s => s.name).join(', ');
    const weakNames = weakest.map(s => s.name).join(', ');
    const weakSubject = weakest[0];
    const targetMsg = weakSubject.nextTarget.hasTarget 
      ? weakSubject.nextTarget.message 
      : 'Focus on mastering core fundamentals.';

    return {
      strengthTip: `Pinnacle mastery in ${strongNames}! Demonstrates natural flair and solid conceptual foundation. Excellent candidate for honors programs or peer tutoring.`,
      weaknessTip: `Priority growth area is ${weakNames} (${weakSubject.percentage}%). ${targetMsg}`,
      actionPlan: `Structured Recovery Plan for ${weakNames}: Allocate 30 mins daily of deliberate practice, redo incorrect assignment problems, and schedule a bi-weekly check-in with the teacher.`
    };
  }

  /**
   * Generates dynamic teacher evaluative comments based on performance tier and tone
   */
  function generateTeacherRemarks(overallPercentage, failedCount, strongestSub, weakestSub, tone = 'balanced') {
    if (failedCount > 1) {
      return 'Academic performance requires urgent intervention. Consistent attendance, structured remedial classes, and active parent-teacher collaboration are vital for progress.';
    }
    if (failedCount === 1) {
      return `Good overall effort, but supplemental attention is required in ${weakestSub} to satisfy all advancement criteria. Revision of basic fundamentals is recommended.`;
    }
    if (tone === 'rigorous') {
      return `Cumulative average stands at ${Number(overallPercentage).toFixed(2)}%. Rigorous analytical drilling in ${weakestSub} is expected before next term.`;
    }

    if (overallPercentage >= 90) {
      if (tone === 'encouraging') {
        return `A truly stellar academic performance! Your outstanding dedication, creative thinking, and brilliant flair in ${strongestSub} set an inspiring benchmark for the class.`;
      }
      return `Outstanding academic record. Demonstrates mastery across all evaluated competencies. Highly commended for intellectual curiosity and leadership.`;
    }
    if (tone === 'encouraging') {
      return `Demonstrates inspiring momentum especially in ${strongestSub}. Focused dedication will unlock even higher milestones!`;
    }
    if (overallPercentage >= 80) {
      return `Commendable academic standing with impressive depth in ${strongestSub}. Continued focus on ${weakestSub} will position the student for top honors.`;
    } else if (overallPercentage >= 70) {
      return `Solid and steady progress throughout the term. Demonstrates good conceptual clarity. With disciplined revision in ${weakestSub}, higher tiers are well within reach.`;
    } else if (overallPercentage >= 60) {
      return `Satisfactory performance. The student has shown capability, but greater consistency and homework completion will elevate results significantly.`;
    } else if (overallPercentage >= 50) {
      return `Meets standard passing benchmark. A structured study timetable and active participation in class discussions are recommended for the coming term.`;
    }
    return `Passing marginally. Immediate remedial tutoring and focused practice in core areas are strongly urged before subsequent evaluations.`;
  }

  /**
   * Tamper-evident verification code: a SHA-256 fingerprint of the student's identity, the grading
   * scale and every subject's marks. The same record always gives the same code (no year / clock in it),
   * and changing any mark, name or roll number changes it. app_backend.compute_verification_code builds
   * the identical canonical string, so web app and Streamlit edition print the same code.
   */
  function computeVerificationCode(studentInfo, evaluatedSubjects, overallPercentage, systemKey) {
    const canonical = [
      String((studentInfo && studentInfo.rollNo) || '').trim(),
      String((studentInfo && studentInfo.name) || '').trim().toLowerCase(),
      systemKey || 'standard',
      canonicalNumber(overallPercentage),
      (evaluatedSubjects || []).map(s =>
        `${String(s.name).trim().toLowerCase()}=${canonicalNumber(s.obtained)}/${canonicalNumber(s.max)}x${canonicalNumber(s.credits)}`
      ).join(';')
    ].join('|');
    const digest = Hasher ? Hasher.hex(canonical).toUpperCase() : '000000000000';
    return `REP-${digest.slice(0, 4)}-${digest.slice(4, 8)}-${digest.slice(8, 12)}`;
  }

  /**
   * Complete individual student report card generation
   */
  function generateReportCard(studentInfo, rawSubjects, options = {}) {
    const systemKey = options.systemKey || 'standard';
    const passThresholdPct = options.passingPercentage || DEFAULT_PASSING_PERCENTAGE;
    const tone = options.remarksTone || 'balanced';

    let totalObtained = 0;
    let totalMax = 0;
    let totalWeightedPoints = 0;
    let totalCredits = 0;
    let failedSubjectsCount = 0;

    const evaluatedSubjects = (rawSubjects || []).map((sub, index) => {
      const evalData = evaluateSubject(
        sub.obtained,
        sub.max,
        sub.credits,
        passThresholdPct,
        systemKey
      );

      totalObtained += evalData.obtained;
      totalMax += evalData.max;
      totalWeightedPoints += evalData.gpa * evalData.credits;
      totalCredits += evalData.credits;

      if (!evalData.isPassed) failedSubjectsCount++;

      return {
        id: sub.id || index + 1,
        name: (sub.name && String(sub.name).trim()) || `Subject ${index + 1}`,
        ...evalData
      };
    });

    const overallPercentage = totalMax > 0
      ? roundHalfUp((totalObtained / totalMax) * 100, 2)
      : 0;

    const overallGradeInfo = getGradeInfo(overallPercentage, systemKey);
    const weightedGpa = totalCredits > 0
      ? roundHalfUp(totalWeightedPoints / totalCredits, 2)
      : 0.0;

    // Determination of Pass/Fail/Distinction
    let status = 'PASSED';
    let statusClass = 'status-passed';
    let statusBadge = 'Passed';

    if (evaluatedSubjects.length === 0) {
      // Nothing entered yet: not a failure, just not gradable (same wording as the Streamlit edition)
      status = 'NO SUBJECTS';
      statusClass = 'status-warning';
      statusBadge = 'No subjects';
    } else if (overallPercentage >= 75 && failedSubjectsCount === 0) {
      status = 'PASSED WITH DISTINCTION';
      statusClass = 'status-distinction';
      statusBadge = 'Distinction';
    } else if (failedSubjectsCount > 0) {
      if (failedSubjectsCount === 1) {
        status = 'COMPARTMENT / CONDITIONAL PASS';
        statusClass = 'status-warning';
        statusBadge = 'Needs Improvement (1 Subject)';
      } else {
        status = 'FAILED';
        statusClass = 'status-failed';
        statusBadge = `Failed (${failedSubjectsCount} Subjects)`;
      }
    } else if (overallPercentage < passThresholdPct) {
      status = 'FAILED';
      statusClass = 'status-failed';
      statusBadge = 'Failed (Low Overall %)';
    }

    // Challenge feature evaluation
    const insights = identifyStrongestAndWeakest(evaluatedSubjects, overallPercentage, systemKey);
    const strongestName = insights.strongest.map(s => s.name).join(', ') || 'N/A';
    const weakestName = insights.weakest.map(s => s.name).join(', ') || 'N/A';

    const teacherRemarks = evaluatedSubjects.length === 0
      ? 'Add subjects and marks to generate evaluative remarks.'
      : generateTeacherRemarks(overallPercentage, failedSubjectsCount, strongestName, weakestName, tone);

    // Deterministic, tamper-evident verification code (SHA-256 of identity + marks)
    const verificationCode = computeVerificationCode(studentInfo || {}, evaluatedSubjects, overallPercentage, systemKey);

    return {
      student: {
        id: studentInfo.id || 'std_' + Date.now(),
        name: studentInfo.name?.trim() || 'Student Name',
        rollNo: studentInfo.rollNo?.trim() || 'N/A',
        className: studentInfo.className?.trim() || 'General',
        term: studentInfo.term?.trim() || 'Annual Term 2026',
        schoolName: studentInfo.schoolName?.trim() || 'Apex International Academy',
        date: studentInfo.date || new Date().toLocaleDateString(undefined, { year: 'numeric', month: 'long', day: 'numeric' }),
        attendance: studentInfo.attendance || null,
        behavior: studentInfo.behavior || { conduct: 'A', effort: 'A', teamwork: 'B+' }
      },
      subjects: evaluatedSubjects,
      summary: {
        totalObtained: roundHalfUp(totalObtained, 2),
        totalMax: roundHalfUp(totalMax, 2),
        totalCredits: roundHalfUp(totalCredits, 1),
        overallPercentage,
        overallGrade: overallGradeInfo.grade,
        overallLabel: overallGradeInfo.label,
        overallRemarks: teacherRemarks,
        weightedGpa,
        status,
        statusBadge,
        statusClass,
        isPassed: evaluatedSubjects.length > 0 && failedSubjectsCount === 0 && overallPercentage >= passThresholdPct,
        failedSubjectsCount,
        subjectCount: evaluatedSubjects.length,
        systemKey,
        gradingSystemName: overallGradeInfo.scaleName
      },
      insights,
      verificationCode,
      generatedAt: new Date().toISOString()
    };
  }

  /** Grades of a scale from best to worst, e.g. ['A+','A','B','C','D','E','F'] or ['1st','2:1','2:2','3rd','Fail']. */
  function getGradeOrder(systemKey = 'standard') {
    const scale = GRADING_SYSTEMS[systemKey] || GRADING_SYSTEMS.standard;
    return scale.tiers.map(t => t.grade);
  }

  /**
   * CLASSROOM / COHORT ANALYTICS
   * Computes aggregated statistical metrics across a list of student records.
   *  - Students with no subjects yet (status NO SUBJECTS) are listed but not graded: they do not
   *    drag the average down, count as failures or take a rank.
   *  - Ties share a rank (competition ranking: 1, 2, 2, 4) and percentile = share of the graded class
   *    scoring at or below the student.
   *  - gradeDistribution has an entry for every grade of the active scale (zero-filled).
   */
  function computeCohortAnalytics(studentReports, systemKey = 'standard') {
    const gradeOrder = getGradeOrder(systemKey);
    const zeroDistribution = () => gradeOrder.reduce((acc, g) => { acc[g] = 0; return acc; }, {});

    if (!studentReports || studentReports.length === 0) {
      return {
        studentCount: 0,
        gradedCount: 0,
        classAverage: 0,
        classMedian: 0,
        passRate: 0,
        highestScore: 0,
        lowestScore: 0,
        distinctionCount: 0,
        gradeOrder,
        gradeDistribution: zeroDistribution(),
        topPerformers: [],
        rankedStudents: []
      };
    }

    const graded = studentReports.filter(r => r.summary.status !== 'NO SUBJECTS');
    const pending = studentReports.filter(r => r.summary.status === 'NO SUBJECTS');
    const gradeDistribution = zeroDistribution();

    // Best first; Array.prototype.sort is stable so equal scores keep roster order
    const sortedGraded = [...graded].sort((a, b) => b.summary.overallPercentage - a.summary.overallPercentage);
    sortedGraded.forEach((r) => {
      const pct = r.summary.overallPercentage;
      r.summary.classRank = 1 + sortedGraded.filter(o => o.summary.overallPercentage > pct).length;
      r.summary.totalInCohort = sortedGraded.length;
      r.summary.percentile = roundHalfUp((sortedGraded.filter(o => o.summary.overallPercentage <= pct).length / sortedGraded.length) * 100, 1);
      const g = r.summary.overallGrade;
      gradeDistribution[g] = (gradeDistribution[g] || 0) + 1;
    });
    pending.forEach((r) => {
      r.summary.classRank = null;
      r.summary.totalInCohort = sortedGraded.length;
      r.summary.percentile = null;
    });

    const percentages = sortedGraded.map(r => r.summary.overallPercentage).sort((a, b) => a - b);
    const n = percentages.length;
    const sum = percentages.reduce((acc, v) => acc + v, 0);
    const mid = Math.floor(n / 2);

    return {
      studentCount: studentReports.length,
      gradedCount: n,
      classAverage: n ? roundHalfUp(sum / n, 2) : 0,
      classMedian: n === 0 ? 0 : (n % 2 !== 0 ? percentages[mid] : roundHalfUp((percentages[mid - 1] + percentages[mid]) / 2, 2)),
      passRate: n ? roundHalfUp((graded.filter(r => r.summary.isPassed).length / n) * 100, 1) : 0,
      highestScore: n ? percentages[n - 1] : 0,
      lowestScore: n ? percentages[0] : 0,
      distinctionCount: graded.filter(r => r.summary.status.includes('DISTINCTION')).length,
      gradeOrder,
      gradeDistribution,
      topPerformers: sortedGraded.slice(0, 3),
      rankedStudents: [...sortedGraded, ...pending]
    };
  }

  return {
    GRADING_SYSTEMS,
    DEFAULT_PASSING_PERCENTAGE,
    getGradeInfo,
    getNextGradeTarget,
    getGradeOrder,
    roundHalfUp,
    evaluateSubject,
    identifyStrongestAndWeakest,
    generateTeacherRemarks,
    computeVerificationCode,
    generateReportCard,
    computeCohortAnalytics
  };
})();

if (typeof module !== 'undefined' && module.exports) {
  module.exports = GradeCalculator;
}
