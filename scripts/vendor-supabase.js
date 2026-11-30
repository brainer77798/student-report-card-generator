#!/usr/bin/env node
/**
 * Copies the Supabase JavaScript SDK (UMD build) from node_modules into js/vendor/ so the app can load it with a
 * plain <script> tag. Run after upgrading @supabase/supabase-js:  npm run vendor:supabase
 */
const fs = require('fs');
const path = require('path');

const root = path.join(__dirname, '..');
const source = path.join(root, 'node_modules', '@supabase', 'supabase-js', 'dist', 'umd', 'supabase.js');
const target = path.join(root, 'js', 'vendor', 'supabase.umd.js');

if (!fs.existsSync(source)) {
  console.error('Run `npm install` first: @supabase/supabase-js is not in node_modules.');
  process.exit(1);
}
fs.mkdirSync(path.dirname(target), { recursive: true });
fs.copyFileSync(source, target);
const version = require(path.join(root, 'node_modules', '@supabase', 'supabase-js', 'package.json')).version;
console.log(`Vendored @supabase/supabase-js ${version} -> js/vendor/supabase.umd.js`);
