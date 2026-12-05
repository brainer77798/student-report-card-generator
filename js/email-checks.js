/**
 * Checks that run in the browser at sign-up, before anything is sent: syntax and disposable domains. Role addresses
 * (info@, support@ ...) are allowed. Mail-server checks need the server tools in verify/ (see verify/README.md).
 * The lists come from js/email-lists.js, which is generated from verify/data.
 */
const EmailChecks = (() => {
  const LOCAL_RE = /^[a-z0-9!#$%&'*+/=?^_`{|}~-]+(\.[a-z0-9!#$%&'*+/=?^_`{|}~-]+)*$/;
  const LABEL_RE = /^[a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?$/;
  const lists = (typeof window !== 'undefined' && window.APEX_EMAIL_LISTS)
    || (typeof require === 'function' ? require('./email-lists.js') : null)
    || { disposable: [], role: [] };
  const DISPOSABLE = new Set(lists.disposable);
  const ROLE = new Set(lists.role);

  function validDomain(domain) {
    if (!domain || domain.length > 253) return false;
    const labels = domain.split('.');
    if (labels.length < 2 || !labels.every((l) => LABEL_RE.test(l))) return false;
    return /^[a-z]{2,63}$/.test(labels[labels.length - 1]);
  }

  // Returns { ok, email, reason, message, role, disposable }. Same rules as verify/src/parser.js and classifier.js.
  function check(input) {
    const email = typeof input === 'string' ? input.trim().toLowerCase() : '';
    const at = email.indexOf('@');
    const bad = { ok: false, email, reason: 'syntax_invalid', message: 'Please enter a valid email address.', role: false, disposable: false };
    if (!email || at < 1 || email.lastIndexOf('@') !== at || email.length > 254) return bad;
    const local = email.slice(0, at);
    const domain = email.slice(at + 1);
    if (local.length > 64 || !LOCAL_RE.test(local) || !validDomain(domain)) return bad;
    const parts = domain.split('.');
    let disposable = false;
    for (let i = 0; i < parts.length - 1; i++) {
      if (DISPOSABLE.has(parts.slice(i).join('.'))) { disposable = true; break; }
    }
    if (disposable) {
      return { ok: false, email, reason: 'disposable_domain', disposable: true, role: ROLE.has(local),
        message: 'Please use a permanent email address. Temporary (disposable) addresses cannot reliably receive your verification code.' };
    }
    return { ok: true, email, reason: null, message: '', disposable: false, role: ROLE.has(local) };
  }

  return { check, DISPOSABLE, ROLE };
})();

if (typeof module !== 'undefined' && module.exports) {
  module.exports = EmailChecks;
}
