/**
 * Tests for the cloud accounts (js/cloud-auth.js) and the account router (js/account.js). Supabase is replaced by
 * fake-supabase.js, which follows Supabase Auth's rules but sends no e-mail: the e-mailed links are read from its
 * mailbox, the way a person opens the link in their inbox. Nothing here touches the network.
 *
 * The real Supabase project and the real SMTP provider can only be tested with your own project; see
 * SUPABASE_SETUP.md ("Test the e-mail links").
 */

const assert = require('assert');
const createFakeSupabase = require('./fake-supabase.js');

global.StorageManager = require('./js/storage.js');
global.CloudAuth = require('./js/cloud-auth.js');
global.Account = require('./js/account.js');

const { StorageManager, CloudAuth, Account } = global;
const config = { url: 'https://demo-project.supabase.co', publishableKey: 'sb_publishable_test_key' };

// A link that was never sent: it is well formed, so it reaches the provider and is refused there.
const UNKNOWN_LINK = '0'.repeat(64);

function connect(api = createFakeSupabase(), extra = {}) {
  const result = CloudAuth.init({ config: { ...config, ...extra }, createClient: api.createClient });
  assert.strictEqual(result.configured, true, result.error);
  return api;
}

// The token_hash of the newest e-mailed link of this kind ('signup' or 'recovery')
function lastLink(api, email, type) {
  const mails = api.mailbox.filter((m) => m.to === email && (!type || m.type === type));
  assert.ok(mails.length > 0, `no ${type || ''} e-mail was sent to ${email}`);
  return mails[mails.length - 1].token;
}

function jwtLike(payload) {
  const part = Buffer.from(JSON.stringify(payload)).toString('base64').replace(/=+$/, '').replace(/\+/g, '-').replace(/\//g, '_');
  return `eyJhbGciOiJIUzI1NiJ9.${part}.signature`;
}

function makeStore() {
  const map = new Map();
  return {
    getItem: (k) => (map.has(k) ? map.get(k) : null),
    setItem: (k, v) => map.set(k, String(v)),
    removeItem: (k) => map.delete(k)
  };
}


(async () => {
  // ---------------------------------------------------------------- not configured
  {
    const result = CloudAuth.init({ config: { url: '', publishableKey: '' } });
    assert.strictEqual(result.configured, false);
    assert.match(CloudAuth.configError(), /SUPABASE_SETUP\.md/);
    const reg = await CloudAuth.register({ name: 'Ann Lee', email: 'ann@school.edu', password: 'Summer2026' });
    assert.strictEqual(reg.success, false);
    assert.strictEqual(reg.configured, false);
    assert.strictEqual((await CloudAuth.requestPasswordReset('ann@school.edu')).success, false);
    assert.strictEqual(await CloudAuth.restore(), null);
    console.log('✓ Cloud accounts: an unconfigured app says so clearly and makes no requests.');
  }

  // ---------------------------------------------------------------- configuration safety
  {
    const payload = (role) => jwtLike({ role, iss: 'supabase' });
    assert.strictEqual(CloudAuth.init({ config: { url: config.url, publishableKey: payload('service_role') }, createClient: createFakeSupabase().createClient }).configured, false);
    assert.match(CloudAuth.configError(), /service-role/, 'a secret key is refused before anything is sent');
    assert.strictEqual(CloudAuth.init({ config: { url: 'http://example.com', publishableKey: 'sb_publishable_x' }, createClient: createFakeSupabase().createClient }).configured, false);
    assert.match(CloudAuth.configError(), /https/);
    assert.strictEqual(CloudAuth.init({ config: { url: 'http://127.0.0.1:54321', publishableKey: 'sb_publishable_x' }, createClient: createFakeSupabase().createClient }).configured, true, 'a local Supabase on localhost is allowed');
    assert.strictEqual(CloudAuth.init({ config: { url: config.url, publishableKey: payload('anon') }, createClient: createFakeSupabase().createClient }).configured, true, 'a legacy anon key is fine');
    assert.strictEqual(CloudAuth.init({ config: config, createClient: undefined }).configured, false);
    assert.match(CloudAuth.configError(), /SDK did not load/);
    console.log('✓ Configuration: only the URL and the publishable key are accepted; a service-role key is refused.');
  }

  // ---------------------------------------------------------------- the e-mailed link is read the same way everywhere
  {
    const token = 'a'.repeat(64);
    assert.deepStrictEqual(CloudAuth.linkFromQuery(`?token_hash=${token}&type=email`), { tokenHash: token, kind: 'email' }, 'sign-up link');
    assert.deepStrictEqual(CloudAuth.linkFromQuery(`?token_hash=${token}&type=recovery`), { tokenHash: token, kind: 'recovery' }, 'reset link');
    assert.strictEqual(CloudAuth.linkFromQuery(`?token_hash=${token}&type=signup`).kind, 'email', 'the signup alias is accepted');
    assert.strictEqual(CloudAuth.linkFromQuery(`?token_hash=${token}&type=magiclink`), null, 'other link types are ignored');
    assert.strictEqual(CloudAuth.linkFromQuery('?token_hash=short&type=email'), null, 'a short token is ignored');
    assert.strictEqual(CloudAuth.linkFromQuery('?token_hash=%3Cscript%3E&type=email'), null, 'a token with unsafe characters is ignored');
    assert.strictEqual(CloudAuth.linkFromQuery('?type=recovery'), null, 'a link without a token is ignored');
    assert.strictEqual(CloudAuth.linkFromQuery(''), null, 'a page without a link does nothing');
    assert.deepStrictEqual(Account.linkFromQuery(`?token_hash=${token}&type=email`), { tokenHash: token, kind: 'email' }, 'the account router reads links the same way');
    console.log('✓ Links: the sign-up and reset links are read from the address; anything else is ignored.');
  }

  // ---------------------------------------------------------------- disposable addresses are refused at sign-up
  {
    const api = connect();
    const refusedSignUp = await CloudAuth.register({ name: 'Temp Person', email: 'someone@mailinator.com', password: 'Summer2026' });
    assert.strictEqual(refusedSignUp.success, false);
    assert.match(refusedSignUp.error, /permanent email address/);
    assert.strictEqual(api.requests.length, 0, 'nothing is sent for a disposable address');
    console.log('✓ Sign-up: disposable addresses are refused before anything is sent.');
  }

  // ---------------------------------------------------------------- sign-up validation
  {
    const api = connect();
    assert.match((await CloudAuth.register({ name: 'A', email: 'a@school.edu', password: 'Summer2026' })).error, /at least 2/);
    assert.match((await CloudAuth.register({ name: 'Ann Lee', email: 'not-an-email', password: 'Summer2026' })).error, /valid email/);
    assert.match((await CloudAuth.register({ name: 'Ann Lee', email: 'ann@school.edu', password: 'onlyletters' })).error, /letter and one number/);
    assert.match((await CloudAuth.register({ name: 'Ann Lee', email: 'ann@school.edu', password: 'Sh0rt' })).error, /at least 8/);
    assert.match((await CloudAuth.register({ name: 'Ann Lee', email: 'ann@school.edu', password: 'a1'.repeat(65) })).error, /128/);
    assert.match((await CloudAuth.register({ name: 'Ann Lee', email: 'ann@school.edu', password: 'Summer2026', role: 'root' })).error, /account type/);
    assert.strictEqual(api.requests.length, 0, 'invalid input never reaches Supabase');
    console.log('✓ Sign-up validation: name, e-mail, password rules and account type are checked before any request.');
  }

  // ---------------------------------------------------------------- sign-up, confirmation link, single use
  {
    const api = connect();
    const reg = await CloudAuth.register({ name: '  Ann Lee  ', email: '  ANN@School.edu ', password: 'Summer2026', role: 'student', institution: 'Apex Academy', rollNo: '2026-AL-7', remember: true });
    assert.strictEqual(reg.success, true);
    assert.strictEqual(reg.needsConfirmation, true);
    assert.strictEqual(reg.session, null, 'an unconfirmed account is never a session');
    assert.strictEqual(reg.email, 'ann@school.edu');
    assert.match(reg.message, /^Welcome to Apex Grade Studio/, 'the answer is a welcome with a link, not a code');
    const stored = api.users.get('ann@school.edu');
    assert.strictEqual(stored.confirmed, false);
    assert.deepStrictEqual(stored.metadata, { full_name: 'Ann Lee', role: 'student', school: 'Apex Academy', roll_no: '2026-AL-7' });
    const token = lastLink(api, 'ann@school.edu', 'signup');
    assert.match(token, /^[0-9a-f]{64}$/, 'the e-mailed link carries a one-time token_hash');

    assert.strictEqual((await CloudAuth.login({ email: 'ann@school.edu', password: 'Summer2026' })).needsConfirmation, true, 'sign-in is refused until the link is opened');
    const wrong = await CloudAuth.verifySignupLink({ tokenHash: UNKNOWN_LINK });
    assert.strictEqual(wrong.success, false);
    assert.match(wrong.error, /invalid, has expired, or has already been used/);
    assert.strictEqual(await CloudAuth.restore(), null);

    const ok = await CloudAuth.verifySignupLink({ tokenHash: token });
    assert.strictEqual(ok.success, true);
    assert.strictEqual(ok.session.email, 'ann@school.edu');
    assert.strictEqual(ok.session.name, 'Ann Lee');
    assert.strictEqual(ok.session.role, 'student');
    assert.strictEqual(ok.session.rollNo, '2026-AL-7');
    assert.strictEqual(ok.session.provider, 'supabase');
    assert.strictEqual((await CloudAuth.verifySignupLink({ tokenHash: token })).success, false, 'a confirmation link works once');
    assert.strictEqual((await CloudAuth.login({ email: 'ann@school.edu', password: 'Summer2026' })).success, true, 'after the link, sign-in works');

    // a sign-up link cannot reset a password; a new link inside the resend interval is refused by the provider
    const boApi = connect(createFakeSupabase());
    await CloudAuth.register({ name: 'Bo Chen', email: 'bo@school.edu', password: 'Summer2026' });
    const boLink = lastLink(boApi, 'bo@school.edu', 'signup');
    assert.strictEqual((await CloudAuth.verifyPasswordResetLink({ tokenHash: boLink })).success, false, 'a sign-up link cannot reset a password');
    assert.strictEqual((await CloudAuth.resendSignupLink('bo@school.edu')).success, false, 'a new link inside the interval is refused by the provider');
    console.log('✓ Sign-up: the account is created unconfirmed, the e-mailed link confirms it once, wrong links are refused.');
  }

  // ---------------------------------------------------------------- account enumeration and the three recovery steps
  {
    const api = connect(createFakeSupabase({ resendIntervalMs: 0 }));
    api.seedUser('teacher@school.edu', 'Old-Pass-1', { full_name: 'Tia Teacher', role: 'faculty', school: 'Apex' });

    const real = await CloudAuth.requestPasswordReset('teacher@school.edu');
    const unknown = await CloudAuth.requestPasswordReset('nobody@school.edu');
    assert.strictEqual(real.success, true);
    assert.strictEqual(unknown.success, true);
    assert.strictEqual(real.message, unknown.message, 'the same answer whether or not the account exists');
    assert.strictEqual(api.mailbox.filter((m) => m.to === 'nobody@school.edu').length, 0, 'no e-mail for an unknown address');
    assert.strictEqual((await CloudAuth.requestPasswordReset('not an email')).success, false);

    // step 2: a link that was never sent is refused and nothing changes
    const first = lastLink(api, 'teacher@school.edu', 'recovery');
    const bad = await CloudAuth.verifyPasswordResetLink({ tokenHash: UNKNOWN_LINK });
    assert.strictEqual(bad.success, false);
    assert.match(bad.error, /invalid, has expired, or has already been used/);
    assert.strictEqual(CloudAuth.pendingRecoveryEmail(), null);

    // step 3 needs step 2: no link opened, no password change
    const early = await CloudAuth.completePasswordReset('New-Pass-2');
    assert.strictEqual(early.success, false);
    assert.strictEqual(early.needsVerification, true);
    assert.strictEqual(api.users.get('teacher@school.edu').password, 'Old-Pass-1', 'the password never changes without an opened link');

    // an expired link is refused
    api.expireLinks('teacher@school.edu');
    assert.strictEqual((await CloudAuth.verifyPasswordResetLink({ tokenHash: first })).success, false, 'an expired link is refused');

    // a fresh link opens the reset; the recovery session cannot be used to sign in on reload
    await CloudAuth.requestPasswordReset('teacher@school.edu');
    const fresh = lastLink(api, 'teacher@school.edu', 'recovery');
    const verified = await CloudAuth.verifyPasswordResetLink({ tokenHash: fresh });
    assert.strictEqual(verified.success, true);
    assert.strictEqual(CloudAuth.pendingRecoveryEmail(), 'teacher@school.edu');
    assert.strictEqual(await CloudAuth.restore(), null, 'a reload in the middle of a reset never signs the user in');

    // step 3: the password rules and the "different password" rule apply, then the change happens
    assert.match((await CloudAuth.completePasswordReset('onlyletters')).error, /letter and one number/);
    const same = await CloudAuth.completePasswordReset('Old-Pass-1');
    assert.strictEqual(same.success, false);
    assert.match(same.error, /different from your current/);
    const done = await CloudAuth.completePasswordReset('New-Pass-2');
    assert.strictEqual(done.success, true);
    assert.match(done.message, /successfully updated/);
    assert.strictEqual(CloudAuth.pendingRecoveryEmail(), null, 'the recovery marker is cleared');
    assert.strictEqual(api.currentSession(), null, 'the recovery session is signed out');
    assert.strictEqual((await CloudAuth.login({ email: 'teacher@school.edu', password: 'Old-Pass-1' })).success, false, 'the old password no longer works');
    assert.strictEqual((await CloudAuth.login({ email: 'teacher@school.edu', password: 'New-Pass-2' })).success, true, 'the new password works');
    assert.strictEqual((await CloudAuth.verifyPasswordResetLink({ tokenHash: fresh })).success, false, 'a used reset link cannot be replayed');
    console.log('✓ Recovery: identical answers for real and unknown addresses; wrong, expired and reused links refused; password changes only after a link is opened.');
  }

  // ---------------------------------------------------------------- rate limits, network failure, cancel
  {
    const api = connect(createFakeSupabase());
    api.seedUser('rate@school.edu', 'Rate-Pass-1');
    assert.strictEqual((await CloudAuth.requestPasswordReset('rate@school.edu')).success, true);
    const limited = await CloudAuth.requestPasswordReset('rate@school.edu');
    assert.strictEqual(limited.success, false);
    assert.strictEqual(limited.throttled, true);
    assert.match(limited.error, /wait \d+ seconds/);

    connect(createFakeSupabase({ offline: true }));
    const net = await CloudAuth.login({ email: 'rate@school.edu', password: 'Rate-Pass-1' });
    assert.match(net.error, /Network problem/);
    assert.doesNotMatch(net.error, /TypeError|Failed to fetch|stack/i, 'no raw error text reaches the user');
    assert.match((await CloudAuth.requestPasswordReset('rate@school.edu')).error, /Network problem/);

    const cancelApi = connect(createFakeSupabase({ resendIntervalMs: 0 }));
    cancelApi.seedUser('cancel@school.edu', 'Cancel-Pass-1');
    await CloudAuth.requestPasswordReset('cancel@school.edu');
    await CloudAuth.verifyPasswordResetLink({ tokenHash: lastLink(cancelApi, 'cancel@school.edu', 'recovery') });
    assert.ok(CloudAuth.pendingRecoveryEmail());
    await CloudAuth.cancelPasswordReset();
    assert.strictEqual(CloudAuth.pendingRecoveryEmail(), null);
    assert.strictEqual(cancelApi.currentSession(), null, '"Back to sign in" ends the recovery session');
    console.log('✓ Abuse and failure: provider rate limits, network failures and cancel are handled without raw errors.');
  }

  // ---------------------------------------------------------------- remember-me storage choice
  {
    global.window = { localStorage: makeStore(), sessionStorage: makeStore() };
    try {
      let storage = null;
      const api = createFakeSupabase();
      const factory = (url, key, opts) => { storage = opts.auth.storage; return api.createClient(url, key, opts); };
      CloudAuth.init({ config, createClient: factory });
      CloudAuth.setRemember(false);
      storage.setItem('session-key', 'session-only');
      assert.strictEqual(window.sessionStorage.getItem('session-key'), 'session-only');
      assert.strictEqual(window.localStorage.getItem('session-key'), null, 'without "remember" nothing is written to localStorage');
      CloudAuth.setRemember(true);
      storage.setItem('session-key', 'remembered');
      assert.strictEqual(window.localStorage.getItem('session-key'), 'remembered');
      assert.strictEqual(window.sessionStorage.getItem('session-key'), null, 'a session is never kept in both places');
      assert.strictEqual(storage.getItem('session-key'), 'remembered');

      // a tab that started without "remember" keeps that choice after a reload
      window.sessionStorage.setItem('apex-grade-studio.auth', '{}');
      window.localStorage.removeItem('session-key');
      CloudAuth.init({ config, createClient: factory });
      storage.setItem('session-key', 'after-reload');
      assert.strictEqual(window.sessionStorage.getItem('session-key'), 'after-reload', 'a reload keeps the session-only choice');
      assert.strictEqual(window.localStorage.getItem('session-key'), null);
    } finally {
      delete global.window;
    }
    console.log('✓ Remember this device: remembered sessions use localStorage, others stay in this tab, and a reload keeps the choice.');
  }

  // ---------------------------------------------------------------- session restore and sign-out
  {
    const api = connect();
    api.seedUser('live@school.edu', 'Live-Pass-1', { full_name: 'Live User', role: 'admin', school: 'Apex' });
    await CloudAuth.login({ email: 'live@school.edu', password: 'Live-Pass-1', remember: true });
    const restored = await CloudAuth.restore();
    assert.strictEqual(restored.email, 'live@school.edu');
    assert.strictEqual(restored.role, 'admin');
    assert.strictEqual(restored.roleLabel, 'School Administrator');
    assert.strictEqual(restored.institution, 'Apex');
    await CloudAuth.logout();
    assert.strictEqual(await CloudAuth.restore(), null);
    console.log('✓ Session: a signed-in account is restored on reload and gone after sign-out.');
  }

  // ---------------------------------------------------------------- change password and delete (re-authenticated)
  {
    const api = connect();
    api.seedUser('owner@school.edu', 'Owner-Pass-1');
    await CloudAuth.login({ email: 'owner@school.edu', password: 'Owner-Pass-1' });
    assert.match((await CloudAuth.changePassword({ currentPassword: '', newPassword: 'Owner-Pass-2' })).error, /current password/);
    assert.match((await CloudAuth.changePassword({ currentPassword: 'Wrong-Pass-9', newPassword: 'Owner-Pass-2' })).error, /current password is incorrect/);
    assert.match((await CloudAuth.changePassword({ currentPassword: 'Owner-Pass-1', newPassword: 'Owner-Pass-1' })).error, /different from the current/);
    assert.match((await CloudAuth.changePassword({ currentPassword: 'Owner-Pass-1', newPassword: 'onlyletters' })).error, /letter and one number/);
    assert.strictEqual((await CloudAuth.changePassword({ currentPassword: 'Owner-Pass-1', newPassword: 'Owner-Pass-2' })).success, true);
    assert.strictEqual((await CloudAuth.login({ email: 'owner@school.edu', password: 'Owner-Pass-2' })).success, true);

    // a save the database refuses says why, and the reason is the grants, not a missing table
    {
      const saver = connect();
      saver.seedUser('saver@school.edu', 'Saver-Pass-1');
      await CloudAuth.login({ email: 'saver@school.edu', password: 'Saver-Pass-1' });
      const realFetch = global.fetch;
      global.fetch = saver.fetch;
      try {
        saver.restFailure = { status: 403, body: { code: '42501', message: 'permission denied for table workspaces' } };
        await assert.rejects(CloudAuth.saveWorkspace({ classData: { students: [] } }), /database permissions for the workspaces table are missing[\s\S]*20261205000000_workspace_grants\.sql/);
        saver.restFailure = { status: 404, body: { code: 'PGRST205', message: "Could not find the table 'public.workspaces' in the schema cache" } };
        await assert.rejects(CloudAuth.saveWorkspace({ classData: { students: [] } }), /workspaces table is not set up yet/);
        saver.restFailure = { status: 500, body: { message: 'internal stack trace at line 42' } };
        await assert.rejects(CloudAuth.saveWorkspace({ classData: { students: [] } }), (err) => /could not be loaded or saved/.test(err.message) && !/stack trace/.test(err.message));
        saver.restFailure = 0;
        await CloudAuth.saveWorkspace({ classData: { students: [] } });
        assert.ok(saver.workspaces.size === 1, 'once the database accepts the save, the workspace is stored');
      } finally {
        global.fetch = realFetch;
      }
      connect(api); // back to this section's project: the owner's session lives there
      console.log('✓ Workspace saves: a missing grant, a missing table and other failures each get their own plain message.');
    }

    assert.match((await CloudAuth.deleteAccount({ password: '' })).error, /Enter your password/);
    assert.match((await CloudAuth.deleteAccount({ password: 'Owner-Pass-1' })).error, /current password is incorrect/);
    assert.strictEqual(api.users.has('owner@school.edu'), true, 'a wrong password deletes nothing');
    const gone = await CloudAuth.deleteAccount({ password: 'Owner-Pass-2' });
    assert.strictEqual(gone.success, true);
    assert.strictEqual(api.users.has('owner@school.edu'), false);
    assert.strictEqual(await CloudAuth.restore(), null);

    const notDeployed = connect(createFakeSupabase({ functionDeployed: false }));
    notDeployed.seedUser('kept@school.edu', 'Kept-Pass-1');
    await CloudAuth.login({ email: 'kept@school.edu', password: 'Kept-Pass-1' });
    const refused = await CloudAuth.deleteAccount({ password: 'Kept-Pass-1' });
    assert.strictEqual(refused.success, false);
    assert.match(refused.error, /Edge Function/);
    assert.strictEqual(notDeployed.users.has('kept@school.edu'), true, 'nothing is deleted when the server function is missing');
    console.log('✓ Account actions: password changes and deletion re-check the current password; deletion goes through the server function.');
  }

  // ---------------------------------------------------------------- no demo accounts, no local accounts
  {
    const api = connect(createFakeSupabase({ resendIntervalMs: 0 }));
    // the old demo address and password are not accounts any more: nobody is signed in with them
    const attempt = await Account.signIn('teacher@apex.edu', 'Password123!', true);
    assert.strictEqual(attempt.success, false);
    assert.strictEqual(attempt.mode, Account.CLOUD, 'every sign-in goes to the cloud account');
    assert.strictEqual(api.requests.filter((r) => r.op === 'signInWithPassword').length, 1, 'and the cloud decides');
    assert.strictEqual(typeof AuthManager, 'undefined', 'the local account module is gone');
    assert.strictEqual(typeof EmailService, 'undefined', 'there is no e-mail gateway in the browser');

    // a new account is a cloud account and is confirmed by the e-mailed link
    const created = await Account.signUp({ name: 'New Person', email: 'new.person@school.edu', password: 'Fresh-Pass-1', role: 'faculty', institution: 'Apex' });
    assert.strictEqual(created.success, true);
    assert.strictEqual(created.mode, Account.CLOUD);
    assert.strictEqual(created.needsConfirmation, true);
    assert.strictEqual(created.user, null, 'not signed in until the link is opened');
    const token = lastLink(api, 'new.person@school.edu', 'signup');
    const confirmed = await Account.verifySignupLink({ tokenHash: token });
    assert.strictEqual(confirmed.success, true);
    assert.strictEqual(confirmed.user.email, 'new.person@school.edu');
    console.log('✓ No demo or local accounts: the old demo login is refused and every account is a cloud account.');
  }

  // ---------------------------------------------------------------- a new account starts from scratch
  {
    const brandNew = StorageManager.loadUserDataForAccount({ id: 'cu_blank', email: 'blank.teacher@school.edu', role: 'faculty', name: 'Blank Teacher', institution: 'Apex' });
    assert.strictEqual(brandNew.classData.students.length, 0, 'no students, marks or GPA for a new account');
    assert.strictEqual(brandNew.tasks.length, 0, 'no demo tasks for a new account');
    assert.strictEqual(brandNew.classData.teacherName, 'Blank Teacher');
    const sameAsNew = StorageManager.loadUserDataForAccount({ id: 'usr_teacher_01', email: 'teacher@apex.edu', role: 'faculty', name: 'Prof', institution: 'Apex' });
    assert.strictEqual(sameAsNew.classData.students.length, 0, 'no account, including the old demo address, is seeded with sample students');
    assert.strictEqual(StorageManager.loadUserDataForAccount(null).tasks.length, 0, 'without an account nothing is loaded');
    assert.strictEqual(StorageManager.saveUserDataForAccount(null, { classData: {} }), false, 'without an account nothing is saved');
    console.log('✓ New accounts start blank; no sample data is seeded anywhere.');
  }

  console.log('\nAll cloud account suites passed.');
})().catch((err) => {
  console.error(err);
  process.exit(1);
});
