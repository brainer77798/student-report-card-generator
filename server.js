#!/usr/bin/env node
/**
 * Tiny dependency-free static file server for local use (`npm start`).
 * Serves this folder on http://localhost:3000 (override with PORT=xxxx).
 * Only binds to the loopback interface, so it is not reachable from other machines.
 * Serving over http://localhost also gives the browser a secure context, which the
 * account system uses for fast native password hashing (WebCrypto).
 */
const http = require('http');
const fs = require('fs');
const path = require('path');

const ROOT = __dirname;
const PORT = Number(process.env.PORT) || 3000;
const TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.ico': 'image/x-icon',
  '.md': 'text/markdown; charset=utf-8'
};
// Allowlist: only the web app itself is served. Everything else in the repository (the Streamlit
// backend, .streamlit/secrets.toml, SQLite files, tests, package files, dotfiles, ...) is never exposed.
const ALLOWED = /^\/(index\.html|(css|js)(\/vendor)?\/[A-Za-z0-9._-]+)$/;

const server = http.createServer((req, res) => {
  let pathname;
  try {
    pathname = decodeURIComponent(new URL(req.url, 'http://localhost').pathname);
  } catch (e) {
    res.writeHead(400);
    return res.end('Bad request');
  }
  if (pathname === '/') pathname = '/index.html';

  const filePath = path.normalize(path.join(ROOT, pathname));
  if (!filePath.startsWith(ROOT + path.sep) || !ALLOWED.test(pathname)) {
    res.writeHead(404);
    return res.end('Not found');
  }

  fs.readFile(filePath, (err, data) => {
    if (err) {
      res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' });
      return res.end('Not found');
    }
    res.writeHead(200, {
      'Content-Type': TYPES[path.extname(filePath).toLowerCase()] || 'application/octet-stream',
      'Cache-Control': 'no-cache',
      'X-Content-Type-Options': 'nosniff'
    });
    res.end(data);
  });
});

server.on('error', (err) => {
  console.error(err.code === 'EADDRINUSE'
    ? `Port ${PORT} is already in use. Try:  PORT=3001 npm start`
    : err.message);
  process.exit(1);
});

server.listen(PORT, '127.0.0.1', () => {
  console.log(`Apex Grade Studio running at http://localhost:${PORT}`);
});
