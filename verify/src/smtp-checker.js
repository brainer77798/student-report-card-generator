'use strict';
/**
 * Step 5 (optional, off by default): a mailbox probe. Opens a short SMTP session to the domain's mail server, says
 * EHLO and MAIL FROM, then asks whether it would accept RCPT TO for the address, and closes with QUIT. Nothing is sent.
 *
 * Caveats (also in verify/README.md): residential and cloud networks often block outbound port 25; large providers
 * (Gmail, Microsoft 365) frequently accept every address during probes or greylist probing servers, so a result is a
 * hint, not proof. Each probe opens its own connection (no pooling); the batch runner limits probes per mail server.
 */
const net = require('node:net');

function defaultConnect(host, port, timeoutMs) {
  return new Promise((resolve, reject) => {
    const socket = net.createConnection({ host, port });
    const timer = setTimeout(() => {
      socket.destroy();
      reject(Object.assign(new Error('connect timed out'), { code: 'ETIMEDOUT' }));
    }, timeoutMs);
    socket.once('connect', () => { clearTimeout(timer); resolve(socket); });
    socket.once('error', (err) => { clearTimeout(timer); reject(err); });
  });
}

// Reads SMTP replies ("250-line" ... "250 last") off a socket, one reply at a time, with a timeout per reply.
class Dialog {
  constructor(socket, timeoutMs) {
    this.socket = socket;
    this.timeoutMs = timeoutMs;
    this.buffer = '';
    this.waiting = [];
    this.failure = null;
    socket.on('data', (chunk) => { this.buffer += chunk.toString('utf8'); this.drain(); });
    socket.on('error', (err) => { this.failure = err; this.drain(); });
    socket.on('close', () => { this.failure = this.failure || Object.assign(new Error('connection closed'), { code: 'ECONNRESET' }); this.drain(); });
  }

  takeReply() {
    const lines = [];
    let pos = 0;
    for (;;) {
      const end = this.buffer.indexOf('\n', pos);
      if (end < 0) return null;
      const line = this.buffer.slice(pos, end).replace(/\r$/, '');
      pos = end + 1;
      lines.push(line);
      if (/^\d{3} /.test(line) || !/^\d{3}-/.test(line)) {
        this.buffer = this.buffer.slice(pos);
        const code = /^\d{3}/.test(line) ? parseInt(line.slice(0, 3), 10) : 0;
        return { code, text: lines.map((l) => l.slice(4)).join(' ').trim() };
      }
    }
  }

  drain() {
    while (this.waiting.length) {
      const reply = this.takeReply();
      if (reply) {
        const w = this.waiting.shift();
        clearTimeout(w.timer);
        w.resolve(reply);
      } else if (this.failure) {
        const w = this.waiting.shift();
        clearTimeout(w.timer);
        w.reject(this.failure);
      } else {
        break;
      }
    }
  }

  read() {
    return new Promise((resolve, reject) => {
      const waiter = { resolve, reject };
      waiter.timer = setTimeout(() => {
        this.waiting = this.waiting.filter((w) => w !== waiter);
        reject(Object.assign(new Error('SMTP reply timed out'), { code: 'ETIMEDOUT' }));
      }, this.timeoutMs);
      this.waiting.push(waiter);
      this.drain();
    });
  }

  send(line) { this.socket.write(`${line}\r\n`); }
  close() { try { this.socket.destroy(); } catch (_) { /* already closed */ } }
}

function classifyRcpt(reply) {
  if (reply.code === 250 || reply.code === 251) return 'accepted';
  if (reply.code >= 400 && reply.code < 500) return 'temporary';
  if (reply.code >= 500 && reply.code < 600) return 'rejected';
  return 'error';
}

async function probeRcpt({ host, port = 25, from, to, timeoutMs = 10000, connect = defaultConnect }) {
  let socket;
  try {
    socket = await connect(host, port, timeoutMs);
  } catch (err) {
    return { result: 'blocked', code: null, message: err.code || err.message };   // port closed, filtered or refused
  }
  const dialog = new Dialog(socket, timeoutMs);
  try {
    const greeting = await dialog.read();
    if (greeting.code !== 220) return { result: 'error', code: greeting.code, message: greeting.text };
    dialog.send('EHLO verify.local');
    let reply = await dialog.read();
    if (reply.code !== 250) {
      dialog.send('HELO verify.local');
      reply = await dialog.read();
      if (reply.code !== 250) return { result: 'error', code: reply.code, message: reply.text };
    }
    dialog.send(`MAIL FROM:<${from}>`);
    reply = await dialog.read();
    if (reply.code !== 250) return { result: reply.code >= 500 ? 'error' : 'temporary', code: reply.code, message: reply.text };
    dialog.send(`RCPT TO:<${to}>`);
    const rcpt = await dialog.read();
    try { dialog.send('QUIT'); } catch (_) { /* closing anyway */ }
    return { result: classifyRcpt(rcpt), code: rcpt.code, message: rcpt.text };
  } catch (err) {
    return { result: err.code === 'ETIMEDOUT' ? 'blocked' : 'error', code: null, message: err.message };
  } finally {
    dialog.close();
  }
}

module.exports = { probeRcpt, classifyRcpt, defaultConnect, Dialog };
