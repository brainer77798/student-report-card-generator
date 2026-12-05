'use strict';
/**
 * Step 1: syntax and normalization. Trims, lowercases and splits an address into local part and domain.
 * Follows RFC 5321/5322 for the common forms: dot-atom local parts (no quoted strings) and LDH domain labels.
 */

const LOCAL_RE = /^[a-z0-9!#$%&'*+/=?^_`{|}~-]+(\.[a-z0-9!#$%&'*+/=?^_`{|}~-]+)*$/;
const LABEL_RE = /^[a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?$/;

function isValidDomain(domain) {
  if (!domain || domain.length > 253) return false;
  const labels = domain.split('.');
  if (labels.length < 2) return false;
  if (!labels.every((label) => LABEL_RE.test(label))) return false;
  return /^[a-z]{2,63}$/.test(labels[labels.length - 1]); // the top-level domain is letters, which also rules out IP literals
}

function parseEmail(input) {
  const email = typeof input === 'string' ? input.trim().toLowerCase() : '';
  const at = email.indexOf('@');
  const invalid = { ok: false, email, reason: 'syntax_invalid' };
  if (!email || at < 1 || email.lastIndexOf('@') !== at || email.length > 254) return invalid;
  const local = email.slice(0, at);
  const domain = email.slice(at + 1);
  if (local.length > 64 || !LOCAL_RE.test(local) || !isValidDomain(domain)) return invalid;
  return { ok: true, email, local, domain };
}

module.exports = { parseEmail, isValidDomain };
