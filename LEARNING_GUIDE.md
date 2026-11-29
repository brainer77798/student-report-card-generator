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
   - Dynamic anti-tamper QR Code verification stamp.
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
- **Duplicate Course Protection:** The validator uses a set of lower-cased names to alert the teacher if "Physics" is entered twice in the same student record.
- **All-or-nothing CSV import:** a file with any bad row is rejected whole, with a row-by-row error list, so a half-imported roster can never slip in.
- **Repairing stored data:** `normalizeClassData()` clamps or replaces corrupt values (and unreadable saved data is copied to a `_corrupt_backup` key instead of being overwritten).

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

## 5. Security & Verification: Verification Codes, QR Codes and Accounts

### Verification code
Each report card carries a code such as `REP-3F9A-01C7-B2E4`. It is the first 12 hex digits of a **SHA-256** digest of the student's roll number, name, grading scale, overall percentage and every subject's name and marks (`computeVerificationCode()` in `js/calculator.js`; `js/sha256.js` is a from-scratch implementation checked against Node's `crypto` in the tests). The same record always produces the same code, and changing any mark or the identity changes it — so it is *tamper-evident*.

### QR code
`js/qrcode.js` is a complete QR encoder written without external libraries: byte-mode encoding, versions 1–40, error-correction levels L/M/Q/H using Reed–Solomon over GF(256), all 8 mask patterns scored with the standard penalty rules, and format/version information. The card's QR encodes `VERIFY|<code>|<roll>|<percentage>%`. The output was verified by decoding it with an independent QR reader.

### Accounts (and their honest limits)
`js/auth.js` implements sign-up, sign-in, password change, recovery-code reset and account deletion entirely in the browser: salted **PBKDF2-HMAC-SHA256** hashes (WebCrypto, 210,000 iterations), constant-time comparison, generic error messages (no account enumeration), throttling after repeated failures, and per-account gradebook keys. Because there is no server, this is a *convenience login*, not real access control — read the "Accounts & security" section of the README before storing anything sensitive. A good exercise: list what a real backend would add (server-side sessions, rate limiting that can't be bypassed by clearing storage, encrypted storage, e-mail-based recovery).
