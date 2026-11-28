/**
 * Student Grade & Report Card Generator
 * Advanced Input Validation, CSV Parser & Error Handling Module (validator.js)
 * 
 * Includes:
 * - Single student & subject field validation
 * - Weighted credits boundary checks
 * - CSV Roster Parser & format validator
 * - Batch student data validation
 */

const FormValidator = (() => {
  function sanitizeString(str) {
    if (typeof str !== 'string') return '';
    return str.trim().replace(/[<>]/g, '');
  }

  /**
   * Validate student personal details
   */
  function validateStudentInfo(student) {
    const errors = {};

    const name = (student.name || '').trim();
    if (!name) {
      errors.name = 'Student Name is required.';
    } else if (name.length < 2) {
      errors.name = 'Student Name must be at least 2 characters.';
    } else if (name.length > 60) {
      errors.name = 'Student Name cannot exceed 60 characters.';
    }

    const rollNo = (student.rollNo || '').trim();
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
   * Validates single subject row including credits
   */
  function validateSubjectRow(subject, index = 0) {
    const errors = {};
    const rowNum = index + 1;

    // Subject Name Validation
    const name = (subject.name || '').trim();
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
      if (isNaN(numCredits) || numCredits <= 0 || numCredits > 20) {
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

      const trimmedName = (subj.name || '').trim().toLowerCase();
      if (trimmedName) {
        if (seenNames.has(trimmedName)) {
          const firstIdx = seenNames.get(trimmedName) + 1;
          rowErrors[idx].name = `Subject #${idx + 1} ("${subj.name}") is a duplicate of Subject #${firstIdx}.`;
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

  /**
   * CSV Roster Parser & Validator
   * Accepts CSV text formatted as:
   * StudentName,RollNo,Class,Subject1:Obtained/Max,Subject2:Obtained/Max...
   * Or tabular header: Name,Roll,Subject1,Subject2...
   */
  /**
   * RFC 4180 style tokenizer: quoted fields may contain commas, doubled quotes and line breaks.
   */
  function parseCSVRows(text) {
    let src = String(text || '');
    if (src.charCodeAt(0) === 0xFEFF) src = src.slice(1); // strip BOM from Excel exports
    const rows = [];
    let row = [];
    let field = '';
    let inQuotes = false;

    for (let i = 0; i < src.length; i++) {
      const ch = src[i];
      if (inQuotes) {
        if (ch === '"') {
          if (src[i + 1] === '"') { field += '"'; i++; } else { inQuotes = false; }
        } else {
          field += ch;
        }
      } else if (ch === '"') {
        inQuotes = true;
      } else if (ch === ',') {
        row.push(field);
        field = '';
      } else if (ch === '\n' || ch === '\r') {
        if (ch === '\r' && src[i + 1] === '\n') i++;
        row.push(field);
        field = '';
        rows.push(row);
        row = [];
      } else {
        field += ch;
      }
    }
    row.push(field);
    rows.push(row);
    return rows.filter(r => r.some(cell => cell.trim().length > 0));
  }

  /**
   * Exported cells that start with = + - @ are prefixed with an apostrophe so spreadsheets do not
   * execute them as formulas; undo that prefix when the file is imported again.
   */
  function unprotectCell(value) {
    const v = String(value === undefined || value === null ? '' : value).trim();
    return /^'[=+\-@]/.test(v) ? v.slice(1) : v;
  }

  function parseCSVToRoster(csvText) {
    const rows = parseCSVRows(csvText);
    if (rows.length < 2) {
      return { success: false, error: 'CSV file must contain a header row and at least one student row.' };
    }

    const headers = rows[0].map(unprotectCell);
    if (headers.length < 4) {
      return { success: false, error: 'CSV must have at least 4 columns: Name, Roll Number, Class, and at least one Subject.' };
    }

    // Expected standard columns: Name, Roll, Class, [Subjects...]
    const students = [];
    const warnings = [];
    const subjectHeaders = headers.slice(3);

    for (let i = 1; i < rows.length; i++) {
      const cols = rows[i].map(unprotectCell);
      if (cols.length < 2) continue;

      const name = cols[0] || `Student ${i}`;
      const roll = cols[1] || `R-${i}`;
      const className = cols[2] || 'General';

      const subjects = [];
      subjectHeaders.forEach((subName, sIdx) => {
        const val = cols[3 + sIdx];
        if (!subName || val === undefined || val === '') return; // blank cell: not enrolled in this subject

        let obt;
        let max = 100;
        if (val.includes('/')) {
          const parts = val.split('/');
          obt = Number(parts[0]);
          max = Number(parts[1]);
        } else {
          obt = Number(val);
        }
        if (!Number.isFinite(obt) || !Number.isFinite(max) || max <= 0 || obt < 0 || obt > max) {
          warnings.push(`Row ${i + 1} (${name}) '${subName}': skipped invalid score '${val}'.`);
          return;
        }
        subjects.push({
          id: sIdx + 1,
          name: subName,
          obtained: obt,
          max: max,
          credits: 1.0
        });
      });

      students.push({
        id: 'std_csv_' + i,
        name,
        rollNo: roll,
        className,
        term: 'Term Final Examination',
        schoolName: 'Apex International Academy',
        subjects
      });
    }

    return {
      success: true,
      students,
      warnings,
      count: students.length
    };
  }

  return {
    sanitizeString,
    validateStudentInfo,
    validateSubjectRow,
    validateAllSubjects,
    parseCSVRows,
    parseCSVToRoster
  };
})();

if (typeof module !== 'undefined' && module.exports) {
  module.exports = FormValidator;
}
