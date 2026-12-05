#!/usr/bin/env node
/**
 * One command that makes the cloud side of Apex Grade Studio real: database tables, e-mail verification, account
 * deletion and the allowed website address. It runs the Supabase CLI in this order and stops at the first failure:
 *
 *   1. log in to Supabase                 (opens your browser the first time; or set SUPABASE_ACCESS_TOKEN)
 *   2. link this folder to your project   (project ref is read from js/supabase-config.js)
 *   3. create the tables and rules        (supabase/migrations: schools, administrators, grades, topics, schedules)
 *   4. switch on e-mail verification      (supabase/config.jsonc: confirmations, 6-digit codes, Resend SMTP, templates)
 *   5. deploy the account deletion function (supabase/functions/delete-account)
 *   6. record the allowed website address  (APP_ORIGIN)
 *
 * Usage:
 *   npm run setup:cloud                    # runs everything
 *   npm run setup:cloud -- --dry-run       # prints what would run, changes nothing
 *
 * Settings it reads (environment, or supabase/.env which is git-ignored):
 *   APEX_SITE_URL         the address people open the app at, e.g. https://grades.apex.edu   (default http://localhost:3000)
 *   APEX_SENDER_EMAIL     the sender address on your verified Resend domain, e.g. no-reply@apex.edu   (required)
 *   RESEND_API_KEY        the Resend API key with sending access (required; never written to any file)
 *   SUPABASE_ACCESS_TOKEN optional: a personal access token from supabase.com/dashboard/account/tokens
 */

const fs = require('fs');
const path = require('path');
const { spawnSync } = require('child_process');

const ROOT = path.join(__dirname, '..');
const DRY_RUN = process.argv.includes('--dry-run');
const CLI = path.join(ROOT, 'node_modules', '.bin', process.platform === 'win32' ? 'supabase.cmd' : 'supabase');
const CONFIG = path.join(ROOT, 'supabase', 'config.jsonc');

function loadEnvFile(file) {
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

const fileEnv = loadEnvFile(path.join(ROOT, 'supabase', '.env'));
const env = Object.assign({}, fileEnv, process.env);

function fail(message) {
  console.error(`\n✗ ${message}\n`);
  process.exit(1);
}

function projectRef() {
  const text = fs.readFileSync(path.join(ROOT, 'js', 'supabase-config.js'), 'utf8');
  const match = text.match(/url:\s*'https:\/\/([a-z0-9]{20})\.supabase\.co'/);
  if (!match) fail('js/supabase-config.js does not contain a https://<project>.supabase.co URL.');
  return match[1];
}

function siteUrl() {
  const value = (env.APEX_SITE_URL || 'http://localhost:3000').replace(/\/$/, '');
  if (!/^https:\/\//.test(value) && !/^http:\/\/localhost(:\d+)?$/.test(value)) {
    fail('APEX_SITE_URL must start with https:// (http is accepted only for localhost).');
  }
  return value;
}

function checkInputs() {
  if (!fs.existsSync(CLI)) fail('The Supabase CLI is not installed. Run `npm install` first.');
  if (!env.APEX_SENDER_EMAIL || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(env.APEX_SENDER_EMAIL)) {
    fail('Set APEX_SENDER_EMAIL to a sender address on your verified Resend domain (for example no-reply@yourdomain).');
  }
  if (!env.RESEND_API_KEY || !env.RESEND_API_KEY.startsWith('re_')) {
    fail('Set RESEND_API_KEY to your Resend API key (it starts with re_). Create it at resend.com -> API Keys.');
  }
  const migrations = fs.readdirSync(path.join(ROOT, 'supabase', 'migrations')).filter((f) => f.endsWith('.sql'));
  if (migrations.length === 0) fail('No database migrations found in supabase/migrations.');
  for (const template of ['confirmation.html', 'recovery.html']) {
    if (!fs.existsSync(path.join(ROOT, 'supabase', 'templates', template))) fail(`Missing supabase/templates/${template}.`);
  }
}

// Writes the site address and sender into the config for this run only (the file in git keeps placeholders).
function patchConfig(origin, sender) {
  let text = fs.readFileSync(CONFIG, 'utf8');
  text = text.replace(/"site_url":\s*"[^"]*"/, `"site_url": "${origin}"`);
  text = text.replace(/"additional_redirect_urls":\s*\[[^\]]*\]/, `"additional_redirect_urls": ["${origin}"]`);
  text = text.replace(/"admin_email":\s*"[^"]*"/, `"admin_email": "${sender}"`);
  fs.writeFileSync(CONFIG, text);
}

function cli(args, label) {
  console.log(`\n▶ ${label}\n  supabase ${args.join(' ')}`);
  if (DRY_RUN) return;
  const result = spawnSync(CLI, args, { cwd: ROOT, env, stdio: 'inherit' });
  if (result.status !== 0) fail(`"${label}" did not finish (exit code ${result.status}). Fix the message above and run the command again.`);
}

function main() {
  checkInputs();
  const ref = projectRef();
  const origin = siteUrl();
  const sender = env.APEX_SENDER_EMAIL;
  console.log(`Apex Grade Studio cloud setup\n  project:  ${ref}\n  website:  ${origin}\n  sender:   ${sender}${DRY_RUN ? '\n  (dry run: nothing will change)' : ''}`);

  const original = fs.readFileSync(CONFIG, 'utf8');
  try {
    if (!DRY_RUN) patchConfig(origin, sender);
    if (!env.SUPABASE_ACCESS_TOKEN) cli(['login'], 'Log in to Supabase (your browser opens)');
    cli(['link', '--project-ref', ref], 'Link this folder to your project');
    cli(['db', 'push'], 'Create the tables and rules (you may be asked for your database password)');
    cli(['config', 'push'], 'Switch on e-mail verification (the CLI shows the changes and asks you to confirm)');
    cli(['functions', 'deploy', 'delete-account'], 'Deploy the account deletion function');
    cli(['secrets', 'set', `APP_ORIGIN=${origin}`], 'Record the allowed website address');
  } finally {
    if (!DRY_RUN) fs.writeFileSync(CONFIG, original); // the file in git keeps its placeholders
  }

  console.log(`\n✓ Cloud setup finished${DRY_RUN ? ' (dry run)' : ''}.`);
  console.log('  Next: create an account with your own e-mail address in the app, and open the confirmation link in the e-mail.');
  console.log('  Full checklist: SUPABASE_SETUP.md, section "Quick start: make the e-mails real".');
}

main();
