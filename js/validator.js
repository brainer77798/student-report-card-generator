/**
 * Student Grade & Report Card Generator
 * Advanced Input Validation, CSV Parser & Error Handling Module (validator.js)
 *
 * Includes:
 * - Single student & subject field validation
 * - Weighted credits boundary checks
 * - Attendance, roll-number uniqueness and settings validation
 * - RFC-4180 style CSV roster parser (quoted fields, escaped quotes, CRLF, BOM,
 *   comma / semicolon / tab delimiters) with row-level error reporting
 * - Account form validation (email, display name, password strength)
 */

const FormValidator = (() => {
  const MAX_CSV_STUDENTS = 500;
  const MAX_CSV_SUBJECTS = 30;

  function sanitizeString(str) {
    if (typeof str !== 'string') return '';
    return str.trim().replace(/[<>]/g, '');
  }

  /**
   * Validate student personal details
   */
  function validateStudentInfo(student) {
    const errors = {};

    const name = String(student.name || '').trim();
    if (!name) {
      errors.name = 'Student Name is required.';
    } else if (name.length < 2) {
      errors.name = 'Student Name must be at least 2 characters.';
    } else if (name.length > 60) {
      errors.name = 'Student Name cannot exceed 60 characters.';
    }

    const rollNo = String(student.rollNo || '').trim();
    if (!rollNo) {
      errors.rollNo = 'Roll / ID number is required.';
    } else if (rollNo.length > 25) {
      errors.rollNo = 'Roll number cannot exceed 25 characters.';
    }

    return {
      isValid: Object.keys(errors).length === 0,
      errors
    };
  }

  /**
   * Roll numbers must be unique inside one roster (case-insensitive).
   * Returns an error string, or '' when fine.
   */
  function validateRollUnique(rollNo, students, currentIndex) {
    const wanted = String(rollNo || '').trim().toLowerCase();
    if (!wanted) return '';
    const clash = (students || []).findIndex((s, i) =>
      i !== currentIndex && String(s.rollNo || '').trim().toLowerCase() === wanted);
    return clash === -1
      ? ''
      : `Roll number "${String(rollNo).trim()}" is already used by ${students[clash].name || 'another student'}.`;
  }

  /**
   * Attendance: both blank = "not recorded" (allowed). Otherwise present must be
   * between 0 and total, and total between 1 and 366.
   */
  function validateAttendance(present, total) {
    const errors = {};
    const blank = (v) => v === '' || v === null || v === undefined;
    if (blank(present) && blank(total)) return { isValid: true, errors };

    const p = Number(present);
    const t = Number(total);
    if (blank(total) || isNaN(t) || t < 1 || t > 366) {
      errors.total = 'Total days must be between 1 and 366.';
    }
    if (blank(present) || isNaN(p) || p < 0) {
      errors.present = 'Days present must be 0 or more.';
    } else if (!errors.total && p > t) {
      errors.present = `Days present (${p}) cannot exceed total days (${t}).`;
    }
    return { isValid: Object.keys(errors).length === 0, errors };
  }

  /**
   * Institution settings modal validation.
   */
  function validateSettings(cfg) {
    const errors = {};
    if (!String(cfg.schoolName || '').trim()) errors.schoolName = 'School name is required.';
    else if (String(cfg.schoolName).trim().length > 80) errors.schoolName = 'School name cannot exceed 80 characters.';
    if (!String(cfg.name || '').trim()) errors.name = 'Class name is required.';
    if (!String(cfg.term || '').trim()) errors.term = 'Academic term is required.';

    const pass = Number(cfg.passingPercentage);
    if (cfg.passingPercentage === '' || cfg.passingPercentage === null || cfg.passingPercentage === undefined || isNaN(pass)) {
      errors.passingPercentage = 'Enter a passing percentage.';
    } else if (pass < 30 || pass > 60) {
      errors.passingPercentage = 'Passing threshold must be between 30% and 60%.';
    }
    return { isValid: Object.keys(errors).length === 0, errors };
  }

  /**
   * Validates single subject row including credits
   */
  function validateSubjectRow(subject, index = 0) {
    const errors = {};
    const rowNum = index + 1;

    // Subject Name Validation
    const name = String(subject.name || '').trim();
    if (!name) {
      errors.name = `Subject #${rowNum}: Name cannot be empty.`;
    } else if (name.length > 50) {
      errors.name = `Subject #${rowNum}: Name cannot exceed 50 characters.`;
    }

    // Max Marks Validation
    const rawMax = subject.max;
    if (rawMax === '' || rawMax === null || rawMax === undefined) {
      errors.max = `Subject #${rowNum}: Max marks is required.`;
    } else {
      const numMax = Number(rawMax);
      if (isNaN(numMax)) {
        errors.max = `Subject #${rowNum}: Max marks must be a valid number.`;
      } else if (!isFinite(numMax)) {
        errors.max = `Subject #${rowNum}: Max marks cannot be infinite.`;
      } else if (numMax <= 0) {
        errors.max = `Subject #${rowNum}: Max marks must be greater than 0.`;
      } else if (numMax > 1000) {
        errors.max = `Subject #${rowNum}: Max marks cannot exceed 1000.`;
      }
    }

    // Marks Obtained Validation
    const rawObtained = subject.obtained;
    if (rawObtained === '' || rawObtained === null || rawObtained === undefined) {
      errors.obtained = `Subject #${rowNum}: Marks obtained is required.`;
    } else {
      const numObtained = Number(rawObtained);
      if (isNaN(numObtained)) {
        errors.obtained = `Subject #${rowNum}: Marks obtained must be a valid number.`;
      } else if (!isFinite(numObtained)) {
        errors.obtained = `Subject #${rowNum}: Marks obtained cannot be infinite.`;
      } else if (numObtained < 0) {
        errors.obtained = `Subject #${rowNum}: Marks obtained cannot be negative (got ${numObtained}).`;
      } else if (!errors.max && numObtained > Number(rawMax)) {
        errors.obtained = `Subject #${rowNum} ("${name || 'Unnamed'}"): Obtained marks (${numObtained}) cannot exceed Max (${rawMax}).`;
      }
    }

    // Credits / Weight Validation (optional, defaults to 1)
    if (subject.credits !== undefined && subject.credits !== '' && subject.credits !== null) {
      const numCredits = Number(subject.credits);
      if (isNaN(numCredits) || numCredits < 0.1 || numCredits > 20) {
        errors.credits = `Subject #${rowNum}: Credits must be between 0.1 and 20.`;
      }
    }

    return {
      isValid: Object.keys(errors).length === 0,
      errors
    };
  }

  /**
   * Validate all subjects in an array
   */
  function validateAllSubjects(subjects) {
    const generalErrors = [];
    const rowErrors = [];
    const seenNames = new Map();

    if (!Array.isArray(subjects) || subjects.length === 0) {
      generalErrors.push('Please add at least one subject to generate a report card.');
      return { isValid: false, generalErrors, rowErrors };
    }

    subjects.forEach((subj, idx) => {
      const rowResult = validateSubjectRow(subj, idx);
      rowErrors[idx] = rowResult.errors;

      const trimmedName = String(subj.name || '').trim().toLowerCase();
      if (trimmedName) {
        if (seenNames.has(trimmedName)) {
          const firstIdx = seenNames.get(trimmedName) + 1;
          rowErrors[idx].name = `Subject #${idx + 1} ("${String(subj.name).trim()}") is a duplicate of Subject #${firstIdx}.`;
        } else {
          seenNames.set(trimmedName, idx);
        }
      }
    });

    const hasRowErrors = rowErrors.some(errObj => Object.keys(errObj).length > 0);

    return {
      isValid: generalErrors.length === 0 && !hasRowErrors,
      generalErrors,
      rowErrors
    };
  }

  // ==========================================================================
  // Account form validation (used by the sign-in / create-account screen)
  // ==========================================================================
  const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;

  function validateEmail(email) {
    const e = String(email || '').trim();
    if (!e) return 'Email address is required.';
    if (e.length > 120) return 'Email address is too long.';
    if (!EMAIL_PATTERN.test(e)) return 'Enter a valid email address (for example name@school.edu).';
    return '';
  }

  function validateDisplayName(name) {
    const n = String(name || '').trim();
    if (!n) return 'Your name is required.';
    if (n.length < 2) return 'Name must be at least 2 characters.';
    if (n.length > 60) return 'Name cannot exceed 60 characters.';
    return '';
  }

  /** Password rules: 8-128 chars with at least one letter and one number. */
  function validatePassword(password) {
    const p = String(password || '');
    if (!p) return 'Password is required.';
    if (p.length < 8) return 'Password must be at least 8 characters.';
    if (p.length > 128) return 'Password cannot exceed 128 characters.';
    if (!/[A-Za-z]/.test(p) || !/[0-9]/.test(p)) return 'Password must contain at least one letter and one number.';
    return '';
  }

  /** 0 (empty) .. 4 (strong) - drives the strength meter on the sign-up form. */
  function passwordStrength(password) {
    const p = String(password || '');
    if (!p) return 0;
    let score = 0;
    if (p.length >= 8) score++;
    if (p.length >= 12) score++;
    if (/[a-z]/.test(p) && /[A-Z]/.test(p)) score++;
    if (/[0-9]/.test(p) && /[^A-Za-z0-9]/.test(p)) score++;
    return Math.min(4, Math.max(1, score));
  }

  // ==========================================================================
  // CSV helpers
  // ==========================================================================

  /**
   * Parse CSV text into rows of cells. Handles quoted cells containing the
   * delimiter, doubled quotes ("") and line breaks, plus CRLF and a BOM.
   */
  function parseCSVText(text, delimiter = ',') {
    const src = String(text || '').replace(/^﻿/, '');
    const rows = [];
    let row = [];
    let cell = '';
    let inQuotes = false;
    let sawContent = false;

    for (let i = 0; i < src.length; i++) {
      const ch = src[i];
      if (inQuotes) {
        if (ch === '"') {
          if (src[i + 1] === '"') { cell += '"'; i++; } else { inQuotes = false; }
        } else {
          cell += ch;
        }
      } else if (ch === '"' && cell === '') {
        inQuotes = true;
        sawContent = true;
      } else if (ch === delimiter) {
        row.push(cell);
        cell = '';
        sawContent = true;
      } else if (ch === '\n' || ch === '\r') {
        if (ch === '\r' && src[i + 1] === '\n') i++;
        if (sawContent || cell !== '') {
          row.push(cell);
          rows.push(row);
        }
        row = [];
        cell = '';
        sawContent = false;
      } else {
        cell += ch;
        sawContent = true;
      }
    }
    if (sawContent || cell !== '') {
      row.push(cell);
      rows.push(row);
    }

    if (inQuotes) {
      return { rows, error: 'The CSV has an unclosed quotation mark.' };
    }
    return { rows, error: '' };
  }

  function detectDelimiter(headerLine) {
    const candidates = [',', ';', '\t'];
    let best = ',';
    let bestCount = -1;
    candidates.forEach(d => {
      const count = headerLine.split(d).length - 1;
      if (count > bestCount) { best = d; bestCount = count; }
    });
    return best;
  }

  /** Undo the leading apostrophe that exports add to neutralise spreadsheet formulas. */
  function unformulaEscape(value) {
    return /^'[=+\-@\t\r]/.test(value) ? value.slice(1) : value;
  }

  /**
   * CSV Roster Parser & Validator
   * Expected header: Student Name, Roll Number, Class, <Subject 1>, <Subject 2> ...
   * Subject cells are "obtained/max" (e.g. 95/100) or just "obtained" (max defaults to 100).
   * An empty subject cell means the student does not take that subject.
   * The whole file is rejected (with row-level messages) if anything is invalid, so a
   * bad import can never silently replace a good roster.
   */
  function parseCSVToRoster(csvText, defaults = {}) {
    const text = String(csvText || '');
    if (!text.trim()) {
      return { success: false, error: 'The CSV file is empty.' };
    }

    const firstLine = text.replace(/^﻿/, '').split(/\r?\n/).find(l => l.trim().length > 0) || '';
    const delimiter = detectDelimiter(firstLine);
    const parsed = parseCSVText(text, delimiter);
    if (parsed.error) return { success: false, error: parsed.error };

    const rows = parsed.rows.filter(r => r.some(c => String(c).trim() !== ''));
    if (rows.length < 2) {
      return { success: false, error: 'CSV file must contain a header row and at least one student row.' };
    }

    const headers = rows[0].map(h => String(h).trim());
    if (headers.length < 4) {
      return { success: false, error: 'CSV must have at least 4 columns: Student Name, Roll Number, Class, and at least one Subject.' };
    }

    const subjectHeaders = headers.slice(3);
    if (subjectHeaders.some(h => !h)) {
      return { success: false, error: 'Every subject column needs a heading (found an empty subject heading).' };
    }
    if (subjectHeaders.length > MAX_CSV_SUBJECTS) {
      return { success: false, error: `Too many subject columns (maximum ${MAX_CSV_SUBJECTS}).` };
    }
    const seenSubjects = new Set();
    for (const h of subjectHeaders) {
      const key = h.toLowerCase();
      if (seenSubjects.has(key)) return { success: false, error: `Duplicate subject column "${h}".` };
      seenSubjects.add(key);
    }
    if (rows.length - 1 > MAX_CSV_STUDENTS) {
      return { success: false, error: `Too many students (maximum ${MAX_CSV_STUDENTS} per import).` };
    }

    const errors = [];
    const students = [];
    const seenRolls = new Map();

    for (let i = 1; i < rows.length; i++) {
      const cols = rows[i].map(c => String(c).trim());
      const lineNo = i + 1;

      const name = unformulaEscape(cols[0] || '');
      const roll = unformulaEscape(cols[1] || '');
      const className = unformulaEscape(cols[2] || '') || defaults.className || 'General';

      if (!name) errors.push(`Row ${lineNo}: student name is missing.`);
      else if (name.length > 60) errors.push(`Row ${lineNo}: student name is longer than 60 characters.`);
      if (!roll) errors.push(`Row ${lineNo}: roll number is missing.`);
      else if (roll.length > 25) errors.push(`Row ${lineNo}: roll number is longer than 25 characters.`);
      else if (seenRolls.has(roll.toLowerCase())) errors.push(`Row ${lineNo}: roll number "${roll}" is already used on row ${seenRolls.get(roll.toLowerCase())}.`);
      else seenRolls.set(roll.toLowerCase(), lineNo);

      const subjects = [];
      subjectHeaders.forEach((subName, sIdx) => {
        const val = cols[3 + sIdx];
        if (val === undefined || val === '') return; // student does not take this subject

        let obt;
        let max = 100;
        if (val.includes('/')) {
          const parts = val.split('/');
          if (parts.length !== 2 || parts[0].trim() === '' || parts[1].trim() === '') {
            errors.push(`Row ${lineNo}, "${subName}": "${val}" is not in the form obtained/max.`);
            return;
          }
          obt = Number(parts[0]);
          max = Number(parts[1]);
        } else {
          obt = Number(val);
        }

        if (!isFinite(obt) || !isFinite(max)) {
          errors.push(`Row ${lineNo}, "${subName}": "${val}" is not a valid number.`);
        } else if (max <= 0 || max > 1000) {
          errors.push(`Row ${lineNo}, "${subName}": max marks must be between 1 and 1000.`);
        } else if (obt < 0) {
          errors.push(`Row ${lineNo}, "${subName}": marks cannot be negative.`);
        } else if (obt > max) {
          errors.push(`Row ${lineNo}, "${subName}": obtained marks (${obt}) exceed max (${max}).`);
        } else {
          subjects.push({
            id: subjects.length + 1,
            name: subName,
            obtained: obt,
            max,
            credits: 1.0
          });
        }
      });

      if (subjects.length === 0 && name) {
        errors.push(`Row ${lineNo}: "${name}" has no subject marks.`);
      }

      students.push({
        id: 'std_csv_' + Date.now().toString(36) + '_' + i,
        name,
        rollNo: roll,
        className,
        term: defaults.term || 'Term Final Examination',
        schoolName: defaults.schoolName || 'Apex International Academy',
        attendance: null,
        subjects
      });
    }

    if (errors.length > 0) {
      const shown = errors.slice(0, 6).join('\n');
      const more = errors.length > 6 ? `\n...and ${errors.length - 6} more problem(s).` : '';
      return { success: false, error: `${errors.length} problem(s) found - nothing was imported:\n${shown}${more}`, errors };
    }

    return {
      success: true,
      students,
      count: students.length
    };
  }

  return {
    sanitizeString,
    validateStudentInfo,
    validateRollUnique,
    validateAttendance,
    validateSettings,
    validateSubjectRow,
    validateAllSubjects,
    validateEmail,
    validateDisplayName,
    validatePassword,
    passwordStrength,
    parseCSVText,
    parseCSVToRoster
  };
})();

if (typeof module !== 'undefined' && module.exports) {
  module.exports = FormValidator;
}
