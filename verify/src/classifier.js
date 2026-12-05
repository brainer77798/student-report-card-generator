'use strict';
/**
 * Steps 2 and 4 helpers: disposable and role detection, mail-provider detection from MX names, and the decision that
 * turns the individual checks into one status (valid | invalid | risky | unknown), a reason and a 0-100 score.
 */

// Disposable: the domain or any parent of it (mx.mailinator.com -> mailinator.com) is on the list.
function isDisposable(domain, disposableSet) {
  const parts = domain.split('.');
  for (let i = 0; i < parts.length - 1; i++) {
    if (disposableSet.has(parts.slice(i).join('.'))) return true;
  }
  return false;
}

// Role-based mailboxes are flagged, but they stay deliverable: a support@ address is a real mailbox.
function isRole(local, roleSet) {
  return roleSet.has(local);
}

const PROVIDERS = [
  { name: 'google_workspace', pattern: /(aspmx\.l\.google\.com|googlemail\.com|gmail-smtp-in\.l\.google\.com|google\.com)$/ },
  { name: 'microsoft_365', pattern: /(mail\.protection\.outlook\.com|outlook\.com|protection\.outlook\.com)$/ },
  { name: 'yahoo', pattern: /(yahoodns\.net|yahoo\.com)$/ },
  { name: 'zoho', pattern: /(zoho\.(com|eu|in))$/ },
  { name: 'proofpoint', pattern: /(pphosted\.com|ppe-hosted\.com)$/ },
];

function detectProvider(mxHosts) {
  const hosts = mxHosts.map((h) => String(h).toLowerCase().replace(/\.$/, ''));
  for (const provider of PROVIDERS) {
    if (hosts.some((h) => provider.pattern.test(h))) return provider.name;
  }
  return hosts.length ? 'other' : null;
}

/**
 * Turns the checks into the final answer. `checks` holds: syntax (bool), disposable (bool), role (bool),
 * dns ('ok' | 'no_mx' | 'domain_not_found' | 'error' | 'null_mx'), smtp ('accepted' | 'rejected' | 'temporary' |
 * 'blocked' | 'disabled' | 'error'), catchAll ('yes' | 'no' | 'unknown').
 */
function decide(checks) {
  if (!checks.syntax) return { status: 'invalid', subStatus: 'syntax_invalid', score: 0 };
  if (checks.disposable) return { status: 'risky', subStatus: 'disposable_domain', score: scoreFor(checks) };
  if (checks.dns === 'domain_not_found') return { status: 'invalid', subStatus: 'domain_not_found', score: 0 };
  if (checks.dns === 'null_mx') return { status: 'invalid', subStatus: 'null_mx', score: 0 };
  if (checks.dns === 'no_mx') return { status: 'invalid', subStatus: 'mx_missing', score: 0 };
  if (checks.smtp === 'rejected') return { status: 'invalid', subStatus: 'mailbox_not_found', score: scoreFor(checks) };
  if (checks.catchAll === 'yes') return { status: 'risky', subStatus: 'catch_all', score: scoreFor(checks) };
  if (checks.smtp === 'accepted') return { status: 'valid', subStatus: 'mailbox_exists', score: scoreFor(checks) };
  if (checks.dns === 'error') return { status: 'unknown', subStatus: 'dns_error', score: scoreFor(checks) };
  if (checks.smtp === 'temporary') return { status: 'unknown', subStatus: 'greylisted', score: scoreFor(checks) };
  if (checks.smtp === 'blocked' || checks.smtp === 'error') return { status: 'unknown', subStatus: 'smtp_blocked', score: scoreFor(checks) };
  return { status: 'unknown', subStatus: 'smtp_disabled', score: scoreFor(checks) };
}

// Deliverability confidence, 0-100. The mailbox part is what separates a confirmed address from an unconfirmed one.
function scoreFor(checks) {
  let score = 0;
  if (checks.syntax) score += 20;
  if (checks.dns === 'ok') score += 30;
  if (!checks.disposable) score += 15;
  if (checks.role) score -= 10;
  if (checks.smtp === 'accepted') score += checks.catchAll === 'yes' ? 15 : 35;
  else if (checks.smtp === 'disabled' || checks.smtp === 'blocked' || checks.smtp === 'error' || checks.smtp === 'temporary') score += 10;
  if (checks.catchAll === 'yes' && checks.smtp !== 'accepted') score -= 10;
  return Math.max(0, Math.min(100, score));
}

module.exports = { isDisposable, isRole, detectProvider, decide, scoreFor };
