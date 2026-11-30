/**
 * Account routing for Apex Grade Studio (js/account.js).
 *
 * The screens talk only to this module. It decides, per e-mail address, whether the request belongs to
 * - a LOCAL account (js/auth.js): accounts created before cloud accounts existed, plus the demo accounts, or
 * - a CLOUD account (js/cloud-auth.js, Supabase): every new account.
 *
 * Local accounts are never silently converted. A local user can choose "Upgrade to cloud account": they confirm
 * their password, Supabase sends a code, and once the code is verified the gradebook is copied to the cloud
 * identity, checked, and the local record is marked as migrated (kept as a backup).
 */

const Account = (() => {
  const LOCAL = 'local';
  const CLOUD = 'cloud';

  const normalize = (email) => (typeof CloudAuth !== 'undefined' ? CloudAuth.normalizeEmail(email) : String(email || '').trim().toLowerCase());
  const fail = (error, extra) => Object.assign({ success: false, error }, extra || {});

  function localAccountFor(email) {
    return AuthManager.findLocalAccount(normalize(email));
  }

  function isLocalOnly(email) {
    const local = localAccountFor(email);
    return !!local && !local.migratedTo;
  }

  function isUpgradable(email) {
    const local = localAccountFor(email);
    return !!local && !local.migratedTo && CloudAuth.isConfigured();
  }

  async function signIn(email, password, remember = true) {
    const cleanEmail = normalize(email);
    const local = localAccountFor(cleanEmail);
    if (local && !local.migratedTo) {
      const res = await AuthManager.signIn(cleanEmail, password, remember);
      if (res.success) await CloudAuth.logout(); // one active account at a time
      return Object.assign({}, res, { mode: LOCAL, user: res.user || null });
    }
    if (!CloudAuth.isConfigured()) {
      return fail(local ? 'This account moved to cloud sign-in, which is not set up in this copy of the app (see SUPABASE_SETUP.md).' : CloudAuth.configError(), { mode: CLOUD });
    }
    const res = await CloudAuth.login({ email: cleanEmail, password, remember });
    if (res.success) AuthManager.signOut();
    return Object.assign({}, res, { mode: CLOUD, user: res.session || null });
  }

  /** New accounts are always cloud accounts. An address that already has a local account is pointed to the upgrade. */
  async function signUp(details) {
    const cleanEmail = normalize(details && details.email);
    const local = localAccountFor(cleanEmail);
    if (local) {
      return fail(local.migratedTo
        ? 'An account already exists for this email address. Sign in instead.'
        : 'A local account already uses this email address. Sign in with its password to move it to cloud sign-in: your gradebook comes with it.',
        { localExists: true, mode: LOCAL });
    }
    const res = await CloudAuth.register(details);
    if (res.success && res.session) AuthManager.signOut();
    return Object.assign({}, res, { mode: CLOUD, user: res.session || null });
  }

  async function verifySignupCode({ email, code, remember = true, upgrade = false }) {
    const res = await CloudAuth.verifySignupCode({ email, code, remember });
    if (!res.success) return Object.assign({}, res, { mode: CLOUD, user: null });
    if (upgrade) return completeUpgrade(email, res.session);
    AuthManager.signOut();
    return Object.assign({}, res, { mode: CLOUD, user: res.session });
  }

  function resendSignupCode(email) {
    return CloudAuth.resendSignupCode(email).then((res) => Object.assign({}, res, { mode: CLOUD }));
  }

  /** Starts a password reset on whichever backend owns the address. Same generic answer for unknown addresses. */
  async function requestReset(email) {
    const cleanEmail = normalize(email);
    if (isLocalOnly(cleanEmail)) {
      const res = await AuthManager.requestPasswordReset(cleanEmail);
      return Object.assign({}, res, { mode: LOCAL });
    }
    if (!CloudAuth.isConfigured()) return fail(CloudAuth.configError(), { mode: CLOUD });
    const res = await CloudAuth.requestPasswordReset(cleanEmail);
    return Object.assign({}, res, { mode: CLOUD });
  }

  async function verifyResetCode({ mode, email, code }) {
    if (mode === LOCAL) {
      const check = AuthManager.verifyOTP(email, code, 'password_reset');
      return check.valid ? { success: true, mode: LOCAL, email } : fail(check.error, { mode: LOCAL });
    }
    return Object.assign({}, await CloudAuth.verifyPasswordResetCode({ email, code }), { mode: CLOUD });
  }

  async function completeReset({ mode, email, code, password }) {
    if (mode === LOCAL) return Object.assign({}, await AuthManager.resetPassword(email, code, password), { mode: LOCAL });
    return Object.assign({}, await CloudAuth.completePasswordReset(password), { mode: CLOUD });
  }

  /**
   * Upgrades a local account. The password is checked against the local record first, then used once to create
   * the cloud account (Supabase e-mails a code). It is never stored.
   */
  async function upgradeLocal({ email, password, remember = true }) {
    const cleanEmail = normalize(email);
    const local = localAccountFor(cleanEmail);
    if (!local || local.migratedTo) return fail('There is no local account to upgrade for this email address.', { mode: LOCAL });
    if (!CloudAuth.isConfigured()) return fail(CloudAuth.configError(), { mode: CLOUD });

    const check = await AuthManager.signIn(cleanEmail, password, remember);
    if (!check.success) return Object.assign({}, check, { mode: LOCAL, upgrade: true });

    const reg = await CloudAuth.register({
      name: local.name,
      email: cleanEmail,
      password,
      role: local.role,
      institution: local.institution,
      rollNo: local.rollNo,
      remember
    });
    if (!reg.success) return Object.assign({}, reg, { mode: CLOUD, upgrade: true });
    if (reg.session) return completeUpgrade(cleanEmail, reg.session);
    return { success: true, upgrade: true, needsCode: true, email: cleanEmail, mode: CLOUD, message: reg.message };
  }

  /**
   * Copies the gradebook to the cloud identity, verifies the copy, then marks the local record as migrated.
   * The local record and its data stay in place as a backup. If the copy cannot be verified nothing is marked.
   */
  function completeUpgrade(email, cloudSession) {
    const cleanEmail = normalize(email);
    const local = localAccountFor(cleanEmail);
    if (!local || !cloudSession) return fail('The upgrade could not be finished. Your local account is unchanged.', { mode: CLOUD });

    const cloudUser = Object.assign({}, cloudSession, { id: cloudSession.userId });
    const before = StorageManager.loadUserDataForAccount(local);
    StorageManager.saveUserDataForAccount(cloudUser, before);
    const after = StorageManager.loadUserDataForAccount(cloudUser);
    const same = JSON.stringify(after.classData) === JSON.stringify(before.classData)
      && JSON.stringify(after.tasks) === JSON.stringify(before.tasks);
    if (!same) {
      return fail('Your gradebook could not be copied and checked, so the upgrade was stopped. Your local account is still available as a backup.', { mode: CLOUD, upgrade: true });
    }
    AuthManager.markMigrated(cleanEmail, cloudSession.userId);
    AuthManager.signOut();
    return { success: true, upgraded: true, mode: CLOUD, user: cloudSession, message: 'Upgrade complete. Your gradebook is now part of your cloud account. Your local copy is kept as a backup.' };
  }

  function changeCloudPassword(details) {
    return CloudAuth.changePassword(details).then((res) => Object.assign({}, res, { mode: CLOUD }));
  }

  async function deleteCloudAccount({ password, user }) {
    const res = await CloudAuth.deleteAccount({ password });
    if (res.success) {
      StorageManager.clearAccountData(user || { email: res.email, id: res.userId });
      AuthManager.signOut();
    }
    return Object.assign({}, res, { mode: CLOUD });
  }

  function signOut() {
    AuthManager.signOut();
    return CloudAuth.logout();
  }

  return {
    LOCAL,
    CLOUD,
    localAccountFor,
    isLocalOnly,
    isUpgradable,
    signIn,
    signUp,
    verifySignupCode,
    resendSignupCode,
    requestReset,
    verifyResetCode,
    completeReset,
    upgradeLocal,
    completeUpgrade,
    changeCloudPassword,
    deleteCloudAccount,
    signOut
  };
})();

if (typeof module !== 'undefined' && module.exports) {
  module.exports = Account;
}
