/**
 * An in-memory stand-in for the parts of the Supabase JavaScript client that Apex Grade Studio uses.
 *
 * It follows the rules of Supabase Auth that the app depends on, so the tests exercise the app's real decisions:
 * - e-mailed links (sign-up and recovery): a token_hash, single use, with an expiry, delivered only to `mailbox`
 * - unconfirmed accounts cannot sign in ("Email not confirmed")
 * - an existing confirmed address gets the same answer as a new one on sign-up and on password reset
 * - password changes need a session, and a new password must differ from the old one
 * - rate limits (429 with "For security purposes..."), network failures (TypeError: Failed to fetch)
 * - the `delete-account` Edge Function removes the caller's own user only
 *
 * It sends nothing over the network. The tests read the links from `mailbox`, the way a person reads their inbox.
 */
function createFakeSupabase(options = {}) {
  const clock = options.now || (() => Date.now());
  const users = new Map();      // normalised e-mail -> user record
  const links = new Map();      // token_hash -> { email, type, expiresAt, used }: the links Supabase e-mails
  const throttles = new Map();  // normalised e-mail -> time before which no new code is sent
  const mailbox = [];           // { to, type, token }: what Supabase would e-mail (token is the link's token_hash)
  const requests = [];          // every API call, for assertions
  const workspaces = new Map(); // user id -> saved workspace (private to its owner, like row-level security)
  const listeners = [];
  let session = null;
  let nextId = 1;

  const lower = (value) => String(value || '').trim().toLowerCase();
  const failure = (message, status, code) => ({ message, status, code });
  const offline = () => {
    if (options.offline) throw new TypeError('Failed to fetch');
  };

  function publicUser(u) {
    return {
      id: u.id,
      aud: 'authenticated',
      email: u.email,
      user_metadata: Object.assign({}, u.metadata),
      created_at: u.createdAt,
      identities: u.identities,
      confirmed_at: u.confirmed ? u.createdAt : null
    };
  }

  function makeSession(u) {
    return {
      access_token: `fake.${u.id}.${clock()}`,
      token_type: 'bearer',
      expires_in: 3600,
      expires_at: Math.floor((clock() + 3600 * 1000) / 1000),
      user: publicUser(u)
    };
  }

  // Every link sent starts the provider's interval, so the first request already counts towards the next one
  function issue(email, type) {
    const token = Array.from({ length: 64 }, () => Math.floor(Math.random() * 16).toString(16)).join('');
    const entry = { email, type, expiresAt: clock() + (options.linkLifetimeMs || 3600 * 1000), used: false };
    links.set(token, entry);
    mailbox.push({ to: email, type, token });
    throttles.set(email, clock() + (options.resendIntervalMs === undefined ? 60 * 1000 : options.resendIntervalMs));
    return entry;
  }

  function throttled(email) {
    const until = throttles.get(email) || 0;
    if (until > clock()) {
      const seconds = Math.ceil((until - clock()) / 1000);
      return failure(`For security purposes, you can only request this after ${seconds} seconds.`, 429, 'over_email_send_rate_limit');
    }
    return null;
  }

  function emit(event) {
    listeners.forEach((fn) => fn(event, session));
  }

  const auth = {
    async signUp({ email, password, options: callOptions = {} } = {}) {
      offline();
      const e = lower(email);
      requests.push({ op: 'signUp', email: e });
      if (typeof password !== 'string' || password.length < 6) {
        return { data: { user: null, session: null }, error: failure('Password should be at least 6 characters.', 422, 'weak_password') };
      }
      let u = users.get(e);
      if (u && u.confirmed) {
        // Supabase answers an address that already exists without revealing it: no identities, no session, no e-mail
        return { data: { user: { id: 'hidden', email: e, identities: [] }, session: null }, error: null };
      }
      if (!u) {
        u = { id: `cu_${nextId++}`, email: e, password, metadata: callOptions.data || {}, createdAt: new Date(clock()).toISOString(), confirmed: !!options.autoConfirm, identities: [{ provider: 'email' }] };
        users.set(e, u);
        workspaces.set(u.id, {}); // the database trigger on auth.users creates the empty row when the account is created
      } else {
        u.password = password;
        u.metadata = callOptions.data || {};
      }
      if (u.confirmed) {
        session = makeSession(u);
        emit('SIGNED_IN');
        return { data: { user: publicUser(u), session }, error: null };
      }
      issue(e, 'signup');
      return { data: { user: publicUser(u), session: null }, error: null };
    },

    // Verifies the token_hash from the e-mailed link: type 'email' confirms a sign-up, 'recovery' starts a reset
    async verifyOtp({ token_hash, type } = {}) {
      offline();
      requests.push({ op: 'verifyOtp', type });
      const entry = links.get(String(token_hash || ''));
      const wanted = { email: 'signup', recovery: 'recovery' }[type];
      const valid = !!entry && !entry.used && entry.type === wanted && clock() <= entry.expiresAt;
      if (!valid) {
        return { data: { user: null, session: null }, error: failure('Token has expired or is invalid', 403, 'otp_expired') };
      }
      entry.used = true;
      const u = users.get(entry.email);
      if (!u) return { data: { user: null, session: null }, error: failure('Token has expired or is invalid', 403, 'otp_expired') };
      if (entry.type === 'signup') u.confirmed = true;
      session = makeSession(u);
      emit('SIGNED_IN');
      return { data: { user: publicUser(u), session }, error: null };
    },

    async resend({ type, email } = {}) {
      offline();
      const e = lower(email);
      requests.push({ op: 'resend', email: e, type });
      const u = users.get(e);
      if (!u || u.confirmed) return { data: {}, error: null }; // same answer whether or not the address exists
      const limit = throttled(e);
      if (limit) return { data: null, error: limit };
      issue(e, type === 'signup' ? 'signup' : 'recovery');
      return { data: {}, error: null };
    },

    async resetPasswordForEmail(email) {
      offline();
      const e = lower(email);
      requests.push({ op: 'resetPasswordForEmail', email: e });
      const u = users.get(e);
      if (u && u.confirmed) {
        const limit = throttled(e);
        if (limit) return { data: null, error: limit };
        issue(e, 'recovery');
      }
      return { data: {}, error: null }; // unknown addresses get exactly the same answer
    },

    async signInWithPassword({ email, password } = {}) {
      offline();
      const e = lower(email);
      requests.push({ op: 'signInWithPassword', email: e });
      const u = users.get(e);
      if (!u || u.password !== password) {
        return { data: { user: null, session: null }, error: failure('Invalid login credentials', 400, 'invalid_credentials') };
      }
      if (!u.confirmed) {
        return { data: { user: null, session: null }, error: failure('Email not confirmed', 400, 'email_not_confirmed') };
      }
      session = makeSession(u);
      emit('SIGNED_IN');
      return { data: { user: publicUser(u), session }, error: null };
    },

    async getSession() {
      offline();
      return { data: { session }, error: null };
    },

    async updateUser({ password } = {}) {
      offline();
      requests.push({ op: 'updateUser' });
      if (!session) return { data: { user: null }, error: failure('Auth session missing!', 400, 'session_not_found') };
      const u = users.get(session.user.email);
      if (typeof password !== 'string' || password.length < 6) {
        return { data: { user: null }, error: failure('Password should be at least 6 characters.', 422, 'weak_password') };
      }
      if (u.password === password) {
        return { data: { user: null }, error: failure('New password should be different from the old password.', 422, 'same_password') };
      }
      u.password = password;
      return { data: { user: publicUser(u) }, error: null };
    },

    async signOut() {
      requests.push({ op: 'signOut' });
      session = null;
      emit('SIGNED_OUT');
      return { error: null };
    },

    onAuthStateChange(callback) {
      listeners.push(callback);
      return { data: { subscription: { unsubscribe() {} } } };
    }
  };

  const functions = {
    async invoke(name, { body } = {}) {
      offline();
      requests.push({ op: 'functions.invoke', name, body });
      if (options.functionDeployed === false) return { data: null, error: failure('Function not found', 404) };
      if (!session) return { data: null, error: failure('Missing authorization header', 401) };
      // the function decides who is deleted from the verified caller, never from the request body
      users.delete(session.user.email);
      workspaces.delete(session.user.id);
      session = null;
      emit('SIGNED_OUT');
      return { data: { success: true }, error: null };
    }
  };

  // The REST calls to the workspaces table (fetch-compatible): only the token's own row can be read or written.
  const respond = (status, body) => ({
    ok: status >= 200 && status < 300,
    status,
    json: async () => body,
    text: async () => (body === undefined ? '' : JSON.stringify(body)),
    clone() { return respond(status, body); }
  });
  async function fetchRest(url, init = {}) {
    // api.restFailure: a status code, or { status, body } for the exact answer the database gives
    if (api.restFailure) {
      const injected = typeof api.restFailure === 'number' ? { status: api.restFailure, body: { message: 'injected failure' } } : api.restFailure;
      return respond(injected.status, injected.body);
    }
    const parts = new URL(url);
    const auth = (init.headers && (init.headers.Authorization || init.headers.authorization)) || '';
    const token = auth.replace(/^Bearer /, '');
    const uid = token.startsWith('fake.') ? token.split('.')[1] : null;
    const owner = [...users.values()].find((u) => u.id === uid);
    if (!owner) return respond(401, { message: 'JWT expired' });
    requests.push({ op: 'rest', method: init.method || 'GET', path: parts.pathname, query: parts.search });
    if ((init.method || 'GET') === 'GET') {
      const wanted = (parts.searchParams.get('user_id') || '').replace('eq.', '');
      if (wanted !== uid || !workspaces.has(uid)) return respond(200, []);
      return respond(200, [{ data: workspaces.get(uid) }]);
    }
    const body = JSON.parse(init.body || '{}');
    if (body.user_id !== uid) return respond(403, { message: 'new row violates row-level security policy' });
    workspaces.set(uid, body.data);
    return respond(201, undefined);
  }

  const api = {
    auth,
    functions,
    fetch: fetchRest,
    workspaces,
    mailbox,
    requests,
    users,
    links,
    /** Test helper: an account that already exists (confirmed unless `confirmed` is false). */
    seedUser(email, password, metadata = {}, confirmed = true) {
      const e = lower(email);
      users.set(e, { id: `cu_${nextId++}`, email: e, password, metadata, createdAt: new Date(clock()).toISOString(), confirmed, identities: [{ provider: 'email' }] });
      workspaces.set(users.get(e).id, {}); // as the database trigger does for every new account
      return users.get(e);
    },
    /** Test helper: makes every pending link for this address expired. */
    expireLinks(email) {
      for (const entry of links.values()) {
        if (entry.email === lower(email)) entry.expiresAt = 0;
      }
    },
    currentSession: () => session
  };
  // A factory that matches `createClient(url, key, options)` from supabase-js (no `this`: it is called unbound)
  api.createClient = (url, key, clientOptions) => {
    api.url = url;
    api.key = key;
    api.clientOptions = clientOptions;
    return api;
  };
  return api;
}

if (typeof module !== 'undefined' && module.exports) {
  module.exports = createFakeSupabase;
}
