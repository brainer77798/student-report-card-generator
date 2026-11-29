/**
 * Student Grade & Report Card Generator
 * Account & Session Manager (auth.js)
 *
 * IMPORTANT - what this is and is not:
 * This application is a static, browser-only app with no server. Accounts therefore live
 * in this browser's localStorage. Passwords are never stored: only a salted PBKDF2-SHA256
 * hash is kept, sessions expire, and repeated wrong passwords are throttled.  That keeps
 * casual users out and keeps each account's gradebook separate, but it is NOT a substitute
 * for server-side authentication - anyone with access to the browser profile (or its dev
 * tools) can still read or delete the stored data.  Treat it as a convenience login for a
 * shared computer, and export JSON backups of anything important.
 *
 * Public API (all promises resolve to plain result objects, nothing throws):
 *   AuthManager.register({ name, email, school, password, confirmPassword })
 *   AuthManager.login({ email, password, remember })
 *   AuthManager.logout()
 *   AuthManager.getCurrentUser()
 *   AuthManager.changePassword({ userId, currentPassword, newPassword })
 *   AuthManager.resetPasswordWithRecoveryCode({ email, recoveryCode, newPassword })
 *   AuthManager.deleteAccount({ userId, password })
 */

const AuthManager = (() => {
  const ACCOUNTS_KEY = 'gradeapp_accounts_v1';
  const SESSION_KEY = 'gradeapp_session_v1';
  const THROTTLE_KEY = 'gradeapp_auth_throttle_v1';

  const NATIVE_ITERATIONS = 210000;   // WebCrypto path
  const FALLBACK_ITERATIONS = 20000;  // pure-JS path (insecure contexts without crypto.subtle)
  const MAX_FAILED_ATTEMPTS = 5;
  const BASE_LOCK_MS = 30 * 1000;
  const MAX_LOCK_MS = 15 * 60 * 1000;
  const SESSION_TTL_REMEMBER_MS = 30 * 24 * 60 * 60 * 1000;
  const SESSION_TTL_TAB_MS = 12 * 60 * 60 * 1000;
  const MAX_ACCOUNTS = 50;

  // Optional collaborators (injected in tests; resolved lazily in the browser)
  let store = null;          // persistent storage  (localStorage)
  let sessionStore = null;   // per-tab storage     (sessionStorage)
  let cryptoImpl = null;
  let validator = null;
  let hasher = null;
  let nowFn = () => Date.now();

  function resolveDefaults() {
    if (!store) {
      try { store = (typeof window !== 'undefined' && window.localStorage) ? window.localStorage : null; } catch (e) { store = null; }
    }
    if (!sessionStore) {
      try { sessionStore = (typeof window !== 'undefined' && window.sessionStorage) ? window.sessionStorage : null; } catch (e) { sessionStore = null; }
    }
    if (!cryptoImpl) {
      cryptoImpl = (typeof globalThis !== 'undefined' && globalThis.crypto) ? globalThis.crypto : null;
    }
    if (!validator) {
      validator = (typeof FormValidator !== 'undefined') ? FormValidator : (typeof require === 'function' ? require('./validator.js') : null);
    }
    if (!hasher) {
      hasher = (typeof Sha256 !== 'undefined') ? Sha256 : (typeof require === 'function' ? require('./sha256.js') : null);
    }
  }

  /** Test hook: swap in fake storage / clock. */
  function configure(opts = {}) {
    if (opts.store !== undefined) store = opts.store;
    if (opts.sessionStore !== undefined) sessionStore = opts.sessionStore;
    if (opts.crypto !== undefined) cryptoImpl = opts.crypto;
    if (opts.now) nowFn = opts.now;
  }

  // ---- low-level helpers -----------------------------------------------------
  function readJSON(storage, key, fallback) {
    try {
      const raw = storage && storage.getItem(key);
      return raw ? JSON.parse(raw) : fallback;
    } catch (e) {
      return fallback;
    }
  }

  function writeJSON(storage, key, value) {
    if (!storage) return false;
    try {
      storage.setItem(key, JSON.stringify(value));
      return true;
    } catch (e) {
      return false;
    }
  }

  function randomBytes(n) {
    const bytes = new Uint8Array(n);
    if (cryptoImpl && cryptoImpl.getRandomValues) {
      cryptoImpl.getRandomValues(bytes);
    } else {
      // Extremely old / locked-down browsers only. Not cryptographically strong.
      for (let i = 0; i < n; i++) bytes[i] = Math.floor(Math.random() * 256);
    }
    return bytes;
  }

  function toHex(bytes) {
    return Array.from(bytes, b => b.toString(16).padStart(2, '0')).join('');
  }

  function fromHex(hex) {
    const out = new Uint8Array(hex.length / 2);
    for (let i = 0; i < out.length; i++) out[i] = parseInt(hex.substr(i * 2, 2), 16);
    return out;
  }

  function constantTimeEqual(a, b) {
    if (typeof a !== 'string' || typeof b !== 'string' || a.length !== b.length) return false;
    let diff = 0;
    for (let i = 0; i < a.length; i++) diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
    return diff === 0;
  }

  function normalizeEmail(email) {
    return String(email || '').trim().toLowerCase();
  }

  function normalizeSecret(secret) {
    const s = String(secret || '');
    return typeof s.normalize === 'function' ? s.normalize('NFKC') : s;
  }

  /** Derives a 256-bit hash using the account's recorded iteration count. */
  async function deriveHash(secret, saltHex, iterations) {
    const pwBytes = hasher.utf8Bytes(normalizeSecret(secret));
    const salt = fromHex(saltHex);
    if (cryptoImpl && cryptoImpl.subtle && typeof cryptoImpl.subtle.importKey === 'function') {
      try {
        const key = await cryptoImpl.subtle.importKey('raw', pwBytes, 'PBKDF2', false, ['deriveBits']);
        const bits = await cryptoImpl.subtle.deriveBits({ name: 'PBKDF2', hash: 'SHA-256', salt, iterations }, key, 256);
        return toHex(new Uint8Array(bits));
      } catch (e) {
        // fall through to the JS implementation
      }
    }
    // The JS path yields the identical value, it is just slower.
    await new Promise(resolve => setTimeout(resolve, 0));
    return toHex(hasher.pbkdf2(pwBytes, salt, iterations, 32));
  }

  function chooseIterations() {
    return (cryptoImpl && cryptoImpl.subtle) ? NATIVE_ITERATIONS : FALLBACK_ITERATIONS;
  }

  function loadAccounts() {
    const list = readJSON(store, ACCOUNTS_KEY, []);
    return Array.isArray(list) ? list.filter(a => a && typeof a === 'object' && a.id && a.email) : [];
  }

  function saveAccounts(list) {
    return writeJSON(store, ACCOUNTS_KEY, list);
  }

  function publicUser(acc) {
    return { id: acc.id, name: acc.name, email: acc.email, school: acc.school || '', createdAt: acc.createdAt };
  }

  // ---- recovery codes ----------------------------------------------------------
  const RECOVERY_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789'; // no 0/O/1/I

  function generateRecoveryCode() {
    const bytes = randomBytes(20);
    let raw = '';
    for (let i = 0; i < 20; i++) raw += RECOVERY_ALPHABET[bytes[i] % RECOVERY_ALPHABET.length];
    return raw.match(/.{5}/g).join('-');
  }

  function normalizeRecoveryCode(code) {
    return String(code || '').toUpperCase().replace(/[^A-Z0-9]/g, '');
  }

  async function makeRecoveryRecord(code) {
    const salt = toHex(randomBytes(16));
    const iterations = chooseIterations();
    const hash = await deriveHash(normalizeRecoveryCode(code), salt, iterations);
    return { recoverySalt: salt, recoveryHash: hash, recoveryIterations: iterations };
  }

  // ---- throttling --------------------------------------------------------------
  function getThrottle(email) {
    const all = readJSON(store, THROTTLE_KEY, {});
    return { all, entry: all[email] || { count: 0, lockedUntil: 0 } };
  }

  function lockRemainingMs(email) {
    const { entry } = getThrottle(email);
    return Math.max(0, (entry.lockedUntil || 0) - nowFn());
  }

  function recordFailure(email) {
    const { all, entry } = getThrottle(email);
    entry.count = (entry.count || 0) + 1;
    if (entry.count >= MAX_FAILED_ATTEMPTS) {
      const lockLevel = entry.count - MAX_FAILED_ATTEMPTS;
      entry.lockedUntil = nowFn() + Math.min(MAX_LOCK_MS, BASE_LOCK_MS * Math.pow(2, lockLevel));
    }
    entry.updatedAt = nowFn();
    all[email] = entry;
    // Keep this bookkeeping bounded: forget the oldest entries beyond 100 addresses
    const emails = Object.keys(all);
    if (emails.length > 100) {
      emails.sort((a, b) => (all[a].updatedAt || 0) - (all[b].updatedAt || 0))
        .slice(0, emails.length - 100)
        .forEach(k => { delete all[k]; });
    }
    writeJSON(store, THROTTLE_KEY, all);
  }

  function clearFailures(email) {
    const { all } = getThrottle(email);
    if (all[email]) {
      delete all[email];
      writeJSON(store, THROTTLE_KEY, all);
    }
  }

  function lockedMessage(ms) {
    const secs = Math.ceil(ms / 1000);
    return secs >= 90
      ? `Too many failed attempts. Try again in ${Math.ceil(secs / 60)} minutes.`
      : `Too many failed attempts. Try again in ${secs} seconds.`;
  }

  // ---- sessions ----------------------------------------------------------------
  function createSession(userId, remember) {
    const ttl = remember ? SESSION_TTL_REMEMBER_MS : SESSION_TTL_TAB_MS;
    const session = { userId, issuedAt: nowFn(), expiresAt: nowFn() + ttl, remember: !!remember };
    // Make sure only one session record exists, in the right place
    try { if (store) store.removeItem(SESSION_KEY); } catch (e) { /* ignore */ }
    try { if (sessionStore) sessionStore.removeItem(SESSION_KEY); } catch (e) { /* ignore */ }
    const target = remember ? store : (sessionStore || store);
    return writeJSON(target, SESSION_KEY, session);
  }

  function clearSession() {
    try { if (store) store.removeItem(SESSION_KEY); } catch (e) { /* ignore */ }
    try { if (sessionStore) sessionStore.removeItem(SESSION_KEY); } catch (e) { /* ignore */ }
  }

  function readSession() {
    const s = readJSON(sessionStore, SESSION_KEY, null) || readJSON(store, SESSION_KEY, null);
    if (!s || typeof s !== 'object' || !s.userId || !(s.expiresAt > nowFn())) return null;
    return s;
  }

  // ---- public API --------------------------------------------------------------

  /** Currently signed-in user (or null). Expired / orphaned sessions are cleaned up. */
  function getCurrentUser() {
    resolveDefaults();
    const session = readSession();
    if (!session) {
      clearSession();
      return null;
    }
    const acc = loadAccounts().find(a => a.id === session.userId);
    if (!acc) {
      clearSession();
      return null;
    }
    return publicUser(acc);
  }

  function storageAvailable() {
    resolveDefaults();
    if (!store) return false;
    try {
      store.setItem('__gradeapp_probe__', '1');
      store.removeItem('__gradeapp_probe__');
      return true;
    } catch (e) {
      return false;
    }
  }

  async function register({ name, email, school, password, confirmPassword } = {}) {
    resolveDefaults();
    const errors = {};
    const nameErr = validator.validateDisplayName(name);
    if (nameErr) errors.name = nameErr;
    const emailErr = validator.validateEmail(email);
    if (emailErr) errors.email = emailErr;
    const pwErr = validator.validatePassword(password);
    if (pwErr) errors.password = pwErr;
    if (!pwErr && confirmPassword !== undefined && password !== confirmPassword) {
      errors.confirmPassword = 'Passwords do not match.';
    }
    if (String(school || '').trim().length > 80) errors.school = 'School name cannot exceed 80 characters.';
    if (Object.keys(errors).length) return { success: false, errors };

    if (!storageAvailable()) {
      return { success: false, errors: { form: 'This browser is blocking local storage, so accounts cannot be saved. Allow site data (or leave private browsing) and try again.' } };
    }

    const cleanEmail = normalizeEmail(email);
    const accounts = loadAccounts();
    if (accounts.some(a => a.email === cleanEmail)) {
      return { success: false, errors: { email: 'An account with this email already exists. Please sign in instead.' } };
    }
    if (accounts.length >= MAX_ACCOUNTS) {
      return { success: false, errors: { form: `This browser already holds ${MAX_ACCOUNTS} accounts - delete one before creating another.` } };
    }

    const salt = toHex(randomBytes(16));
    const iterations = chooseIterations();
    const hash = await deriveHash(password, salt, iterations);
    const recoveryCode = generateRecoveryCode();
    const recovery = await makeRecoveryRecord(recoveryCode);

    const account = {
      id: 'acc_' + toHex(randomBytes(8)),
      name: String(name).trim(),
      email: cleanEmail,
      school: String(school || '').trim(),
      createdAt: new Date(nowFn()).toISOString(),
      algo: 'pbkdf2-sha256',
      iterations,
      salt,
      hash,
      ...recovery
    };

    // Re-read right before writing so two quick sign-ups in two tabs do not overwrite each other
    const fresh = loadAccounts();
    if (fresh.some(a => a.email === cleanEmail)) {
      return { success: false, errors: { email: 'An account with this email already exists. Please sign in instead.' } };
    }
    fresh.push(account);
    if (!saveAccounts(fresh)) {
      return { success: false, errors: { form: 'Could not save the account (browser storage is full or blocked).' } };
    }

    createSession(account.id, false);
    return {
      success: true,
      user: publicUser(account),
      isFirstAccount: fresh.length === 1,
      recoveryCode
    };
  }

  async function login({ email, password, remember } = {}) {
    resolveDefaults();
    const errors = {};
    const emailErr = validator.validateEmail(email);
    if (emailErr) errors.email = emailErr;
    if (!password) errors.password = 'Password is required.';
    if (Object.keys(errors).length) return { success: false, errors };

    const cleanEmail = normalizeEmail(email);
    const lockMs = lockRemainingMs(cleanEmail);
    if (lockMs > 0) return { success: false, errors: { form: lockedMessage(lockMs) } };

    const GENERIC = 'Incorrect email or password.';
    const acc = loadAccounts().find(a => a.email === cleanEmail);

    // Always burn a hash computation so response time does not reveal whether the email exists
    const candidate = await deriveHash(password, acc ? acc.salt : toHex(new Uint8Array(16)), acc ? acc.iterations : chooseIterations());
    const ok = !!acc && constantTimeEqual(candidate, acc.hash);

    if (!ok) {
      recordFailure(cleanEmail);
      const remainingLock = lockRemainingMs(cleanEmail);
      return {
        success: false,
        errors: { form: remainingLock > 0 ? lockedMessage(remainingLock) : GENERIC }
      };
    }

    clearFailures(cleanEmail);
    createSession(acc.id, !!remember);
    return { success: true, user: publicUser(acc) };
  }

  function logout() {
    resolveDefaults();
    clearSession();
    return { success: true };
  }

  async function changePassword({ userId, currentPassword, newPassword, confirmPassword } = {}) {
    resolveDefaults();
    const errors = {};
    if (!currentPassword) errors.currentPassword = 'Enter your current password.';
    const pwErr = validator.validatePassword(newPassword);
    if (pwErr) errors.newPassword = pwErr;
    else if (confirmPassword !== undefined && newPassword !== confirmPassword) errors.confirmPassword = 'Passwords do not match.';
    else if (currentPassword && newPassword === currentPassword) errors.newPassword = 'New password must be different from the current one.';
    if (Object.keys(errors).length) return { success: false, errors };

    const accounts = loadAccounts();
    const acc = accounts.find(a => a.id === userId);
    if (!acc) return { success: false, errors: { form: 'Account not found. Please sign in again.' } };

    const lockMs = lockRemainingMs(acc.email);
    if (lockMs > 0) return { success: false, errors: { form: lockedMessage(lockMs) } };

    const candidate = await deriveHash(currentPassword, acc.salt, acc.iterations);
    if (!constantTimeEqual(candidate, acc.hash)) {
      recordFailure(acc.email);
      return { success: false, errors: { currentPassword: 'Current password is incorrect.' } };
    }
    clearFailures(acc.email);

    acc.salt = toHex(randomBytes(16));
    acc.iterations = chooseIterations();
    acc.hash = await deriveHash(newPassword, acc.salt, acc.iterations);
    return saveAccounts(accounts)
      ? { success: true }
      : { success: false, errors: { form: 'Could not save the new password (browser storage is full or blocked).' } };
  }

  /**
   * Forgot-password flow: the one-time recovery code shown at sign-up proves ownership.
   * A fresh recovery code is issued after every successful reset.
   */
  async function resetPasswordWithRecoveryCode({ email, recoveryCode, newPassword, confirmPassword } = {}) {
    resolveDefaults();
    const errors = {};
    const emailErr = validator.validateEmail(email);
    if (emailErr) errors.email = emailErr;
    if (!normalizeRecoveryCode(recoveryCode)) errors.recoveryCode = 'Enter the recovery code you saved when creating the account.';
    const pwErr = validator.validatePassword(newPassword);
    if (pwErr) errors.newPassword = pwErr;
    else if (confirmPassword !== undefined && newPassword !== confirmPassword) errors.confirmPassword = 'Passwords do not match.';
    if (Object.keys(errors).length) return { success: false, errors };

    const cleanEmail = normalizeEmail(email);
    const lockMs = lockRemainingMs(cleanEmail);
    if (lockMs > 0) return { success: false, errors: { form: lockedMessage(lockMs) } };

    const accounts = loadAccounts();
    const acc = accounts.find(a => a.email === cleanEmail);
    const GENERIC = 'That email and recovery code do not match.';

    const candidate = await deriveHash(
      normalizeRecoveryCode(recoveryCode),
      acc && acc.recoverySalt ? acc.recoverySalt : toHex(new Uint8Array(16)),
      acc && acc.recoveryIterations ? acc.recoveryIterations : chooseIterations()
    );
    const ok = !!acc && !!acc.recoveryHash && constantTimeEqual(candidate, acc.recoveryHash);
    if (!ok) {
      recordFailure(cleanEmail);
      const remainingLock = lockRemainingMs(cleanEmail);
      return { success: false, errors: { form: remainingLock > 0 ? lockedMessage(remainingLock) : GENERIC } };
    }
    clearFailures(cleanEmail);

    acc.salt = toHex(randomBytes(16));
    acc.iterations = chooseIterations();
    acc.hash = await deriveHash(newPassword, acc.salt, acc.iterations);
    const newCode = generateRecoveryCode();
    Object.assign(acc, await makeRecoveryRecord(newCode));
    if (!saveAccounts(accounts)) {
      return { success: false, errors: { form: 'Could not save the new password (browser storage is full or blocked).' } };
    }
    return { success: true, recoveryCode: newCode };
  }

  async function deleteAccount({ userId, password } = {}) {
    resolveDefaults();
    if (!password) return { success: false, errors: { password: 'Enter your password to confirm.' } };
    const accounts = loadAccounts();
    const acc = accounts.find(a => a.id === userId);
    if (!acc) return { success: false, errors: { form: 'Account not found.' } };

    const lockMs = lockRemainingMs(acc.email);
    if (lockMs > 0) return { success: false, errors: { form: lockedMessage(lockMs) } };

    const candidate = await deriveHash(password, acc.salt, acc.iterations);
    if (!constantTimeEqual(candidate, acc.hash)) {
      recordFailure(acc.email);
      return { success: false, errors: { password: 'Password is incorrect.' } };
    }
    clearFailures(acc.email);

    const remaining = accounts.filter(a => a.id !== userId);
    if (!saveAccounts(remaining)) {
      return { success: false, errors: { form: 'Could not delete the account (browser storage is blocked).' } };
    }
    clearSession();
    return { success: true };
  }

  return {
    configure,
    storageAvailable,
    getCurrentUser,
    register,
    login,
    logout,
    changePassword,
    resetPasswordWithRecoveryCode,
    deleteAccount,
    SESSION_KEY,
    ACCOUNTS_KEY
  };
})();

if (typeof module !== 'undefined' && module.exports) {
  module.exports = AuthManager;
}
