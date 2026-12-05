"""
Tests for supabase_backend.py (accounts and workspaces) with a fake Supabase transport.

The fake follows Supabase Auth's rules the app depends on (one-time link tokens, expiry, unconfirmed sign-ins, the
"different password" rule, rate limits, network errors) and a workspaces table that is private per account, like the
row-level security in supabase/schema.sql. It sends no e-mail and makes no network calls.
"""

import base64
import json
import secrets
import time
import unittest
from urllib.parse import urlsplit

import requests

import supabase_backend as sb


class FakeResponse:
    def __init__(self, status, body=None):
        self.status_code = status
        self._body = body
        self.content = b"" if body is None else json.dumps(body).encode()

    def json(self):
        return self._body


class FakeSupabase:
    """Routes the same requests the app makes; keeps accounts, link tokens, sessions and workspace rows in memory."""

    def __init__(self, *, offline=False, confirm=True, resend_interval=60):
        self.offline = offline
        self.confirm = confirm
        self.resend_interval = resend_interval
        self.users = {}        # email -> {id, email, password, confirmed, metadata}
        self.links = {}        # token_hash -> {email, type, used, expires}: the links Supabase e-mails
        self.mailbox = []      # what Supabase would e-mail (the link carries the token)
        self.tokens = {}       # access token -> user id
        self.workspaces = {}   # user id -> data (private per account)
        self.throttle = {}
        self.refresh_tokens = {}
        self.calls = []
        self.count = 0

    # the requests.Session-compatible entry point
    def request(self, method, url, headers=None, json=None, params=None, timeout=None):
        if self.offline:
            raise requests.ConnectionError("no network")
        path = urlsplit(url).path
        self.calls.append((method, path, headers or {}, json, params or {}))
        return self._route(method, path, headers or {}, json or {}, params or {})

    def _route(self, method, path, headers, body, params):
        if path == "/auth/v1/signup":
            return self._signup(body)
        if path == "/auth/v1/verify":
            return self._verify(body)
        if path == "/auth/v1/resend":
            return self._resend(body)
        if path == "/auth/v1/token" and params.get("grant_type") == "password":
            return self._password_grant(body)
        if path == "/auth/v1/token" and params.get("grant_type") == "refresh_token":
            return self._refresh(body)
        if path == "/auth/v1/recover":
            return self._recover(body)
        if path == "/auth/v1/user" and method == "PUT":
            return self._update_user(headers, body)
        if path == "/auth/v1/logout":
            return FakeResponse(204)
        if path == "/functions/v1/delete-account":
            return self._delete(headers)
        if path == "/rest/v1/workspaces":
            return self._workspace(method, headers, body, params)
        return FakeResponse(404, {"msg": "not found"})

    # ---- helpers
    def _session(self, user):
        self.count += 1
        token = f"at_{user['id']}_{self.count}"
        self.tokens[token] = user["id"]
        self.refresh_tokens[f"rt_{token}"] = user["id"]
        return {"access_token": token, "refresh_token": f"rt_{token}", "token_type": "bearer",
                "expires_in": 3600, "expires_at": int(time.time()) + 3600, "user": self._public(user)}

    def _public(self, user):
        return {"id": user["id"], "email": user["email"], "user_metadata": dict(user["metadata"]),
                "created_at": "2026-01-01T00:00:00Z", "identities": [{"provider": "email"}]}

    def _issue(self, email, kind):
        token = secrets.token_hex(32)
        self.links[token] = {"email": email, "type": kind, "used": False, "expires": time.time() + 3600}
        self.mailbox.append({"to": email, "type": kind, "token": token})
        self.throttle[email] = time.time() + self.resend_interval

    def _limited(self, email):
        until = self.throttle.get(email, 0)
        if until > time.time():
            return FakeResponse(429, {"code": 429, "error_code": "over_email_send_rate_limit",
                                      "msg": "For security purposes, you can only request this after 60 seconds."})
        return None

    def user_for(self, token):
        uid = self.tokens.get(token)
        return next((u for u in self.users.values() if u["id"] == uid), None)

    # ---- routes
    def _signup(self, body):
        email = body["email"].lower()
        if email in self.users and self.users[email]["confirmed"]:
            return FakeResponse(200, {"id": "hidden", "email": email, "identities": []})
        user = self.users.get(email) or {"id": f"u{len(self.users) + 1}", "email": email, "confirmed": False}
        user["password"], user["metadata"] = body["password"], body.get("data", {})
        self.users[email] = user
        if self.confirm is False:
            user["confirmed"] = True
            return FakeResponse(200, self._session(user))
        self._issue(email, "signup")
        return FakeResponse(200, self._public(user))

    def _verify(self, body):
        # POST /auth/v1/verify with a token hash from the e-mailed link: type "email" for sign-up, "recovery" for a reset
        entry = self.links.get(str(body.get("token_hash") or ""))
        wanted = {"email": "signup", "recovery": "recovery"}.get(body.get("type"))
        user = self.users.get(entry["email"]) if entry else None
        valid = bool(entry and user and wanted == entry["type"] and not entry["used"] and time.time() <= entry["expires"])
        if not valid:
            return FakeResponse(403, {"code": 403, "error_code": "otp_expired", "msg": "Token has expired or is invalid"})
        entry["used"] = True
        if entry["type"] == "signup":
            user["confirmed"] = True
        return FakeResponse(200, self._session(user))

    def _resend(self, body):
        email = body["email"].lower()
        user = self.users.get(email)
        if user and not user["confirmed"]:
            limited = self._limited(email)
            if limited:
                return limited
            self._issue(email, "signup")
        return FakeResponse(200, {})

    def _password_grant(self, body):
        user = self.users.get(body["email"].lower())
        if not user or user["password"] != body["password"]:
            return FakeResponse(400, {"code": 400, "error_code": "invalid_credentials", "msg": "Invalid login credentials"})
        if not user["confirmed"]:
            return FakeResponse(400, {"code": 400, "error_code": "email_not_confirmed", "msg": "Email not confirmed"})
        return FakeResponse(200, self._session(user))

    def _refresh(self, body):
        uid = self.refresh_tokens.get(body.get("refresh_token"))
        user = next((u for u in self.users.values() if u["id"] == uid), None)
        if not user:
            return FakeResponse(400, {"code": 400, "error_code": "refresh_token_not_found", "msg": "Invalid Refresh Token"})
        return FakeResponse(200, self._session(user))

    def _recover(self, body):
        email = body["email"].lower()
        user = self.users.get(email)
        if user and user["confirmed"]:
            limited = self._limited(email)
            if limited:
                return limited
            self._issue(email, "recovery")
        return FakeResponse(200, {})

    def _update_user(self, headers, body):
        user = self.user_for(headers.get("Authorization", "").replace("Bearer ", ""))
        if not user:
            return FakeResponse(401, {"code": 401, "error_code": "session_not_found", "msg": "Auth session missing!"})
        if user["password"] == body["password"]:
            return FakeResponse(422, {"code": 422, "error_code": "same_password",
                                      "msg": "New password should be different from the old password."})
        user["password"] = body["password"]
        return FakeResponse(200, self._public(user))

    def _delete(self, headers):
        user = self.user_for(headers.get("Authorization", "").replace("Bearer ", ""))
        if not user:
            return FakeResponse(401, {"msg": "Missing authorization header"})
        self.users.pop(user["email"], None)
        self.workspaces.pop(user["id"], None)  # the cascade in schema.sql
        return FakeResponse(200, {"success": True})

    workspace_failure = None  # tests: (status, body) returned for every workspace call, as the database would answer

    def _workspace(self, method, headers, body, params):
        if self.workspace_failure:
            return FakeResponse(*self.workspace_failure)
        user = self.user_for(headers.get("Authorization", "").replace("Bearer ", ""))
        if not user:
            return FakeResponse(401, {"message": "JWT expired"})
        if method == "GET":
            wanted = params.get("user_id", "").replace("eq.", "")
            if wanted != user["id"]:
                return FakeResponse(200, [])  # row-level security: other people's rows are simply not returned
            return FakeResponse(200, [{"data": self.workspaces[user["id"]]}] if user["id"] in self.workspaces else [])
        if method == "POST":
            if body["user_id"] != user["id"]:
                return FakeResponse(403, {"message": "new row violates row-level security policy"})
            self.workspaces[user["id"]] = body["data"]
            return FakeResponse(201, None)
        return FakeResponse(405, {})


def make_client(fake=None):
    fake = fake or FakeSupabase()
    return sb.CloudClient(url="https://demo-project.supabase.co", publishable_key="sb_publishable_test", transport=fake), fake


def service_key():
    part = base64.urlsafe_b64encode(json.dumps({"role": "service_role"}).encode()).decode().rstrip("=")
    return f"eyJhbGciOiJIUzI1NiJ9.{part}.sig"


class TestSignUpAddressChecks(unittest.TestCase):
    """The same answers as js/email-checks.js (test_verify.js checks the JavaScript side of this table)."""

    CASES = [
        ("jaisiv.2022@gmail.com", True, None),
        ("  Ada@Gmail.COM ", True, None),
        ("info@school.edu", True, None),
        ("someone@mailinator.com", False, "disposable_domain"),
        ("x@mx.guerrillamail.com", False, "disposable_domain"),
        ("bad@@x", False, "syntax_invalid"),
        ("a@localhost", False, "syntax_invalid"),
        ("a..b@school.edu", False, "syntax_invalid"),
    ]

    def test_refuses_disposable_and_malformed_addresses(self):
        from email_checks import check_email
        for address, ok, reason in self.CASES:
            with self.subTest(address=address):
                result = check_email(address)
                self.assertEqual(result.ok, ok)
                self.assertEqual(result.reason, reason)

    def test_sign_up_refuses_a_disposable_address_before_anything_is_sent(self):
        client, fake = make_client()
        with self.assertRaisesRegex(sb.CloudError, "permanent email address"):
            client.sign_up("Ada Lovelace", "someone@mailinator.com", "Summer2026")
        self.assertEqual(fake.calls, [])


class TestErrorMessages(unittest.TestCase):
    def test_a_missing_table_says_what_to_run(self):
        err = sb.describe_error(404, {"code": "PGRST205", "message": "Could not find the table 'public.workspaces'"}, "fallback")
        self.assertIn("schema.sql", err.message)
        self.assertEqual(err.code, "schema_missing")

    def test_a_missing_grant_says_which_migration_to_run(self):
        err = sb.describe_error(403, {"code": "42501", "message": "permission denied for table workspaces"}, "fallback")
        self.assertIn("20261205000000_workspace_grants.sql", err.message)
        self.assertNotIn("schema.sql", err.message, "a permission problem is not a missing table")
        self.assertEqual(err.code, "grants_missing")

    def test_unknown_errors_never_show_the_provider_text(self):
        err = sb.describe_error(500, {"msg": "internal stack trace at line 42"}, "Something went wrong. Please try again.")
        self.assertEqual(err.message, "Something went wrong. Please try again.")


class TestConfiguration(unittest.TestCase):
    def test_refuses_service_role_and_plain_http(self):
        self.assertIn("service-role", sb.CloudClient(url="https://x.supabase.co", publishable_key=service_key(), transport=FakeSupabase()).problem)
        self.assertIn("https", sb.CloudClient(url="http://example.com", publishable_key="sb_publishable_x", transport=FakeSupabase()).problem)
        self.assertEqual(sb.CloudClient(url="http://127.0.0.1:54321", publishable_key="sb_publishable_x", transport=FakeSupabase()).problem, "")

    def test_shipped_project_values_are_the_publishable_pair(self):
        client = sb.CloudClient(transport=FakeSupabase())
        self.assertEqual(client.problem, "")
        self.assertTrue(sb.DEFAULT_PUBLISHABLE_KEY.startswith("sb_publishable_"))


class TestSignUpAndLinks(unittest.TestCase):
    def test_sign_up_needs_the_link_and_the_link_signs_in_once(self):
        client, fake = make_client()
        result = client.sign_up("  Ada Lovelace ", "ADA@school.edu", "Summer2026", role="student", roll_no="2026-AL-1")
        self.assertTrue(result["needs_confirmation"])
        self.assertIsNone(result["session"])
        self.assertEqual(fake.users["ada@school.edu"]["metadata"]["full_name"], "Ada Lovelace")
        self.assertEqual(fake.users["ada@school.edu"]["metadata"]["roll_no"], "2026-AL-1")
        token = fake.mailbox[-1]["token"]
        with self.assertRaises(sb.CloudError) as wrong:
            client.verify_link("0" * 64, "signup")
        self.assertIn("invalid, has expired, or has already been used", wrong.exception.message)
        with self.assertRaises(sb.CloudError):
            client.verify_link(token, "recovery")  # a sign-up link cannot be used as a reset
        session = client.verify_link(token, "signup")
        self.assertEqual(session["user"]["role"], "student")
        self.assertEqual(session["user"]["roll_no"], "2026-AL-1")
        self.assertTrue(fake.users["ada@school.edu"]["confirmed"])
        with self.assertRaises(sb.CloudError):
            client.verify_link(token, "signup")  # single use

    def test_link_must_be_a_token_and_a_known_type_before_any_request(self):
        client, fake = make_client()
        for token, kind in [("short", "signup"), ("bad token with spaces!!", "signup"), ("", "signup"),
                            ("a" * 40, "magiclink"), ("a" * 40, "")]:
            with self.subTest(token=token, kind=kind), self.assertRaises(sb.CloudError) as err:
                client.verify_link(token, kind)
            self.assertEqual(err.exception.code, "invalid_link")
        self.assertEqual(fake.calls, [])

    def test_unconfirmed_sign_in_says_to_open_the_link(self):
        client, _ = make_client()
        client.sign_up("Ada Lovelace", "ada@school.edu", "Summer2026")
        with self.assertRaises(sb.CloudError) as err:
            client.sign_in("ada@school.edu", "Summer2026")
        self.assertTrue(err.exception.needs_confirmation)
        self.assertIn("confirmation link", err.exception.message)
        self.assertNotIn("code", err.exception.message.lower())

    def test_validation_happens_before_any_request(self):
        client, fake = make_client()
        for kwargs, pattern in [
            (dict(name="A", email="a@school.edu", password="Summer2026"), "at least 2"),
            (dict(name="Ann Lee", email="not-an-email", password="Summer2026"), "valid email"),
            (dict(name="Ann Lee", email="ann@school.edu", password="onlyletters"), "letter and one number"),
            (dict(name="Ann Lee", email="ann@school.edu", password="Sh0rt1"), "at least 8"),
            (dict(name="Ann Lee", email="ann@school.edu", password="Summer2026", role="root"), "account type"),
        ]:
            with self.subTest(pattern=pattern), self.assertRaisesRegex(sb.CloudError, pattern):
                client.sign_up(**kwargs)
        self.assertEqual(fake.calls, [])

    def test_resend_is_throttled_and_says_how_long(self):
        client, _ = make_client()
        client.sign_up("Ada Lovelace", "ada@school.edu", "Summer2026")
        with self.assertRaises(sb.CloudError) as err:
            client.resend_signup("ada@school.edu")
        self.assertTrue(err.exception.rate_limited)
        self.assertEqual(err.exception.retry_after, 60)

    def test_existing_address_gets_the_same_answer_as_a_new_one(self):
        client, fake = make_client()
        fake.users["taken@school.edu"] = {"id": "u9", "email": "taken@school.edu", "password": "x", "confirmed": True, "metadata": {}}
        result = client.sign_up("Someone", "taken@school.edu", "Summer2026")
        self.assertTrue(result["needs_confirmation"], "the form cannot be used to find out which addresses have accounts")
        self.assertEqual(fake.mailbox, [])


class TestRecovery(unittest.TestCase):
    def test_the_reset_link_is_the_only_way_to_change_the_password(self):
        fake = FakeSupabase(resend_interval=0)
        client, _ = make_client(fake)
        fake.users["teacher@school.edu"] = {"id": "u1", "email": "teacher@school.edu", "password": "Old-Pass-1", "confirmed": True,
                                            "metadata": {"full_name": "Tia Teacher", "role": "faculty"}}
        client.request_reset("teacher@school.edu")
        client.request_reset("nobody@school.edu")
        self.assertEqual(len([m for m in fake.mailbox if m["to"] == "nobody@school.edu"]), 0)
        token = fake.mailbox[-1]["token"]
        with self.assertRaises(sb.CloudError):
            client.verify_link("0" * 64, "recovery")
        self.assertEqual(fake.users["teacher@school.edu"]["password"], "Old-Pass-1")
        session = client.verify_link(token, "recovery")
        client.update_password(session, "New-Pass-2")
        self.assertEqual(fake.users["teacher@school.edu"]["password"], "New-Pass-2")
        self.assertEqual(client.sign_in("teacher@school.edu", "New-Pass-2")["user"]["name"], "Tia Teacher")
        with self.assertRaises(sb.CloudError):
            client.verify_link(token, "recovery")  # used link

    def test_reset_request_is_rate_limited(self):
        client, fake = make_client(FakeSupabase(resend_interval=60))
        fake.users["teacher@school.edu"] = {"id": "u1", "email": "teacher@school.edu", "password": "Old-Pass-1", "confirmed": True, "metadata": {}}
        client.request_reset("teacher@school.edu")
        with self.assertRaises(sb.CloudError) as err:
            client.request_reset("teacher@school.edu")
        self.assertTrue(err.exception.rate_limited)

    def test_reset_password_must_differ(self):
        client, fake = make_client(FakeSupabase(resend_interval=0))
        fake.users["teacher@school.edu"] = {"id": "u1", "email": "teacher@school.edu", "password": "Old-Pass-1", "confirmed": True, "metadata": {}}
        client.request_reset("teacher@school.edu")
        session = client.verify_link(fake.mailbox[-1]["token"], "recovery")
        with self.assertRaisesRegex(sb.CloudError, "different"):
            client.update_password(session, "Old-Pass-1")


class TestAccountActions(unittest.TestCase):
    def setUp(self):
        self.fake = FakeSupabase()
        self.client, _ = make_client(self.fake)
        self.fake.users["owner@school.edu"] = {"id": "u7", "email": "owner@school.edu", "password": "Owner-Pass-1", "confirmed": True,
                                               "metadata": {"full_name": "Olu Owner", "role": "admin", "school": "Apex"}}
        self.session = self.client.sign_in("owner@school.edu", "Owner-Pass-1")

    def test_change_password_rechecks_the_current_one(self):
        with self.assertRaisesRegex(sb.CloudError, "current password is incorrect"):
            self.client.change_password(self.session, "Wrong-Pass-9", "Owner-Pass-2")
        self.client.change_password(self.session, "Owner-Pass-1", "Owner-Pass-2")
        self.assertEqual(self.fake.users["owner@school.edu"]["password"], "Owner-Pass-2")

    def test_delete_rechecks_password_and_removes_the_account(self):
        with self.assertRaisesRegex(sb.CloudError, "current password is incorrect"):
            self.client.delete_account(self.session, "nope-nope")
        self.assertIn("owner@school.edu", self.fake.users)
        self.client.delete_account(self.session, "Owner-Pass-1")
        self.assertNotIn("owner@school.edu", self.fake.users)

    def test_sign_out_never_raises(self):
        self.client.sign_out(self.session)
        self.client.sign_out(None)

    def test_network_failure_is_a_plain_sentence(self):
        offline_client, _ = make_client(FakeSupabase(offline=True))
        with self.assertRaises(sb.CloudError) as err:
            offline_client.sign_in("a@school.edu", "x")
        self.assertTrue(err.exception.network)
        self.assertNotIn("ConnectionError", err.exception.message)

    def test_refresh_is_used_before_expiry(self):
        session = dict(self.session, expires_at=time.time() + 5)
        refreshed = self.client.refresh_if_needed(session)
        self.assertGreater(refreshed["expires_at"], time.time() + 600)
        self.assertIs(self.client.refresh_if_needed(self.session), self.session)


class TestWorkspaces(unittest.TestCase):
    def test_an_empty_row_is_no_workspace_yet(self):
        fake = FakeSupabase()
        client, _ = make_client(fake)
        fake.users["ada@school.edu"] = {"id": "u1", "email": "ada@school.edu", "password": "Summer2026", "confirmed": True, "metadata": {}}
        ada = client.sign_in("ada@school.edu", "Summer2026")
        fake.workspaces["u1"] = {}  # the row the database creates with every new account, before its first change
        self.assertIsNone(client.load_workspace(ada), "an empty row starts a blank workspace, it is not loaded as data")

    def test_a_refused_save_says_why_and_writes_nothing(self):
        fake = FakeSupabase()
        client, _ = make_client(fake)
        fake.users["ada@school.edu"] = {"id": "u1", "email": "ada@school.edu", "password": "Summer2026", "confirmed": True, "metadata": {}}
        ada = client.sign_in("ada@school.edu", "Summer2026")
        fake.workspace_failure = (403, {"code": "42501", "message": "permission denied for table workspaces"})
        with self.assertRaisesRegex(sb.CloudError, "workspace_grants"):
            client.save_workspace(ada, {"classData": {"students": [{"name": "Pat"}]}})
        fake.workspace_failure = None
        self.assertIsNone(client.load_workspace(ada), "a refused save leaves nothing behind")

    def test_a_new_account_starts_blank_and_saves_are_private(self):
        fake = FakeSupabase()
        client, _ = make_client(fake)
        fake.users["ada@school.edu"] = {"id": "u1", "email": "ada@school.edu", "password": "Summer2026", "confirmed": True,
                                        "metadata": {"full_name": "Ada Lovelace", "role": "faculty"}}
        fake.users["bob@school.edu"] = {"id": "u2", "email": "bob@school.edu", "password": "Bob-Pass-1", "confirmed": True, "metadata": {}}
        ada = client.sign_in("ada@school.edu", "Summer2026")
        self.assertIsNone(client.load_workspace(ada))
        workspace = sb.blank_workspace(ada["user"])
        self.assertEqual(workspace["classData"]["students"], [])
        self.assertEqual(workspace["tasks"], [])
        workspace["classData"]["students"].append({"name": "Pat", "rollNo": "1", "subjects": []})
        client.save_workspace(ada, workspace)
        bob = client.sign_in("bob@school.edu", "Bob-Pass-1")
        self.assertIsNone(client.load_workspace(bob), "another account never sees Ada's workspace")
        self.assertEqual(client.load_workspace(ada)["classData"]["students"][0]["name"], "Pat")

    def test_a_row_cannot_be_written_for_someone_else(self):
        fake = FakeSupabase()
        client, _ = make_client(fake)
        fake.users["ada@school.edu"] = {"id": "u1", "email": "ada@school.edu", "password": "Summer2026", "confirmed": True, "metadata": {}}
        fake.users["bob@school.edu"] = {"id": "u2", "email": "bob@school.edu", "password": "Bob-Pass-1", "confirmed": True, "metadata": {}}
        ada = client.sign_in("ada@school.edu", "Summer2026")
        bob = client.sign_in("bob@school.edu", "Bob-Pass-1")
        forged = dict(bob, user=dict(bob["user"], id=ada["user"]["id"]))  # Bob's token, Ada's id
        with self.assertRaisesRegex(sb.CloudError, "could not be saved"):
            client.save_workspace(forged, {"classData": {}})
        self.assertEqual(client.load_workspace(ada), None, "nothing was written to Ada's row")


if __name__ == "__main__":
    unittest.main()
