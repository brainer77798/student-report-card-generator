#!/usr/bin/env node
'use strict';
/**
 * Command line for the email verification pipeline.
 *
 *   node verify/cli.js check someone@example.com [--json] [--no-smtp] [--smtp] [--no-cache]
 *   node verify/cli.js batch addresses.csv results.csv [--concurrency 5] [--no-smtp] [--smtp] [--force]
 *   node verify/cli.js serve [--port 8787] [--host 127.0.0.1]
 *
 * --no-smtp / --smtp override VERIFY_SMTP_ENABLED for one run. The input file is never overwritten; the results go to a
 * new file (an existing output file is refused unless --force is given).
 */
const fs = require('fs');
const path = require('path');
const { buildVerifier } = require('./src');
const { readAddresses, resultsToCsv } = require('./src/batch');
const { createApi } = require('./src/api');

function flag(args, name) { return args.includes(name); }
function option(args, name, fallback) {
  const i = args.indexOf(name);
  return i >= 0 && args[i + 1] ? args[i + 1] : fallback;
}

function usage(code = 0) {
  console.log(`Email verification

  node verify/cli.js check <email> [--json] [--no-smtp] [--smtp] [--no-cache]
  node verify/cli.js batch <input.csv> <output.csv> [--concurrency N] [--no-smtp] [--smtp] [--force]
  node verify/cli.js serve [--port 8787] [--host 127.0.0.1]`);
  process.exit(code);
}

function settingsFrom(args) {
  const config = {};
  if (flag(args, '--no-smtp')) config.smtpEnabled = false;
  if (flag(args, '--smtp')) config.smtpEnabled = true;
  return { config };
}

function printResult(r) {
  const checks = Object.entries(r.checks).map(([k, v]) => `${k}=${Array.isArray(v) ? (v[0] || '-') : v}`).join(' ');
  console.log(`${r.email}\n  status: ${r.status} (${r.sub_status})  score: ${r.score}/100${r.from_cache ? '  [cached]' : ''}\n  checks: ${checks}\n  checked: ${r.checked_at}`);
}

async function main() {
  const args = process.argv.slice(2);
  const command = args[0];
  if (!command || command === 'help' || flag(args, '--help')) usage(0);

  if (command === 'check') {
    const email = args[1];
    if (!email || email.startsWith('--')) usage(1);
    const verifier = buildVerifier(Object.assign(settingsFrom(args), { noCache: flag(args, '--no-cache') }));
    const result = await verifier.verify(email);
    verifier.save();
    if (flag(args, '--json')) console.log(JSON.stringify(result, null, 2));
    else printResult(result);
    return;
  }

  if (command === 'batch') {
    const [input, output] = [args[1], args[2]];
    if (!input || !output || input.startsWith('--') || output.startsWith('--')) usage(1);
    if (path.resolve(input) === path.resolve(output)) {
      console.error('The results must go to a new file. The input file is never overwritten.');
      process.exit(1);
    }
    if (fs.existsSync(output) && !flag(args, '--force')) {
      console.error(`${output} already exists. Choose another name, or add --force to replace that file.`);
      process.exit(1);
    }
    const addresses = readAddresses(fs.readFileSync(input, 'utf8'));
    if (!addresses.length) { console.error('No addresses found. Use a column named "email", or put the addresses in the first column.'); process.exit(1); }
    const options = settingsFrom(args);
    const concurrency = Number(option(args, '--concurrency', 0)) || undefined;
    const verifier = buildVerifier(Object.assign(options, { noCache: flag(args, '--no-cache') }));
    console.log(`Checking ${addresses.length} addresses (SMTP probing ${verifier.config.smtpEnabled ? 'on' : 'off'})...`);
    const results = await verifier.batch(addresses, { concurrency });
    verifier.save();
    fs.writeFileSync(output, resultsToCsv(results));
    const tally = results.reduce((t, r) => { t[r.status] = (t[r.status] || 0) + 1; return t; }, {});
    console.log(`Wrote ${results.length} results to ${output}`);
    console.log(`  ${Object.entries(tally).map(([k, v]) => `${k}: ${v}`).join('  ')}`);
    return;
  }

  if (command === 'serve') {
    const verifier = buildVerifier(settingsFrom(args));
    const port = Number(option(args, '--port', verifier.config.apiPort));
    const host = option(args, '--host', '127.0.0.1');
    const server = createApi({ verifier, apiKey: verifier.config.apiKey });
    server.listen(port, host, () => {
      console.log(`Verification API on http://${host}:${port}  (POST /verify, POST /verify/batch, GET /health)`);
      if (!verifier.config.apiKey) console.log('  No VERIFY_API_KEY is set: anyone who can reach this address can use it.');
    });
    return;
  }

  usage(1);
}

main().catch((err) => {
  console.error(`Error: ${err.message}`);
  process.exit(1);
});
