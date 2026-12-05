'use strict';
const fs = require('fs');
const { loadConfig } = require('./config');
const { VerificationCache } = require('./cache');
const { createPipeline, withCache } = require('./pipeline');
const { runBatch } = require('./batch');

function readList(file) {
  return new Set(fs.readFileSync(file, 'utf8').split('\n').map((l) => l.trim().toLowerCase()).filter((l) => l && !l.startsWith('#')));
}

// One verifier for the CLI and the API: settings, lists, cache and the pipeline wired together.
function buildVerifier(overrides = {}) {
  const config = Object.assign(loadConfig(), overrides.config || {});
  const lists = overrides.lists || { disposable: readList(config.disposableFile), role: readList(config.roleFile) };
  const cache = overrides.noCache ? null : new VerificationCache({ file: config.cacheFile, ttlMs: config.cacheTtlHours * 3600 * 1000, now: overrides.now });
  const pipeline = createPipeline(Object.assign({ config, lists }, overrides.deps || {}));
  // cached answers are kept apart for "SMTP probing on" and "off", so a change of setting is never answered from the old one
  const verify = withCache(pipeline, cache, (email) => `${email}|${config.smtpEnabled ? 'smtp' : 'dns-only'}`);
  return {
    config,
    cache,
    verify,
    batch: (emails, options = {}) => runBatch(emails, verify, {
      concurrency: options.concurrency || config.concurrency,
      domainIntervalMs: config.domainIntervalMs,
      retries: config.retries,
      wait: options.wait,
    }),
    save: () => { if (cache) cache.save(); },
  };
}

module.exports = { buildVerifier, readList };
