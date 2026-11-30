"""
Apex Grade Studio & Official Report Card Suite
Enterprise Backend Module (app_backend.py)

Provides (the grading engine and document rendering; accounts and storage live in supabase_backend.py):
- Multi-national grading scales (Standard, US 4.0, CBSE, UK Honours) & cohort analytics
- Strongest & Weakest subject diagnostics with target deficits & recovery guidance
- Self-contained HTML/SVG printable Report Card & deterministic QR verification badge
"""

from __future__ import annotations

import csv
import hashlib
import secrets
import html
import io
import math
import re
from datetime import datetime
from typing import Any, Dict, List, Optional, Tuple


from qr_encoder import qr_svg as _real_qr_svg

MAX_CSV_STUDENTS = 500
MAX_SUBJECTS_PER_STUDENT = 40
MAX_PASSWORD_LENGTH = 128
MAX_TASKS_PER_USER = 500

# =============================================================================
# 1. MULTI-NATIONAL GRADING SCALES & DIAGNOSTICS
# =============================================================================

# Tier thresholds, grades, GPA points and labels mirror js/calculator.js so a student gets the same
# result from the web app and from this app (test_app_backend.py compares them against the JS file).
GRADING_SYSTEMS: Dict[str, Dict[str, Any]] = {
    "standard": {
        "name": "Standard 7-Tier Academic Scale",
        "max_gpa": 4.0,
        "tiers": [
            (90.0, "A+", 4.0, "Outstanding", "Exceptional mastery of concepts. Keep up the brilliant work!"),
            (80.0, "A", 3.7, "Excellent", "Demonstrates strong understanding and consistent effort."),
            (70.0, "B", 3.0, "Very Good", "Good grasp of core concepts with steady academic performance."),
            (60.0, "C", 2.0, "Good", "Satisfactory performance. With a bit more effort, higher grades are achievable."),
            (50.0, "D", 1.0, "Pass", "Meets minimum standard expectations. Regular revision is recommended."),
            (40.0, "E", 0.7, "Marginal", "Borderline pass. Immediate remedial support is advised."),
            (0.0, "F", 0.0, "Fail", "Has not met passing criteria. Re-evaluation and focused tutoring needed."),
        ],
    },
    "us": {
        "name": "US Standard (4.0 GPA Scale)",
        "max_gpa": 4.0,
        "tiers": [
            (93.0, "A", 4.0, "Outstanding", "Exemplary scholarship and mastery across assessed standards."),
            (90.0, "A-", 3.7, "Excellent", "Superior academic performance with strong analytical depth."),
            (87.0, "B+", 3.3, "Very Good", "Very good performance exceeding standard expectations."),
            (83.0, "B", 3.0, "Good", "Solid grasp of subject concepts and steady coursework."),
            (80.0, "B-", 2.7, "Above Average", "Good competency with targeted room for refinement."),
            (77.0, "C+", 2.3, "Average", "Fair understanding of core topics; review edge cases."),
            (73.0, "C", 2.0, "Satisfactory", "Meets baseline expectations; consistent study recommended."),
            (70.0, "C-", 1.7, "Minimal Pass", "Marginal performance; structured study plan advised."),
            (65.0, "D+", 1.3, "Marginal Pass", "Passing narrowly; faculty support recommended."),
            (60.0, "D", 1.0, "Near Fail", "Passing at minimum threshold; faculty intervention recommended."),
            (0.0, "F", 0.0, "Failing", "Has not achieved minimum course competency."),
        ],
    },
    "cbse": {
        "name": "CBSE / 10-Point CGPA Scale",
        "max_gpa": 10.0,
        "tiers": [
            (91.0, "A1", 10.0, "Top Tier", "Top percentile excellence across evaluated units."),
            (81.0, "A2", 9.0, "Excellent", "Distinguished command over theory and application."),
            (71.0, "B1", 8.0, "Very Good", "Commendable comprehension and disciplined preparation."),
            (61.0, "B2", 7.0, "Good", "Good proficiency; targeted practice will unlock the A band."),
            (51.0, "C1", 6.0, "Average", "Steady progress; focus on strengthening core problem-solving."),
            (41.0, "C2", 5.0, "Pass", "Foundational competence established; regular practice needed."),
            (33.0, "D", 4.0, "Marginal Pass", "Minimum qualifying standard achieved."),
            (0.0, "E", 0.0, "Essential Repeat", "Essential improvement required to qualify."),
        ],
    },
    "uk": {
        "name": "UK Honours Classification",
        "max_gpa": 4.0,
        "tiers": [
            (70.0, "1st", 4.0, "First Class Honours", "Outstanding critical rigor, originality, and mastery."),
            (60.0, "2:1", 3.3, "Upper Second Class", "Strong analytical quality and well-structured synthesis."),
            (50.0, "2:2", 2.7, "Lower Second Class", "Competent understanding; deepen independent analysis."),
            (40.0, "3rd", 2.0, "Third Class", "Meets honours threshold; strengthen foundational revision."),
            (0.0, "Fail", 0.0, "Fail", "Below minimum honours standard."),
        ],
    },
}


def get_grade_tier(percentage: float, system_key: str = "standard") -> Dict[str, Any]:
    """Resolves grade symbol, GPA points, tier label, remarks, and next-tier target."""
    system = GRADING_SYSTEMS.get(system_key, GRADING_SYSTEMS["standard"])
    tiers = system["tiers"]
    pct = max(0.0, min(100.0, float(percentage)))

    matched_idx = len(tiers) - 1
    for idx, (min_score, grade, gpa, label, remarks) in enumerate(tiers):
        if pct >= min_score:
            matched_idx = idx
            break

    min_score, grade, gpa, label, remarks = tiers[matched_idx]
    next_tier = None
    if matched_idx > 0:
        next_min, next_grade, _gpa, next_label, _remarks = tiers[matched_idx - 1]
        next_tier = {
            "grade": next_grade,
            "label": next_label,
            "threshold": next_min,
            "deficit": _round_js(max(0.0, next_min - pct), 2),
        }

    return {
        "grade": grade,
        "gpa": gpa,
        "max_gpa": system["max_gpa"],
        "label": label,
        "remarks": remarks,
        "next_tier": next_tier,
    }


def validate_subject_entry(name: str, obtained: float, max_marks: float, credits: float) -> Optional[str]:
    """Defensive validator ensuring valid subject name, bounds, and credit values."""
    if not name or not name.strip():
        return "Subject name cannot be empty."
    if max_marks <= 0:
        return f"'{name}': Maximum marks must be greater than 0."
    if obtained < 0:
        return f"'{name}': Obtained marks cannot be negative."
    if obtained > max_marks:
        return f"'{name}': Obtained marks ({obtained}) cannot exceed max marks ({max_marks})."
    if credits <= 0 or credits > 20:
        return f"'{name}': Credits must be between 0.1 and 20.0."
    return None


def round_half_up(value: float, digits: int = 2) -> float:
    """Round half-up to `digits` decimals (2.675 -> 2.68).

    Python's round() is half-to-even on the binary value (2.675 -> 2.67, 71.625 -> 71.62) and
    Number.prototype.toFixed rounds the binary value too, which lost a cent in GPAs and averages.
    This is exactly GradeCalculator.roundHalfUp in js/calculator.js (same formula, same IEEE doubles),
    so the web app and this engine always print the same numbers.
    """
    if not math.isfinite(value):
        return value
    factor = 10 ** digits
    return math.floor(value * factor + 0.5 + 1e-9) / factor


_round_js = round_half_up  # historical name, still used by streamlit_app.py


def _num(value: Any, default: float) -> float:
    """Best-effort float conversion that never raises and rejects NaN / infinity."""
    try:
        number = float(value)
    except (TypeError, ValueError):
        return default
    return number if math.isfinite(number) else default


def generate_teacher_remarks(overall_pct: float, failed_count: int, strongest: str, weakest: str, tone: str = "balanced") -> str:
    """Port of GradeCalculator.generateTeacherRemarks (js/calculator.js) plus the optional tone overrides."""
    if failed_count > 1:
        return (
            "Academic performance requires urgent intervention. Consistent attendance, structured remedial "
            "classes, and active parent-teacher collaboration are vital for progress."
        )
    if failed_count == 1:
        return (
            f"Good overall effort, but supplemental attention is required in {weakest} to satisfy all "
            "advancement criteria. Revision of basic fundamentals is recommended."
        )
    if tone == "rigorous":
        return (
            f"Cumulative average stands at {overall_pct:.2f}%. Rigorous analytical drilling in {weakest} "
            "is expected before next term."
        )
    if overall_pct >= 90:
        if tone == "encouraging":
            return (
                f"A truly stellar academic performance! Your outstanding dedication, creative thinking, and "
                f"brilliant flair in {strongest} set an inspiring benchmark for the class."
            )
        return (
            "Outstanding academic record. Demonstrates mastery across all evaluated competencies. "
            "Highly commended for intellectual curiosity and leadership."
        )
    if tone == "encouraging":
        return (
            f"Demonstrates inspiring momentum especially in {strongest}. Focused dedication will unlock "
            "even higher milestones!"
        )
    if overall_pct >= 80:
        return (
            f"Commendable academic standing with impressive depth in {strongest}. Continued focus on "
            f"{weakest} will position the student for top honors."
        )
    if overall_pct >= 70:
        return (
            "Solid and steady progress throughout the term. Demonstrates good conceptual clarity. With "
            f"disciplined revision in {weakest}, higher tiers are well within reach."
        )
    if overall_pct >= 60:
        return (
            "Satisfactory performance. The student has shown capability, but greater consistency and "
            "homework completion will elevate results significantly."
        )
    if overall_pct >= 50:
        return (
            "Meets standard passing benchmark. A structured study timetable and active participation in "
            "class discussions are recommended for the coming term."
        )
    return (
        "Passing marginally. Immediate remedial tutoring and focused practice in core areas are strongly "
        "urged before subsequent evaluations."
    )


def _build_insights(subjects: List[Dict[str, Any]]) -> Dict[str, Any]:
    """Challenge Feature: strongest / weakest subject diagnostics (mirrors identifyStrongestAndWeakest)."""
    if not subjects:
        return {
            "strongest": [],
            "weakest": [],
            "is_uniform": False,
            "highest_pct": 0.0,
            "lowest_pct": 0.0,
            "spread": 0.0,
            "strength_tip": "Add subjects and marks to unlock strength insights.",
            "weakness_tip": "Add subjects and marks to unlock improvement insights.",
            "action_plan": "Enter at least two subjects to compare relative performance.",
        }

    if len(subjects) == 1:
        only = subjects[0]
        return {
            "strongest": [only],
            "weakest": [only],
            "is_uniform": True,
            "highest_pct": only["percentage"],
            "lowest_pct": only["percentage"],
            "spread": 0.0,
            "strength_tip": f"Only {only['name']} is evaluated so far ({_fmt_mark(only['percentage'])}%). Add more subjects to compare relative strengths.",
            "weakness_tip": "Add additional subjects to identify a relative weakest area.",
            "action_plan": "Enter at least two subjects to unlock a personalised recovery plan.",
        }

    max_pct = max(s["percentage"] for s in subjects)
    min_pct = min(s["percentage"] for s in subjects)
    is_uniform = abs(max_pct - min_pct) < 1e-3
    strongest = [s for s in subjects if abs(s["percentage"] - max_pct) < 1e-3]
    weakest = [s for s in subjects if abs(s["percentage"] - min_pct) < 1e-3]

    if is_uniform:
        strength_tip = "Exemplary consistency! Your performance is uniform across all curricula domains."
        weakness_tip = "Raise your overall academic ceiling through advanced elective research and project-based challenges."
        action_plan = "Maintain current study rhythm with weekly self-assessments."
    else:
        strong_names = ", ".join(s["name"] for s in strongest)
        weak_names = ", ".join(s["name"] for s in weakest)
        nxt = weakest[0].get("next_tier")
        target_msg = (
            f"Needs +{_fmt_mark(nxt['deficit'])}% more to reach Grade {nxt['grade']} ({nxt['label']})."
            if nxt
            else "Focus on mastering core fundamentals."
        )
        strength_tip = (
            f"Pinnacle mastery in {strong_names}! Demonstrates natural flair and solid conceptual foundation. "
            "Excellent candidate for honors programs or peer tutoring."
        )
        weakness_tip = f"Priority growth area is {weak_names} ({_fmt_mark(weakest[0]['percentage'])}%). {target_msg}"
        action_plan = (
            f"Structured Recovery Plan for {weak_names}: Allocate 30 mins daily of deliberate practice, redo "
            "incorrect assignment problems, and schedule a bi-weekly check-in with the teacher."
        )

    return {
        "strongest": strongest,
        "weakest": weakest,
        "is_uniform": is_uniform,
        "highest_pct": max_pct,
        "lowest_pct": min_pct,
        "spread": _round_js(max_pct - min_pct, 2),
        "strength_tip": strength_tip,
        "weakness_tip": weakness_tip,
        "action_plan": action_plan,
    }


def _canonical_number(value: Any) -> str:
    """2 decimals, trailing zeros dropped (88, 72.5, 66.55): same text as canonicalNumber() in calculator.js."""
    return re.sub(r"\.?0+$", "", f"{round_half_up(_num(value, 0.0), 2):.2f}")


def compute_verification_code(student: Dict[str, Any], evaluated_subjects: List[Dict[str, Any]], overall_pct: float, system_key: str = "standard") -> str:
    """Tamper-evident code: a SHA-256 fingerprint of identity, grading scale and every subject's marks.

    The same record always gives the same code (no year / clock in it) and changing any mark, name or roll
    number changes it. The canonical string is built exactly like GradeCalculator.computeVerificationCode,
    so the web app and the Streamlit edition print identical codes for identical data.
    """
    canonical = "|".join(
        [
            str(student.get("rollNo") or "").strip(),
            str(student.get("name") or "").strip().lower(),
            system_key or "standard",
            _canonical_number(overall_pct),
            ";".join(
                f"{str(s['name']).strip().lower()}={_canonical_number(s['obtained'])}/{_canonical_number(s['max'])}x{_canonical_number(s['credits'])}"
                for s in evaluated_subjects
            ),
        ]
    )
    digest = hashlib.sha256(canonical.encode("utf-8")).hexdigest().upper()
    return f"REP-{digest[0:4]}-{digest[4:8]}-{digest[8:12]}"


def evaluate_student_report(
    student: Dict[str, Any],
    system_key: str = "standard",
    passing_pct: float = 40.0,
    school_name: str = "Apex International Academy",
    academic_term: str = "Fall Semester Final Examination",
    remarks_tone: str = "balanced",
) -> Dict[str, Any]:
    """Computes the full report card evaluation, Challenge insights and a verification code.

    Overall percentage is total obtained / total maximum (unweighted); credits only weight the GPA,
    exactly like the web app.
    """
    evaluated: List[Dict[str, Any]] = []
    for idx, sub in enumerate(student.get("subjects") or [], start=1):
        # A blank / unreadable maximum falls back to 100, but an explicit 0 (or negative) stays invalid:
        # that subject scores 0% and cannot pass instead of silently becoming "out of 100".
        max_m = max(0.0, _num(sub.get("max"), 100.0))
        obt_m = min(max(0.0, _num(sub.get("obtained"), 0.0)), max_m) if max_m > 0 else 0.0
        crd = max(0.1, _num(sub.get("credits"), 1.0))
        pct = round_half_up(obt_m / max_m * 100.0, 2) if max_m > 0 else 0.0
        tier = get_grade_tier(pct, system_key)
        evaluated.append(
            {
                "id": sub.get("id", idx),
                "name": str(sub.get("name") or "").strip() or f"Subject {idx}",
                "obtained": _round_js(obt_m, 2),
                "max": _round_js(max_m, 2),
                "credits": _round_js(crd, 2),
                "percentage": pct,
                "grade": tier["grade"],
                "gpa": tier["gpa"],
                "max_gpa": tier["max_gpa"],
                "label": tier["label"],
                "is_passed": max_m > 0 and pct >= passing_pct,
                "next_tier": tier["next_tier"],
            }
        )

    total_obt = sum(s["obtained"] for s in evaluated)
    total_max = sum(s["max"] for s in evaluated)
    total_crd = sum(s["credits"] for s in evaluated)
    overall_pct = _round_js(total_obt / total_max * 100.0, 2) if total_max > 0 else 0.0
    weighted_gpa = _round_js(sum(s["gpa"] * s["credits"] for s in evaluated) / total_crd, 2) if total_crd > 0 else 0.0
    overall_tier = get_grade_tier(overall_pct, system_key)

    failed = [s for s in evaluated if not s["is_passed"]]
    failed_count = len(failed)
    if not evaluated:
        status, badge, status_class, is_passed = "NO SUBJECTS", "No subjects", "status-warning", False
    elif overall_pct >= 75.0 and failed_count == 0:
        status, badge, status_class, is_passed = "PASSED WITH DISTINCTION", "Distinction", "status-distinction", True
    elif failed_count == 1:
        status, badge, status_class, is_passed = "COMPARTMENT / CONDITIONAL PASS", "Needs Improvement (1 Subject)", "status-warning", False
    elif failed_count > 1:
        status, badge, status_class, is_passed = "FAILED", f"Failed ({failed_count} Subjects)", "status-failed", False
    elif overall_pct < passing_pct:
        status, badge, status_class, is_passed = "FAILED", "Failed (Low Overall %)", "status-failed", False
    else:
        status, badge, status_class, is_passed = "PASSED", "Passed", "status-passed", True

    for s in evaluated:
        s["deviation"] = _round_js(s["percentage"] - overall_pct, 2)
    insights = _build_insights(evaluated)

    strong_names = ", ".join(s["name"] for s in insights["strongest"]) or "N/A"
    weak_names = ", ".join(s["name"] for s in insights["weakest"]) or "N/A"
    if evaluated:
        remarks = generate_teacher_remarks(overall_pct, failed_count, strong_names, weak_names, remarks_tone)
    else:
        remarks = "Add subjects and marks to generate evaluative remarks."

    verification_code = compute_verification_code(student, evaluated, overall_pct, system_key)

    return {
        "student": {
            **student,
            "schoolName": student.get("schoolName") or school_name,
            "term": student.get("term") or academic_term,
        },
        "subjects": evaluated,
        "summary": {
            "total_obtained": _round_js(total_obt, 2),
            "total_max": _round_js(total_max, 2),
            "total_credits": _round_js(total_crd, 1),
            "overall_percentage": overall_pct,
            "weighted_gpa": weighted_gpa,
            "max_gpa": overall_tier["max_gpa"],
            "overall_grade": overall_tier["grade"],
            "performance_tier": overall_tier["label"],
            "overall_remarks": remarks,
            "status": status,
            "status_badge": badge,
            "status_class": status_class,
            "is_passed": is_passed,
            "failed_count": failed_count,
            "subject_count": len(evaluated),
        },
        "insights": insights,
        "verification_code": verification_code,
    }


def _is_graded(report: Dict[str, Any]) -> bool:
    return report["summary"].get("status") != "NO SUBJECTS"


def rank_reports(reports: List[Dict[str, Any]]) -> List[Dict[str, Any]]:
    """Class rank and percentile per report (same order as `reports`).

    Competition ranking: tied students share a rank (1, 2, 2, 4) and percentile is the share of the graded
    class scoring at or below the student. Students with no subjects yet are not ranked (rank/percentile None).
    """
    scores = [r["summary"]["overall_percentage"] for r in reports if _is_graded(r)]
    out: List[Dict[str, Any]] = []
    for r in reports:
        if not _is_graded(r):
            out.append({"rank": None, "percentile": None})
            continue
        pct = r["summary"]["overall_percentage"]
        out.append(
            {
                "rank": 1 + sum(1 for x in scores if x > pct),
                "percentile": round_half_up(sum(1 for x in scores if x <= pct) / len(scores) * 100.0, 1),
            }
        )
    return out


def ordinal(n: int) -> str:
    """1st, 2nd, 3rd, 4th ... 11th, 12th, 13th, 21st, 22nd, 101st."""
    suffix = "th" if 10 <= n % 100 <= 20 else {1: "st", 2: "nd", 3: "rd"}.get(n % 10, "th")
    return f"{n}{suffix}"


def compute_cohort_analytics(reports: List[Dict[str, Any]]) -> Dict[str, Any]:
    """Computes classroom cohort statistics (average, median, pass rate, distribution).

    Students without any subject yet are counted in `count` but excluded from every statistic, so an empty
    record no longer drags the class average down or counts as a failure (`graded_count` = students graded).
    """
    if not reports:
        return {"count": 0, "graded_count": 0, "average": 0.0, "median": 0.0, "pass_rate": 0.0, "highest": 0.0, "lowest": 0.0, "grade_counts": {}}
    graded = [r for r in reports if _is_graded(r)]
    n = len(graded)
    if n == 0:
        return {"count": len(reports), "graded_count": 0, "average": 0.0, "median": 0.0, "pass_rate": 0.0, "highest": 0.0, "lowest": 0.0, "grade_counts": {}}
    scores = sorted(r["summary"]["overall_percentage"] for r in graded)
    avg = round_half_up(sum(scores) / n, 2)
    mid = n // 2
    median = scores[mid] if n % 2 != 0 else round_half_up((scores[mid - 1] + scores[mid]) / 2.0, 2)
    passed = sum(1 for r in graded if r["summary"]["is_passed"])
    pass_rate = round_half_up((passed / n) * 100.0, 1)

    grade_counts: Dict[str, int] = {}
    for r in graded:
        g = r["summary"]["overall_grade"]
        grade_counts[g] = grade_counts.get(g, 0) + 1

    return {
        "count": len(reports),
        "graded_count": n,
        "average": avg,
        "median": median,
        "pass_rate": pass_rate,
        "highest": scores[-1],
        "lowest": scores[0],
        "grade_counts": grade_counts,
    }


_FORMULA_PREFIXES = ("=", "+", "-", "@", "\t", "\r")


def _csv_protect(value: Any) -> str:
    """Prefix formula-looking cells with an apostrophe so spreadsheets never execute them."""
    text = "" if value is None else str(value)
    return "'" + text if text.startswith(_FORMULA_PREFIXES) else text


def _csv_unprotect(value: Any) -> str:
    """Undo _csv_protect when a previously exported file is imported again."""
    text = ("" if value is None else str(value)).strip()
    return text[1:] if len(text) > 1 and text[0] == "'" and text[1] in "=+-@" else text


def _fmt_mark(value: Any) -> str:
    number = _num(value, 0.0)
    return str(int(number)) if number.is_integer() else str(round(number, 2))


def export_roster_to_csv(class_data: Dict[str, Any]) -> str:
    """Exports roster students and subject marks to a CSV string (RFC 4180 quoting, formula-safe)."""
    students = class_data.get("students", [])
    if not students:
        return ""
    subject_names: List[str] = []
    for std in students:
        for sub in std.get("subjects", []):
            sname = sub.get("name", "")
            if sname and sname not in subject_names:
                subject_names.append(sname)

    buf = io.StringIO()
    writer = csv.writer(buf, lineterminator="\n")
    writer.writerow(["Student Name", "Roll Number", "Class", *[_csv_protect(n) for n in subject_names]])
    for std in students:
        row = [
            _csv_protect(std.get("name", "")),
            _csv_protect(std.get("rollNo", "")),
            _csv_protect(std.get("className") or class_data.get("name", "")),
        ]
        sub_map = {s.get("name"): s for s in std.get("subjects", [])}
        for sname in subject_names:
            found = sub_map.get(sname)
            row.append(f"{_fmt_mark(found['obtained'])}/{_fmt_mark(found['max'])}" if found else "")
        writer.writerow(row)
    return buf.getvalue()


def parse_csv_to_students(csv_text: str) -> Tuple[List[Dict[str, Any]], List[str]]:
    """Defensive CSV roster parser: quoted fields, 'obtained/max' or plain scores, per-cell error reports.

    Blank cells mean "not enrolled" (no mark is invented); invalid cells are skipped and reported.
    """
    errors: List[str] = []
    students: List[Dict[str, Any]] = []
    if csv_text.startswith(chr(0xFEFF)):  # BOM written by Excel
        csv_text = csv_text[1:]
    rows = [r for r in csv.reader(io.StringIO(csv_text.strip())) if any(cell.strip() for cell in r)]
    if len(rows) < 2:
        return [], ["CSV file must include a header row and at least one student row."]

    headers = [_csv_unprotect(h) for h in rows[0]]
    if len(headers) < 4:
        return [], ["CSV needs at least 4 columns: Student Name, Roll Number, Class, and 1+ Subject columns."]

    subject_headers = [h[:80] for h in headers[3:]]
    if len(subject_headers) > MAX_SUBJECTS_PER_STUDENT:
        return [], [f"CSV has {len(subject_headers)} subject columns; at most {MAX_SUBJECTS_PER_STUDENT} are supported."]
    for row_idx, row in enumerate(rows[1:], start=2):
        if len(students) >= MAX_CSV_STUDENTS:
            errors.append(f"Import stopped at {MAX_CSV_STUDENTS} students; remaining rows were ignored.")
            break
        name = _csv_unprotect(row[0])[:120] if len(row) > 0 else ""
        roll = _csv_unprotect(row[1])[:40] if len(row) > 1 else ""
        cls_name = _csv_unprotect(row[2])[:60] if len(row) > 2 else ""
        if not name:
            errors.append(f"Row {row_idx}: Skipped empty student name.")
            continue

        subjects = []
        for s_idx, sub_name in enumerate(subject_headers):
            col_idx = 3 + s_idx
            raw_val = row[col_idx].strip() if col_idx < len(row) else ""
            if not raw_val or not sub_name:
                continue
            try:
                if "/" in raw_val:
                    left, right = raw_val.split("/", 1)
                    obt, mx = float(left.strip()), float(right.strip())
                else:
                    obt, mx = float(raw_val), 100.0
            except ValueError:
                errors.append(f"Row {row_idx} ({name}) '{sub_name}': Non-numeric mark '{raw_val}'.")
                continue
            if not (math.isfinite(obt) and math.isfinite(mx)) or mx <= 0 or obt < 0 or obt > mx:
                errors.append(f"Row {row_idx} ({name}) '{sub_name}': Invalid score '{raw_val}'.")
                continue
            subjects.append({"id": s_idx + 1, "name": sub_name, "obtained": obt, "max": mx, "credits": 1.0})

        if not subjects:
            errors.append(f"Row {row_idx} ({name}): no valid marks found; imported without subjects.")
        students.append(
            {
                "id": f"std_csv_{row_idx}_{secrets.token_hex(2)}",
                "name": name,
                "rollNo": roll or f"R-{row_idx - 1}",
                "className": cls_name or "General",
                "subjects": subjects,
            }
        )
    return students, errors


def _clip(value: Any, limit: int) -> str:
    return str(value if value is not None else "").strip()[:limit]


def sanitize_class_data(raw: Any) -> Tuple[Optional[Dict[str, Any]], List[str]]:
    """Rebuilds a class database from UNTRUSTED JSON (e.g. an uploaded backup).

    Only known keys survive, strings are length-capped, numbers are range-checked and invalid
    subjects are dropped, so a hostile or corrupted file can never smuggle unexpected data into a
    user's sandbox. Returns (class_data or None, warnings).
    """
    if not isinstance(raw, dict) or not isinstance(raw.get("students"), list):
        return None, ["Backup must be a JSON object with a 'students' list."]

    warnings: List[str] = []
    system = raw.get("gradingSystem")
    template = raw.get("reportCardTemplate")
    clean: Dict[str, Any] = {
        "id": _clip(raw.get("id"), 64) or "cls_restored",
        "name": _clip(raw.get("name"), 120) or "Restored Class",
        "academicYear": _clip(raw.get("academicYear"), 40) or "2026-2027",
        "term": _clip(raw.get("term"), 120) or "Academic Term",
        "schoolName": _clip(raw.get("schoolName"), 120) or "Apex International Academy",
        "principalName": _clip(raw.get("principalName"), 120) or "Principal",
        "teacherName": _clip(raw.get("teacherName"), 120) or "Class Faculty",
        "gradingSystem": system if system in GRADING_SYSTEMS else "standard",
        "passingPercentage": min(100.0, max(1.0, _num(raw.get("passingPercentage"), 40.0))),
        "enableWeights": bool(raw.get("enableWeights", False)),
        "reportCardTemplate": template if template in ("ivy", "modern", "stem") else "ivy",
        "students": [],
    }

    students_raw = raw["students"]
    if len(students_raw) > MAX_CSV_STUDENTS:
        warnings.append(f"Only the first {MAX_CSV_STUDENTS} students were restored.")
    for pos, std in enumerate(students_raw[:MAX_CSV_STUDENTS], start=1):
        name = _clip(std.get("name"), 120) if isinstance(std, dict) else ""
        if not name:
            warnings.append(f"Student #{pos}: skipped (missing name).")
            continue
        subjects: List[Dict[str, Any]] = []
        subjects_raw = std.get("subjects") if isinstance(std.get("subjects"), list) else []
        if len(subjects_raw) > MAX_SUBJECTS_PER_STUDENT:
            warnings.append(f"{name}: only the first {MAX_SUBJECTS_PER_STUDENT} subjects were restored.")
        for sub in subjects_raw[:MAX_SUBJECTS_PER_STUDENT]:
            if not isinstance(sub, dict):
                continue
            sname = _clip(sub.get("name"), 80)
            obtained, maximum, credits = _num(sub.get("obtained"), -1.0), _num(sub.get("max"), 100.0), _num(sub.get("credits"), 1.0)
            problem = validate_subject_entry(sname, obtained, maximum, credits)
            if problem:
                warnings.append(f"{name}: dropped subject ({problem})")
                continue
            subjects.append({"id": len(subjects) + 1, "name": sname, "obtained": obtained, "max": maximum, "credits": credits})
        student: Dict[str, Any] = {
            "id": _clip(std.get("id"), 64) or f"std_r{pos}",
            "name": name,
            "rollNo": _clip(std.get("rollNo"), 40) or f"R-{pos}",
            "className": _clip(std.get("className"), 60) or "General",
            "subjects": subjects,
        }
        att = std.get("attendance")
        if isinstance(att, dict):
            present, total = _num(att.get("present"), -1.0), _num(att.get("total"), 0.0)
            if total > 0 and 0 <= present <= total:
                student["attendance"] = {"present": present, "total": total, "percentage": _round_js(present / total * 100.0, 1)}
        clean["students"].append(student)

    if not clean["students"]:
        return None, warnings + ["The backup contained no valid students."]
    return clean, warnings


# =============================================================================
# 2. DEFAULT DATA SEEDERS & ROLE-AWARE INITIAL SANDBOXES
# =============================================================================

DEFAULT_COHORT_CLASS: Dict[str, Any] = {
    "id": "cls_apex_11a",
    "name": "Grade 11 - Advanced STEM Cohort",
    "academicYear": "2026-2027",
    "term": "Fall Semester Final Examination",
    "schoolName": "Apex International Academy",
    "principalName": "Dr. Evelyn Vance, Ph.D.",
    "teacherName": "Prof. Marcus Holloway",
    "gradingSystem": "standard",
    "passingPercentage": 40.0,
    "enableWeights": False,
    "reportCardTemplate": "ivy",
    "students": [
        {
            "id": "std_101",
            "name": "Alexander Chen",
            "rollNo": "2026-CS-101",
            "className": "Grade 11-A",
            "attendance": {"present": 98, "total": 100, "percentage": 98.0},
            "subjects": [
                {"id": 1, "name": "Advanced Mathematics", "obtained": 98.0, "max": 100.0, "credits": 4.0},
                {"id": 2, "name": "AP Physics C", "obtained": 94.0, "max": 100.0, "credits": 4.0},
                {"id": 3, "name": "Computer Science & AI", "obtained": 100.0, "max": 100.0, "credits": 3.0},
                {"id": 4, "name": "Chemistry & Lab", "obtained": 88.0, "max": 100.0, "credits": 3.0},
                {"id": 5, "name": "World Literature", "obtained": 85.0, "max": 100.0, "credits": 2.0},
            ],
        },
        {
            "id": "std_102",
            "name": "Samantha Rivera",
            "rollNo": "2026-CS-102",
            "className": "Grade 11-A",
            "attendance": {"present": 95, "total": 100, "percentage": 95.0},
            "subjects": [
                {"id": 1, "name": "Advanced Mathematics", "obtained": 91.0, "max": 100.0, "credits": 4.0},
                {"id": 2, "name": "AP Physics C", "obtained": 86.0, "max": 100.0, "credits": 4.0},
                {"id": 3, "name": "Computer Science & AI", "obtained": 96.0, "max": 100.0, "credits": 3.0},
                {"id": 4, "name": "Chemistry & Lab", "obtained": 79.0, "max": 100.0, "credits": 3.0},
                {"id": 5, "name": "World Literature", "obtained": 92.0, "max": 100.0, "credits": 2.0},
            ],
        },
        {
            "id": "std_103",
            "name": "Lucas Montgomery",
            "rollNo": "2026-CS-103",
            "className": "Grade 11-A",
            "attendance": {"present": 88, "total": 100, "percentage": 88.0},
            "subjects": [
                {"id": 1, "name": "Advanced Mathematics", "obtained": 72.0, "max": 100.0, "credits": 4.0},
                {"id": 2, "name": "AP Physics C", "obtained": 64.0, "max": 100.0, "credits": 4.0},
                {"id": 3, "name": "Computer Science & AI", "obtained": 85.0, "max": 100.0, "credits": 3.0},
                {"id": 4, "name": "Chemistry & Lab", "obtained": 68.0, "max": 100.0, "credits": 3.0},
                {"id": 5, "name": "World Literature", "obtained": 76.0, "max": 100.0, "credits": 2.0},
            ],
        },
        {
            "id": "std_104",
            "name": "Maya Patel",
            "rollNo": "2026-CS-104",
            "className": "Grade 11-A",
            "attendance": {"present": 96, "total": 100, "percentage": 96.0},
            "subjects": [
                {"id": 1, "name": "Advanced Mathematics", "obtained": 88.0, "max": 100.0, "credits": 4.0},
                {"id": 2, "name": "AP Physics C", "obtained": 91.0, "max": 100.0, "credits": 4.0},
                {"id": 3, "name": "Computer Science & AI", "obtained": 93.0, "max": 100.0, "credits": 3.0},
                {"id": 4, "name": "Chemistry & Lab", "obtained": 95.0, "max": 100.0, "credits": 3.0},
                {"id": 5, "name": "World Literature", "obtained": 89.0, "max": 100.0, "credits": 2.0},
            ],
        },
        {
            "id": "std_105",
            "name": "Ethan Gallagher",
            "rollNo": "2026-CS-105",
            "className": "Grade 11-A",
            "attendance": {"present": 79, "total": 100, "percentage": 79.0},
            "subjects": [
                {"id": 1, "name": "Advanced Mathematics", "obtained": 48.0, "max": 100.0, "credits": 4.0},
                {"id": 2, "name": "AP Physics C", "obtained": 34.0, "max": 100.0, "credits": 4.0},
                {"id": 3, "name": "Computer Science & AI", "obtained": 62.0, "max": 100.0, "credits": 3.0},
                {"id": 4, "name": "Chemistry & Lab", "obtained": 51.0, "max": 100.0, "credits": 3.0},
                {"id": 5, "name": "World Literature", "obtained": 58.0, "max": 100.0, "credits": 2.0},
            ],
        },
    ],
}


# =============================================================================
# 3. CRYPTOGRAPHY, EMAIL SERVICE & MULTI-TENANT SQLITE STORE
# =============================================================================

def evaluate_password_strength(password: str) -> Dict[str, Any]:
    """Evaluates password complexity score (0-4) and actionable feedback."""
    score = 0
    if len(password) >= 8:
        score += 1
    if re.search(r"[A-Z]", password) and re.search(r"[a-z]", password):
        score += 1
    if re.search(r"\d", password):
        score += 1
    if re.search(r"[^A-Za-z0-9]", password):
        score += 1

    labels = {0: ("Too Weak", "#ef4444"), 1: ("Weak", "#ef4444"), 2: ("Fair", "#f59e0b"), 3: ("Good", "#3b82f6"), 4: ("Strong", "#10b981")}
    label, color = labels.get(score, ("Weak", "#ef4444"))
    return {"score": score, "label": label, "color": color, "is_valid": 8 <= len(password) <= MAX_PASSWORD_LENGTH and score >= 2}


def generate_qr_svg(payload: str, size: int = 84) -> str:
    """A real, phone-scannable QR code (ISO/IEC 18004) for the report card's verification payload.

    Rendered by qr_encoder.py, the Python twin of js/qrcode.js (the tests prove both produce the same symbol).
    """
    svg = _real_qr_svg(payload, size)
    return svg.replace("<svg ", '<svg style="background:#fff;padding:4px;border:1px solid #cbd5e1;border-radius:6px;" ', 1)


def render_report_card_html(
    report: Dict[str, Any],
    template: str = "ivy",
    teacher_name: str = "Prof. Marcus Holloway",
    principal_name: str = "Dr. Evelyn Vance, Ph.D.",
    show_print_button: bool = True,
) -> str:
    """Builds standalone printable HTML document for the selected report card theme."""
    std = dict(report["student"])
    for key, default in (("name", "Student"), ("rollNo", "N/A"), ("className", "General"), ("schoolName", "Apex International Academy"), ("term", "Academic Term")):
        std[key] = str(std.get(key) or default)
    summary = report["summary"]
    insights = report["insights"]
    attendance = std.get("attendance") or {}
    att_pct = attendance.get("percentage")
    att_text = f"{float(att_pct):.1f}%" if isinstance(att_pct, (int, float)) else "N/A"
    print_button = (
        '<div class="no-print" style="max-width:820px;margin:0 auto 10px;text-align:right;">'
        '<button onclick="window.print()" style="padding:8px 14px;border:1px solid #cbd5e1;border-radius:8px;background:#fff;cursor:pointer;">Print / Save as PDF</button></div>'
        if show_print_button
        else ""
    )
    qr_svg = generate_qr_svg(f"VERIFY:{std.get('rollNo','')}:{report['verification_code']}:{summary['overall_percentage']}%")

    if template == "modern":
        header_bg, border_style, accent = "#0f172a", "2px solid #0f172a", "#0284c7"
    elif template == "stem":
        header_bg, border_style, accent = "linear-gradient(135deg,#4f46e5,#7c3aed)", "2px solid #4f46e5", "#4f46e5"
    else:
        header_bg, border_style, accent = "#1e1b4b", "4px double #1e1b4b", "#b45309"

    rows_html = ""
    for i, s in enumerate(report["subjects"], 1):
        status_badge = '<span style="color:#059669;font-weight:700;">PASS</span>' if s["is_passed"] else '<span style="color:#dc2626;font-weight:700;">FAIL</span>'
        rows_html += f"""
        <tr>
          <td style="text-align:center;">{i}</td>
          <td><strong>{html.escape(s['name'])}</strong></td>
          <td style="text-align:center;">{s['credits']:.1f}</td>
          <td style="text-align:center;">{s['max']:.0f}</td>
          <td style="text-align:center;">{s['obtained']:.1f}</td>
          <td style="text-align:center;">{s['percentage']:.2f}%</td>
          <td style="text-align:center;font-weight:700;color:{accent};">{html.escape(s['grade'])}</td>
          <td style="text-align:center;">{status_badge}</td>
        </tr>
        """

    strong_names = ", ".join(s["name"] for s in insights["strongest"]) or "N/A"
    weak_names = ", ".join(s["name"] for s in insights["weakest"]) or "N/A"
    today_str = datetime.now().strftime("%B %d, %Y")

    return f"""<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="UTF-8">
<title>Report Card - {html.escape(std.get('name','Student'))}</title>
<style>
  body {{ font-family: 'Segoe UI', Inter, Arial, sans-serif; background: #f8fafc; margin: 0; padding: 16px; color: #0f172a; }}
  .rc-wrap {{ max-width: 820px; margin: 0 auto; background: #ffffff; border: {border_style}; border-radius: 10px; overflow: hidden; box-shadow: 0 10px 25px rgba(15,23,42,0.08); }}
  .rc-head {{ background: {header_bg}; color: #ffffff; padding: 24px 28px; text-align: center; }}
  .rc-head h1 {{ margin: 4px 0; font-size: 22px; letter-spacing: 0.5px; }}
  .rc-head p {{ margin: 0; font-size: 13px; opacity: 0.9; }}
  .rc-body {{ padding: 24px 28px; }}
  .bio-grid {{ display: grid; grid-template-columns: repeat(3, 1fr); gap: 12px; background: #f8fafc; border: 1px solid #e2e8f0; border-radius: 8px; padding: 14px; margin-bottom: 18px; font-size: 13px; }}
  table {{ width: 100%; border-collapse: collapse; margin-bottom: 18px; font-size: 13px; }}
  th {{ background: #f1f5f9; color: #334155; padding: 10px 8px; border-bottom: 2px solid #cbd5e1; text-transform: uppercase; font-size: 11px; }}
  td {{ padding: 9px 8px; border-bottom: 1px solid #e2e8f0; }}
  .kpi-row {{ display: grid; grid-template-columns: repeat(4, 1fr); gap: 12px; margin-bottom: 18px; }}
  .kpi {{ border: 1px solid #e2e8f0; border-radius: 8px; padding: 12px; text-align: center; background: #f8fafc; }}
  .kpi .lbl {{ font-size: 11px; text-transform: uppercase; color: #64748b; font-weight: 700; }}
  .kpi .val {{ font-size: 20px; font-weight: 800; color: {accent}; margin-top: 4px; }}
  .diag-grid {{ display: grid; grid-template-columns: 1fr 1fr; gap: 12px; margin-bottom: 16px; }}
  .diag {{ border-radius: 8px; padding: 12px 14px; font-size: 12.5px; }}
  .diag.strong {{ background: #ecfdf5; border: 1px solid #a7f3d0; }}
  .diag.weak {{ background: #fef2f2; border: 1px solid #fecaca; }}
  .remarks {{ background: #f8fafc; border-left: 4px solid {accent}; padding: 12px 14px; font-size: 13px; margin-bottom: 20px; }}
  .footer {{ display: flex; justify-content: space-between; align-items: flex-end; border-top: 1px solid #e2e8f0; padding-top: 16px; }}
  .sigs {{ display: flex; gap: 36px; text-align: center; font-size: 12px; }}
  .sig-line {{ border-top: 1px solid #334155; width: 140px; margin-top: 28px; padding-top: 4px; font-weight: 700; }}
  @media print {{ body {{ background: #fff; padding: 0; }} .rc-wrap {{ box-shadow: none; }} .no-print {{ display: none; }} }}
</style>
</head>
<body>
{print_button}<div class="rc-wrap">
  <div class="rc-head">
    <div style="font-size:26px;">🎓</div>
    <h1>{html.escape(std.get('schoolName', 'Apex International Academy'))}</h1>
    <p>OFFICIAL ACADEMIC PERFORMANCE & GRADE REPORT CARD — {html.escape(std.get('term', 'Academic Term'))}</p>
  </div>
  <div class="rc-body">
    <div class="bio-grid">
      <div><strong>Student Name:</strong><br>{html.escape(std.get('name', 'Student'))}</div>
      <div><strong>Roll / ID Number:</strong><br>{html.escape(std.get('rollNo', 'N/A'))}</div>
      <div><strong>Class / Cohort:</strong><br>{html.escape(std.get('className', 'General'))}</div>
      <div><strong>Attendance:</strong><br>{att_text}</div>
      <div><strong>Performance Tier:</strong><br>{html.escape(summary['performance_tier'])}</div>
      <div><strong>Issue Date:</strong><br>{today_str}</div>
    </div>
    <table>
      <thead><tr><th>#</th><th style="text-align:left;">Subject</th><th>Credits</th><th>Max</th><th>Obtained</th><th>Percentage</th><th>Grade</th><th>Result</th></tr></thead>
      <tbody>{rows_html}</tbody>
      <tfoot><tr style="background:#f8fafc;font-weight:800;"><td colspan="2" style="text-align:right;">GRAND TOTAL:</td><td style="text-align:center;">{summary['total_credits']:.1f}</td><td style="text-align:center;">{summary['total_max']:.0f}</td><td style="text-align:center;">{summary['total_obtained']:.1f}</td><td style="text-align:center;">{summary['overall_percentage']:.2f}%</td><td style="text-align:center;color:{accent};">{html.escape(summary['overall_grade'])}</td><td style="text-align:center;">{html.escape(summary['status'])}</td></tr></tfoot>
    </table>
    <div class="kpi-row">
      <div class="kpi"><div class="lbl">Overall %</div><div class="val">{summary['overall_percentage']:.2f}%</div></div>
      <div class="kpi"><div class="lbl">Weighted GPA</div><div class="val">{summary['weighted_gpa']:.2f} / {summary['max_gpa']:.1f}</div></div>
      <div class="kpi"><div class="lbl">Final Grade</div><div class="val">{html.escape(summary['overall_grade'])}</div></div>
      <div class="kpi"><div class="lbl">Status</div><div class="val" style="font-size:14px;">{html.escape(summary['status'])}</div></div>
    </div>
    <div class="diag-grid">
      <div class="diag strong"><strong>🌟 Strongest Subject(s): {html.escape(strong_names)} ({insights['highest_pct']:.1f}%)</strong><br><span style="color:#065f46;">{html.escape(insights['strength_tip'])}</span></div>
      <div class="diag weak"><strong>🎯 Weakest Subject(s): {html.escape(weak_names)} ({insights['lowest_pct']:.1f}%)</strong><br><span style="color:#991b1b;">{html.escape(insights['weakness_tip'])}</span></div>
    </div>
    <div class="remarks"><strong>Faculty Evaluative Remarks:</strong> "{html.escape(summary['overall_remarks'])}"</div>
    <div class="footer">
      <div style="text-align:center;">{qr_svg}<div style="font-family:monospace;font-size:10px;color:#475569;margin-top:4px;">{html.escape(report['verification_code'])}</div></div>
      <div class="sigs">
        <div><div class="sig-line">{html.escape(teacher_name)}</div>Class Faculty</div>
        <div><div class="sig-line">{html.escape(principal_name)}</div>Principal / Dean</div>
      </div>
    </div>
  </div>
</div>
</body>
</html>"""


def render_batch_report_html(
    reports: List[Dict[str, Any]],
    template: str = "ivy",
    teacher_name: str = "Prof. Marcus Holloway",
    principal_name: str = "Dr. Evelyn Vance, Ph.D.",
) -> str:
    """Combines several report cards into one printable document with a page break after each card."""
    if not reports:
        return ""
    docs = [render_report_card_html(r, template, teacher_name, principal_name, show_print_button=False) for r in reports]
    head = re.sub(r"<title>.*?</title>", "<title>Report Cards - Class Batch</title>", docs[0].split("<body>", 1)[0], flags=re.S)
    sections = []
    for doc in docs:
        inner = doc.split("<body>", 1)[1].rsplit("</body>", 1)[0]
        sections.append(f'<section style="page-break-after: always; break-after: page;">{inner}</section>')
    button = (
        '<div class="no-print" style="max-width:820px;margin:0 auto 10px;text-align:right;">'
        '<button onclick="window.print()" style="padding:8px 14px;border:1px solid #cbd5e1;border-radius:8px;background:#fff;cursor:pointer;">Print all cards</button></div>'
    )
    return head + "<body>" + button + "".join(sections) + "</body>\n</html>"
