"""
Unit Test Suite for Student Grade & Report Card Generator
=========================================================
Tests:
- Percentage calculations & zero-division safety
- Grade mapping (A+ to F)
- Pass/Fail status (distinction, pass, compartment, fail)
- Challenge Feature: Strongest and Weakest subject detection (including ties and uniform scores)
- Error handling: invalid marks, empty / duplicate subjects (ValueError, never a silent wrong answer)
- Half-up rounding, tamper-evident verification code, cohort analytics
"""

import unittest
from grade_generator import (
    get_grade_info,
    evaluate_subject,
    identify_strongest_and_weakest,
    generate_overall_report,
    compute_cohort_analytics,
    compute_verification_code,
    round_half_up,
    GRADE_SCALE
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


class TestValidationAndEdgeCases(unittest.TestCase):
    """Bad input must raise a clear error instead of producing a plausible-looking wrong report."""

    def test_negative_marks_rejected(self):
        with self.assertRaises(ValueError):
            evaluate_subject("Math", -1.0, 100.0)

    def test_marks_above_maximum_rejected(self):
        with self.assertRaises(ValueError):
            evaluate_subject("Math", 101.0, 100.0)

    def test_zero_or_negative_max_rejected(self):
        for bad_max in (0, -50):
            with self.assertRaises(ValueError):
                evaluate_subject("Math", 0.0, bad_max)

    def test_full_marks_and_zero_marks_are_valid(self):
        self.assertEqual(evaluate_subject("Math", 100.0, 100.0)["grade"], "A+")
        zero = evaluate_subject("Math", 0.0, 100.0)
        self.assertEqual(zero["percentage"], 0.0)
        self.assertFalse(zero["is_passed"])

    def test_empty_subject_list_rejected(self):
        with self.assertRaises(ValueError):
            generate_overall_report({"name": "A"}, [])

    def test_duplicate_subject_names_rejected(self):
        raw = [{"name": "Math", "obtained": 50, "max": 100}, {"name": " math ", "obtained": 60, "max": 100}]
        with self.assertRaises(ValueError):
            generate_overall_report({"name": "A"}, raw)

    def test_insights_for_empty_input_have_all_keys(self):
        insights = identify_strongest_and_weakest([])
        for key in ("strongest", "weakest", "is_uniform", "spread"):
            self.assertIn(key, insights)

    def test_single_subject_is_uniform(self):
        insights = identify_strongest_and_weakest([{"name": "Only", "percentage": 77.0}])
        self.assertTrue(insights["is_uniform"])


class TestRoundingAndVerification(unittest.TestCase):

    def test_round_half_up(self):
        self.assertEqual(round_half_up(2.675), 2.68)     # Python's round() gives 2.67
        self.assertEqual(round_half_up(0.125), 0.13)
        self.assertEqual(round_half_up(71.625), 71.63)
        self.assertEqual(round_half_up(2.5, 0), 3)

    def test_gpa_uses_half_up_rounding(self):
        raw = [{"name": n, "obtained": o, "max": 100} for n, o in (("a", 88), ("b", 72.5), ("c", 35), ("d", 91))]
        rep = generate_overall_report({"name": "P", "roll": "1"}, raw)
        self.assertEqual(rep["weighted_gpa"], 2.68)
        self.assertEqual(rep["overall_percentage"], 71.63)

    def test_verification_code_is_deterministic_and_tamper_evident(self):
        info = {"name": "Priya Sharma", "roll": "R-001"}
        base = [{"name": "Math", "obtained": 88, "max": 100}, {"name": "Physics", "obtained": 72.5, "max": 100}]
        first = generate_overall_report(info, base)["verification_code"]
        again = generate_overall_report(info, base)["verification_code"]
        self.assertEqual(first, again)
        self.assertRegex(first, r"^REP-[0-9A-F]{4}-[0-9A-F]{4}-[0-9A-F]{4}$")
        changed = [dict(base[0], obtained=89), base[1]]
        self.assertNotEqual(first, generate_overall_report(info, changed)["verification_code"])
        self.assertNotEqual(first, generate_overall_report(dict(info, roll="R-002"), base)["verification_code"])

    def test_verification_code_matches_standalone_helper(self):
        info = {"name": "A", "roll": "1"}
        rep = generate_overall_report(info, [{"name": "Math", "obtained": 50, "max": 100}])
        self.assertEqual(rep["verification_code"],
                         compute_verification_code(info, rep["subjects"], rep["overall_percentage"]))


class TestCohort(unittest.TestCase):

    @staticmethod
    def _rep(pct, passed=True):
        return {"overall_percentage": pct, "is_passed": passed}

    def test_cohort_statistics(self):
        stats = compute_cohort_analytics([self._rep(90), self._rep(70), self._rep(30, False), self._rep(50)])
        self.assertEqual(stats["count"], 4)
        self.assertEqual(stats["average"], 60.0)
        self.assertEqual(stats["median"], 60.0)         # even count -> mean of the middle two
        self.assertEqual(stats["pass_rate"], 75.0)
        self.assertEqual(stats["highest"], 90)
        self.assertEqual(stats["lowest"], 30)

    def test_cohort_odd_count_median(self):
        self.assertEqual(compute_cohort_analytics([self._rep(10), self._rep(20), self._rep(90)])["median"], 20)

    def test_empty_cohort(self):
        self.assertEqual(compute_cohort_analytics([]), {})


if __name__ == "__main__":
    unittest.main()

