"""
Unit tests for app_backend.py (the Streamlit edition's engine).

Covers:
- Parity with the web app: grading scales, percentages, GPA, status and remarks are compared against
  js/calculator.js by running both engines on the same students (needs `node`; skipped otherwise).
- Authentication hardening: OTP purpose binding, single use, attempt limits, login lockout,
  no OTP echo when a real e-mail provider delivered the code.
- Multi-tenant isolation of sandboxes, tasks and the demo inbox.
- CSV round trip, formula-injection guard, defensive parsing.
- Report card HTML escaping and batch rendering.
- SQLite hygiene (no leaked connections) and schema migration of older databases.
"""

import copy
import json
import os
from datetime import datetime, timedelta, timezone
import re
import shutil
import socket
import sqlite3
import subprocess
import tempfile
import unittest
from unittest import mock

from fake_smtp import FakeSMTPServer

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


class BackendTestCase(unittest.TestCase):
    def setUp(self):
        self._tmp = tempfile.TemporaryDirectory()
        self.db_path = os.path.join(self._tmp.name, "test.db")
        self.backend = ab.GradeAppBackend(self.db_path)
        # most tests ask for several codes in a row; the dedicated throttling tests switch the cooldown back on
        cooldown = mock.patch.object(ab, "OTP_RESEND_COOLDOWN_SECONDS", 0)
        cooldown.start()
        self.addCleanup(cooldown.stop)

    def tearDown(self):
        # Fails on Windows if any sqlite connection was leaked (file would stay locked).
        self._tmp.cleanup()

    def register(self, email="new.user@school.edu", name="New User", role="faculty", password="StrongPass123!"):
        res = self.backend.sign_up(name, email, password, role=role)
        self.assertTrue(res["success"], res)
        return res


class TestAuthentication(BackendTestCase):
    def test_demo_accounts_sign_in(self):
        for email, role in (("teacher@apex.edu", "faculty"), ("student@apex.edu", "student"), ("admin@apex.edu", "admin")):
            res = self.backend.sign_in(email, "Password123!")
            self.assertTrue(res["success"], res)
            self.assertEqual(res["user"]["role"], role)
            self.assertNotIn("password_hash", res["user"])
            self.assertNotIn("salt", res["user"])

    def test_wrong_password_and_unknown_user(self):
        self.assertFalse(self.backend.sign_in("teacher@apex.edu", "nope")["success"])
        self.assertFalse(self.backend.sign_in("ghost@apex.edu", "x")["success"])
        self.assertFalse(self.backend.sign_in("", "")["success"])
        self.assertEqual(self.backend.sign_in("ghost@apex.edu", "x")["message"], "Invalid email or password.")

    def test_login_lockout_after_repeated_failures(self):
        for _ in range(ab.MAX_LOGIN_ATTEMPTS):
            res = self.backend.sign_in("teacher@apex.edu", "wrong")
            self.assertFalse(res["success"])
        self.assertTrue(res.get("locked"))
        # even the right password is refused while locked
        locked = self.backend.sign_in("teacher@apex.edu", "Password123!")
        self.assertFalse(locked["success"])
        self.assertTrue(locked.get("locked"))
        # a password reset lifts the lock
        reset = self.backend.request_password_reset("teacher@apex.edu")
        self.assertTrue(self.backend.reset_password("teacher@apex.edu", reset["otp_code"], "BrandNewPass456!")["success"])
        self.assertTrue(self.backend.sign_in("teacher@apex.edu", "BrandNewPass456!")["success"])

    def test_signup_requires_valid_input(self):
        self.assertFalse(self.backend.sign_up("A", "a@b.co", "StrongPass123!")["success"])
        self.assertFalse(self.backend.sign_up("Alice", "not-an-email", "StrongPass123!")["success"])
        self.assertFalse(self.backend.sign_up("Alice", "alice@school.edu", "short")["success"])
        self.assertFalse(self.backend.sign_up("Alice", "teacher@apex.edu", "StrongPass123!")["success"])

    def test_signup_otp_flow(self):
        res = self.register()
        self.assertRegex(res["otp_code"], r"^[0-9]{6}$")
        # cannot sign in before verification, and the UI is told to ask for the code
        pending = self.backend.sign_in("new.user@school.edu", "StrongPass123!")
        self.assertFalse(pending["success"])
        self.assertTrue(pending["requires_verification"])
        # wrong code, then right code
        self.assertFalse(self.backend.verify_signup_otp("new.user@school.edu", "000000" if res["otp_code"] != "000000" else "000001")["success"])
        ok = self.backend.verify_signup_otp("new.user@school.edu", res["otp_code"])
        self.assertTrue(ok["success"], ok)
        self.assertTrue(self.backend.sign_in("new.user@school.edu", "StrongPass123!")["success"])
        # codes are single use
        self.assertFalse(self.backend.verify_signup_otp("new.user@school.edu", res["otp_code"])["success"])

    def test_otp_is_bound_to_its_purpose(self):
        res = self.register()
        # a sign-up code must not reset a password
        self.assertFalse(self.backend.reset_password("new.user@school.edu", res["otp_code"], "AnotherPass789!")["success"])
        # and a reset code must not verify an e-mail address
        self.backend.request_password_reset("new.user@school.edu")
        reset_code = self.backend.get_sent_emails("new.user@school.edu")[0]["verification_code"]
        self.assertFalse(self.backend.verify_signup_otp("new.user@school.edu", reset_code)["success"])

    def test_otp_brute_force_is_blocked(self):
        res = self.register()
        wrong = "000000" if res["otp_code"] != "000000" else "000001"
        for _ in range(ab.MAX_OTP_ATTEMPTS):
            self.assertFalse(self.backend.verify_signup_otp("new.user@school.edu", wrong)["success"])
        # the code is now revoked: even the right one fails
        late = self.backend.verify_signup_otp("new.user@school.edu", res["otp_code"])
        self.assertFalse(late["success"])
        # requesting a new code restores the flow
        fresh = self.backend.resend_signup_otp("new.user@school.edu")
        self.assertTrue(self.backend.verify_signup_otp("new.user@school.edu", fresh["otp_code"])["success"])

    def test_new_code_revokes_previous_code(self):
        first = self.register()
        second = self.backend.resend_signup_otp("new.user@school.edu")
        if first["otp_code"] != second["otp_code"]:
            self.assertFalse(self.backend.verify_signup_otp("new.user@school.edu", first["otp_code"])["success"])
        self.assertTrue(self.backend.verify_signup_otp("new.user@school.edu", second["otp_code"])["success"])
        sent_before = len(self.backend.get_sent_emails("new.user@school.edu"))
        again = self.backend.resend_signup_otp("new.user@school.edu")  # already verified: neutral answer, nothing sent
        self.assertTrue(again["delivery"]["generic"])
        self.assertIsNone(again["otp_code"])
        self.assertEqual(len(self.backend.get_sent_emails("new.user@school.edu")), sent_before)

    def test_expired_code_is_rejected(self):
        res = self.register()
        with self.backend._connect() as conn:
            conn.execute("UPDATE otps SET expires_at = '2000-01-01T00:00:00+00:00'")
        out = self.backend.verify_signup_otp("new.user@school.edu", res["otp_code"])
        self.assertFalse(out["success"])
        self.assertIn("expired", out["message"].lower())

    def test_non_ascii_code_does_not_crash(self):
        self.register()
        self.assertFalse(self.backend.verify_signup_otp("new.user@school.edu", "12345é")["success"])

    def test_forgot_password_flow(self):
        ghost = self.backend.request_password_reset("ghost@apex.edu")  # same answer as for a real address
        self.assertTrue(ghost["success"] and ghost["otp_code"] is None)
        self.assertFalse(self.backend.request_password_reset("not-an-email")["success"])
        req = self.backend.request_password_reset("student@apex.edu")
        self.assertTrue(req["success"])
        self.assertFalse(self.backend.reset_password("student@apex.edu", req["otp_code"], "weak")["success"])  # policy checked first
        self.assertTrue(self.backend.reset_password("student@apex.edu", req["otp_code"], "UpdatedPass2026!")["success"])
        self.assertTrue(self.backend.sign_in("student@apex.edu", "UpdatedPass2026!")["success"])
        self.assertFalse(self.backend.sign_in("student@apex.edu", "Password123!")["success"])

    def test_password_strength_meter(self):
        self.assertFalse(ab.evaluate_password_strength("abc")["is_valid"])
        self.assertFalse(ab.evaluate_password_strength("aaaaaaaa")["is_valid"])
        self.assertTrue(ab.evaluate_password_strength("Password123!")["is_valid"])
        self.assertEqual(ab.evaluate_password_strength("Password123!")["label"], "Strong")

    def test_demo_accounts_can_be_disabled(self):
        with mock.patch.dict(os.environ, {"APEX_DISABLE_DEMO_ACCOUNTS": "1"}):
            other = ab.GradeAppBackend(os.path.join(self._tmp.name, "nodemo.db"))
        self.assertFalse(other.sign_in("teacher@apex.edu", "Password123!")["success"])


class TestEmailGateway(BackendTestCase):
    def configure_resend(self):
        self.backend.save_gateway_config("resend", resend_api_key="re_test_key", resend_from_email="Apex <noreply@example.com>")

    def test_managed_gateway_exposes_code_in_inbox_only_for_recipient(self):
        res = self.register()
        self.assertFalse(res["delivery"]["external_sent"])
        inbox = self.backend.get_sent_emails("new.user@school.edu")
        self.assertEqual(len(inbox), 1)
        self.assertEqual(inbox[0]["verification_code"], res["otp_code"])
        self.assertEqual(self.backend.get_sent_emails("someone.else@school.edu"), [])
        self.assertEqual(self.backend.get_sent_emails(""), [])

    def test_real_provider_delivery_does_not_leak_the_code(self):
        self.configure_resend()
        with mock.patch.object(ab.requests, "post", return_value=mock.Mock(status_code=200)) as post:
            res = self.backend.sign_up("Real Mail", "real@school.edu", "StrongPass123!", role="student")
        self.assertTrue(post.called)
        self.assertTrue(res["delivery"]["external_sent"])
        self.assertIsNone(res["otp_code"], "the code must only reach the user through the provider")
        self.assertEqual(self.backend.get_sent_emails("real@school.edu"), [])
        with self.backend._connect() as conn:
            row = conn.execute("SELECT * FROM sent_emails WHERE recipient_email = 'real@school.edu'").fetchone()
        self.assertEqual(row["verification_code"], "")
        sent = post.call_args.kwargs["json"]
        real_code = re.search(r"Code: ([0-9]{6})", sent["subject"]).group(1)
        self.assertIn(real_code, sent["html"], "the provider must receive the code")
        self.assertNotIn(real_code, row["subject"])
        self.assertNotIn(real_code, row["html_body"])
        self.assertTrue(self.backend.verify_signup_otp("real@school.edu", real_code)["success"])

    def test_provider_failure_falls_back_to_managed_inbox(self):
        self.configure_resend()
        with mock.patch.object(ab.requests, "post", side_effect=ab.requests.ConnectionError("down")):
            res = self.backend.sign_up("Fallback", "fallback@school.edu", "StrongPass123!", role="student")
        self.assertFalse(res["delivery"]["external_sent"])
        self.assertIsNotNone(res["otp_code"])
        self.assertIn("fallback", res["delivery"]["warning"].lower())
        self.assertEqual(len(self.backend.get_sent_emails("fallback@school.edu")), 1)

    def test_inbox_and_tasks_stay_newest_first_when_timestamps_tie(self):
        """Regression: two e-mails sent within one clock tick shared created_at and came back in arbitrary order."""
        stamp = "2026-01-01T00:00:00+00:00"
        with self.backend._connect() as conn:
            for n in (1, 2, 3):
                conn.execute(
                    "INSERT INTO sent_emails (id, recipient_email, subject, verification_code, provider, status, html_body, external, created_at) VALUES (?, 'tie@school.edu', ?, ?, 'managed', 'ok', 'b', 0, ?)",
                    (f"m{n}", f"s{n}", str(n), stamp),
                )
                conn.execute(
                    "INSERT INTO tasks (id, user_email, title, subject, priority, completed, created_at) VALUES (?, 'tie@school.edu', ?, 's', 'low', 0, ?)",
                    (f"t{n}", f"task {n}", stamp),
                )
        self.assertEqual([m["id"] for m in self.backend.get_sent_emails("tie@school.edu")], ["m3", "m2", "m1"])
        self.assertEqual([t["id"] for t in self.backend.get_user_tasks("tie@school.edu")], ["t3", "t2", "t1"])

    def test_email_template_escapes_name(self):
        body = ab.build_reset_email_html("<script>alert(1)</script>", "123456", "reset")
        self.assertNotIn("<script>", body)
        self.assertIn("&lt;script&gt;", body)


class TestRealEmailRequired(BackendTestCase):
    def test_without_provider_signup_and_reset_are_refused_and_nothing_is_exposed(self):
        with mock.patch.dict(os.environ, {"APEX_REQUIRE_REAL_EMAIL": "1"}):
            self.assertFalse(self.backend.gateway_is_live())
            for result in (
                self.backend.sign_up("Eve", "eve@school.edu", "StrongPass123!"),
                self.backend.request_password_reset("teacher@apex.edu"),
                self.backend.resend_signup_otp("teacher@apex.edu"),
            ):
                self.assertFalse(result["success"])
                self.assertEqual(result["message"], ab.EMAIL_NOT_CONFIGURED)
            self.assertEqual(self.backend.get_sent_emails("teacher@apex.edu"), [])
            self.assertFalse(self.backend.sign_in("eve@school.edu", "StrongPass123!")["success"], "no half-created account")

    def test_provider_outage_does_not_fall_back_to_the_demo_inbox(self):
        self.backend.save_gateway_config("resend", resend_api_key="re_key")
        with mock.patch.dict(os.environ, {"APEX_REQUIRE_REAL_EMAIL": "1"}):
            self.assertTrue(self.backend.gateway_is_live())
            with mock.patch.object(ab.requests, "post", side_effect=ab.requests.ConnectionError("down")):
                res = self.backend.request_password_reset("student@apex.edu")
            self.assertTrue(res["success"])
            self.assertIsNone(res["otp_code"])
            self.assertEqual(res["delivery"]["status"], "Not delivered")
            self.assertEqual(self.backend.get_sent_emails("student@apex.edu"), [])
            with self.backend._connect() as conn:
                self.assertEqual(conn.execute("SELECT COUNT(*) FROM sent_emails WHERE verification_code != ''").fetchone()[0], 0)

    def test_gateway_liveness_rules(self):
        self.assertFalse(self.backend.gateway_is_live())
        self.backend.save_gateway_config("resend")
        self.assertFalse(self.backend.gateway_is_live())
        self.backend.save_gateway_config("emailjs", "svc", "tpl", "pub")
        self.assertTrue(self.backend.gateway_is_live())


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


class TestRealProviders(BackendTestCase):
    """The verification code must really leave the building: SMTP is tested against a real socket server."""

    def smtp_config(self, server, **overrides):
        values = dict(
            smtp_host=server.host,
            smtp_port=str(server.port),
            smtp_user=server.username,
            smtp_password=server.password,
            smtp_from="Apex Academy <mailer@example.com>",
            smtp_security="none",
        )
        values.update(overrides)
        self.backend.save_gateway_config("smtp", **values)

    def test_signup_code_really_arrives_by_smtp_and_verifies_the_account(self):
        with FakeSMTPServer() as server:
            self.smtp_config(server)
            self.assertTrue(self.backend.gateway_is_live())
            res = self.backend.sign_up("Mail Person", "mail.person@school.edu", "StrongPass123!", role="faculty")
        self.assertTrue(res["success"], res)
        self.assertTrue(res["delivery"]["external_sent"])
        self.assertIsNone(res["delivery"]["error"])
        self.assertIsNone(res["otp_code"], "an emailed code must not also be echoed to the screen")
        self.assertEqual(len(server.messages), 1)
        message = server.messages[0]
        self.assertEqual(message["To"], "mail.person@school.edu")
        self.assertEqual(server.envelopes[0][1], ["<mail.person@school.edu>"])
        self.assertIn("Apex Academy", message["From"])
        plain, html_part = server.parts(message)
        code = re.search(r"code is ([0-9]{6})", plain).group(1)
        self.assertIn(code, html_part)
        self.assertIn(code, message["Subject"])
        self.assertIn("Account Verification", message["Subject"])
        self.assertEqual(self.backend.get_sent_emails("mail.person@school.edu"), [], "not kept in the demo inbox")
        with self.backend._connect() as conn:
            self.assertEqual(conn.execute("SELECT COUNT(*) FROM sent_emails WHERE verification_code != ''").fetchone()[0], 0)
        # the code from the mailbox is the one that works
        self.assertTrue(self.backend.verify_signup_otp("mail.person@school.edu", code)["success"])

    def test_password_reset_email_uses_reset_wording(self):
        with FakeSMTPServer() as server:
            self.smtp_config(server)
            res = self.backend.request_password_reset("student@apex.edu")
        self.assertTrue(res["delivery"]["external_sent"])
        message = server.messages[0]
        self.assertIn("Password Reset", message["Subject"])
        plain, _ = server.parts(message)
        code = re.search(r"code is ([0-9]{6})", plain).group(1)
        self.assertTrue(self.backend.reset_password("student@apex.edu", code, "BrandNewPass456!")["success"])

    def test_bad_password_is_reported_and_the_user_is_not_locked_out(self):
        with FakeSMTPServer() as server:
            self.smtp_config(server, smtp_password="wrong")
            res = self.backend.sign_up("Mail Person", "mail.person@school.edu", "StrongPass123!")
        delivery = res["delivery"]
        self.assertFalse(delivery["external_sent"])
        self.assertIn("rejected the login", delivery["error"])
        self.assertIn("App Password", delivery["error"])
        self.assertIn(delivery["error"], delivery["warning"])
        self.assertEqual(server.messages, [])
        self.assertIsNotNone(res["otp_code"], "demo-inbox fallback keeps the account recoverable")
        self.assertTrue(self.backend.verify_signup_otp("mail.person@school.edu", res["otp_code"])["success"])

    def test_refused_recipient_unreachable_server_and_missing_starttls(self):
        with FakeSMTPServer(reject_recipients=True) as server:
            self.smtp_config(server)
            self.assertIn("refused the recipient", self.backend.request_password_reset("student@apex.edu")["delivery"]["error"])
        with FakeSMTPServer() as server:
            self.smtp_config(server, smtp_security="starttls")
            error = self.backend.request_password_reset("student@apex.edu")["delivery"]["error"]
            self.assertIn("does not support the selected security mode", error)
        with socket.socket() as probe:
            probe.bind(("127.0.0.1", 0))
            closed_port = probe.getsockname()[1]
        self.backend.save_gateway_config("smtp", smtp_host="127.0.0.1", smtp_port=str(closed_port), smtp_security="none", smtp_from="a@b.co")
        self.assertIn("Could not connect", self.backend.request_password_reset("student@apex.edu")["delivery"]["error"])
        self.backend.save_gateway_config("smtp", smtp_host="127.0.0.1", smtp_port="not-a-number", smtp_from="a@b.co")
        self.assertIn("not a number", self.backend.request_password_reset("student@apex.edu")["delivery"]["error"])

    def test_incomplete_settings_name_what_is_missing(self):
        self.backend.save_gateway_config("smtp", smtp_host="", smtp_user="me@gmail.com")
        self.assertFalse(self.backend.gateway_is_live())
        res = self.backend.request_password_reset("student@apex.edu")
        self.assertFalse(res["delivery"]["external_sent"])
        self.assertIn("SMTP host", res["delivery"]["error"])
        self.assertIn("SMTP password", res["delivery"]["error"])
        self.backend.save_gateway_config("emailjs", "svc", "", "")
        self.assertIn("EmailJS template ID", self.backend.request_password_reset("student@apex.edu")["delivery"]["error"])

    def test_environment_settings_activate_smtp_without_touching_the_database(self):
        with FakeSMTPServer() as server:
            env = {
                "SMTP_HOST": server.host, "SMTP_PORT": str(server.port), "SMTP_USER": server.username,
                "SMTP_PASSWORD": server.password, "SMTP_FROM": "mailer@example.com", "SMTP_SECURITY": "none",
            }
            with mock.patch.dict(os.environ, env):
                self.assertEqual(self.backend.get_gateway_config()["provider"], "smtp")
                self.assertTrue(self.backend.gateway_is_live())
                res = self.backend.request_password_reset("student@apex.edu")
        self.assertTrue(res["delivery"]["external_sent"])
        self.assertEqual(server.messages[0]["To"], "student@apex.edu")
        # an explicit choice in the database is not overridden by secrets
        self.backend.save_gateway_config("emailjs", "s", "t", "k")
        with mock.patch.dict(os.environ, {"SMTP_HOST": "smtp.example.com", "SMTP_FROM": "a@b.co"}):
            self.assertEqual(self.backend.get_gateway_config()["provider"], "emailjs")

    def test_send_test_email(self):
        self.assertFalse(self.backend.send_test_email("a@b.co")["success"], "demo mode never sends mail")
        with FakeSMTPServer() as server:
            self.smtp_config(server)
            self.assertFalse(self.backend.send_test_email("not-an-email")["success"])
            result = self.backend.send_test_email("me@school.edu")
            self.assertTrue(result["success"], result)
            self.assertIn("me@school.edu", result["message"])
            self.assertIn("delivery test", server.messages[0]["Subject"])
            plain, html_part = server.parts(server.messages[0])
            self.assertIn("test message", plain.lower())
            self.assertEqual(self.backend.get_sent_emails("me@school.edu"), [])
        failed = self.backend.send_test_email("me@school.edu")  # server is gone now
        self.assertFalse(failed["success"])
        self.assertIn("SMTP failed", failed["message"])

    def test_resend_explains_the_unverified_domain_restriction(self):
        self.backend.save_gateway_config("resend", resend_api_key="re_x")
        body = {
            "statusCode": 403,
            "name": "validation_error",
            "message": "You can only send testing emails to your own email address (owner@x.com). To send emails to other recipients, please verify a domain at resend.com/domains.",
        }
        with mock.patch.object(ab.requests, "post", return_value=mock.Mock(status_code=403, json=lambda: body, text=json.dumps(body))):
            res = self.backend.sign_up("Resend Rae", "rae@school.edu", "StrongPass123!")
        error = res["delivery"]["error"]
        self.assertFalse(res["delivery"]["external_sent"])
        self.assertIn("verify a domain", error)
        self.assertIn("SMTP", error)
        with mock.patch.object(ab.requests, "post", return_value=mock.Mock(status_code=401, json=lambda: {"message": "API key is invalid"}, text="")):
            self.assertIn("rejected the API key", self.backend.request_password_reset("student@apex.edu")["delivery"]["error"])

    def test_emailjs_errors_are_translated_and_payload_is_complete(self):
        self.backend.save_gateway_config("emailjs", "service_x", "template_y", "pub_z")
        cases = [
            (403, "API calls are disabled for non-browser applications", "non-browser applications"),
            (422, "The recipients address is empty", "{{to_email}}"),
            (400, "The Public Key is invalid", "Public Key"),
            (400, "Service ID not found", "Service ID or Template ID"),
            (412, "Gmail_API: Invalid grant", "Reconnect"),
        ]
        for status, body, expected in cases:
            with mock.patch.object(ab.requests, "post", return_value=mock.Mock(status_code=status, json=mock.Mock(side_effect=ValueError), text=body)):
                error = self.backend.request_password_reset("student@apex.edu")["delivery"]["error"]
            self.assertIn(expected, error, f"{status} {body}")
        with mock.patch.object(ab.requests, "post", return_value=mock.Mock(status_code=200)) as post:
            res = self.backend.request_password_reset("student@apex.edu")
        self.assertTrue(res["delivery"]["external_sent"])
        sent = post.call_args.kwargs["json"]
        self.assertEqual((sent["service_id"], sent["template_id"], sent["user_id"]), ("service_x", "template_y", "pub_z"))
        params = sent["template_params"]
        for alias in ("to_email", "email", "to", "user_email", "recipient"):
            self.assertEqual(params[alias], "student@apex.edu")
        code = params["verification_code"]
        self.assertRegex(code, r"^[0-9]{6}$")
        self.assertEqual((params["code"], params["passcode"], params["otp"]), (code, code, code))
        self.assertIn(code, params["message"])

    def test_security_mode_follows_the_port_when_unset(self):
        base = dict(smtp_host="smtp.example.com", smtp_user="u@example.com", smtp_password="p", smtp_from="u@example.com")
        self.backend.save_gateway_config("smtp", smtp_port="465", **base)
        with mock.patch.object(ab.smtplib, "SMTP_SSL") as ssl_client, mock.patch.object(ab.smtplib, "SMTP") as plain_client:
            res = self.backend.request_password_reset("student@apex.edu")
        self.assertTrue(res["delivery"]["external_sent"], res)
        ssl_client.assert_called_once()
        plain_client.assert_not_called()
        self.backend.save_gateway_config("smtp", smtp_port="587", **base)
        with mock.patch.object(ab.smtplib, "SMTP") as plain_client:
            res = self.backend.request_password_reset("student@apex.edu")
        self.assertTrue(res["delivery"]["external_sent"], res)
        client = plain_client.return_value
        client.starttls.assert_called_once()
        client.login.assert_called_once_with("u@example.com", "p")
        client.send_message.assert_called_once()

    def test_gateway_settings_round_trip_and_validation(self):
        self.backend.save_gateway_config("smtp", smtp_host=" smtp.gmail.com ", smtp_port=587, smtp_user="me@gmail.com", smtp_password="app pass", smtp_from="Me <me@gmail.com>", smtp_security="bogus")
        cfg = self.backend.get_gateway_config()
        self.assertEqual((cfg["smtp_host"], cfg["smtp_port"], cfg["smtp_password"], cfg["smtp_security"]), ("smtp.gmail.com", "587", "app pass", ""))
        self.assertEqual(self.backend._missing_fields(cfg), [])
        self.assertTrue(self.backend.gateway_is_live())
        with self.assertRaises(ValueError):
            self.backend.save_gateway_config("sendgrid")

    def test_old_gateway_table_gets_smtp_columns(self):
        legacy = os.path.join(self._tmp.name, "legacy_gateway.db")
        raw = sqlite3.connect(legacy)
        raw.executescript(
            """
            CREATE TABLE gateway_config (id INTEGER PRIMARY KEY CHECK (id = 1), provider TEXT NOT NULL DEFAULT 'managed',
                emailjs_service_id TEXT DEFAULT '', emailjs_template_id TEXT DEFAULT '', emailjs_public_key TEXT DEFAULT '',
                resend_api_key TEXT DEFAULT '', resend_from_email TEXT DEFAULT '');
            INSERT INTO gateway_config (id, provider, resend_api_key) VALUES (1, 'resend', 're_old');
            """
        )
        raw.commit()
        raw.close()
        cfg = ab.GradeAppBackend(legacy).get_gateway_config()
        self.assertEqual((cfg["provider"], cfg["resend_api_key"], cfg["smtp_host"]), ("resend", "re_old", ""))


class TestAccountAudit(BackendTestCase):
    """Findings from the security audit of the Streamlit edition."""

    # -- messages must not reveal who has an account
    def test_sign_in_failure_is_worded_identically_for_unknown_and_wrong_password(self):
        unknown = self.backend.sign_in("ghost@apex.edu", "Whatever123!")
        wrong = self.backend.sign_in("teacher@apex.edu", "Whatever123!")
        self.assertEqual(unknown, wrong)
        self.assertEqual(unknown["message"], "Invalid email or password.")

    def test_password_reset_cannot_be_used_to_find_registered_addresses(self):
        real = self.backend.request_password_reset("student@apex.edu")
        ghost = self.backend.request_password_reset("ghost@apex.edu")
        self.assertTrue(real["success"] and ghost["success"])
        self.assertEqual(set(real) - {"otp_code", "delivery"}, set(ghost) - {"otp_code", "delivery"})
        self.assertTrue(ghost["delivery"]["generic"])
        self.assertIsNone(ghost["otp_code"])
        self.assertEqual(self.backend.get_sent_emails("ghost@apex.edu"), [], "nothing is sent to an unregistered address")
        # a wrong/unknown code gives the same answer whether or not the account exists
        a = self.backend.reset_password("ghost@apex.edu", "123456", "GoodPassw0rd!")
        b = self.backend.reset_password("teacher@apex.edu", "123456", "GoodPassw0rd!")
        self.assertEqual(a["message"], b["message"])
        self.assertFalse(a["success"] or b["success"])

    def test_resend_is_neutral_for_unknown_and_verified_addresses(self):
        for address in ("ghost@apex.edu", "teacher@apex.edu"):
            res = self.backend.resend_signup_otp(address)
            self.assertTrue(res["success"])
            self.assertTrue(res["delivery"]["generic"])
            self.assertIsNone(res["otp_code"])
            self.assertEqual(self.backend.get_sent_emails(address), [])

    # -- code spam
    def test_codes_are_throttled_per_address_whether_or_not_it_has_an_account(self):
        with mock.patch.object(ab, "OTP_RESEND_COOLDOWN_SECONDS", 30):
            self.register()
            early = self.backend.resend_signup_otp("new.user@school.edu")
            self.assertFalse(early["success"])
            self.assertTrue(early["throttled"])
            self.assertIn("wait", early["message"])
            self.assertEqual(len(self.backend.get_sent_emails("new.user@school.edu")), 1, "no second email")
            for address in ("student@apex.edu", "ghost@apex.edu"):  # real and unregistered behave the same
                first = self.backend.request_password_reset(address)
                second = self.backend.request_password_reset(address)
                self.assertTrue(first["success"], address)
                self.assertFalse(second["success"], address)
                self.assertTrue(second["throttled"], address)
            # a registered-but-unverified address cannot be re-registered (and re-mailed) inside the window either
            again = self.backend.sign_up("Mail Bomber", "new.user@school.edu", "StrongPass123!")
            self.assertTrue(again.get("throttled"))

    def test_hourly_cap(self):
        with mock.patch.object(ab, "OTP_RESEND_COOLDOWN_SECONDS", 0):
            for _ in range(ab.OTP_MAX_PER_HOUR):
                self.assertTrue(self.backend.request_password_reset("student@apex.edu")["success"])
            capped = self.backend.request_password_reset("student@apex.edu")
            self.assertFalse(capped["success"])
            self.assertIn("Too many codes", capped["message"])
            self.assertTrue(self.backend.request_password_reset("teacher@apex.edu")["success"], "other addresses are unaffected")

    # -- squatting
    def test_unverified_address_cannot_be_squatted(self):
        squat = self.backend.sign_up("Squatter", "victim@school.edu", "Squatt3r-Pass!", role="admin")
        owner = self.backend.sign_up("Real Owner", "victim@school.edu", "Owner-Pass-123", role="student")
        self.assertTrue(squat["success"] and owner["success"])
        with self.backend._connect() as conn:
            self.assertEqual(conn.execute("SELECT COUNT(*) FROM users WHERE email = 'victim@school.edu'").fetchone()[0], 1)
        if squat["otp_code"] != owner["otp_code"]:
            self.assertFalse(self.backend.verify_signup_otp("victim@school.edu", squat["otp_code"])["success"])
        verified = self.backend.verify_signup_otp("victim@school.edu", owner["otp_code"])
        self.assertTrue(verified["success"])
        self.assertEqual((verified["user"]["name"], verified["user"]["role"]), ("Real Owner", "student"))
        self.assertFalse(self.backend.sign_in("victim@school.edu", "Squatt3r-Pass!")["success"])
        self.assertTrue(self.backend.sign_in("victim@school.edu", "Owner-Pass-123")["success"])
        late = self.backend.sign_up("Late Squatter", "victim@school.edu", "Squatt3r-Pass!")
        self.assertFalse(late["success"], "a verified address is taken")

    # -- sessions that survive a refresh
    def test_session_lifecycle(self):
        token = self.backend.create_session("teacher@apex.edu")
        self.assertGreaterEqual(len(token), 40)
        with self.backend._connect() as conn:
            stored = [r["token_hash"] for r in conn.execute("SELECT token_hash FROM sessions")]
        self.assertEqual(len(stored), 1)
        self.assertNotIn(token, stored, "only a hash of the token is stored")
        user = self.backend.resume_session(token)
        self.assertEqual(user["email"], "teacher@apex.edu")
        self.assertNotIn("password_hash", user)
        self.assertIsNone(self.backend.resume_session("not-a-real-token"))
        self.assertIsNone(self.backend.resume_session(""))
        self.assertIsNone(self.backend.resume_session("x" * 500))
        self.backend.end_session(token)
        self.assertIsNone(self.backend.resume_session(token))

    def test_sessions_expire_go_idle_and_are_revoked(self):
        def age(token, column, delta):
            with self.backend._connect() as conn:
                value = (datetime.now(timezone.utc) + delta).isoformat()
                conn.execute(f"UPDATE sessions SET {column} = ? WHERE token_hash = ?", (value, self.backend._token_hash(token)))

        t1 = self.backend.create_session("teacher@apex.edu")
        age(t1, "last_seen", -timedelta(hours=ab.SESSION_IDLE_HOURS, minutes=1))
        self.assertIsNone(self.backend.resume_session(t1), "idle too long")
        t2 = self.backend.create_session("teacher@apex.edu")
        age(t2, "expires_at", -timedelta(seconds=1))
        self.assertIsNone(self.backend.resume_session(t2), "past its absolute lifetime")
        # an active session is kept alive
        t3 = self.backend.create_session("teacher@apex.edu")
        age(t3, "last_seen", -timedelta(hours=ab.SESSION_IDLE_HOURS - 1))
        self.assertIsNotNone(self.backend.resume_session(t3))
        self.assertIsNotNone(self.backend.resume_session(t3), "touching it reset the idle clock")
        # a password reset signs every device out
        t4 = self.backend.create_session("student@apex.edu")
        req = self.backend.request_password_reset("student@apex.edu")
        self.assertTrue(self.backend.reset_password("student@apex.edu", req["otp_code"], "BrandNewPass456!")["success"])
        self.assertIsNone(self.backend.resume_session(t4))
        # sessions of an unverified or deleted account do not work
        res = self.register()
        unverified_token = self.backend.create_session("new.user@school.edu")
        self.assertIsNone(self.backend.resume_session(unverified_token), "unverified accounts cannot hold a session")
        self.backend.verify_signup_otp("new.user@school.edu", res["otp_code"])
        t5 = self.backend.create_session("new.user@school.edu")
        self.assertIsNotNone(self.backend.resume_session(t5))
        with self.backend._connect() as conn:
            conn.execute("DELETE FROM users WHERE email = 'new.user@school.edu'")
        self.assertIsNone(self.backend.resume_session(t5), "deleted account")
        self.backend.end_all_sessions("teacher@apex.edu")
        self.assertIsNone(self.backend.resume_session(t3))

    # -- administrator rights need a really-proven mailbox
    def test_superadmin_requires_a_mailbox_proven_by_a_real_email(self):
        with mock.patch.dict(os.environ, {"APEX_SUPERADMINS": "boss@school.edu, admin@apex.edu"}):
            # demo mode: the code is shown on screen, so entering it proves nothing
            res = self.backend.sign_up("Boss", "boss@school.edu", "StrongPass123!", role="admin")
            self.assertTrue(self.backend.verify_signup_otp("boss@school.edu", res["otp_code"])["success"])
            self.assertFalse(self.backend.is_superadmin("boss@school.edu"), "an on-screen code does not prove the mailbox")
            self.assertFalse(self.backend.is_superadmin("admin@apex.edu"), "seeded demo accounts never qualify")
            self.assertFalse(self.backend.is_superadmin("teacher@apex.edu"), "not listed")
            self.assertFalse(self.backend.is_superadmin("ghost@school.edu"))
            # a code that really arrived by e-mail does
            with FakeSMTPServer() as server:
                self.backend.save_gateway_config("smtp", smtp_host=server.host, smtp_port=str(server.port), smtp_user=server.username, smtp_password=server.password, smtp_from="a@b.co", smtp_security="none")
                with mock.patch.dict(os.environ, {"APEX_SUPERADMINS": "real.boss@school.edu"}):
                    self.backend.sign_up("Real Boss", "real.boss@school.edu", "StrongPass123!", role="admin")
                    self.assertFalse(self.backend.is_superadmin("real.boss@school.edu"), "unverified")
                    code = re.search(r"code is ([0-9]{6})", server.parts(server.messages[0])[0]).group(1)
                    verified = self.backend.verify_signup_otp("real.boss@school.edu", code)
                    self.assertTrue(verified["user"]["email_proven"])
                    self.assertTrue(self.backend.is_superadmin("real.boss@school.edu"))
            self.assertFalse(self.backend.is_superadmin(""))
        self.assertFalse(self.backend.is_superadmin("real.boss@school.edu"), "not listed any more")

    # -- input bounds
    def test_input_length_limits(self):
        self.assertFalse(self.backend.sign_up("N" * 121, "long.name@school.edu", "StrongPass123!")["success"])
        self.assertFalse(self.backend.sign_up("Pat", "x" * 250 + "@school.edu", "StrongPass123!")["success"])
        self.assertFalse(ab.evaluate_password_strength("Aa1!" * 33)["is_valid"], "over 128 characters")
        self.assertTrue(ab.evaluate_password_strength("Aa1!" * 32)["is_valid"])
        res = self.backend.sign_up("Pat Long", "pat.long@school.edu", "StrongPass123!", institution="I" * 500, roll_no="R" * 500)
        self.assertTrue(res["success"])
        self.backend.verify_signup_otp("pat.long@school.edu", res["otp_code"])
        user = self.backend.sign_in("pat.long@school.edu", "StrongPass123!")["user"]
        self.assertEqual((len(user["institution"]), len(user["roll_no"])), (120, 40))
        self.assertFalse(self.backend.sign_in("a@b.co", "p" * 2000)["success"])
        # CSV
        students, errors = ab.parse_csv_to_students("Name,Roll,Class,Math\n" + "N" * 500 + "," + "R" * 500 + "," + "C" * 500 + ",50\n")
        self.assertEqual((len(students[0]["name"]), len(students[0]["rollNo"]), len(students[0]["className"])), (120, 40, 60))
        wide = "Name,Roll,Class," + ",".join(f"S{i}" for i in range(ab.MAX_SUBJECTS_PER_STUDENT + 1)) + "\nA,1,X," + ",".join(["5"] * (ab.MAX_SUBJECTS_PER_STUDENT + 1))
        self.assertEqual(ab.parse_csv_to_students(wide)[0], [])
        self.assertIn("subject columns", ab.parse_csv_to_students(wide)[1][0])
        # tasks
        with mock.patch.object(ab, "MAX_TASKS_PER_USER", 2):
            self.backend.add_user_task("cap@school.edu", "one")
            self.backend.add_user_task("cap@school.edu", "two")
            with self.assertRaises(ValueError):
                self.backend.add_user_task("cap@school.edu", "three")

    # -- housekeeping
    def test_old_rows_are_pruned(self):
        old = (datetime.now(timezone.utc) - timedelta(days=30)).isoformat()
        with self.backend._connect() as conn:
            conn.execute("INSERT INTO otps (email, purpose, code, expires_at, used, attempts, created_at) VALUES ('old@x.co','signup','111111',?,0,0,?)", (old, old))
            conn.execute("INSERT INTO sent_emails (id, recipient_email, subject, verification_code, provider, status, html_body, external, created_at) VALUES ('m_old','old@x.co','s','1','managed','ok','b',0,?)", (old,))
            conn.execute("INSERT INTO sessions (token_hash, user_email, created_at, last_seen, expires_at) VALUES ('h_old','old@x.co',?,?,?)", (old, old, old))
        self.backend.request_password_reset("student@apex.edu")  # any send triggers housekeeping
        self.backend.create_session("teacher@apex.edu")
        with self.backend._connect() as conn:
            self.assertEqual(conn.execute("SELECT COUNT(*) FROM otps WHERE email = 'old@x.co'").fetchone()[0], 0)
            self.assertEqual(conn.execute("SELECT COUNT(*) FROM sent_emails WHERE id = 'm_old'").fetchone()[0], 0)
            self.assertEqual(conn.execute("SELECT COUNT(*) FROM sessions WHERE token_hash = 'h_old'").fetchone()[0], 0)

    def test_old_database_gets_the_new_columns(self):
        legacy = os.path.join(self._tmp.name, "v1.db")
        raw = sqlite3.connect(legacy)
        raw.executescript(
            """
            CREATE TABLE users (id TEXT PRIMARY KEY, name TEXT NOT NULL, email TEXT UNIQUE NOT NULL, role TEXT NOT NULL,
                role_label TEXT NOT NULL, institution TEXT NOT NULL, roll_no TEXT, salt TEXT NOT NULL,
                password_hash TEXT NOT NULL, is_verified INTEGER NOT NULL DEFAULT 0, created_at TEXT NOT NULL,
                failed_attempts INTEGER NOT NULL DEFAULT 0, locked_until TEXT);
            CREATE TABLE otps (id INTEGER PRIMARY KEY AUTOINCREMENT, email TEXT NOT NULL, purpose TEXT NOT NULL,
                code TEXT NOT NULL, expires_at TEXT NOT NULL, used INTEGER NOT NULL DEFAULT 0, attempts INTEGER NOT NULL DEFAULT 0);
            """
        )
        raw.commit()
        raw.close()
        upgraded = ab.GradeAppBackend(legacy)
        res = upgraded.sign_up("Legacy Lee", "lee@school.edu", "StrongPass123!")
        self.assertTrue(upgraded.verify_signup_otp("lee@school.edu", res["otp_code"])["success"])
        token = upgraded.create_session("lee@school.edu")
        self.assertEqual(upgraded.resume_session(token)["email"], "lee@school.edu")


class TestTenantIsolation(BackendTestCase):
    def test_sandboxes_and_tasks_are_private(self):
        alice = {"id": "usr_a", "email": "alice@school.edu", "name": "Alice", "role": "student", "institution": "X"}
        bob = {"id": "usr_b", "email": "bob@school.edu", "name": "Bob", "role": "faculty", "institution": "X"}
        a_box = self.backend.get_user_sandbox(alice)
        b_box = self.backend.get_user_sandbox(bob)
        self.assertNotEqual(a_box["id"], b_box["id"])

        task = self.backend.add_user_task("alice@school.edu", "Alice private revision", "Biology", "high", "2030-01-02")
        self.assertTrue(any(t["id"] == task["id"] for t in self.backend.get_user_tasks("alice@school.edu")))
        self.assertFalse(any(t["id"] == task["id"] for t in self.backend.get_user_tasks("bob@school.edu")))
        # Bob cannot toggle or delete Alice's task
        self.assertFalse(self.backend.toggle_user_task("bob@school.edu", task["id"]))
        self.assertFalse(self.backend.delete_user_task("bob@school.edu", task["id"]))
        self.assertTrue(self.backend.toggle_user_task("alice@school.edu", task["id"]))
        self.assertTrue(next(t for t in self.backend.get_user_tasks("alice@school.edu") if t["id"] == task["id"])["completed"])
        self.assertTrue(self.backend.delete_user_task("alice@school.edu", task["id"]))

    def test_saving_one_sandbox_does_not_touch_another(self):
        teacher = self.backend.sign_in("teacher@apex.edu", "Password123!")["user"]
        student = self.backend.sign_in("student@apex.edu", "Password123!")["user"]
        box = self.backend.get_user_sandbox(teacher)
        box["name"] = "Edited by teacher"
        self.backend.save_user_sandbox(teacher["email"], box)
        self.assertEqual(self.backend.get_user_sandbox(teacher)["name"], "Edited by teacher")
        self.assertNotEqual(self.backend.get_user_sandbox(student)["name"], "Edited by teacher")

    def test_task_validation(self):
        with self.assertRaises(ValueError):
            self.backend.add_user_task("a@b.co", "   ")
        with self.assertRaises(ValueError):
            self.backend.add_user_task("a@b.co", "Do it", due_date="tomorrow")
        task = self.backend.add_user_task("a@b.co", "x" * 500, priority="urgent")
        self.assertEqual(len(task["title"]), 200)
        self.assertEqual(task["priority"], "medium")

    def test_new_accounts_get_role_appropriate_workspaces(self):
        self.register("fac@school.edu", "Fac Ulty", role="faculty")
        self.register("stu@school.edu", "Stu Dent", role="student")
        fac = self.backend.get_user_sandbox({"id": "x", "email": "fac@school.edu", "name": "Fac Ulty", "role": "faculty"})
        stu = self.backend.get_user_sandbox({"id": "y", "email": "stu@school.edu", "name": "Stu Dent", "role": "student"})
        self.assertEqual(fac["teacherName"], "Fac Ulty")
        self.assertEqual(stu["students"][0]["name"], "Stu Dent")


class TestDatabaseHygiene(BackendTestCase):
    def test_connections_are_closed(self):
        with self.backend._connect() as conn:
            conn.execute("SELECT 1")
        with self.assertRaises(sqlite3.ProgrammingError):
            conn.execute("SELECT 1")

    def test_rollback_on_error(self):
        with self.assertRaises(RuntimeError):
            with self.backend._connect() as conn:
                conn.execute("INSERT INTO tasks (id, user_email, title, subject, priority, completed, created_at) VALUES ('t1','a@b.co','x','y','low',0,'now')")
                raise RuntimeError("boom")
        with self.backend._connect() as conn:
            self.assertEqual(conn.execute("SELECT COUNT(*) FROM tasks WHERE id = 't1'").fetchone()[0], 0)

    def test_old_database_is_migrated(self):
        legacy = os.path.join(self._tmp.name, "legacy.db")
        raw = sqlite3.connect(legacy)
        raw.executescript(
            """
            CREATE TABLE users (id TEXT PRIMARY KEY, name TEXT NOT NULL, email TEXT UNIQUE NOT NULL, role TEXT NOT NULL,
                role_label TEXT NOT NULL, institution TEXT NOT NULL, roll_no TEXT, salt TEXT NOT NULL,
                password_hash TEXT NOT NULL, is_verified INTEGER NOT NULL DEFAULT 0, created_at TEXT NOT NULL);
            CREATE TABLE otps (id INTEGER PRIMARY KEY AUTOINCREMENT, email TEXT NOT NULL, purpose TEXT NOT NULL,
                code TEXT NOT NULL, expires_at TEXT NOT NULL, used INTEGER NOT NULL DEFAULT 0);
            CREATE TABLE sent_emails (id TEXT PRIMARY KEY, recipient_email TEXT NOT NULL, subject TEXT NOT NULL,
                verification_code TEXT NOT NULL, provider TEXT NOT NULL, status TEXT NOT NULL, html_body TEXT NOT NULL,
                created_at TEXT NOT NULL);
            """
        )
        raw.commit()
        raw.close()
        upgraded = ab.GradeAppBackend(legacy)
        self.assertTrue(upgraded.sign_in("teacher@apex.edu", "Password123!")["success"])
        res = upgraded.sign_up("Legacy User", "legacy@school.edu", "StrongPass123!")
        self.assertTrue(upgraded.verify_signup_otp("legacy@school.edu", res["otp_code"])["success"])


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
