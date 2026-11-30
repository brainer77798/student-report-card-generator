/**
 * Student Grade & Report Card Generator
 * Enterprise Authentication & Security Module (auth.js)
 * 
 * Provides:
 * - Real-world SHA-256 cryptographic password hashing
 * - User account creation (Sign Up) with password complexity checks
 * - Secure Login (Sign In) with session tokens & "Remember Me"
 * - Multi-role access control (Faculty/Teacher, Student, Administrator)
 * - Two-factor & Email OTP Verification (6-digit security codes)
 * - Forgot Password & Self-Service Password Reset flow
 * - Pre-seeded demo credentials for instant evaluation
 * - Cross-environment support (Browser LocalStorage + Node.js memory fallback)
 *
 * This is the LOCAL account store that existed before cloud accounts. New accounts are created in Supabase
 * (js/cloud-auth.js); these records keep working for existing users, can be upgraded to a cloud account
 * (js/account.js) and are kept as a backup after the upgrade (`migratedTo` marks the move).
 */

const AuthManager = (() => {
  // True only in a real browser page: touching the bare `localStorage` global in Node 25+ prints an ExperimentalWarning
  const hasWebStorage = (name) => { try { return typeof window !== 'undefined' && !!window[name]; } catch (e) { return false; } };
  const STORAGE_USERS_KEY = 'gradeapp_auth_users_v2';
  const STORAGE_SESSION_KEY = 'gradeapp_auth_session_v2';
  const STORAGE_OTP_KEY = 'gradeapp_auth_otps_v2';

  const MAX_LOGIN_ATTEMPTS = 5;              // wrong passwords before a temporary lock
  const LOGIN_LOCK_MS = 5 * 60 * 1000;
  const SESSION_REMEMBER_MS = 30 * 24 * 60 * 60 * 1000;  // "remember me": 30 days
  const SESSION_TEMPORARY_MS = 12 * 60 * 60 * 1000;      // otherwise: this tab only, 12 h at most
  const PBKDF2_ITERATIONS = 100000;
  const HASH_ALGO = 'pbkdf2-sha256';
  const ALLOWED_ROLES = ['student', 'faculty', 'admin'];
  const settings = { resendCooldownMs: 30 * 1000 };

  /**
   * Test hook: configure({ resendCooldownMs }) changes how soon a new code may be requested.
   */
  function configure(options = {}) {
    if (typeof options.resendCooldownMs === 'number') settings.resendCooldownMs = Math.max(0, options.resendCooldownMs);
  }

  // Safe Cross-Environment Storage Adapter
  const memoryStore = {};
  const tabMemory = {};
  // Per-tab storage for sessions created without "remember me" (sessionStorage in a browser)
  const tabStorage = {
    getItem: (key) => {
      if (hasWebStorage('sessionStorage')) {
        try { return window.sessionStorage.getItem(key); } catch (e) {}
      }
      return tabMemory[key] || null;
    },
    setItem: (key, val) => {
      if (hasWebStorage('sessionStorage')) {
        try { window.sessionStorage.setItem(key, val); return; } catch (e) {}
      }
      tabMemory[key] = String(val);
    },
    removeItem: (key) => {
      if (hasWebStorage('sessionStorage')) {
        try { window.sessionStorage.removeItem(key); } catch (e) {}
      }
      delete tabMemory[key];
    }
  };
  const storage = {
    getItem: (key) => {
      if (hasWebStorage('localStorage')) {
        try { return window.localStorage.getItem(key); } catch (e) {}
      }
      return memoryStore[key] || null;
    },
    setItem: (key, val) => {
      if (hasWebStorage('localStorage')) {
        try { window.localStorage.setItem(key, val); return; } catch (e) {}
      }
      memoryStore[key] = String(val);
    },
    removeItem: (key) => {
      if (hasWebStorage('localStorage')) {
        try { window.localStorage.removeItem(key); return; } catch (e) {}
      }
      delete memoryStore[key];
    }
  };

  // Pre-seeded authentic demo accounts
  // Password for all three demo accounts is "Password123!"
  const DEFAULT_ACCOUNTS = [
    {
      id: 'usr_teacher_01',
      name: 'Prof. Marcus Holloway',
      email: 'teacher@apex.edu',
      role: 'faculty',
      roleLabel: 'Faculty / Teacher',
      institution: 'Apex International Academy',
      salt: 's_teacher_882',
      passwordHash: '8aac92a165e5aa6f1919e3e5fd4c1bfccb2b2f33884e1d261433f26ecffbeeda',
      isVerified: true,
      createdAt: '2026-01-15T08:00:00.000Z'
    },
    {
      id: 'usr_admin_01',
      name: 'Dr. Evelyn Vance, Ph.D.',
      email: 'admin@apex.edu',
      role: 'admin',
      roleLabel: 'School Administrator',
      institution: 'Apex International Academy',
      salt: 's_admin_914',
      passwordHash: '29759d1dfdb24b56a9e39b7bb00e11aebeceef3b6c3cce1f02645b72c8739c1a',
      isVerified: true,
      createdAt: '2026-01-10T08:00:00.000Z'
    },
    {
      id: 'usr_student_01',
      name: 'Alexander Chen',
      email: 'student@apex.edu',
      role: 'student',
      roleLabel: 'Student Candidate',
      institution: 'Apex International Academy',
      rollNo: '2026-CS-101',
      salt: 's_student_441',
      passwordHash: 'bbb241b1027ced5b1f68097fdd275856e14113e2b59246599a420324d7bff3db',
      isVerified: true,
      createdAt: '2026-02-01T08:00:00.000Z'
    }
  ];

  /**
   * Helper: Hash string with salt using Web Crypto API or Node crypto
   */
  async function hashPassword(password, salt) {
    const text = `${salt}:${password}:apex_security_token_2026`;
    if (typeof crypto !== 'undefined' && crypto.subtle) {
      const msgUint8 = new TextEncoder().encode(text);
      const hashBuffer = await crypto.subtle.digest('SHA-256', msgUint8);
      const hashArray = Array.from(new Uint8Array(hashBuffer));
      return hashArray.map(b => b.toString(16).padStart(2, '0')).join('');
    } else {
      const nodeCrypto = require('crypto');
      return nodeCrypto.createHash('sha256').update(text).digest('hex');
    }
  }

  /**
   * Cryptographically secure randomness (Web Crypto in browsers, Node crypto in tests).
   */
  function randomBytesHex(byteLength) {
    if (typeof crypto !== 'undefined' && crypto.getRandomValues) {
      const buf = new Uint8Array(byteLength);
      crypto.getRandomValues(buf);
      return Array.from(buf).map(b => b.toString(16).padStart(2, '0')).join('');
    }
    return require('crypto').randomBytes(byteLength).toString('hex');
  }

  function secureRandomInt(min, max) {
    const range = max - min;
    if (typeof crypto !== 'undefined' && crypto.getRandomValues) {
      const buf = new Uint32Array(1);
      const limit = Math.floor(0x100000000 / range) * range;
      let value;
      do {
        crypto.getRandomValues(buf);
        value = buf[0];
      } while (value >= limit);
      return min + (value % range);
    }
    return require('crypto').randomInt(min, max);
  }

  function generateSalt() {
    return 'salt_' + randomBytesHex(8);
  }

  function toHex(bytes) {
    return Array.from(new Uint8Array(bytes)).map(b => b.toString(16).padStart(2, '0')).join('');
  }

  /**
   * Slow, salted password hash (PBKDF2-HMAC-SHA256, 100k iterations). The old single SHA-256 pass is kept
   * only to verify legacy records, which are upgraded the next time their owner signs in.
   */
  async function derivePasswordHash(password, salt) {
    if (typeof crypto !== 'undefined' && crypto.subtle) {
      const key = await crypto.subtle.importKey('raw', new TextEncoder().encode(password), 'PBKDF2', false, ['deriveBits']);
      const bits = await crypto.subtle.deriveBits(
        { name: 'PBKDF2', hash: 'SHA-256', salt: new TextEncoder().encode(salt), iterations: PBKDF2_ITERATIONS },
        key,
        256
      );
      return toHex(bits);
    }
    return require('crypto').pbkdf2Sync(password, salt, PBKDF2_ITERATIONS, 32, 'sha256').toString('hex');
  }

  function constantTimeEqual(a, b) {
    if (typeof a !== 'string' || typeof b !== 'string' || a.length !== b.length) return false;
    let diff = 0;
    for (let i = 0; i < a.length; i++) diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
    return diff === 0;
  }

  async function verifyPassword(user, password) {
    if (user.hashAlgo === HASH_ALGO) {
      return constantTimeEqual(await derivePasswordHash(password, user.salt), user.passwordHash);
    }
    return constantTimeEqual(await hashPassword(password, user.salt), user.passwordHash); // legacy record
  }

  /**
   * Same rule as the Streamlit edition: 8-128 characters and at least one of mixed case, a digit or a symbol.
   * Returns an error message, or null when the password is acceptable.
   */
  function validatePassword(password) {
    const pw = typeof password === 'string' ? password : '';
    if (pw.length < 8) return 'Password must be at least 8 characters long.';
    if (pw.length > 128) return 'Password must be at most 128 characters long.';
    const variety = [/[A-Z]/.test(pw) && /[a-z]/.test(pw), /[0-9]/.test(pw), /[^A-Za-z0-9]/.test(pw)].filter(Boolean).length;
    if (variety < 1) return 'Please mix upper- and lower-case letters, numbers or symbols (for example "Summer2026!").';
    return null;
  }

  function getUsers() {
    try {
      const saved = storage.getItem(STORAGE_USERS_KEY);
      if (saved) {
        const parsed = JSON.parse(saved);
        if (Array.isArray(parsed) && parsed.length > 0) return parsed;
      }
    } catch (e) {}
    saveUsers(DEFAULT_ACCOUNTS);
    return JSON.parse(JSON.stringify(DEFAULT_ACCOUNTS));
  }

  function saveUsers(users) {
    try {
      storage.setItem(STORAGE_USERS_KEY, JSON.stringify(users));
    } catch (e) {}
  }

  function evaluatePasswordStrength(password) {
    if (!password) return { score: 0, label: 'None', color: '#94a3b8', percentage: 0 };
    let score = 0;
    if (password.length >= 8) score++;
    if (password.length >= 12) score++;
    if (/[A-Z]/.test(password) && /[a-z]/.test(password)) score++;
    if (/[0-9]/.test(password)) score++;
    if (/[^A-Za-z0-9]/.test(password)) score++;

    const clamped = Math.min(4, Math.max(1, score));
    const tiers = [
      { score: 1, label: 'Weak', color: '#ef4444', percentage: 25 },
      { score: 2, label: 'Fair', color: '#f59e0b', percentage: 50 },
      { score: 3, label: 'Good', color: '#3b82f6', percentage: 75 },
      { score: 4, label: 'Strong', color: '#10b981', percentage: 100 }
    ];
    return tiers[clamped - 1];
  }

  /**
   * Sends a freshly issued code through the e-mail gateway and reports what really happened
   * (live / demo / failed). Never throws.
   */
  async function dispatchOTP({ purpose, user, email, code, expiryMinutes = 10 }) {
    let service = typeof EmailService !== 'undefined' ? EmailService : null;
    if (!service && typeof require !== 'undefined') {
      try { service = require('./emailService.js'); } catch (e) {}
    }
    if (!service || !service.sendVerificationEmail) {
      return { success: false, delivered: false, mode: 'failed', error: 'The e-mail service module is not loaded.' };
    }
    try {
      return await service.sendVerificationEmail({
        purpose,
        recipientEmail: email,
        recipientName: user && user.name,
        verificationCode: code,
        expiryMinutes,
        institution: (user && user.institution) || 'Apex International Academy'
      });
    } catch (err) {
      return { success: false, delivered: false, mode: 'failed', error: String((err && err.message) || err) };
    }
  }

  async function signIn(email, password, rememberMe = true) {
    const cleanEmail = (email || '').trim().toLowerCase();
    if (!cleanEmail || !password) {
      return { success: false, error: 'Please enter both your email address and password.' };
    }

    if (cleanEmail.length > 254 || password.length > 1024) {
      return { success: false, error: 'That email address or password is too long.' };
    }

    const users = getUsers();
    const user = users.find(u => u.email.toLowerCase() === cleanEmail);
    if (!user) {
      return { success: false, error: 'No account found with this email address. Please check spelling or create an account.' };
    }
    if (user.migratedTo) {
      return { success: false, migrated: true, error: 'This account now signs in as a cloud account. Use the same email and your cloud password.' };
    }

    const now = Date.now();
    if (user.lockedUntil && now < user.lockedUntil) {
      const minutes = Math.ceil((user.lockedUntil - now) / 60000);
      return { success: false, locked: true, error: `Too many failed attempts. Try again in about ${minutes} minute${minutes === 1 ? '' : 's'}, or use "Forgot Password".` };
    }

    if (!(await verifyPassword(user, password))) {
      user.failedAttempts = (user.failedAttempts || 0) + 1;
      if (user.failedAttempts >= MAX_LOGIN_ATTEMPTS) {
        user.failedAttempts = 0;
        user.lockedUntil = now + LOGIN_LOCK_MS;
        saveUsers(users);
        return { success: false, locked: true, error: `Too many failed attempts. This account is locked for ${LOGIN_LOCK_MS / 60000} minutes. You can also use "Forgot Password".` };
      }
      saveUsers(users);
      const left = MAX_LOGIN_ATTEMPTS - user.failedAttempts;
      return { success: false, error: `Incorrect password (${left} attempt${left === 1 ? '' : 's'} left before a temporary lock). You can also use "Forgot Password".` };
    }

    // correct password: clear the failure counter and upgrade a legacy SHA-256 record to PBKDF2
    user.failedAttempts = 0;
    user.lockedUntil = null;
    if (user.hashAlgo !== HASH_ALGO) {
      user.salt = generateSalt();
      user.passwordHash = await derivePasswordHash(password, user.salt);
      user.hashAlgo = HASH_ALGO;
    }
    saveUsers(users);

    if (!user.isVerified) {
      const recent = recentOTP(user.email, 'email_verification');
      if (recent) {
        return {
          success: false,
          requiresVerification: true,
          throttled: true,
          email: user.email,
          otpCode: null,
          delivery: { success: true, delivered: false, mode: 'throttled' },
          error: 'A verification code was sent a moment ago. Check your inbox (and spam folder), or request a new one shortly.'
        };
      }
      const otp = issueOTP(user.email, 'email_verification');
      const delivery = await dispatchOTP({ purpose: 'email_verification', user, email: user.email, code: otp.code });
      return {
        success: false,
        requiresVerification: true,
        email: user.email,
        otpCode: otp.code,
        delivery,
        error: 'Your email address is pending verification. A new 6-digit code has been issued.'
      };
    }

    const lifetime = rememberMe ? SESSION_REMEMBER_MS : SESSION_TEMPORARY_MS;
    const session = buildSession(user, {
      signedInAt: new Date().toISOString(),
      expiresAt: new Date(now + lifetime).toISOString(),
      remember: !!rememberMe,
      token: 'tok_' + randomBytesHex(16)
    });
    const target = rememberMe ? storage : tabStorage;
    const other = rememberMe ? tabStorage : storage;
    try {
      other.removeItem(STORAGE_SESSION_KEY);
      target.setItem(STORAGE_SESSION_KEY, JSON.stringify(session));
    } catch (e) {}

    return { success: true, user: session };
  }

  /**
   * Session object built from the live user record, so a renamed or demoted account is reflected immediately.
   */
  function buildSession(user, base) {
    return {
      userId: user.id,
      name: user.name,
      email: user.email,
      role: user.role,
      roleLabel: user.roleLabel || (user.role === 'faculty' ? 'Faculty / Teacher' : user.role === 'admin' ? 'School Administrator' : 'Student Candidate'),
      institution: user.institution || 'Apex International Academy',
      rollNo: user.rollNo || null,
      signedInAt: base.signedInAt,
      expiresAt: base.expiresAt,
      remember: !!base.remember,
      token: base.token
    };
  }

  async function signUp(userData) {
    const { name, email, password, role = 'faculty', institution, rollNo } = userData;

    const cleanName = (name || '').trim();
    if (cleanName.length < 2) {
      return { success: false, error: 'Full Name must be at least 2 characters.' };
    }
    if (cleanName.length > 120) {
      return { success: false, error: 'Full Name must be at most 120 characters.' };
    }
    const cleanEmail = (email || '').trim().toLowerCase();
    if (!cleanEmail || cleanEmail.length > 254 || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(cleanEmail)) {
      return { success: false, error: 'Please enter a valid email address.' };
    }
    const passwordProblem = validatePassword(password);
    if (passwordProblem) {
      return { success: false, error: passwordProblem };
    }
    if (!ALLOWED_ROLES.includes(role)) {
      return { success: false, error: 'Please choose a valid account type.' };
    }
    const cleanInstitution = ((institution || '').trim() || 'Apex International Academy').slice(0, 120);
    const cleanRoll = (rollNo || '').trim().slice(0, 40);

    const users = getUsers();
    const existingIndex = users.findIndex(u => u.email.toLowerCase() === cleanEmail);
    if (existingIndex !== -1 && users[existingIndex].isVerified) {
      return { success: false, error: 'An account with this email address already exists. Please sign in.' };
    }
    // An address that was registered but never verified is not "taken": whoever can read that inbox wins.
    // (Otherwise anyone could squat on somebody else's email address.)

    const salt = generateSalt();
    const passwordHash = await derivePasswordHash(password, salt);

    const newUser = {
      id: 'usr_' + randomBytesHex(8),
      name: cleanName,
      email: cleanEmail,
      role,
      roleLabel: role === 'admin' ? 'School Administrator' : role === 'student' ? 'Student Candidate' : 'Faculty / Teacher',
      institution: cleanInstitution,
      rollNo: role === 'student' ? (cleanRoll || `2026-${secureRandomInt(100, 1000)}`) : null,
      salt,
      passwordHash,
      hashAlgo: HASH_ALGO,
      failedAttempts: 0,
      lockedUntil: null,
      isVerified: false,
      createdAt: new Date().toISOString()
    };

    if (existingIndex !== -1) users[existingIndex] = newUser; else users.push(newUser);
    saveUsers(users);

    const otp = issueOTP(cleanEmail, 'email_verification');
    const delivery = await dispatchOTP({ purpose: 'email_verification', user: newUser, email: cleanEmail, code: otp.code });

    return {
      success: true,
      requiresVerification: true,
      email: cleanEmail,
      otpCode: otp.code,
      delivery,
      message: 'Account successfully registered! Please enter the 6-digit verification code.'
    };
  }

  function issueOTP(email, purpose = 'password_reset') {
    const code = secureRandomInt(100000, 1000000).toString();
    const expiresAt = Date.now() + (10 * 60 * 1000); // 10 minutes

    let otps = {};
    try {
      const saved = storage.getItem(STORAGE_OTP_KEY);
      if (saved) otps = JSON.parse(saved);
    } catch (e) {
      otps = {};
    }

    otps[email.toLowerCase()] = { code, purpose, expiresAt, issuedAt: Date.now(), attempts: 0 };
    storage.setItem(STORAGE_OTP_KEY, JSON.stringify(otps));

    return { code, expiresAt };
  }

  const MAX_OTP_ATTEMPTS = 5;

  /**
   * The unexpired code of this purpose that was issued within the resend cooldown, if any.
   * Used to stop code spam (every code can be a real email) without blocking legitimate retries.
   */
  function recentOTP(email, purpose) {
    if (settings.resendCooldownMs <= 0) return null;
    try {
      const saved = storage.getItem(STORAGE_OTP_KEY);
      const entry = saved ? JSON.parse(saved)[String(email).toLowerCase()] : null;
      if (entry && entry.purpose === purpose && Date.now() < entry.expiresAt && Date.now() - (entry.issuedAt || 0) < settings.resendCooldownMs) return entry;
    } catch (e) {}
    return null;
  }

  function cooldownSeconds(entry) {
    return Math.max(1, Math.ceil((settings.resendCooldownMs - (Date.now() - (entry.issuedAt || 0))) / 1000));
  }

  function clearOTP(email) {
    try {
      const saved = storage.getItem(STORAGE_OTP_KEY);
      if (!saved) return;
      const otps = JSON.parse(saved);
      delete otps[email.toLowerCase()];
      storage.setItem(STORAGE_OTP_KEY, JSON.stringify(otps));
    } catch (e) {}
  }

  /**
   * Checks a 6-digit code without consuming it. When expectedPurpose is given the
   * code must have been issued for that purpose (a sign-up code cannot reset a password).
   * Wrong guesses are counted and the code is revoked after MAX_OTP_ATTEMPTS.
   */
  function verifyOTP(email, inputCode, expectedPurpose) {
    try {
      const saved = storage.getItem(STORAGE_OTP_KEY);
      if (!saved) return { valid: false, error: 'No verification code found. Please request a new code.' };
      const otps = JSON.parse(saved);
      const key = (email || '').toLowerCase();
      const entry = otps[key];
      if (!entry) return { valid: false, error: 'No active verification code for this account.' };
      if (expectedPurpose && entry.purpose !== expectedPurpose) {
        return { valid: false, error: 'No active verification code for this action. Please request a new code.' };
      }
      if (Date.now() > entry.expiresAt) {
        return { valid: false, error: 'Verification code has expired. Please request a fresh code.' };
      }
      if (entry.code !== (inputCode || '').trim()) {
        entry.attempts = (entry.attempts || 0) + 1;
        if (entry.attempts >= MAX_OTP_ATTEMPTS) {
          delete otps[key];
          storage.setItem(STORAGE_OTP_KEY, JSON.stringify(otps));
          return { valid: false, error: 'Too many incorrect attempts. Please request a new code.' };
        }
        storage.setItem(STORAGE_OTP_KEY, JSON.stringify(otps));
        return { valid: false, error: 'Invalid verification code. Please check your 6-digit entry.' };
      }

      return { valid: true, purpose: entry.purpose };
    } catch (e) {
      return { valid: false, error: 'Verification system error.' };
    }
  }

  function confirmEmailVerification(email, inputCode) {
    const result = verifyOTP(email, inputCode, 'email_verification');
    if (!result.valid) return { success: false, error: result.error };

    const users = getUsers();
    const user = users.find(u => u.email.toLowerCase() === email.toLowerCase());
    if (!user) return { success: false, error: 'Account not found.' };

    user.isVerified = true;
    saveUsers(users);
    clearOTP(email); // codes are single-use

    return { success: true, message: 'Email successfully verified! You can now sign in.' };
  }

  /**
   * Initiate Forgot Password with Third-Party Email Service Dispatch
   */
  async function requestPasswordReset(email) {
    const cleanEmail = (email || '').trim().toLowerCase();
    if (!cleanEmail) return { success: false, error: 'Please enter your registered email address.' };

    const users = getUsers();
    const user = users.find(u => u.email.toLowerCase() === cleanEmail);
    if (!user) {
      return { success: false, error: 'No account exists with this email address. Please check spelling.' };
    }

    const recent = recentOTP(cleanEmail, 'password_reset');
    if (recent) {
      return { success: false, throttled: true, error: `A reset code was sent a moment ago. Check your inbox, or wait ${cooldownSeconds(recent)} seconds to request another.` };
    }

    // Generate 6-digit cryptographic security code
    const otp = issueOTP(cleanEmail, 'password_reset');

    const emailDelivery = await dispatchOTP({ purpose: 'password_reset', user, email: cleanEmail, code: otp.code });

    return {
      success: true,
      email: cleanEmail,
      otpCode: otp.code,
      delivery: emailDelivery,
      message: emailDelivery && emailDelivery.delivered
        ? `A verification code was emailed to ${cleanEmail}.`
        : `No email could be sent to ${cleanEmail} (${(emailDelivery && (emailDelivery.error || emailDelivery.details)) || 'no email provider configured'}).`
    };
  }

  /**
   * Issues and sends a new code for an in-progress verification or password reset. The previous code stops
   * working (issueOTP overwrites it).
   */
  async function resendCode(email, purpose = 'email_verification') {
    const cleanEmail = (email || '').trim().toLowerCase();
    const user = getUsers().find(u => u.email.toLowerCase() === cleanEmail);
    if (!user) return { success: false, error: 'No account exists with this email address.' };
    if (purpose === 'email_verification' && user.isVerified) {
      return { success: false, error: 'This account is already verified. Please sign in.' };
    }
    const safePurpose = purpose === 'password_reset' ? 'password_reset' : 'email_verification';
    const recent = recentOTP(cleanEmail, safePurpose);
    if (recent) {
      return { success: false, throttled: true, error: `Please wait ${cooldownSeconds(recent)} seconds before requesting another code.` };
    }
    const otp = issueOTP(cleanEmail, safePurpose);
    const delivery = await dispatchOTP({ purpose: safePurpose, user, email: cleanEmail, code: otp.code });
    return { success: true, email: cleanEmail, otpCode: otp.code, delivery };
  }

  async function resetPassword(email, inputCode, newPassword) {
    const result = verifyOTP(email, inputCode, 'password_reset');
    if (!result.valid) return { success: false, error: result.error };

    const passwordProblem = validatePassword(newPassword);
    if (passwordProblem) {
      return { success: false, error: passwordProblem.replace('Password', 'New password') };
    }

    const users = getUsers();
    const user = users.find(u => u.email.toLowerCase() === email.toLowerCase());
    if (!user) return { success: false, error: 'Account not found.' };

    user.salt = generateSalt();
    user.passwordHash = await derivePasswordHash(newPassword, user.salt);
    user.hashAlgo = HASH_ALGO;
    user.failedAttempts = 0;
    user.lockedUntil = null;
    user.isVerified = true;
    saveUsers(users);
    const current = getCurrentUser();
    if (current && current.email.toLowerCase() === user.email.toLowerCase()) signOut(); // old sessions end with the old password

    try {
      const saved = storage.getItem(STORAGE_OTP_KEY);
      if (saved) {
        const otps = JSON.parse(saved);
        delete otps[email.toLowerCase()];
        storage.setItem(STORAGE_OTP_KEY, JSON.stringify(otps));
      }
    } catch (e) {}

    return { success: true, message: 'Password has been successfully updated! You can now log in.' };
  }

  /**
   * The signed-in user, or null. A stored session is only honoured while it has not expired AND its account
   * still exists, is verified and is the same account (a deleted or re-registered user is signed out).
   */
  function getCurrentUser() {
    for (const store of [tabStorage, storage]) {
      let session = null;
      try {
        const raw = store.getItem(STORAGE_SESSION_KEY);
        session = raw ? JSON.parse(raw) : null;
      } catch (e) {
        session = null;
      }
      if (!session) continue;
      const alive = session.email && Date.parse(session.expiresAt) > Date.now();
      const user = alive ? getUsers().find(u => u.email.toLowerCase() === String(session.email).toLowerCase()) : null;
      if (!user || !user.isVerified || user.migratedTo || user.id !== session.userId) {
        store.removeItem(STORAGE_SESSION_KEY);
        continue;
      }
      return buildSession(user, session);
    }
    return null;
  }

  function signOut() {
    storage.removeItem(STORAGE_SESSION_KEY);
    tabStorage.removeItem(STORAGE_SESSION_KEY);
    return true;
  }

  /**
   * Records that this local account was upgraded to a cloud account. The local record and its gradebook are
   * kept as a backup; the account can no longer be used for local sign-in.
   */
  function markMigrated(email, cloudUserId) {
    const cleanEmail = String(email || '').trim().toLowerCase();
    const users = getUsers();
    const user = users.find(u => u.email.toLowerCase() === cleanEmail);
    if (!user || !cloudUserId) return false;
    user.migratedTo = String(cloudUserId);
    user.migratedAt = new Date().toISOString();
    saveUsers(users);
    return true;
  }

  /** The local record for an e-mail address (demo accounts included), or null. */
  function findLocalAccount(email) {
    const cleanEmail = String(email || '').trim().toLowerCase();
    return getUsers().find(u => u.email.toLowerCase() === cleanEmail) || null;
  }

  return {
    signIn,
    signUp,
    signOut,
    getCurrentUser,
    getUsers,
    evaluatePasswordStrength,
    requestPasswordReset,
    resendCode,
    verifyOTP,
    confirmEmailVerification,
    resetPassword,
    markMigrated,
    findLocalAccount,
    hashPassword,
    derivePasswordHash,
    validatePassword,
    configure,
    DEFAULT_ACCOUNTS
  };
})();

if (typeof module !== 'undefined' && module.exports) {
  module.exports = AuthManager;
}
