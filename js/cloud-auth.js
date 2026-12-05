/**
 * Cloud accounts for Apex Grade Studio, backed by Supabase Auth (js/cloud-auth.js).
 *
 * - Sign-up, sign-in, e-mailed links, password recovery and account deletion run on Supabase Auth.
 *   The browser only ever holds the project URL and the PUBLISHABLE key (a service-role key is refused).
 * - The e-mails carry a link to this site (?token_hash=...&type=email or type=recovery). The app exchanges the
 *   token with Supabase (verifyOtp). Nothing here trusts a client-side flag as proof of e-mail ownership, and
 *   no token is stored in localStorage or printed to the console.
 * - "Remember this device" chooses the storage: localStorage when ticked, sessionStorage (ends with the
 *   browser tab) when not. Supabase keeps the session fresh with automatic token refresh.
 * - Password recovery is a two-step flow: the reset link -> new password. A recovery session is only ever
 *   used for the password change, and a reload cannot skip the link step.
 *
 * Every method returns a plain result object ({ success, error, ... }) and never throws, so the UI never
 * shows a stack trace or a raw provider response.
 */

const CloudAuth = (() => {
  const ROLES = ['student', 'faculty', 'admin'];
  const ROLE_LABELS = { student: 'Student Candidate', faculty: 'Faculty / Teacher', admin: 'School Administrator' };
  const DEFAULT_INSTITUTION = 'Apex International Academy';
  const AUTH_STORAGE_KEY = 'apex-grade-studio.auth';          // supabase-js session key
  const RECOVERY_KEY = 'apex_cloud_recovery_email';            // sessionStorage: a reset link was opened, password not yet changed
  const RESEND_COOLDOWN_SECONDS = 60;                          // Supabase's default minimum interval between e-mails
  const GENERIC_RESET_MESSAGE = "If an account exists with this email address, we've sent a password reset link. Open it to choose a new password.";
  const GENERIC_LINK_ERROR = 'This link is invalid, has expired, or has already been used. Sign in, or request a new link.';
  const LINK_TYPES = { email: 'email', signup: 'email', recovery: 'recovery' }; // ?type= in the e-mailed link
  const LINK_TOKEN = /^[A-Za-z0-9_-]{16,256}$/;

  let client = null;
  let endpoint = { url: '', key: '' };
  let configProblem = 'Cloud accounts are not set up yet. Add your Supabase project URL and publishable key to js/supabase-config.js (see SUPABASE_SETUP.md).';
  let rememberPreference = true;
  const memoryStore = {};
  const listeners = [];

  // ------------------------------------------------------------------ storage (remember-me aware)
  function webStore(name) {
    try {
      return typeof window !== 'undefined' && window[name] ? window[name] : null;
    } catch (e) {
      return null;
    }
  }

  /**
   * supabase-js storage adapter. The session is written to localStorage when "remember" is on, and to
   * sessionStorage otherwise. Reads check both, so a restored session is found wherever it lives.
   */
  function createStorageAdapter() {
    const local = webStore('localStorage');
    const session = webStore('sessionStorage');
    rememberPreference = !(session && session.getItem(AUTH_STORAGE_KEY) !== null);
    return {
      getItem(key) {
        const fromLocal = local ? local.getItem(key) : null;
        if (fromLocal !== null) return fromLocal;
        if (session) return session.getItem(key);
        return Object.prototype.hasOwnProperty.call(memoryStore, key) ? memoryStore[key] : null;
      },
      setItem(key, value) {
        const target = rememberPreference ? local : session;
        const other = rememberPreference ? session : local;
        if (other) other.removeItem(key);
        if (target) target.setItem(key, value);
        else memoryStore[key] = String(value);
      },
      removeItem(key) {
        if (local) local.removeItem(key);
        if (session) session.removeItem(key);
        delete memoryStore[key];
      }
    };
  }

  function setRemember(remember) {
    rememberPreference = !!remember;
  }

  function readRecoveryEmail() {
    const session = webStore('sessionStorage');
    if (session) return session.getItem(RECOVERY_KEY);
    return memoryStore[RECOVERY_KEY] || null;
  }

  function writeRecoveryEmail(email) {
    const session = webStore('sessionStorage');
    if (session) {
      if (email) session.setItem(RECOVERY_KEY, email); else session.removeItem(RECOVERY_KEY);
    }
    if (email) memoryStore[RECOVERY_KEY] = email; else delete memoryStore[RECOVERY_KEY];
  }

  // The sign-up address check (syntax and disposable domains), from js/email-checks.js in the browser and in Node tests
  function signUpEmailChecks() {
    if (typeof EmailChecks !== 'undefined') return EmailChecks;
    return require('./email-checks.js');
  }

  // ------------------------------------------------------------------ validation helpers
  /** The password-strength meter shown while a password is typed (same tiers the web app always used). */
  function evaluatePasswordStrength(password) {
    if (!password) return { score: 0, label: 'None', color: '#94a3b8', percentage: 0 };
    let score = 0;
    if (password.length >= 8) score++;
    if (password.length >= 12) score++;
    if (/[A-Z]/.test(password) && /[a-z]/.test(password)) score++;
    if (/[0-9]/.test(password)) score++;
    if (/[^A-Za-z0-9]/.test(password)) score++;
    const tiers = [
      { score: 1, label: 'Weak', color: '#ef4444', percentage: 25 },
      { score: 2, label: 'Fair', color: '#f59e0b', percentage: 50 },
      { score: 3, label: 'Good', color: '#3b82f6', percentage: 75 },
      { score: 4, label: 'Strong', color: '#10b981', percentage: 100 }
    ];
    return tiers[Math.min(4, Math.max(1, score)) - 1];
  }

  function normalizeEmail(value) {
    return String(value || '').trim().toLowerCase();
  }

  function isValidEmail(value) {
    return value.length <= 254 && /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(value);
  }

  /** Reads the e-mailed link from an address query string: { tokenHash, kind } or null. kind is 'email' or 'recovery'. */
  function linkFromQuery(search) {
    let params;
    try {
      params = new URLSearchParams(String(search || ''));
    } catch (e) {
      return null;
    }
    const tokenHash = String(params.get('token_hash') || '').trim();
    const kind = LINK_TYPES[String(params.get('type') || '').trim().toLowerCase()];
    if (!kind || !LINK_TOKEN.test(tokenHash)) return null;
    return { tokenHash, kind };
  }

  /** Same rule for sign-up, recovery and changes: 8-128 characters with at least one letter and one number. */
  function passwordProblem(password) {
    const pw = typeof password === 'string' ? password : '';
    if (pw.length < 8) return 'Password must be at least 8 characters long.';
    if (pw.length > 128) return 'Password must be 128 characters or fewer.';
    if (!/[A-Za-z]/.test(pw) || !/[0-9]/.test(pw)) return 'Password must include at least one letter and one number.';
    return null;
  }

  function cleanText(value, limit) {
    return String(value || '').replace(/[\u0000-\u001f\u007f]/g, ' ').trim().slice(0, limit);
  }

  function isServiceRoleKey(key) {
    if (!/^eyJ/.test(key)) return false; // only legacy JWT keys carry a readable role claim
    try {
      const payload = key.split('.')[1].replace(/-/g, '+').replace(/_/g, '/');
      const json = typeof atob === 'function' ? atob(payload) : Buffer.from(payload, 'base64').toString('utf8');
      return JSON.parse(json).role === 'service_role';
    } catch (e) {
      return false;
    }
  }

  // ------------------------------------------------------------------ errors
  /**
   * Turns a provider error into a short, safe sentence. Raw provider text is never shown verbatim
   * except for password-policy messages, which describe the rule the user has to satisfy.
   */
  function describeError(error, fallback) {
    const message = String((error && error.message) || '');
    const code = String((error && error.code) || '');
    const status = error && error.status;
    const text = `${message} ${code}`;
    if (status === 429 || /rate.?limit|too many|over_.*(request|email)|for security purposes/i.test(text)) {
      const seconds = (message.match(/(\d+)\s*seconds?/i) || [])[1];
      return {
        message: seconds
          ? `Too many requests. Please wait ${seconds} seconds before trying again.`
          : 'Too many requests. Please wait a little while before trying again.',
        rateLimited: true,
        retryAfter: seconds ? Number(seconds) : RESEND_COOLDOWN_SECONDS
      };
    }
    if (/invalid login credentials/i.test(text)) return { message: 'The email address or password is incorrect.' };
    if (/email not confirmed/i.test(text)) return { message: 'Your email address is not confirmed yet. Open the confirmation link we sent you, or ask for a new one.', unconfirmed: true };
    if (/new password should be different|same as the old password|different from the old/i.test(text)) {
      return { message: 'Your new password must be different from your current password.' };
    }
    if (/expired|invalid.*(token|otp)|(token|otp).*invalid|otp_expired/i.test(text)) return { message: GENERIC_LINK_ERROR };
    if (error && (error.name === 'AuthRetryableFetchError' || error.name === 'TypeError' || /failed to fetch|network|fetch/i.test(text))) {
      return { message: 'Network problem: could not reach the account service. Check your connection and try again.', network: true };
    }
    if (/password/i.test(text) && /(least|characters|weak|pwned|common)/i.test(text)) {
      return { message: `Password was rejected: ${cleanText(message, 160)}` };
    }
    return { message: fallback };
  }

  function fail(message, extra) {
    return Object.assign({ success: false, error: message }, extra || {});
  }

  function notReady() {
    return client ? null : fail(configProblem, { configured: false });
  }

  async function safeCall(fn) {
    try {
      return await fn();
    } catch (err) {
      return { data: null, error: err };
    }
  }

  // ------------------------------------------------------------------ mapping
  function isoFromEpochSeconds(seconds) {
    return Number.isFinite(seconds) ? new Date(seconds * 1000).toISOString() : null;
  }

  /** The user record in the shape the rest of the app expects. */
  function mapUser(user) {
    const meta = (user && user.user_metadata) || {};
    const role = ROLES.includes(meta.role) ? meta.role : 'faculty';
    return {
      id: user.id,
      name: cleanText(meta.full_name, 120),
      email: user.email,
      school: cleanText(meta.school, 120),
      createdAt: user.created_at,
      role,
      rollNo: role === 'student' ? cleanText(meta.roll_no, 40) || null : null
    };
  }

  /** Session object compatible with the local accounts (AuthManager sessions), so the UI treats both the same. */
  function toSession(user, options = {}) {
    const mapped = mapUser(user);
    return {
      userId: mapped.id,
      name: mapped.name || mapped.email,
      email: mapped.email,
      role: mapped.role,
      roleLabel: ROLE_LABELS[mapped.role],
      institution: mapped.school || DEFAULT_INSTITUTION,
      rollNo: mapped.rollNo,
      signedInAt: options.signedInAt || new Date().toISOString(),
      expiresAt: options.expiresAt || null,
      remember: options.remember !== undefined ? !!options.remember : rememberPreference,
      token: 'supabase',
      provider: 'supabase'
    };
  }

  function sessionToApp(session) {
    return toSession(session.user, {
      expiresAt: isoFromEpochSeconds(session.expires_at),
      remember: rememberPreference
    });
  }

  // ------------------------------------------------------------------ setup
  /**
   * Creates the one shared Supabase client. Returns { configured, error }. Safe to call more than once; the
   * options are for tests (config, createClient) and default to js/supabase-config.js and the vendored SDK.
   */
  function init(options = {}) {
    const cfg = options.config || (typeof window !== 'undefined' && window.APEX_SUPABASE_CONFIG) || {};
    const url = String(cfg.url || '').trim();
    const key = String(cfg.publishableKey || '').trim();

    client = null;
    if (!url || !key) {
      configProblem = 'Cloud accounts are not set up yet. Add your Supabase project URL and publishable key to js/supabase-config.js (see SUPABASE_SETUP.md).';
      return { configured: false, error: configProblem };
    }
    const secureUrl = /^https:\/\//.test(url) || /^http:\/\/(127\.0\.0\.1|localhost)(:\d+)?(\/|$)/.test(url);
    if (!secureUrl) {
      configProblem = 'The Supabase URL must start with https:// (http is only accepted for a local Supabase on localhost).';
      return { configured: false, error: configProblem };
    }
    if (isServiceRoleKey(key)) {
      configProblem = 'That is a service-role (secret) key. Never put it in the browser: use the publishable key from Project Settings -> API Keys.';
      return { configured: false, error: configProblem };
    }
    const factory = options.createClient || (typeof window !== 'undefined' && window.supabase && window.supabase.createClient);
    if (typeof factory !== 'function') {
      configProblem = 'The Supabase SDK did not load. Check that js/vendor/supabase.umd.js is present.';
      return { configured: false, error: configProblem };
    }

    endpoint = { url: url.replace(/\/$/, ''), key };
    client = factory(url, key, {
      auth: {
        persistSession: true,
        autoRefreshToken: true,
        detectSessionInUrl: true,
        storageKey: AUTH_STORAGE_KEY,
        storage: createStorageAdapter()
      }
    });
    if (client && client.auth && typeof client.auth.onAuthStateChange === 'function') {
      client.auth.onAuthStateChange((event, session) => {
        if (event === 'PASSWORD_RECOVERY' && session && session.user) {
          writeRecoveryEmail(normalizeEmail(session.user.email));
          emit({ type: 'recovery', email: normalizeEmail(session.user.email) });
        } else if (event === 'SIGNED_OUT') {
          emit({ type: 'signed-out' });
        }
      });
    }
    configProblem = '';
    return { configured: true };
  }

  function isConfigured() {
    return !!client;
  }

  function configError() {
    return configProblem;
  }

  function onChange(listener) {
    if (typeof listener === 'function') listeners.push(listener);
  }

  function emit(event) {
    listeners.forEach((fn) => { try { fn(event); } catch (e) { /* a listener must not break auth */ } });
  }

  // ------------------------------------------------------------------ session
  /** Restores a signed-in cloud session on page load. Returns the app session, or null. */
  async function restore() {
    if (!client) return null;
    if (readRecoveryEmail()) return null; // a password reset is half-way: never resume it as a sign-in
    const { data, error } = await safeCall(() => client.auth.getSession());
    if (error || !data || !data.session || !data.session.user) return null;
    return sessionToApp(data.session);
  }

  /** The e-mail of a password reset whose link was opened but whose password is not yet changed, or null. */
  function pendingRecoveryEmail() {
    return readRecoveryEmail();
  }

  async function logout() {
    writeRecoveryEmail(null);
    if (client) await safeCall(() => client.auth.signOut({ scope: 'local' }));
    return { success: true };
  }

  // ------------------------------------------------------------------ the account's workspace (one private row)
  /**
   * Loads this account's workspace from the `workspaces` table (row-level security: only its own row is returned).
   * Resolves to { classData, tasks } or null for a brand-new account. Rejects with a sentence the user can read.
   */
  async function loadWorkspace() {
    const session = await currentSession();
    const { data } = await safeCall(() => client.auth.getSession());
    const token = data && data.session ? data.session.access_token : session.token;
    const res = await restCall(`/rest/v1/workspaces?select=data&user_id=eq.${encodeURIComponent(session.uid)}`, { token });
    const rows = await res.json();
    const row = Array.isArray(rows) ? rows[0] : null;
    return row && row.data && row.data.classData ? row.data : null;
  }

  /** Saves the workspace. Saves run one after another, so the newest state always wins. */
  let saveChain = Promise.resolve();
  function saveWorkspace(payload) {
    saveChain = saveChain.catch(() => {}).then(async () => {
      const session = await currentSession();
      const { data } = await safeCall(() => client.auth.getSession());
      const token = data && data.session ? data.session.access_token : session.token;
      await restCall("/rest/v1/workspaces?on_conflict=user_id", {
        token,
        method: "POST",
        headers: { Prefer: "resolution=merge-duplicates,return=minimal" },
        body: { user_id: session.uid, data: { classData: payload.classData, tasks: payload.tasks || [], preferences: payload.preferences || {} } }
      });
    });
    return saveChain;
  }

  /** The signed-in user's id and token, or a sentence saying the session has ended. */
  async function currentSession() {
    if (!client) throw new Error(configProblem);
    const { data } = await safeCall(() => client.auth.getSession());
    if (!data || !data.session || !data.session.user) {
      const err = new Error("Your session has ended. Please sign in again.");
      err.code = "no_session";
      throw err;
    }
    return { uid: data.session.user.id, token: data.session.access_token };
  }

  async function restCall(path, options = {}) {
    if (!endpoint.url) throw new Error(configProblem);
    let response;
    try {
      response = await fetch(endpoint.url + path, {
        method: options.method || "GET",
        headers: Object.assign({
          apikey: endpoint.key,
          Authorization: "Bearer " + (options.token || endpoint.key),
          "Content-Type": "application/json"
        }, options.headers || {}),
        body: options.body ? JSON.stringify(options.body) : undefined
      });
    } catch (e) {
      throw new Error("Network problem: your workspace could not be reached. Check your connection; your work is kept on screen.");
    }
    if (!response.ok) {
      const text = await response.clone().text().catch(() => "");
      throw new Error(workspaceProblem(response.status, text));
    }
    return response;
  }

  /** Says what the database answered, in plain words: missing grants, a missing table, a session, or something else. */
  function workspaceProblem(status, text) {
    if (/42501|permission denied/i.test(text)) {
      return "Your workspace could not be saved: the database permissions for the workspaces table are missing. Run supabase/migrations/20261205000000_workspace_grants.sql in the Supabase SQL Editor (see SUPABASE_SETUP.md).";
    }
    if (status === 404 || /PGRST205|42P01|does not exist/i.test(text)) {
      return "The workspaces table is not set up yet. Run supabase/schema.sql once in the Supabase SQL Editor (see SUPABASE_SETUP.md).";
    }
    if (status === 401 || /JWT expired|invalid JWT/i.test(text)) {
      return "Your session has ended. Please sign in again.";
    }
    return "The workspace could not be loaded or saved. Please try again; your work is kept on screen.";
  }

  // ------------------------------------------------------------------ sign-up and sign-in
  /**
   * Creates the cloud account. Supabase e-mails a welcome message with a confirmation link to this site (the
   * Confirm sign up template, supabase/templates/confirmation.html). The account is not signed in until that
   * link is opened (or until Supabase's confirmation is turned off).
   */
  async function register({ name, email, password, role = 'faculty', institution, rollNo, remember = true } = {}) {
    const blocked = notReady();
    if (blocked) return blocked;
    const cleanName = cleanText(name, 120);
    if (cleanName.length < 2) return fail('Full name must be at least 2 characters.');
    const cleanEmail = normalizeEmail(email);
    if (!isValidEmail(cleanEmail)) return fail('Please enter a valid email address.');
    const addressCheck = signUpEmailChecks().check(cleanEmail);
    if (!addressCheck.ok) return fail(addressCheck.message);
    const problem = passwordProblem(password);
    if (problem) return fail(problem);
    if (!ROLES.includes(role)) return fail('Please choose a valid account type.');

    const metadata = {
      full_name: cleanName,
      role,
      school: cleanText(institution, 120) || DEFAULT_INSTITUTION,
      roll_no: role === 'student' ? cleanText(rollNo, 40) : ''
    };
    setRemember(remember);
    const { data, error } = await safeCall(() => client.auth.signUp({ email: cleanEmail, password, options: { data: metadata } }));
    if (error) {
      const described = describeError(error, 'We could not create your account right now. Please try again.');
      return fail(described.message, { rateLimited: described.rateLimited, retryAfter: described.retryAfter });
    }
    // Supabase answers an address that already has an account with a user that has no identities. Say the same thing
    // in both cases so the form cannot be used to find out which addresses have accounts.
    const existing = data && data.user && Array.isArray(data.user.identities) && data.user.identities.length === 0;
    const needsConfirmation = !(data && data.session) || existing;
    if (data && data.session && !existing) {
      return { success: true, email: cleanEmail, needsConfirmation: false, session: sessionToApp(data.session), user: mapUser(data.session.user), message: 'Your account is ready.' };
    }
    return {
      success: true,
      email: cleanEmail,
      needsConfirmation,
      session: null,
      user: null,
      message: "Welcome to Apex Grade Studio! We've sent a confirmation link to your email. Open it to finish creating your account. The link works once and expires after one hour."
    };
  }

  /** Confirms the account from the e-mailed link (token_hash). On success the account is signed in. */
  async function verifySignupLink({ tokenHash, remember = true } = {}) {
    const blocked = notReady();
    if (blocked) return blocked;
    const token = String(tokenHash || '').trim();
    if (!LINK_TOKEN.test(token)) return fail(GENERIC_LINK_ERROR, { invalidLink: true });
    setRemember(remember);
    const { data, error } = await safeCall(() => client.auth.verifyOtp({ token_hash: token, type: 'email' }));
    if (error || !data || !data.session) {
      return fail(describeError(error, GENERIC_LINK_ERROR).message, { invalidLink: true });
    }
    return { success: true, email: normalizeEmail(data.session.user.email), session: sessionToApp(data.session), message: 'Your email is confirmed. Welcome!' };
  }

  async function resendSignupLink(email) {
    const blocked = notReady();
    if (blocked) return blocked;
    const cleanEmail = normalizeEmail(email);
    if (!isValidEmail(cleanEmail)) return fail('Please enter a valid email address.');
    const { error } = await safeCall(() => client.auth.resend({ type: 'signup', email: cleanEmail }));
    if (error) {
      const described = describeError(error, 'We could not send a new link right now. Please try again shortly.');
      return fail(described.message, { throttled: !!described.rateLimited, retryAfter: described.retryAfter });
    }
    return { success: true, email: cleanEmail, cooldownSeconds: RESEND_COOLDOWN_SECONDS, message: 'A new confirmation link was sent. The previous link no longer works.' };
  }

  async function login({ email, password, remember = true } = {}) {
    const blocked = notReady();
    if (blocked) return blocked;
    const cleanEmail = normalizeEmail(email);
    if (!cleanEmail || !password) return fail('Please enter both your email address and password.');
    if (cleanEmail.length > 254 || String(password).length > 1024) return fail('That email address or password is too long.');
    setRemember(remember);
    const { data, error } = await safeCall(() => client.auth.signInWithPassword({ email: cleanEmail, password }));
    if (error) {
      const described = describeError(error, 'Sign-in failed. Please try again.');
      return fail(described.message, { needsConfirmation: !!described.unconfirmed, email: cleanEmail, throttled: !!described.rateLimited, retryAfter: described.retryAfter });
    }
    if (!data || !data.session) return fail('Sign-in failed. Please try again.');
    return { success: true, session: sessionToApp(data.session), email: cleanEmail };
  }

  // ------------------------------------------------------------------ password recovery (three steps)
  /** Step 1: e-mail a reset link. The answer is the same whether or not the address has an account. */
  async function requestPasswordReset(email) {
    const blocked = notReady();
    if (blocked) return blocked;
    const cleanEmail = normalizeEmail(email);
    if (!isValidEmail(cleanEmail)) return fail('Please enter a valid email address.');
    const { error } = await safeCall(() => client.auth.resetPasswordForEmail(cleanEmail));
    if (error) {
      const described = describeError(error, 'We could not send a reset link right now. Please try again shortly.');
      return fail(described.message, { throttled: !!described.rateLimited, retryAfter: described.retryAfter });
    }
    return { success: true, email: cleanEmail, cooldownSeconds: RESEND_COOLDOWN_SECONDS, message: GENERIC_RESET_MESSAGE };
  }

  /** Step 2: the reset link is exchanged for a recovery session that can only change the password. */
  async function verifyPasswordResetLink({ tokenHash } = {}) {
    const blocked = notReady();
    if (blocked) return blocked;
    const token = String(tokenHash || '').trim();
    if (!LINK_TOKEN.test(token)) return fail(GENERIC_LINK_ERROR, { invalidLink: true });
    setRemember(false); // the recovery session lives in this tab only
    const { data, error } = await safeCall(() => client.auth.verifyOtp({ token_hash: token, type: 'recovery' }));
    if (error) {
      const described = describeError(error, GENERIC_LINK_ERROR);
      return fail(described.message, { invalidLink: true, throttled: !!described.rateLimited, retryAfter: described.retryAfter });
    }
    if (!data || !data.session || !data.session.user) return fail('Could not start the password reset. Please request a new link.', { invalidLink: true });
    const email = normalizeEmail(data.session.user.email);
    writeRecoveryEmail(email);
    return { success: true, email, message: 'Your reset link is confirmed. Choose your new password.' };
  }

  /** Step 3: change the password, only after step 2 succeeded in this tab. Then sign the recovery session out. */
  async function completePasswordReset(newPassword) {
    const blocked = notReady();
    if (blocked) return blocked;
    const recoveryEmail = readRecoveryEmail();
    if (!recoveryEmail) return fail('Please open the reset link from your email first.', { needsVerification: true });
    const problem = passwordProblem(newPassword);
    if (problem) return fail(problem);
    const { data: sessionData } = await safeCall(() => client.auth.getSession());
    if (!sessionData || !sessionData.session) {
      writeRecoveryEmail(null);
      return fail('Your reset link has expired. Please request a new link.', { needsVerification: true });
    }
    const { error } = await safeCall(() => client.auth.updateUser({ password: newPassword }));
    if (error) return fail(describeError(error, 'We could not update your password. Please try again.').message);
    await logout(); // ends the recovery session and clears the recovery marker
    return { success: true, email: recoveryEmail, message: 'Your password has been successfully updated. You can now sign in using your new password.' };
  }

  /** Leaves the reset without changing anything (Back to sign in during step 3). */
  async function cancelPasswordReset() {
    if (!readRecoveryEmail()) return { success: true };
    return logout();
  }

  // ------------------------------------------------------------------ signed-in account actions
  /** Re-checks the current password by signing in again. Supabase also requires it for password changes. */
  async function reauthenticate(email, currentPassword) {
    const { data, error } = await safeCall(() => client.auth.signInWithPassword({ email, password: currentPassword }));
    if (error || !data || !data.session) {
      const described = describeError(error, 'Your current password is incorrect.');
      return fail(described.message === 'The email address or password is incorrect.' ? 'Your current password is incorrect.' : described.message, { throttled: !!described.rateLimited });
    }
    return { success: true };
  }

  async function currentCloudUser() {
    const { data } = await safeCall(() => client.auth.getSession());
    return data && data.session && data.session.user ? data.session.user : null;
  }

  async function changePassword({ currentPassword, newPassword } = {}) {
    const blocked = notReady();
    if (blocked) return blocked;
    const user = await currentCloudUser();
    if (!user) return fail('Please sign in first.');
    if (!currentPassword) return fail('Enter your current password.');
    const problem = passwordProblem(newPassword);
    if (problem) return fail(problem);
    if (currentPassword === newPassword) return fail('Choose a new password that is different from the current one.');
    const auth = await reauthenticate(user.email, currentPassword);
    if (!auth.success) return auth;
    const { error } = await safeCall(() => client.auth.updateUser({ password: newPassword }));
    if (error) return fail(describeError(error, 'We could not change your password. Please try again.').message);
    return { success: true, message: 'Your password has been changed.' };
  }

  /**
   * Permanently deletes the signed-in cloud account. The deletion itself runs in the `delete-account` Edge
   * Function, which takes the user from the caller's verified JWT (never from the request body) and uses the
   * service-role key that exists only on the server.
   */
  async function deleteAccount({ password } = {}) {
    const blocked = notReady();
    if (blocked) return blocked;
    const user = await currentCloudUser();
    if (!user) return fail('Please sign in first.');
    if (!password) return fail('Enter your password to confirm.');
    const auth = await reauthenticate(user.email, password);
    if (!auth.success) return auth;
    const { data, error } = await safeCall(() => client.functions.invoke('delete-account', { body: {} }));
    if (error || !data || data.success !== true) {
      return fail('Account deletion is not available yet. Deploy the delete-account Edge Function (see SUPABASE_SETUP.md) and try again.');
    }
    await logout();
    return { success: true, userId: user.id, email: normalizeEmail(user.email), message: 'Your cloud account has been deleted.' };
  }

  return {
    init,
    isConfigured,
    configError,
    onChange,
    setRemember,
    normalizeEmail,
    passwordProblem,
    evaluatePasswordStrength,
    describeError,
    mapUser,
    toSession,
    restore,
    loadWorkspace,
    saveWorkspace,
    whenSaved: () => saveChain.catch(() => {}),
    pendingRecoveryEmail,
    logout,
    register,
    linkFromQuery,
    verifySignupLink,
    resendSignupLink,
    login,
    requestPasswordReset,
    verifyPasswordResetLink,
    completePasswordReset,
    cancelPasswordReset,
    changePassword,
    deleteAccount,
    GENERIC_RESET_MESSAGE,
    GENERIC_LINK_ERROR,
    RESEND_COOLDOWN_SECONDS
  };
})();

if (typeof module !== 'undefined' && module.exports) {
  module.exports = CloudAuth;
}
