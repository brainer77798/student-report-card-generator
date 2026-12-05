'use strict';
/**
 * A small REST API: POST /verify (one address), POST /verify/batch (up to 500 addresses), GET /health.
 * When VERIFY_API_KEY is set, every request must send "Authorization: Bearer <key>". The server listens on 127.0.0.1
 * unless you choose another host, so it is not open to other computers by default.
 */
const http = require('node:http');

const MAX_BODY_BYTES = 1000000;
const MAX_BATCH = 500;

function send(res, status, body) {
  const text = JSON.stringify(body);
  res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8', 'Content-Length': Buffer.byteLength(text) });
  res.end(text);
}

function readJson(req) {
  return new Promise((resolve, reject) => {
    let size = 0;
    const chunks = [];
    req.on('data', (chunk) => {
      size += chunk.length;
      if (size > MAX_BODY_BYTES) { reject(Object.assign(new Error('request too large'), { status: 413 })); req.destroy(); return; }
      chunks.push(chunk);
    });
    req.on('end', () => {
      try { resolve(chunks.length ? JSON.parse(Buffer.concat(chunks).toString('utf8')) : {}); }
      catch (_) { reject(Object.assign(new Error('the body must be JSON'), { status: 400 })); }
    });
    req.on('error', reject);
  });
}

function createApi({ verifier, apiKey = '' }) {
  return http.createServer(async (req, res) => {
    try {
      if (req.method === 'GET' && req.url === '/health') return send(res, 200, { ok: true }); // reveals nothing: no key needed
      if (apiKey && req.headers.authorization !== `Bearer ${apiKey}`) return send(res, 401, { error: 'unauthorized' });
      if (req.method !== 'POST') return send(res, 405, { error: 'use POST' });
      const body = await readJson(req);
      if (req.url === '/verify') {
        if (typeof body.email !== 'string') return send(res, 400, { error: 'send {"email": "..."}' });
        const result = await verifier.verify(body.email);
        verifier.save();
        return send(res, 200, result);
      }
      if (req.url === '/verify/batch') {
        if (!Array.isArray(body.emails) || !body.emails.every((e) => typeof e === 'string')) {
          return send(res, 400, { error: 'send {"emails": ["...", "..."]}' });
        }
        if (body.emails.length > MAX_BATCH) return send(res, 400, { error: `at most ${MAX_BATCH} addresses per request` });
        const results = await verifier.batch(body.emails);
        verifier.save();
        return send(res, 200, { results });
      }
      return send(res, 404, { error: 'not found' });
    } catch (err) {
      return send(res, err.status || 500, { error: err.status ? err.message : 'internal error' });
    }
  });
}

module.exports = { createApi, MAX_BATCH, MAX_BODY_BYTES };
