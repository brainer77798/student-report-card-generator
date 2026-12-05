'use strict';
/**
 * Settings for the verification tools. Read from verify/.env (git-ignored) and then from the environment, which wins.
 * Nothing here is a secret that is written into code: API keys and SMTP sender details come from .env only.
 */
const fs = require('fs');
const path = require('path');

const VERIFY_DIR = path.join(__dirname, '..');

function parseEnvFile(file) {
  const values = {};
  if (!fs.existsSync(file)) return values;
  for (const raw of fs.readFileSync(file, 'utf8').split('\n')) {
    const line = raw.trim();
    if (!line || line.startsWith('#') || !line.includes('=')) continue;
    const eq = line.indexOf('=');
    values[line.slice(0, eq).trim()] = line.slice(eq + 1).trim().replace(/^["']|["']$/g, '');
  }
  return values;
}

function bool(value, fallback) {
  if (value === undefined || value === '') return fallback;
  return ['1', 'true', 'yes', 'on'].includes(String(value).toLowerCase());
}

function num(value, fallback) {
  const n = Number(value);
  return value === undefined || value === '' || !Number.isFinite(n) ? fallback : n;
}

function loadConfig(env = null) {
  const merged = Object.assign({}, parseEnvFile(path.join(VERIFY_DIR, '.env')), env || process.env);
  return {
    smtpEnabled: bool(merged.VERIFY_SMTP_ENABLED, false),          // off by default: many networks block port 25
    smtpFrom: merged.VERIFY_SMTP_FROM || '',                       // the MAIL FROM address used for probes
    smtpTimeoutMs: num(merged.VERIFY_SMTP_TIMEOUT_MS, 10000),
    dnsTimeoutMs: num(merged.VERIFY_DNS_TIMEOUT_MS, 5000),
    cacheTtlHours: num(merged.VERIFY_CACHE_TTL_HOURS, 168),
    cacheFile: merged.VERIFY_CACHE_FILE || path.join(VERIFY_DIR, 'data', 'cache.json'),
    fallbackProvider: (merged.VERIFY_FALLBACK_PROVIDER || 'none').toLowerCase(),  // none | zerobounce | millionverifier | emailable
    fallbackApiKey: merged.VERIFY_FALLBACK_API_KEY || '',
    fallbackTimeoutMs: num(merged.VERIFY_FALLBACK_TIMEOUT_MS, 15000),
    concurrency: Math.max(1, num(merged.VERIFY_CONCURRENCY, 5)),
    domainIntervalMs: Math.max(0, num(merged.VERIFY_DOMAIN_INTERVAL_MS, 1000)),
    retries: Math.max(0, num(merged.VERIFY_RETRIES, 2)),
    apiKey: merged.VERIFY_API_KEY || '',                           // when set, the API requires "Authorization: Bearer <key>"
    apiPort: num(merged.VERIFY_API_PORT, 8787),
    disposableFile: merged.VERIFY_DISPOSABLE_FILE || path.join(VERIFY_DIR, 'data', 'disposable-domains.txt'),
    roleFile: merged.VERIFY_ROLE_FILE || path.join(VERIFY_DIR, 'data', 'role-accounts.txt'),
  };
}

module.exports = { loadConfig, parseEnvFile, VERIFY_DIR };
