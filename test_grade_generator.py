"""
Unit Test Suite for Student Grade & Report Card Generator
=========================================================
Tests:
- Percentage calculations & zero-division safety
- Grade mapping (A+ to F)
- Pass/Fail status (distinction, pass, compartment, fail)
- Challenge Feature: Strongest and Weakest subject detection (including ties and uniform scores)
- Error handling
"""

import os
import subprocess
import sys
import unittest
from unittest import mock

from grade_generator import (
    get_grade_info,
    evaluate_subject,
    identify_strongest_and_weakest,
    generate_overall_report,
    prompt_positive_number,
    today_label,
)


class TestGradeCalculator(unittest.TestCase):

    def test_grade_mapping_thresholds(self):
        """Test standard grade boundaries."""
        self.assertEqual(get_grade_info(95)[0], "A+")
        self.assertEqual(get_grade_info(90)[0], "A+")
        self.assertEqual(get_grade_info(85)[0], "A")
        self.assertEqual(get_grade_info(75)[0], "B")
        self.assertEqual(get_grade_info(65)[0], "C")
        self.assertEqual(get_grade_info(55)[0], "D")
        self.assertEqual(get_grade_info(45)[0], "E")
        self.assertEqual(get_grade_info(35)[0], "F")
        self.assertEqual(get_grade_info(0)[0], "F")

    def test_evaluate_subject_regular(self):
        """Test calculation of individual subject percentage and pass state."""
        res = evaluate_subject("Math", 85.0, 100.0)
        self.assertEqual(res["percentage"], 85.0)
        self.assertEqual(res["grade"], "A")
        self.assertTrue(res["is_passed"])

    def test_evaluate_subject_fail(self):
        """Test that scores under 40% fail."""
        res = evaluate_subject("History", 32.0, 100.0)
        self.assertEqual(res["percentage"], 32.0)
        self.assertEqual(res["grade"], "F")
        self.assertFalse(res["is_passed"])

    def test_evaluate_subject_different_max(self):
        """Test scaling when max marks is not 100 (e.g. 50 or 75)."""
        res = evaluate_subject("Chemistry Lab", 45.0, 50.0)
        self.assertEqual(res["percentage"], 90.0)
        self.assertEqual(res["grade"], "A+")

    def test_challenge_strongest_and_weakest_distinct(self):
        """Challenge Feature: Distinct highest and lowest subjects."""
        subjects = [
            {"name": "Math", "percentage": 95.0},
            {"name": "English", "percentage": 70.0},
            {"name": "Science", "percentage": 85.0}
        ]
        insights = identify_strongest_and_weakest(subjects)
        self.assertFalse(insights["is_uniform"])
        self.assertEqual(len(insights["strongest"]), 1)
        self.assertEqual(insights["strongest"][0]["name"], "Math")
        self.assertEqual(len(insights["weakest"]), 1)
        self.assertEqual(insights["weakest"][0]["name"], "English")
        self.assertEqual(insights["spread"], 25.0)

    def test_challenge_ties_in_strongest(self):
        """Challenge Feature: Multiple subjects tied for highest mark."""
        subjects = [
            {"name": "Math", "percentage": 95.0},
            {"name": "Coding", "percentage": 95.0},
            {"name": "Art", "percentage": 60.0}
        ]
        insights = identify_strongest_and_weakest(subjects)
        self.assertEqual(len(insights["strongest"]), 2)
        strong_names = [s["name"] for s in insights["strongest"]]
        self.assertIn("Math", strong_names)
        self.assertIn("Coding", strong_names)
        self.assertEqual(insights["weakest"][0]["name"], "Art")

    def test_challenge_uniform_scores(self):
        """Challenge Feature: Edge case where student scored equally in all subjects."""
        subjects = [
            {"name": "Sub A", "percentage": 80.0},
            {"name": "Sub B", "percentage": 80.0}
        ]
        insights = identify_strongest_and_weakest(subjects)
        self.assertTrue(insights["is_uniform"])

    def test_overall_report_distinction(self):
        """Test distinction qualification (>= 75% and zero failed subjects)."""
        student = {"name": "Test Student"}
        raw = [
            {"name": "S1", "obtained": 90, "max": 100},
            {"name": "S2", "obtained": 80, "max": 100}
        ]
        rep = generate_overall_report(student, raw)
        self.assertEqual(rep["status"], "PASSED WITH DISTINCTION")
        self.assertTrue(rep["is_passed"])
        self.assertEqual(rep["overall_percentage"], 85.0)

    def test_overall_report_compartment(self):
        """Test conditional pass when 1 subject is failed."""
        student = {"name": "Test Student"}
        raw = [
            {"name": "Math", "obtained": 90, "max": 100},
            {"name": "Physics", "obtained": 25, "max": 100}  # Failed Physics
        ]
        rep = generate_overall_report(student, raw)
        self.assertIn("COMPARTMENT", rep["status"])

    def test_report_with_no_subjects_is_not_reported_as_a_failure_count(self):
        """Regression: an empty report used to read 'FAILED (Failed in 0 subjects)'."""
        rep = generate_overall_report({"name": "Nobody"}, [])
        self.assertEqual(rep["status"], "NO SUBJECTS")
        self.assertFalse(rep["is_passed"])

    def test_today_label_is_a_real_date(self):
        label = today_label()
        self.assertNotEqual(label, "Today")
        self.assertRegex(label, r"^[A-Z][a-z]+ [0-9]{2}, [0-9]{4}$")

    def test_prompt_enforces_minimum(self):
        """Regression: 'How many subjects? (min 1)' accepted 0."""
        with mock.patch("builtins.input", side_effect=["0", "0.5", "2"]), mock.patch("builtins.print") as printed:
            self.assertEqual(prompt_positive_number("n: ", max_limit=20, default_val=3, min_limit=1), 2.0)
        self.assertEqual(printed.call_count, 2)
        with mock.patch("builtins.input", return_value=""):
            self.assertEqual(prompt_positive_number("n: ", default_val=3, min_limit=1), 3.0)

    def test_report_survives_a_console_that_cannot_encode_the_glyphs(self):
        """Regression: the report crashed with UnicodeEncodeError on Windows (cp1252) when output was piped."""
        env = {**os.environ, "PYTHONIOENCODING": "cp1252", "PYTHONUTF8": "0"}
        answers = b"Test Student\n2026-001\nGrade 11\nApex\n1\nMaths\n100\n1\n85\n"
        proc = subprocess.run(
            [sys.executable, os.path.join(os.path.dirname(os.path.abspath(__file__)), "grade_generator.py")],
            input=answers,
            capture_output=True,
            env=env,
            timeout=60,
        )
        self.assertEqual(proc.returncode, 0, proc.stderr.decode("utf-8", "replace"))
        self.assertIn(b"Overall Percentage", proc.stdout)

    def test_the_sample_classroom_is_gone(self):
        proc = subprocess.run([sys.executable, os.path.join(os.path.dirname(os.path.abspath(__file__)), "grade_generator.py"), "--demo"],
                              capture_output=True, timeout=60)
        self.assertEqual(proc.returncode, 2)
        self.assertIn(b"sample classroom has been removed", proc.stdout)


if __name__ == "__main__":
    unittest.main()

