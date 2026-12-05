"""
Apex Grade Studio & Official Report Card Suite - Streamlit edition.

Run locally:   streamlit run streamlit_app.py
Deploy:        Streamlit Community Cloud -> main file `streamlit_app.py` (see README.md)

Grading lives in app_backend.py; accounts and workspaces live in supabase_backend.py. This file is the UI:
sign-in / sign-up with Supabase accounts and e-mailed confirmation and reset links, role-aware navigation, student studio with Challenge diagnostics,
class gradebook with cohort analytics, printable report cards, study tasks and admin settings.
"""

from __future__ import annotations

import copy
import json
import math
import re
import secrets
import time
from datetime import date, datetime, timedelta
from typing import Any, Dict, List, Optional

import pandas as pd
import plotly.graph_objects as go
import streamlit as st
import streamlit.components.v1 as components

import app_backend as ab
import supabase_backend as sbk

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

ROLE_LABELS = {"student": "Student / Candidate", "faculty": "Faculty / Teacher", "admin": "School Administrator"}
TEMPLATE_LABELS = {"ivy": "🏛️ Ivy Prestige", "modern": "🏢 Modern Executive", "stem": "🔬 STEM Apex"}
TONE_LABELS = {"balanced": "Balanced & Constructive", "encouraging": "Encouraging & Inspiring", "rigorous": "Rigorous Academic"}
MAX_UPLOAD_BYTES = 1_000_000


# =============================================================================
# Helpers
# =============================================================================

@st.cache_resource(show_spinner=False)
def get_cloud() -> sbk.CloudClient:
    return sbk.CloudClient()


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
        "user": None,               # the signed-in account (same as session["user"])
        "session": None,            # Supabase session: tokens, expiry and the account
        "auth_step": "main",        # main | verify (waiting for the sign-up link) | reset_sent (waiting for the reset link) | reset_new
        "pending_email": "",
        "resend_at": 0.0,           # epoch seconds before which a new link is not offered
        "recovery_session": None,   # a verified reset: only used to choose the new password
        "class_data": None,
        "tasks": [],
        "active_idx": 0,
        "editor_version": 0,
        "upload_nonce": 0,
        "nav": PAGE_STUDIO,
    }
    for key, value in defaults.items():
        st.session_state.setdefault(key, value)


def num(value: Any, default: float) -> float:
    return ab._num(value, default)


def current_user() -> Dict[str, Any]:
    return st.session_state["user"]


def class_data() -> Dict[str, Any]:
    return st.session_state["class_data"]


def workspace_payload() -> Dict[str, Any]:
    return {"classData": class_data(), "tasks": st.session_state["tasks"], "preferences": {"theme": "light"}}


def persist() -> None:
    """Saves the whole workspace (class and tasks) to the account's row in Supabase."""
    try:
        get_cloud().save_workspace(st.session_state["session"], workspace_payload())
    except sbk.CloudError as err:
        flash("error", err.message)
        return
    st.session_state["saved_at"] = datetime.now().strftime("%H:%M:%S")


def pages_for(user: Dict[str, Any]) -> List[str]:
    if user["role"] == "student":
        return [PAGE_STUDIO, PAGE_CARD, PAGE_TASKS]
    pages = [PAGE_STUDIO, PAGE_GRADEBOOK, PAGE_CARD, PAGE_TASKS]
    if user["role"] == "admin":
        pages.append(PAGE_SETTINGS)
    return pages


def own_student_index(user: Dict[str, Any], data: Dict[str, Any]) -> int:
    for idx, std in enumerate(data.get("students", [])):
        if (user.get("roll_no") and str(std.get("rollNo", "")).lower() == str(user["roll_no"]).lower()) or str(std.get("name", "")).lower() == str(user["name"]).lower():
            return idx
    return 0


def start_cooldown(seconds: int = sbk.RESEND_COOLDOWN_SECONDS) -> None:
    st.session_state["resend_at"] = time.time() + seconds


def cooldown_left() -> int:
    return max(0, int(st.session_state["resend_at"] - time.time()))


def log_in(session: Dict[str, Any]) -> None:
    """Loads the account's workspace (a brand-new account gets a blank one) and opens it."""
    user = session["user"]
    try:
        workspace = get_cloud().load_workspace(session) or sbk.blank_workspace(user)
    except sbk.CloudError as err:
        flash("error", err.message)
        return
    data = workspace["classData"]
    st.session_state.update(
        session=session,
        user=user,
        class_data=data,
        tasks=list(workspace.get("tasks", [])),
        active_idx=own_student_index(user, data) if user["role"] == "student" else 0,
        editor_version=st.session_state["editor_version"] + 1,
        auth_step="main",
        pending_email="",
        recovery_session=None,
        nav=pages_for(user)[0],
    )
    flash("success", f"Welcome, {md(user['name'] or user['email'])}! Your private workspace is loaded.")


def clear_state() -> None:
    for key in list(st.session_state.keys()):
        del st.session_state[key]


def sign_out() -> None:
    session = st.session_state.get("session")
    if session:
        get_cloud().sign_out(session)
    clear_state()


def ensure_session() -> None:
    """Refreshes the Supabase session before it expires. A session that can no longer be refreshed signs out."""
    session = st.session_state.get("session")
    if not session:
        return
    try:
        fresh = get_cloud().refresh_if_needed(session)
    except sbk.CloudError:
        clear_state()
        init_state()
        flash("warning", "Your session has ended. Please sign in again.")
        return
    if fresh is not session:
        st.session_state["session"] = fresh
        st.session_state["user"] = fresh["user"]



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
# Authentication screens (Supabase accounts and e-mailed links)
# =============================================================================

def start_verification(email: str, step: str) -> None:
    st.session_state.update(auth_step=step, pending_email=email)
    start_cooldown()


def auth_screen() -> None:
    st.title("🎓 Apex Grade Studio")
    st.caption("Grades, class analytics and official report cards with strongest / weakest subject diagnostics.")
    show_flash()
    client = get_cloud()
    if client.problem:
        st.error(f"Accounts are not set up correctly: {client.problem}")
        return
    step = st.session_state["auth_step"]
    if step == "verify":
        auth_verify()
        return
    if step == "reset_sent":
        auth_reset_sent()
        return
    if step == "reset_new":
        auth_reset_new()
        return
    tab_in, tab_up, tab_forgot = st.tabs(["Sign In", "Create Account", "Forgot Password"])
    with tab_in:
        auth_sign_in()
    with tab_up:
        auth_sign_up()
    with tab_forgot:
        auth_forgot()


def handle_link_landing() -> None:
    """Opens an account from a link in an e-mail: ?token_hash=...&type=email (sign-up) or type=recovery (password reset).

    Each link works once and expires after an hour. The address bar is cleared straight away, so the token does not
    stay on screen or in the browser history. A sign-up link is ignored when someone is already signed in here.
    """
    params = st.query_params
    token = str(params.get("token_hash", "") or "").strip()
    kind = str(params.get("type", "") or "").strip().lower()
    if not token and not kind:
        return
    st.query_params.clear()
    if kind != "recovery" and st.session_state["user"]:
        return
    try:
        session = get_cloud().verify_link(token, kind)
    except sbk.CloudError as err:
        flash("error", err.message)
        return
    if kind == "recovery":
        st.session_state.update(recovery_session=session, auth_step="reset_new", pending_email=session["user"]["email"])
        flash("success", "Your reset link is confirmed. Choose a new password below.")
        return
    log_in(session)


def password_meter(password: str) -> None:
    if password:
        strength = ab.evaluate_password_strength(password)
        st.progress(max(strength["score"], 1) / 4, text=f"Password strength: {strength['label']}")


def auth_sign_in() -> None:
    with st.form("signin_form"):
        email = st.text_input("Email address", placeholder="you@school.edu", max_chars=254, key="si_email")
        password = st.text_input("Password", type="password", max_chars=1024, key="si_password")
        submitted = st.form_submit_button("Sign In", type="primary")
    if submitted:
        try:
            session = get_cloud().sign_in(email, password)
        except sbk.CloudError as err:
            if err.needs_confirmation:
                start_verification(get_cloud().normalize_email(email), "verify")
                st.rerun()
            st.error(err.message)
            return
        log_in(session)
        st.rerun()


def auth_sign_up() -> None:
    with st.form("signup_form"):
        name = st.text_input("Full name", max_chars=120, key="su_name")
        email = st.text_input("Email address", placeholder="you@school.edu", max_chars=254, key="su_email")
        role = st.selectbox("Account type", ["faculty", "student", "admin"], format_func=lambda r: ROLE_LABELS[r], key="su_role")
        roll = st.text_input("Roll / candidate ID (students)", max_chars=40, key="su_roll")
        institution = st.text_input("Institution", value=sbk.DEFAULT_INSTITUTION, max_chars=120, key="su_inst")
        password = st.text_input("Password (8+ characters, a letter and a number)", type="password", max_chars=128, key="su_pw")
        confirm = st.text_input("Confirm password", type="password", max_chars=128, key="su_pw2")
        submitted = st.form_submit_button("Create Account", type="primary")
    if submitted:
        if password != confirm:
            st.error("The two passwords do not match.")
            return
        try:
            result = get_cloud().sign_up(name, email, password, role=role, institution=institution, roll_no=roll)
        except sbk.CloudError as err:
            st.error(err.message)
            return
        if result["session"]:  # confirmation switched off in Supabase
            log_in(result["session"])
            st.rerun()
        start_verification(result["email"], "verify")
        st.rerun()


def auth_verify() -> None:
    email = st.session_state["pending_email"]
    st.subheader("Confirm your email address")
    st.info(
        f"Welcome to Apex Grade Studio! We've sent a confirmation link to {md(email)}. Open the link in that email "
        "to finish creating your account. The link works once and expires after one hour. "
        "Check your spam folder if it does not arrive."
    )
    left = cooldown_left()
    resend_col, back_col = st.columns(2)
    if resend_col.button(f"Send a new link{f' ({left}s)' if left else ''}", disabled=left > 0, key="verify_resend"):
        try:
            get_cloud().resend_signup(email)
        except sbk.CloudError as err:
            st.error(err.message)
        else:
            start_cooldown()
            flash("success", "A new confirmation link was sent. The previous link no longer works.")
            st.rerun()
    if back_col.button("Back to sign in", key="verify_back"):
        st.session_state.update(auth_step="main", pending_email="")
        st.rerun()


def auth_forgot() -> None:
    st.caption("Enter the email address of your account. The next message is the same whether or not the address has an account.")
    with st.form("forgot_form"):
        email = st.text_input("Email address", placeholder="you@school.edu", max_chars=254, key="forgot_email")
        submitted = st.form_submit_button("Send reset link", type="primary")
    if submitted:
        try:
            get_cloud().request_reset(email)
        except sbk.CloudError as err:
            st.error(err.message)
            return
        start_verification(get_cloud().normalize_email(email), "reset_sent")
        st.rerun()


def auth_reset_sent() -> None:
    email = st.session_state["pending_email"]
    st.subheader("Reset your password")
    st.info(
        f"{sbk.GENERIC_RESET_MESSAGE} The link works once and expires after one hour. "
        f"Check the inbox for {md(email)} and your spam folder."
    )
    left = cooldown_left()
    resend_col, back_col = st.columns(2)
    if resend_col.button(f"Send a new link{f' ({left}s)' if left else ''}", disabled=left > 0, key="reset_resend"):
        try:
            get_cloud().request_reset(email)
        except sbk.CloudError as err:
            st.error(err.message)
        else:
            start_cooldown()
            flash("success", "A new reset link was sent. The previous link no longer works.")
            st.rerun()
    if back_col.button("Back to sign in", key="reset_back"):
        st.session_state.update(auth_step="main", pending_email="", recovery_session=None)
        st.rerun()


def auth_reset_new() -> None:
    st.subheader("Choose a new password")
    session = st.session_state["recovery_session"]
    if not session:
        st.session_state.update(auth_step="main")
        st.rerun()
    with st.form("reset_new_form"):
        password = st.text_input("New password", type="password", max_chars=128, key="rn_pw")
        confirm = st.text_input("Confirm new password", type="password", max_chars=128, key="rn_pw2")
        submitted = st.form_submit_button("Update password", type="primary")
    if submitted:
        if password != confirm:
            st.error("The two passwords do not match.")
            return
        try:
            get_cloud().update_password(session, password)
        except sbk.CloudError as err:
            st.error(err.message)
            return
        get_cloud().sign_out(session)  # the reset session ends; the user signs in with the new password
        st.session_state.update(auth_step="main", pending_email="", recovery_session=None)
        flash("success", "Your password has been successfully updated. You can now sign in using your new password.")
        st.rerun()
    if st.button("Back to sign in", key="reset_new_back"):
        get_cloud().sign_out(session)
        st.session_state.update(auth_step="main", pending_email="", recovery_session=None)
        st.rerun()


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
            "Subject": pd.Series([s["name"] for s in subjects], dtype="object"),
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
    add_task(title, sub["name"], "high", due)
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
        name = c1.text_input("Name", max_chars=120, key="add_name")
        roll = c2.text_input("Roll / ID", max_chars=40, key="add_roll")
        cls = c3.text_input("Class", value="General", max_chars=60, key="add_class")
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

def add_task(title: str, subject: str, priority: str, due: str) -> None:
    clean = re.sub(r"[\x00-\x1f\x7f]", " ", str(title or "")).strip()
    if not clean:
        raise ValueError("Task title is required.")
    if priority not in ("high", "medium", "low"):
        raise ValueError("Choose a priority.")
    if len(st.session_state["tasks"]) >= ab.MAX_TASKS_PER_USER:
        raise ValueError(f"You can keep up to {ab.MAX_TASKS_PER_USER} tasks.")
    st.session_state["tasks"].append({
        "id": f"tsk_{secrets.token_hex(6)}",
        "title": clean[:200],
        "subject": (subject or "General Academic").strip()[:80],
        "priority": priority,
        "due_date": due or "",
        "completed": False,
        "created_at": datetime.now().isoformat(timespec="seconds"),
    })
    persist()


def toggle_task(task_id: str) -> None:
    for task in st.session_state["tasks"]:
        if task["id"] == task_id:
            task["completed"] = not task["completed"]
            break
    persist()


def delete_task(task_id: str) -> None:
    st.session_state["tasks"] = [t for t in st.session_state["tasks"] if t["id"] != task_id]
    persist()


def page_tasks() -> None:
    st.header("✅ Study Tasks & Goals")
    tasks = st.session_state["tasks"]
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
        title = st.text_input("New task", placeholder="e.g. Redo chapter 4 problem set", max_chars=200, key="new_task_title")
        c1, c2, c3 = st.columns(3)
        subject = c1.selectbox("Subject", subject_options)
        priority = c2.selectbox("Priority", ["high", "medium", "low"], index=1, format_func=str.capitalize)
        due = c3.date_input("Due date (optional)", value=None)
        if st.form_submit_button("Add task", type="primary"):
            try:
                add_task(title, subject, priority, due.isoformat() if due else "")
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
# Admin: institution settings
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


def account_panel() -> None:
    session = st.session_state["session"]
    with st.expander("Account"):
        st.caption(f"Signed in as {md(session['user']['email'])}")
        with st.form("change_password_form", clear_on_submit=True):
            st.markdown("**Change password**")
            current = st.text_input("Current password", type="password", max_chars=1024, key="cp_current")
            new = st.text_input("New password", type="password", max_chars=128, key="cp_new")
            confirm = st.text_input("Confirm new password", type="password", max_chars=128, key="cp_confirm")
            if st.form_submit_button("Change password"):
                if new != confirm:
                    st.error("The two passwords do not match.")
                else:
                    try:
                        get_cloud().change_password(session, current, new)
                        st.success("Your password has been changed.")
                    except sbk.CloudError as err:
                        st.error(err.message)
        with st.form("delete_account_form"):
            st.markdown("**Delete this account**  \nRemoves the sign-in and this workspace for good.")
            password = st.text_input("Password to confirm", type="password", max_chars=1024, key="dl_pw")
            sure = st.checkbox("I understand this cannot be undone", key="dl_sure")
            if st.form_submit_button("Delete account"):
                if not sure:
                    st.error("Tick the box to confirm.")
                else:
                    try:
                        get_cloud().delete_account(session, password)
                    except sbk.CloudError as err:
                        st.error(err.message)
                    else:
                        clear_state()
                        init_state()
                        flash("success", "Your account and its workspace were deleted.")
                        st.rerun()


def sidebar(user: Dict[str, Any]) -> str:
    pages = pages_for(user)
    with st.sidebar:
        st.markdown(f"### 🎓 Apex Grade Studio\n**{md(user['name'] or user['email'])}**  \n{md(ROLE_LABELS.get(user['role'], user['role']))} · {md(user['institution'])}")
        if st.session_state["nav"] not in pages:
            st.session_state["nav"] = pages[0]
        page = st.radio("Navigate", pages, key="nav", label_visibility="collapsed")
        if st.session_state.get("saved_at"):
            st.caption(f"✓ Auto-saved at {st.session_state['saved_at']}")
        st.button("Sign out", on_click=sign_out)
        account_panel()
    return page


def main() -> None:
    init_state()
    handle_link_landing()  # a link from an e-mail signs the account in (or opens the new-password step) first
    ensure_session()
    if not st.session_state["user"]:
        auth_screen()
        return
    page = sidebar(current_user())
    show_flash()
    handlers = {PAGE_STUDIO: page_studio, PAGE_GRADEBOOK: page_gradebook, PAGE_CARD: page_card, PAGE_TASKS: page_tasks, PAGE_SETTINGS: page_settings}
    if page not in pages_for(current_user()):  # never render a page this role may not see
        page = pages_for(current_user())[0]
    handlers[page]()


if __name__ == "__main__":  # Streamlit and AppTest run the script as __main__; tests can import the helpers
    main()
