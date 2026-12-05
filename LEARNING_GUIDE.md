# 📘 Learning Guide: Engineering a Production-Grade Grade & Report Card System

This guide explains how this application was elevated from an academic prompt into a real-world enterprise educational tool, mapping directly to the key learning objectives.

---

## 1. Writing Detailed Prompts for AI Coding Tools

To build an authentic real-world platform rather than a simple calculator, prompts must specify the operational context of real teachers and institutions:

### Key Prompt Engineering Principles:
1. **Context & Persona:** Specify who will use the application (e.g., "A high school registrar and STEM department head managing cohorts of students").
2. **Data Model Architecture:** Clearly outline relations (e.g., Class $\rightarrow$ Students $\rightarrow$ Subjects $\rightarrow$ Marks, Credits, Attendance).
3. **Real-World Constraints:** Mention requirements like LocalStorage caching, CSV import/export, printable PDF layouts, and security verification codes.
4. **Failure Modes & Edge Cases:** State explicitly how the system should handle single-subject ties, students who fail one subject vs. all subjects, and zero-credit courses.

```markdown
Prompt Pattern:
"Design a classroom gradebook where teachers can manage rosters of students.
1. Provide dual views: an individual student Studio for fine-grained mark entry and a Class Gradebook table.
2. In the Gradebook, calculate Class Average, Median, Pass Rate, and render a grade distribution histogram.
3. Support Weighted GPA calculations where each course has a credit value.
4. On the official report card, include authentic institutional elements:
   - Deterministic verification code (SHA-256 fingerprint) with a real, scannable QR code.
   - HTML5 digital signature pad for teacher and principal.
   - 3 switchable designer certificate templates (Ivy Prestige, Modern Executive, STEM Apex).
5. Support full CSV import and export so data can move into Excel or Google Sheets."
```

---

## 2. Validating Inputs and Handling Errors

Real-world applications cannot crash or corrupt data when users provide unexpected input:

### Real-World Defensive Patterns Implemented:
- **CSV Sanitization:** When importing a CSV, `parseCSVToRoster()` handles variations in delimiter, missing columns, and fractional mark formats like `95/100`.
- **Numerical Clamping:** Marks obtained cannot be negative or exceed the maximum allowed for that course.
- **Credit Hours Upper/Lower Bounds:** Credits must be positive values between $0.1$ and $20.0$.
- **Duplicate Course Protection:** The validator uses a hash map to alert the teacher if "Physics" is entered twice in the same student record.

---

## 3. Implementing Conditions, Loops, Functions, and Calculations

### A. Weighted Cumulative GPA
$$\text{Weighted GPA} = \frac{\sum_{i=1}^n (\text{GPA}_i \times \text{Credits}_i)}{\sum_{i=1}^n \text{Credits}_i}$$

```javascript
let totalPoints = 0;
let totalCredits = 0;
for (const sub of evaluatedSubjects) {
  totalPoints += sub.gpa * sub.credits;
  totalCredits += sub.credits;
}
const weightedGpa = totalCredits > 0 ? (totalPoints / totalCredits) : 0.0;
```

### B. Cohort Median Calculation
Calculating the median requires sorting the array of student scores and handling odd vs. even lengths:
```javascript
const percentages = studentReports.map(r => r.summary.overallPercentage).sort((a, b) => a - b);
const mid = Math.floor(percentages.length / 2);
const median = percentages.length % 2 !== 0
  ? percentages[mid]
  : parseFloat(((percentages[mid - 1] + percentages[mid]) / 2).toFixed(2));
```

---

## 4. Challenge Deep-Dive: Diagnostic Strongest & Weakest Analysis

Rather than just printing the max and min numbers, the real-world challenge implementation provides actionable educational diagnostics:

1. **Personal Mean Deviation ($\Delta$):**
   $$\Delta = \text{Subject } \% - \text{Student's Overall } \%$$
   Shows whether a subject is pulling the student's average up ($+\Delta$) or dragging it down ($-\Delta$).

2. **Next Tier Target Deficit:**
   Calculates how many additional percentage points the student needs to jump from their current grade (e.g. `C` at 65%) to the next tier (`B` at 70% $\rightarrow$ Deficit: $+5\%$).

3. **Tailored 30-Minute Recovery Plan:**
   Generates structured advice tailored to the weakest subject (e.g., deliberate practice, teacher office hours, revision of past test errors).

---

## 5. Verification Codes & the QR Code

A report card's verification code (`REP-XXXX-XXXX-XXXX`) is the first 12 hex digits of a SHA-256 hash of a canonical
text: roll number, name, grading scale and each subject's marks, with numbers written the same way everywhere
(`canonicalNumber`, 2 decimals, trailing zeros dropped). Because the text is identical in the JavaScript and Python
editions, the same record always gets the same code. Change one mark and the code changes.

The QR code encodes the verification payload with a real ISO/IEC 18004 encoder: byte mode, Reed-Solomon error
correction, the eight mask patterns with penalty scoring, and version / format information. `js/qrcode.js` and
`qr_encoder.py` are line-for-line twins; `test_app_backend.py` compares their output module by module, and the tests
decode the symbol back to its text. A checksum like this shows that a printed card matches its data; it is not a
signature.


## 6. Sending Confirmation and Reset Links by Email

There is no demo mode and no local account. Every account is a Supabase Auth account, and **Supabase sends the
e-mails** (sign-up confirmation and password recovery) through the project's e-mail settings: its SMTP server or a
custom SMTP provider such as Resend. Each e-mail carries a one-time link to the site, not a code. The app never sends
e-mail itself.

- **Web app and Streamlit edition:** the same project and the same templates (`SUPABASE_EMAIL_TEMPLATES.md`). The
  link carries a `token_hash` and a `type`; the app exchanges it with Supabase (`verifyOtp`) and clears it from the
  address bar.
- **Why the app cannot send mail itself:** a browser cannot call e-mail providers such as Resend (they send no CORS
  headers), and a secret key or SMTP password must never be in the page. Supabase keeps those on its side.

Setup is in `SUPABASE_SETUP.md`.

---

## 7. Multi-Tenant Account Sandboxing & Isolated Academic Tasks

A major vulnerability in naive web apps is shared global state where all accounts see each other's data. This project implements strict enterprise multi-tenancy:

### Multi-Tenant Architecture (`js/storage.js`):
- **User Sandbox Keys:** Normalized storage keys (`gradeapp_sandbox_usr_<id/email>`) ensure complete isolation.
- **Role-Aware Initialization:**
  - **Students:** Provisioned with their private student studio, enrolled subjects, and study tasks.
  - **Faculty:** Provisioned with their classroom gradebook roster, cohort statistics, and grading deadlines.
- **Academic Tasks & Action Goals Planner:**
  - Dedicated personal study planner integrated directly into their account sandbox.
  - 1-click diagnostic conversion: convert weakest subject challenge insights directly into targeted study tasks.
  - Zero cross-account leakage: User A's tasks and scores are mathematically inaccessible to User B.
