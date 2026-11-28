# 🎓 Apex Grade Studio & Official Report Card Suite

Academic grading, classroom gradebook and report-card generation for teachers, schools and students, in three editions that share the same grading rules:

| Edition | What it is | Needs |
|---|---|---|
| **Web app** (`index.html` + `js/`) | Zero-install single-page app. Everything runs in the browser and is stored in `localStorage`. | A browser |
| **Streamlit edition** (`streamlit_app.py` + `app_backend.py`) | Multi-user server app with a real database, e-mail verification, server-enforced roles and per-account private workspaces. | Python 3.10+, `pip install -r requirements.txt` |
| **CLI** (`grade_generator.py`) | Terminal report card + cohort summary. | Python 3 only |

It includes the **Challenge feature**: automated diagnostics that identify a student's **strongest** and **weakest** subjects, their deviation from the personal mean, the points needed to reach the next grade, and a 30-minute-a-day recovery plan that can be turned into a study task in one click.

---

## 🌟 Features

### Gradebook & analytics
- **Classroom roster** with class average, median, pass rate, distinctions, grade-distribution histogram, ranks (🥇🥈🥉) and percentiles.
- **Four grading scales:** Standard 7-tier (`A+`…`F`), US 4.0 GPA (`A`…`F` with `+/-`), CBSE 10-point CGPA (`A1`…`E`) and UK Honours (`1st`, `2:1`, `2:2`, `3rd`, `Fail`). Configurable passing threshold.
- **Credit weighting:** the overall percentage is total obtained ÷ total maximum; credits weight the **GPA** (`Σ GPA × credits ÷ Σ credits`).
- **Challenge diagnostics:** strongest / weakest subject (ties and uniform scores handled), deviation vs. mean, next-grade deficit, one-click *Convert to Study Action Task*.
- **Study tasks planner** per account with priorities, due dates, overdue flags, filters and search.

### Report cards
- Three printable templates: 🏛️ **Ivy Prestige**, 🏢 **Modern Executive**, 🔬 **STEM Apex**; single-card and batch printing with page breaks.
- Attendance, teacher remarks (three tones), signature lines and a **verification code** (e.g. `REP-2026-2026CS10-3FA9C1`) with a deterministic **QR-style stamp**.
  > The stamp is a visual hash stamp, **not** an ISO 18004 QR code: phone scanners cannot decode it. The printed verification code is the actual reference.

### Data portability
- CSV export / import (quoted names, `92/100` or `92` scores, blank cell = not enrolled, invalid cells reported instead of silently becoming 0, spreadsheet formula-injection guard) and JSON backup / restore (Streamlit edition validates and sanitises restored files).

### Accounts
- Demo logins (password `Password123!`): 👨‍🏫 `teacher@apex.edu` · 🎓 `student@apex.edu` · 🏛️ `admin@apex.edu`.
- Sign-up with a 6-digit e-mail OTP, forgot-password reset, per-account data isolation.

| | Web app | Streamlit edition |
|---|---|---|
| Storage | Browser `localStorage` | SQLite (`APEX_DB_PATH`) |
| Password hashing | Salted SHA-256 (client side) | Salted PBKDF2-HMAC-SHA256, 100k rounds |
| OTP | Crypto-random, purpose-bound, single use, 5 attempts | Same, plus 15-minute expiry and revocation of older codes |
| Login lockout | – | 5 wrong passwords → 5-minute lock |
| Roles | Cosmetic (badge + default tab) | **Enforced**: students cannot open the gradebook or settings; only admins see Institution Settings; only `APEX_SUPERADMINS` see the e-mail gateway |
| E-mail | Demo inbox, EmailJS or Resend from the browser | Demo inbox, Resend or EmailJS from the server |

> ⚠️ The web app's authentication is a **demo**: everything lives in the visitor's own browser, so it is not a security boundary. Use the Streamlit edition for anything multi-user.

---

## 🚀 Quick start

### Web app
```powershell
start index.html        # or: npm start  ->  http://localhost:3000
```

### Streamlit edition
```powershell
python -m venv .venv
.venv\Scripts\activate            # source .venv/bin/activate on macOS/Linux
pip install -r requirements.txt
streamlit run streamlit_app.py    # or: npm run streamlit
```
Sign in with one of the demo accounts or create an account. With no e-mail provider configured the app is in **demo mode**: verification codes appear in an in-app *Delivery Center* instead of a real inbox.

### CLI
```powershell
python grade_generator.py          # interactive
python grade_generator.py --demo   # classroom cohort demo
```

### Tests
```powershell
npm test            # web app (15 suites) + CLI — no Python packages needed
npm run test:app    # Streamlit edition: backend, JS/Python parity, headless UI (needs requirements.txt)
npm run test:all    # everything
```
`test_app_backend.py` runs the same students through `js/calculator.js` (via `node`) and the Python engine and fails if the scales, percentages, GPA, status or remarks ever drift apart.

---

## ☁️ Deploying the Streamlit edition

1. Push the repo, then create an app on [Streamlit Community Cloud](https://share.streamlit.io) with **main file** `streamlit_app.py`.
2. Add secrets (see [.streamlit/secrets.example.toml](.streamlit/secrets.example.toml)); they are also exposed as environment variables.

| Setting | Purpose |
|---|---|
| `APEX_REQUIRE_REAL_EMAIL=1` | **Set this on any public deployment.** Without a configured provider the demo inbox shows OTP codes on screen, which proves nothing about e-mail ownership (anyone could reset anyone's password). With the switch, sign-up and reset need a provider and codes are never displayed or stored. |
| `RESEND_API_KEY`, `RESEND_FROM_EMAIL` | Real e-mail through [Resend](https://resend.com). Codes sent this way are not retained in the database. |
| `EMAILJS_SERVICE_ID`, `EMAILJS_TEMPLATE_ID`, `EMAILJS_PUBLIC_KEY` | Real e-mail through EmailJS. |
| `APEX_DISABLE_DEMO_ACCOUNTS=1` | Remove the three demo logins (their password is public). |
| `APEX_SUPERADMINS=you@example.com` | Comma-separated accounts allowed to edit the server-wide e-mail gateway page. |
| `APEX_DB_PATH` | SQLite file location. Streamlit Cloud's default (temp dir) is wiped on redeploy; point it at a persistent volume or use another host if data must survive. |

---

## 📁 Directory structure

```
├── index.html                  # Web app shell
├── css/style.css               # Web app styles (3 templates, dark mode, print)
├── js/
│   ├── auth.js                 # Accounts, OTP (purpose-bound, single-use, attempt-limited)
│   ├── emailService.js         # Demo inbox / EmailJS / Resend dispatch (HTML-escaped templates)
│   ├── calculator.js           # Grading scales, GPA, Challenge diagnostics, cohort analytics
│   ├── validator.js            # Input validation + RFC-4180 CSV parser
│   ├── storage.js              # Per-account sandboxes, tasks, CSV export
│   ├── qrcode.js               # Deterministic QR-style verification stamp
│   └── app.js                  # UI controller
├── streamlit_app.py            # Streamlit UI (auth, studio, gradebook, report cards, tasks, settings)
├── app_backend.py              # Streamlit engine: SQLite store, auth, e-mail, grading, CSV, HTML cards
├── grade_generator.py          # CLI
├── .streamlit/                 # Theme/config + secrets.example.toml
├── test_grade_calculator.js    # Web app tests (15 suites)
├── test_grade_generator.py     # CLI tests
├── test_app_backend.py         # Engine tests incl. JS parity
├── test_streamlit_app.py       # Headless Streamlit UI tests
├── requirements.txt            # Streamlit edition dependencies
└── LEARNING_GUIDE.md           # Educational walkthrough
```

## Known limitations
- The QR-style stamp is decorative (see above); there is no verification server.
- The Streamlit edition has no digital-signature pad; report cards carry printed signature lines.
- Demo-mode e-mail (managed inbox) is for evaluation only; see `APEX_REQUIRE_REAL_EMAIL`.
- Attendance defaults in the web app's report cards to 95/100 when none was entered; the Streamlit edition shows "N/A" instead of inventing one.
