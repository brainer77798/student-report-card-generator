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
  // SHA-256 is a browser global (js/sha256.js); under Node it has to be required.
  const Hasher = (typeof Sha256 !== 'undefined')
    ? Sha256
    : (typeof require === 'function' ? require('./sha256.js') : null);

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

  /** Round half-up to 2 decimals without binary-float surprises (2.675 -> 2.68, not 2.67). */
  function round2(x) {
    return Math.round((x + Number.EPSILON) * 100) / 100;
  }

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
    const deficit = round2(nextTier.min - clamped);
    return {
      hasTarget: true,
      nextGrade: nextTier.grade,
      targetMin: nextTier.min,
      deficit,
      message: `Needs +${deficit}% more to reach Grade ${nextTier.grade} (${nextTier.label}).`
    };
  }

  /**
   * Evaluate single subject with optional weighting / credits.
   * A max of 0 (or anything non-numeric) is never silently turned into 100:
   * the percentage is simply 0 so the zero-division guard really is a guard.
   */
  function evaluateSubject(marksObtained, maxMarks = 100, credits = 1.0, passThresholdPct = DEFAULT_PASSING_PERCENTAGE, systemKey = 'standard') {
    const obtained = Number.isFinite(parseFloat(marksObtained)) ? parseFloat(marksObtained) : 0;
    const parsedMax = parseFloat(maxMarks);
    const max = Number.isFinite(parsedMax) ? parsedMax : 100;
    const parsedCredits = parseFloat(credits);
    const creditWeight = Math.max(0.1, Number.isFinite(parsedCredits) && parsedCredits > 0 ? parsedCredits : 1.0);
    const percentage = max > 0 ? (obtained / max) * 100 : 0;
    const gradeInfo = getGradeInfo(percentage, systemKey);
    const isPassed = max > 0 && percentage >= passThresholdPct;
    const nextTarget = getNextGradeTarget(percentage, systemKey);

    return {
      obtained: round2(obtained),
      max: round2(max),
      credits: creditWeight,
      percentage: round2(percentage),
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
   * Always returns a `recommendations` object so callers never have to guard for it.
   */
  function identifyStrongestAndWeakest(evaluatedSubjects, overallPercentage = 0, systemKey = 'standard') {
    if (!evaluatedSubjects || evaluatedSubjects.length === 0) {
      return {
        strongest: [],
        weakest: [],
        isUniform: false,
        highestPercentage: 0,
        lowestPercentage: 0,
        spread: 0,
        subjectsWithDeviation: [],
        summary: 'No subject scores provided.',
        recommendations: {
          strengthTip: 'Enter marks to calculate strengths.',
          weaknessTip: 'Enter marks to calculate focus areas.',
          actionPlan: ''
        }
      };
    }

    // Attach personal mean deviation to all subjects
    const withDeviation = evaluatedSubjects.map(s => ({
      ...s,
      deviation: parseFloat((s.percentage - overallPercentage).toFixed(2))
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
          strengthTip: `Only one subject (${single.name}) has been evaluated, so there is nothing to compare it against yet.`,
          weaknessTip: 'Add more subjects to unlock strongest / weakest subject diagnostics.',
          actionPlan: 'Enter the remaining subjects for a complete picture.'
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
      spread: parseFloat((maxPct - minPct).toFixed(2)),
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
    const targetMsg = weakSubject.nextTarget && weakSubject.nextTarget.hasTarget
      ? weakSubject.nextTarget.message
      : 'Focus on mastering core fundamentals.';

    return {
      strengthTip: `Pinnacle mastery in ${strongNames}! Demonstrates natural flair and solid conceptual foundation. Excellent candidate for honors programs or peer tutoring.`,
      weaknessTip: `Priority growth area is ${weakNames} (${weakSubject.percentage}%). ${targetMsg}`,
      actionPlan: `Structured Recovery Plan for ${weakNames}: Allocate 30 mins daily of deliberate practice, redo incorrect assignment problems, and schedule a bi-weekly check-in with the teacher.`
    };
  }

  /**
   * Teacher remarks. Every tone ("balanced", "encouraging", "rigorous") now has its
   * own wording for every performance band (previously only one band reacted to the tone).
   */
  const REMARKS = {
    manyFailed: {
      balanced: () => 'Academic performance requires urgent intervention. Consistent attendance, structured remedial classes, and active parent-teacher collaboration are vital for progress.',
      encouraging: () => 'This term was a real challenge, but every setback is a starting point. With steady support, regular attendance and small daily goals, a strong recovery is entirely possible.',
      rigorous: () => 'Performance is below the required standard in multiple subjects. Mandatory remedial classes, a supervised study timetable and a parent-teacher review are required before the next assessment.'
    },
    oneFailed: {
      balanced: (s, w) => `Good overall effort, but supplemental attention is required in ${w} to satisfy all advancement criteria. Revision of basic fundamentals is recommended.`,
      encouraging: (s, w) => `You have shown real ability across most subjects. A little extra time on ${w} will turn this into a full pass - you can absolutely do it!`,
      rigorous: (s, w) => `The minimum standard was not met in ${w}. A re-assessment is required and the fundamentals of the subject must be revised systematically.`
    },
    band90: {
      balanced: () => 'Outstanding academic record. Demonstrates mastery across all evaluated competencies. Highly commended for intellectual curiosity and leadership.',
      encouraging: (s) => `A truly stellar academic performance! Your outstanding dedication, creative thinking, and brilliant flair in ${s} set an inspiring benchmark for the class.`,
      rigorous: (s) => `Exceptional results with mastery demonstrated across the curriculum, led by ${s}. Continue to seek out advanced, research-level challenges.`
    },
    band80: {
      balanced: (s, w) => `Commendable academic standing with impressive depth in ${s}. Continued focus on ${w} will position the student for top honors.`,
      encouraging: (s, w) => `Wonderful work this term - your strength in ${s} really shines! Keep building confidence in ${w} and the very top grades are within reach.`,
      rigorous: (s, w) => `Strong results, particularly in ${s}. The gap to the top tier is ${w}; targeted, disciplined practice there is expected next term.`
    },
    band70: {
      balanced: (s, w) => `Solid and steady progress throughout the term. Demonstrates good conceptual clarity. With disciplined revision in ${w}, higher tiers are well within reach.`,
      encouraging: (s, w) => `Great progress this term! You are building a solid foundation. With a little extra revision in ${w}, you will climb even higher.`,
      rigorous: (s, w) => `Satisfactory standard with room to improve. Systematic revision of ${w} and more rigorous exam preparation are required to reach the next band.`
    },
    band60: {
      balanced: () => 'Satisfactory performance. The student has shown capability, but greater consistency and homework completion will elevate results significantly.',
      encouraging: () => 'You have shown that you are capable of good work. Keep up your effort, finish every homework task, and your results will keep improving!',
      rigorous: () => 'Performance is adequate but inconsistent. Complete all assigned work on time and show greater consistency in assessments.'
    },
    band50: {
      balanced: () => 'Meets standard passing benchmark. A structured study timetable and active participation in class discussions are recommended for the coming term.',
      encouraging: () => 'You have passed - well done! A simple weekly study plan and joining in more class discussions can help you grow even more next term.',
      rigorous: () => 'Only the minimum benchmark has been met. A structured study timetable and active class participation are expected next term.'
    },
    bandLow: {
      balanced: () => 'Passing marginally. Immediate remedial tutoring and focused practice in core areas are strongly urged before subsequent evaluations.',
      encouraging: () => 'You made it through this term, and that takes effort. With extra tutoring and focused practice in the core areas, you can build real momentum.',
      rigorous: () => 'A marginal pass. Immediate remedial tutoring and sustained, focused practice in core areas are required before the next evaluation.'
    }
  };

  /**
   * Generates dynamic teacher evaluative comments based on performance tier and tone
   */
  function generateTeacherRemarks(overallPercentage, failedCount, strongestSub, weakestSub, tone = 'balanced') {
    const t = ['balanced', 'encouraging', 'rigorous'].includes(tone) ? tone : 'balanced';
    let band;
    if (failedCount > 1) band = 'manyFailed';
    else if (failedCount === 1) band = 'oneFailed';
    else if (overallPercentage >= 90) band = 'band90';
    else if (overallPercentage >= 80) band = 'band80';
    else if (overallPercentage >= 70) band = 'band70';
    else if (overallPercentage >= 60) band = 'band60';
    else if (overallPercentage >= 50) band = 'band50';
    else band = 'bandLow';
    return REMARKS[band][t](strongestSub, weakestSub);
  }

  /**
   * Tamper-evident verification code: a SHA-256 digest of every value printed on the card
   * (identity, scale and each subject's name/marks/maximum).  Changing any mark, name or
   * roll number changes the code, and the same record always yields the same code.
   */
  function computeVerificationCode(studentInfo, evaluatedSubjects, overallPercentage, systemKey) {
    const canonical = JSON.stringify({
      roll: String(studentInfo.rollNo || '').trim(),
      name: String(studentInfo.name || '').trim().toLowerCase(),
      scale: systemKey,
      pct: overallPercentage,
      subjects: evaluatedSubjects.map(s => [s.name, s.obtained, s.max])
    });
    const digest = Hasher ? Hasher.hex(canonical).toUpperCase() : '00000000000000000000';
    return `REP-${digest.slice(0, 4)}-${digest.slice(4, 8)}-${digest.slice(8, 12)}`;
  }

  /**
   * Complete individual student report card generation
   * options: systemKey, passingPercentage, remarksTone, useWeights (default true)
   */
  function generateReportCard(studentInfo, rawSubjects, options = {}) {
    const info = studentInfo || {};
    const systemKey = GRADING_SYSTEMS[options.systemKey] ? options.systemKey : 'standard';
    const passThresholdPct = Number.isFinite(Number(options.passingPercentage)) && Number(options.passingPercentage) > 0
      ? Number(options.passingPercentage)
      : DEFAULT_PASSING_PERCENTAGE;
    const tone = options.remarksTone || 'balanced';
    const useWeights = options.useWeights !== false;

    let totalObtained = 0;
    let totalMax = 0;
    let totalWeightedPoints = 0;
    let totalCredits = 0;
    let failedSubjectsCount = 0;

    const evaluatedSubjects = (rawSubjects || []).map((sub, index) => {
      const evalData = evaluateSubject(
        sub.obtained,
        sub.max,
        // With weighting switched off every subject counts equally, regardless of stored credits.
        useWeights ? sub.credits : 1.0,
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
        name: typeof sub.name === 'string' && sub.name.trim() ? sub.name.trim() : `Subject ${index + 1}`,
        ...evalData
      };
    });

    const overallPercentage = totalMax > 0
      ? round2((totalObtained / totalMax) * 100)
      : 0;

    const overallGradeInfo = getGradeInfo(overallPercentage, systemKey);
    const weightedGpa = totalCredits > 0
      ? round2(totalWeightedPoints / totalCredits)
      : 0.0;

    // Determination of Pass/Fail/Distinction
    let status = 'PASSED';
    let statusClass = 'status-passed';
    let statusBadge = 'Passed';

    if (evaluatedSubjects.length === 0) {
      // Nothing to grade yet - never report "Passed" for an empty report.
      status = 'INCOMPLETE';
      statusClass = 'status-warning';
      statusBadge = 'Pending';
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
      ? 'No marks have been entered yet.'
      : generateTeacherRemarks(overallPercentage, failedSubjectsCount, strongestName, weakestName, tone);

    const verificationCode = computeVerificationCode(info, evaluatedSubjects, overallPercentage, systemKey);

    const att = info.attendance;
    const attendance = att && Number(att.total) > 0
      ? {
          present: Number(att.present) || 0,
          total: Number(att.total),
          percentage: parseFloat((((Number(att.present) || 0) / Number(att.total)) * 100).toFixed(1))
        }
      : { present: null, total: null, percentage: null };

    return {
      student: {
        id: info.id || 'std_' + Date.now(),
        name: String(info.name || '').trim() || 'Student Name',
        rollNo: String(info.rollNo || '').trim() || 'N/A',
        className: String(info.className || '').trim() || 'General',
        term: String(info.term || '').trim() || 'Academic Term',
        schoolName: String(info.schoolName || '').trim() || 'School Name',
        date: info.date || new Date().toLocaleDateString(undefined, { year: 'numeric', month: 'long', day: 'numeric' }),
        attendance,
        behavior: info.behavior || null
      },
      subjects: evaluatedSubjects,
      summary: {
        totalObtained: round2(totalObtained),
        totalMax: round2(totalMax),
        totalCredits: parseFloat(totalCredits.toFixed(1)),
        overallPercentage,
        overallGrade: evaluatedSubjects.length === 0 ? '-' : overallGradeInfo.grade,
        overallLabel: evaluatedSubjects.length === 0 ? '-' : overallGradeInfo.label,
        overallRemarks: teacherRemarks,
        weightedGpa,
        status,
        statusBadge,
        statusClass,
        isPassed: evaluatedSubjects.length > 0 && failedSubjectsCount === 0 && overallPercentage >= passThresholdPct,
        failedSubjectsCount,
        subjectCount: evaluatedSubjects.length,
        systemKey,
        gradingSystemName: overallGradeInfo.scaleName,
        weightsApplied: useWeights
      },
      insights,
      verificationCode,
      generatedAt: new Date().toISOString()
    };
  }

  /** Letter grades of a scale, best to worst (used for the histogram). */
  function getGradeOrder(systemKey = 'standard') {
    const scale = GRADING_SYSTEMS[systemKey] || GRADING_SYSTEMS.standard;
    return scale.tiers.map(t => t.grade);
  }

  /**
   * CLASSROOM / COHORT ANALYTICS
   * Computes aggregated statistical metrics across a list of student records.
   * Ranking uses standard competition ranking: students on the same percentage share a
   * rank (1, 2, 2, 4 ...) instead of being split arbitrarily by roster order.
   */
  function computeCohortAnalytics(studentReports, systemKey = 'standard') {
    const gradeOrder = getGradeOrder(systemKey);
    const emptyDistribution = () => gradeOrder.reduce((acc, g) => { acc[g] = 0; return acc; }, {});

    if (!studentReports || studentReports.length === 0) {
      return {
        studentCount: 0,
        classAverage: 0,
        classMedian: 0,
        passRate: 0,
        highestScore: 0,
        lowestScore: 0,
        distinctionCount: 0,
        gradeOrder,
        gradeDistribution: emptyDistribution(),
        topPerformers: [],
        rankedStudents: []
      };
    }

    const percentages = studentReports.map(r => r.summary.overallPercentage).sort((a, b) => a - b);
    const sum = percentages.reduce((acc, v) => acc + v, 0);
    const avg = round2(sum / percentages.length);

    // Median calculation
    const mid = Math.floor(percentages.length / 2);
    const median = percentages.length % 2 !== 0
      ? percentages[mid]
      : round2((percentages[mid - 1] + percentages[mid]) / 2);

    // Pass count & distinctions
    const passedCount = studentReports.filter(r => r.summary.isPassed).length;
    const distinctionCount = studentReports.filter(r => String(r.summary.status).includes('DISTINCTION')).length;
    const passRate = parseFloat(((passedCount / studentReports.length) * 100).toFixed(1));

    // Grade distribution counts (every grade of the active scale is present, even at 0)
    const gradeDistribution = emptyDistribution();
    studentReports.forEach(r => {
      const g = r.summary.overallGrade;
      gradeDistribution[g] = (gradeDistribution[g] || 0) + 1;
    });

    // Sort (stable: ties keep roster order) and assign competition ranks
    const sortedStudents = [...studentReports].sort((a, b) => b.summary.overallPercentage - a.summary.overallPercentage);
    sortedStudents.forEach((r, idx) => {
      const prev = idx > 0 ? sortedStudents[idx - 1] : null;
      r.summary.classRank = prev && prev.summary.overallPercentage === r.summary.overallPercentage
        ? prev.summary.classRank
        : idx + 1;
      r.summary.totalInCohort = sortedStudents.length;
      // Percentile = share of the cohort scoring at or below this student
      const atOrBelow = sortedStudents.filter(o => o.summary.overallPercentage <= r.summary.overallPercentage).length;
      r.summary.percentile = parseFloat(((atOrBelow / sortedStudents.length) * 100).toFixed(1));
    });

    return {
      studentCount: studentReports.length,
      classAverage: avg,
      classMedian: median,
      passRate,
      highestScore: percentages[percentages.length - 1],
      lowestScore: percentages[0],
      distinctionCount,
      gradeOrder,
      gradeDistribution,
      topPerformers: sortedStudents.slice(0, 3),
      rankedStudents: sortedStudents
    };
  }

  return {
    GRADING_SYSTEMS,
    DEFAULT_PASSING_PERCENTAGE,
    getGradeInfo,
    getGradeOrder,
    getNextGradeTarget,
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
