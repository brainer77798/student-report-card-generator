#!/usr/bin/env node
/**
 * Writes js/email-lists.js from verify/data/*.txt, so the browser checks the same disposable and role lists as the
 * server tools and the Streamlit edition. Run after editing either list: npm run sync:email-lists
 * test_verify.js fails if the generated file is out of date.
 */
const fs = require('fs');
const path = require('path');

const ROOT = path.join(__dirname, '..');
const read = (file) => fs.readFileSync(path.join(ROOT, 'verify', 'data', file), 'utf8')
  .split('\n').map((l) => l.trim().toLowerCase()).filter((l) => l && !l.startsWith('#'));

const lists = { disposable: read('disposable-domains.txt'), role: read('role-accounts.txt') };
const out = `/* Generated from verify/data by scripts/sync-email-lists.js. Edit the .txt files, then run npm run sync:email-lists. */
const APEX_EMAIL_LISTS = ${JSON.stringify(lists, null, 2)};
if (typeof window !== 'undefined') window.APEX_EMAIL_LISTS = APEX_EMAIL_LISTS;
if (typeof module !== 'undefined' && module.exports) module.exports = APEX_EMAIL_LISTS;
`;
fs.writeFileSync(path.join(ROOT, 'js', 'email-lists.js'), out);
console.log(`js/email-lists.js written: ${lists.disposable.length} disposable domains, ${lists.role.length} role addresses`);
