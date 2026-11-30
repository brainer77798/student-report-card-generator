"""
Unit tests for app_backend.py (the Streamlit edition's engine).

Covers the grading engine (the Streamlit edition and the web app share its rules; accounts and storage are tested in
test_supabase_backend.py):
- Parity with the web app: grading scales, percentages, GPA, status and remarks are compared against
  js/calculator.js by running both engines on the same students (needs `node`; skipped otherwise).
- CSV round trip, formula-injection guard, defensive parsing.
- Report card HTML escaping and batch rendering.
"""

import copy
import json
import os
import shutil
import subprocess
import unittest

try:
    import app_backend as ab
except ImportError as exc:  # pragma: no cover - only without `pip install -r requirements.txt`
    raise unittest.SkipTest(f"app_backend needs the packages in requirements.txt ({exc})")

ROOT = os.path.dirname(os.path.abspath(__file__))
NODE = shutil.which("node")


def run_node(script, payload=None):
    proc = subprocess.run(
        [NODE, "-e", script],
        cwd=ROOT,
        input=json.dumps(payload) if payload is not None else None,
        capture_output=True,
        text=True,
        encoding="utf-8",
        timeout=60,
    )
    if proc.returncode != 0:
        raise RuntimeError(proc.stderr)
    return json.loads(proc.stdout)


@unittest.skipUnless(NODE, "node is required for web-app parity checks")
class TestParityWithWebApp(unittest.TestCase):
    def test_grading_scales_match_calculator_js(self):
        js = run_node("console.log(JSON.stringify(require('./js/calculator.js').GRADING_SYSTEMS))")
        self.assertEqual(set(js), set(ab.GRADING_SYSTEMS))
        for key, system in ab.GRADING_SYSTEMS.items():
            py_tiers = [(t[0], t[1], t[2], t[3]) for t in system["tiers"]]
            js_tiers = [(t["min"], t["grade"], t["gpa"], t["label"]) for t in js[key]["tiers"]]
            self.assertEqual(py_tiers, js_tiers, f"scale '{key}' drifted from js/calculator.js")

    def test_report_cards_match_calculator_js(self):
        students = ab.DEFAULT_COHORT_CLASS["students"] + [
            {"name": "Solo", "rollNo": "S1", "subjects": [{"name": "Only", "obtained": 72, "max": 100, "credits": 3}]},
            {"name": "Flat", "rollNo": "F1", "subjects": [{"name": "A", "obtained": 80, "max": 100}, {"name": "B", "obtained": 40, "max": 50}]},
            {"name": "Fifty", "rollNo": "F2", "subjects": [{"name": "A", "obtained": 25, "max": 50, "credits": 2}, {"name": "B", "obtained": 91, "max": 100, "credits": 5}]},
        ]
        systems = list(ab.GRADING_SYSTEMS)
        script = (
            "const C=require('./js/calculator.js');"
            "const input=JSON.parse(require('fs').readFileSync(0,'utf8'));"
            "const out=[];"
            "for (const s of input.students) for (const k of input.systems) {"
            "  const r=C.generateReportCard(s,s.subjects,{systemKey:k,passingPercentage:40});"
            "  out.push({name:s.name,system:k,pct:r.summary.overallPercentage,grade:r.summary.overallGrade,"
            "    gpa:r.summary.weightedGpa,status:r.summary.status,remarks:r.summary.overallRemarks,"
            "    strong:r.insights.strongest.map(x=>x.name),weak:r.insights.weakest.map(x=>x.name),"
            "    tip:r.insights.recommendations.weaknessTip});"
            "}"
            "console.log(JSON.stringify(out));"
        )
        expected = run_node(script, {"students": students, "systems": systems})
        self.assertEqual(len(expected), len(students) * len(systems))
        for row in expected:
            std = next(s for s in students if s["name"] == row["name"])
            rep = ab.evaluate_student_report(copy.deepcopy(std), system_key=row["system"], passing_pct=40.0)
            where = f"{row['name']} / {row['system']}"
            self.assertEqual(rep["summary"]["overall_percentage"], row["pct"], where)
            self.assertEqual(rep["summary"]["overall_grade"], row["grade"], where)
            self.assertEqual(rep["summary"]["weighted_gpa"], row["gpa"], where)
            self.assertEqual(rep["summary"]["status"], row["status"], where)
            self.assertEqual(rep["summary"]["overall_remarks"], row["remarks"], where)
            self.assertEqual([s["name"] for s in rep["insights"]["strongest"]], row["strong"], where)
            self.assertEqual([s["name"] for s in rep["insights"]["weakest"]], row["weak"], where)
            self.assertEqual(rep["insights"]["weakness_tip"], row["tip"], where)


    @unittest.skipUnless(NODE, "node is required for web-app parity checks")
    def test_verification_codes_match_calculator_js(self):
        students = [
            {"name": "Alex Chen", "rollNo": "2026-CS-101", "subjects": [{"name": "Maths", "obtained": 88, "max": 100, "credits": 4}, {"name": "Physics", "obtained": 72.5, "max": 100, "credits": 3}]},
            {"name": "  ALEX chen ", "rollNo": "2026-CS-101", "subjects": [{"name": "maths", "obtained": 88, "max": 100, "credits": 4}, {"name": "Physics", "obtained": 72.5, "max": 100, "credits": 3}]},
            {"name": "Zed", "rollNo": "Z-9", "subjects": [{"name": "Only", "obtained": 2.675, "max": 3, "credits": 1.25}]},
        ]
        js = run_node(
            "const C=require('./js/calculator.js');const input=JSON.parse(require('fs').readFileSync(0,'utf8'));"
            "console.log(JSON.stringify(input.map(s=>C.generateReportCard(s,s.subjects,{systemKey:'standard',passingPercentage:40}).verificationCode)));",
            students,
        )
        py = [ab.evaluate_student_report(copy.deepcopy(s), system_key="standard", passing_pct=40.0)["verification_code"] for s in students]
        self.assertEqual(py, js)
        self.assertEqual(py[0], py[1], "case and padding of the name do not change the code")
        self.assertNotEqual(py[0], py[2])

    @unittest.skipUnless(NODE, "node is required for web-app parity checks")
    def test_qr_symbols_match_qrcode_js(self):
        import qr_encoder

        texts = ["REP-AB12-CD34-EF56", "https://example.edu/verify?code=REP-5E01-FDB3-108B", "Zoë · 山田 · ✓", "x" * 120]
        js = run_node(
            "const Q=require('./js/qrcode.js');const texts=JSON.parse(require('fs').readFileSync(0,'utf8'));"
            "console.log(JSON.stringify(texts.map(t=>Q.generateQRCodeSVG(t,100,'#0f172a','#ffffff','M'))));",
            texts,
        )
        for text, expected in zip(texts, js):
            self.assertEqual(qr_encoder.qr_svg(text, 100, "#0f172a", "#ffffff", "M"), expected, text[:30])


class TestGradingEngine(unittest.TestCase):
    def test_tier_boundaries(self):
        self.assertEqual(ab.get_grade_tier(90, "standard")["grade"], "A+")
        self.assertEqual(ab.get_grade_tier(89.99, "standard")["grade"], "A")
        self.assertEqual(ab.get_grade_tier(65, "us")["grade"], "D+")
        self.assertEqual(ab.get_grade_tier(70, "uk")["grade"], "1st")
        self.assertEqual(ab.get_grade_tier(33, "cbse")["grade"], "D")
        self.assertEqual(ab.get_grade_tier(-5, "standard")["grade"], "F")
        self.assertEqual(ab.get_grade_tier(250, "standard")["grade"], "A+")
        self.assertEqual(ab.get_grade_tier(50, "no-such-scale")["grade"], "D")

    def test_next_tier_target(self):
        tier = ab.get_grade_tier(85, "standard")
        self.assertEqual(tier["next_tier"]["grade"], "A+")
        self.assertEqual(tier["next_tier"]["deficit"], 5.0)
        self.assertIsNone(ab.get_grade_tier(99, "standard")["next_tier"])

    def test_empty_and_single_subject_reports_never_crash(self):
        empty = ab.evaluate_student_report({"name": "Nobody", "rollNo": "E1", "subjects": []})
        self.assertEqual(empty["summary"]["status"], "NO SUBJECTS")
        self.assertFalse(empty["summary"]["is_passed"])
        self.assertTrue(empty["insights"]["action_plan"])
        solo = ab.evaluate_student_report({"name": "Solo", "rollNo": "S1", "subjects": [{"name": "Math", "obtained": 70, "max": 100}]})
        self.assertTrue(solo["insights"]["is_uniform"])
        self.assertIn("Math", solo["insights"]["strength_tip"])

    def test_hostile_numbers_are_neutralised(self):
        rep = ab.evaluate_student_report(
            {"name": "X", "rollNo": "1", "subjects": [
                {"name": "A", "obtained": "abc", "max": "nan", "credits": "inf"},
                {"name": "B", "obtained": 500, "max": 100, "credits": -3},
                {"name": "", "obtained": None, "max": 0},
            ]}
        )
        for sub in rep["subjects"]:
            self.assertTrue(0.0 <= sub["percentage"] <= 100.0)
            self.assertGreaterEqual(sub["credits"], 0.1)
            self.assertTrue(sub["name"])
        self.assertLessEqual(rep["summary"]["overall_percentage"], 100.0)

    def test_status_ladder(self):
        def status(*marks):
            subs = [{"name": f"S{i}", "obtained": m, "max": 100} for i, m in enumerate(marks)]
            return ab.evaluate_student_report({"name": "T", "rollNo": "1", "subjects": subs})["summary"]["status"]

        self.assertEqual(status(90, 80), "PASSED WITH DISTINCTION")
        self.assertEqual(status(60, 55), "PASSED")
        self.assertEqual(status(90, 25), "COMPARTMENT / CONDITIONAL PASS")
        self.assertEqual(status(30, 20), "FAILED")

    def test_cohort_analytics(self):
        reports = [ab.evaluate_student_report(copy.deepcopy(s)) for s in ab.DEFAULT_COHORT_CLASS["students"]]
        stats = ab.compute_cohort_analytics(reports)
        self.assertEqual(stats["count"], 5)
        self.assertEqual(stats["highest"], max(r["summary"]["overall_percentage"] for r in reports))
        self.assertEqual(sum(stats["grade_counts"].values()), 5)
        self.assertEqual(ab.compute_cohort_analytics([])["count"], 0)

    def test_subject_validation(self):
        self.assertIsNone(ab.validate_subject_entry("Math", 50, 100, 3))
        self.assertIn("empty", ab.validate_subject_entry("  ", 50, 100, 3))
        self.assertIn("exceed", ab.validate_subject_entry("Math", 101, 100, 3))
        self.assertIn("negative", ab.validate_subject_entry("Math", -1, 100, 3))
        self.assertIn("Maximum", ab.validate_subject_entry("Math", 0, 0, 3))
        self.assertIn("Credits", ab.validate_subject_entry("Math", 5, 10, 0))


class TestBackupSanitizer(unittest.TestCase):
    def test_rejects_non_class_data(self):
        for bad in (None, [], "text", {}, {"students": "nope"}, {"students": []}, {"students": [{"name": ""}, 5, None]}):
            data, notes = ab.sanitize_class_data(bad)
            self.assertIsNone(data)
            self.assertTrue(notes)

    def test_round_trips_a_real_class(self):
        original = copy.deepcopy(ab.DEFAULT_COHORT_CLASS)
        restored, notes = ab.sanitize_class_data(json.loads(json.dumps(original)))
        self.assertEqual(notes, [])
        self.assertEqual(len(restored["students"]), len(original["students"]))
        self.assertEqual(restored["students"][0]["subjects"], original["students"][0]["subjects"])
        self.assertEqual(restored["students"][0]["attendance"]["percentage"], 98.0)

    def test_hostile_content_is_stripped_and_capped(self):
        hostile = {
            "name": "x" * 1000,
            "gradingSystem": "<script>",
            "reportCardTemplate": "evil",
            "passingPercentage": 9999,
            "isAdmin": True,
            "__proto__": {"polluted": 1},
            "students": [
                {
                    "name": "Mallory",
                    "rollNo": "r" * 500,
                    "isAdmin": True,
                    "attendance": {"present": 500, "total": 100},
                    "subjects": [
                        {"name": "Ok", "obtained": 50, "max": 100, "credits": 2},
                        {"name": "Too high", "obtained": 500, "max": 100},
                        {"name": "", "obtained": 5, "max": 10},
                        "not-a-dict",
                        {"name": "NaN", "obtained": "nan", "max": 100},
                    ] + [{"name": f"S{i}", "obtained": 1, "max": 10} for i in range(100)],
                }
            ]
            + [{"name": f"Extra {i}"} for i in range(ab.MAX_CSV_STUDENTS + 20)],
        }
        data, notes = ab.sanitize_class_data(hostile)
        self.assertEqual(len(data["name"]), 120)
        self.assertEqual(data["gradingSystem"], "standard")
        self.assertEqual(data["reportCardTemplate"], "ivy")
        self.assertEqual(data["passingPercentage"], 100.0)
        self.assertNotIn("isAdmin", data)
        self.assertNotIn("__proto__", data)
        self.assertEqual(len(data["students"]), ab.MAX_CSV_STUDENTS)
        mallory = data["students"][0]
        self.assertNotIn("isAdmin", mallory)
        self.assertNotIn("attendance", mallory, "attendance with present > total is dropped")
        self.assertEqual(len(mallory["rollNo"]), 40)
        # only the first MAX_SUBJECTS_PER_STUDENT raw entries are read; 4 of those are invalid
        self.assertEqual(len(mallory["subjects"]), ab.MAX_SUBJECTS_PER_STUDENT - 4)
        self.assertEqual(mallory["subjects"][0]["name"], "Ok")
        self.assertTrue(any("dropped subject" in n for n in notes))
        # the restored class is directly usable by the engine
        self.assertEqual(ab.evaluate_student_report(copy.deepcopy(mallory))["summary"]["subject_count"], ab.MAX_SUBJECTS_PER_STUDENT - 4)


class TestCsv(unittest.TestCase):
    def roster(self):
        return {
            "name": "Round Trip",
            "students": [
                {"name": "Doe, Jane", "rollNo": "R1", "className": "11A", "subjects": [{"name": "Math", "obtained": 90, "max": 100}, {"name": "Art", "obtained": 70.5, "max": 100}]},
                {"name": '=HYPERLINK("http://x")', "rollNo": "R2", "className": "11A", "subjects": [{"name": "Math", "obtained": 50, "max": 100}]},
                {"name": 'O"Brien', "rollNo": "R3", "className": "11A", "subjects": [{"name": "Art", "obtained": 33, "max": 50}]},
            ],
        }

    def test_round_trip_preserves_tricky_names(self):
        csv_text = ab.export_roster_to_csv(self.roster())
        self.assertIn("'=HYPERLINK", csv_text)
        students, errors = ab.parse_csv_to_students(csv_text)
        self.assertEqual(errors, [])
        self.assertEqual([s["name"] for s in students], ["Doe, Jane", '=HYPERLINK("http://x")', 'O"Brien'])
        self.assertEqual(len(students[1]["subjects"]), 1, "a blank cell is not a 0 mark")
        self.assertEqual(
            [(s["name"], s["obtained"], s["max"]) for s in students[0]["subjects"]],
            [("Math", 90.0, 100.0), ("Art", 70.5, 100.0)],
        )

    def test_invalid_cells_are_reported_not_invented(self):
        text = "Name,Roll,Class,Math,Art\nAl,1,A,abc,50\nBo,2,A,120/100,\nCy,3,A,nan,\n,4,A,50,50\n"
        students, errors = ab.parse_csv_to_students(text)
        self.assertEqual([s["name"] for s in students], ["Al", "Bo", "Cy"])
        self.assertEqual(len(students[0]["subjects"]), 1)
        self.assertEqual(students[1]["subjects"], [])
        self.assertTrue(any("Non-numeric" in e for e in errors))
        self.assertTrue(any("Invalid score" in e for e in errors))
        self.assertTrue(any("empty student name" in e for e in errors))
        self.assertNotIn("attendance", students[0], "attendance must not be fabricated")

    def test_header_validation_bom_and_row_cap(self):
        self.assertEqual(ab.parse_csv_to_students("Name,Roll,Class\nA,1,X")[0], [])
        self.assertEqual(ab.parse_csv_to_students("")[0], [])
        students, _ = ab.parse_csv_to_students(chr(0xFEFF) + "Name,Roll,Class,Math\nAl,1,A,50")
        self.assertEqual(students[0]["name"], "Al")
        big = "Name,Roll,Class,Math\n" + "\n".join(f"S{i},{i},A,50" for i in range(ab.MAX_CSV_STUDENTS + 25))
        students, errors = ab.parse_csv_to_students(big)
        self.assertEqual(len(students), ab.MAX_CSV_STUDENTS)
        self.assertTrue(any("stopped" in e for e in errors))

    def test_empty_roster_exports_empty_string(self):
        self.assertEqual(ab.export_roster_to_csv({"students": []}), "")


class TestReportCardHtml(unittest.TestCase):
    def report(self, **overrides):
        student = {
            "name": "<img src=x onerror=alert(1)>",
            "rollNo": "R<1>",
            "className": '"><script>1</script>',
            "subjects": [{"name": "<b>Math</b>", "obtained": 90, "max": 100, "credits": 3}, {"name": "Art & Craft", "obtained": 45, "max": 100, "credits": 2}],
            **overrides,
        }
        return ab.evaluate_student_report(student, school_name="<i>School</i>")

    def test_user_values_are_escaped(self):
        page = ab.render_report_card_html(self.report(), "ivy", teacher_name="<u>T</u>", principal_name="P&Q")
        for raw in ("<img src=x", "<script>1", "<b>Math</b>", "<i>School</i>", "<u>T</u>"):
            self.assertNotIn(raw, page)
        self.assertIn("&lt;img src=x onerror=alert(1)&gt;", page)
        self.assertIn("Art &amp; Craft", page)

    def test_all_templates_render_and_missing_fields_do_not_crash(self):
        rep = ab.evaluate_student_report({"name": None, "rollNo": None, "className": None, "subjects": []})
        for tpl in ("ivy", "modern", "stem"):
            page = ab.render_report_card_html(rep, tpl)
            self.assertTrue(page.startswith("<!DOCTYPE html>"))
            self.assertIn("N/A", page)  # attendance is not invented

    def test_batch_render_has_one_section_per_card(self):
        reports = [ab.evaluate_student_report(copy.deepcopy(s)) for s in ab.DEFAULT_COHORT_CLASS["students"]]
        page = ab.render_batch_report_html(reports, "modern")
        self.assertEqual(page.count("<section"), len(reports))
        self.assertEqual(page.count("Print all cards"), 1)
        self.assertEqual(page.count("</html>"), 1)
        self.assertEqual(ab.render_batch_report_html([]), "")

    def test_qr_stamp_is_deterministic(self):
        self.assertEqual(ab.generate_qr_svg("abc"), ab.generate_qr_svg("abc"))
        self.assertNotEqual(ab.generate_qr_svg("abc"), ab.generate_qr_svg("abd"))


if __name__ == "__main__":
    unittest.main()
