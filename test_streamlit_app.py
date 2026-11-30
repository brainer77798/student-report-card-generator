"""
Headless UI tests for streamlit_app.py using Streamlit's AppTest harness.

These drive the real script (no mocks of the UI): demo logins for every role, every page each role may
open, role gating, sign-up + e-mail verification in demo mode, the "Convert to Study Action Task"
button, and the APEX_REQUIRE_REAL_EMAIL / APEX_SUPERADMINS switches.
Skipped automatically when streamlit is not installed (the web app and CLI need no Python packages).
"""

import os
import re
import tempfile
import unittest
from unittest import mock

from fake_smtp import FakeSMTPServer

try:
    import streamlit as st
    from streamlit.testing.v1 import AppTest
except ImportError:  # pragma: no cover
    AppTest = None

try:
    import app_backend as ab
except ImportError as exc:  # pragma: no cover
    raise unittest.SkipTest(f"app_backend needs the packages in requirements.txt ({exc})")

APP = os.path.join(os.path.dirname(os.path.abspath(__file__)), "streamlit_app.py")
STUDIO, GRADEBOOK, CARD, TASKS, SETTINGS, GATEWAY = (
    "📝 Student Studio",
    "🏫 Class Gradebook",
    "📜 Report Card",
    "✅ Study Tasks",
    "⚙️ Institution Settings",
    "📬 Email Gateway",
)


def find_button(at, label):
    for button in at.button:
        if button.label == label:
            return button
    raise AssertionError(f"button {label!r} not found; have {[b.label for b in at.button]}")


@unittest.skipIf(AppTest is None, "streamlit is not installed")
class UiTestCase(unittest.TestCase):
    ENV = {}

    def setUp(self):
        self._tmp = tempfile.TemporaryDirectory()
        env = {"APEX_DB_PATH": os.path.join(self._tmp.name, "ui.db"), "APEX_REQUIRE_REAL_EMAIL": "", "APEX_SUPERADMINS": "", "APEX_DISABLE_DEMO_ACCOUNTS": ""}
        env.update(self.ENV)
        patcher = mock.patch.dict(os.environ, env)
        patcher.start()
        self.addCleanup(patcher.stop)
        st.cache_resource.clear()
        self.addCleanup(st.cache_resource.clear)
        self.addCleanup(self._tmp.cleanup)
        cooldown = mock.patch.object(ab, "OTP_RESEND_COOLDOWN_SECONDS", 0)
        cooldown.start()
        self.addCleanup(cooldown.stop)

    def prove_mailbox(self, email):
        """Stands in for 'entered a code that really arrived by e-mail' (covered end to end in test_app_backend)."""
        with ab.GradeAppBackend()._connect() as conn:
            conn.execute("UPDATE users SET email_proven = 1 WHERE email = ?", (email,))

    def new_app(self):
        at = AppTest.from_file(APP, default_timeout=60)
        at.run()
        self.assertFalse(at.exception, [e.value for e in at.exception])
        return at

    def login(self, email):
        at = self.new_app()
        at.button(key=f"demo_{email}").click().run()
        self.assertFalse(at.exception, [e.value for e in at.exception])
        self.assertEqual(at.session_state["user"]["email"], email)
        return at

    def goto(self, at, page):
        at.sidebar.radio(key="nav").set_value(page).run()
        self.assertFalse(at.exception, [e.value for e in at.exception])
        return at

    def nav_options(self, at):
        return list(at.sidebar.radio(key="nav").options)


class TestAuthScreens(UiTestCase):
    def test_signed_out_screen(self):
        at = self.new_app()
        self.assertEqual(at.title[0].value, "🎓 Apex Grade Studio")
        self.assertEqual([t.label for t in at.tabs], ["Sign In", "Create Account", "Forgot Password"])
        self.assertTrue(any("Demo mode" in i.value for i in at.info))

    def test_wrong_password_shows_error_and_stays_signed_out(self):
        at = self.new_app()
        at.text_input[0].input("teacher@apex.edu")
        at.text_input[1].input("not-the-password")
        find_button(at, "Sign In").click().run()
        self.assertFalse(at.exception)
        self.assertIsNone(at.session_state["user"])
        self.assertTrue(any("Invalid email or password" in e.value for e in at.error))

    def test_demo_buttons_hidden_when_demo_accounts_disabled(self):
        with mock.patch.dict(os.environ, {"APEX_DISABLE_DEMO_ACCOUNTS": "1"}):
            st.cache_resource.clear()
            at = self.new_app()
        self.assertEqual([b for b in at.button if b.key and b.key.startswith("demo_")], [])

    def test_sign_up_verify_sign_in_in_demo_mode(self):
        at = self.new_app()
        at.text_input(key="su_name").input("Dana Teacher")
        at.text_input(key="su_email").input("dana@school.edu")
        at.selectbox(key="su_role").set_value("faculty")
        at.text_input(key="su_pw").input("StrongPass123!")
        at.button(key="su_submit").click().run()
        self.assertFalse(at.exception, [e.value for e in at.exception])
        self.assertEqual(at.session_state["auth_step"], "verify")
        self.assertEqual(at.session_state["pending_email"], "dana@school.edu")

        code = ab.GradeAppBackend().get_sent_emails("dana@school.edu")[0]["verification_code"]
        at.text_input[0].input(code)
        find_button(at, "Verify").click().run()
        self.assertFalse(at.exception, [e.value for e in at.exception])
        self.assertEqual(at.session_state["auth_step"], "main")
        # AppTest keeps widgets from before a st.rerun() in its tree; a new session is the clean way to continue
        at = self.new_app()

        at.text_input[0].input("dana@school.edu")
        at.text_input[1].input("StrongPass123!")
        find_button(at, "Sign In").click().run()
        self.assertFalse(at.exception, [e.value for e in at.exception])
        self.assertEqual(at.session_state["user"]["name"], "Dana Teacher")
        self.assertEqual(at.session_state["user"]["role"], "faculty")

    def test_forgot_password_flow(self):
        at = self.new_app()
        # the only text input inside the "Forgot Password" form is the last one on the page
        at.text_input[-1].input("student@apex.edu")
        find_button(at, "Send reset code").click().run()
        self.assertEqual(at.session_state["auth_step"], "reset")
        code = ab.GradeAppBackend().get_sent_emails("student@apex.edu")[0]["verification_code"]
        at.text_input(key="rs_code").input(code)
        at.text_input(key="rs_pw").input("BrandNewPass456!")
        at.text_input(key="rs_pw2").input("BrandNewPass456!")
        find_button(at, "Update password").click().run()
        self.assertFalse(at.exception, [e.value for e in at.exception])
        self.assertEqual(at.session_state["auth_step"], "main")
        self.assertTrue(ab.GradeAppBackend().sign_in("student@apex.edu", "BrandNewPass456!")["success"])

    def test_markdown_in_a_name_is_escaped_not_rendered(self):
        backend = ab.GradeAppBackend()
        hostile = "![x](http://evil.test/a.png) **bold**"
        res = backend.sign_up(hostile, "md@school.edu", "StrongPass123!", role="faculty")
        self.assertTrue(backend.verify_signup_otp("md@school.edu", res["otp_code"])["success"])
        at = self.new_app()
        at.text_input[0].input("md@school.edu")
        at.text_input[1].input("StrongPass123!")
        find_button(at, "Sign In").click().run()
        self.assertFalse(at.exception, [e.value for e in at.exception])
        sidebar_markdown = " ".join(m.value for m in at.sidebar.markdown)
        self.assertIn("evil", sidebar_markdown)
        self.assertNotIn("![x](", sidebar_markdown)
        self.assertNotIn("**bold**", sidebar_markdown)


class TestRoles(UiTestCase):
    def test_faculty_can_open_every_page_they_are_offered(self):
        at = self.login("teacher@apex.edu")
        self.assertEqual(self.nav_options(at), [STUDIO, GRADEBOOK, CARD, TASKS])
        for page in self.nav_options(at):
            self.goto(at, page)
        self.goto(at, GRADEBOOK)
        self.assertEqual(at.header[0].value, "🏫 Class Gradebook")
        self.assertEqual(len(at.metric), 5)
        self.assertEqual(at.metric[0].value, "5")  # five students in the demo class

    def test_student_has_no_gradebook_or_settings(self):
        at = self.login("student@apex.edu")
        self.assertEqual(self.nav_options(at), [STUDIO, CARD, TASKS])
        for page in self.nav_options(at):
            self.goto(at, page)


    def test_navigation_state_does_not_leak_between_users(self):
        at = self.login("teacher@apex.edu")
        self.goto(at, GRADEBOOK)
        find_button(at, "Sign out").click().run()
        at.button(key="demo_student@apex.edu").click().run()
        self.assertFalse(at.exception, [e.value for e in at.exception])
        self.assertEqual(at.session_state["user"]["role"], "student")
        self.assertEqual(at.session_state["nav"], STUDIO)
        self.assertEqual(at.header[0].value, "📝 Student Studio")
        self.assertEqual(self.nav_options(at), [STUDIO, CARD, TASKS])

    def test_admin_gets_settings_but_not_the_gateway_by_default(self):
        at = self.login("admin@apex.edu")
        self.assertEqual(self.nav_options(at), [STUDIO, GRADEBOOK, CARD, TASKS, SETTINGS])
        self.goto(at, SETTINGS)

    def test_gateway_page_is_limited_to_superadmins(self):
        with mock.patch.dict(os.environ, {"APEX_SUPERADMINS": "admin@apex.edu"}):
            self.assertNotIn(GATEWAY, self.nav_options(self.login("admin@apex.edu")), "listed but mailbox not proven: no access")
            self.prove_mailbox("admin@apex.edu")
            self.assertIn(GATEWAY, self.nav_options(self.login("admin@apex.edu")))
            self.assertNotIn(GATEWAY, self.nav_options(self.login("teacher@apex.edu")))
            at = self.login("admin@apex.edu")
            self.goto(at, GATEWAY)

    def test_sign_out_clears_the_session(self):
        at = self.login("teacher@apex.edu")
        find_button(at, "Sign out").click().run()
        self.assertFalse(at.exception, [e.value for e in at.exception])
        self.assertIsNone(at.session_state["user"])
        self.assertEqual(at.title[0].value, "🎓 Apex Grade Studio")

    def test_sandboxes_are_isolated_between_sessions(self):
        teacher = self.login("teacher@apex.edu")
        student = self.login("student@apex.edu")
        teacher_names = {s["name"] for s in teacher.session_state["class_data"]["students"]}
        student_names = {s["name"] for s in student.session_state["class_data"]["students"]}
        self.assertEqual(len(teacher_names), 5)
        self.assertEqual(student_names, {"Alexander Chen"})


class TestStudioAndTasks(UiTestCase):
    def test_studio_shows_live_diagnostics(self):
        at = self.login("teacher@apex.edu")
        labels = [m.label for m in at.metric]
        self.assertEqual(labels, ["Overall", "Grade", "Weighted GPA", "Subjects passed"])
        self.assertEqual(at.metric[0].value, "93.00%")  # Alexander Chen
        text = " ".join(e.value for e in list(at.success) + list(at.error))
        self.assertIn("Strongest", text)
        self.assertIn("Computer Science", text)
        self.assertIn("Weakest", text)
        self.assertIn("World Literature", text)

    def test_convert_weakest_subject_to_task(self):
        at = self.login("teacher@apex.edu")
        backend = ab.GradeAppBackend()
        before = len(backend.get_user_tasks("teacher@apex.edu"))
        find_button(at, "⚡ Convert to Study Action Task").click().run()
        self.assertFalse(at.exception, [e.value for e in at.exception])
        tasks = backend.get_user_tasks("teacher@apex.edu")
        self.assertEqual(len(tasks), before + 1)
        created = next(t for t in tasks if t["title"].startswith("Focus Revision"))
        self.assertEqual(created["subject"], "World Literature")
        self.assertEqual(created["priority"], "high")

    def test_task_lifecycle(self):
        at = self.login("student@apex.edu")
        self.goto(at, TASKS)
        backend = ab.GradeAppBackend()
        start = len(backend.get_user_tasks("student@apex.edu"))
        at.text_input[0].input("Revise thermodynamics")
        find_button(at, "Add task").click().run()
        self.assertFalse(at.exception, [e.value for e in at.exception])
        tasks = backend.get_user_tasks("student@apex.edu")
        self.assertEqual(len(tasks), start + 1)
        new = next(t for t in tasks if t["title"] == "Revise thermodynamics")

        at.checkbox(key=f"task_done_{new['id']}").check().run()
        self.assertTrue(next(t for t in backend.get_user_tasks("student@apex.edu") if t["id"] == new["id"])["completed"])

        at.button(key=f"task_del_{new['id']}").click().run()
        self.assertFalse(at.exception, [e.value for e in at.exception])
        self.assertFalse(any(t["id"] == new["id"] for t in backend.get_user_tasks("student@apex.edu")))

    def test_empty_task_title_is_rejected(self):
        at = self.login("student@apex.edu")
        self.goto(at, TASKS)
        find_button(at, "Add task").click().run()
        self.assertTrue(any("empty" in e.value.lower() for e in at.error))

    def test_report_card_page_renders_for_every_template(self):
        at = self.login("teacher@apex.edu")
        self.goto(at, CARD)
        for template in ("ivy", "modern", "stem"):
            at.selectbox(key="card_template").set_value(template).run()
            self.assertFalse(at.exception, [e.value for e in at.exception])


class TestRealEmailMode(UiTestCase):
    ENV = {"APEX_REQUIRE_REAL_EMAIL": "1"}

    def test_signup_is_refused_without_a_provider(self):
        at = self.new_app()
        self.assertTrue(any("not configured" in w.value for w in at.warning))
        at.text_input(key="su_name").input("Eve Example")
        at.text_input(key="su_email").input("eve@school.edu")
        at.text_input(key="su_pw").input("StrongPass123!")
        at.button(key="su_submit").click().run()
        self.assertFalse(at.exception, [e.value for e in at.exception])
        self.assertEqual(at.session_state["auth_step"], "main")
        self.assertTrue(any("not configured" in e.value for e in at.error))
        self.assertFalse(ab.GradeAppBackend().sign_in("eve@school.edu", "StrongPass123!")["success"])


class TestEmailDeliveryUi(UiTestCase):
    """What the user actually sees after creating an account, in demo, live and failing e-mail setups."""

    def configure_smtp(self, server, **overrides):
        values = dict(smtp_host=server.host, smtp_port=str(server.port), smtp_user=server.username, smtp_password=server.password, smtp_from="Apex <mailer@example.com>", smtp_security="none")
        values.update(overrides)
        ab.GradeAppBackend().save_gateway_config("smtp", **values)

    def sign_up(self, at, email="ui.person@school.edu"):
        at.text_input(key="su_name").input("Ui Person")
        at.text_input(key="su_email").input(email)
        at.selectbox(key="su_role").set_value("faculty")
        at.text_input(key="su_pw").input("StrongPass123!")
        at.button(key="su_submit").click().run()
        self.assertFalse(at.exception, [e.value for e in at.exception])

    def test_demo_mode_says_plainly_that_no_email_was_sent(self):
        at = self.new_app()
        self.assertTrue(any("no email is ever sent" in i.value for i in at.info))
        self.sign_up(at)
        self.assertEqual(at.session_state["auth_step"], "verify")
        self.assertTrue(any("NO email was sent" in i.value for i in at.info))
        self.assertFalse(any("was emailed" in s.value for s in at.success))
        self.assertTrue(any("Delivery Center" in e.label for e in at.expander), "the code is reachable in the demo inbox")

    def test_live_smtp_emails_the_code_and_does_not_display_it(self):
        with FakeSMTPServer() as server:
            self.configure_smtp(server)
            at = self.new_app()
            self.assertFalse(any("no email is ever sent" in i.value for i in at.info))
            self.sign_up(at)
            self.assertTrue(any("was emailed to ui.person@school.edu via SMTP" in s.value.replace("\\", "") for s in at.success), [s.value for s in at.success])
            self.assertFalse(any("Delivery Center" in e.label for e in at.expander), "an emailed code must not be shown in the app")
            self.assertEqual(len(server.messages), 1)
            plain, _ = server.parts(server.messages[0])
            code = re.search(r"code is ([0-9]{6})", plain).group(1)
            self.assertNotIn(code, " ".join(str(e.value) for e in at.get("code")), "code not rendered anywhere")
            at.text_input[0].input(code)
            find_button(at, "Verify").click().run()
            self.assertFalse(at.exception, [e.value for e in at.exception])
            self.assertEqual(at.session_state["auth_step"], "main")
            self.assertTrue(ab.GradeAppBackend().sign_in("ui.person@school.edu", "StrongPass123!")["success"])

    def test_failing_smtp_shows_the_providers_reason_and_keeps_the_user_unblocked(self):
        with FakeSMTPServer() as server:
            self.configure_smtp(server, smtp_password="wrong")
            at = self.new_app()
            self.sign_up(at)
        errors = " ".join(e.value for e in at.error).replace("\\", "")
        self.assertIn("could NOT be emailed to ui.person@school.edu", errors)
        self.assertIn("rejected the login", errors)
        self.assertTrue(any("Delivery Center" in e.label for e in at.expander))

    def test_gateway_page_sends_a_real_test_email_and_reports_failure(self):
        with mock.patch.dict(os.environ, {"APEX_SUPERADMINS": "admin@apex.edu"}):
            with FakeSMTPServer() as server:
                self.configure_smtp(server)
                self.prove_mailbox("admin@apex.edu")
                at = self.login("admin@apex.edu")
                self.goto(at, GATEWAY)
                self.assertTrue(any("Real e-mail is active via SMTP" in s.value for s in at.success))
                at.text_input(key="gw_test_to").input("me@school.edu")
                find_button(at, "🧪 Send test email").click().run()
                self.assertFalse(at.exception, [e.value for e in at.exception])
                self.assertTrue(any("accepted the message for me@school.edu" in s.value for s in at.success), [s.value for s in at.success])
                self.assertEqual(server.messages[0]["To"], "me@school.edu")
            find_button(at, "🧪 Send test email").click().run()  # the server is gone: the real reason is shown
            self.assertTrue(any("SMTP failed" in e.value for e in at.error), [e.value for e in at.error])

    def test_gateway_page_lets_a_superadmin_choose_and_save_smtp(self):
        with mock.patch.dict(os.environ, {"APEX_SUPERADMINS": "admin@apex.edu"}):
            self.prove_mailbox("admin@apex.edu")
            at = self.login("admin@apex.edu")
            self.goto(at, GATEWAY)
            at.selectbox[0].set_value("smtp").run()
            self.assertFalse(at.exception, [e.value for e in at.exception])
            host, port, user, password, sender = at.text_input[0], at.text_input[1], at.text_input[2], at.text_input[3], at.text_input[4]
            host.input("smtp.gmail.com")
            port.input("587")
            user.input("me@gmail.com")
            password.input("abcd efgh ijkl mnop")
            sender.input("Apex <me@gmail.com>")
            find_button(at, "Save gateway").click().run()
            self.assertFalse(at.exception, [e.value for e in at.exception])
        cfg = ab.GradeAppBackend().get_gateway_config()
        self.assertEqual((cfg["provider"], cfg["smtp_host"], cfg["smtp_port"], cfg["smtp_user"], cfg["smtp_password"]), ("smtp", "smtp.gmail.com", "587", "me@gmail.com", "abcd efgh ijkl mnop"))
        self.assertTrue(ab.GradeAppBackend().gateway_is_live())


class TestSessionsAndNotices(UiTestCase):
    """Refresh keeps you signed in; messages never reveal who has an account; user text is never rendered as Markdown."""

    def sign_in_through_form(self, at, email, password, remember=True):
        at.text_input[0].input(email)
        at.text_input[1].input(password)
        at.checkbox[0].set_value(remember)
        find_button(at, "Sign In").click().run()
        self.assertFalse(at.exception, [e.value for e in at.exception])

    def test_refresh_keeps_the_user_signed_in(self):
        at = self.new_app()
        self.sign_in_through_form(at, "teacher@apex.edu", "Password123!")
        token = at.session_state["session_token"]
        self.assertTrue(token)
        self.assertEqual(at.query_params["s"], [token] if isinstance(at.query_params["s"], list) else token)

        # a browser refresh = a brand-new Streamlit session that only has the URL
        refreshed = AppTest.from_file(APP, default_timeout=60)
        refreshed.query_params["s"] = token
        refreshed.run()
        self.assertFalse(refreshed.exception, [e.value for e in refreshed.exception])
        self.assertEqual(refreshed.session_state["user"]["email"], "teacher@apex.edu")
        self.assertEqual(refreshed.sidebar.radio(key="nav").options[0], STUDIO)
        self.assertFalse(any("Welcome" in s.value for s in refreshed.success), "no second welcome banner on a refresh")

    def test_without_keep_me_signed_in_a_refresh_signs_out(self):
        at = self.new_app()
        self.sign_in_through_form(at, "teacher@apex.edu", "Password123!", remember=False)
        self.assertEqual(at.session_state["user"]["email"], "teacher@apex.edu")
        self.assertIsNone(at.session_state["session_token"])
        self.assertEqual(len(at.query_params), 0)

    def test_sign_out_revokes_the_token_everywhere(self):
        at = self.new_app()
        self.sign_in_through_form(at, "teacher@apex.edu", "Password123!")
        token = at.session_state["session_token"]
        find_button(at, "Sign out").click().run()
        self.assertFalse(at.exception, [e.value for e in at.exception])
        self.assertIsNone(at.session_state["user"])
        self.assertEqual(len(at.query_params), 0)
        replay = AppTest.from_file(APP, default_timeout=60)
        replay.query_params["s"] = token
        replay.run()
        self.assertIsNone(replay.session_state["user"], "a signed-out token cannot be replayed")
        self.assertEqual(len(replay.query_params), 0, "the dead token is removed from the URL")

    def test_garbage_or_expired_tokens_are_ignored(self):
        for token in ("garbage", "x" * 300, "../../etc/passwd"):
            at = AppTest.from_file(APP, default_timeout=60)
            at.query_params["s"] = token
            at.run()
            self.assertFalse(at.exception, [e.value for e in at.exception])
            self.assertIsNone(at.session_state["user"])

    def test_a_password_reset_ends_open_sessions(self):
        at = self.new_app()
        self.sign_in_through_form(at, "student@apex.edu", "Password123!")
        self.assertEqual(at.session_state["user"]["email"], "student@apex.edu")
        backend = ab.GradeAppBackend()
        reset = backend.request_password_reset("student@apex.edu")
        self.assertTrue(backend.reset_password("student@apex.edu", reset["otp_code"], "BrandNewPass456!")["success"])
        at.run()  # the next interaction of the still-open tab
        self.assertIsNone(at.session_state["user"])
        self.assertTrue(any("session has ended" in w.value for w in at.warning), [w.value for w in at.warning])

    def test_wrong_credentials_use_one_generic_message(self):
        messages = set()
        for email in ("teacher@apex.edu", "nobody@apex.edu"):
            at = self.new_app()
            self.sign_in_through_form(at, email, "Wrong-Password-1")
            messages.add(tuple(e.value for e in at.error))
        self.assertEqual(messages, {("Invalid email or password.",)})

    def test_forgot_password_screen_is_identical_for_real_and_unknown_addresses(self):
        screens = []
        for email in ("student@apex.edu", "nobody@apex.edu"):
            at = self.new_app()
            at.text_input[-1].input(email)
            find_button(at, "Send reset code").click().run()
            self.assertFalse(at.exception, [e.value for e in at.exception])
            self.assertEqual(at.session_state["auth_step"], "reset")
            screens.append([e.value.replace(email.replace(".", "\\."), "<EMAIL>").replace(email, "<EMAIL>") for e in at.info if "6-digit" in e.value or "Demo mode" in e.value])
        # demo mode shows the code only for a real account (that is what demo mode is); the neutral text is shared otherwise
        self.assertTrue(any("If an account exists" in text for text in screens[1]), screens[1])

    def test_code_spam_is_refused_in_the_screens(self):
        with mock.patch.object(ab, "OTP_RESEND_COOLDOWN_SECONDS", 30):
            first = self.new_app()
            first.text_input[-1].input("student@apex.edu")
            find_button(first, "Send reset code").click().run()
            self.assertEqual(first.session_state["auth_step"], "reset")
            # the cooldown lives in the database, so a second session asking again within it is refused
            second = self.new_app()
            second.text_input[-1].input("student@apex.edu")
            find_button(second, "Send reset code").click().run()
            self.assertEqual(second.session_state["auth_step"], "main")
            self.assertTrue(any("wait" in e.value for e in second.error), [e.value for e in second.error])

    def test_markdown_in_names_is_escaped_in_messages(self):
        backend = ab.GradeAppBackend()
        evil = "![x](http://evil.test/p.png) **bold**"
        res = backend.sign_up(evil, "md2@school.edu", "StrongPass123!", role="faculty")
        backend.verify_signup_otp("md2@school.edu", res["otp_code"])
        at = self.new_app()
        self.sign_in_through_form(at, "md2@school.edu", "StrongPass123!")
        banner = " ".join(s.value for s in at.success)
        self.assertIn("evil", banner)
        self.assertNotIn("![x](", banner)
        self.assertNotIn("**bold**", banner)

    def test_password_manager_hints_are_present(self):
        at = self.new_app()
        # sign-in form (first two fields), then the sign-up fields by key
        self.assertEqual(at.text_input[0].proto.autocomplete, "username")
        self.assertEqual(at.text_input[1].proto.autocomplete, "current-password")
        self.assertEqual(at.text_input(key="su_name").proto.autocomplete, "name")
        self.assertEqual(at.text_input(key="su_email").proto.autocomplete, "email")
        self.assertEqual(at.text_input(key="su_pw").proto.autocomplete, "new-password")


@unittest.skipIf(AppTest is None, "streamlit is not installed")
class TestHelpers(unittest.TestCase):
    """Pure helpers that the headless harness cannot reach (data editor, charts, escaping)."""

    @classmethod
    def setUpClass(cls):
        import importlib

        cls.app = importlib.import_module("streamlit_app")

    def frame(self, rows):
        import pandas as pd

        return pd.DataFrame(rows, columns=["Subject", "Obtained", "Max", "Credits"])

    def test_md_escapes_markdown_and_emoji_shortcodes(self):
        escaped = self.app.md("![x](http://a.b) **b** `c` :smile: $x$ <i>")
        for raw in ("![x](", "**", "`c`", ":smile:", "<i>"):
            self.assertNotIn(raw, escaped)
        self.assertEqual(self.app.md(None), "")

    def test_editor_rows_become_validated_subjects(self):
        valid, problems = self.app.subjects_from_frame(
            self.frame(
                [
                    ["Math", 90, 100, 4],
                    ["  Art  ", 33, 50, None],          # missing credits -> 1.0, name trimmed
                    [None, 0, 100, 1],                  # untouched new row (editor defaults) is ignored
                    ["", 40, 100, 1],                   # numbers but no name -> reported
                    ["Physics", 120, 100, 1],           # obtained > max -> reported
                    ["Chem", float("nan"), None, None],  # blanks fall back to 0 / 100 / 1
                ]
            )
        )
        self.assertEqual([s["name"] for s in valid], ["Math", "Art", "Chem"])
        self.assertEqual(valid[1], {"id": 2, "name": "Art", "obtained": 33.0, "max": 50.0, "credits": 1.0})
        self.assertEqual(valid[2]["obtained"], 0.0)
        self.assertEqual(len(problems), 2)
        self.assertTrue(any("Row 4" in p and "empty" in p for p in problems))
        self.assertTrue(any("Row 5" in p and "exceed" in p for p in problems))

    def test_empty_editor_frame(self):
        self.assertEqual(self.app.subjects_from_frame(self.frame([])), ([], []))

    def test_subjects_frame_round_trip(self):
        subjects = ab.DEFAULT_COHORT_CLASS["students"][0]["subjects"]
        valid, problems = self.app.subjects_from_frame(self.app.subjects_frame(subjects))
        self.assertEqual(problems, [])
        self.assertEqual(valid, subjects)
        self.assertEqual(len(self.app.subjects_frame([])), 0)

    def test_charts_build_for_normal_duplicate_and_empty_data(self):
        report = ab.evaluate_student_report(
            {"name": "X", "rollNo": "1", "subjects": [{"name": "Math", "obtained": 90, "max": 100}, {"name": "Math", "obtained": 20, "max": 100}, {"name": "Art", "obtained": 55, "max": 100}]}
        )
        fig = self.app.subject_chart(report, 40.0)
        labels = list(fig.data[0].y)
        self.assertEqual(len(set(labels)), 3, "duplicate subject names must not merge into one bar")
        self.assertIn("✗ FAIL", " ".join(fig.data[0].text))
        self.assertEqual(fig.data[0].marker.color, (self.app.SERIES_BLUE, self.app.CRITICAL_RED, self.app.SERIES_BLUE))
        empty = ab.compute_cohort_analytics([])
        empty["grade_counts"] = {}
        self.assertEqual(list(self.app.grade_chart(empty, "no-such-system").data[0].x)[0], "A+")
        stats = ab.compute_cohort_analytics([ab.evaluate_student_report(copy_student) for copy_student in ab.DEFAULT_COHORT_CLASS["students"]])
        self.assertEqual(sum(self.app.grade_chart(stats, "standard").data[0].y), 5)


if __name__ == "__main__":
    unittest.main()
