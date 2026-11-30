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
- Sign-up with a 6-digit e-mail OTP, forgot-password reset, "send a new code", per-account data isolation. **Out of the box nothing is emailed** (demo mode); see *Getting real verification emails* below.

| | Web app | Streamlit edition |
|---|---|---|
| Storage | Browser `localStorage` | SQLite (`APEX_DB_PATH`) |
| Password hashing | Salted PBKDF2-HMAC-SHA256, 100k rounds (older SHA-256 records upgrade on next sign-in) | Salted PBKDF2-HMAC-SHA256, 100k rounds |
| Password policy | 8-128 characters with mixed case, a digit or a symbol | Same |
| One-time codes | Crypto-random, purpose-bound, single use, 5 attempts, 30 s between sends | Same, plus 15-minute expiry, revocation of older codes and at most 6 per address per hour |
| Login lockout | 5 wrong passwords → 5-minute lock | 5 wrong passwords → 5-minute lock |
| Sessions | "Remember this device" = 30 days, otherwise this tab for 12 h; re-checked against the account on every load | "Keep me signed in" survives a refresh (token in the URL, stored hashed server-side; ends after 12 h idle / 7 days, on sign-out and on password reset) |
| Not signed in | You are a **guest** (the sign-in dialog opens; closing it browses as a guest) | Sign-in required |
| Who has an account | Messages may say (the data is in your own browser anyway) | Never revealed: same wording for unknown and known addresses on sign-in, reset and resend |
| Look-alike addresses | Each address has its own workspace (`john.doe@` and `john_doe@` no longer share data) | Per-address rows |
| Roles | Cosmetic (badge + default tab) | **Enforced**: students cannot open the gradebook or settings; only admins see Institution Settings; only `APEX_SUPERADMINS` accounts **that proved their mailbox with a code that really arrived by e-mail** see the e-mail gateway |
| E-mail | Demo mode or **EmailJS** (the only provider a browser can call) | Demo mode, **SMTP**, Resend or EmailJS (sent from the server) |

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
npm test            # web app (18 suites) + CLI — no extra packages needed
npm install         # once: installs jsdom for the DOM-level web test
npm run test:ui     # the real index.html in a DOM: sign-up -> code screen -> paste -> verify, in demo / emailed / failed modes
npm run test:app    # Streamlit edition: backend, real SMTP server, JS/Python parity, headless UI (needs requirements.txt)
npm run test:all    # everything
```
`test_app_backend.py` runs the same students through `js/calculator.js` (via `node`) and the Python engine and fails if the scales, percentages, GPA, status or remarks ever drift apart.

---

## 📧 Getting real verification emails

**Why you were not receiving codes:** a freshly started app has no email provider, so it runs in *demo mode*: no email is sent and the code is shown in the app instead. (Older builds also never sent anything for *account creation*, and claimed an email had been dispatched even when it had not.) Every screen now says plainly whether an email really went out, and shows the provider's own error if it did not.

### Web app: EmailJS (free, about 5 minutes)
1. Create an account at [emailjs.com](https://www.emailjs.com) → **Email Services → Add service** (Gmail, Outlook, ...). Copy the **Service ID**.
2. **Email Templates → Create**. Set the template's **To Email** field to `{{to_email}}` and put `{{verification_code}}` in the body (`{{message}}` holds a ready-made sentence; `{{email}}`, `{{passcode}}`, `{{name}}` and `{{subject}}` are also provided). Copy the **Template ID**.
3. **Account → General**: copy the **Public Key**.
4. In the app open the 📨 inbox → **Gateway Settings**, choose *EmailJS*, paste the three values, press **Send a test email** and read the result, then **Save**.

Serve the app with `npm start` (http://localhost:3000) or open the file directly; both work. Free EmailJS plans have a monthly send limit.

### Streamlit edition: SMTP (works with a normal Gmail / Outlook account)
Add these secrets (Streamlit Cloud: *App settings → Secrets*; locally `.streamlit/secrets.toml`):
```toml
SMTP_HOST = "smtp.gmail.com"
SMTP_PORT = "587"                 # 465 + SMTP_SECURITY = "ssl" also works
SMTP_USER = "you@gmail.com"
SMTP_PASSWORD = "abcd efgh ijkl mnop"   # a Gmail *App Password*, not your normal password
SMTP_FROM = "Apex Academy <you@gmail.com>"
```
Gmail needs 2-Step Verification on, then an App Password from <https://myaccount.google.com/apppasswords>. Outlook / Office 365: `smtp.office365.com`, 587. Yahoo: `smtp.mail.yahoo.com`, 465 + `ssl`.
Set `APEX_SUPERADMINS=you@example.com` to get the **Email Gateway** page, which has a **Send test email** button. Resend works too, but only delivers to your own address until you verify a domain at resend.com/domains; EmailJS needs *Allow EmailJS API for non-browser applications* switched on in its security settings.

---

## ☁️ Deploying the Streamlit edition

1. Push the repo, then create an app on [Streamlit Community Cloud](https://share.streamlit.io) with **main file** `streamlit_app.py`.
2. Add secrets (see [.streamlit/secrets.example.toml](.streamlit/secrets.example.toml)); they are also exposed as environment variables.

| Setting | Purpose |
|---|---|
| `APEX_REQUIRE_REAL_EMAIL=1` | **Set this on any public deployment.** Without a configured provider the demo inbox shows OTP codes on screen, which proves nothing about e-mail ownership (anyone could reset anyone's password). With the switch, sign-up and reset need a provider and codes are never displayed or stored. |
| `SMTP_HOST`, `SMTP_PORT`, `SMTP_USER`, `SMTP_PASSWORD`, `SMTP_FROM`, `SMTP_SECURITY` | Real e-mail through any SMTP server (recommended; see above). `SMTP_SECURITY` is `starttls`, `ssl` or `none`; unset = chosen from the port. Codes sent this way are not retained in the database. |
| `RESEND_API_KEY`, `RESEND_FROM_EMAIL` | Real e-mail through [Resend](https://resend.com) (needs a verified sending domain to reach other people). |
| `EMAILJS_SERVICE_ID`, `EMAILJS_TEMPLATE_ID`, `EMAILJS_PUBLIC_KEY` | Real e-mail through EmailJS. |
| `APEX_DISABLE_DEMO_ACCOUNTS=1` | Remove the three demo logins (their password is public). |
| `APEX_SUPERADMINS=you@example.com` | Comma-separated accounts allowed to edit the server-wide e-mail gateway page. They must also have verified their address with a code that was really e-mailed (so configure a provider first, via secrets), otherwise anyone could register that address in demo mode and take over. |
| `APEX_DB_PATH` | SQLite file location. Streamlit Cloud's default (temp dir) is wiped on redeploy; point it at a persistent volume or use another host if data must survive. |

---

## 📁 Directory structure

```
├── index.html                  # Web app shell
├── css/style.css               # Web app styles (3 templates, dark mode, print)
├── js/
│   ├── auth.js                 # Accounts, OTP (purpose-bound, single-use, attempt-limited)
│   ├── emailService.js         # Demo mode / EmailJS dispatch with honest live|demo|failed results
│   ├── calculator.js           # Grading scales, GPA, Challenge diagnostics, cohort analytics
│   ├── validator.js            # Input validation + RFC-4180 CSV parser
│   ├── storage.js              # Per-account sandboxes, tasks, CSV export
│   ├── qrcode.js               # Deterministic QR-style verification stamp
│   └── app.js                  # UI controller
├── streamlit_app.py            # Streamlit UI (auth, studio, gradebook, report cards, tasks, settings)
├── app_backend.py              # Streamlit engine: SQLite store, auth, e-mail, grading, CSV, HTML cards
├── grade_generator.py          # CLI
├── .streamlit/                 # Theme/config + secrets.example.toml
├── test_grade_calculator.js    # Web app tests (18 suites)
├── test_grade_generator.py     # CLI tests
├── test_app_backend.py         # Engine tests incl. JS parity
├── test_streamlit_app.py       # Headless Streamlit UI tests
├── test_web_ui.js              # Web app UI test in a DOM (jsdom)
├── fake_smtp.py                # In-process SMTP server used by the tests
├── requirements.txt            # Streamlit edition dependencies
└── LEARNING_GUIDE.md           # Educational walkthrough
```

## Known limitations
- The QR-style stamp is decorative (see above); there is no verification server.
- The Streamlit edition has no digital-signature pad; report cards carry printed signature lines.
- Demo mode sends no e-mail at all and shows codes on screen; it is for evaluation only (see `APEX_REQUIRE_REAL_EMAIL`).
- In the web app a browser cannot reach Resend, SendGrid etc. (they send no CORS headers); use EmailJS there, or the Streamlit edition for server-side providers.
- The Streamlit sign-in token lives in the page URL (that is what lets a refresh keep you signed in). Do not share or paste the address bar of a signed-in tab; untick *Keep me signed in* on shared computers, and use **Sign out**, which revokes the token.
- Both apps lock an account for 5 minutes after 5 wrong passwords, so someone who knows your address can briefly lock you out (the price of stopping guessing).
- Attendance defaults in the web app's report cards to 95/100 when none was entered; the Streamlit edition shows "N/A" instead of inventing one.
