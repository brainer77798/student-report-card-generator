/**
 * DOM-level test of the real index.html + js/*.js (jsdom): the account-verification screens.
 *
 * Covers exactly what a user sees after creating an account, in the three e-mail situations:
 *   demo   - no provider configured: the screen says NO email was sent and shows the code
 *   live   - EmailJS accepted the message: the code is hidden (it is in the inbox), resend works
 *   failed - EmailJS refused it: the real reason is shown and the code is shown so nobody is locked out
 * plus pasting a whole code into the boxes, the settings dialog test button and the forgot-password flow.
 *
 * Needs jsdom (`npm install`); it is skipped, not failed, when jsdom is not installed so `npm test` stays
 * dependency-free. Run with: npm run test:ui
 */

const fs = require('fs');
const path = require('path');
const assert = require('assert');

let JSDOM;
let ResourceLoader;
try {
  ({ JSDOM, ResourceLoader } = require('jsdom'));
} catch (e) {
  console.log('- Web UI test skipped: jsdom is not installed (run `npm install`).');
  process.exit(0);
}

const createFakeSupabase = require('./fake-supabase.js');

const ROOT = __dirname;
const ORIGIN = 'http://localhost:3000/';

// Serves the project's own files for the fake origin and never touches the real network.
// The shipped config points at a real project. The UI tests must never reach it, so they always load an empty config.
const TEST_CLOUD_CONFIG = "window.APEX_SUPABASE_CONFIG = { url: '', publishableKey: '', otpLength: 6 };";

class LocalOnly extends ResourceLoader {
  fetch(url) {
    if (url.startsWith(ORIGIN) && url.endsWith('/js/supabase-config.js')) return Promise.resolve(Buffer.from(TEST_CLOUD_CONFIG));
    if (url.startsWith(ORIGIN)) {
      try {
        return Promise.resolve(fs.readFileSync(path.join(ROOT, decodeURIComponent(url.slice(ORIGIN.length).split('?')[0]))));
      } catch (e) {
        return Promise.resolve(Buffer.from(''));
      }
    }
    return Promise.resolve(Buffer.from(''));
  }
}

const sleep = (ms) => new Promise(resolve => setTimeout(resolve, ms));
const visible = (el) => el.style.display !== 'none';

async function boot(fetchImpl, preload) {
  const dom = new JSDOM(fs.readFileSync(path.join(ROOT, 'index.html'), 'utf8'), {
    url: ORIGIN,
    runScripts: 'dangerously',
    resources: new LocalOnly(),
    pretendToBeVisual: true,
    beforeParse(w) {
      Object.defineProperty(w, 'crypto', { value: require('crypto').webcrypto, configurable: true });
      w.TextEncoder = TextEncoder;
      w.fetch = fetchImpl;
      w.alert = () => {};
      w.confirm = () => true;
      w.prompt = () => 'real.person@gmail.com';
      w.print = () => {};
      w.HTMLCanvasElement.prototype.getContext = () => null;
      w.__errors = [];
      w.addEventListener('error', (e) => w.__errors.push(e.message));
      if (preload) preload(w);
    }
  });
  await new Promise(resolve => (dom.window.document.readyState === 'complete' ? resolve() : dom.window.addEventListener('load', resolve)));
  await sleep(150);
  return dom;
}

function fire(w, el, type) {
  el.dispatchEvent(new w.Event(type, { bubbles: true, cancelable: true }));
}

// Cloud sign-up through the real form (needs a configured Supabase client, see enableCloud)
async function signUp(w, email) {
  const d = w.document;
  d.getElementById('signup-name').value = 'Real Person';
  d.getElementById('signup-email').value = email;
  d.getElementById('signup-role').value = 'faculty';
  d.getElementById('signup-password').value = 'SecurePassword123!';
  d.getElementById('signup-confirm-password').value = 'SecurePassword123!';
  fire(w, d.getElementById('signup-form'), 'submit');
  await sleep(300);
}

// A LOCAL account from before cloud accounts, not yet confirmed: signing in makes the app send its e-mail code
async function legacySignIn(w, email) {
  const d = w.document;
  w.eval('AuthManager').configure({ resendCooldownMs: 0 });
  await w.eval('AuthManager').signUp({ name: 'Real Person', email, password: 'SecurePassword123!', role: 'faculty' });
  d.getElementById('signin-email').value = email;
  d.getElementById('signin-password').value = 'SecurePassword123!';
  fire(w, d.getElementById('signin-form'), 'submit');
  await sleep(400);
  w.eval('AuthManager').configure({ resendCooldownMs: 30 * 1000 });
}

const cloudConfig = { url: 'https://demo-project.supabase.co', publishableKey: 'sb_publishable_test_key' };
function enableCloud(w, api) {
  const result = w.eval('CloudAuth').init({ config: cloudConfig, createClient: api.createClient });
  assert.strictEqual(result.configured, true, result.error);
}
async function signInWith(w, email, password) {
  const d = w.document;
  d.getElementById('signin-email').value = email;
  d.getElementById('signin-password').value = password;
  d.getElementById('signin-remember').checked = true;
  fire(w, d.getElementById('signin-form'), 'submit');
  await sleep(500);
}
async function enterCode(w, code) {
  const d = w.document;
  [...d.querySelectorAll('.otp-box')].forEach((box, i) => { box.value = code[i]; });
  fire(w, d.getElementById('otp-form'), 'submit');
  await sleep(400);
}
const alertText = (d) => d.getElementById('auth-alert-box').textContent;

const emailJsConfig = { provider: 'emailjs', emailjs: { serviceId: 's', templateId: 't', publicKey: 'p' } };
const okFetch = (calls) => async (url, init) => {
  calls.push(JSON.parse(init.body));
  return { ok: true, status: 200, text: async () => 'OK' };
};

(async () => {
  // ---------------------------------------------------------------- demo mode
  {
    const dom = await boot(async () => { throw new Error('demo mode must not use the network'); });
    const w = dom.window;
    const d = w.document;
    await legacySignIn(w, 'real.person@gmail.com');
    assert.match(d.getElementById('otp-instruction-text').textContent, /NO email was sent/);
    assert.ok(visible(d.getElementById('otp-demo-hint-box')), 'demo mode shows the code');
    const code = d.getElementById('otp-code-hint').textContent;
    assert.match(code, /^[0-9]{6}$/);
    assert.ok(visible(d.getElementById('btn-otp-gateway-settings')));

    // pasting the whole code into the first box fills all six boxes
    const boxes = [...d.querySelectorAll('.otp-box')];
    const paste = new w.Event('paste', { bubbles: true, cancelable: true });
    Object.defineProperty(paste, 'clipboardData', { value: { getData: () => code } });
    boxes[0].dispatchEvent(paste);
    assert.strictEqual(boxes.map(b => b.value).join(''), code, 'paste fills every box');
    fire(w, d.getElementById('otp-form'), 'submit');
    await sleep(200);
    assert.strictEqual(d.getElementById('auth-sub-signin').style.display, 'block', 'a verified account returns to sign in');

    // typing digit by digit also works
    await legacySignIn(w, 'second.person@gmail.com');
    const code2 = d.getElementById('otp-code-hint').textContent;
    const boxes2 = [...d.querySelectorAll('.otp-box')];
    boxes2.forEach((box, i) => {
      box.value = code2[i];
      const ev = new w.Event('input', { bubbles: true });
      ev.inputType = 'insertText';
      box.dispatchEvent(ev);
    });
    assert.strictEqual(boxes2.map(b => b.value).join(''), code2);
    assert.deepStrictEqual(w.__errors, [], 'no script errors: ' + w.__errors.join(' | '));
    w.close();
    console.log('✓ Web UI: demo mode says no email was sent; paste and typing both verify.');
  }

  // ---------------------------------------------------------------- live: EmailJS accepts the message
  {
    const calls = [];
    const dom = await boot(okFetch(calls));
    const w = dom.window;
    const d = w.document;
    w.eval('EmailService').saveConfig(emailJsConfig);
    await legacySignIn(w, 'real.person@gmail.com');
    assert.match(d.getElementById('otp-instruction-text').textContent, /We emailed a 6-digit .* code to real\.person@gmail\.com/);
    assert.ok(!visible(d.getElementById('otp-demo-hint-box')), 'an e-mailed code must not also be shown on screen');
    assert.ok(!visible(d.getElementById('btn-otp-gateway-settings')));
    const sent = calls[calls.length - 1];
    assert.strictEqual(sent.template_params.to_email, 'real.person@gmail.com');
    const emailedCode = sent.template_params.verification_code;

    [...d.querySelectorAll('.otp-box')].forEach((b, i) => { b.value = emailedCode[i]; });
    fire(w, d.getElementById('otp-form'), 'submit');
    await sleep(200);
    assert.strictEqual(d.getElementById('auth-sub-signin').style.display, 'block');

    // "send a new code": on cooldown right after sending, then issues and e-mails a fresh code
    await legacySignIn(w, 'third.person@gmail.com');
    const afterSignIn = calls.length;
    const resend = d.getElementById('btn-resend-otp');
    assert.ok(resend.disabled, 'resend is on cooldown right after sending');
    // even if the disabled button is forced, the server-side rule holds: no second email inside the cooldown
    resend.disabled = false;
    resend.click();
    await sleep(300);
    assert.strictEqual(calls.length, afterSignIn, 'a second code inside the cooldown is refused (no extra email)');
    assert.match(d.querySelector('.alert-danger')?.textContent || '', /wait \d+ seconds/);
    // once the cooldown has passed a new code is issued and e-mailed
    w.eval('AuthManager').configure({ resendCooldownMs: 0 });
    resend.disabled = false;
    resend.click();
    await sleep(300);
    assert.strictEqual(calls.length, afterSignIn + 1, 'the allowed resend calls EmailJS once more');
    assert.deepStrictEqual(w.__errors, [], 'no script errors: ' + w.__errors.join(' | '));
    w.close();
    console.log('✓ Web UI: a really e-mailed code is hidden, verifies, and can be re-sent.');
  }

  // ---------------------------------------------------------------- failed: EmailJS refuses the message
  {
    const dom = await boot(async () => ({ ok: false, status: 422, text: async () => 'The recipients address is empty' }));
    const w = dom.window;
    const d = w.document;
    w.eval('EmailService').saveConfig(emailJsConfig);
    await legacySignIn(w, 'real.person@gmail.com');
    const message = d.getElementById('otp-instruction-text').textContent;
    assert.match(message, /could NOT email/);
    assert.match(message, /To Email/);
    assert.ok(visible(d.getElementById('otp-demo-hint-box')), 'the code is shown so the user is not locked out');
    assert.match(d.getElementById('otp-hint-label').textContent, /Email failed/);

    // the settings dialog loads the saved values and its test button reports the provider's real answer
    d.getElementById('open-inbox-btn').click();
    d.getElementById('btn-open-gateway-settings-from-inbox').click();
    assert.strictEqual(d.getElementById('cfg-email-provider').value, 'emailjs');
    assert.strictEqual(d.getElementById('cfg-emailjs-service').value, 's');
    d.getElementById('btn-test-email-dispatch').click();
    await sleep(300);
    const result = d.getElementById('gateway-test-result');
    assert.match(result.textContent, /NOT sent: .*To Email/);
    assert.ok(result.classList.contains('alert-danger'));
    assert.deepStrictEqual(w.__errors, [], 'no script errors: ' + w.__errors.join(' | '));
    w.close();
    console.log('✓ Web UI: a refused email shows the real reason (and the test button does too).');
  }

  // ---------------------------------------------------------------- forgot password, live
  {
    const calls = [];
    const dom = await boot(okFetch(calls));
    const w = dom.window;
    const d = w.document;
    w.eval('EmailService').saveConfig(emailJsConfig);
    d.getElementById('forgot-email').value = 'teacher@apex.edu';
    fire(w, d.getElementById('forgot-form'), 'submit');
    await sleep(300);
    assert.match(d.getElementById('otp-instruction-text').textContent, /We emailed a 6-digit Password Reset code/);
    assert.strictEqual(calls.length, 1);
    assert.match(calls[0].template_params.subject, /reset/i);
    w.close();
    console.log('✓ Web UI: forgot-password sends a real reset email.');
  }


  // ---------------------------------------------------------------- start-up: guests are guests, forms are not pre-filled
  {
    const dom = await boot(async () => ({ ok: true, status: 200, text: async () => 'OK' }));
    const w = dom.window;
    const d = w.document;
    assert.ok(d.getElementById('auth-modal').classList.contains('active'), 'a visitor who is not signed in is asked to sign in');
    assert.strictEqual(d.getElementById('user-name-disp').textContent, 'Guest', 'and is a guest, not the demo teacher');
    assert.strictEqual(d.getElementById('user-avatar').textContent, 'G');
    for (const id of ['signin-email', 'signin-password', 'forgot-email']) {
      assert.strictEqual(d.getElementById(id).value, '', id + ' must not be pre-filled with demo credentials');
    }
    // password managers and mobile keyboards get the hints they need
    const hints = { 'signin-email': 'username', 'signin-password': 'current-password', 'signup-email': 'email', 'signup-password': 'new-password', 'reset-new-password': 'new-password' };
    for (const [id, expected] of Object.entries(hints)) assert.strictEqual(d.getElementById(id).getAttribute('autocomplete'), expected, id);
    assert.ok(d.querySelector('link[rel~=icon]'), 'has a favicon');
    assert.ok([...d.querySelectorAll('.modal-header button')].every(b => b.getAttribute('aria-label')), 'close buttons have names');
    assert.ok([...d.querySelectorAll('.otp-box')].every(b => /Digit \d of 6/.test(b.getAttribute('aria-label'))));
    // Escape closes the dialog and the visitor can carry on as a guest
    d.dispatchEvent(new w.KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
    assert.ok(!d.getElementById('auth-modal').classList.contains('active'), 'Escape closes the dialog');
    assert.deepStrictEqual(w.__errors, [], 'no script errors: ' + w.__errors.join(' | '));
    w.close();
    console.log('✓ Web UI: guests start at the sign-in dialog, forms carry no demo credentials, Escape closes dialogs.');
  }

  // ---------------------------------------------------------------- sessions across reloads, per account workspaces
  {
    const dom = await boot(okFetch([]));
    const w = dom.window;
    const d = w.document;
    d.getElementById('signin-email').value = 'teacher@apex.edu';
    d.getElementById('signin-password').value = 'Password123!';
    d.getElementById('signin-remember').checked = true;
    fire(w, d.getElementById('signin-form'), 'submit');
    await sleep(600); // PBKDF2 + workspace load
    assert.ok(!d.getElementById('auth-modal').classList.contains('active'));
    assert.match(d.getElementById('user-name-disp').textContent, /Marcus/);
    const savedStorage = {};
    for (let i = 0; i < w.localStorage.length; i++) { const k = w.localStorage.key(i); savedStorage[k] = w.localStorage.getItem(k); }
    const sessionOnly = {};
    for (let i = 0; i < w.sessionStorage.length; i++) { const k = w.sessionStorage.key(i); sessionOnly[k] = w.sessionStorage.getItem(k); }
    assert.ok(Object.keys(savedStorage).some(k => k.includes('session')), 'remembered sessions live in localStorage');
    w.close();

    // "reload": a new page with the same browser storage is still signed in, and opens no dialog
    const dom2 = await boot(okFetch([]), (w2) => { for (const [k, v] of Object.entries(savedStorage)) w2.localStorage.setItem(k, v); });
    assert.ok(!dom2.window.document.getElementById('auth-modal').classList.contains('active'));
    assert.match(dom2.window.document.getElementById('user-name-disp').textContent, /Marcus/);
    // a session whose account no longer exists is dropped: the visitor is a guest again
    const users = JSON.parse(savedStorage['gradeapp_auth_users_v2']).filter(u => u.email !== 'teacher@apex.edu');
    const dom3 = await boot(okFetch([]), (w3) => {
      for (const [k, v] of Object.entries(savedStorage)) w3.localStorage.setItem(k, v);
      w3.localStorage.setItem('gradeapp_auth_users_v2', JSON.stringify(users));
    });
    assert.strictEqual(dom3.window.document.getElementById('user-name-disp').textContent, 'Guest');
    assert.ok(dom3.window.document.getElementById('auth-modal').classList.contains('active'));
    // an expired session is dropped too
    const expired = JSON.parse(savedStorage['gradeapp_auth_session_v2']);
    expired.expiresAt = new Date(Date.now() - 1000).toISOString();
    const dom4 = await boot(okFetch([]), (w4) => {
      for (const [k, v] of Object.entries(savedStorage)) w4.localStorage.setItem(k, v);
      w4.localStorage.setItem('gradeapp_auth_session_v2', JSON.stringify(expired));
    });
    assert.strictEqual(dom4.window.document.getElementById('user-name-disp').textContent, 'Guest');

    // without "remember this device" nothing outlives the tab
    const dom5 = await boot(okFetch([]));
    const d5 = dom5.window.document;
    d5.getElementById('signin-email').value = 'teacher@apex.edu';
    d5.getElementById('signin-password').value = 'Password123!';
    d5.getElementById('signin-remember').checked = false;
    fire(dom5.window, d5.getElementById('signin-form'), 'submit');
    await sleep(600);
    assert.match(d5.getElementById('user-name-disp').textContent, /Marcus/);
    assert.ok(![...Array(dom5.window.localStorage.length).keys()].some(i => dom5.window.localStorage.key(i).includes('auth_session')), 'a temporary session is not written to localStorage');
    for (const dd of [dom2, dom3, dom4, dom5]) dd.window.close();
    console.log('✓ Web UI: sessions survive reloads, expire, and disappear when the account is gone.');
  }

  // ---------------------------------------------------------------- wrong passwords lock the account; the dialog says so
  {
    const dom = await boot(okFetch([]));
    const w = dom.window;
    const d = w.document;
    for (let i = 0; i < 5; i++) {
      d.getElementById('signin-email').value = 'student@apex.edu';
      d.getElementById('signin-password').value = 'wrong-password-' + i;
      fire(w, d.getElementById('signin-form'), 'submit');
      await sleep(350);
    }
    const alertText = d.querySelector('.alert-danger')?.textContent || '';
    assert.match(alertText, /locked|Too many/i);
    d.getElementById('signin-password').value = 'Password123!';
    fire(w, d.getElementById('signin-form'), 'submit');
    await sleep(350);
    assert.strictEqual(d.getElementById('user-name-disp').textContent, 'Guest', 'the correct password is refused while locked');
    // the one-click demo button reports the lock instead of throwing
    d.getElementById('demo-login-student').click();
    await sleep(350);
    assert.match(d.querySelector('.alert-danger')?.textContent || '', /locked|Too many/i);
    assert.strictEqual(d.getElementById('user-name-disp').textContent, 'Guest');
    assert.deepStrictEqual(w.__errors, [], 'no script errors: ' + w.__errors.join(' | '));
    w.close();
    console.log('✓ Web UI: repeated wrong passwords lock the account.');
  }

  // ---------------------------------------------------------------- an old build's workspace is migrated, a look-alike's is not
  {
    const legacyPayload = (email, name) => JSON.stringify({ userId: 'x', email, role: 'faculty', classData: { id: 'c', name, schoolName: 'S', term: 'T', students: [{ id: 's', name: 'Pat', rollNo: '1', className: 'A', subjects: [{ id: 1, name: 'Math', obtained: 50, max: 100, credits: 1 }] }] }, tasks: [], preferences: {}, updatedAt: '' });
    const dom = await boot(okFetch([]), (w0) => {
      w0.localStorage.setItem('gradeapp_sandbox_usr_teacher_apex_edu', legacyPayload('teacher@apex.edu', 'Legacy teacher class'));
      w0.localStorage.setItem('gradeapp_sandbox_usr_student_apex_edu', legacyPayload('someone.else@x.edu', 'Belongs to someone else'));
    });
    const w = dom.window;
    const d = w.document;
    for (const [email, expected] of [['teacher@apex.edu', 'Legacy teacher class'], ['student@apex.edu', null]]) {
      d.getElementById('signin-email').value = email;
      d.getElementById('signin-password').value = 'Password123!';
      fire(w, d.getElementById('signin-form'), 'submit');
      await sleep(700);
      const stored = [...Array(w.localStorage.length).keys()].map(i => w.localStorage.key(i));
      if (expected) {
        const adoptedKey = 'gradeapp_sandbox_usr_v2_' + Buffer.from('teacher@apex.edu').toString('hex');
        assert.ok(stored.includes(adoptedKey), 'saved under the new collision-free key');
        assert.ok(!stored.includes('gradeapp_sandbox_usr_teacher_apex_edu'), 'legacy copy removed after adoption');
        assert.strictEqual(JSON.parse(w.localStorage.getItem(adoptedKey)).classData.name, 'Legacy teacher class');
      } else {
        assert.ok(stored.includes('gradeapp_sandbox_usr_student_apex_edu'), 'a legacy workspace owned by another address is left alone');
        const ownKey = 'gradeapp_sandbox_usr_v2_' + Buffer.from('student@apex.edu').toString('hex');
        const own = JSON.parse(w.localStorage.getItem(ownKey));
        assert.strictEqual(own.email, 'student@apex.edu');
        assert.notStrictEqual(own.classData.name, 'Belongs to someone else');
      }
      d.getElementById('menu-sign-out').click();
      await sleep(200);
    }
    w.close();
    console.log('✓ Web UI: old workspaces migrate only to their real owner.');
  }

  // ---------------------------------------------------------------- a failed save is never reported as saved
  {
    const dom = await boot(okFetch([]));
    const w = dom.window;
    const d = w.document;
    d.getElementById('auth-modal').classList.remove('active');
    w.Storage.prototype.setItem = () => { const e = new Error('quota'); e.name = 'QuotaExceededError'; throw e; };
    d.getElementById('add-subject-btn').click();
    await sleep(700);
    assert.match(d.getElementById('save-status-indicator').textContent, /Not saved/);
    w.close();
    console.log('✓ Web UI: a full or disabled browser storage is reported, not hidden.');
  }


  // ---------------------------------------------------------------- cloud accounts: setup message, sign-up, recovery, account actions
  {
    const dom = await boot(okFetch([]));
    const w = dom.window;
    const d = w.document;
    assert.ok(visible(d.getElementById('cloud-config-banner')), 'without a Supabase project the app says so');
    assert.match(d.getElementById('cloud-config-banner').textContent, /js\/supabase-config\.js/);
    await signUp(w, 'cloud.person@school.edu');
    assert.match(alertText(d), /not set up yet/);
    assert.ok(!visible(d.getElementById('auth-sub-otp')), 'no code screen without a configured provider');
    w.close();
    console.log('✓ Web UI: without a Supabase project, cloud sign-up says so plainly and sends nothing.');
  }

  {
    const api = createFakeSupabase();
    const dom = await boot(okFetch([]));
    const w = dom.window;
    const d = w.document;
    enableCloud(w, api);
    await signUp(w, 'new.teacher@school.edu');
    const instruction = d.getElementById('otp-instruction-text').textContent;
    assert.ok(visible(d.getElementById('auth-sub-otp')), 'the code screen opens after sign-up');
    assert.match(instruction, /new\.teacher@school\.edu/);
    assert.ok(!visible(d.getElementById('otp-demo-hint-box')), 'a cloud code is never shown on screen');
    assert.ok(!/\b\d{6}\b/.test(instruction), 'the code is not printed in the page');
    await enterCode(w, api.mailbox.at(-1).token);
    assert.strictEqual(d.getElementById('dd-user-email').textContent, 'new.teacher@school.edu');
    assert.strictEqual(d.getElementById('user-name-disp').textContent, 'Real');
    assert.ok(!d.getElementById('auth-modal').classList.contains('active'), 'confirmed: the dialog closes and the account is in');
    // a brand-new account starts from scratch: no students, no GPA, no 0% or F anywhere
    assert.strictEqual(d.getElementById('cohort-count').textContent, '0');
    assert.strictEqual(d.getElementById('cohort-avg').textContent, '—');
    assert.strictEqual(d.getElementById('live-gpa').textContent, '—');
    assert.strictEqual(d.getElementById('live-percentage').textContent, '—');
    assert.match(d.getElementById('roster-table-body').textContent, /No students yet/);
    // the workspace panels only: the sign-in dialog still offers the demo accounts by name
    const workspaceText = [...d.querySelectorAll('.view-panel')].map(p => p.textContent).join(' ');
    const leak = workspaceText.match(/.{0,40}(\b0\.00\b|Alexander|Ethan|Samantha|Marcus Holloway|Vance).{0,40}/);
    assert.ok(!leak, 'no demo numbers or names: ' + (leak && JSON.stringify(leak[0])));
    // typing a student's name in the Studio adds that student to the class (the draft becomes real)
    d.getElementById('student-name').value = 'Ada Lovelace';
    d.getElementById('student-name').dispatchEvent(new w.Event('input', { bubbles: true }));
    await sleep(700);
    assert.strictEqual(d.getElementById('cohort-count').textContent, '1', 'the new student is in the class');
    assert.match(d.getElementById('roster-table-body').textContent, /Ada Lovelace/);
    assert.strictEqual(d.getElementById('cohort-avg').textContent, '—', 'without marks there is still no average');
    const saved = JSON.parse(w.localStorage.getItem(Object.keys(w.localStorage).find(k => k.includes('sandbox')) || 'none') || 'null');
    assert.ok(saved === null || saved.classData.students.length === 1, 'the saved workspace has exactly one student');
    assert.deepStrictEqual(w.__errors, [], 'no script errors: ' + w.__errors.join(' | '));
    w.close();
    console.log('✓ Web UI: cloud sign-up sends a code, never shows it, and the code signs the new account in.');
  }

  {
    const api = createFakeSupabase({ resendIntervalMs: 0 });
    api.seedUser('tia@school.edu', 'Old-Pass-1', { full_name: 'Tia Teacher', role: 'faculty', school: 'Apex' });
    const dom = await boot(okFetch([]));
    const w = dom.window;
    const d = w.document;
    enableCloud(w, api);

    // step 1: an unknown address gets the same answer as a real one, and no e-mail is sent
    d.getElementById('link-forgot-password').click();
    assert.ok(visible(d.getElementById('auth-sub-forgot')));
    d.getElementById('forgot-email').value = 'nobody@school.edu';
    fire(w, d.getElementById('forgot-form'), 'submit');
    await sleep(300);
    const unknownText = d.getElementById('otp-instruction-text').textContent;
    assert.match(unknownText, /If an account exists with this email address/);
    assert.strictEqual(api.mailbox.filter((m) => m.to === 'nobody@school.edu').length, 0);
    d.getElementById('btn-otp-change-email').click();
    d.getElementById('forgot-email').value = 'tia@school.edu';
    fire(w, d.getElementById('forgot-form'), 'submit');
    await sleep(300);
    const knownText = d.getElementById('otp-instruction-text').textContent;
    assert.match(knownText, /If an account exists with this email address/, 'the same wording for a real account');
    assert.ok(!visible(d.getElementById('otp-demo-hint-box')));

    // step 2: a wrong code is refused with a clear message
    const code = api.mailbox.filter((m) => m.to === 'tia@school.edu').at(-1).token;
    await enterCode(w, code === '000000' ? '111111' : '000000');
    assert.match(alertText(d), /invalid or has expired/);
    assert.ok(visible(d.getElementById('auth-sub-otp')), 'still on the code step');
    await enterCode(w, code);
    assert.ok(visible(d.getElementById('auth-sub-reset')), 'the right code opens the new-password step');

    // step 3: the rules and the confirmation are checked before anything changes
    const setPasswords = (a, b) => {
      d.getElementById('reset-new-password').value = a;
      d.getElementById('reset-confirm-password').value = b;
    };
    setPasswords('New-Pass-2', 'New-Pass-3');
    fire(w, d.getElementById('reset-password-form'), 'submit');
    await sleep(300);
    assert.match(alertText(d), /do not match/);
    setPasswords('onlyletters', 'onlyletters');
    fire(w, d.getElementById('reset-password-form'), 'submit');
    await sleep(300);
    assert.match(alertText(d), /letter and one number/);
    assert.strictEqual(api.users.get('tia@school.edu').password, 'Old-Pass-1', 'nothing changed yet');
    setPasswords('New-Pass-2', 'New-Pass-2');
    fire(w, d.getElementById('reset-password-form'), 'submit');
    await sleep(400);
    assert.ok(visible(d.getElementById('auth-sub-signin')), 'back to sign in after the change');
    assert.strictEqual(d.getElementById('signin-email').value, 'tia@school.edu');
    assert.match(d.getElementById('auth-modal').textContent, /Sign In/);

    // the new password signs in; the old one does not
    await signInWith(w, 'tia@school.edu', 'Old-Pass-1');
    assert.match(alertText(d), /incorrect/);
    await signInWith(w, 'tia@school.edu', 'New-Pass-2');
    assert.strictEqual(d.getElementById('dd-user-email').textContent, 'tia@school.edu');
    assert.deepStrictEqual(w.__errors, [], 'no script errors: ' + w.__errors.join(' | '));
    w.close();
    console.log('✓ Web UI: three-step recovery: same wording for every address, codes checked, password changed only after the code.');
  }

  {
    const dom = await boot(okFetch([]), (w0) => { w0.sessionStorage.setItem('apex_cloud_recovery_email', 'tia@school.edu'); });
    const d = dom.window.document;
    assert.ok(d.getElementById('auth-modal').classList.contains('active'));
    assert.ok(visible(d.getElementById('auth-sub-reset')), 'a reload in the middle of a reset resumes at the new-password step');
    assert.strictEqual(d.getElementById('user-name-disp').textContent, 'Guest', 'and it does not sign the user in');
    dom.window.close();
    console.log('✓ Web UI: a reload during a password reset cannot skip the code.');
  }

  {
    const api = createFakeSupabase({ resendIntervalMs: 0 });
    api.seedUser('owner@school.edu', 'Owner-Pass-1', { full_name: 'Olu Owner', role: 'faculty', school: 'Apex' });
    const dom = await boot(okFetch([]));
    const w = dom.window;
    const d = w.document;
    enableCloud(w, api);
    await signInWith(w, 'owner@school.edu', 'Owner-Pass-1');
    assert.match(d.getElementById('user-name-disp').textContent, /Olu/);
    assert.strictEqual(d.getElementById('menu-delete-account').style.display, '', 'a cloud account can be deleted');
    assert.strictEqual(d.getElementById('menu-upgrade-cloud').style.display, 'none', 'a cloud account has nothing to upgrade');

    d.getElementById('menu-change-password').click();
    assert.ok(visible(d.getElementById('auth-sub-change')));
    const fillChange = (current, next) => {
      d.getElementById('change-current-password').value = current;
      d.getElementById('change-new-password').value = next;
      d.getElementById('change-confirm-password').value = next;
      fire(w, d.getElementById('change-password-form'), 'submit');
    };
    fillChange('Wrong-Pass-9', 'Owner-Pass-2');
    await sleep(400);
    assert.match(alertText(d), /current password is incorrect/);
    fillChange('Owner-Pass-1', 'Owner-Pass-2');
    await sleep(400);
    assert.ok(!d.getElementById('auth-modal').classList.contains('active'), 'the dialog closes after the change');

    d.getElementById('menu-sign-out').click();
    await sleep(100);
    assert.strictEqual(d.getElementById('user-name-disp').textContent, 'Guest');
    await signInWith(w, 'owner@school.edu', 'Owner-Pass-2');
    assert.match(d.getElementById('user-name-disp').textContent, /Olu/, 'the new password works');

    d.getElementById('menu-delete-account').click();
    d.getElementById('delete-password').value = 'Owner-Pass-2';
    d.getElementById('delete-confirm-text').value = 'delete';
    fire(w, d.getElementById('delete-account-form'), 'submit');
    await sleep(300);
    assert.match(alertText(d), /Type DELETE/);
    assert.ok(api.users.has('owner@school.edu'), 'nothing is deleted without the typed confirmation');
    d.getElementById('delete-confirm-text').value = 'DELETE';
    fire(w, d.getElementById('delete-account-form'), 'submit');
    await sleep(500);
    assert.strictEqual(api.users.has('owner@school.edu'), false, 'the account is deleted');
    assert.strictEqual(d.getElementById('user-name-disp').textContent, 'Guest');
    assert.deepStrictEqual(w.__errors, [], 'no script errors: ' + w.__errors.join(' | '));
    w.close();
    console.log('✓ Web UI: cloud accounts change their password and delete themselves after re-checking the password.');
  }

  {
    const api = createFakeSupabase({ resendIntervalMs: 0 });
    const dom = await boot(okFetch([]));
    const w = dom.window;
    const d = w.document;
    enableCloud(w, api);
    await signInWith(w, 'teacher@apex.edu', 'Password123!');
    assert.match(d.getElementById('user-name-disp').textContent, /Marcus/, 'a local demo account still signs in locally');
    assert.notStrictEqual(d.getElementById('menu-upgrade-cloud').style.display, 'none', 'a local account can be upgraded');
    d.getElementById('menu-upgrade-cloud').click();
    assert.ok(visible(d.getElementById('auth-sub-upgrade')));
    assert.strictEqual(d.getElementById('upgrade-email').value, 'teacher@apex.edu');
    d.getElementById('upgrade-password').value = 'Password123!';
    fire(w, d.getElementById('upgrade-form'), 'submit');
    await sleep(500);
    assert.strictEqual(d.getElementById('upgrade-password').value, '', 'the password is not kept in the form');
    assert.ok(visible(d.getElementById('auth-sub-otp')), 'the cloud account needs its e-mailed code');
    await enterCode(w, api.mailbox.at(-1).token);
    assert.match(d.getElementById('user-name-disp').textContent, /Marcus/);
    assert.ok(api.users.has('teacher@apex.edu'), 'the cloud account exists');
    assert.ok(w.eval('AuthManager').findLocalAccount('teacher@apex.edu').migratedTo, 'the local record is marked, kept as a backup');
    assert.strictEqual(d.getElementById('menu-upgrade-cloud').style.display, 'none');
    assert.strictEqual(d.getElementById('menu-delete-account').style.display, '');
    assert.deepStrictEqual(w.__errors, [], 'no script errors: ' + w.__errors.join(' | '));
    w.close();
    console.log('✓ Web UI: a local account upgrades to a cloud account after a checked code.');
  }

  console.log('\nWeb UI checks passed.');
})().catch((error) => {
  console.error('Web UI test FAILED:', error);
  process.exit(1);
});
