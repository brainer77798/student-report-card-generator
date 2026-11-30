"""
Apex Grade Studio & Official Report Card Suite
Enterprise Backend Module (app_backend.py)

Provides:
- SQLite persistence in a writable temp/app path for Streamlit Cloud reliability
- Cryptographic salted PBKDF2-SHA256 authentication, RBAC, 6-digit OTP verification
- Official third-party email dispatch (Resend API, EmailJS REST API, Managed Gateway)
- Strict multi-tenant user account sandboxing & isolated Study Tasks CRUD
- Multi-national grading scales (Standard, US 4.0, CBSE, UK Honours) & cohort analytics
- Strongest & Weakest subject diagnostics with target deficits & recovery guidance
- Self-contained HTML/SVG printable Report Card & deterministic QR verification badge
"""

from __future__ import annotations

import copy
import csv
import hashlib
import hmac
import html
import io
import json
import math
import os
import re
import secrets
import smtplib
import socket
import sqlite3
import ssl
import tempfile
from contextlib import contextmanager
from datetime import datetime, timedelta, timezone
from email.message import EmailMessage
from typing import Any, Dict, Iterator, List, Optional, Tuple

import requests

from qr_encoder import qr_svg as _real_qr_svg

def default_db_path() -> str:
    """Set APEX_DB_PATH to a persistent volume in production; the temp dir is wiped on redeploys."""
    return os.environ.get("APEX_DB_PATH") or os.path.join(tempfile.gettempdir(), "apex_grade_studio_v2.db")


DEFAULT_DB_PATH = default_db_path()

OTP_TTL_MINUTES = 15
MAX_OTP_ATTEMPTS = 5          # wrong guesses before a code is revoked
MAX_LOGIN_ATTEMPTS = 5        # wrong passwords before the account is temporarily locked
LOGIN_LOCK_MINUTES = 5
MAX_CSV_STUDENTS = 500
MAX_SUBJECTS_PER_STUDENT = 40
MAX_PASSWORD_LENGTH = 128
MAX_TASKS_PER_USER = 500
OTP_RESEND_COOLDOWN_SECONDS = 30   # a new code for the same address/purpose is refused inside this window
OTP_MAX_PER_HOUR = 6               # codes per address per hour (every code can be a real e-mail)
SESSION_IDLE_HOURS = 12
SESSION_MAX_DAYS = 7
EMAIL_PATTERN = re.compile(r"^[^\s@]+@[^\s@]+\.[^\s@]+$")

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

def demo_accounts_enabled() -> bool:
    """Demo logins (teacher/student/admin @apex.edu) exist unless APEX_DISABLE_DEMO_ACCOUNTS is set."""
    return os.environ.get("APEX_DISABLE_DEMO_ACCOUNTS", "").strip().lower() not in ("1", "true", "yes")


def require_real_email() -> bool:
    """Public deployments should set APEX_REQUIRE_REAL_EMAIL=1.

    The demo inbox shows OTP codes on screen, which proves nothing about e-mail ownership: anyone could
    reset anyone's password. With this switch sign-up / password reset need a configured provider and
    codes are never displayed or retained.
    """
    return os.environ.get("APEX_REQUIRE_REAL_EMAIL", "").strip().lower() in ("1", "true", "yes")


EMAIL_NOT_CONFIGURED = "Email delivery is not configured on this server, so verification codes cannot be sent."
EXTERNAL_PROVIDERS = ("smtp", "resend", "emailjs")
PROVIDER_LABELS = {"smtp": "SMTP", "resend": "Resend", "emailjs": "EmailJS"}
SMTP_TIMEOUT_SECONDS = 15


def hash_password(password: str, salt: str) -> str:
    """Computes PBKDF2-HMAC-SHA256 password digest."""
    dk = hashlib.pbkdf2_hmac(
        "sha256",
        password.encode("utf-8"),
        f"{salt}:apex_security_token_2026".encode("utf-8"),
        100_000,
    )
    return dk.hex()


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


def build_reset_email_html(recipient_name: str, verification_code: str, purpose: str, expiry_minutes: int = 15) -> str:
    """Renders responsive transactional HTML email template containing 6-digit OTP."""
    safe_name = html.escape(recipient_name or "Scholar")
    safe_code = html.escape(verification_code)
    action_title = {"reset": "Password Reset Verification", "test": "Email Delivery Test"}.get(purpose, "Account Email Verification")
    lead = (
        "This is a test message from the Apex Grade Studio e-mail settings. If you can read it, e-mail delivery works and no action is needed."
        if purpose == "test"
        else f"Use the official 6-digit verification code below to complete your {action_title.lower()}. This code expires in <strong>{expiry_minutes} minutes</strong>."
    )
    return f"""
    <div style="font-family: Inter, Arial, sans-serif; max-width: 560px; margin: 0 auto; border: 1px solid #e2e8f0; border-radius: 12px; overflow: hidden; background: #ffffff;">
      <div style="background: linear-gradient(135deg, #4f46e5, #6366f1); color: #ffffff; padding: 24px; text-align: center;">
        <div style="font-size: 28px;">🎓</div>
        <h2 style="margin: 8px 0 4px; font-size: 20px;">Apex Academic Portal</h2>
        <p style="margin: 0; font-size: 13px; opacity: 0.9;">{action_title}</p>
      </div>
      <div style="padding: 28px 24px; color: #1e293b;">
        <p style="margin-top: 0;">Hello <strong>{safe_name}</strong>,</p>
        <p style="font-size: 14px; line-height: 1.6;">
          {lead}
        </p>
        <div style="margin: 24px 0; text-align: center; background: #f8fafc; border: 2px dashed #6366f1; border-radius: 10px; padding: 18px;">
          <div style="font-size: 11px; text-transform: uppercase; letter-spacing: 1px; color: #64748b; margin-bottom: 6px;">Security Token</div>
          <div style="font-family: 'Fira Code', monospace; font-size: 32px; font-weight: 800; letter-spacing: 8px; color: #4f46e5;">{safe_code}</div>
        </div>
        <p style="font-size: 12px; color: #64748b; margin-bottom: 0;">
          If you did not initiate this request, you may safely ignore this message.
        </p>
      </div>
    </div>
    """


class GradeAppBackend:
    """Thread-safe SQLite backend enforcing per-account isolation and email OTP workflows."""

    def __init__(self, db_path: Optional[str] = None) -> None:
        self.db_path = db_path or default_db_path()
        self._init_db()
        self._seed_demo_accounts()

    @contextmanager
    def _connect(self) -> Iterator[sqlite3.Connection]:
        """Yields a connection that commits on success, rolls back on error and is always closed.

        (sqlite3's own context manager only commits; it never closes, which leaks file handles.)
        """
        conn = sqlite3.connect(self.db_path, check_same_thread=False, timeout=15)
        conn.row_factory = sqlite3.Row
        try:
            yield conn
            conn.commit()
        except Exception:
            conn.rollback()
            raise
        finally:
            conn.close()

    def _init_db(self) -> None:
        with self._connect() as conn:
            conn.executescript(
                """
                CREATE TABLE IF NOT EXISTS users (
                    id TEXT PRIMARY KEY,
                    name TEXT NOT NULL,
                    email TEXT UNIQUE NOT NULL,
                    role TEXT NOT NULL,
                    role_label TEXT NOT NULL,
                    institution TEXT NOT NULL,
                    roll_no TEXT,
                    salt TEXT NOT NULL,
                    password_hash TEXT NOT NULL,
                    is_verified INTEGER NOT NULL DEFAULT 0,
                    created_at TEXT NOT NULL,
                    failed_attempts INTEGER NOT NULL DEFAULT 0,
                    locked_until TEXT,
                    email_proven INTEGER NOT NULL DEFAULT 0
                );
                CREATE TABLE IF NOT EXISTS otps (
                    id INTEGER PRIMARY KEY AUTOINCREMENT,
                    email TEXT NOT NULL,
                    purpose TEXT NOT NULL,
                    code TEXT NOT NULL,
                    expires_at TEXT NOT NULL,
                    used INTEGER NOT NULL DEFAULT 0,
                    attempts INTEGER NOT NULL DEFAULT 0,
                    created_at TEXT,
                    delivered_externally INTEGER NOT NULL DEFAULT 0
                );
                CREATE TABLE IF NOT EXISTS sessions (
                    token_hash TEXT PRIMARY KEY,
                    user_email TEXT NOT NULL,
                    created_at TEXT NOT NULL,
                    last_seen TEXT NOT NULL,
                    expires_at TEXT NOT NULL
                );
                CREATE TABLE IF NOT EXISTS sandboxes (
                    user_email TEXT PRIMARY KEY,
                    class_data_json TEXT NOT NULL,
                    updated_at TEXT NOT NULL
                );
                CREATE TABLE IF NOT EXISTS tasks (
                    id TEXT PRIMARY KEY,
                    user_email TEXT NOT NULL,
                    title TEXT NOT NULL,
                    subject TEXT NOT NULL,
                    priority TEXT NOT NULL,
                    due_date TEXT,
                    completed INTEGER NOT NULL DEFAULT 0,
                    created_at TEXT NOT NULL
                );
                CREATE TABLE IF NOT EXISTS sent_emails (
                    id TEXT PRIMARY KEY,
                    recipient_email TEXT NOT NULL,
                    subject TEXT NOT NULL,
                    verification_code TEXT NOT NULL,
                    provider TEXT NOT NULL,
                    status TEXT NOT NULL,
                    html_body TEXT NOT NULL,
                    external INTEGER NOT NULL DEFAULT 0,
                    created_at TEXT NOT NULL
                );
                CREATE TABLE IF NOT EXISTS gateway_config (
                    id INTEGER PRIMARY KEY CHECK (id = 1),
                    provider TEXT NOT NULL DEFAULT 'managed',
                    emailjs_service_id TEXT DEFAULT '',
                    emailjs_template_id TEXT DEFAULT '',
                    emailjs_public_key TEXT DEFAULT '',
                    resend_api_key TEXT DEFAULT '',
                    resend_from_email TEXT DEFAULT 'Apex Academy <onboarding@resend.dev>',
                    smtp_host TEXT DEFAULT '',
                    smtp_port TEXT DEFAULT '',
                    smtp_user TEXT DEFAULT '',
                    smtp_password TEXT DEFAULT '',
                    smtp_from TEXT DEFAULT '',
                    smtp_security TEXT DEFAULT ''
                );
                """
            )
            conn.execute("INSERT OR IGNORE INTO gateway_config (id, provider) VALUES (1, 'managed')")
            self._migrate_schema(conn)

    @staticmethod
    def _migrate_schema(conn: sqlite3.Connection) -> None:
        """Adds columns introduced after the first release to databases created by older builds."""
        wanted = {
            "users": [("failed_attempts", "INTEGER NOT NULL DEFAULT 0"), ("locked_until", "TEXT"), ("email_proven", "INTEGER NOT NULL DEFAULT 0")],
            "otps": [("attempts", "INTEGER NOT NULL DEFAULT 0"), ("created_at", "TEXT"), ("delivered_externally", "INTEGER NOT NULL DEFAULT 0")],
            "sent_emails": [("external", "INTEGER NOT NULL DEFAULT 0")],
            "gateway_config": [
                ("smtp_host", "TEXT DEFAULT ''"),
                ("smtp_port", "TEXT DEFAULT ''"),
                ("smtp_user", "TEXT DEFAULT ''"),
                ("smtp_password", "TEXT DEFAULT ''"),
                ("smtp_from", "TEXT DEFAULT ''"),
                ("smtp_security", "TEXT DEFAULT ''"),
            ],
        }
        for table, columns in wanted.items():
            existing = {row["name"] for row in conn.execute(f"PRAGMA table_info({table})")}
            for col_name, ddl in columns:
                if col_name not in existing:
                    conn.execute(f"ALTER TABLE {table} ADD COLUMN {col_name} {ddl}")

    def _seed_demo_accounts(self) -> None:
        # Demo logins use a published password; switch them off for real deployments.
        if not demo_accounts_enabled():
            return
        demos = [
            ("usr_teacher_01", "Prof. Marcus Holloway", "teacher@apex.edu", "faculty", "Faculty / Teacher", "Apex International Academy", None, "s_teacher_882"),
            ("usr_student_01", "Alexander Chen", "student@apex.edu", "student", "Student Candidate", "Apex International Academy", "2026-CS-101", "s_student_441"),
            ("usr_admin_01", "Dr. Evelyn Vance, Ph.D.", "admin@apex.edu", "admin", "School Administrator", "Apex International Academy", None, "s_admin_914"),
        ]
        now = datetime.now(timezone.utc).isoformat()
        with self._connect() as conn:
            for uid, name, email, role, rlabel, inst, roll, salt in demos:
                existing = conn.execute("SELECT id FROM users WHERE email = ?", (email,)).fetchone()
                if not existing:
                    pw_hash = hash_password("Password123!", salt)
                    conn.execute(
                        """
                        INSERT INTO users (id, name, email, role, role_label, institution, roll_no, salt, password_hash, is_verified, created_at)
                        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 1, ?)
                        """,
                        (uid, name, email, role, rlabel, inst, roll, salt, pw_hash, now),
                    )
                    user_dict = {"id": uid, "name": name, "email": email, "role": role, "institution": inst, "roll_no": roll}
                    self._provision_initial_sandbox(conn, user_dict)

    def _provision_initial_sandbox(self, conn: sqlite3.Connection, user: Dict[str, Any]) -> Dict[str, Any]:
        """Creates an isolated workspace and starter tasks tailored strictly to this account."""
        email = user["email"].lower()
        role = user.get("role", "student")
        name = user.get("name", "Student")
        inst = user.get("institution", "Apex International Academy")
        roll = user.get("roll_no") or "2026-ST-001"
        now_dt = datetime.now(timezone.utc)
        now = now_dt.isoformat()

        if email == "student@apex.edu":
            alex = copy.deepcopy(DEFAULT_COHORT_CLASS["students"][0])
            class_data = {**copy.deepcopy(DEFAULT_COHORT_CLASS), "id": "cls_alex", "name": "Alexander Chen - Portfolio", "students": [alex]}
            starter_tasks = [
                ("tsk_std_1", "Review World Literature Essay Feedback (Weakest Subject Focus)", "World Literature", "high", (now_dt + timedelta(days=1)).strftime("%Y-%m-%d"), 0),
                ("tsk_std_2", "Complete AP Physics C Lab Simulation Worksheet", "AP Physics C", "medium", (now_dt + timedelta(days=3)).strftime("%Y-%m-%d"), 0),
                ("tsk_std_3", "Submit Computer Science AI Project Documentation", "Computer Science & AI", "low", (now_dt + timedelta(days=4)).strftime("%Y-%m-%d"), 1),
            ]
        elif role in ("faculty", "admin"):
            class_data = copy.deepcopy(DEFAULT_COHORT_CLASS)
            if email != "teacher@apex.edu" and email != "admin@apex.edu":
                class_data["teacherName"] = name
                class_data["schoolName"] = inst
                class_data["name"] = f"{name}'s Classroom"
                class_data["students"] = [copy.deepcopy(DEFAULT_COHORT_CLASS["students"][0])]
            starter_tasks = [
                (f"tsk_{secrets.token_hex(4)}", "Verify & sign Fall Semester Report Cards", "Academic Administration", "high", (now_dt + timedelta(days=2)).strftime("%Y-%m-%d"), 0),
                (f"tsk_{secrets.token_hex(4)}", "Review cohort diagnostic metrics & weakest subject alerts", "Cohort Diagnostics", "medium", (now_dt + timedelta(days=4)).strftime("%Y-%m-%d"), 0),
            ]
        else:
            # Newly registered student gets an isolated clean workspace
            class_data = {
                "id": f"cls_{user['id']}",
                "name": f"{name} - Academic Workspace",
                "academicYear": "2026-2027",
                "term": "Current Semester Academic Term",
                "schoolName": inst,
                "principalName": "Dean of Academic Affairs",
                "teacherName": "Assigned Faculty Advisor",
                "gradingSystem": "standard",
                "passingPercentage": 40.0,
                "enableWeights": False,
                "reportCardTemplate": "ivy",
                "students": [
                    {
                        "id": f"std_{user['id']}",
                        "name": name,
                        "rollNo": roll,
                        "className": "Personal Academic Track",
                        "attendance": {"present": 96, "total": 100, "percentage": 96.0},
                        "subjects": [
                            {"id": 1, "name": "Mathematics", "obtained": 88.0, "max": 100.0, "credits": 4.0},
                            {"id": 2, "name": "Natural Sciences", "obtained": 82.0, "max": 100.0, "credits": 4.0},
                            {"id": 3, "name": "English & Literature", "obtained": 79.0, "max": 100.0, "credits": 3.0},
                            {"id": 4, "name": "Social Studies & History", "obtained": 91.0, "max": 100.0, "credits": 3.0},
                        ],
                    }
                ],
            }
            starter_tasks = [
                (f"tsk_{secrets.token_hex(4)}", "Customize your enrolled subjects & enter obtained scores", "Mathematics", "high", (now_dt + timedelta(days=2)).strftime("%Y-%m-%d"), 0),
                (f"tsk_{secrets.token_hex(4)}", "Review Strongest & Weakest diagnostics to set goals", "English & Literature", "medium", (now_dt + timedelta(days=4)).strftime("%Y-%m-%d"), 0),
            ]

        conn.execute(
            "INSERT OR REPLACE INTO sandboxes (user_email, class_data_json, updated_at) VALUES (?, ?, ?)",
            (email, json.dumps(class_data), now),
        )
        existing_tasks = conn.execute("SELECT COUNT(*) FROM tasks WHERE user_email = ?", (email,)).fetchone()[0]
        if existing_tasks == 0:
            for tid, title, subj, prio, due, comp in starter_tasks:
                conn.execute(
                    "INSERT INTO tasks (id, user_email, title, subject, priority, due_date, completed, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)",
                    (tid, email, title, subj, prio, due, comp, now),
                )
        return class_data

    # -------------------------------------------------------------------------
    # Gateway Config & Official Third-Party Email Dispatch
    # -------------------------------------------------------------------------

    @staticmethod
    def _setting(name: str) -> str:
        """Environment first, then Streamlit secrets (Streamlit also exports root-level secrets as env vars)."""
        value = os.environ.get(name, "").strip()
        if value:
            return value
        try:
            import streamlit as st

            # Reading st.secrets without a secrets.toml makes older Streamlit releases draw a red
            # "No secrets found" box on the page. load_if_toml_exists() is Streamlit's own silent probe.
            probe = getattr(st.secrets, "load_if_toml_exists", None)
            if callable(probe) and not probe():
                return ""
            return str(st.secrets.get(name, "") or "").strip()
        except Exception:
            return ""

    def get_gateway_config(self) -> Dict[str, str]:
        """Database settings, with empty fields filled from secrets / environment variables.

        If nothing was chosen in the database and secrets define a provider, that provider is used
        (priority: SMTP, Resend, EmailJS).
        """
        with self._connect() as conn:
            row = conn.execute("SELECT * FROM gateway_config WHERE id = 1").fetchone()
            cfg = dict(row) if row else {"provider": "managed"}
        fill = {
            "smtp_host": "SMTP_HOST",
            "smtp_port": "SMTP_PORT",
            "smtp_user": "SMTP_USER",
            "smtp_password": "SMTP_PASSWORD",
            "smtp_from": "SMTP_FROM",
            "smtp_security": "SMTP_SECURITY",
            "resend_api_key": "RESEND_API_KEY",
            "emailjs_service_id": "EMAILJS_SERVICE_ID",
            "emailjs_template_id": "EMAILJS_TEMPLATE_ID",
            "emailjs_public_key": "EMAILJS_PUBLIC_KEY",
        }
        for key, secret_name in fill.items():
            if not (cfg.get(key) or "").strip():
                value = self._setting(secret_name)
                if value:
                    cfg[key] = value
        from_override = self._setting("RESEND_FROM_EMAIL")
        if from_override:
            cfg["resend_from_email"] = from_override
        if cfg.get("provider", "managed") == "managed":
            for candidate in EXTERNAL_PROVIDERS:
                if not self._missing_fields({**cfg, "provider": candidate}):
                    cfg["provider"] = candidate
                    break
        return cfg

    def save_gateway_config(
        self,
        provider: str,
        emailjs_service_id: str = "",
        emailjs_template_id: str = "",
        emailjs_public_key: str = "",
        resend_api_key: str = "",
        resend_from_email: str = "Apex Academy <onboarding@resend.dev>",
        *,
        smtp_host: str = "",
        smtp_port: str = "",
        smtp_user: str = "",
        smtp_password: str = "",
        smtp_from: str = "",
        smtp_security: str = "",
    ) -> None:
        if provider not in ("managed", *EXTERNAL_PROVIDERS):
            raise ValueError(f"Unknown e-mail provider '{provider}'.")
        with self._connect() as conn:
            conn.execute(
                """
                UPDATE gateway_config
                SET provider = ?, emailjs_service_id = ?, emailjs_template_id = ?, emailjs_public_key = ?,
                    resend_api_key = ?, resend_from_email = ?,
                    smtp_host = ?, smtp_port = ?, smtp_user = ?, smtp_password = ?, smtp_from = ?, smtp_security = ?
                WHERE id = 1
                """,
                (
                    provider,
                    emailjs_service_id.strip(),
                    emailjs_template_id.strip(),
                    emailjs_public_key.strip(),
                    resend_api_key.strip(),
                    resend_from_email.strip() or "Apex Academy <onboarding@resend.dev>",
                    smtp_host.strip(),
                    str(smtp_port).strip(),
                    smtp_user.strip(),
                    smtp_password,
                    smtp_from.strip(),
                    smtp_security if smtp_security in ("starttls", "ssl", "none") else "",  # "" = pick from the port
                ),
            )

    @staticmethod
    def _missing_fields(cfg: Dict[str, str]) -> List[str]:
        """Human-readable names of the settings the selected provider still needs ([] = ready)."""
        provider = cfg.get("provider", "managed")
        if provider == "smtp":
            missing = [] if (cfg.get("smtp_host") or "").strip() else ["SMTP host"]
            if not ((cfg.get("smtp_from") or "").strip() or (cfg.get("smtp_user") or "").strip()):
                missing.append("From address (or SMTP user)")
            if (cfg.get("smtp_user") or "").strip() and not cfg.get("smtp_password"):
                missing.append("SMTP password")
            return missing
        if provider == "resend":
            return [] if (cfg.get("resend_api_key") or "").strip() else ["Resend API key"]
        if provider == "emailjs":
            names = (("emailjs_service_id", "EmailJS service ID"), ("emailjs_template_id", "EmailJS template ID"), ("emailjs_public_key", "EmailJS public key"))
            return [label for key, label in names if not (cfg.get(key) or "").strip()]
        return ["an e-mail provider"]

    # ---- provider transports: each returns None on success, or a human-readable reason it failed ----

    @staticmethod
    def _send_smtp(cfg: Dict[str, str], to_email: str, subject: str, html_body: str, text_body: str) -> Optional[str]:
        host = cfg["smtp_host"].strip()
        user = (cfg.get("smtp_user") or "").strip()
        security = (cfg.get("smtp_security") or "").strip().lower()
        try:
            port = int(str(cfg.get("smtp_port") or "").strip() or 0)
        except ValueError:
            return f"SMTP port '{cfg.get('smtp_port')}' is not a number (use 587 for STARTTLS or 465 for SSL)."
        if security not in ("starttls", "ssl", "none"):
            security = "ssl" if port == 465 else "starttls"
        port = port or (465 if security == "ssl" else 587)

        message = EmailMessage()
        message["Subject"] = subject
        message["From"] = (cfg.get("smtp_from") or "").strip() or user
        message["To"] = to_email
        message.set_content(text_body)
        message.add_alternative(html_body, subtype="html")

        try:
            context = ssl.create_default_context()
            client = smtplib.SMTP_SSL(host, port, timeout=SMTP_TIMEOUT_SECONDS, context=context) if security == "ssl" else smtplib.SMTP(host, port, timeout=SMTP_TIMEOUT_SECONDS)
            with client:
                client.ehlo()
                if security == "starttls":
                    client.starttls(context=context)
                    client.ehlo()
                if user:
                    client.login(user, cfg.get("smtp_password") or "")
                client.send_message(message)
        except smtplib.SMTPAuthenticationError as exc:
            hint = ""
            if "gmail" in host.lower() or "google" in host.lower() or "5.7.8" in str(exc) or "application-specific" in str(exc).lower():
                hint = " Gmail does not accept your normal password here: turn on 2-Step Verification, create an App Password at https://myaccount.google.com/apppasswords and use that 16-character password."
            return f"The mail server rejected the login for '{user}' ({exc.smtp_code}).{hint}"
        except smtplib.SMTPRecipientsRefused:
            return f"The mail server refused the recipient address {to_email}."
        except smtplib.SMTPSenderRefused as exc:
            return f"The mail server refused the From address '{message['From']}' ({exc.smtp_code}). It usually must be the account you log in with or a verified sender."
        except smtplib.SMTPNotSupportedError:
            return f"{host}:{port} does not support the selected security mode ('{security}'). Try 587 with STARTTLS or 465 with SSL."
        except smtplib.SMTPException as exc:
            return f"SMTP error: {exc}"
        except ssl.SSLError as exc:
            return f"TLS/SSL error talking to {host}:{port} ({exc.__class__.__name__}). Check the security mode matches the port (587 = STARTTLS, 465 = SSL)."
        except (socket.timeout, TimeoutError):
            return f"Timed out connecting to {host}:{port}. Check the host/port and that your network allows outgoing SMTP."
        except socket.gaierror:
            return f"Could not find the mail server '{host}'. Check the host name."
        except OSError as exc:
            return f"Could not connect to {host}:{port} ({exc.__class__.__name__}: {exc})."
        return None

    @staticmethod
    def _http_error_text(resp: Any) -> str:
        try:
            data = resp.json()
            detail = data.get("message") or data.get("error") or ""
        except Exception:
            detail = ""
        if not detail:
            detail = str(getattr(resp, "text", "") or "")
        return str(detail).strip()[:400]

    def _send_resend(self, cfg: Dict[str, str], to_email: str, subject: str, html_body: str) -> Optional[str]:
        try:
            resp = requests.post(
                "https://api.resend.com/emails",
                headers={"Authorization": f"Bearer {cfg['resend_api_key']}", "Content-Type": "application/json"},
                json={"from": cfg.get("resend_from_email") or "onboarding@resend.dev", "to": [to_email], "subject": subject, "html": html_body},
                timeout=10,
            )
        except requests.RequestException as exc:
            return f"Could not reach Resend ({exc.__class__.__name__})."
        if 200 <= resp.status_code < 300:
            return None
        detail = self._http_error_text(resp)
        lower = detail.lower()
        if resp.status_code in (401, 403) and ("domain" in lower or "testing emails" in lower or "own email" in lower):
            return (
                f"Resend refused: {detail} Until you verify a domain you own at resend.com/domains and send from an address on it, "
                "Resend only delivers to your own Resend account address. Use SMTP (e.g. a Gmail app password) for a personal project."
            )
        if resp.status_code in (400, 401, 403) and ("api key" in lower or "unauthorized" in lower or resp.status_code == 401):
            return f"Resend rejected the API key ({resp.status_code}). Create a new key at resend.com/api-keys."
        return f"Resend error {resp.status_code}: {detail}" if detail else f"Resend error {resp.status_code}."

    def _send_emailjs(self, cfg: Dict[str, str], to_email: str, to_name: str, code: str, subject: str, html_body: str, text_body: str) -> Optional[str]:
        params = {
            "to_email": to_email, "email": to_email, "to": to_email, "user_email": to_email, "recipient": to_email,
            "to_name": to_name, "name": to_name, "user_name": to_name,
            "verification_code": code, "code": code, "passcode": code, "otp": code,
            "expiry_minutes": OTP_TTL_MINUTES, "time": f"{OTP_TTL_MINUTES} minutes",
            "subject": subject, "message": text_body, "html": html_body, "app_name": "Apex Grade Studio",
        }
        try:
            resp = requests.post(
                "https://api.emailjs.com/api/v1.0/email/send",
                json={"service_id": cfg["emailjs_service_id"], "template_id": cfg["emailjs_template_id"], "user_id": cfg["emailjs_public_key"], "template_params": params},
                timeout=10,
            )
        except requests.RequestException as exc:
            return f"Could not reach EmailJS ({exc.__class__.__name__})."
        if 200 <= resp.status_code < 300:
            return None
        detail = self._http_error_text(resp)
        lower = detail.lower()
        if "non-browser" in lower:
            return "EmailJS blocks server-side calls by default. In EmailJS > Account > Security enable 'Allow EmailJS API for non-browser applications'."
        if "recipient" in lower and "empty" in lower:
            return "The EmailJS template has no recipient. Set the template's 'To Email' field to {{to_email}}."
        if resp.status_code == 400 and "public key" in lower:
            return "EmailJS rejected the Public Key. Copy it again from EmailJS > Account > General."
        if resp.status_code == 400:
            return f"EmailJS could not find that Service ID or Template ID ({detail})." if detail else "EmailJS could not find that Service ID or Template ID."
        if resp.status_code == 412 or "gmail_api" in lower or "invalid grant" in lower:
            return "EmailJS cannot use the connected email account (its login expired). Reconnect it in EmailJS > Email Services."
        return f"EmailJS error {resp.status_code}: {detail}" if detail else f"EmailJS error {resp.status_code}."

    def _dispatch_external(self, cfg: Dict[str, str], to_email: str, to_name: str, code: str, subject: str, html_body: str, text_body: str) -> Optional[str]:
        """Sends through the selected real provider. None = accepted by the provider, otherwise the reason it failed."""
        provider = cfg.get("provider")
        missing = self._missing_fields(cfg)
        if missing:
            return f"{PROVIDER_LABELS.get(provider, provider)} is selected but still needs: {', '.join(missing)}."
        if provider == "smtp":
            return self._send_smtp(cfg, to_email, subject, html_body, text_body)
        if provider == "resend":
            return self._send_resend(cfg, to_email, subject, html_body)
        if provider == "emailjs":
            return self._send_emailjs(cfg, to_email, to_name, code, subject, html_body, text_body)
        return "No e-mail provider is selected."

    def send_verification_email(self, recipient_email: str, recipient_name: str, code: str, purpose: str = "reset") -> Dict[str, Any]:
        """Sends an OTP through the configured provider (SMTP / Resend / EmailJS) or, in demo mode, the in-app inbox.

        The result says honestly what happened: external_sent is True only when a real provider accepted the
        message; otherwise `error` / `warning` explain why and the code goes to the demo inbox instead
        (unless APEX_REQUIRE_REAL_EMAIL is set). Codes sent through a real provider are NOT retained.
        """
        cfg = self.get_gateway_config()
        provider = cfg.get("provider", "managed")
        subject = f"{'Password Reset' if purpose == 'reset' else 'Account Verification'} Code: {code} | Apex Academic Portal"
        html_body = build_reset_email_html(recipient_name, code, purpose)
        text_body = (
            f"Your Apex Academic Portal {'password reset' if purpose == 'reset' else 'verification'} code is {code}. "
            f"It expires in {OTP_TTL_MINUTES} minutes. If you did not request it, you can ignore this message."
        )
        delivery_status = "Delivered (Managed Gateway)"
        external_sent = False
        warning = None
        error = None

        if provider in EXTERNAL_PROVIDERS:
            error = self._dispatch_external(cfg, recipient_email, recipient_name, code, subject, html_body, text_body)
            label = PROVIDER_LABELS[provider]
            if error is None:
                external_sent = True
                delivery_status = f"Delivered via {label}"
            else:
                warning = f"{label} could not send the email: {error}"
                if not require_real_email():
                    warning += " Fallback logged in the demo inbox."
                delivery_status = "Delivered (Fallback Inbox)"

        if require_real_email() and not external_sent:
            delivery_status = "Not delivered"
            warning = warning or EMAIL_NOT_CONFIGURED
        retain = not external_sent and not require_real_email()  # only the demo inbox keeps the code
        msg_id = f"msg_{secrets.token_hex(5)}"
        now = datetime.now(timezone.utc).isoformat()
        stored_subject = subject if retain else subject.replace(code, "******")
        stored_code = code if retain else ""
        stored_body = html_body if retain else "(Delivered through an external provider or withheld; the message body is not retained.)"
        with self._connect() as conn:
            conn.execute(
                "INSERT INTO sent_emails (id, recipient_email, subject, verification_code, provider, status, html_body, external, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)",
                (msg_id, recipient_email.lower(), stored_subject, stored_code, provider, delivery_status, stored_body, 0 if retain else 1, now),
            )
            if external_sent:
                # proof that whoever enters this code can read the mailbox (see email_proven / is_superadmin)
                conn.execute("UPDATE otps SET delivered_externally = 1 WHERE email = ? AND code = ? AND used = 0", (recipient_email.lower(), code))
            self._prune(conn)
        return {
            "success": True,
            "message_id": msg_id,
            "provider": provider,
            "status": delivery_status,
            "external_sent": external_sent,
            "warning": warning,
            "error": error,
        }

    def send_test_email(self, to_email: str) -> Dict[str, Any]:
        """Sends a harmless test message through the real provider so an admin can confirm delivery works."""
        norm = (to_email or "").strip().lower()
        if len(norm) > 254 or not re.match(r"^[^\s@]+@[^\s@]+\.[^\s@]+$", norm):
            return {"success": False, "message": "Enter a valid recipient address."}
        cfg = self.get_gateway_config()
        provider = cfg.get("provider", "managed")
        if provider not in EXTERNAL_PROVIDERS:
            return {"success": False, "message": "No real e-mail provider is selected (demo mode never sends e-mail). Choose SMTP, Resend or EmailJS and save first."}
        label = PROVIDER_LABELS[provider]
        subject = "Apex Grade Studio: e-mail delivery test"
        html_body = build_reset_email_html("Administrator", "TEST", "test")
        text_body = "This is a test message from Apex Grade Studio. If you can read it, e-mail delivery works."
        error = self._dispatch_external(cfg, norm, "Administrator", "TEST", subject, html_body, text_body)
        if error:
            return {"success": False, "provider": provider, "message": f"{label} failed: {error}"}
        return {"success": True, "provider": provider, "message": f"{label} accepted the message for {norm}. Check that inbox (and the spam folder)."}

    def gateway_is_live(self) -> bool:
        """True when a real provider (Resend / EmailJS) is fully configured."""
        cfg = self.get_gateway_config()
        return cfg.get("provider") in EXTERNAL_PROVIDERS and not self._missing_fields(cfg)

    def _email_blocked(self) -> Optional[Dict[str, Any]]:
        if require_real_email() and not self.gateway_is_live():
            return {"success": False, "message": EMAIL_NOT_CONFIGURED}
        return None

    def get_sent_emails(self, recipient_email: str, limit: int = 30) -> List[Dict[str, Any]]:
        """Managed-inbox messages for ONE recipient. Externally delivered mail is never listed."""
        norm = (recipient_email or "").strip().lower()
        if not norm:
            return []
        with self._connect() as conn:
            rows = conn.execute(
                "SELECT * FROM sent_emails WHERE recipient_email = ? AND external = 0 ORDER BY created_at DESC, rowid DESC LIMIT ?",
                (norm, int(limit)),
            ).fetchall()
            return [dict(r) for r in rows]

    # -------------------------------------------------------------------------
    # Authentication: Sign In, Sign Up + OTP, Forgot Password Reset
    # -------------------------------------------------------------------------

    @staticmethod
    def _public_user(row: sqlite3.Row) -> Dict[str, Any]:
        hidden = ("password_hash", "salt", "failed_attempts", "locked_until")
        user = {k: row[k] for k in row.keys() if k not in hidden}
        user["email_proven"] = bool(user.get("email_proven"))
        return user

    @staticmethod
    def _otp_response(email: str, code: str, delivery: Dict[str, Any]) -> Dict[str, Any]:
        """The code is only echoed back in demo mode (no real provider delivered it, real e-mail not required)."""
        return {
            "success": True,
            "requires_verification": True,
            "email": email,
            "otp_code": None if (delivery.get("external_sent") or require_real_email()) else code,
            "delivery": delivery,
        }

    @staticmethod
    def _neutral_response(email: str) -> Dict[str, Any]:
        """Same shape as a real send, returned for addresses that must not be revealed as (un)registered."""
        return {
            "success": True,
            "requires_verification": True,
            "email": email,
            "otp_code": None,
            "delivery": {"success": True, "external_sent": False, "generic": True, "provider": None, "error": None, "warning": None},
        }

    @staticmethod
    def _prune(conn: sqlite3.Connection) -> None:
        """Keeps the tables small: expired codes, old demo-inbox mail and dead sessions are removed."""
        now = datetime.now(timezone.utc)
        conn.execute("DELETE FROM otps WHERE expires_at < ?", ((now - timedelta(days=1)).isoformat(),))
        conn.execute("DELETE FROM sent_emails WHERE created_at < ?", ((now - timedelta(days=7)).isoformat(),))
        conn.execute("DELETE FROM sessions WHERE expires_at < ?", (now.isoformat(),))

    @staticmethod
    def _send_limit_message(conn: sqlite3.Connection, email: str, purpose: str) -> Optional[str]:
        """Why another code must not be sent right now (cooldown or hourly cap), else None."""
        now = datetime.now(timezone.utc)
        last = conn.execute("SELECT created_at FROM otps WHERE email = ? AND purpose = ? AND created_at IS NOT NULL ORDER BY id DESC LIMIT 1", (email, purpose)).fetchone()
        if last:
            age = (now - datetime.fromisoformat(last["created_at"])).total_seconds()
            if age < OTP_RESEND_COOLDOWN_SECONDS:
                wait = int(OTP_RESEND_COOLDOWN_SECONDS - age) + 1
                return f"A code was sent a moment ago. Check your inbox (and spam folder), or wait {wait} seconds to request another."
        recent = conn.execute("SELECT COUNT(*) FROM otps WHERE email = ? AND created_at > ?", (email, (now - timedelta(hours=1)).isoformat())).fetchone()[0]
        if recent >= OTP_MAX_PER_HOUR:
            return "Too many codes were requested for this address. Please try again in an hour."
        return None

    @staticmethod
    def _note_attempt(conn: sqlite3.Connection, email: str, purpose: str) -> None:
        """Counts a request for an address with no account, so it is throttled exactly like a real one."""
        stamp = datetime.now(timezone.utc).isoformat()
        conn.execute("INSERT INTO otps (email, purpose, code, expires_at, used, attempts, created_at) VALUES (?, ?, '', ?, 1, 0, ?)", (email, purpose, stamp, stamp))

    def _issue_otp(self, conn: sqlite3.Connection, email: str, purpose: str) -> str:
        """Creates a fresh 6-digit code and revokes any older unused code for the same purpose."""
        conn.execute("UPDATE otps SET used = 1 WHERE email = ? AND purpose = ? AND used = 0", (email, purpose))
        code = f"{secrets.randbelow(900000) + 100000}"
        now = datetime.now(timezone.utc)
        conn.execute(
            "INSERT INTO otps (email, purpose, code, expires_at, used, attempts, created_at) VALUES (?, ?, ?, ?, 0, 0, ?)",
            (email, purpose, code, (now + timedelta(minutes=OTP_TTL_MINUTES)).isoformat(), now.isoformat()),
        )
        self._prune(conn)
        return code

    @staticmethod
    def _check_otp(conn: sqlite3.Connection, email: str, purpose: str, code: str) -> Tuple[Optional[str], bool]:
        """Validates and spends a code. Returns (error message or None, True if that code was really e-mailed).

        Wrong guesses are counted and the code is revoked after MAX_OTP_ATTEMPTS.
        """
        otp = conn.execute(
            "SELECT * FROM otps WHERE email = ? AND purpose = ? AND used = 0 ORDER BY id DESC LIMIT 1",
            (email, purpose),
        ).fetchone()
        if not otp:
            return "No active verification code found. Request a new code.", False
        if datetime.now(timezone.utc) > datetime.fromisoformat(otp["expires_at"]):
            return "Verification code expired. Request a new code.", False
        if not hmac.compare_digest(otp["code"].encode("utf-8"), (code or "").strip().encode("utf-8")):
            attempts = (otp["attempts"] or 0) + 1
            if attempts >= MAX_OTP_ATTEMPTS:
                conn.execute("UPDATE otps SET attempts = ?, used = 1 WHERE id = ?", (attempts, otp["id"]))
                return "Too many incorrect attempts. Request a new code.", False
            conn.execute("UPDATE otps SET attempts = ? WHERE id = ?", (attempts, otp["id"]))
            return f"Incorrect 6-digit verification code ({MAX_OTP_ATTEMPTS - attempts} attempt(s) left).", False
        conn.execute("UPDATE otps SET used = 1 WHERE id = ?", (otp["id"],))
        return None, bool(otp["delivered_externally"])

    # -------------------------------------------------------------------------
    # Persistent sign-in (survives a browser refresh) and administrator rights
    # -------------------------------------------------------------------------

    @staticmethod
    def _token_hash(token: str) -> str:
        return hashlib.sha256(token.encode("utf-8")).hexdigest()

    def create_session(self, email: str) -> str:
        """Server-side session; only a hash of the returned token is stored."""
        token = secrets.token_urlsafe(32)
        now = datetime.now(timezone.utc)
        with self._connect() as conn:
            self._prune(conn)
            conn.execute(
                "INSERT INTO sessions (token_hash, user_email, created_at, last_seen, expires_at) VALUES (?, ?, ?, ?, ?)",
                (self._token_hash(token), (email or "").strip().lower(), now.isoformat(), now.isoformat(), (now + timedelta(days=SESSION_MAX_DAYS)).isoformat()),
            )
        return token

    def resume_session(self, token: str) -> Optional[Dict[str, Any]]:
        """The signed-in user for a session token, or None if it is unknown, expired, idle too long or revoked."""
        if not token or len(token) > 200:
            return None
        digest = self._token_hash(token)
        now = datetime.now(timezone.utc)
        with self._connect() as conn:
            row = conn.execute("SELECT * FROM sessions WHERE token_hash = ?", (digest,)).fetchone()
            if not row:
                return None
            idle = now - datetime.fromisoformat(row["last_seen"])
            if now > datetime.fromisoformat(row["expires_at"]) or idle > timedelta(hours=SESSION_IDLE_HOURS):
                conn.execute("DELETE FROM sessions WHERE token_hash = ?", (digest,))
                return None
            user = conn.execute("SELECT * FROM users WHERE email = ?", (row["user_email"],)).fetchone()
            if not user or not user["is_verified"]:
                conn.execute("DELETE FROM sessions WHERE token_hash = ?", (digest,))
                return None
            if idle > timedelta(minutes=5):
                conn.execute("UPDATE sessions SET last_seen = ? WHERE token_hash = ?", (now.isoformat(), digest))
            return self._public_user(user)

    def end_session(self, token: str) -> None:
        if token:
            with self._connect() as conn:
                conn.execute("DELETE FROM sessions WHERE token_hash = ?", (self._token_hash(token),))

    def end_all_sessions(self, email: str) -> None:
        with self._connect() as conn:
            conn.execute("DELETE FROM sessions WHERE user_email = ?", ((email or "").strip().lower(),))

    def superadmin_emails(self) -> set:
        return {item.strip().lower() for item in self._setting("APEX_SUPERADMINS").split(",") if item.strip()}

    def is_superadmin(self, email: str) -> bool:
        """Listed in APEX_SUPERADMINS AND has proven the mailbox by entering a code that was really e-mailed.

        Without the second condition anyone could register a listed address first (demo mode shows codes on
        screen) and gain control of the server-wide e-mail settings.
        """
        norm = (email or "").strip().lower()
        if norm not in self.superadmin_emails():
            return False
        with self._connect() as conn:
            row = conn.execute("SELECT is_verified, email_proven FROM users WHERE email = ?", (norm,)).fetchone()
        return bool(row and row["is_verified"] and row["email_proven"])

    # -------------------------------------------------------------------------
    # Authentication
    # -------------------------------------------------------------------------

    def sign_in(self, email: str, password: str) -> Dict[str, Any]:
        norm_email = (email or "").strip().lower()
        if not norm_email or not password:
            return {"success": False, "message": "Email and password are required."}
        invalid = {"success": False, "message": "Invalid email or password."}
        if len(norm_email) > 254 or len(password) > 1024:
            return invalid
        with self._connect() as conn:
            user = conn.execute("SELECT * FROM users WHERE email = ?", (norm_email,)).fetchone()
            if not user:
                hash_password(password, "s_decoy_not_a_user")  # same cost as a real check: no timing tell
                return invalid  # identical wording whether or not the address is registered

            now = datetime.now(timezone.utc)
            if user["locked_until"]:
                until = datetime.fromisoformat(user["locked_until"])
                if now < until:
                    minutes = max(1, int((until - now).total_seconds() // 60) + 1)
                    return {
                        "success": False,
                        "locked": True,
                        "message": f"Too many failed attempts. Try again in about {minutes} minute(s) or use Forgot Password.",
                    }

            expected = hash_password(password, user["salt"])
            if not hmac.compare_digest(expected, user["password_hash"]):
                failed = (user["failed_attempts"] or 0) + 1
                if failed >= MAX_LOGIN_ATTEMPTS:
                    lock_until = (now + timedelta(minutes=LOGIN_LOCK_MINUTES)).isoformat()
                    conn.execute("UPDATE users SET failed_attempts = 0, locked_until = ? WHERE id = ?", (lock_until, user["id"]))
                    return {
                        "success": False,
                        "locked": True,
                        "message": f"Too many failed attempts. Account locked for {LOGIN_LOCK_MINUTES} minutes.",
                    }
                conn.execute("UPDATE users SET failed_attempts = ? WHERE id = ?", (failed, user["id"]))
                return invalid

            if user["failed_attempts"] or user["locked_until"]:
                conn.execute("UPDATE users SET failed_attempts = 0, locked_until = NULL WHERE id = ?", (user["id"],))
            if not user["is_verified"]:
                return {"success": False, "requires_verification": True, "email": norm_email, "message": "Account email is not verified yet."}
            return {"success": True, "user": self._public_user(user)}

    def sign_up(self, name: str, email: str, password: str, role: str = "student", institution: str = "Apex International Academy", roll_no: str = "") -> Dict[str, Any]:
        clean_name = (name or "").strip()
        norm_email = (email or "").strip().lower()
        if len(clean_name) < 2:
            return {"success": False, "message": "Full name must be at least 2 characters."}
        if len(clean_name) > 120:
            return {"success": False, "message": "Full name must be at most 120 characters."}
        if len(norm_email) > 254 or not EMAIL_PATTERN.match(norm_email):
            return {"success": False, "message": "Please provide a valid email address."}
        pw_check = evaluate_password_strength(password or "")
        if not pw_check["is_valid"]:
            return {"success": False, "message": f"Password must be 8-{MAX_PASSWORD_LENGTH} characters and mix letters with a number, symbol or capital."}

        blocked = self._email_blocked()
        if blocked:
            return blocked
        role_clean = role if role in ("student", "faculty", "admin") else "student"
        role_label = {"faculty": "Faculty / Teacher", "admin": "School Administrator"}.get(role_clean, "Student Candidate")
        inst = ((institution or "").strip() or "Apex International Academy")[:120]
        roll = (roll_no or "").strip()[:40]
        uid = f"usr_{secrets.token_hex(5)}"
        salt = f"s_{secrets.token_hex(6)}"
        pw_hash = hash_password(password, salt)
        now = datetime.now(timezone.utc).isoformat()

        with self._connect() as conn:
            existing = conn.execute("SELECT is_verified FROM users WHERE email = ?", (norm_email,)).fetchone()
            if existing and existing["is_verified"]:
                return {"success": False, "message": "An account with this email already exists."}
            limit = self._send_limit_message(conn, norm_email, "signup")
            if limit:
                return {"success": False, "throttled": True, "message": limit}
            if existing:
                # A registered-but-never-verified address is not "taken": whoever can read that inbox wins.
                # (Otherwise anyone could squat on another person's address.)
                conn.execute("DELETE FROM users WHERE email = ?", (norm_email,))
                conn.execute("DELETE FROM sessions WHERE user_email = ?", (norm_email,))
            conn.execute(
                """
                INSERT INTO users (id, name, email, role, role_label, institution, roll_no, salt, password_hash, is_verified, created_at)
                VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 0, ?)
                """,
                (uid, clean_name, norm_email, role_clean, role_label, inst, roll or None, salt, pw_hash, now),
            )
            self._provision_initial_sandbox(
                conn,
                {"id": uid, "name": clean_name, "email": norm_email, "role": role_clean, "institution": inst, "roll_no": roll},
            )
            otp_code = self._issue_otp(conn, norm_email, "signup")

        delivery = self.send_verification_email(norm_email, clean_name, otp_code, purpose="signup")
        return self._otp_response(norm_email, otp_code, delivery)

    def resend_signup_otp(self, email: str) -> Dict[str, Any]:
        """Issues a fresh sign-up code. Unknown and already-verified addresses get the same neutral answer."""
        blocked = self._email_blocked()
        if blocked:
            return blocked
        norm_email = (email or "").strip().lower()
        with self._connect() as conn:
            limit = self._send_limit_message(conn, norm_email, "signup")
            if limit:
                return {"success": False, "throttled": True, "message": limit}
            user = conn.execute("SELECT * FROM users WHERE email = ?", (norm_email,)).fetchone()
            if not user or user["is_verified"]:
                self._note_attempt(conn, norm_email, "signup")
                return self._neutral_response(norm_email)
            otp_code = self._issue_otp(conn, norm_email, "signup")
            user_name = user["name"]
        delivery = self.send_verification_email(norm_email, user_name, otp_code, purpose="signup")
        return self._otp_response(norm_email, otp_code, delivery)

    def verify_signup_otp(self, email: str, code: str) -> Dict[str, Any]:
        norm_email = (email or "").strip().lower()
        with self._connect() as conn:
            error, proven = self._check_otp(conn, norm_email, "signup", code)
            if error:
                return {"success": False, "message": error}
            conn.execute("UPDATE users SET is_verified = 1, email_proven = CASE WHEN ? THEN 1 ELSE email_proven END WHERE email = ?", (1 if proven else 0, norm_email))
            user = conn.execute("SELECT * FROM users WHERE email = ?", (norm_email,)).fetchone()
            if not user:
                return {"success": False, "message": "No active verification code found. Request a new code."}
            return {"success": True, "user": self._public_user(user)}

    def request_password_reset(self, email: str) -> Dict[str, Any]:
        """Sends a reset code. Registered and unregistered addresses get the same answer, so this cannot be
        used to find out who has an account."""
        blocked = self._email_blocked()
        if blocked:
            return blocked
        norm_email = (email or "").strip().lower()
        if len(norm_email) > 254 or not EMAIL_PATTERN.match(norm_email):
            return {"success": False, "message": "Please provide a valid email address."}
        with self._connect() as conn:
            limit = self._send_limit_message(conn, norm_email, "reset")
            if limit:
                return {"success": False, "throttled": True, "message": limit}
            user = conn.execute("SELECT * FROM users WHERE email = ?", (norm_email,)).fetchone()
            if not user:
                self._note_attempt(conn, norm_email, "reset")
                return self._neutral_response(norm_email)
            otp_code = self._issue_otp(conn, norm_email, "reset")
            user_name = user["name"]

        delivery = self.send_verification_email(norm_email, user_name, otp_code, purpose="reset")
        return self._otp_response(norm_email, otp_code, delivery)

    def reset_password(self, email: str, code: str, new_password: str) -> Dict[str, Any]:
        norm_email = (email or "").strip().lower()
        pw_check = evaluate_password_strength(new_password or "")
        if not pw_check["is_valid"]:
            return {"success": False, "message": f"New password must be 8-{MAX_PASSWORD_LENGTH} characters and mix letters with a number, symbol or capital."}

        with self._connect() as conn:
            error, proven = self._check_otp(conn, norm_email, "reset", code)
            if error:
                return {"success": False, "message": error}
            new_salt = f"s_{secrets.token_hex(6)}"
            new_hash = hash_password(new_password, new_salt)
            conn.execute(
                "UPDATE users SET salt = ?, password_hash = ?, is_verified = 1, failed_attempts = 0, locked_until = NULL, "
                "email_proven = CASE WHEN ? THEN 1 ELSE email_proven END WHERE email = ?",
                (new_salt, new_hash, 1 if proven else 0, norm_email),
            )
            conn.execute("DELETE FROM sessions WHERE user_email = ?", (norm_email,))  # old logins end with the old password
        return {"success": True, "message": "Password reset successfully."}

    # -------------------------------------------------------------------------
    # Multi-Tenant Sandboxed Workspace & Isolated Task CRUD
    # -------------------------------------------------------------------------

    def get_user_sandbox(self, user: Dict[str, Any]) -> Dict[str, Any]:
        email = user["email"].lower()
        with self._connect() as conn:
            row = conn.execute("SELECT class_data_json FROM sandboxes WHERE user_email = ?", (email,)).fetchone()
            if row:
                return json.loads(row["class_data_json"])
            return self._provision_initial_sandbox(conn, user)

    def save_user_sandbox(self, user_email: str, class_data: Dict[str, Any]) -> None:
        now = datetime.now(timezone.utc).isoformat()
        with self._connect() as conn:
            conn.execute(
                "INSERT OR REPLACE INTO sandboxes (user_email, class_data_json, updated_at) VALUES (?, ?, ?)",
                (user_email.lower(), json.dumps(class_data), now),
            )

    def get_user_tasks(self, user_email: str) -> List[Dict[str, Any]]:
        with self._connect() as conn:
            rows = conn.execute(
                "SELECT * FROM tasks WHERE user_email = ? ORDER BY completed ASC, created_at DESC, rowid DESC",
                (user_email.lower(),),
            ).fetchall()
            return [{**dict(r), "completed": bool(r["completed"])} for r in rows]

    def add_user_task(self, user_email: str, title: str, subject: str = "General Academic", priority: str = "medium", due_date: str = "") -> Dict[str, Any]:
        clean_title = (title or "").strip()[:200]
        if not clean_title:
            raise ValueError("Task title cannot be empty.")
        clean_subject = (subject or "").strip()[:80] or "General Academic"
        priority = priority if priority in ("high", "medium", "low") else "medium"
        due_date = (due_date or "").strip()
        if due_date:
            try:
                datetime.strptime(due_date, "%Y-%m-%d")
            except ValueError:
                raise ValueError("Due date must use the YYYY-MM-DD format.") from None
        tid = f"tsk_{secrets.token_hex(5)}"
        now = datetime.now(timezone.utc).isoformat()
        with self._connect() as conn:
            if conn.execute("SELECT COUNT(*) FROM tasks WHERE user_email = ?", (user_email.lower(),)).fetchone()[0] >= MAX_TASKS_PER_USER:
                raise ValueError(f"You already have {MAX_TASKS_PER_USER} tasks. Delete some before adding more.")
            conn.execute(
                "INSERT INTO tasks (id, user_email, title, subject, priority, due_date, completed, created_at) VALUES (?, ?, ?, ?, ?, ?, 0, ?)",
                (tid, user_email.lower(), clean_title, clean_subject, priority, due_date, now),
            )
        return {"id": tid, "user_email": user_email.lower(), "title": clean_title, "subject": clean_subject, "priority": priority, "due_date": due_date, "completed": False}

    def toggle_user_task(self, user_email: str, task_id: str) -> bool:
        with self._connect() as conn:
            row = conn.execute("SELECT completed FROM tasks WHERE id = ? AND user_email = ?", (task_id, user_email.lower())).fetchone()
            if not row:
                return False
            next_val = 0 if row["completed"] else 1
            conn.execute("UPDATE tasks SET completed = ? WHERE id = ? AND user_email = ?", (next_val, task_id, user_email.lower()))
            return True

    def delete_user_task(self, user_email: str, task_id: str) -> bool:
        with self._connect() as conn:
            cur = conn.execute("DELETE FROM tasks WHERE id = ? AND user_email = ?", (task_id, user_email.lower()))
            return cur.rowcount > 0


# =============================================================================
# 4. OFFICIAL PRINTABLE HTML REPORT CARD & INLINE SVG QR GENERATOR
# =============================================================================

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
