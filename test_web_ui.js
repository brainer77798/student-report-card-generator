/**
 * DOM-level test of the real index.html + js/*.js (jsdom): the account-verification screens.
 *
 * Covers exactly what a user sees after creating an account, in the three e-mail situations:
 *   demo   - no provider configured: the screen says NO email was sent and shows the code
 *   live   - EmailJS accepted the message: the code is hidden (it is in the inbox), resend works
 *   failed - EmailJS refused it: the real reason is shown and the code is shown so nobody is locked out
 * plus pasting a whole code into the boxes, the settings dialog test button and the forgot-password flow.
 *
 * Needs jsdom (`npm install`); it is skipped, not failed, when jsdom is not installed so `npm test` stays
 * dependency-free. Run with: npm run test:ui
 */

const fs = require('fs');
const path = require('path');
const assert = require('assert');

let JSDOM;
let ResourceLoader;
try {
  ({ JSDOM, ResourceLoader } = require('jsdom'));
} catch (e) {
  console.log('- Web UI test skipped: jsdom is not installed (run `npm install`).');
  process.exit(0);
}

const ROOT = __dirname;
const ORIGIN = 'http://localhost:3000/';

// Serves the project's own files for the fake origin and never touches the real network.
class LocalOnly extends ResourceLoader {
  fetch(url) {
    if (url.startsWith(ORIGIN)) {
      try {
        return Promise.resolve(fs.readFileSync(path.join(ROOT, decodeURIComponent(url.slice(ORIGIN.length).split('?')[0]))));
      } catch (e) {
        return Promise.resolve(Buffer.from(''));
      }
    }
    return Promise.resolve(Buffer.from(''));
  }
}

const sleep = (ms) => new Promise(resolve => setTimeout(resolve, ms));
const visible = (el) => el.style.display !== 'none';

async function boot(fetchImpl) {
  const dom = new JSDOM(fs.readFileSync(path.join(ROOT, 'index.html'), 'utf8'), {
    url: ORIGIN,
    runScripts: 'dangerously',
    resources: new LocalOnly(),
    pretendToBeVisual: true,
    beforeParse(w) {
      Object.defineProperty(w, 'crypto', { value: require('crypto').webcrypto, configurable: true });
      w.TextEncoder = TextEncoder;
      w.fetch = fetchImpl;
      w.alert = () => {};
      w.confirm = () => true;
      w.prompt = () => 'real.person@gmail.com';
      w.print = () => {};
      w.HTMLCanvasElement.prototype.getContext = () => null;
      w.__errors = [];
      w.addEventListener('error', (e) => w.__errors.push(e.message));
    }
  });
  await new Promise(resolve => (dom.window.document.readyState === 'complete' ? resolve() : dom.window.addEventListener('load', resolve)));
  await sleep(150);
  return dom;
}

function fire(w, el, type) {
  el.dispatchEvent(new w.Event(type, { bubbles: true, cancelable: true }));
}

async function signUp(w, email) {
  const d = w.document;
  d.getElementById('signup-name').value = 'Real Person';
  d.getElementById('signup-email').value = email;
  d.getElementById('signup-role').value = 'faculty';
  d.getElementById('signup-password').value = 'SecurePassword123!';
  d.getElementById('signup-confirm-password').value = 'SecurePassword123!';
  fire(w, d.getElementById('signup-form'), 'submit');
  await sleep(300);
}

const emailJsConfig = { provider: 'emailjs', emailjs: { serviceId: 's', templateId: 't', publicKey: 'p' } };
const okFetch = (calls) => async (url, init) => {
  calls.push(JSON.parse(init.body));
  return { ok: true, status: 200, text: async () => 'OK' };
};

(async () => {
  // ---------------------------------------------------------------- demo mode
  {
    const dom = await boot(async () => { throw new Error('demo mode must not use the network'); });
    const w = dom.window;
    const d = w.document;
    await signUp(w, 'real.person@gmail.com');
    assert.match(d.getElementById('otp-instruction-text').textContent, /NO email was sent/);
    assert.ok(visible(d.getElementById('otp-demo-hint-box')), 'demo mode shows the code');
    const code = d.getElementById('otp-code-hint').textContent;
    assert.match(code, /^[0-9]{6}$/);
    assert.ok(visible(d.getElementById('btn-otp-gateway-settings')));

    // pasting the whole code into the first box fills all six boxes
    const boxes = [...d.querySelectorAll('.otp-box')];
    const paste = new w.Event('paste', { bubbles: true, cancelable: true });
    Object.defineProperty(paste, 'clipboardData', { value: { getData: () => code } });
    boxes[0].dispatchEvent(paste);
    assert.strictEqual(boxes.map(b => b.value).join(''), code, 'paste fills every box');
    fire(w, d.getElementById('otp-form'), 'submit');
    await sleep(200);
    assert.strictEqual(d.getElementById('auth-sub-signin').style.display, 'block', 'a verified account returns to sign in');

    // typing digit by digit also works
    await signUp(w, 'second.person@gmail.com');
    const code2 = d.getElementById('otp-code-hint').textContent;
    const boxes2 = [...d.querySelectorAll('.otp-box')];
    boxes2.forEach((box, i) => {
      box.value = code2[i];
      const ev = new w.Event('input', { bubbles: true });
      ev.inputType = 'insertText';
      box.dispatchEvent(ev);
    });
    assert.strictEqual(boxes2.map(b => b.value).join(''), code2);
    assert.deepStrictEqual(w.__errors, [], 'no script errors: ' + w.__errors.join(' | '));
    w.close();
    console.log('✓ Web UI: demo mode says no email was sent; paste and typing both verify.');
  }

  // ---------------------------------------------------------------- live: EmailJS accepts the message
  {
    const calls = [];
    const dom = await boot(okFetch(calls));
    const w = dom.window;
    const d = w.document;
    w.eval('EmailService').saveConfig(emailJsConfig);
    await signUp(w, 'real.person@gmail.com');
    assert.match(d.getElementById('otp-instruction-text').textContent, /We emailed a 6-digit .* code to real\.person@gmail\.com/);
    assert.ok(!visible(d.getElementById('otp-demo-hint-box')), 'an e-mailed code must not also be shown on screen');
    assert.ok(!visible(d.getElementById('btn-otp-gateway-settings')));
    assert.strictEqual(calls.length, 1);
    assert.strictEqual(calls[0].template_params.to_email, 'real.person@gmail.com');
    const emailedCode = calls[0].template_params.verification_code;

    [...d.querySelectorAll('.otp-box')].forEach((b, i) => { b.value = emailedCode[i]; });
    fire(w, d.getElementById('otp-form'), 'submit');
    await sleep(200);
    assert.strictEqual(d.getElementById('auth-sub-signin').style.display, 'block');

    // "send a new code": on cooldown right after sending, then issues and e-mails a fresh code
    await signUp(w, 'third.person@gmail.com');
    const resend = d.getElementById('btn-resend-otp');
    assert.ok(resend.disabled, 'resend is on cooldown right after sending');
    resend.disabled = false;
    resend.click();
    await sleep(300);
    assert.strictEqual(calls.length, 3, 'sign-up and resend each called EmailJS');
    assert.deepStrictEqual(w.__errors, [], 'no script errors: ' + w.__errors.join(' | '));
    w.close();
    console.log('✓ Web UI: a really e-mailed code is hidden, verifies, and can be re-sent.');
  }

  // ---------------------------------------------------------------- failed: EmailJS refuses the message
  {
    const dom = await boot(async () => ({ ok: false, status: 422, text: async () => 'The recipients address is empty' }));
    const w = dom.window;
    const d = w.document;
    w.eval('EmailService').saveConfig(emailJsConfig);
    await signUp(w, 'real.person@gmail.com');
    const message = d.getElementById('otp-instruction-text').textContent;
    assert.match(message, /could NOT email/);
    assert.match(message, /To Email/);
    assert.ok(visible(d.getElementById('otp-demo-hint-box')), 'the code is shown so the user is not locked out');
    assert.match(d.getElementById('otp-hint-label').textContent, /Email failed/);

    // the settings dialog loads the saved values and its test button reports the provider's real answer
    d.getElementById('open-inbox-btn').click();
    d.getElementById('btn-open-gateway-settings-from-inbox').click();
    assert.strictEqual(d.getElementById('cfg-email-provider').value, 'emailjs');
    assert.strictEqual(d.getElementById('cfg-emailjs-service').value, 's');
    d.getElementById('btn-test-email-dispatch').click();
    await sleep(300);
    const result = d.getElementById('gateway-test-result');
    assert.match(result.textContent, /NOT sent: .*To Email/);
    assert.ok(result.classList.contains('alert-danger'));
    assert.deepStrictEqual(w.__errors, [], 'no script errors: ' + w.__errors.join(' | '));
    w.close();
    console.log('✓ Web UI: a refused email shows the real reason (and the test button does too).');
  }

  // ---------------------------------------------------------------- forgot password, live
  {
    const calls = [];
    const dom = await boot(okFetch(calls));
    const w = dom.window;
    const d = w.document;
    w.eval('EmailService').saveConfig(emailJsConfig);
    d.getElementById('forgot-email').value = 'teacher@apex.edu';
    fire(w, d.getElementById('forgot-form'), 'submit');
    await sleep(300);
    assert.match(d.getElementById('otp-instruction-text').textContent, /We emailed a 6-digit Password Reset code/);
    assert.strictEqual(calls.length, 1);
    assert.match(calls[0].template_params.subject, /reset/i);
    w.close();
    console.log('✓ Web UI: forgot-password sends a real reset email.');
  }

  console.log('\nWeb UI checks passed.');
})().catch((error) => {
  console.error('Web UI test FAILED:', error);
  process.exit(1);
});
