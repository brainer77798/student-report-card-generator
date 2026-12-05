/**
 * Tests for the email verification pipeline (verify/), offline and deterministic: DNS, SMTP and the paid provider are
 * replaced by fakes. Nothing here touches the network. The live check on a real address is run separately (see
 * verify/README.md).
 */
const assert = require('assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { EventEmitter } = require('events');

const { parseEmail } = require('./verify/src/parser');
const { isDisposable, isRole, detectProvider, decide } = require('./verify/src/classifier');
const { lookupDomain } = require('./verify/src/dns-checker');
const { probeRcpt, classifyRcpt } = require('./verify/src/smtp-checker');
const { checkWithProvider } = require('./verify/src/providers');
const { VerificationCache } = require('./verify/src/cache');
const { createPipeline, withCache } = require('./verify/src/pipeline');
const { parseCsv, readAddresses, resultsToCsv, runBatch, domainPacer } = require('./verify/src/batch');
const { readList } = require('./verify/src');
const { createApi } = require('./verify/src/api');
const { loadConfig } = require('./verify/src/config');
const EmailChecks = require('./js/email-checks.js');
const fixedLists = require('./js/email-lists.js');

const DATA = path.join(__dirname, 'verify', 'data');
const lists = { disposable: readList(path.join(DATA, 'disposable-domains.txt')), role: readList(path.join(DATA, 'role-accounts.txt')) };
const baseConfig = {
  smtpEnabled: true, smtpFrom: 'probe@verify.test', smtpTimeoutMs: 1000, dnsTimeoutMs: 1000,
  fallbackProvider: 'none', fallbackApiKey: '', fallbackTimeoutMs: 1000, cacheTtlHours: 24, cacheFile: null,
  concurrency: 3, domainIntervalMs: 0, retries: 1,
};
const noWait = () => Promise.resolve();

// ---- fakes ---------------------------------------------------------------------------------------------------------
const dnsError = (code) => Object.assign(new Error(code), { code });

function fakeDns({ mx = [], a = [], aaaa = [], mxError = null, calls = [] } = {}) {
  return {
    resolveMx: async (domain) => { calls.push(['mx', domain]); if (mxError) throw dnsError(mxError); return mx; },
    resolve4: async (domain) => { calls.push(['a', domain]); return a; },
    resolve6: async (domain) => { calls.push(['aaaa', domain]); return aaaa; },
  };
}

// A mail server that answers the SMTP dialog with scripted replies.
function fakeSmtp(script = {}) {
  return async () => {
    const socket = new EventEmitter();
    socket.written = [];
    socket.destroy = () => { socket.destroyed = true; };
    socket.write = (data) => {
      socket.written.push(data.trim());
      const cmd = data.trim();
      let reply = '250 ok';
      if (cmd.startsWith('EHLO')) reply = script.ehlo || '250 mx.example greets you';
      else if (cmd.startsWith('MAIL FROM')) reply = script.mail || '250 sender ok';
      else if (cmd.startsWith('RCPT TO')) reply = script.rcpt ? script.rcpt(cmd) : '250 recipient ok';
      else if (cmd === 'QUIT') reply = '221 bye';
      setImmediate(() => socket.emit('data', Buffer.from(`${reply}\r\n`)));
      return true;
    };
    setImmediate(() => socket.emit('data', Buffer.from(`${script.greeting || '220 mx.example ESMTP ready'}\r\n`)));
    return socket;
  };
}

const refusingConnect = async () => { throw dnsError('ECONNREFUSED'); };

function pipeline(overrides = {}) {
  return createPipeline(Object.assign({
    config: baseConfig,
    lists,
    dns: fakeDns({ mx: [{ exchange: 'mx.example.com', priority: 10 }] }),
    connect: fakeSmtp(),
    fetchImpl: async () => { throw new Error('no provider should be called'); },
    now: () => Date.UTC(2026, 11, 5),
    random: () => 'probe1234',
  }, overrides));
}

(async () => {
  // ---------------------------------------------------------------- 1. syntax and normalization
  assert.deepStrictEqual(
    { ok: parseEmail('  Jaisiv.2022@GMAIL.com ').ok, email: parseEmail('  Jaisiv.2022@GMAIL.com ').email, domain: parseEmail('  Jaisiv.2022@GMAIL.com ').domain },
    { ok: true, email: 'jaisiv.2022@gmail.com', domain: 'gmail.com' }, 'trimmed, lowercased, split');
  for (const bad of ['', 'no-at-sign', '@gmail.com', 'a@@gmail.com', 'a@b', 'a..b@gmail.com', '.a@gmail.com', 'a@-x.com', 'a@192.168.1.1', 'a b@gmail.com', 'x'.repeat(65) + '@gmail.com']) {
    assert.strictEqual(parseEmail(bad).ok, false, `"${bad}" must be refused`);
  }
  console.log('✓ Syntax: normalization and the common malformed forms are refused.');

  // ---------------------------------------------------------------- 2. disposable and role detection
  assert.strictEqual(isDisposable('mx.mailinator.com', lists.disposable), true, 'a subdomain of a disposable domain is disposable');
  assert.strictEqual(isDisposable('gmail.com', lists.disposable), false);
  assert.strictEqual(isRole('support', lists.role), true);
  assert.strictEqual(isRole('jaisiv.2022', lists.role), false);
  const dispo = await pipeline({ dns: fakeDns({ calls: [] }) })('someone@mailinator.com');
  assert.strictEqual(dispo.status, 'risky');
  assert.strictEqual(dispo.sub_status, 'disposable_domain');
  const roleRes = await pipeline({ connect: fakeSmtp({ rcpt: () => '250 ok' }) })('support@example.com');
  assert.strictEqual(roleRes.checks.role, true, 'role addresses are flagged');
  assert.notStrictEqual(roleRes.status, 'invalid', 'role addresses are not marked undeliverable');
  console.log('✓ Disposable domains are risky; role addresses are flagged, not rejected.');

  // ---------------------------------------------------------------- 3. DNS and MX, with short-circuits
  const dnsCalls = [];
  const invalidSyntax = await pipeline({ dns: fakeDns({ calls: dnsCalls }) })('nobody@@x');
  assert.strictEqual(invalidSyntax.sub_status, 'syntax_invalid');
  assert.strictEqual(dnsCalls.length, 0, 'syntax failures never touch the network');
  assert.strictEqual(dispo.checks.dns, null, 'disposable domains stop before DNS');

  const nxd = await pipeline({ dns: fakeDns({ mxError: 'ENOTFOUND' }) })('a@nonexistent-domain.test');
  assert.strictEqual(nxd.sub_status, 'domain_not_found');
  const noMx = await pipeline({ dns: fakeDns({ mx: [], a: [], aaaa: [] }) })('a@example.com');
  assert.strictEqual(noMx.sub_status, 'mx_missing');
  assert.strictEqual(noMx.status, 'invalid');
  const nullMx = await pipeline({ dns: fakeDns({ mx: [{ exchange: '', priority: 0 }] }) })('a@example.com');
  assert.strictEqual(nullMx.sub_status, 'null_mx', 'a domain that declares it takes no mail is invalid');
  const implicit = await lookupDomain('example.com', { resolver: fakeDns({ mx: [], a: ['192.0.2.10'] }) });
  assert.deepStrictEqual([implicit.dns, implicit.mx], ['ok', ['example.com']], 'an address record counts when there is no MX');
  const slow = await lookupDomain('example.com', { resolver: { resolveMx: () => new Promise(() => {}), resolve4: async () => [], resolve6: async () => [] }, timeoutMs: 20 });
  assert.strictEqual(slow.dns, 'error', 'a DNS server that never answers is an error, not a hang');
  const ordered = await lookupDomain('example.com', { resolver: fakeDns({ mx: [{ exchange: 'b.example.com.', priority: 20 }, { exchange: 'a.example.com.', priority: 10 }] }) });
  assert.deepStrictEqual(ordered.mx, ['a.example.com', 'b.example.com'], 'mail servers are tried in priority order');
  console.log('✓ DNS: missing domains, missing and null MX are invalid; address records and timeouts handled.');

  // ---------------------------------------------------------------- 4. provider signal
  assert.strictEqual(detectProvider(['aspmx.l.google.com']), 'google_workspace');
  assert.strictEqual(detectProvider(['example-com.mail.protection.outlook.com']), 'microsoft_365');
  assert.strictEqual(detectProvider(['mx.someone.net']), 'other');
  assert.strictEqual(detectProvider([]), null);
  console.log('✓ Providers: Google and Microsoft mail servers are recognised from their MX names.');

  // ---------------------------------------------------------------- 5. SMTP probe
  // the real address is accepted; the random probe address on the same domain is refused: a normal mailbox server
  const normalServer = (cmd) => (cmd.includes('verify-') ? '550 5.1.1 no such user' : '250 ok');
  const accepted = await pipeline({ connect: fakeSmtp({ rcpt: normalServer }) })('jaisiv.2022@gmail.com');
  assert.strictEqual(accepted.checks.smtp, 'accepted');
  assert.strictEqual(accepted.checks.catch_all, 'no', 'the random probe was refused: not a catch-all');
  assert.strictEqual(accepted.status, 'valid');
  assert.strictEqual(accepted.sub_status, 'mailbox_exists');

  const rejected = await pipeline({ connect: fakeSmtp({ rcpt: () => '550 5.1.1 user unknown' }) })('nobody@example.com');
  assert.strictEqual(rejected.status, 'invalid');
  assert.strictEqual(rejected.sub_status, 'mailbox_not_found');

  const everything = await pipeline({ connect: fakeSmtp({ rcpt: () => '250 accepted' }) })('anyone@catchall.example');
  assert.strictEqual(everything.checks.catch_all, 'yes');
  assert.strictEqual(everything.status, 'risky');
  assert.strictEqual(everything.sub_status, 'catch_all');

  const greylisted = await pipeline({ connect: fakeSmtp({ rcpt: () => '450 4.7.1 try again later' }) })('a@example.com');
  assert.strictEqual(greylisted.sub_status, 'greylisted');
  assert.strictEqual(greylisted.status, 'unknown');
  assert.strictEqual(greylisted.cacheable, false, 'temporary results are never cached');

  const blocked = await pipeline({ connect: refusingConnect })('a@example.com');
  assert.strictEqual(blocked.checks.smtp, 'blocked', 'a closed port 25 is reported as blocked');
  assert.strictEqual(blocked.sub_status, 'smtp_blocked');

  const hangs = await pipeline({ config: Object.assign({}, baseConfig, { smtpTimeoutMs: 30 }), connect: async () => { const s = new EventEmitter(); s.write = () => true; s.destroy = () => {}; return s; } })('a@example.com');
  assert.strictEqual(hangs.checks.smtp, 'blocked', 'a mail server that never answers times out');

  const off = await pipeline({ config: Object.assign({}, baseConfig, { smtpEnabled: false }) })('jaisiv.2022@gmail.com');
  assert.strictEqual(off.sub_status, 'smtp_disabled', 'with SMTP off the mailbox is not claimed to exist');
  assert.strictEqual(off.cacheable, true, 'an SMTP-off answer can be cached, under its own key');
  assert.strictEqual(off.status, 'unknown');
  assert.strictEqual(off.checks.smtp, 'disabled');
  assert.strictEqual(off.score, 75, 'DNS and syntax count; no mailbox evidence adds only a little');

  const reply = await probeRcpt({ host: 'mx.example', from: 'p@x.test', to: 'a@example.com', connect: fakeSmtp({ greeting: '554 no service' }) });
  assert.strictEqual(reply.result, 'error', 'a server that refuses the session is an error');
  assert.strictEqual(classifyRcpt({ code: 252 }), 'error');
  console.log('✓ SMTP: accepted, rejected, catch-all, greylisted, blocked, timed out and off are each reported distinctly.');

  // ---------------------------------------------------------------- 6. paid provider fallback
  const fallbackCalls = [];
  const fetchOk = async (url) => { fallbackCalls.push(url); return { ok: true, json: async () => ({ status: 'valid' }) }; };
  const fallbackCfg = Object.assign({}, baseConfig, { smtpEnabled: false, fallbackProvider: 'zerobounce', fallbackApiKey: 'SECRET-KEY-123' });
  const fb = await pipeline({ config: fallbackCfg, fetchImpl: fetchOk })('jaisiv.2022@gmail.com');
  assert.strictEqual(fb.sub_status, 'provider_fallback', 'an inconclusive answer goes to the provider');
  assert.strictEqual(fb.status, 'valid');
  assert.strictEqual(fb.provider, 'zerobounce');
  assert.match(fallbackCalls[0], /api_key=SECRET-KEY-123/, 'the key is sent to the provider only');
  const decisive = await pipeline({ config: Object.assign({}, fallbackCfg, { smtpEnabled: true }), connect: fakeSmtp({ rcpt: () => '550 no' }), fetchImpl: fetchOk })('x@example.com');
  assert.strictEqual(decisive.sub_status, 'mailbox_not_found', 'a decisive local answer never calls the provider');
  assert.strictEqual(fallbackCalls.length, 1, 'only the inconclusive check called the provider');
  const failing = await pipeline({ config: fallbackCfg, fetchImpl: async () => { throw new Error('network down'); } })('jaisiv.2022@gmail.com');
  assert.strictEqual(failing.sub_status, 'smtp_disabled', 'if the provider fails, the local answer stands');
  assert.doesNotMatch(JSON.stringify(failing), /SECRET-KEY-123/, 'the key never appears in a result');
  const mapped = await checkWithProvider('a@b.co', { provider: 'emailable', apiKey: 'k', fetchImpl: async () => ({ ok: true, json: async () => ({ state: 'undeliverable' }) }) });
  assert.strictEqual(mapped.status, 'invalid', 'provider answers are mapped to the same four statuses');
  console.log('✓ Paid provider: used only for inconclusive answers, mapped to the same statuses, never leaks its key.');

  // ---------------------------------------------------------------- 7. cache
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'verify-test-'));
  try {
    const cacheFile = path.join(dir, 'cache.json');
    let lookups = 0;
    const countingDns = { resolveMx: async () => { lookups++; return [{ exchange: 'mx.example.com', priority: 10 }]; }, resolve4: async () => [], resolve6: async () => [] };
    let clock = Date.UTC(2026, 11, 5);
    const cache = new VerificationCache({ file: cacheFile, ttlMs: 3600 * 1000, now: () => clock });
    const verify = withCache(pipeline({ config: Object.assign({}, baseConfig, { smtpEnabled: false }), dns: countingDns }), cache, (e) => `${e}|dns-only`);
    const first = await verify('jaisiv.2022@gmail.com');
    const second = await verify('JAISIV.2022@gmail.com ');
    assert.strictEqual(lookups, 1, 'the second check reuses the cached answer');
    assert.strictEqual(second.from_cache, true);
    cache.save();
    const reloaded = new VerificationCache({ file: cacheFile, ttlMs: 3600 * 1000, now: () => clock });
    assert.ok(reloaded.get('jaisiv.2022@gmail.com|dns-only'), 'the cache survives a restart');
    clock += 2 * 3600 * 1000;
    assert.strictEqual(reloaded.get('jaisiv.2022@gmail.com|dns-only'), null, 'and expires after its time to live');
    assert.strictEqual(first.email, 'jaisiv.2022@gmail.com');
    assert.deepStrictEqual(fs.readdirSync(dir).filter((f) => f.endsWith('.tmp')), [], 'the cache is written atomically');
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
  console.log('✓ Cache: repeated checks reuse settled answers, survive a restart, expire, and are written atomically.');

  // ---------------------------------------------------------------- 8. batch: CSV, pacing, retries, safe output
  assert.deepStrictEqual(parseCsv('a,"b, c",d\n"x ""y""",2,3\n'), [['a', 'b, c', 'd'], ['x "y"', '2', '3']], 'quoted fields and doubled quotes');
  assert.deepStrictEqual(readAddresses('Name,Email\nAda,ada@example.com\nLee,lee@example.com\n'), ['ada@example.com', 'lee@example.com']);
  assert.deepStrictEqual(readAddresses('ada@example.com\nlee@example.com\n'), ['ada@example.com', 'lee@example.com'], 'the first column when there is no header');
  const csv = resultsToCsv([{ email: '=cmd@x.com', status: 'valid', sub_status: 's', score: 1, provider: '', from_cache: false, checked_at: 't', checks: { a: 1 } }]);
  assert.match(csv, /"'=cmd@x\.com"/, 'a formula is written as text');

  let dnsAttempts = 0;
  const flaky = { resolveMx: async () => { dnsAttempts++; if (dnsAttempts === 1) throw dnsError('ETIMEOUT'); return [{ exchange: 'mx.example.com', priority: 10 }]; }, resolve4: async () => [], resolve6: async () => [] };
  const flakyVerify = pipeline({ config: Object.assign({}, baseConfig, { smtpEnabled: false }), dns: flaky });
  const batch = await runBatch(['a@example.com', 'a@example.com', 'bad@@x', 'b@example.com'], flakyVerify, { concurrency: 2, domainIntervalMs: 0, retries: 2, wait: noWait });
  assert.strictEqual(batch.length, 4, 'one result per input row');
  assert.strictEqual(batch[0].email, 'a@example.com');
  assert.strictEqual(batch[1].email, 'a@example.com', 'duplicates get the same answer');
  assert.strictEqual(batch[2].sub_status, 'syntax_invalid', 'input order is kept');
  assert.strictEqual(batch[0].sub_status, 'smtp_disabled', 'the first lookup failed temporarily and was retried');

  const waits = [];
  const pacer = domainPacer(100, async (ms) => { waits.push(ms); });
  await pacer('same.com'); await pacer('same.com');
  assert.ok(waits.length === 1 && waits[0] >= 90, 'a second check on the same domain waits its turn');
  console.log('✓ Batch: CSV reading, duplicates, input order, retries for temporary failures, per-domain pacing, formula-safe output.');

  // ---------------------------------------------------------------- 9. REST API
  const verifier = {
    verify: async (email) => ({ email, status: 'valid', sub_status: 'mailbox_exists', score: 95, checks: {}, checked_at: 'now' }),
    batch: async (emails) => emails.map((email) => ({ email, status: 'unknown' })),
    save: () => {},
  };
  const server = createApi({ verifier, apiKey: 'test-key' });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const base = `http://127.0.0.1:${server.address().port}`;
  const post = (p, body, auth = 'Bearer test-key') => fetch(base + p, { method: 'POST', headers: { 'Content-Type': 'application/json', Authorization: auth }, body: JSON.stringify(body) });
  try {
    assert.strictEqual((await post('/verify', { email: 'a@b.co' }, '')).status, 401, 'no key, no answer');
    assert.strictEqual((await post('/verify', { email: 'a@b.co' }, 'Bearer wrong')).status, 401);
    const one = await post('/verify', { email: 'a@b.co' });
    assert.strictEqual(one.status, 200);
    assert.strictEqual((await one.json()).status, 'valid');
    assert.strictEqual((await post('/verify', { email: 42 })).status, 400);
    const many = await post('/verify/batch', { emails: ['a@b.co', 'c@d.co'] });
    assert.strictEqual((await many.json()).results.length, 2);
    assert.strictEqual((await post('/verify/batch', { emails: new Array(501).fill('a@b.co') })).status, 400, 'at most 500 per request');
    const bad = await fetch(base + '/verify', { method: 'POST', headers: { Authorization: 'Bearer test-key' }, body: '{not json' });
    assert.strictEqual(bad.status, 400);
    assert.strictEqual((await fetch(base + '/health')).status, 200, 'health needs no key');
  } finally {
    await new Promise((resolve) => server.close(resolve));
  }
  console.log('✓ REST API: /verify and /verify/batch need the key, validate input, and refuse oversized batches.');

  // ---------------------------------------------------------------- 10. configuration, and the two sign-up checks agree
  const cfg = loadConfig({ VERIFY_SMTP_ENABLED: 'false', VERIFY_CONCURRENCY: '9', VERIFY_FALLBACK_PROVIDER: 'emailable' });
  assert.strictEqual(cfg.smtpEnabled, false, 'SMTP probing is off unless enabled');
  assert.strictEqual(cfg.concurrency, 9);
  assert.strictEqual(cfg.fallbackProvider, 'emailable');
  assert.deepStrictEqual(loadConfig({}).smtpEnabled, false, 'the default is off');
  assert.deepStrictEqual(new Set(fixedLists.disposable), lists.disposable, 'js/email-lists.js matches verify/data (run npm run sync:email-lists)');
  assert.deepStrictEqual(new Set(fixedLists.role), lists.role);
  // the same table as TestSignUpAddressChecks in test_supabase_backend.py (both editions must agree)
  const sameTable = [
    ['jaisiv.2022@gmail.com', true, null], ['  Ada@Gmail.COM ', true, null], ['info@school.edu', true, null],
    ['someone@mailinator.com', false, 'disposable_domain'], ['x@mx.guerrillamail.com', false, 'disposable_domain'],
    ['bad@@x', false, 'syntax_invalid'], ['a@localhost', false, 'syntax_invalid'], ['a..b@school.edu', false, 'syntax_invalid'],
  ];
  for (const [address, ok, reason] of sameTable) {
    const result = EmailChecks.check(address);
    assert.strictEqual(result.ok, ok, `sign-up check for ${address}`);
    assert.strictEqual(result.reason, reason, `reason for ${address}`);
  }
  console.log('✓ Configuration: SMTP probing is off by default; the browser list matches the server list.');

  console.log('\nAll email verification checks passed.');
})().catch((err) => {
  console.error('Email verification test FAILED:', err);
  process.exit(1);
});
