"""
Apex Grade Studio & Official Report Card Suite - Streamlit edition.

Run locally:   streamlit run streamlit_app.py
Deploy:        Streamlit Community Cloud -> main file `streamlit_app.py` (see README.md)

All business logic lives in app_backend.py (and is tested in test_app_backend.py); this file is the UI:
sign-in / sign-up with e-mail OTP, role-aware navigation, student studio with Challenge diagnostics,
class gradebook with cohort analytics, printable report cards, study tasks and admin settings.
"""

from __future__ import annotations

import copy
import json
import math
import re
import secrets
from datetime import date, datetime, timedelta
from typing import Any, Dict, List, Optional

import pandas as pd
import plotly.graph_objects as go
import streamlit as st
import streamlit.components.v1 as components

import app_backend as ab

st.set_page_config(page_title="Apex Grade Studio", page_icon="🎓", layout="wide")

# Chart palette (validated reference palette, light surface): one series hue, one status hue.
SERIES_BLUE = "#2a78d6"
CRITICAL_RED = "#d03b3b"
INK_SECONDARY = "#52514e"
MUTED = "#898781"
GRID = "#e1e0d9"
AXIS = "#c3c2b7"

PAGE_STUDIO = "📝 Student Studio"
PAGE_GRADEBOOK = "🏫 Class Gradebook"
PAGE_CARD = "📜 Report Card"
PAGE_TASKS = "✅ Study Tasks"
PAGE_SETTINGS = "⚙️ Institution Settings"
PAGE_GATEWAY = "📬 Email Gateway"

ROLE_LABELS = {"student": "Student / Candidate", "faculty": "Faculty / Teacher", "admin": "School Administrator"}
TEMPLATE_LABELS = {"ivy": "🏛️ Ivy Prestige", "modern": "🏢 Modern Executive", "stem": "🔬 STEM Apex"}
TONE_LABELS = {"balanced": "Balanced & Constructive", "encouraging": "Encouraging & Inspiring", "rigorous": "Rigorous Academic"}
MAX_UPLOAD_BYTES = 1_000_000


# =============================================================================
# Helpers
# =============================================================================

@st.cache_resource(show_spinner=False)
def get_backend() -> ab.GradeAppBackend:
    return ab.GradeAppBackend()


def md(text: Any) -> str:
    """Escapes user-controlled text before it is placed inside Markdown."""
    return re.sub(r"([\\`*_{}\[\]()#+\-.!|<>~$:])", r"\\\1", str(text if text is not None else ""))


def flash(kind: str, message: str) -> None:
    st.session_state["flash"] = (kind, message)


def show_flash() -> None:
    item = st.session_state.pop("flash", None)
    if item:
        {"success": st.success, "error": st.error, "warning": st.warning}.get(item[0], st.info)(item[1])


def init_state() -> None:
    defaults = {
        "user": None,
        "auth_step": "main",       # main | verify | reset
        "pending_email": "",
        "last_delivery": None,
        "class_data": None,
        "active_idx": 0,
        "editor_version": 0,
        "upload_nonce": 0,
        "nav": PAGE_STUDIO,
        "session_token": None,
    }
    for key, value in defaults.items():
        st.session_state.setdefault(key, value)


def num(value: Any, default: float) -> float:
    return ab._num(value, default)


def current_user() -> Dict[str, Any]:
    return st.session_state["user"]


def class_data() -> Dict[str, Any]:
    return st.session_state["class_data"]


def persist() -> None:
    get_backend().save_user_sandbox(current_user()["email"], class_data())
    st.session_state["saved_at"] = datetime.now().strftime("%H:%M:%S")


def pages_for(user: Dict[str, Any]) -> List[str]:
    if user["role"] == "student":
        return [PAGE_STUDIO, PAGE_CARD, PAGE_TASKS]
    pages = [PAGE_STUDIO, PAGE_GRADEBOOK, PAGE_CARD, PAGE_TASKS]
    if user["role"] == "admin":
        pages.append(PAGE_SETTINGS)
    if get_backend().is_superadmin(user["email"]):
        pages.append(PAGE_GATEWAY)
    return pages


def own_student_index(user: Dict[str, Any], data: Dict[str, Any]) -> int:
    for idx, std in enumerate(data.get("students", [])):
        if (user.get("roll_no") and str(std.get("rollNo", "")).lower() == str(user["roll_no"]).lower()) or str(std.get("name", "")).lower() == str(user["name"]).lower():
            return idx
    return 0


def log_in(user: Dict[str, Any], remember: bool = False, resumed_token: Optional[str] = None) -> None:
    """Starts the user's workspace. With `remember`, a server-side session token is kept in the URL so a browser
    refresh does not sign the user out (it is stored hashed; idle 12 h or 7 days in total ends it)."""
    backend = get_backend()
    data = backend.get_user_sandbox(user)
    token = resumed_token or (backend.create_session(user["email"]) if remember else None)
    if token:
        st.query_params["s"] = token
    st.session_state.update(
        user=user,
        class_data=data,
        active_idx=own_student_index(user, data) if user["role"] == "student" else 0,
        editor_version=st.session_state["editor_version"] + 1,
        auth_step="main",
        pending_email="",
        last_delivery=None,
        nav=pages_for(user)[0],
        session_token=token,
    )
    if not resumed_token:
        flash("success", f"Welcome, {md(user['name'])}! Your private workspace is loaded.")


def sign_out() -> None:
    token = st.session_state.get("session_token")
    if token:
        get_backend().end_session(token)
    for key in list(st.session_state.keys()):
        del st.session_state[key]
    st.query_params.clear()


def restore_session() -> None:
    """A browser refresh creates a brand-new Streamlit session; the token in the URL brings the user back.
    A token that was revoked (password reset, sign-out elsewhere), expired or belongs to a deleted account signs out."""
    backend = get_backend()
    token = st.session_state["session_token"]
    if st.session_state["user"]:
        if token and backend.resume_session(token) is None:
            sign_out()
            init_state()
            flash("warning", "Your session has ended. Please sign in again.")
        elif token and st.query_params.get("s") != token:
            st.query_params["s"] = token
        return
    candidate = st.query_params.get("s")
    if candidate:
        user = backend.resume_session(candidate)
        if user:
            log_in(user, resumed_token=candidate)
        else:
            st.query_params.clear()


def report_for(student: Dict[str, Any], tone: Optional[str] = None) -> Dict[str, Any]:
    data = class_data()
    return ab.evaluate_student_report(
        copy.deepcopy(student),
        system_key=data.get("gradingSystem", "standard"),
        passing_pct=num(data.get("passingPercentage"), 40.0),
        school_name=data.get("schoolName", "Apex International Academy"),
        academic_term=data.get("term", "Academic Term"),
        remarks_tone=tone or data.get("remarksTone", "balanced"),
    )


def render_html(page: str, height: int) -> None:
    """Embeds an HTML document built by app_backend (every user value is html-escaped there).

    st.iframe replaces the deprecated components.html in current Streamlit; older versions fall back.
    Never pass anything here that was not produced by the escaping renderers.
    """
    if hasattr(st, "iframe"):
        st.iframe(page, height=height)
    else:
        components.html(page, height=height, scrolling=True)


def style_figure(fig: go.Figure, height: int) -> go.Figure:
    fig.update_layout(
        height=height,
        margin=dict(l=8, r=8, t=28, b=8),
        paper_bgcolor="rgba(0,0,0,0)",
        plot_bgcolor="rgba(0,0,0,0)",
        font=dict(color=INK_SECONDARY, size=13),
        showlegend=False,  # single series: the heading names it
        bargap=0.5,
    )
    return fig


# =============================================================================
# Delivery Center (demo inbox) - only ever shows the signed-in / pending user's own mail
# =============================================================================

def gateway_is_live() -> bool:
    return get_backend().gateway_is_live()


def render_delivery_center(email: str, expanded: bool = True) -> None:
    messages = get_backend().get_sent_emails(email, limit=5)
    if not messages:
        return
    with st.expander(f"📬 Delivery Center - demo inbox for {md(email)} ({len(messages)})", expanded=expanded):
        st.caption("Demo mode: no e-mail provider is configured, so verification codes are delivered here instead of to a real inbox.")
        for msg in messages:
            stamp = msg["created_at"][:19].replace("T", " ")
            st.markdown(f"**{md(msg['subject'])}**  \n{md(stamp)} UTC · {md(msg['provider'])} · {md(msg['status'])}")
            st.code(msg["verification_code"], language=None)
            # a checkbox, not a nested expander: Streamlit releases before 1.46 refuse expanders inside expanders
            if st.checkbox("Preview e-mail", key=f"preview_{'open' if expanded else 'side'}_{msg['id']}"):
                render_html(msg["html_body"], 430)


# =============================================================================
# Authentication screens
# =============================================================================

def password_meter(password: str) -> None:
    if password:
        strength = ab.evaluate_password_strength(password)
        st.progress(max(strength["score"], 1) / 4, text=f"Password strength: {strength['label']}")


def start_verification(result: Dict[str, Any], step: str) -> None:
    st.session_state.update(auth_step=step, pending_email=result["email"], last_delivery=result)


def auth_sign_in() -> None:
    backend = get_backend()
    with st.form("signin_form"):
        email = st.text_input("Email address", placeholder="you@school.edu", autocomplete="username", max_chars=254)
        password = st.text_input("Password", type="password", autocomplete="current-password", max_chars=1024)
        remember = st.checkbox("Keep me signed in on this browser", value=True, help="Stays signed in after a page refresh for up to 12 hours of inactivity (7 days in total). Untick on a shared computer.")
        submitted = st.form_submit_button("Sign In", type="primary")
    if submitted:
        res = backend.sign_in(email, password)
        if res["success"]:
            log_in(res["user"], remember=remember)
            st.rerun()
        elif res.get("requires_verification"):
            fresh = backend.resend_signup_otp(res["email"])
            if fresh["success"]:
                start_verification(fresh, "verify")
            else:  # e.g. a code was sent moments ago: keep that one, do not send another
                start_verification({"email": res["email"], "otp_code": None, "delivery": {"throttled": True, "message": fresh.get("message")}}, "verify")
            st.rerun()
        else:
            st.error(res["message"])

    if ab.demo_accounts_enabled():
        st.markdown("**Instant demo access** (password `Password123!`)")
        cols = st.columns(3)
        for col, (label, demo_email) in zip(cols, (("👨‍🏫 Faculty", "teacher@apex.edu"), ("🎓 Student", "student@apex.edu"), ("🏛️ Admin", "admin@apex.edu"))):
            if col.button(label, key=f"demo_{demo_email}"):
                res = backend.sign_in(demo_email, "Password123!")
                if res["success"]:
                    log_in(res["user"], remember=True)
                    st.rerun()
                st.error(res["message"])


def auth_sign_up() -> None:
    backend = get_backend()
    name = st.text_input("Full name", key="su_name", max_chars=120, autocomplete="name")
    email = st.text_input("Email address", key="su_email", max_chars=254, autocomplete="email")
    role = st.selectbox("Account type", list(ROLE_LABELS), format_func=ROLE_LABELS.get, key="su_role")
    institution = st.text_input("Institution", value="Apex International Academy", key="su_inst", max_chars=120)
    roll_no = st.text_input("Roll / student ID (students)", key="su_roll", max_chars=40) if role == "student" else ""
    password = st.text_input("Password (8+ characters, mix letters, numbers or symbols)", type="password", key="su_pw", autocomplete="new-password", max_chars=ab.MAX_PASSWORD_LENGTH)
    password_meter(password)
    if st.button("Create account", type="primary", key="su_submit"):
        res = backend.sign_up(name, email, password, role=role, institution=institution, roll_no=roll_no)
        if res["success"]:
            start_verification(res, "verify")
            st.rerun()
        else:
            st.error(res["message"])


def auth_forgot() -> None:
    with st.form("forgot_form"):
        email = st.text_input("Registered email address", autocomplete="username", max_chars=254)
        submitted = st.form_submit_button("Send reset code", type="primary")
    if submitted:
        res = get_backend().request_password_reset(email)
        if res["success"]:
            start_verification(res, "reset")
            st.rerun()
        else:
            st.error(res["message"])


def delivery_notice() -> None:
    """Says exactly what happened to the code: e-mailed, failed (with the provider's reason) or demo mode."""
    result = st.session_state.get("last_delivery") or {}
    delivery = result.get("delivery") or {}
    email = md(st.session_state["pending_email"])
    resetting = st.session_state["auth_step"] == "reset"
    if delivery.get("throttled"):
        st.info(md(delivery.get("message") or "A code was sent a moment ago. Check your inbox and spam folder, or request a new one shortly."))
    elif delivery.get("generic") or (resetting and delivery.get("external_sent")):
        # identical wording whether or not the address has an account, so this screen cannot be used to find out
        st.info(f"If an account exists for {email}, a 6-digit code has been sent. Check your inbox and spam folder; it expires in {ab.OTP_TTL_MINUTES} minutes.")
    elif delivery.get("external_sent"):
        label = ab.PROVIDER_LABELS.get(delivery.get("provider"), "your e-mail provider")
        st.success(f"✉️ A 6-digit code was emailed to {email} via {label}. Check your inbox and spam folder; it expires in {ab.OTP_TTL_MINUTES} minutes.")
    elif delivery.get("error") or (ab.require_real_email() and delivery):
        st.error(f"The code could NOT be emailed to {email}. {md(delivery.get('error') or ab.EMAIL_NOT_CONFIGURED)}")
        if not ab.require_real_email():
            st.info("So you are not locked out, the code was placed in the demo Delivery Center below. Ask the site administrator to fix the e-mail settings.")
    elif delivery:
        st.info("Demo mode: this server has no e-mail provider configured, so NO email was sent. Your code is in the Delivery Center below.")


def auth_verify() -> None:
    backend = get_backend()
    email = st.session_state["pending_email"]
    st.subheader("Verify your email address")
    delivery_notice()
    with st.form("verify_form"):
        code = st.text_input("6-digit verification code", max_chars=6)
        submitted = st.form_submit_button("Verify", type="primary")
    if submitted:
        res = backend.verify_signup_otp(email, code)
        if res["success"]:
            st.session_state.update(auth_step="main", pending_email="", last_delivery=None)
            flash("success", "Email verified! You can now sign in.")
            st.rerun()
        else:
            st.error(res["message"])
    left, right = st.columns(2)
    if left.button("Send a new code"):
        res = backend.resend_signup_otp(email)
        if res["success"]:
            st.session_state["last_delivery"] = res
            st.rerun()
        st.error(res["message"])
    if right.button("Back to sign in"):
        st.session_state.update(auth_step="main", pending_email="", last_delivery=None)
        st.rerun()
    render_delivery_center(email)


def auth_reset() -> None:
    backend = get_backend()
    email = st.session_state["pending_email"]
    st.subheader("Reset your password")
    delivery_notice()
    code = st.text_input("6-digit reset code", max_chars=6, key="rs_code")
    new_pw = st.text_input("New password", type="password", key="rs_pw", autocomplete="new-password", max_chars=ab.MAX_PASSWORD_LENGTH)
    password_meter(new_pw)
    confirm = st.text_input("Confirm new password", type="password", key="rs_pw2", autocomplete="new-password", max_chars=ab.MAX_PASSWORD_LENGTH)
    if st.button("Update password", type="primary"):
        if new_pw != confirm:
            st.error("The two passwords do not match.")
        else:
            res = backend.reset_password(email, code, new_pw)
            if res["success"]:
                st.session_state.update(auth_step="main", pending_email="", last_delivery=None)
                flash("success", "Password updated. Please sign in with your new password.")
                st.rerun()
            st.error(res["message"])
    if st.button("Back to sign in"):
        st.session_state.update(auth_step="main", pending_email="", last_delivery=None)
        st.rerun()
    render_delivery_center(email)


def auth_screen() -> None:
    st.title("🎓 Apex Grade Studio")
    st.caption("Grades, class analytics and official report cards with strongest / weakest subject diagnostics.")
    show_flash()
    if not gateway_is_live():
        if ab.require_real_email():
            st.warning(f"{ab.EMAIL_NOT_CONFIGURED} Account creation and password reset are disabled until a provider is configured.")
        else:
            st.info(
                "Demo mode: this server has no e-mail provider configured, so **no email is ever sent**; verification and reset codes appear in an in-app "
                "Delivery Center instead. The server administrator can enable real e-mail (SMTP, Resend or EmailJS), see the README."
            )
    step = st.session_state["auth_step"]
    if step == "verify":
        auth_verify()
    elif step == "reset":
        auth_reset()
    else:
        tab_in, tab_up, tab_forgot = st.tabs(["Sign In", "Create Account", "Forgot Password"])
        with tab_in:
            auth_sign_in()
        with tab_up:
            auth_sign_up()
        with tab_forgot:
            auth_forgot()


# =============================================================================
# Shared widgets
# =============================================================================

def student_picker(key: str) -> Optional[int]:
    students = class_data()["students"]
    if not students:
        st.info("This class has no students yet. Add one in the Class Gradebook.")
        return None
    if current_user()["role"] == "student":
        idx = min(own_student_index(current_user(), class_data()), len(students) - 1)
    else:
        st.session_state.setdefault(key, min(st.session_state["active_idx"], len(students) - 1))
        if st.session_state[key] >= len(students):
            st.session_state[key] = 0
        idx = st.selectbox(
            "Student",
            list(range(len(students))),
            format_func=lambda i: f"{students[i]['name']} ({students[i]['rollNo']})",
            key=key,
        )
    st.session_state["active_idx"] = idx
    return idx


def open_student(idx: int, page: str) -> None:
    st.session_state["active_idx"] = idx
    st.session_state["nav"] = page


# =============================================================================
# Student Studio
# =============================================================================

def subjects_frame(subjects: List[Dict[str, Any]]) -> pd.DataFrame:
    return pd.DataFrame(
        {
            "Subject": [s["name"] for s in subjects],
            "Obtained": pd.Series([float(s["obtained"]) for s in subjects], dtype="float64"),
            "Max": pd.Series([float(s["max"]) for s in subjects], dtype="float64"),
            "Credits": pd.Series([float(s.get("credits", 1.0)) for s in subjects], dtype="float64"),
        }
    )


def subjects_from_frame(frame: pd.DataFrame) -> tuple:
    """Returns (valid subject dicts, validation messages) from the editor's output."""
    valid: List[Dict[str, Any]] = []
    problems: List[str] = []
    for row_no, rec in enumerate(frame.to_dict("records"), start=1):
        raw_name = rec.get("Subject")
        name = "" if raw_name is None or (isinstance(raw_name, float) and math.isnan(raw_name)) else str(raw_name).strip()
        obtained, maximum, credits = num(rec.get("Obtained"), 0.0), num(rec.get("Max"), 100.0), num(rec.get("Credits"), 1.0)
        if not name and obtained == 0.0 and maximum == 100.0:
            continue  # an untouched new row (editor defaults)
        problem = ab.validate_subject_entry(name, obtained, maximum, credits)
        if problem:
            problems.append(f"Row {row_no}: {problem}")
            continue
        valid.append({"id": len(valid) + 1, "name": name[:80], "obtained": obtained, "max": maximum, "credits": credits})
    return valid, problems


def subject_chart(report: Dict[str, Any], passing_pct: float) -> go.Figure:
    subjects = report["subjects"]
    seen: Dict[str, int] = {}
    names = []
    for s in subjects:
        seen[s["name"]] = seen.get(s["name"], 0) + 1
        names.append(s["name"] if seen[s["name"]] == 1 else f"{s['name']} #{seen[s['name']]}")
    labels = [f"{'✓' if s['is_passed'] else '✗ FAIL'} {s['percentage']:.1f}% · {s['grade']}" for s in subjects]
    fig = go.Figure(
        go.Bar(
            x=[s["percentage"] for s in subjects],
            y=names,
            orientation="h",
            marker_color=[SERIES_BLUE if s["is_passed"] else CRITICAL_RED for s in subjects],
            text=labels,
            textposition="outside",
            cliponaxis=False,
            textfont=dict(color=INK_SECONDARY),
            hovertemplate="%{y}<br>%{x:.2f}%<extra></extra>",
        )
    )
    fig.add_vline(x=passing_pct, line_dash="dot", line_color=MUTED, annotation_text=f"Pass mark {passing_pct:g}%", annotation_font_color=INK_SECONDARY)
    fig.update_xaxes(range=[0, 122], gridcolor=GRID, zerolinecolor=AXIS, ticksuffix="%", tickfont=dict(color=MUTED))
    fig.update_yaxes(autorange="reversed", automargin=True, linecolor=AXIS, tickfont=dict(color=INK_SECONDARY))
    return style_figure(fig, max(200, 52 * len(subjects) + 70))


def status_box(summary: Dict[str, Any]) -> None:
    text = f"{summary['status']} - {summary['status_badge']}"
    if summary["status_class"] == "status-distinction":
        st.success(f"🏅 {text}")
    elif summary["status_class"] == "status-passed":
        st.success(f"✓ {text}")
    elif summary["status_class"] == "status-warning":
        st.warning(f"⚠️ {text}")
    else:
        st.error(f"✗ {text}")


def convert_weakest_to_task(student: Dict[str, Any], report: Dict[str, Any]) -> None:
    weakest = report["insights"]["weakest"]
    if not weakest:
        flash("warning", "Add subject marks first to generate a focus task.")
        return
    sub = weakest[0]
    title = f"Focus Revision: Target {sub['percentage']:.1f}% in {sub['name']} ({report['insights']['weakness_tip']})"
    due = (date.today() + timedelta(days=3)).isoformat()
    get_backend().add_user_task(current_user()["email"], title, subject=sub["name"], priority="high", due_date=due)
    flash("success", f"⚡ Converted {md(sub['name'])} into a high-priority study task (see Study Tasks).")


def page_studio() -> None:
    st.header("📝 Student Studio")
    data = class_data()
    idx = student_picker("studio_student")
    if idx is None:
        return
    student = data["students"][idx]
    is_student = current_user()["role"] == "student"

    with st.expander("Student details & attendance"):
        with st.form(f"details_{student['id']}"):
            c1, c2, c3 = st.columns(3)
            name = c1.text_input("Name", student["name"], disabled=is_student, max_chars=120)
            roll = c2.text_input("Roll / ID", student["rollNo"], disabled=is_student, max_chars=40)
            cls = c3.text_input("Class", student.get("className", ""), disabled=is_student, max_chars=60)
            a1, a2 = st.columns(2)
            att = student.get("attendance") or {}
            present = a1.number_input("Days present", 0, 1000, int(num(att.get("present"), 0)))
            total = a2.number_input("Total working days (0 = not recorded)", 0, 1000, int(num(att.get("total"), 0)))
            if st.form_submit_button("Save details"):
                if present > total:
                    st.error("Days present cannot exceed total working days.")
                elif not name.strip() or not roll.strip():
                    st.error("Name and roll number cannot be empty.")
                else:
                    student.update(name=name.strip(), rollNo=roll.strip(), className=cls.strip() or "General")
                    if total > 0:
                        student["attendance"] = {"present": present, "total": total, "percentage": ab.round_half_up(present / total * 100.0, 1)}
                    else:
                        student.pop("attendance", None)
                    persist()
                    flash("success", "Student details saved.")
                    st.rerun()

    left, right = st.columns([5, 4], gap="large")
    with left:
        show_weights = st.toggle("⚖️ Credit hours / weights", value=bool(data.get("enableWeights")), key="studio_weights")
        if show_weights != bool(data.get("enableWeights")):
            data["enableWeights"] = show_weights
            persist()

        st.markdown("**Subjects & marks** (add rows at the bottom, select a row and press Delete to remove it)")
        base_key = f"subjects_base_{student['id']}_{st.session_state['editor_version']}"
        if base_key not in st.session_state:
            st.session_state[base_key] = subjects_frame(student.get("subjects", []))
        edited = st.data_editor(
            st.session_state[base_key],
            key=f"subjects_editor_{student['id']}_{st.session_state['editor_version']}",
            num_rows="dynamic",
            hide_index=True,
            column_config={
                "Subject": st.column_config.TextColumn("Subject", max_chars=80),
                "Obtained": st.column_config.NumberColumn("Obtained", min_value=0.0, max_value=1000.0, step=0.5, default=0.0),
                "Max": st.column_config.NumberColumn("Max marks", min_value=1.0, max_value=1000.0, step=1.0, default=100.0),
                "Credits": st.column_config.NumberColumn("Credits", min_value=0.5, max_value=20.0, step=0.5, default=1.0) if show_weights else None,
            },
        )
        valid, problems = subjects_from_frame(edited)
        for message in problems:
            st.warning(md(message))
        if valid != student.get("subjects"):
            student["subjects"] = valid
            persist()

        current_tone = data.get("remarksTone", "balanced") if data.get("remarksTone", "balanced") in TONE_LABELS else "balanced"
        tone = st.selectbox("Teacher remarks tone", list(TONE_LABELS), format_func=TONE_LABELS.get, index=list(TONE_LABELS).index(current_tone))
        if tone != data.get("remarksTone", "balanced"):
            data["remarksTone"] = tone
            persist()

    report = report_for(student)
    summary, insights = report["summary"], report["insights"]
    with right:
        m1, m2 = st.columns(2)
        m1.metric("Overall", f"{summary['overall_percentage']:.2f}%")
        m2.metric("Grade", summary["overall_grade"], summary["performance_tier"], delta_color="off")
        m3, m4 = st.columns(2)
        m3.metric("Weighted GPA", f"{summary['weighted_gpa']:.2f} / {summary['max_gpa']:g}")
        passed = sum(1 for s in report["subjects"] if s["is_passed"])
        m4.metric("Subjects passed", f"{passed} / {len(report['subjects'])}")
        status_box(summary)
        st.info(f"**Teacher remarks:** {md(summary['overall_remarks'])}")

    st.subheader("Subject performance")
    if report["subjects"]:
        st.plotly_chart(subject_chart(report, num(data.get("passingPercentage"), 40.0)))
        with st.expander("Table view"):
            st.dataframe(
                pd.DataFrame(
                    [
                        {"Subject": s["name"], "Obtained": s["obtained"], "Max": s["max"], "%": s["percentage"], "Grade": s["grade"], "vs average": s["deviation"], "Result": "Pass" if s["is_passed"] else "Fail"}
                        for s in report["subjects"]
                    ]
                ),
                hide_index=True,
            )
    else:
        st.caption("Add subjects above to see the chart.")

    st.subheader("⭐ Challenge: strongest & weakest subjects")
    if insights["strongest"]:
        c1, c2 = st.columns(2)
        with c1:
            strong = ", ".join(s["name"] for s in insights["strongest"])
            st.success(f"🌟 **Strongest: {md(strong)}** ({insights['highest_pct']:g}%)\n\n{md(insights['strength_tip'])}")
        with c2:
            weak = ", ".join(s["name"] for s in insights["weakest"])
            st.error(f"🎯 **Weakest: {md(weak)}** ({insights['lowest_pct']:g}%)\n\n{md(insights['weakness_tip'])}\n\n{md(insights['action_plan'])}")
            st.button("⚡ Convert to Study Action Task", on_click=convert_weakest_to_task, args=(student, report))
        if insights["spread"] and not insights["is_uniform"]:
            st.caption(f"Spread between strongest and weakest: {insights['spread']:g} percentage points.")
    else:
        st.caption("Enter at least one subject to unlock diagnostics.")


# =============================================================================
# Class Gradebook
# =============================================================================

def grade_chart(stats: Dict[str, Any], system_key: str) -> go.Figure:
    grades = [tier[1] for tier in ab.GRADING_SYSTEMS.get(system_key, ab.GRADING_SYSTEMS["standard"])["tiers"]]
    counts = [stats["grade_counts"].get(g, 0) for g in grades]
    fig = go.Figure(
        go.Bar(x=grades, y=counts, marker_color=SERIES_BLUE, text=counts, textposition="outside", textfont=dict(color=INK_SECONDARY), cliponaxis=False, hovertemplate="Grade %{x}: %{y} student(s)<extra></extra>")
    )
    fig.update_xaxes(linecolor=AXIS, tickfont=dict(color=INK_SECONDARY), title_text="Overall grade", title_font=dict(color=MUTED))
    fig.update_yaxes(gridcolor=GRID, zeroline=False, dtick=1, rangemode="tozero", range=[0, max(counts + [1]) * 1.25], tickfont=dict(color=MUTED), title_text="Students", title_font=dict(color=MUTED))
    return style_figure(fig, 300)


def add_student_form(data: Dict[str, Any]) -> None:
    with st.form("add_student", clear_on_submit=True):
        c1, c2, c3 = st.columns(3)
        name = c1.text_input("Name", max_chars=120)
        roll = c2.text_input("Roll / ID", max_chars=40)
        cls = c3.text_input("Class", value="General", max_chars=60)
        copy_subjects = st.checkbox("Copy the subject list from the first student (marks start at 0)")
        if st.form_submit_button("Add student"):
            if not name.strip() or not roll.strip():
                st.error("Name and roll number are required.")
            elif len(data["students"]) >= ab.MAX_CSV_STUDENTS:
                st.error(f"A class can hold at most {ab.MAX_CSV_STUDENTS} students.")
            elif any(str(s["rollNo"]).lower() == roll.strip().lower() for s in data["students"]):
                st.error("That roll number already exists in this class.")
            else:
                subjects = []
                if copy_subjects and data["students"]:
                    subjects = [{**s, "obtained": 0.0} for s in copy.deepcopy(data["students"][0].get("subjects", []))]
                data["students"].append({"id": f"std_{secrets.token_hex(4)}", "name": name.strip(), "rollNo": roll.strip(), "className": cls.strip() or "General", "subjects": subjects})
                persist()
                flash("success", f"Added {md(name.strip())}. Open the Student Studio to enter marks.")
                st.rerun()


def replace_roster(data: Dict[str, Any], students: List[Dict[str, Any]], message: str) -> None:
    data["students"] = students
    st.session_state["active_idx"] = 0
    st.session_state["editor_version"] += 1
    st.session_state["upload_nonce"] += 1
    persist()
    flash("success", message)
    st.rerun()


def data_portability(data: Dict[str, Any]) -> None:
    nonce = st.session_state["upload_nonce"]
    c1, c2 = st.columns(2)
    csv_text = ab.export_roster_to_csv(data)
    c1.download_button("⬇️ Export gradebook (CSV)", csv_text, file_name=f"gradebook_{date.today().isoformat()}.csv", mime="text/csv", disabled=not csv_text)
    c2.download_button("⬇️ Full backup (JSON)", json.dumps(data, indent=2), file_name=f"class_backup_{date.today().isoformat()}.json", mime="application/json")

    st.markdown("**Import roster from CSV** - columns: Student Name, Roll Number, Class, then one column per subject (`92/100` or `92`).")
    upload = st.file_uploader("CSV file", type=["csv"], key=f"csv_upload_{nonce}")
    if upload is not None:
        if upload.size > MAX_UPLOAD_BYTES:
            st.error("That file is larger than 1 MB.")
        else:
            students, errors = ab.parse_csv_to_students(upload.getvalue().decode("utf-8-sig", errors="replace"))
            for message in errors[:15]:
                st.warning(md(message))
            if len(errors) > 15:
                st.caption(f"...and {len(errors) - 15} more notices.")
            if students:
                st.dataframe(pd.DataFrame([{"Student": s["name"], "Roll": s["rollNo"], "Class": s["className"], "Subjects": len(s["subjects"])} for s in students[:50]]), hide_index=True)
                if st.button(f"Replace the current roster ({len(data['students'])}) with {len(students)} imported students", type="primary", key="csv_apply"):
                    replace_roster(data, students, f"Imported {len(students)} students from CSV.")

    st.markdown("**Restore from JSON backup**")
    backup = st.file_uploader("Backup file", type=["json"], key=f"json_upload_{nonce}")
    if backup is not None:
        if backup.size > 2 * MAX_UPLOAD_BYTES:
            st.error("That file is larger than 2 MB.")
        else:
            try:
                restored, notes = ab.sanitize_class_data(json.loads(backup.getvalue().decode("utf-8-sig", errors="replace")))
            except json.JSONDecodeError:
                restored, notes = None, ["That file is not valid JSON."]
            for message in notes[:15]:
                st.warning(md(message))
            if restored and st.button(f"Replace this class with the backup ({len(restored['students'])} students)", type="primary", key="json_apply"):
                data.clear()
                data.update(restored)
                replace_roster(data, data["students"], "Backup restored.")


def page_gradebook() -> None:
    st.header("🏫 Class Gradebook")
    data = class_data()
    students = data["students"]
    reports = [report_for(s) for s in students]
    stats = ab.compute_cohort_analytics(reports)

    k1, k2, k3, k4, k5 = st.columns(5)
    k1.metric("Students", stats["count"])
    k2.metric("Class average", f"{stats['average']:.2f}%")
    k3.metric("Median", f"{stats['median']:.2f}%")
    k4.metric("Pass rate", f"{stats['pass_rate']:.1f}%")
    k5.metric("Distinctions", sum(1 for r in reports if "DISTINCTION" in r["summary"]["status"]))

    if students:
        st.subheader("Grade distribution")
        st.plotly_chart(grade_chart(stats, data.get("gradingSystem", "standard")))

        st.subheader("Rankings")
        # Competition ranking: tied students share a rank (1, 2, 2, 4); students with no subjects yet are unranked
        ranks = ab.rank_reports(reports)
        order = sorted(range(len(reports)), key=lambda i: (ranks[i]["rank"] is None, ranks[i]["rank"] or 0))
        medals = {1: "🥇 1st", 2: "🥈 2nd", 3: "🥉 3rd"}
        st.dataframe(
            pd.DataFrame(
                [
                    {
                        "Rank": medals.get(ranks[i]["rank"], ab.ordinal(ranks[i]["rank"])) if ranks[i]["rank"] else "-",
                        "Student": students[i]["name"],
                        "Roll": students[i]["rollNo"],
                        "Overall %": reports[i]["summary"]["overall_percentage"],
                        "Grade": reports[i]["summary"]["overall_grade"],
                        "GPA": reports[i]["summary"]["weighted_gpa"],
                        "Status": reports[i]["summary"]["status_badge"],
                        "Percentile": ranks[i]["percentile"],
                    }
                    for i in order
                ]
            ),
            hide_index=True,
        )

        pick = st.selectbox("Open a student", list(range(len(students))), format_func=lambda i: f"{students[i]['name']} ({students[i]['rollNo']})", key="gb_pick")
        b1, b2, _ = st.columns([1, 1, 3])
        b1.button("📝 Edit in Studio", on_click=open_student, args=(pick, PAGE_STUDIO))
        b2.button("📜 View report card", on_click=open_student, args=(pick, PAGE_CARD))

    with st.expander("➕ Add a student"):
        add_student_form(data)

    if len(students) > 1:
        with st.expander("🗑️ Remove a student"):
            victim = st.selectbox("Student to remove", list(range(len(students))), format_func=lambda i: f"{students[i]['name']} ({students[i]['rollNo']})", key="rm_pick")
            sure = st.checkbox(f"Yes, permanently remove {md(students[victim]['name'])} and their marks", key="rm_confirm")
            if st.button("Remove student", disabled=not sure):
                removed = students.pop(victim)
                st.session_state["active_idx"] = 0
                st.session_state["editor_version"] += 1
                persist()
                flash("success", f"Removed {md(removed['name'])}.")
                st.rerun()

    with st.expander("💾 Import / export & backup"):
        data_portability(data)

    with st.expander("🖨️ Batch print all report cards"):
        template = st.selectbox("Template", list(TEMPLATE_LABELS), format_func=TEMPLATE_LABELS.get, index=list(TEMPLATE_LABELS).index(data.get("reportCardTemplate", "ivy")), key="batch_template")
        if st.toggle("Prepare printable document", key="batch_toggle"):
            page = ab.render_batch_report_html(reports, template, data.get("teacherName", ""), data.get("principalName", ""))
            st.download_button("⬇️ Download batch (HTML)", page, file_name="report_cards_batch.html", mime="text/html")
            render_html(page, 760)


# =============================================================================
# Report card
# =============================================================================

def page_card() -> None:
    st.header("📜 Official Report Card")
    data = class_data()
    idx = student_picker("card_student")
    if idx is None:
        return
    student = data["students"][idx]
    c1, c2 = st.columns(2)
    template = c1.selectbox("Template", list(TEMPLATE_LABELS), format_func=TEMPLATE_LABELS.get, index=list(TEMPLATE_LABELS).index(data.get("reportCardTemplate", "ivy")), key="card_template")
    report = report_for(student)
    page = ab.render_report_card_html(report, template, data.get("teacherName", ""), data.get("principalName", ""))
    c2.download_button("⬇️ Download report card (HTML)", page, file_name=f"report_card_{re.sub('[^A-Za-z0-9]+', '_', student['name'])}.html", mime="text/html")
    render_html(page, 1150)
    st.caption("Use the Print button inside the card (or your browser's print dialog) to save a PDF. The stamp next to the verification code is a visual hash stamp, not a scannable QR code.")


# =============================================================================
# Study tasks
# =============================================================================

def toggle_task(task_id: str) -> None:
    get_backend().toggle_user_task(current_user()["email"], task_id)


def delete_task(task_id: str) -> None:
    get_backend().delete_user_task(current_user()["email"], task_id)


def page_tasks() -> None:
    st.header("✅ Study Tasks & Goals")
    backend, email = get_backend(), current_user()["email"]
    tasks = backend.get_user_tasks(email)
    today = date.today().isoformat()

    k1, k2, k3, k4 = st.columns(4)
    k1.metric("Total", len(tasks))
    k2.metric("Pending", sum(1 for t in tasks if not t["completed"]))
    k3.metric("Completed", sum(1 for t in tasks if t["completed"]))
    k4.metric("High priority open", sum(1 for t in tasks if t["priority"] == "high" and not t["completed"]))

    subject_options = ["General Academic"]
    for std in class_data()["students"]:
        for sub in std.get("subjects", []):
            if sub["name"] not in subject_options:
                subject_options.append(sub["name"])
    with st.form("new_task", clear_on_submit=True):
        title = st.text_input("New task", placeholder="e.g. Redo chapter 4 problem set", max_chars=200)
        c1, c2, c3 = st.columns(3)
        subject = c1.selectbox("Subject", subject_options)
        priority = c2.selectbox("Priority", ["high", "medium", "low"], index=1, format_func=str.capitalize)
        due = c3.date_input("Due date (optional)", value=None)
        if st.form_submit_button("Add task", type="primary"):
            try:
                backend.add_user_task(email, title, subject, priority, due.isoformat() if due else "")
                st.rerun()
            except ValueError as exc:
                st.error(str(exc))

    f1, f2 = st.columns([2, 3])
    view = f1.radio("Show", ["All", "Pending", "Completed", "High priority"], horizontal=True)
    query = f2.text_input("Search", placeholder="Search title or subject").strip().lower()
    shown = [
        t for t in tasks
        if (view == "All" or (view == "Pending" and not t["completed"]) or (view == "Completed" and t["completed"]) or (view == "High priority" and t["priority"] == "high"))
        and (not query or query in t["title"].lower() or query in t["subject"].lower())
    ]
    if not shown:
        st.caption("No tasks match.")
    for task in shown:
        box, text, trash = st.columns([1, 12, 3])
        box.checkbox("Done", value=task["completed"], key=f"task_done_{task['id']}", on_change=toggle_task, args=(task["id"],), label_visibility="collapsed")
        title_md = md(task["title"])
        text.markdown(f"~~{title_md}~~" if task["completed"] else title_md)
        overdue = bool(task["due_date"]) and task["due_date"] < today and not task["completed"]
        meta = [f"📚 {md(task['subject'])}", f"{task['priority'].capitalize()} priority"]
        if task["due_date"]:
            meta.append(("⚠️ Overdue: " if overdue else "📅 Due: ") + task["due_date"])
        text.caption(" · ".join(meta))
        trash.button("🗑️ Delete", key=f"task_del_{task['id']}", on_click=delete_task, args=(task["id"],))


# =============================================================================
# Admin: institution settings & e-mail gateway
# =============================================================================

def page_settings() -> None:
    st.header("⚙️ Institution & Grading Settings")
    data = class_data()
    systems = list(ab.GRADING_SYSTEMS)
    with st.form("settings"):
        c1, c2 = st.columns(2)
        school = c1.text_input("Institution name", data.get("schoolName", ""), max_chars=120)
        term = c2.text_input("Academic term", data.get("term", ""), max_chars=120)
        c3, c4 = st.columns(2)
        year = c3.text_input("Academic year", data.get("academicYear", ""), max_chars=40)
        class_name = c4.text_input("Class / cohort name", data.get("name", ""), max_chars=120)
        c5, c6 = st.columns(2)
        principal = c5.text_input("Principal / dean (signature line)", data.get("principalName", ""), max_chars=120)
        teacher = c6.text_input("Class faculty (signature line)", data.get("teacherName", ""), max_chars=120)
        c7, c8 = st.columns(2)
        system = c7.selectbox("Grading scale", systems, index=systems.index(data.get("gradingSystem", "standard")), format_func=lambda k: ab.GRADING_SYSTEMS[k]["name"])
        passing = c8.number_input("Passing threshold (%)", 1.0, 100.0, float(num(data.get("passingPercentage"), 40.0)), step=1.0)
        template = st.selectbox("Default report card template", list(TEMPLATE_LABELS), format_func=TEMPLATE_LABELS.get, index=list(TEMPLATE_LABELS).index(data.get("reportCardTemplate", "ivy")))
        if st.form_submit_button("Save settings", type="primary"):
            if not school.strip() or not class_name.strip():
                st.error("Institution and class names cannot be empty.")
            else:
                data.update(schoolName=school.strip(), term=term.strip(), academicYear=year.strip(), name=class_name.strip(), principalName=principal.strip(), teacherName=teacher.strip(), gradingSystem=system, passingPercentage=float(passing), reportCardTemplate=template)
                persist()
                flash("success", "Settings saved.")
                st.rerun()
    st.caption("Settings apply to your own private workspace only.")


def page_gateway() -> None:
    st.header("📬 Email Gateway (server-wide)")
    st.warning("This configuration is shared by every user of this deployment. Only accounts listed in APEX_SUPERADMINS can see this page.")
    backend = get_backend()
    cfg = backend.get_gateway_config()
    if backend.gateway_is_live():
        st.success(f"✅ Real e-mail is active via {ab.PROVIDER_LABELS[cfg['provider']]}.")
    else:
        st.info("Demo mode: nothing is e-mailed. Pick a provider, fill it in, save, then send a test email below.")

    providers = ["managed", "smtp", "resend", "emailjs"]
    names = {
        "managed": "Demo mode (no email is sent; codes shown in the app)",
        "smtp": "SMTP (Gmail, Outlook, Yahoo or any mail server)",
        "resend": "Resend API (needs a verified domain to reach other people)",
        "emailjs": "EmailJS (enable non-browser API access in its security settings)",
    }
    provider = st.selectbox("Provider", providers, index=providers.index(cfg.get("provider", "managed")) if cfg.get("provider") in providers else 0, format_func=names.get)
    st.caption("Leave a secret field blank to keep the value already saved. Values supplied through Streamlit secrets / environment variables fill any empty field.")

    smtp = dict(smtp_host=cfg.get("smtp_host", ""), smtp_port=cfg.get("smtp_port", ""), smtp_user=cfg.get("smtp_user", ""), smtp_password=cfg.get("smtp_password", ""), smtp_from=cfg.get("smtp_from", ""), smtp_security=cfg.get("smtp_security", "starttls"))
    if provider == "smtp":
        st.caption("Gmail: smtp.gmail.com · 587 · STARTTLS · use an **App Password** (turn on 2-Step Verification, then myaccount.google.com/apppasswords). Outlook / Office 365: smtp.office365.com · 587 · STARTTLS. Yahoo: smtp.mail.yahoo.com · 465 · SSL.")
        c1, c2, c3 = st.columns([3, 1, 2])
        smtp["smtp_host"] = c1.text_input("SMTP host", smtp["smtp_host"], placeholder="smtp.gmail.com")
        smtp["smtp_port"] = c2.text_input("Port", smtp["smtp_port"], placeholder="587")
        modes = ["starttls", "ssl", "none"]
        smtp["smtp_security"] = c3.selectbox("Security", modes, index=modes.index(smtp["smtp_security"]) if smtp["smtp_security"] in modes else 0, format_func={"starttls": "STARTTLS (587)", "ssl": "SSL/TLS (465)", "none": "None (not recommended)"}.get)
        smtp["smtp_user"] = st.text_input("Username (usually your full email address)", smtp["smtp_user"])
        typed_password = st.text_input("Password / app password", type="password", placeholder="saved" if smtp["smtp_password"] else "")
        smtp["smtp_password"] = typed_password or smtp["smtp_password"]
        smtp["smtp_from"] = st.text_input("From address", smtp["smtp_from"], placeholder="Apex Academy <you@gmail.com>")

    resend_key, resend_from = "", cfg.get("resend_from_email", "")
    if provider == "resend":
        resend_key = st.text_input("Resend API key", type="password", placeholder="saved" if cfg.get("resend_api_key") else "re_...") or cfg.get("resend_api_key", "")
        resend_from = st.text_input("From address (must be on a domain you verified at resend.com/domains)", resend_from)
        st.caption("With the default onboarding@resend.dev sender, Resend only delivers to the address of your own Resend account.")

    ejs_service, ejs_template, ejs_key = cfg.get("emailjs_service_id", ""), cfg.get("emailjs_template_id", ""), cfg.get("emailjs_public_key", "")
    if provider == "emailjs":
        ejs_service = st.text_input("EmailJS service ID", ejs_service)
        ejs_template = st.text_input("EmailJS template ID (its 'To Email' field must be {{to_email}})", ejs_template)
        ejs_key = st.text_input("EmailJS public key", type="password", placeholder="saved" if ejs_key else "") or ejs_key

    if st.button("Save gateway", type="primary"):
        backend.save_gateway_config(provider, ejs_service, ejs_template, ejs_key, resend_key, resend_from or "Apex Academy <onboarding@resend.dev>", **smtp)
        missing = backend._missing_fields(backend.get_gateway_config())
        flash("success" if not missing or provider == "managed" else "warning", "Gateway saved." if not missing or provider == "managed" else f"Saved, but {ab.PROVIDER_LABELS.get(provider, provider)} still needs: {', '.join(missing)}.")
        st.rerun()

    st.divider()
    st.subheader("Send a test email")
    st.caption("Uses the saved settings. The result is the provider's real answer, not a guess.")
    recipient = st.text_input("Send the test to", placeholder="you@example.com", key="gw_test_to")
    if st.button("🧪 Send test email"):
        with st.spinner("Contacting the mail provider..."):
            result = backend.send_test_email(recipient)
        (st.success if result["success"] else st.error)(result["message"])
    st.markdown("Recommended for production: set `SMTP_HOST`, `SMTP_PORT`, `SMTP_USER`, `SMTP_PASSWORD`, `SMTP_FROM` (or `RESEND_API_KEY`, or the `EMAILJS_*` values) as Streamlit secrets instead of storing them in the database.")

# =============================================================================
# App shell
# =============================================================================

def sidebar(user: Dict[str, Any]) -> str:
    pages = pages_for(user)
    with st.sidebar:
        st.markdown(f"### 🎓 Apex Grade Studio\n**{md(user['name'])}**  \n{md(ROLE_LABELS.get(user['role'], user['role']))} · {md(user['institution'])}")
        if st.session_state["nav"] not in pages:
            st.session_state["nav"] = pages[0]
        page = st.radio("Navigate", pages, key="nav", label_visibility="collapsed")
        if st.session_state.get("saved_at"):
            st.caption(f"✓ Auto-saved at {st.session_state['saved_at']}")
        st.button("Sign out", on_click=sign_out)
        if not gateway_is_live():
            render_delivery_center(user["email"], expanded=False)
    return page


def main() -> None:
    init_state()
    restore_session()
    if not st.session_state["user"]:
        auth_screen()
        return
    page = sidebar(current_user())
    show_flash()
    handlers = {PAGE_STUDIO: page_studio, PAGE_GRADEBOOK: page_gradebook, PAGE_CARD: page_card, PAGE_TASKS: page_tasks, PAGE_SETTINGS: page_settings, PAGE_GATEWAY: page_gateway}
    if page not in pages_for(current_user()):  # defence in depth: never render a page the role may not see
        page = pages_for(current_user())[0]
    handlers[page]()


if __name__ == "__main__":  # Streamlit and AppTest run the script as __main__; tests can import the helpers
    main()
