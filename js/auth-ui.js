/**
 * Student Grade & Report Card Generator
 * Sign-in / Create-account / Account-modal controller (auth-ui.js)
 *
 * Wires the forms in index.html to AuthManager (js/auth.js). The main application is only
 * started (via the onAuthenticated callback) once a valid session exists, and the whole app
 * UI stays hidden while <body> carries the "auth-locked" class.
 */

const AuthUI = (() => {
  const $ = (id) => document.getElementById(id);
  let callbacks = {};
  let currentUser = null;
  let pendingAuth = null; // { user, info } waiting for the recovery-code screen to be dismissed
  let busy = false;

  // ---- tiny helpers -----------------------------------------------------------
  function setError(id, message) {
    const el = $(id);
    if (!el) return;
    el.textContent = message || '';
    const input = el.previousElementSibling && el.previousElementSibling.matches && el.previousElementSibling.matches('input')
      ? el.previousElementSibling
      : (el.parentElement ? el.parentElement.querySelector('input.form-control') : null);
    if (input) {
      input.classList.toggle('is-invalid', !!message);
      input.setAttribute('aria-invalid', message ? 'true' : 'false');
    }
  }

  function clearErrors(form) {
    form.querySelectorAll('.feedback-error').forEach(el => { el.textContent = ''; });
    form.querySelectorAll('.is-invalid').forEach(el => {
      el.classList.remove('is-invalid');
      el.setAttribute('aria-invalid', 'false');
    });
  }

  function showAlert(message, kind = 'error') {
    const el = $('auth-alert');
    if (!el) return;
    if (!message) {
      el.hidden = true;
      el.textContent = '';
      return;
    }
    el.textContent = message;
    el.className = `auth-alert auth-alert-${kind}`;
    el.hidden = false;
  }

  function setBusy(button, isBusy, busyText) {
    busy = isBusy;
    if (!button) return;
    if (isBusy) {
      button.dataset.label = button.textContent;
      button.textContent = busyText;
      button.disabled = true;
    } else {
      button.textContent = button.dataset.label || button.textContent;
      button.disabled = false;
    }
  }

  /** Map {field: message} errors from AuthManager onto the right inputs. */
  function applyErrors(errors, map, alertFallback = true) {
    let any = false;
    Object.keys(errors || {}).forEach((field) => {
      if (field === 'form') {
        showAlert(errors[field]);
        any = true;
      } else if (map[field]) {
        setError(map[field], errors[field]);
        any = true;
      }
    });
    if (!any && alertFallback) showAlert('Something went wrong. Please try again.');
  }

  // ---- view switching ---------------------------------------------------------
  const SUBTITLES = {
    signin: 'Sign in to open your gradebook',
    signup: 'Create your account to get started',
    forgot: 'Reset your password',
    recovery: 'One last step'
  };

  function showView(view) {
    document.querySelectorAll('[data-auth-panel]').forEach(panel => {
      panel.hidden = panel.dataset.authPanel !== view;
    });
    const tabs = $('auth-tabs');
    if (tabs) tabs.hidden = !(view === 'signin' || view === 'signup');
    document.querySelectorAll('.auth-tab').forEach(tab => {
      const active = tab.dataset.authView === view;
      tab.classList.toggle('active', active);
      tab.setAttribute('aria-selected', active ? 'true' : 'false');
    });
    const subtitle = $('auth-subtitle');
    if (subtitle) subtitle.textContent = SUBTITLES[view] || '';
    showAlert('');
    const first = document.querySelector(`[data-auth-panel="${view}"] input:not([type="checkbox"])`);
    if (first) setTimeout(() => first.focus(), 0);
  }

  function unlockApp() {
    document.body.classList.remove('auth-locked');
  }

  function finishAuth(user, info) {
    currentUser = user;
    unlockApp();
    ['signin-form', 'signup-form', 'forgot-form'].forEach(id => { const f = $(id); if (f) f.reset(); });
    updateAccountButton();
    if (callbacks.onAuthenticated) callbacks.onAuthenticated(user, info || {});
  }

  function showRecoveryCode(code, { heading, help, afterContinue }) {
    $('recovery-code-display').textContent = code;
    $('recovery-heading').textContent = heading;
    $('recovery-help').innerHTML = help;
    pendingAuth = { afterContinue, code };
    showView('recovery');
  }

  // ---- sign in ----------------------------------------------------------------
  async function handleSignIn(e) {
    e.preventDefault();
    if (busy) return;
    const form = $('signin-form');
    clearErrors(form);
    showAlert('');

    const result = await (async () => {
      setBusy($('signin-submit'), true, 'Signing in...');
      try {
        return await AuthManager.login({
          email: $('signin-email').value,
          password: $('signin-password').value,
          remember: $('signin-remember').checked
        });
      } catch (err) {
        console.error(err);
        return { success: false, errors: { form: 'Unexpected error while signing in. Please try again.' } };
      } finally {
        setBusy($('signin-submit'), false);
      }
    })();

    if (!result.success) {
      applyErrors(result.errors, { email: 'err-signin-email', password: 'err-signin-password' });
      if (result.errors && result.errors.form) $('signin-password').select();
      return;
    }
    finishAuth(result.user, { isNew: false });
  }

  // ---- create account ---------------------------------------------------------
  async function handleSignUp(e) {
    e.preventDefault();
    if (busy) return;
    const form = $('signup-form');
    clearErrors(form);
    showAlert('');

    const result = await (async () => {
      setBusy($('signup-submit'), true, 'Creating account...');
      try {
        return await AuthManager.register({
          name: $('signup-name').value,
          email: $('signup-email').value,
          school: $('signup-school').value,
          password: $('signup-password').value,
          confirmPassword: $('signup-confirm').value
        });
      } catch (err) {
        console.error(err);
        return { success: false, errors: { form: 'Unexpected error while creating the account. Please try again.' } };
      } finally {
        setBusy($('signup-submit'), false);
      }
    })();

    if (!result.success) {
      applyErrors(result.errors, {
        name: 'err-signup-name',
        email: 'err-signup-email',
        school: 'err-signup-school',
        password: 'err-signup-password',
        confirmPassword: 'err-signup-confirm'
      });
      return;
    }

    showRecoveryCode(result.recoveryCode, {
      heading: 'Account created - save your recovery code',
      help: 'This code is the <strong>only</strong> way to reset your password if you forget it. It is shown once - copy or download it now and keep it somewhere safe.',
      afterContinue: () => finishAuth(result.user, { isNew: true, isFirstAccount: result.isFirstAccount })
    });
  }

  // ---- forgot password --------------------------------------------------------
  async function handleForgot(e) {
    e.preventDefault();
    if (busy) return;
    const form = $('forgot-form');
    clearErrors(form);
    showAlert('');

    const email = $('forgot-email').value;
    const result = await (async () => {
      setBusy($('forgot-submit'), true, 'Resetting...');
      try {
        return await AuthManager.resetPasswordWithRecoveryCode({
          email,
          recoveryCode: $('forgot-code').value,
          newPassword: $('forgot-password').value,
          confirmPassword: $('forgot-confirm').value
        });
      } catch (err) {
        console.error(err);
        return { success: false, errors: { form: 'Unexpected error while resetting the password. Please try again.' } };
      } finally {
        setBusy($('forgot-submit'), false);
      }
    })();

    if (!result.success) {
      applyErrors(result.errors, {
        email: 'err-forgot-email',
        recoveryCode: 'err-forgot-code',
        newPassword: 'err-forgot-password',
        confirmPassword: 'err-forgot-confirm'
      });
      return;
    }

    form.reset();
    showRecoveryCode(result.recoveryCode, {
      heading: 'Password updated - here is your new recovery code',
      help: 'Your old recovery code no longer works. Save this new one, then sign in with your new password.',
      afterContinue: () => {
        showView('signin');
        $('signin-email').value = email.trim();
        showAlert('Password updated. Please sign in with your new password.', 'success');
        $('signin-password').focus();
      }
    });
  }

  // ---- recovery code screen ---------------------------------------------------
  function bindRecoveryScreen() {
    $('recovery-copy-btn').addEventListener('click', async () => {
      const code = $('recovery-code-display').textContent;
      try {
        await navigator.clipboard.writeText(code);
        $('recovery-copy-btn').textContent = '✓ Copied';
      } catch (e) {
        const range = document.createRange();
        range.selectNodeContents($('recovery-code-display'));
        const sel = window.getSelection();
        sel.removeAllRanges();
        sel.addRange(range);
        $('recovery-copy-btn').textContent = 'Press Ctrl/Cmd+C';
      }
    });

    $('recovery-download-btn').addEventListener('click', () => {
      const code = $('recovery-code-display').textContent;
      const blob = new Blob([`Apex Grade Studio - account recovery code\r\n\r\n${code}\r\n\r\nKeep this file private. It lets anyone with access to this browser reset your password.\r\n`], { type: 'text/plain;charset=utf-8' });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = 'apex-grade-studio-recovery-code.txt';
      document.body.appendChild(a);
      a.click();
      document.body.removeChild(a);
      URL.revokeObjectURL(url);
    });

    $('recovery-continue-btn').addEventListener('click', () => {
      const pending = pendingAuth;
      pendingAuth = null;
      $('recovery-code-display').textContent = '-----';
      $('recovery-copy-btn').textContent = '📋 Copy';
      if (pending && pending.afterContinue) pending.afterContinue();
    });
  }

  // ---- password strength meter -------------------------------------------------
  function bindStrengthMeter() {
    const input = $('signup-password');
    const meter = $('signup-strength');
    const label = $('signup-strength-label');
    const names = ['', 'Weak', 'Fair', 'Good', 'Strong'];
    input.addEventListener('input', () => {
      const score = FormValidator.passwordStrength(input.value);
      meter.dataset.level = String(score);
      label.textContent = score ? `Strength: ${names[score]}` : '';
    });
  }

  function bindPasswordToggles() {
    document.querySelectorAll('.pw-toggle').forEach(btn => {
      btn.addEventListener('click', () => {
        const input = $(btn.dataset.toggleFor);
        if (!input) return;
        const show = input.type === 'password';
        input.type = show ? 'text' : 'password';
        btn.setAttribute('aria-label', show ? 'Hide password' : 'Show password');
        btn.textContent = show ? '🙈' : '👁️';
      });
    });
  }

  // ---- account modal ------------------------------------------------------------
  function updateAccountButton() {
    const nameEl = $('account-btn-name');
    if (nameEl && currentUser) nameEl.textContent = currentUser.name.split(' ')[0].slice(0, 16);
  }

  function openAccountModal() {
    if (!currentUser) return;
    $('account-display-name').textContent = currentUser.name;
    $('account-display-email').textContent = currentUser.email;
    const initials = currentUser.name.split(/\s+/).filter(Boolean).slice(0, 2).map(w => w[0].toUpperCase()).join('');
    $('account-avatar').textContent = initials || '?';
    const since = currentUser.createdAt ? new Date(currentUser.createdAt) : null;
    $('account-display-since').textContent = since && !isNaN(since)
      ? `Member since ${since.toLocaleDateString(undefined, { year: 'numeric', month: 'long', day: 'numeric' })}`
      : '';
    $('change-password-form').reset();
    clearErrors($('change-password-form'));
    $('del-password').value = '';
    setError('err-del-password', '');
    $('account-modal').classList.add('active');
    setTimeout(() => $('cp-current').focus(), 0);
  }

  function closeAccountModal() {
    $('account-modal').classList.remove('active');
  }

  async function handleChangePassword(e) {
    e.preventDefault();
    if (busy || !currentUser) return;
    const form = $('change-password-form');
    clearErrors(form);
    setBusy($('cp-submit'), true, 'Updating...');
    let result;
    try {
      result = await AuthManager.changePassword({
        userId: currentUser.id,
        currentPassword: $('cp-current').value,
        newPassword: $('cp-new').value,
        confirmPassword: $('cp-confirm').value
      });
    } catch (err) {
      console.error(err);
      result = { success: false, errors: { form: 'Unexpected error. Please try again.' } };
    } finally {
      setBusy($('cp-submit'), false);
    }

    if (!result.success) {
      const errs = result.errors || {};
      setError('err-cp-current', errs.currentPassword);
      setError('err-cp-new', errs.newPassword);
      setError('err-cp-confirm', errs.confirmPassword);
      $('err-cp-form').textContent = errs.form || '';
      return;
    }
    form.reset();
    if (callbacks.notify) callbacks.notify('✓ Password updated.');
  }

  async function handleDeleteAccount() {
    if (busy || !currentUser) return;
    setError('err-del-password', '');
    if (!$('del-password').value) {
      setError('err-del-password', 'Enter your password to confirm.');
      return;
    }
    if (!window.confirm(`Permanently delete the account for ${currentUser.email} and all of its gradebook data? This cannot be undone.`)) return;

    setBusy($('delete-account-btn'), true, 'Deleting...');
    let result;
    try {
      result = await AuthManager.deleteAccount({ userId: currentUser.id, password: $('del-password').value });
    } catch (err) {
      console.error(err);
      result = { success: false, errors: { form: 'Unexpected error. Please try again.' } };
    } finally {
      setBusy($('delete-account-btn'), false);
    }

    if (!result.success) {
      setError('err-del-password', (result.errors && (result.errors.password || result.errors.form)) || 'Could not delete the account.');
      return;
    }
    if (callbacks.onAccountDeleted) callbacks.onAccountDeleted(currentUser.id);
    window.location.reload();
  }

  function signOut() {
    if (callbacks.beforeSignOut) callbacks.beforeSignOut();
    AuthManager.logout();
    // A reload guarantees no in-memory data from this account survives on screen.
    window.location.reload();
  }

  // ---- bootstrap ----------------------------------------------------------------
  function init(cb) {
    callbacks = cb || {};

    document.querySelectorAll('[data-auth-view]').forEach(el => {
      el.addEventListener('click', () => showView(el.dataset.authView));
    });
    $('signin-form').addEventListener('submit', handleSignIn);
    $('signup-form').addEventListener('submit', handleSignUp);
    $('forgot-form').addEventListener('submit', handleForgot);
    bindRecoveryScreen();
    bindStrengthMeter();
    bindPasswordToggles();

    $('account-btn').addEventListener('click', openAccountModal);
    $('close-account-modal-btn').addEventListener('click', closeAccountModal);
    $('account-modal').addEventListener('click', (e) => { if (e.target === $('account-modal')) closeAccountModal(); });
    $('change-password-form').addEventListener('submit', handleChangePassword);
    $('delete-account-btn').addEventListener('click', handleDeleteAccount);
    $('sign-out-btn').addEventListener('click', signOut);

    // If the session is ended in another tab (sign-out / account deleted), lock this one too.
    window.addEventListener('storage', (e) => {
      if (currentUser && (e.key === AuthManager.SESSION_KEY || e.key === AuthManager.ACCOUNTS_KEY)) {
        if (!AuthManager.getCurrentUser()) window.location.reload();
      }
    });

    if (!AuthManager.storageAvailable()) {
      showView('signin');
      showAlert('This browser is blocking local storage, so accounts and gradebooks cannot be saved. Allow site data for this page (or leave private browsing) and reload.');
      return;
    }

    const user = AuthManager.getCurrentUser();
    if (user) {
      finishAuth(user, { isNew: false, restored: true });
    } else {
      showView('signin');
    }
  }

  return { init, closeAccountModal, getUser: () => currentUser };
})();
