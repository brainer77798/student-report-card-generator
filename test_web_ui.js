/**
 * Browser-level tests for the web app (the real index.html in a DOM), against the fake Supabase project.
 *
 * Sign-in is required. Accounts, codes, password recovery and the account's workspace all go through the same
 * code paths as the live app; the fake sends no e-mail and makes no network calls.
 */

const assert = require('assert');
let JSDOM, ResourceLoader;
try {
  ({ JSDOM, ResourceLoader } = require('jsdom'));
} catch (e) {
  console.log('- Web UI test skipped: jsdom is not installed (run `npm install`).');
  process.exit(0);
}
const fs = require('fs');
const path = require('path');
const createFakeSupabase = require('./fake-supabase.js');

const ROOT = __dirname;
const ORIGIN = 'http://localhost:3000/';
// The shipped config points at the real project. The UI tests never reach it: they load an empty config and
// enable the fake explicitly.
const TEST_CLOUD_CONFIG = "window.APEX_SUPABASE_CONFIG = { url: '', publishableKey: '', otpLength: 6 };";
const cloudConfig = { url: 'https://demo-project.supabase.co', publishableKey: 'sb_publishable_test_key' };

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

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const visible = (el) => el.style.display !== 'none';
const noNetwork = async () => { throw new Error('the app must not call the network in this test'); };

async function boot(fetchImpl = noNetwork, preload) {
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
      w.print = () => {};
      w.HTMLCanvasElement.prototype.getContext = () => null;
      w.__errors = [];
      w.addEventListener('error', (e) => w.__errors.push(e.message));
      if (preload) preload(w);
    }
  });
  await new Promise((resolve) => (dom.window.document.readyState === 'complete' ? resolve() : dom.window.addEventListener('load', resolve)));
  await sleep(150);
  return dom;
}

function fire(w, el, type = 'submit') {
  el.dispatchEvent(new w.Event(type, { bubbles: true, cancelable: true }));
}

function enableCloud(w, api) {
  const result = w.eval('CloudAuth').init({ config: cloudConfig, createClient: api.createClient });
  assert.strictEqual(result.configured, true, result.error);
}

async function signUp(w, email, name = 'Real Person') {
  const d = w.document;
  d.getElementById('auth-tab-signup').click();
  d.getElementById('signup-name').value = name;
  d.getElementById('signup-email').value = email;
  d.getElementById('signup-role').value = 'faculty';
  d.getElementById('signup-password').value = 'SecurePassword123!';
  d.getElementById('signup-confirm-password').value = 'SecurePassword123!';
  fire(w, d.getElementById('signup-form'));
  await sleep(300);
}

async function enterCode(w, code) {
  const d = w.document;
  [...d.querySelectorAll('.otp-box')].forEach((box, i) => { box.value = code[i]; });
  fire(w, d.getElementById('otp-form'));
  await sleep(400);
}

async function signInWith(w, email, password) {
  const d = w.document;
  d.getElementById('auth-tab-signin')?.click();
  d.getElementById('signin-email').value = email;
  d.getElementById('signin-password').value = password;
  fire(w, d.getElementById('signin-form'));
  await sleep(600);
}

const alertText = (d) => d.getElementById('auth-alert-box').textContent;
const latest = (api, to, type) => api.mailbox.filter((m) => m.to === to && (!type || m.type === type)).pop();

(async () => {
  // ---------------------------------------------------------------- nobody uses the app without signing in
  {
    const dom = await boot();
    const w = dom.window;
    const d = w.document;
    assert.ok(d.getElementById('auth-modal').classList.contains('active'), 'the sign-in dialog opens first');
    assert.strictEqual(d.getElementById('close-auth-modal-btn').style.display, 'none', 'it cannot be closed while signed out');
    d.dispatchEvent(new w.KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
    assert.ok(d.getElementById('auth-modal').classList.contains('active'), 'Escape does not get past the sign-in');
    assert.strictEqual(d.getElementById('user-name-disp').textContent, 'Not signed in');
    assert.ok(visible(d.getElementById('cloud-config-banner')), 'without a project the app says so');
    assert.strictEqual(d.getElementById('demo-login-faculty'), null, 'no demo sign-in exists');
    const text = d.body.textContent;
    assert.doesNotMatch(text, /Password123|Alexander Chen|Demo mode|Delivery Center|sample dataset/i, 'no demo wording anywhere');
    assert.deepStrictEqual(w.__errors, [], 'no script errors: ' + w.__errors.join(' | '));
    dom.window.close();
    console.log('✓ Web UI: sign-in is required; the dialog cannot be skipped; no demo sign-in or demo wording.');
  }

  // ---------------------------------------------------------------- sign-up, blank workspace, saved to the account
  {
    const api = createFakeSupabase();
    const dom = await boot(api.fetch);
    const w = dom.window;
    const d = w.document;
    enableCloud(w, api);
    await signUp(w, 'new.teacher@school.edu');
    assert.ok(visible(d.getElementById('auth-sub-otp')), 'the code screen opens after sign-up');
    assert.strictEqual(d.getElementById('otp-demo-hint-box'), null, 'there is no on-screen code box at all');
    assert.ok(!/\b\d{6}\b/.test(d.getElementById('otp-instruction-text').textContent), 'the code is not printed in the page');
    await enterCode(w, latest(api, 'new.teacher@school.edu', 'signup').token);
    assert.strictEqual(d.getElementById('dd-user-email').textContent, 'new.teacher@school.edu');
    assert.ok(!d.getElementById('auth-modal').classList.contains('active'));
    assert.strictEqual(d.getElementById('cohort-count').textContent, '0', 'a new account starts with no students');
    assert.strictEqual(d.getElementById('cohort-avg').textContent, '—');
    assert.strictEqual(d.getElementById('live-gpa').textContent, '—');
    assert.match(d.getElementById('roster-table-body').textContent, /No students yet/);
    assert.strictEqual(api.workspaces.size, 0, 'nothing is saved before the teacher adds anything');

    d.getElementById('student-name').value = 'Ada Lovelace';
    fire(w, d.getElementById('student-name'), 'input');
    await sleep(900);
    assert.strictEqual(d.getElementById('cohort-count').textContent, '1', 'typing a name adds the student');
    assert.match(d.getElementById('save-status-indicator').textContent, /Saved to your account/);
    const saved = [...api.workspaces.values()][0];
    assert.strictEqual(saved.classData.students[0].name, 'Ada Lovelace', 'the workspace is in the account row');
    assert.deepStrictEqual(Object.keys(w.localStorage).filter((k) => k.startsWith('gradeapp_sandbox')), [], 'nothing is kept only in this browser');

    d.getElementById('menu-sign-out').click();
    await sleep(400);
    assert.ok(d.getElementById('auth-modal').classList.contains('active'), 'signed out: the dialog returns');
    assert.strictEqual(d.getElementById('cohort-count').textContent, '0', 'the signed-out screen shows no account data');
    await signInWith(w, 'new.teacher@school.edu', 'SecurePassword123!');
    assert.strictEqual(d.getElementById('cohort-count').textContent, '1', 'signing in again brings the saved student back');
    assert.deepStrictEqual(w.__errors, [], 'no script errors: ' + w.__errors.join(' | '));
    w.close();
    console.log('✓ Web UI: sign-up with the e-mailed code opens a blank workspace; typed students are saved to the account.');
  }

  // ---------------------------------------------------------------- failures are shown, never hidden
  {
    const api = createFakeSupabase();
    api.seedUser('owner@school.edu', 'Owner-Pass-1', { full_name: 'Olu Owner', role: 'faculty', school: 'Apex' });
    const dom = await boot(api.fetch);
    const w = dom.window;
    const d = w.document;
    enableCloud(w, api);
    api.restFailure = 500;
    await signInWith(w, 'owner@school.edu', 'Owner-Pass-1');
    assert.ok(d.getElementById('auth-modal').classList.contains('active'), 'a workspace that cannot be loaded does not open');
    assert.match(alertText(d), /could not be|not set up|Network/, alertText(d));
    assert.notStrictEqual(d.getElementById('dd-user-email').textContent, 'owner@school.edu', 'and nothing is shown as loaded');
    api.restFailure = 0;
    await signInWith(w, 'owner@school.edu', 'Owner-Pass-1');
    assert.strictEqual(d.getElementById('dd-user-email').textContent, 'owner@school.edu');
    d.getElementById('student-name').value = 'Pat';
    fire(w, d.getElementById('student-name'), 'input');
    api.restFailure = 500;
    await sleep(900);
    assert.match(d.getElementById('save-status-indicator').textContent, /Not saved/, 'a failed save is said out loud');
    api.restFailure = 0;
    dom.window.close();
    console.log('✓ Web UI: a workspace that cannot load does not open, and a failed save says so.');
  }

  // ---------------------------------------------------------------- privacy between accounts
  {
    const api = createFakeSupabase();
    const dom = await boot(api.fetch);
    const w = dom.window;
    const d = w.document;
    enableCloud(w, api);
    await signUp(w, 'first.teacher@school.edu');
    await enterCode(w, latest(api, 'first.teacher@school.edu', 'signup').token);
    d.getElementById('student-name').value = 'Only Mine';
    fire(w, d.getElementById('student-name'), 'input');
    await sleep(900);
    d.getElementById('menu-sign-out').click();
    await sleep(400);
    await signUp(w, 'second.teacher@school.edu', 'Second Teacher');
    await enterCode(w, latest(api, 'second.teacher@school.edu', 'signup').token);
    assert.strictEqual(d.getElementById('cohort-count').textContent, '0', 'another account never sees the first workspace');
    assert.doesNotMatch(d.body.textContent, /Only Mine/);
    dom.window.close();
    console.log('✓ Web UI: each account sees only its own workspace.');
  }

  // ---------------------------------------------------------------- forgot password: three steps, same answer for any address
  {
    const api = createFakeSupabase({ resendIntervalMs: 0 });
    api.seedUser('tia@school.edu', 'Old-Pass-1', { full_name: 'Tia Teacher', role: 'faculty', school: 'Apex' });
    const dom = await boot(api.fetch);
    const w = dom.window;
    const d = w.document;
    enableCloud(w, api);
    d.getElementById('link-forgot-password').click();
    d.getElementById('forgot-email').value = 'nobody@school.edu';
    fire(w, d.getElementById('forgot-form'));
    await sleep(300);
    const unknownText = d.getElementById('otp-instruction-text').textContent;
    assert.match(unknownText, /If an account exists with this email address/);
    assert.strictEqual(api.mailbox.filter((m) => m.to === 'nobody@school.edu').length, 0);
    d.getElementById('btn-otp-change-email').click();
    d.getElementById('forgot-email').value = 'tia@school.edu';
    fire(w, d.getElementById('forgot-form'));
    await sleep(300);
    assert.match(d.getElementById('otp-instruction-text').textContent, /If an account exists with this email address/);
    const code = latest(api, 'tia@school.edu', 'recovery').token;
    await enterCode(w, code === '000000' ? '111111' : '000000');
    assert.match(alertText(d), /invalid or has expired/);
    await enterCode(w, code);
    assert.ok(visible(d.getElementById('auth-sub-reset')), 'the right code opens the new-password step');
    const set = (a, b) => { d.getElementById('reset-new-password').value = a; d.getElementById('reset-confirm-password').value = b; };
    set('New-Pass-2', 'New-Pass-3');
    fire(w, d.getElementById('reset-password-form'));
    await sleep(200);
    assert.match(alertText(d), /do not match/);
    set('onlyletters', 'onlyletters');
    fire(w, d.getElementById('reset-password-form'));
    await sleep(200);
    assert.match(alertText(d), /letter and one number/);
    assert.strictEqual(api.users.get('tia@school.edu').password, 'Old-Pass-1', 'nothing changed yet');
    set('New-Pass-2', 'New-Pass-2');
    fire(w, d.getElementById('reset-password-form'));
    await sleep(400);
    assert.ok(visible(d.getElementById('auth-sub-signin')), 'back to sign in');
    assert.strictEqual(d.getElementById('signin-email').value, 'tia@school.edu');
    await signInWith(w, 'tia@school.edu', 'Old-Pass-1');
    assert.match(alertText(d), /incorrect/);
    await signInWith(w, 'tia@school.edu', 'New-Pass-2');
    assert.strictEqual(d.getElementById('dd-user-email').textContent, 'tia@school.edu');
    assert.deepStrictEqual(w.__errors, [], 'no script errors: ' + w.__errors.join(' | '));
    dom.window.close();
    console.log('✓ Web UI: three-step recovery; the same wording for any address; the password changes only after the code.');
  }

  {
    const api = createFakeSupabase({ resendIntervalMs: 0 });
    api.seedUser('tia@school.edu', 'Old-Pass-1', { full_name: 'Tia Teacher', role: 'faculty' });
    const dom = await boot(api.fetch, (w0) => { w0.sessionStorage.setItem('apex_cloud_recovery_email', 'tia@school.edu'); });
    const d = dom.window.document;
    assert.ok(d.getElementById('auth-modal').classList.contains('active'));
    assert.ok(visible(d.getElementById('auth-sub-reset')), 'a reload in the middle of a reset resumes at the new-password step');
    assert.strictEqual(d.getElementById('user-name-disp').textContent, 'Not signed in', 'and it does not sign the user in');
    dom.window.close();
    console.log('✓ Web UI: a reload during a password reset cannot skip the code.');
  }

  // ---------------------------------------------------------------- account actions
  {
    const api = createFakeSupabase({ resendIntervalMs: 0 });
    api.seedUser('owner@school.edu', 'Owner-Pass-1', { full_name: 'Olu Owner', role: 'faculty', school: 'Apex' });
    const dom = await boot(api.fetch);
    const w = dom.window;
    const d = w.document;
    enableCloud(w, api);
    await signInWith(w, 'owner@school.edu', 'Owner-Pass-1');
    assert.match(d.getElementById('user-name-disp').textContent, /Olu/);
    assert.strictEqual(d.getElementById('menu-delete-account').style.display, '', 'a cloud account can be deleted');

    d.getElementById('menu-change-password').click();
    const fillChange = (current, next) => {
      d.getElementById('change-current-password').value = current;
      d.getElementById('change-new-password').value = next;
      d.getElementById('change-confirm-password').value = next;
      fire(w, d.getElementById('change-password-form'));
    };
    fillChange('Wrong-Pass-9', 'Owner-Pass-2');
    await sleep(300);
    assert.match(alertText(d), /current password is incorrect/);
    fillChange('Owner-Pass-1', 'Owner-Pass-2');
    await sleep(400);
    assert.ok(!d.getElementById('auth-modal').classList.contains('active'), 'the dialog closes after the change');

    d.getElementById('menu-sign-out').click();
    await sleep(300);
    await signInWith(w, 'owner@school.edu', 'Owner-Pass-2');
    assert.match(d.getElementById('user-name-disp').textContent, /Olu/, 'the new password works');

    d.getElementById('menu-delete-account').click();
    d.getElementById('delete-password').value = 'Owner-Pass-2';
    d.getElementById('delete-confirm-text').value = 'delete';
    fire(w, d.getElementById('delete-account-form'));
    await sleep(300);
    assert.match(alertText(d), /Type DELETE/);
    assert.ok(api.users.has('owner@school.edu'));
    d.getElementById('delete-confirm-text').value = 'DELETE';
    fire(w, d.getElementById('delete-account-form'));
    await sleep(500);
    assert.strictEqual(api.users.has('owner@school.edu'), false, 'the account is deleted');
    assert.strictEqual(d.getElementById('user-name-disp').textContent, 'Not signed in');
    assert.deepStrictEqual(w.__errors, [], 'no script errors: ' + w.__errors.join(' | '));
    w.close();
    console.log('✓ Web UI: change password re-checks the current one; deletion needs the password and the typed word.');
  }

  console.log('\nWeb UI checks passed.');
})().catch((error) => {
  console.error('Web UI test FAILED:', error);
  process.exit(1);
});
