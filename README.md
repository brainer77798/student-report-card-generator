# Apex Grade Studio: Student Grade & Report Card Generator

Three editions that share one set of grading rules:

| Edition | Run it | Accounts | Data |
|---|---|---|---|
| **Web app** (`index.html`, `js/`) | `npm start`, then open http://localhost:3000 | **Cloud accounts** (Supabase Auth) and local accounts | the browser (`localStorage`) |
| **Streamlit edition** (`streamlit_app.py`, `app_backend.py`, `supabase_backend.py`) | `streamlit run streamlit_app.py` (or the hosted app) | the same Supabase accounts and e-mail codes as the web app | the Supabase project (one private row per account) |
| **Command-line tool** (`grade_generator.py`) | `python grade_generator.py` (or `--demo`) | none | prints to the terminal |

All three compute the same percentages, GPAs, grades, statuses, remarks, rankings and verification codes. The
automated tests compare the JavaScript and Python engines number by number.

## Quick start

```bash
npm install
npm start                 # web app at http://localhost:3000 (serves only the app files)
```

Demo accounts (local, in the browser only): `teacher@apex.edu`, `student@apex.edu`, `admin@apex.edu`, password
`Password123!`. They are for trying the app; they are not cloud accounts.

Streamlit edition and CLI (Python 3.10 or newer):

```bash
pip install -r requirements.txt
streamlit run streamlit_app.py
python grade_generator.py --demo
```

## Accounts

- **New accounts are cloud accounts** in Supabase Auth. Sign-up sends a six-digit code by e-mail (Supabase sends it
  through Resend). The account is signed in once the code is confirmed.
- **Password recovery** has three steps: enter your e-mail, enter the code, choose a new password. The answer is the same
  for every address, codes are one-time and expire, and the password changes only after the code is checked.
- **Change password** and **Delete account** ask for your current password again. Deletion runs in a Supabase Edge
  Function that acts only on the caller's own account.
- **Local accounts** from before cloud accounts keep working. Each can be upgraded to a cloud account; the gradebook is
  copied, checked, and the local record is kept as a backup.
- **Remember this device** keeps the session in `localStorage`. When it is off, the session ends with the browser tab.

Setup (Supabase project, e-mail templates, Resend SMTP, Edge Function): see **[SUPABASE_SETUP.md](SUPABASE_SETUP.md)**
and the templates in **[SUPABASE_EMAIL_TEMPLATES.md](SUPABASE_EMAIL_TEMPLATES.md)**. Until the project URL and publishable
key are set in `js/supabase-config.js`, the app says cloud accounts are not set up and local accounts still work.

## Grading rules

- **Scales:** Standard (A+ to F), US (4.0 GPA), CBSE (A1 to E2) and UK (1st to Fail), each with its GPA and tiers.
- **Subject percentage** = obtained / maximum x 100. Overall percentage = total obtained / total maximum (unweighted).
  The weighted GPA weights each subject by its credits.
- **Pass:** a subject passes at 40% or more. A report is *PASSED WITH DISTINCTION* at 75% overall with no failed
  subject; *COMPARTMENT / CONDITIONAL PASS* with one failed subject; *FAILED* otherwise.
- **Input checks:** marks cannot be negative or above the maximum, the maximum must be above 0, subject names must be
  unique in the CLI, and a blank mark means "not entered" (the report says so instead of inventing a number).
- **Rounding:** half up (2.675 becomes 2.68) in all three editions. Python's default rounding is not used.
- **Students with no subjects** are listed as *NO SUBJECTS*. They are left out of the class average, the pass rate and
  the ranking, and they are not counted as failures.
- **Ranking:** competition ranking (1, 2, 2, 4). Percentile = share of the graded class scoring at or below the student.
- **Strongest / weakest subject:** the Challenge diagnostics name the highest and lowest subjects, with the deficit
  to the next grade.

## Verification code and QR code

Each report card has a verification code, `REP-XXXX-XXXX-XXXX`: a SHA-256 fingerprint of the roll number, name,
grading scale and every subject's marks (the same canonical text in all three editions). Changing any mark, name or
roll number changes the code. The code is a **checksum**: it shows a printed card matches the data it was made from.
It is not a signature, and nothing checks it against a server.

The QR code on the card is a real QR code (ISO/IEC 18004, byte mode, error correction, all mask patterns), built by
`js/qrcode.js` in the web app and `qr_encoder.py` in the Streamlit edition. A phone camera can read it. The tests
compare both encoders module by module.

## Web app features

Studio (student details, subjects, marks, attendance left blank until entered), Class Gradebook (roster, CSV import and
export with duplicate-roll checks, JSON backup and restore), Analytics (cohort average, median, pass rate, grade
histogram in the scale's own order), study Tasks, report cards (three templates, QR code, drawn or pasted signatures
kept with the class), batch printing of all cards, and an e-mail "Delivery Center" for local demo codes.

## Tests

```bash
npm test          # grading engine (JS), cloud-account logic with a fake Supabase, CLI tests
npm run test:ui   # the real index.html in a DOM: sign-up, recovery, account actions, upgrade
npm run test:app  # Streamlit edition and backend: JS/Python parity, QR parity, UI tests (needs requirements.txt)
```

The cloud tests use `fake-supabase.js`, which follows Supabase Auth's rules (one-time codes, expiry, unconfirmed
sign-ins, recovery sessions, rate limits) and sends no e-mail. They prove the app's decisions, not your Supabase
project or your e-mail delivery; test those as described in SUPABASE_SETUP.md, step 8.

## Project layout

```
index.html, css/style.css          web app screens and styles
js/app.js                          web app controller (screens, studio, analytics, print)
js/account.js                      routes sign-in, sign-up, recovery and upgrades to local or cloud accounts
js/cloud-auth.js                   Supabase Auth: sign-up, codes, recovery, change password, delete account
js/supabase-config.js              public project URL and publishable key (fill this in)
js/vendor/supabase.umd.js          the Supabase JavaScript SDK v2, vendored (npm run vendor:supabase refreshes it)
js/auth.js                         local accounts (before cloud accounts; still used for existing users)
js/calculator.js                   grading engine (JS)  |  js/storage.js  per-account gradebooks
js/qrcode.js, js/sha256.js         QR encoder and SHA-256 (web)  |  js/validator.js, js/emailService.js
server.js                          static server that serves only index.html, css/ and js/
supabase/functions/delete-account/ Edge Function that deletes the caller's own account
streamlit_app.py                   Streamlit edition (UI)
app_backend.py                     grading engine, CSV and report-card rendering
supabase_backend.py                accounts and workspaces (Supabase Auth and the workspaces table)
supabase/schema.sql                the workspaces table with row-level security (run once)
qr_encoder.py                      QR encoder (Python twin of js/qrcode.js)
grade_generator.py                 command-line grading tool
fake-supabase.js                   in-memory Supabase Auth stand-in for the tests
test_*.py, test_*.js               test suites (see Tests above)
SUPABASE_SETUP.md                  account, e-mail and deployment setup
SUPABASE_EMAIL_TEMPLATES.md        the two e-mail templates to paste into Supabase
LEARNING_GUIDE.md                  how the code works, section by section
```

## Limits and honest notes

- The web app's gradebooks are **local to each browser**. Cloud accounts do not sync grades between devices.
- Roles (Faculty, Student, Administrator) are labels that shape the screens. They are not an access-control boundary.
- Local accounts keep a PBKDF2 hash in the browser. Cloud passwords are stored by Supabase, never in the app.
- The Streamlit edition signs people in with the same Supabase project, and its session ends when the browser tab is
  refreshed (no cookie is stored): sign in again. Accounts created in the old SQLite-based Streamlit edition were not
  migrated; they were kept in a temporary folder that Streamlit Cloud erases on restart.
- The Streamlit edition needs `supabase/schema.sql` run once in the Supabase SQL Editor before it can save anything.
- E-mail delivery is only as good as your Supabase and Resend setup. The automated tests never send e-mail.
- Licence: MIT (see `package.json`).
