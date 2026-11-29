#!/usr/bin/env python3
"""
Student Grade & Report Card Generator (Pro Edition)
===================================================
Production-Grade Python Application demonstrating:
  1. Input validation & defensive error handling (try/except, boundary checks).
  2. Core programming logic: loops, conditional branches (if/elif/else), functions, and data structures.
  3. Mathematical grade & GPA calculations, weighted credits, and cohort statistics.
  4. Challenge Feature: Identifying student strongest and weakest subjects with diagnostic advice.
  5. Classroom Roster Mode & CSV Gradebook generation.

Author: Antigravity Assistant
Course: AI-Assisted Software Development - Project 1
"""

import sys
import hashlib
import json
import math
from datetime import date
from typing import List, Dict, Any, Tuple, Optional


# ============================================================================
# 1. GRADING SCALE & CONSTANTS
# ============================================================================

GRADE_SCALE = [
    (90.0, "A+", 4.0, "Outstanding", "Exceptional mastery of concepts. Keep up the brilliant work!"),
    (80.0, "A",  3.7, "Excellent",   "Demonstrates strong understanding and consistent effort."),
    (70.0, "B",  3.0, "Very Good",   "Good grasp of core concepts with steady academic performance."),
    (60.0, "C",  2.0, "Good",        "Satisfactory performance. With a bit more effort, higher grades are achievable."),
    (50.0, "D",  1.0, "Pass",        "Meets minimum standard expectations. Regular revision is recommended."),
    (40.0, "E",  0.7, "Marginal",    "Borderline pass. Immediate remedial support is advised."),
    (0.0,  "F",  0.0, "Fail",        "Has not met passing criteria. Re-evaluation and focused tutoring needed.")
]

PASSING_PERCENTAGE = 40.0
MAX_SUBJECTS = 30


def round_half_up(value: float, digits: int = 2) -> float:
    """Round half-up (2.675 -> 2.68) instead of Python's float/banker's rounding (2.67)."""
    factor = 10 ** digits
    return math.floor(value * factor + 0.5 + 1e-9) / factor


# ============================================================================
# 2. COMPUTATIONAL & EVALUATION FUNCTIONS
# ============================================================================

def get_grade_info(percentage: float) -> Tuple[str, float, str, str]:
    """
    Evaluates letter grade, GPA, performance tier, and teacher remarks.
    Demonstrates multi-branch conditional logic (if / elif / else).
    """
    pct = max(0.0, min(100.0, float(percentage)))
    for min_score, grade, gpa, label, remarks in GRADE_SCALE:
        if pct >= min_score:
            return grade, gpa, label, remarks
    return "F", 0.0, "Fail", "Has not met passing criteria."


def evaluate_subject(name: str, obtained: float, max_marks: float = 100.0, credits: float = 1.0) -> Dict[str, Any]:
    """
    Computes percentage, letter grade, and pass/fail for an individual subject.
    Demonstrates defensive math (zero division guard), credit weighting and input validation:
    negative marks, marks above the maximum and non-positive maximums are rejected with ValueError.
    """
    if max_marks is None or max_marks <= 0:
        raise ValueError(f"Max marks for '{name}' must be greater than 0 (got {max_marks}).")
    if obtained is None or obtained < 0:
        raise ValueError(f"Marks obtained in '{name}' cannot be negative (got {obtained}).")
    if obtained > max_marks:
        raise ValueError(f"Marks obtained in '{name}' ({obtained}) cannot exceed the maximum ({max_marks}).")

    percentage = obtained / max_marks * 100.0
    grade, gpa, label, _ = get_grade_info(percentage)
    is_passed = percentage >= PASSING_PERCENTAGE

    return {
        "name": name.strip(),
        "obtained": round_half_up(obtained),
        "max": round_half_up(max_marks),
        "credits": round_half_up(max(0.1, float(credits))),
        "percentage": round_half_up(percentage),
        "grade": grade,
        "gpa": gpa,
        "label": label,
        "is_passed": is_passed
    }


def identify_strongest_and_weakest(subjects: List[Dict[str, Any]], overall_pct: float = 0.0) -> Dict[str, Any]:
    """
    Challenge Feature:
    Identifies the student's highest and lowest performing subjects based on percentage.
    Calculates score deficits, personal mean deviation, and actionable study plans.
    """
    if not subjects:
        return {
            "strongest": [], "weakest": [], "is_uniform": False,
            "highest_pct": 0.0, "lowest_pct": 0.0, "spread": 0.0
        }

    for s in subjects:
        s["deviation"] = round_half_up(s["percentage"] - overall_pct)

    if len(subjects) == 1:
        return {
            "strongest": [subjects[0]],
            "weakest": [subjects[0]],
            "is_uniform": True,
            "highest_pct": subjects[0]["percentage"],
            "lowest_pct": subjects[0]["percentage"],
            "spread": 0.0
        }

    max_pct = max(s["percentage"] for s in subjects)
    min_pct = min(s["percentage"] for s in subjects)
    is_uniform = abs(max_pct - min_pct) < 1e-4

    strongest = [s for s in subjects if abs(s["percentage"] - max_pct) < 1e-4]
    weakest = [s for s in subjects if abs(s["percentage"] - min_pct) < 1e-4]

    return {
        "strongest": strongest,
        "weakest": weakest,
        "highest_pct": max_pct,
        "lowest_pct": min_pct,
        "is_uniform": is_uniform,
        "spread": round_half_up(max_pct - min_pct)
    }


def compute_verification_code(student_info: Dict[str, Any], subjects: List[Dict[str, Any]], overall_pct: float) -> str:
    """
    Tamper-evident code: a SHA-256 digest of the student's identity and every subject's marks,
    so changing any mark, name or roll number changes the code (the same record always gives the same code).
    """
    canonical = json.dumps(
        {
            "roll": str(student_info.get("roll", "")).strip(),
            "name": str(student_info.get("name", "")).strip().lower(),
            "pct": overall_pct,
            "subjects": [[s["name"], s["obtained"], s["max"]] for s in subjects],
        },
        sort_keys=True,
    )
    digest = hashlib.sha256(canonical.encode("utf-8")).hexdigest().upper()
    return f"REP-{digest[0:4]}-{digest[4:8]}-{digest[8:12]}"


def generate_overall_report(student_info: Dict[str, Any], raw_subjects: List[Dict[str, Any]]) -> Dict[str, Any]:
    """
    Aggregates subject data, computes overall stats, weighted GPA, and pass status.
    Demonstrates loops and dictionary mapping.
    """
    if not raw_subjects:
        raise ValueError("At least one subject is required to generate a report card.")
    names = [s["name"].strip().lower() for s in raw_subjects]
    if len(set(names)) != len(names):
        raise ValueError("Duplicate subject names are not allowed in one report card.")

    evaluated_subjects = [
        evaluate_subject(s["name"], s["obtained"], s.get("max", 100.0), s.get("credits", 1.0))
        for s in raw_subjects
    ]

    total_obtained = sum(s["obtained"] for s in evaluated_subjects)
    total_max = sum(s["max"] for s in evaluated_subjects)
    total_weighted_gpa = sum(s["gpa"] * s["credits"] for s in evaluated_subjects)
    total_credits = sum(s["credits"] for s in evaluated_subjects)

    overall_pct = (total_obtained / total_max * 100.0) if total_max > 0 else 0.0
    overall_pct = round_half_up(overall_pct)

    grade, _, label, remarks = get_grade_info(overall_pct)
    weighted_gpa = round_half_up(total_weighted_gpa / total_credits) if total_credits > 0 else 0.0

    failed_subjects = [s for s in evaluated_subjects if not s["is_passed"]]
    failed_count = len(failed_subjects)

    if overall_pct >= 75.0 and failed_count == 0:
        status = "PASSED WITH DISTINCTION"
    elif failed_count == 0 and overall_pct >= PASSING_PERCENTAGE:
        status = "PASSED"
    elif failed_count == 1:
        status = f"COMPARTMENT / CONDITIONAL PASS (Failed in {failed_subjects[0]['name']})"
    else:
        status = f"FAILED (Failed in {failed_count} subjects)"

    insights = identify_strongest_and_weakest(evaluated_subjects, overall_pct)

    return {
        "student": student_info,
        "subjects": evaluated_subjects,
        "total_obtained": round_half_up(total_obtained),
        "total_max": round_half_up(total_max),
        "total_credits": round(total_credits, 1),
        "overall_percentage": overall_pct,
        "overall_grade": grade,
        "weighted_gpa": weighted_gpa,
        "performance_tier": label,
        "remarks": remarks,
        "status": status,
        "is_passed": failed_count == 0 and overall_pct >= PASSING_PERCENTAGE,
        "insights": insights,
        "verification_code": compute_verification_code(student_info, evaluated_subjects, overall_pct)
    }


def compute_cohort_analytics(reports: List[Dict[str, Any]]) -> Dict[str, Any]:
    """Computes classroom cohort metrics."""
    if not reports:
        return {}
    scores = sorted(r["overall_percentage"] for r in reports)
    avg = round_half_up(sum(scores) / len(scores))
    mid = len(scores) // 2
    median = scores[mid] if len(scores) % 2 != 0 else round_half_up((scores[mid - 1] + scores[mid]) / 2)
    passed = sum(1 for r in reports if r["is_passed"])
    pass_rate = round_half_up((passed / len(reports)) * 100, 1)

    return {
        "count": len(reports),
        "average": avg,
        "median": median,
        "pass_rate": pass_rate,
        "highest": scores[-1],
        "lowest": scores[0]
    }


# ============================================================================
# 3. INPUT VALIDATION & ERROR HANDLING FUNCTIONS
# ============================================================================

def prompt_non_empty_string(prompt_text: str, default_val: str = "") -> str:
    """Validates text input to prevent empty entries."""
    while True:
        try:
            val = input(prompt_text).strip()
            if not val and default_val:
                return default_val
            if val:
                return val
            print("  [Error] Value cannot be empty. Please re-enter.")
        except (KeyboardInterrupt, EOFError):
            print("\nOperation cancelled.")
            sys.exit(0)


def prompt_positive_number(prompt_text: str, max_limit: float = 1000.0, default_val: Optional[float] = None,
                           min_exclusive: Optional[float] = None) -> float:
    """
    Robust numeric validator with try/except.
    Rejects negative numbers, NaN/inf, values above max_limit and (optionally) values <= min_exclusive.
    """
    while True:
        try:
            raw = input(prompt_text).strip()
            if not raw and default_val is not None:
                return float(default_val)
            val = float(raw)
            if math.isnan(val) or math.isinf(val):
                print("  [Error] Please enter a finite number.")
                continue
            if val < 0:
                print("  [Error] Number cannot be negative. Please enter a value >= 0.")
                continue
            if min_exclusive is not None and val <= min_exclusive:
                print(f"  [Error] Value must be greater than {min_exclusive}.")
                continue
            if val > max_limit:
                print(f"  [Error] Value cannot exceed {max_limit}.")
                continue
            return val
        except ValueError:
            print("  [Error] Invalid number. Please enter a valid decimal or integer.")
        except (KeyboardInterrupt, EOFError):
            print("\nOperation cancelled.")
            sys.exit(0)


# ============================================================================
# 4. REPORT CARD ASCII PRINTER
# ============================================================================

def print_ascii_report_card(report: Dict[str, Any]) -> None:
    """Renders a formatted ASCII report card."""
    student = report["student"]
    subjects = report["subjects"]
    insights = report["insights"]

    width = 80
    print("\n" + "=" * width)
    print(f"{'ACADEMIC PERFORMANCE & GRADE REPORT CARD':^{width}}")
    print(f"{student.get('school', 'Apex International Academy'):^{width}}")
    print("=" * width)
    print(f" Student Name : {student.get('name', 'N/A'):<34} Date : {student.get('date') or date.today().isoformat()}")
    print(f" Roll Number  : {student.get('roll', 'N/A'):<34} Class: {student.get('class', 'General')}")
    print(f" Academic Term: {student.get('term', 'Annual Examination'):<52}")
    print("-" * width)
    print(f" {'#':<3} {'Subject Name':<28} {'Crd':>4} {'Max':>6} {'Obt':>6} {'%':>7} {'Grade':>6} {'Pass?'}")
    print("-" * width)

    for i, s in enumerate(subjects, 1):
        status_symbol = "✓ Pass" if s["is_passed"] else "✗ Fail"
        shown_name = s['name'] if len(s['name']) <= 28 else s['name'][:25] + '...'
        print(f" {i:<3} {shown_name:<28} {s['credits']:>4.1f} {s['max']:>6.1f} {s['obtained']:>6.1f} {s['percentage']:>6.1f}% {s['grade']:>6} {status_symbol}")

    print("-" * width)
    print(f" {'GRAND TOTAL':<33} {report['total_credits']:>4.1f} {report['total_max']:>6.1f} {report['total_obtained']:>6.1f} {report['overall_percentage']:>6.1f}% {report['overall_grade']:>6}")
    print("=" * width)
    print(f" Overall Percentage : {report['overall_percentage']:.2f}% | Weighted GPA: {report['weighted_gpa']:.2f} / 4.0")
    print(f" Final Grade        : {report['overall_grade']} ({report['performance_tier']})")
    print(f" Final Status       : {report['status']}")
    print(f" Verification Hash  : {report['verification_code']}")
    print("-" * width)

    # Challenge Feature Section
    print(f" [★ CHALLENGE FEATURE: SUBJECT PROFICIENCY DIAGNOSTICS ★]")
    if insights["is_uniform"]:
        print(f"  Uniform Performance: Scored identically across all subjects ({insights['highest_pct']}%).")
    else:
        strong_names = ", ".join(s["name"] for s in insights["strongest"])
        weak_names = ", ".join(s["name"] for s in insights["weakest"])
        print(f"  🌟 STRONGEST SUBJECT : {strong_names} ({insights['highest_pct']:.2f}%)")
        print(f"     Feedback          : Exceptional aptitude! Potential for advanced honors work.")
        print(f"  🎯 WEAKEST SUBJECT   : {weak_names} ({insights['lowest_pct']:.2f}%)")
        print(f"     Feedback          : Priority growth area. Recommended 30 mins daily guided revision.")

    print("-" * width)
    print(f" Teacher's Remarks  : \"{report['remarks']}\"")
    print("=" * width + "\n")


# ============================================================================
# 5. CLI RUNNER & CLASSROOM DEMO
# ============================================================================

def run_sample_demo() -> None:
    """Runs classroom cohort demo."""
    sample_students = [
        {
            "name": "Alexander Chen", "roll": "2026-CS-101", "class": "Grade 11-A",
            "subjects": [
                {"name": "Advanced Mathematics", "obtained": 98.0, "max": 100.0, "credits": 4},
                {"name": "AP Physics C",         "obtained": 94.0, "max": 100.0, "credits": 4},
                {"name": "Computer Science & AI", "obtained": 100.0, "max": 100.0, "credits": 3}
            ]
        },
        {
            "name": "Samantha Rivera", "roll": "2026-CS-102", "class": "Grade 11-A",
            "subjects": [
                {"name": "Advanced Mathematics", "obtained": 91.0, "max": 100.0, "credits": 4},
                {"name": "AP Physics C",         "obtained": 86.0, "max": 100.0, "credits": 4},
                {"name": "Computer Science & AI", "obtained": 96.0, "max": 100.0, "credits": 3}
            ]
        },
        {
            "name": "Ethan Gallagher", "roll": "2026-CS-103", "class": "Grade 11-A",
            "subjects": [
                {"name": "Advanced Mathematics", "obtained": 48.0, "max": 100.0, "credits": 4},
                {"name": "AP Physics C",         "obtained": 34.0, "max": 100.0, "credits": 4},
                {"name": "Computer Science & AI", "obtained": 62.0, "max": 100.0, "credits": 3}
            ]
        }
    ]

    print("\n>>> RUNNING ENTERPRISE CLASSROOM REPORT GENERATOR <<<\n")
    reports = [generate_overall_report(s, s["subjects"]) for s in sample_students]

    # Print first student's card as sample
    print_ascii_report_card(reports[0])

    # Print Cohort Summary
    analytics = compute_cohort_analytics(reports)
    print("=" * 60)
    print(f"{'CLASSROOM COHORT SUMMARY':^60}")
    print("=" * 60)
    print(f" Total Students Evaluated : {analytics['count']}")
    print(f" Class Average Score     : {analytics['average']}%")
    print(f" Class Median Score      : {analytics['median']}%")
    print(f" Overall Pass Rate       : {analytics['pass_rate']}%")
    print(f" Highest Performing Score: {analytics['highest']}%")
    print("=" * 60 + "\n")


def interactive_cli() -> None:
    """Interactive CLI."""
    print("=" * 65)
    print("   WELCOME TO APEX GRADE STUDIO (CLI)")
    print("=" * 65)

    name = prompt_non_empty_string("Enter Student Full Name: ", default_val="Alex Johnson")
    roll = prompt_non_empty_string("Enter Roll / Student ID : ", default_val="2026-001")
    grade_class = prompt_non_empty_string("Enter Class / Grade     : ", default_val="Grade 11-A")
    school = prompt_non_empty_string("Enter School Name       : ", default_val="Apex Academy")

    student_info = {
        "name": name,
        "roll": roll,
        "class": grade_class,
        "term": "Annual Academic Term",
        "school": school,
        "date": date.today().isoformat()
    }

    num_subjects = int(prompt_positive_number(
        "\nHow many subjects do you want to enter? (1-20): ", max_limit=20, default_val=3, min_exclusive=0))
    subjects = []
    used_names = set()
    print(f"\n--- Entering Marks for {num_subjects} Subjects ---")
    for i in range(1, num_subjects + 1):
        print(f"\n[Subject #{i}]")
        while True:
            sub_name = prompt_non_empty_string(f"  Name of subject #{i}: ", default_val=f"Subject {i}")
            if sub_name.lower() in used_names:
                print(f"  [Error] '{sub_name}' was already entered. Subject names must be unique.")
                continue
            used_names.add(sub_name.lower())
            break
        max_m = prompt_positive_number(f"  Maximum marks for '{sub_name}' [Default 100]: ",
                                       max_limit=1000.0, default_val=100.0, min_exclusive=0)
        crd = prompt_positive_number(f"  Credit hours for '{sub_name}' [Default 1.0]: ",
                                     max_limit=20.0, default_val=1.0, min_exclusive=0)
        
        while True:
            obt_m = prompt_positive_number(f"  Marks obtained in '{sub_name}': ", max_limit=1000.0, default_val=0.0)
            if obt_m > max_m:
                print(f"  [Error] Obtained marks ({obt_m}) cannot exceed Max ({max_m}). Please re-enter.")
                continue
            break

        subjects.append({"name": sub_name, "obtained": obt_m, "max": max_m, "credits": crd})

    report = generate_overall_report(student_info, subjects)
    print_ascii_report_card(report)


if __name__ == "__main__":
    if "--demo" in sys.argv:
        run_sample_demo()
    else:
        if sys.stdin.isatty():
            interactive_cli()
        else:
            run_sample_demo()
