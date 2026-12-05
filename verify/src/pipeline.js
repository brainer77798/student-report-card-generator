'use strict';
/**
 * The verification pipeline. Steps run in order and stop early when the answer is already clear:
 *   1. syntax and normalization        (no network)
 *   2. disposable and role detection   (no network; a disposable domain stops here as risky)
 *   3. DNS / MX lookup                 (no mail server: invalid, stop)
 *   4. provider and catch-all signals  (from the MX names; catch-all needs the SMTP probe)
 *   5. SMTP mailbox probe              (only when SMTP_ENABLED; a random address tests for catch-all)
 *   6. paid provider fallback          (only when the local answer is unknown or catch-all, and a key is configured)
 */
const { parseEmail } = require('./parser');
const { isDisposable, isRole, detectProvider, decide } = require('./classifier');
const { lookupDomain } = require('./dns-checker');
const { probeRcpt, defaultConnect } = require('./smtp-checker');
const { checkWithProvider } = require('./providers');

// results that depend on the moment (a timeout, greylisting, a blocked port) are never cached. A result that says
// "SMTP off" is cached under a key that includes the SMTP setting, so turning probing on never reuses it.
const TRANSIENT = new Set(['dns_error', 'greylisted', 'smtp_blocked']);

function createPipeline({
  config,
  lists,
  dns,
  connect = defaultConnect,
  fetchImpl = globalThis.fetch,
  now = () => Date.now(),
  random = () => Math.random().toString(36).slice(2, 10),
}) {
  async function verifyOne(input) {
    const checkedAt = new Date(now()).toISOString();
    const parsed = parseEmail(input);
    const checks = { syntax: parsed.ok, dns: null, mx: [], disposable: false, role: false, provider: null, catchAll: 'unknown', smtp: 'disabled' };

    const finish = (decision, email, provider = null) => ({
      email,
      status: decision.status,
      sub_status: decision.subStatus,
      reason: decision.subStatus,
      score: decision.score,
      checks: {
        syntax: checks.syntax,
        dns: checks.dns,
        mx: checks.mx,
        disposable: checks.disposable,
        role: checks.role,
        catch_all: checks.catchAll,
        smtp: checks.smtp,
        provider: checks.provider,
      },
      provider,
      checked_at: checkedAt,
      cacheable: !TRANSIENT.has(decision.subStatus),
    });

    if (!parsed.ok) return finish(decide(checks), parsed.email);

    checks.disposable = isDisposable(parsed.domain, lists.disposable);
    checks.role = isRole(parsed.local, lists.role);
    if (checks.disposable) return finish(decide(checks), parsed.email);

    const lookup = await lookupDomain(parsed.domain, { resolver: dns, timeoutMs: config.dnsTimeoutMs });
    checks.dns = lookup.dns;
    checks.mx = lookup.mx;
    checks.provider = detectProvider(lookup.mx);
    if (lookup.dns !== 'ok') return finish(decide(checks), parsed.email);

    if (config.smtpEnabled && config.smtpFrom) {
      const host = lookup.mx[0];
      const real = await probeRcpt({ host, from: config.smtpFrom, to: parsed.email, timeoutMs: config.smtpTimeoutMs, connect });
      checks.smtp = real.result;
      if (real.result === 'accepted') {
        // a random address on the same domain: if it is accepted too, the server accepts everything (catch-all)
        const probe = await probeRcpt({ host, from: config.smtpFrom, to: `verify-${random()}@${parsed.domain}`, timeoutMs: config.smtpTimeoutMs, connect });
        checks.catchAll = probe.result === 'accepted' ? 'yes' : probe.result === 'rejected' ? 'no' : 'unknown';
      }
    }

    let decision = decide(checks);
    let provider = null;
    const inconclusive = decision.status === 'unknown' || decision.subStatus === 'catch_all';
    if (inconclusive && config.fallbackProvider !== 'none' && config.fallbackApiKey) {
      try {
        const answer = await checkWithProvider(parsed.email, {
          provider: config.fallbackProvider,
          apiKey: config.fallbackApiKey,
          timeoutMs: config.fallbackTimeoutMs,
          fetchImpl,
        });
        if (answer) {
          decision = { status: answer.status, subStatus: 'provider_fallback', score: decision.score };
          provider = answer.provider;
        }
      } catch (_) {
        // the provider failed: keep the local answer; the API key is never logged
      }
    }
    return finish(decision, parsed.email, provider);
  }

  return verifyOne;
}

// Wraps a pipeline with the cache: a settled result is reused for the cache's TTL.
function withCache(verifyOne, cache, keyFor = (email) => email) {
  if (!cache) return verifyOne;
  return async (input) => {
    const parsed = parseEmail(input);
    if (parsed.ok) {
      const hit = cache.get(keyFor(parsed.email));
      if (hit) return Object.assign({}, hit, { from_cache: true });
    }
    const result = await verifyOne(input);
    if (parsed.ok && result.cacheable) cache.set(keyFor(result.email), result);
    return Object.assign({}, result, { from_cache: false });
  };
}

module.exports = { createPipeline, withCache, TRANSIENT };
