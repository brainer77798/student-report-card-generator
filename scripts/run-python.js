#!/usr/bin/env node
// Runs a Python script with whichever interpreter exists (python3 on macOS/Linux, python / py on Windows).
const { spawnSync } = require('child_process');
const args = process.argv.slice(2);
for (const cmd of ['python3', 'python', 'py']) {
  const probe = spawnSync(cmd, ['--version'], { stdio: 'ignore' });
  if (!probe.error && probe.status === 0) {
    const run = spawnSync(cmd, args, { stdio: 'inherit' });
    process.exit(run.status === null ? 1 : run.status);
  }
}
console.error('Python 3 was not found. Install it from https://www.python.org/ and try again.');
process.exit(1);
