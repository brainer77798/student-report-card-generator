'use strict';
/**
 * Step 3: DNS. Finds the mail servers (MX records) for a domain. Only when there are none does it look for an address
 * record (A/AAAA): RFC 5321 lets a domain without MX receive mail at its own address. Every lookup has a timeout.
 */
const dnsPromises = require('node:dns').promises;

function withTimeout(promise, ms, label) {
  let timer;
  const timeout = new Promise((_, reject) => {
    timer = setTimeout(() => reject(Object.assign(new Error(`${label} timed out`), { code: 'ETIMEOUT' })), ms);
  });
  return Promise.race([promise, timeout]).finally(() => clearTimeout(timer));
}

async function lookupDomain(domain, { resolver = dnsPromises, timeoutMs = 5000 } = {}) {
  let records = [];
  try {
    records = await withTimeout(resolver.resolveMx(domain), timeoutMs, 'MX lookup');
  } catch (err) {
    if (err.code === 'ENOTFOUND') return { dns: 'domain_not_found', mx: [] };   // the domain does not exist
    if (err.code !== 'ENODATA') return { dns: 'error', mx: [], error: err.code || err.message };
    records = [];
  }
  if (records.length === 1 && (records[0].exchange === '' || records[0].exchange === '.')) {
    return { dns: 'null_mx', mx: [] };                                           // RFC 7505: "this domain takes no mail"
  }
  const mx = records
    .filter((r) => r.exchange && r.exchange !== '.')
    .sort((a, b) => a.priority - b.priority)
    .map((r) => r.exchange.replace(/\.$/, ''));
  if (mx.length) return { dns: 'ok', mx };

  // no MX: fall back to the domain's own address records (implicit MX)
  let hasAddress = false;
  for (const method of ['resolve4', 'resolve6']) {
    try {
      const addresses = await withTimeout(resolver[method](domain), timeoutMs, method);
      if (addresses.length) hasAddress = true;
    } catch (err) {
      if (err.code === 'ETIMEOUT') return { dns: 'error', mx: [], error: 'address lookup timed out' };
    }
  }
  return hasAddress ? { dns: 'ok', mx: [domain], implicitMx: true } : { dns: 'no_mx', mx: [] };
}

module.exports = { lookupDomain, withTimeout };
