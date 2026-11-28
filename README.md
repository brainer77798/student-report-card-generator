# 🎓 Apex Grade Studio & Official Report Card Suite (Pro Edition)

An enterprise-ready, real-world academic grading, classroom gradebook, and certification platform designed for teachers, schools, academies, and students. Features single-student studios, complete **classroom gradebooks**, cohort statistical analytics, multi-template printable report cards with **anti-tamper QR verification**, **HTML5 digital signature pads**, and **production authentication & security workflows**.

Includes the enhanced **Challenge Feature**: automated diagnostics that identify the student's **strongest** and **weakest** subjects with target grade deficits, personal mean deviations ($\Delta$), and structured 30-minute recovery plans.

---

## 🔐 Real-World Authentication & Security System

1. **Cryptographic Password Security:**
   - Client-side SHA-256 cryptographic hashing with unique per-user salts.
   - Live visual **Password Complexity Meter** (Weak, Fair, Good, Strong) evaluating uppercase, lowercase, numbers, and special symbols.

2. **Multi-Role Access Control (RBAC):**
   - **Faculty / Teacher:** Full access to Student Studio, Class Gradebook, CSV export/import, Batch Printing, and Report Card generation.
   - **Student / Candidate:** Direct view of their own verified report card and academic standing without roster-altering privileges.
   - **School Administrator:** Complete privileges including Institution & Grading configuration.

3. **6-Digit OTP Security & Email Verification:**
   - Account registration requires 6-digit numeric OTP verification before activation.
   - Authentic 6-digit input boxes with auto-advancing focus and expiration timeouts.

4. **Self-Service Forgot Password & Third-Party Email Service:**
   - Integrates official third-party email providers via **EmailJS REST API** and **Resend API**.
   - Zero-config **Managed Academic Gateway** with an interactive in-app **Live Delivery Center / Inbox Viewer** modal with unread badges, full HTML responsive email previews, and 1-click OTP auto-fill.
   - Cryptographically generated 6-digit reset codes with 15-minute expirations and instant password update.

5. **Multi-Tenant Account Data Sandboxing:**
   - Every account created operates in a completely isolated, private sandbox (`gradeapp_sandbox_usr_<id/email>`).
   - Zero cross-account data leakage: User A's tasks, subjects, scores, and class rosters are strictly isolated from User B.

6. **Instant One-Click Demo Access:**
   - 👨‍🏫 **Faculty:** `teacher@apex.edu` / `Password123!` (Prof. Marcus Holloway)
   - 🎓 **Student:** `student@apex.edu` / `Password123!` (Alexander Chen)
   - 🏛️ **Admin:** `admin@apex.edu` / `Password123!` (Dr. Evelyn Vance)

---

## 🌟 Real-World Academic & Enterprise Capabilities

### 1. Classroom Gradebook & Cohort Statistical Analytics
- **Batch Class Roster:** Manage entire cohorts (*Grade 11 - Advanced STEM*).
- **Statistical Dashboard:** Live computation of Class Average, Median, Pass Rate %, Top Performers, and Cohort Size.
- **Grade Distribution Histogram:** Visual bar distribution charting student counts across all grade bands (`A+` down to `F`).
- **Student Rankings & Percentiles:** Automated class rank calculation (🥇 1st, 🥈 2nd, 🥉 3rd) with percentiles.
- **Quick Switching:** Switch between students from any screen via the top-bar dropdown.

### 2. Multi-National & Custom Grading Scales
- **Standard 7-Tier Scale:** `A+` ($\ge 90\%$) down to `F` ($< 40\%$).
- **US Standard (4.0 GPA Scale):** `A` (4.0), `A-` (3.7), `B+` (3.3), `B` (3.0), etc.
- **CBSE / 10-Point CGPA Scale:** `A1` (10.0), `A2` (9.0), `B1` (8.0), etc.
- **UK Honours System:** First Class (`1st`), Upper Second (`2:1`), Lower Second (`2:2`), Third (`3rd`), and Fail.
- **Configurable Passing Threshold:** Adjustable cutoff (e.g. 35%, 40%, 50%) in Institution Settings.

### 3. Subject Weighting & Credit Hours
- Toggleable **Credit Hours / Weights** (`⚖️ Weights: ON/OFF`).
- Computes both unweighted percentages and **Weighted Cumulative GPAs**:
  $$\text{Weighted GPA} = \frac{\sum (\text{GPA}_i \times \text{Credits}_i)}{\sum \text{Credits}_i}$$

### 4. Professional Designer Report Card Templates
Choose between 3 distinct layouts:
1. 🏛️ **Ivy Prestige:** Classic navy and gold borders, Roman typography (`Cinzel`), traditional academic watermark.
2. 🏢 **Modern Executive:** Clean corporate minimalist layout with sharp borders, perfect for colleges and polytechnics.
3. 🔬 **STEM Apex:** High-tech indigo gradient design with rounded borders and visual badges.

### 5. Authentic Real-World Security & Document Features
- **Anti-Tamper Dynamic QR Code:** Every report card generates a real-time scannable QR verification stamp and security hash (e.g., `REP-2026-X892`).
- **HTML5 Digital Signature Pad:** Faculty and Principals can draw their digital signature directly on screen with mouse or touch.
- **Attendance & Conduct Matrix:** Tracks days present, total working days, and attendance percentages.
- **Teacher Remarks Generator:** Dynamic comment generator with selectable tone (*Balanced & Constructive*, *Encouraging & Inspiring*, or *Rigorous Academic*).
- **Print & PDF Perfection:** Single-page `@media print` layout and **Batch Print All Cards** mode with automated page breaks.

### 6. Academic Study Tasks & Sandboxed Action Goals
- **Personalized Study Planner:** Each student and teacher account manages private study objectives and deadlines in the new **Study Tasks & Goals** panel.
- **1-Click Challenge Diagnostic Conversion:** Click `⚡ Convert to Study Action Task` inside the Weakest Subject diagnostic card to automatically generate a targeted high-priority revision task for that subject.
- **Task KPI Metrics & Filters:** Real-time counters for Total, Pending, Completed, and High-Priority tasks with quick filtering and search.

### 7. Data Portability & Auto-Save
- **Local Persistence:** Instant background auto-save to `localStorage` with a live `✓ Auto-Saved` indicator.
- **CSV Import & Export:** One-click gradebook CSV export and seamless CSV roster import.
- **JSON Backup:** Full class database download and restoration.

---

## 🚀 Quick Start

### 1. Launching the Web Application
Open [index.html](file:///c:/Users/sumat/Documents/Student%20Grade%20Report%20Generator/index.html) in your browser:
```powershell
start index.html
```
Or run via a local server:
```powershell
npm start
# Server runs at http://localhost:3000
```

### 2. Running the Python CLI Companion
```powershell
# Run interactive CLI:
python grade_generator.py

# Run classroom cohort demo:
python grade_generator.py --demo
```

### 3. Running Unit Tests
```powershell
npm test
```

---

## 📁 Directory Structure

```
Student Grade Report Generator/
├── index.html                   # Master Web Application (Studio, Tasks, Gradebook, Report Card, Auth, Guide)
├── css/
│   └── style.css                # Enterprise stylesheet (Auth, Tasks, 3 templates, dark mode, print, histogram)
├── js/
│   ├── auth.js                  # SHA-256 cryptographic auth, RBAC, 6-digit OTP, password reset
│   ├── emailService.js          # Third-party email gateways (EmailJS, Resend, Managed) & Live Inbox Center
│   ├── calculator.js            # Grading scales, weighted GPA, cohort analytics, Challenge diagnostics
│   ├── validator.js             # Defensive input bounds, string sanitization, and CSV parser
│   ├── storage.js               # Multi-tenant account sandboxing, tasks CRUD, and CSV utilities
│   ├── qrcode.js                # Lightweight zero-dependency QR Code SVG generator
│   └── app.js                   # Application controller, tasks engine, signature pad, and live reactivity
├── grade_generator.py           # Python CLI companion with ASCII cards & cohort summaries
├── test_grade_generator.py      # Python unittest suite
├── test_grade_calculator.js     # JavaScript test suite (11 test suites including sandboxing & auth)
├── package.json                 # npm scripts (start, test, cli)
├── LEARNING_GUIDE.md            # Comprehensive educational breakdown & prompt engineering guide
└── README.md                    # Project documentation (this file)
```
