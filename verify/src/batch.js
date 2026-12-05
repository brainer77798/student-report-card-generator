'use strict';
/**
 * Batch runs: reads addresses from a CSV (an "email" column, or the first column), verifies each unique address with
 * a concurrency limit, a per-domain pace and retries with backoff for temporary failures, and writes the results to a
 * new CSV. Output is never written over the input.
 */
const { TRANSIENT } = require('./pipeline');
const { parseEmail } = require('./parser');

// RFC 4180 CSV: quoted fields, doubled quotes, line breaks inside quotes.
function parseCsv(text) {
  const rows = [];
  let row = [];
  let field = '';
  let quoted = false;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (quoted) {
      if (c === '"' && text[i + 1] === '"') { field += '"'; i++; }
      else if (c === '"') quoted = false;
      else field += c;
    } else if (c === '"') quoted = true;
    else if (c === ',') { row.push(field); field = ''; }
    else if (c === '\n' || c === '\r') {
      if (c === '\r' && text[i + 1] === '\n') i++;
      row.push(field); field = '';
      if (row.some((cell) => cell.length)) rows.push(row);
      row = [];
    } else field += c;
  }
  row.push(field);
  if (row.some((cell) => cell.length)) rows.push(row);
  return rows;
}

function readAddresses(text) {
  const rows = parseCsv(text);
  if (!rows.length) return [];
  const header = rows[0].map((h) => h.trim().toLowerCase());
  const column = header.indexOf('email');
  const start = column >= 0 ? 1 : 0;
  const index = column >= 0 ? column : 0;
  return rows.slice(start).map((r) => (r[index] || '').trim()).filter(Boolean);
}

// Spreadsheet formula guard: a cell that starts with = + - @ is written as text, never as a formula.
function cell(value) {
  let text = value === undefined || value === null ? '' : String(value);
  if (/^[=+\-@\t\r]/.test(text)) text = `'${text}`;
  return `"${text.replace(/"/g, '""')}"`;
}

const COLUMNS = ['email', 'status', 'sub_status', 'score', 'provider', 'from_cache', 'checked_at', 'checks'];

function resultsToCsv(rows) {
  const lines = [COLUMNS.join(',')];
  for (const r of rows) {
    lines.push([
      r.email, r.status, r.sub_status, r.score, r.provider || '', r.from_cache ? 'yes' : 'no', r.checked_at,
      JSON.stringify(r.checks),
    ].map(cell).join(','));
  }
  return `${lines.join('\r\n')}\r\n`;
}

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

// Each domain may be checked at most once per interval: a single mail server is never hammered.
function domainPacer(intervalMs, wait = sleep) {
  const next = new Map();
  return async (domain) => {
    if (intervalMs <= 0) return;
    const now = Date.now();
    const slot = Math.max(now, next.get(domain) || 0);
    next.set(domain, slot + intervalMs);
    if (slot > now) await wait(slot - now);
  };
}

async function runBatch(inputs, verifyOne, {
  concurrency = 5,
  domainIntervalMs = 1000,
  retries = 2,
  backoffMs = 500,
  wait = sleep,
} = {}) {
  const unique = [];
  const seen = new Set();
  for (const input of inputs) {
    const parsed = parseEmail(input);
    const key = parsed.ok ? parsed.email : String(input).trim().toLowerCase();
    if (!seen.has(key)) { seen.add(key); unique.push({ input, key, domain: parsed.ok ? parsed.domain : '' }); }
  }
  const pace = domainPacer(domainIntervalMs, wait);
  const byKey = new Map();
  let next = 0;

  async function one(item) {
    let attempt = 0;
    for (;;) {
      if (item.domain) await pace(item.domain);
      const result = await verifyOne(item.input);
      const temporary = TRANSIENT.has(result.sub_status) && result.sub_status !== 'smtp_disabled';
      if (!temporary || attempt >= retries) return result;
      attempt++;
      await wait(backoffMs * 2 ** (attempt - 1));
    }
  }

  async function worker() {
    while (next < unique.length) {
      const item = unique[next++];
      byKey.set(item.key, await one(item));
    }
  }
  await Promise.all(Array.from({ length: Math.min(concurrency, unique.length) }, worker));
  // one result per input row, in input order (duplicates share the result of their first occurrence)
  return inputs.map((input) => {
    const parsed = parseEmail(input);
    return byKey.get(parsed.ok ? parsed.email : String(input).trim().toLowerCase());
  });
}

module.exports = { parseCsv, readAddresses, resultsToCsv, runBatch, domainPacer };
