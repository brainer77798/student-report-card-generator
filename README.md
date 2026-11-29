# 🎓 Apex Grade Studio — Student Grade & Report Card Generator

A browser-based gradebook and report-card generator for teachers, plus a Python command-line companion. Create an account, add your students and subjects, enter marks, and print verifiable report cards. There is no backend and no external service: everything runs in your browser and your data stays on your computer.

---

## 🚀 Quick Start

### 1. Run the web app

```bash
npm start
# → http://localhost:3000
```

If port 3000 is taken, pick another one: `PORT=3917 npm start`.
(You can also open `index.html` directly from disk, but a local server is the most reliable way to run it. Password hashing uses the browser's WebCrypto, which needs a *secure context* (`https://` or `http://localhost`); wherever it isn't available the app falls back to a built-in hasher with fewer iterations, and accounts still work. Accounts created in one origin — e.g. `localhost:3000` vs. a `file://` copy — are separate, because browsers keep storage per origin.)

### 2. First use

1. Open the app → **Create account** (name, email, optional school, password of 8+ characters with a letter and a number).
2. **Write down the recovery code** shown once after sign-up. It is the only way to reset a forgotten password (see *Accounts & security* below).
3. You start with a **blank gradebook** containing one empty student. Fill in the student, add subjects (name, marks obtained, maximum marks, optional credit hours), and watch the dashboard and report card update live.
4. Prefer to explore first? **Settings → Reset to Sample Class** loads a demo class; **Start Blank Gradebook** wipes it back to empty.

### 3. Python CLI companion

```bash
python3 grade_generator.py          # interactive: enter one student's subjects
python3 grade_generator.py --demo   # classroom cohort demo
# or through npm (finds python3 / python / py automatically):
npm run cli
npm run cli:demo
```

### 4. Tests

```bash
npm test   # 19 JavaScript test suites + 24 Python unit tests
```

---

## ✨ Features

### Accounts
- **Create account / Sign in / Sign out**, "Remember me" (30 days; otherwise the session ends with the tab / 12 h).
- **Forgot password** via the one-time **recovery code** shown at sign-up (a fresh code is issued after every reset).
- **Account menu:** change password, delete account (asks for your password and deletes that account's gradebook too).
- **Separate data per account** — each account has its own gradebook; accounts on the same browser never see each other's students.
- **Brute-force throttling:** 5 wrong attempts lock that email for 30 s, doubling up to 15 min.
- A gradebook saved by an older version of this app (before accounts existed) is adopted by the first account you create.

### Gradebook & analytics
- Roster of students with live **class average, median, pass rate, top performers, grade histogram, rank and percentile** (tied marks share a rank: 1, 2, 2, 4).
- Subjects per student: name, marks obtained, maximum marks, credit hours. Subject lists, presets and marks are validated as you type (no negative marks, marks ≤ max, no duplicate subjects, credits 0.1–20).
- **Challenge feature:** strongest / weakest subject diagnostics with the gap to the next grade, deviation from the student's mean, and a short improvement plan.

### Grading
- Four built-in scales: **Standard (A+–F)**, **US 4.0 GPA**, **CBSE 10-point**, **UK honours**; configurable pass mark (30–60 %).
- **Credit weights ON/OFF:** ON → credit-weighted GPA; OFF → every subject counts equally.
- GPA / percentages use half-up rounding (2.675 → 2.68).
- Comment tone: *Balanced*, *Encouraging* or *Rigorous* (each has its own wording for every performance band).
- Attendance is optional and is shown as "not recorded" if you leave it empty.

### Report cards
- Three templates: **Ivy Prestige**, **Modern Executive**, **STEM Apex**.
- **Verification code + QR code.** Every card carries a code like `REP-3F9A-01C7-B2E4`, a SHA-256-based fingerprint of the student's roll number, name, grading scale and every subject's marks (change one mark and the code changes). The QR is a real, standards-compliant QR code (checked with the macOS Core Image QR reader) encoding `VERIFY|<code>|<roll>|<percentage>%`.
- **Signature pad** for teacher and principal (drawn with mouse, pen or touch, saved with the class).
- **Print / save as PDF** for one card, and **Batch print** for the whole class (one card per page).

### Data portability
- Debounced **auto-save** to the browser (with a visible saved / failed indicator).
- **CSV export / import** (quotes, commas inside names, `;` or tab delimiters, `95/100` marks, blank cell = student doesn't take that subject; a bad file is rejected as a whole with row-by-row error messages). Exported CSVs neutralise spreadsheet formulas (`=`, `+`, `-`, `@`).
- **JSON backup / restore** of the entire class.

---

## 🔐 Accounts & security — what this is and isn't

This is a **static, client-side app**: there is no server. Accounts live in your browser's `localStorage`, so:

- Passwords are never stored — only a **salted PBKDF2-HMAC-SHA256** hash (210,000 iterations via WebCrypto; 20,000 with the pure-JS fallback) plus a hashed recovery code. Comparison is constant-time and sign-in errors are generic ("Incorrect email or password.").
- The sign-in screen is a **convenience login for a shared computer, not a security boundary.** Anyone who can open this browser profile's developer tools can read or delete the stored data (including students' marks, which are *not* encrypted). Do not rely on it to protect sensitive records — use your operating-system account / disk encryption for that.
- Accounts do **not** sync between browsers or computers. Use **JSON backup** to move a gradebook, and **clearing site data deletes the accounts and gradebooks**.
- If you lose both your password and your recovery code there is no way to recover the account (there is no server to ask). Back up your class JSON regularly.
- The verification code proves a printed card matches the data that generated it only to someone who can re-enter that data; it is a tamper-*evident* stamp, not a digital signature.

---

## 📁 Directory structure

```
Student Grade Report Generator/
├── index.html                  # The web app: sign-in, Studio, Gradebook, Report Card, Guide
├── css/style.css               # Styles (3 card templates, dark mode, print, auth screens)
├── js/
│   ├── sha256.js               # SHA-256 / HMAC / PBKDF2 (pure JS; used for verification codes & fallback hashing)
│   ├── qrcode.js               # QR Code encoder (byte mode, versions 1–40, ECC L/M/Q/H) → SVG
│   ├── calculator.js           # Grading scales, GPA, ranking, cohort analytics, remarks, verification code
│   ├── validator.js            # Field validation, e-mail/password rules, CSV parser
│   ├── storage.js              # Per-account persistence, data repair, JSON/CSV import-export
│   ├── auth.js                 # AuthManager: accounts, sessions, lockout, recovery codes
│   ├── auth-ui.js              # Sign-in / sign-up / forgot-password screens and account menu
│   └── app.js                  # Application controller (studio, roster, report card, print, signatures)
├── server.js                   # Tiny dependency-free static server for `npm start`
├── scripts/run-python.js       # Finds python3 / python / py for the npm scripts
├── grade_generator.py          # Python CLI companion (ASCII report cards, cohort summary)
├── test_grade_calculator.js    # JavaScript tests (19 suites)
├── test_grade_generator.py     # Python unit tests (24 tests)
├── package.json                # npm scripts: start, test, cli, cli:demo
├── LEARNING_GUIDE.md           # Educational walkthrough of the design
└── README.md                   # This file
```

Requirements: a modern browser, Node.js 16+ (for `npm start` / tests), Python 3.8+ (only for the CLI and Python tests). No packages to install.
