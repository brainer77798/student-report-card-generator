/**
 * Accounts for Apex Grade Studio (js/account.js).
 *
 * Every account is a real cloud account (Supabase Auth). The screens talk only to this module; it adds no
 * behaviour of its own beyond naming the calls the screens make. There is no local or demo account.
 */

const Account = (() => {
  const CLOUD = 'cloud';

  const fail = (error, extra) => Object.assign({ success: false, error }, extra || {});
  const cloudCall = (promise) => promise.then((res) => Object.assign({}, res, { mode: CLOUD }));

  function signIn(email, password, remember = true) {
    if (!CloudAuth.isConfigured()) return Promise.resolve(fail(CloudAuth.configError(), { mode: CLOUD }));
    return cloudCall(CloudAuth.login({ email, password, remember })).then((res) => Object.assign(res, { user: res.session || null }));
  }

  function signUp(details) {
    if (!CloudAuth.isConfigured()) return Promise.resolve(fail(CloudAuth.configError(), { mode: CLOUD }));
    return cloudCall(CloudAuth.register(details)).then((res) => Object.assign(res, { user: res.session || null }));
  }

  function verifySignupCode({ email, code, remember = true }) {
    return cloudCall(CloudAuth.verifySignupCode({ email, code, remember })).then((res) => Object.assign(res, { user: res.session || null }));
  }

  function resendSignupCode(email) {
    return cloudCall(CloudAuth.resendSignupCode(email));
  }

  function requestReset(email) {
    if (!CloudAuth.isConfigured()) return Promise.resolve(fail(CloudAuth.configError(), { mode: CLOUD }));
    return cloudCall(CloudAuth.requestPasswordReset(email));
  }

  function verifyResetCode({ email, code }) {
    return cloudCall(CloudAuth.verifyPasswordResetCode({ email, code }));
  }

  function completeReset({ password }) {
    return cloudCall(CloudAuth.completePasswordReset(password));
  }

  function changeCloudPassword(details) {
    return cloudCall(CloudAuth.changePassword(details));
  }

  function deleteCloudAccount({ password, user }) {
    return cloudCall(CloudAuth.deleteAccount({ password })).then((res) => {
      if (res.success) StorageManager.clearAccountData(user || { email: res.email, id: res.userId });
      return res;
    });
  }

  function signOut() {
    return CloudAuth.logout();
  }

  return {
    CLOUD,
    signIn,
    signUp,
    verifySignupCode,
    resendSignupCode,
    requestReset,
    verifyResetCode,
    completeReset,
    changeCloudPassword,
    deleteCloudAccount,
    signOut
  };
})();

if (typeof module !== 'undefined' && module.exports) {
  module.exports = Account;
}
