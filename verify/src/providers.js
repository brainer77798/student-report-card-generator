'use strict';
/**
 * Step 6 (optional): a paid verification API, used only when the local checks are inconclusive (unknown, or a
 * catch-all domain). Nothing is sent to a provider unless VERIFY_FALLBACK_PROVIDER and VERIFY_FALLBACK_API_KEY are set.
 * Calling a provider means the address itself is sent to that company; the README says so.
 */

const ADAPTERS = {
  zerobounce: {
    url: (email, key) => `https://api.zerobounce.net/v2/validate?api_key=${encodeURIComponent(key)}&email=${encodeURIComponent(email)}&ip_address=`,
    status: (json) => ({ valid: 'valid', invalid: 'invalid', 'catch-all': 'risky', abuse: 'risky', spamtrap: 'invalid', do_not_mail: 'invalid' })[json.status] || 'unknown',
  },
  millionverifier: {
    url: (email, key) => `https://api.millionverifier.com/api/v3/?api=${encodeURIComponent(key)}&email=${encodeURIComponent(email)}`,
    status: (json) => ({ ok: 'valid', invalid: 'invalid', catch_all: 'risky', disposable: 'risky', unknown: 'unknown' })[json.result] || 'unknown',
  },
  emailable: {
    url: (email, key) => `https://api.emailable.com/v1/verify?email=${encodeURIComponent(email)}&api_key=${encodeURIComponent(key)}`,
    status: (json) => ({ deliverable: 'valid', undeliverable: 'invalid', risky: 'risky', unknown: 'unknown' })[json.state] || 'unknown',
  },
};

const PROVIDERS = Object.keys(ADAPTERS);

async function checkWithProvider(email, { provider, apiKey, timeoutMs = 15000, fetchImpl = globalThis.fetch }) {
  const adapter = ADAPTERS[provider];
  if (!adapter || !apiKey) return null;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const response = await fetchImpl(adapter.url(email, apiKey), { headers: { Accept: 'application/json' }, signal: controller.signal });
    if (!response.ok) throw new Error(`${provider} answered HTTP ${response.status}`);
    const json = await response.json();
    return { status: adapter.status(json), provider };
  } finally {
    clearTimeout(timer);
  }
}

module.exports = { checkWithProvider, PROVIDERS };
