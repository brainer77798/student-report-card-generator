'use strict';
/**
 * Caches verification results for a configurable time, so repeated checks do not repeat DNS, SMTP or paid lookups.
 * Stored as one JSON file (written atomically: a temporary file, then a rename). Only results that are settled are
 * cached; a temporary failure (DNS timeout, greylisting) is never cached.
 */
const fs = require('fs');
const path = require('path');

class VerificationCache {
  constructor({ file = null, ttlMs = 7 * 24 * 3600 * 1000, now = () => Date.now() } = {}) {
    this.file = file;
    this.ttlMs = ttlMs;
    this.now = now;
    this.entries = {};
    this.dirty = false;
    if (file && fs.existsSync(file)) {
      try { this.entries = JSON.parse(fs.readFileSync(file, 'utf8')); } catch (_) { this.entries = {}; }
    }
  }

  get(email) {
    const entry = this.entries[email];
    if (!entry || this.now() - entry.stored > this.ttlMs) return null;
    return entry.result;
  }

  set(email, result) {
    this.entries[email] = { stored: this.now(), result };
    this.dirty = true;
  }

  save() {
    if (!this.file || !this.dirty) return;
    fs.mkdirSync(path.dirname(this.file), { recursive: true });
    const temp = `${this.file}.${process.pid}.tmp`;
    fs.writeFileSync(temp, JSON.stringify(this.entries));
    fs.renameSync(temp, this.file);
    this.dirty = false;
  }
}

module.exports = { VerificationCache };
