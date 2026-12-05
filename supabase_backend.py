"""
Cloud accounts and workspaces for the Streamlit edition, backed by the same Supabase project as the web app.

- Accounts and e-mailed links: Supabase Auth (sign-up confirmation, sign-in, password recovery, password change).
  The e-mails carry a link to this site (no code to type). Supabase sends them through the project's SMTP settings,
  so this app needs no e-mail secrets.
- Each account's workspace (students, marks, tasks) is one row in the `workspaces` table, readable and writable only by
  that account (row-level security). See supabase/schema.sql.

Only the project URL and the publishable key are used here. A service-role / secret key must never be put in this file,
in the repository, or in Streamlit secrets; the account-deletion function runs on Supabase's servers instead.

The HTTP layer is a plain `requests` session, so tests can replace it with a fake transport (see test_supabase_backend.py).
"""

from __future__ import annotations

import os
import re
import time
from typing import Any, Dict, Optional

import requests

from email_checks import check_email

# Public values (safe to commit). Override with APEX_SUPABASE_URL / APEX_SUPABASE_PUBLISHABLE_KEY if you use another project.
DEFAULT_SUPABASE_URL = "https://gpzwbeeadxxnuanbcvav.supabase.co"
DEFAULT_PUBLISHABLE_KEY = "sb_publishable_QRynZ9NvQgjU1TzFQcM3fA_AWCJ8Lwl"
RESEND_COOLDOWN_SECONDS = 60
ROLES = ("student", "faculty", "admin")
ROLE_LABELS = {"student": "Student / Candidate", "faculty": "Faculty / Teacher", "admin": "School Administrator"}
DEFAULT_INSTITUTION = "Apex International Academy"
GENERIC_RESET_MESSAGE = "If an account exists with this email address, we've sent a password reset link. Open it to choose a new password."
GENERIC_LINK_ERROR = "This link is invalid, has expired, or has already been used. Sign in, or request a new link."
# The e-mail link opens this site as ?token_hash=...&type=email (sign-up) or type=recovery (password reset).
LINK_TYPES = {"email": "email", "signup": "email", "recovery": "recovery"}
LINK_TOKEN = re.compile(r"[A-Za-z0-9_-]{16,256}")


class CloudError(Exception):
    """A failure with a message that is safe to show to a user (never a raw provider response or a stack trace)."""

    def __init__(self, message: str, *, code: str = "", rate_limited: bool = False, retry_after: int = 0,
                 needs_confirmation: bool = False, network: bool = False) -> None:
        super().__init__(message)
        self.message = message
        self.code = code
        self.rate_limited = rate_limited
        self.retry_after = retry_after
        self.needs_confirmation = needs_confirmation
        self.network = network


def _is_service_role_key(key: str) -> bool:
    import base64
    import json

    if not key.startswith("eyJ"):
        return key.startswith("sb_secret_")
    try:
        payload = key.split(".")[1]
        payload += "=" * (-len(payload) % 4)
        return json.loads(base64.urlsafe_b64decode(payload)).get("role") == "service_role"
    except Exception:  # noqa: BLE001 - an unreadable key is simply not a service key
        return False


def _setting(name: str) -> str:
    """Environment first, then Streamlit secrets (Streamlit Community Cloud's Secrets panel), then empty."""
    value = os.environ.get(name, "").strip()
    if value:
        return value
    try:
        import streamlit as st

        # st.secrets without a secrets file makes some Streamlit releases draw a warning box; probe silently first
        probe = getattr(st.secrets, "load_if_toml_exists", None)
        if callable(probe) and not probe():
            return ""
        return str(st.secrets.get(name, "") or "").strip()
    except Exception:  # noqa: BLE001 - running outside Streamlit (tests, CLI): no secrets, use the defaults
        return ""


def configured_url() -> str:
    return (_setting("APEX_SUPABASE_URL") or DEFAULT_SUPABASE_URL).rstrip("/")


def configured_key() -> str:
    return _setting("APEX_SUPABASE_PUBLISHABLE_KEY") or DEFAULT_PUBLISHABLE_KEY


def describe_error(status: int, body: Any, fallback: str) -> CloudError:
    """Maps a Supabase error response to a short, safe message."""
    text = ""
    code = ""
    if isinstance(body, dict):
        text = str(body.get("msg") or body.get("message") or body.get("error_description") or body.get("error") or "")
        code = str(body.get("error_code") or body.get("code") or "")
    combined = f"{text} {code}"
    if status == 429 or re.search(r"rate.?limit|too many|over_.*(request|email)|for security purposes", combined, re.I):
        match = re.search(r"(\d+)\s*seconds?", text, re.I)
        seconds = int(match.group(1)) if match else RESEND_COOLDOWN_SECONDS
        return CloudError(f"Too many requests. Please wait {seconds} seconds before trying again.", code="rate_limited",
                          rate_limited=True, retry_after=seconds)
    if re.search(r"permission denied|42501", combined, re.I):
        return CloudError("Your workspace could not be saved: the database permissions for the workspaces table are missing. "
                          "Run supabase/migrations/20261205000000_workspace_grants.sql in the Supabase SQL Editor (see SUPABASE_SETUP.md).",
                          code="grants_missing")
    if re.search(r"relation .* does not exist|PGRST205|42P01", combined, re.I):
        return CloudError("The workspaces table is not set up yet. Run supabase/schema.sql once in the Supabase SQL Editor (see SUPABASE_SETUP.md).",
                          code="schema_missing")
    if re.search(r"invalid login credentials", combined, re.I):
        return CloudError("The email address or password is incorrect.", code="invalid_credentials")
    if re.search(r"email not confirmed", combined, re.I):
        return CloudError("Your email address is not confirmed yet. Open the confirmation link we sent you, or ask for a new one.",
                          code="email_not_confirmed", needs_confirmation=True)
    if re.search(r"new password should be different|same as the old password", combined, re.I):
        return CloudError("Your new password must be different from your current password.", code="same_password")
    if re.search(r"expired|invalid.*(token|otp)|(token|otp).*invalid|otp_expired", combined, re.I):
        return CloudError(GENERIC_LINK_ERROR, code="invalid_link")
    if re.search(r"password", combined, re.I) and re.search(r"least|characters|weak|common", combined, re.I):
        return CloudError(f"Password was rejected: {text[:160]}", code="weak_password")
    return CloudError(fallback, code=code)


def blank_workspace(user: Dict[str, Any]) -> Dict[str, Any]:
    """A brand-new account starts empty: no students, marks, attendance or tasks (the same rule as the web app)."""
    is_student = user.get("role") == "student"
    name = user.get("name") or "New account"
    return {
        "classData": {
            "id": f"cls_{user.get('id') or 'new'}",
            "name": f"{name} - Personal Workspace" if is_student else f"{name} - Class Gradebook",
            "academicYear": "2026-2027",
            "term": "Current Semester Final Examination",
            "schoolName": user.get("institution") or DEFAULT_INSTITUTION,
            "schoolMotto": "",
            "schoolAddress": "",
            "principalName": "",
            "teacherName": "" if is_student else name,
            "gradingSystem": "standard",
            "passingPercentage": 40.0,
            "enableWeights": False,
            "reportCardTemplate": "ivy",
            "students": [],
        },
        "tasks": [],
        "preferences": {"theme": "light"},
    }


class CloudClient:
    """Talks to Supabase Auth and the workspaces table over HTTPS with the publishable key."""

    def __init__(self, url: Optional[str] = None, publishable_key: Optional[str] = None, transport: Any = None) -> None:
        self.url = (url or configured_url()).rstrip("/")
        self.key = publishable_key or configured_key()
        self.transport = transport if transport is not None else requests.Session()
        self.problem = ""
        if not self.url.startswith("https://") and not re.match(r"^http://(127\.0\.0\.1|localhost)(:\d+)?$", self.url):
            self.problem = "The Supabase URL must start with https://."
        elif not self.key:
            self.problem = "The Supabase publishable key is missing."
        elif _is_service_role_key(self.key):
            self.problem = "That is a service-role (secret) key. Never put it in the app: use the publishable key."

    # ------------------------------------------------------------------ HTTP
    def _request(self, method: str, path: str, *, token: Optional[str] = None, body: Any = None,
                 params: Optional[Dict[str, str]] = None, headers: Optional[Dict[str, str]] = None,
                 fallback: str = "Something went wrong. Please try again.") -> Any:
        if self.problem:
            raise CloudError(self.problem, code="not_configured")
        all_headers = {"apikey": self.key, "Content-Type": "application/json"}
        all_headers["Authorization"] = f"Bearer {token or self.key}"
        all_headers.update(headers or {})
        try:
            response = self.transport.request(method, f"{self.url}{path}", headers=all_headers, json=body,
                                              params=params, timeout=20)
        except requests.RequestException:
            raise CloudError("Network problem: could not reach the account service. Check your connection and try again.",
                             code="network", network=True) from None
        status = response.status_code
        try:
            payload = response.json() if response.content else {}
        except ValueError:
            payload = {}
        if status >= 400:
            raise describe_error(status, payload, fallback)
        return payload

    # ------------------------------------------------------------------ sessions
    @staticmethod
    def _session_from(payload: Dict[str, Any]) -> Dict[str, Any]:
        user = payload.get("user") or {}
        expires_at = payload.get("expires_at") or (time.time() + float(payload.get("expires_in") or 3600))
        meta = user.get("user_metadata") or {}
        role = meta.get("role") if meta.get("role") in ROLES else "faculty"
        return {
            "access_token": payload["access_token"],
            "refresh_token": payload.get("refresh_token", ""),
            "expires_at": float(expires_at),
            "user": {
                "id": user.get("id", ""),
                "email": (user.get("email") or "").lower(),
                "name": str(meta.get("full_name") or "").strip(),
                "role": role,
                "role_label": ROLE_LABELS[role],
                "institution": str(meta.get("school") or DEFAULT_INSTITUTION).strip() or DEFAULT_INSTITUTION,
                "roll_no": str(meta.get("roll_no") or "").strip() if role == "student" else "",
            },
        }

    def refresh_if_needed(self, session: Dict[str, Any]) -> Dict[str, Any]:
        if session.get("expires_at", 0) - time.time() > 60:
            return session
        payload = self._request("POST", "/auth/v1/token", params={"grant_type": "refresh_token"},
                                body={"refresh_token": session.get("refresh_token", "")},
                                fallback="Your session has ended. Please sign in again.")
        return self._session_from(payload)

    # ------------------------------------------------------------------ accounts
    @staticmethod
    def normalize_email(value: Any) -> str:
        return str(value or "").strip().lower()

    @staticmethod
    def valid_email(value: str) -> bool:
        return len(value) <= 254 and re.match(r"^[^\s@]+@[^\s@]+\.[^\s@]+$", value) is not None

    @staticmethod
    def password_problem(password: str) -> Optional[str]:
        if len(password) < 8:
            return "Password must be at least 8 characters long."
        if len(password) > 128:
            return "Password must be 128 characters or fewer."
        if not re.search(r"[A-Za-z]", password) or not re.search(r"[0-9]", password):
            return "Password must include at least one letter and one number."
        return None

    def sign_up(self, name: str, email: str, password: str, role: str = "faculty",
                institution: str = "", roll_no: str = "") -> Dict[str, Any]:
        clean_name = re.sub(r"[\x00-\x1f\x7f]", " ", str(name or "")).strip()[:120]
        clean_email = self.normalize_email(email)
        if len(clean_name) < 2:
            raise CloudError("Full name must be at least 2 characters.")
        if not self.valid_email(clean_email):
            raise CloudError("Please enter a valid email address.")
        address = check_email(clean_email)
        if not address.ok:
            raise CloudError(address.message)
        problem = self.password_problem(password)
        if problem:
            raise CloudError(problem)
        if role not in ROLES:
            raise CloudError("Please choose a valid account type.")
        metadata = {
            "full_name": clean_name,
            "role": role,
            "school": (institution or "").strip()[:120] or DEFAULT_INSTITUTION,
            "roll_no": (roll_no or "").strip()[:40] if role == "student" else "",
        }
        payload = self._request("POST", "/auth/v1/signup", body={"email": clean_email, "password": password, "data": metadata},
                                fallback="We could not create your account right now. Please try again.")
        if payload.get("access_token"):  # confirmation is switched off in Supabase: signed in straight away
            return {"needs_confirmation": False, "email": clean_email, "session": self._session_from(payload)}
        # An address that already has an account is answered the same way (no identities, no e-mail): no hint is given
        return {"needs_confirmation": True, "email": clean_email, "session": None}

    def verify_link(self, token_hash: str, kind: str) -> Dict[str, Any]:
        """Exchanges the token from an e-mailed link for a session. kind: 'signup' (or 'email') or 'recovery'."""
        clean_token = str(token_hash or "").strip()
        otp_type = LINK_TYPES.get(str(kind or "").strip().lower())
        if otp_type is None or not LINK_TOKEN.fullmatch(clean_token):
            raise CloudError(GENERIC_LINK_ERROR, code="invalid_link")
        payload = self._request("POST", "/auth/v1/verify", body={"type": otp_type, "token_hash": clean_token},
                                fallback=GENERIC_LINK_ERROR)
        return self._session_from(payload)

    def resend_signup(self, email: str) -> None:
        self._request("POST", "/auth/v1/resend", body={"type": "signup", "email": self.normalize_email(email)},
                      fallback="We could not send a new link right now. Please try again shortly.")

    def sign_in(self, email: str, password: str) -> Dict[str, Any]:
        clean_email = self.normalize_email(email)
        if not clean_email or not password:
            raise CloudError("Please enter both your email address and password.")
        payload = self._request("POST", "/auth/v1/token", params={"grant_type": "password"},
                                body={"email": clean_email, "password": password}, fallback="Sign-in failed. Please try again.")
        return self._session_from(payload)

    def sign_out(self, session: Optional[Dict[str, Any]]) -> None:
        if not session:
            return
        try:
            self._request("POST", "/auth/v1/logout", token=session.get("access_token"))
        except CloudError:
            pass  # the local session is dropped either way

    def request_reset(self, email: str) -> None:
        clean_email = self.normalize_email(email)
        if not self.valid_email(clean_email):
            raise CloudError("Please enter a valid email address.")
        self._request("POST", "/auth/v1/recover", body={"email": clean_email},
                      fallback="We could not send a reset link right now. Please try again shortly.")

    def update_password(self, session: Dict[str, Any], new_password: str) -> Dict[str, Any]:
        problem = self.password_problem(new_password)
        if problem:
            raise CloudError(problem)
        payload = self._request("PUT", "/auth/v1/user", token=session["access_token"], body={"password": new_password},
                                fallback="We could not update your password. Please try again.")
        return payload

    def change_password(self, session: Dict[str, Any], current_password: str, new_password: str) -> Dict[str, Any]:
        if not current_password:
            raise CloudError("Enter your current password.")
        if current_password == new_password:
            raise CloudError("Choose a new password that is different from the current one.")
        problem = self.password_problem(new_password)
        if problem:
            raise CloudError(problem)
        self.reauthenticate(session["user"]["email"], current_password)
        self.update_password(session, new_password)
        return {"message": "Your password has been changed."}

    def reauthenticate(self, email: str, password: str) -> None:
        try:
            self.sign_in(email, password)
        except CloudError as err:
            if err.code == "invalid_credentials":
                raise CloudError("Your current password is incorrect.") from None
            raise

    def delete_account(self, session: Dict[str, Any], password: str) -> None:
        self.reauthenticate(session["user"]["email"], password)
        payload = self._request("POST", "/functions/v1/delete-account", token=session["access_token"], body={},
                                fallback="Account deletion is not available yet. Deploy the delete-account function (see SUPABASE_SETUP.md).")
        if not isinstance(payload, dict) or payload.get("success") is not True:
            raise CloudError("Account deletion is not available yet. Deploy the delete-account function (see SUPABASE_SETUP.md).")

    # ------------------------------------------------------------------ workspace
    def load_workspace(self, session: Dict[str, Any]) -> Optional[Dict[str, Any]]:
        rows = self._request("GET", "/rest/v1/workspaces", token=session["access_token"],
                             params={"select": "data", "user_id": f"eq.{session['user']['id']}"},
                             fallback="Your workspace could not be loaded. Please try again.")
        if not rows:
            return None
        data = rows[0].get("data") if isinstance(rows, list) else None
        # a new account's row is empty ({}) until its first change: that is "no workspace yet"
        return data if isinstance(data, dict) and data.get("classData") else None

    def save_workspace(self, session: Dict[str, Any], workspace: Dict[str, Any]) -> None:
        self._request("POST", "/rest/v1/workspaces", token=session["access_token"], params={"on_conflict": "user_id"},
                      headers={"Prefer": "resolution=merge-duplicates,return=minimal"},
                      body={"user_id": session["user"]["id"], "data": workspace},
                      fallback="Your changes could not be saved. Please try again.")
