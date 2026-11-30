/**
 * Student Grade & Report Card Generator
 * Official Third-Party Email Service Gateway (emailService.js)
 * 
 * Provides:
 * - Real e-mail dispatch through the EmailJS REST API (the only provider a browser can call directly:
 *   Resend, SendGrid etc. do not send CORS headers, so they only work from a server, e.g. the Streamlit edition)
 * - Demo mode (no provider configured): NOTHING is e-mailed; the code is shown on screen and logged in the
 *   in-app Delivery Center. Every send reports honestly whether it was really delivered.
 * - Rich, responsive HTML email templating with security verification badges
 * - In-app Live Email Delivery Center / Inbox Viewer
 * - Configurable third-party API credentials stored securely in LocalStorage
 */

const EmailService = (() => {
  // True only in a real browser page: touching the bare `localStorage` global in Node 25+ prints an ExperimentalWarning
  const hasWebStorage = (name) => { try { return typeof window !== 'undefined' && !!window[name]; } catch (e) { return false; } };
  const STORAGE_CONFIG_KEY = 'gradeapp_email_gateway_config_v2';
  const STORAGE_INBOX_KEY = 'gradeapp_sent_emails_v2';

  // Default Email Service Configuration
  const DEFAULT_CONFIG = {
    provider: 'managed', // 'emailjs' (real e-mail) or 'managed' (demo: nothing is e-mailed)
    emailjs: {
      serviceId: '',
      templateId: '',
      publicKey: ''
    },
    senderName: 'Apex International Academy Security',
    senderEmail: 'security@apex.edu'
  };

  /**
   * Safe storage access across browser and Node.js
   */
  const memoryStore = {};
  const storage = {
    getItem: (key) => {
      if (hasWebStorage('localStorage')) {
        try { return window.localStorage.getItem(key); } catch (e) {}
      }
      return memoryStore[key] || null;
    },
    setItem: (key, val) => {
      if (hasWebStorage('localStorage')) {
        try { window.localStorage.setItem(key, val); return; } catch (e) {}
      }
      memoryStore[key] = String(val);
    }
  };

  function getConfig() {
    try {
      const saved = storage.getItem(STORAGE_CONFIG_KEY);
      if (saved) {
        const merged = { ...DEFAULT_CONFIG, ...JSON.parse(saved) };
        // Older builds offered Resend, which browsers can never reach (no CORS); fall back to demo mode.
        if (merged.provider !== 'emailjs') merged.provider = 'managed';
        return merged;
      }
    } catch (e) {}
    return { ...DEFAULT_CONFIG };
  }

  function saveConfig(newConfig) {
    try {
      const merged = { ...getConfig(), ...newConfig };
      storage.setItem(STORAGE_CONFIG_KEY, JSON.stringify(merged));
      return merged;
    } catch (e) {
      console.error('Failed to save email config:', e);
      return null;
    }
  }

  function getInbox() {
    try {
      const saved = storage.getItem(STORAGE_INBOX_KEY);
      if (saved) {
        const parsed = JSON.parse(saved);
        if (Array.isArray(parsed)) return parsed;
      }
    } catch (e) {}
    return [];
  }

  function recordSentEmail(emailRecord) {
    try {
      const inbox = getInbox();
      inbox.unshift(emailRecord);
      // Keep latest 25 emails
      if (inbox.length > 25) inbox.pop();
      storage.setItem(STORAGE_INBOX_KEY, JSON.stringify(inbox));

      // Dispatch browser custom event for UI reaction
      if (typeof window !== 'undefined' && typeof window.dispatchEvent === 'function') {
        window.dispatchEvent(new CustomEvent('gradeapp:email-dispatched', { detail: emailRecord }));
      }
    } catch (e) {}
  }

  function escapeHtml(value) {
    if (value === null || value === undefined) return '';
    const map = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#039;' };
    return String(value).replace(/[&<>"']/g, ch => map[ch]);
  }

  function templateCopy(purpose, safeEmail) {
    if (purpose === 'email_verification') {
      return {
        title: 'Verify your email address',
        intro: `Thanks for creating an account (<strong>${safeEmail}</strong>) in the Apex Grade Studio portal. Use the code below to verify that this email address is yours.`,
        instruction: 'Enter these 6 digits on the verification screen to activate your account.'
      };
    }
    if (purpose === 'test') {
      return {
        title: 'Test message',
        intro: `This is a test message sent to <strong>${safeEmail}</strong> from the Apex Grade Studio email gateway settings. If you can read this, real email delivery works.`,
        instruction: 'No action is needed. This code does not unlock anything.'
      };
    }
    return {
      title: 'Password Reset Verification Code',
      intro: `We received an official request to reset the password associated with your account (<strong>${safeEmail}</strong>) in the Apex Grade Studio portal.`,
      instruction: 'Please enter these 6 digits on the password reset verification screen to verify your identity and set up your new credentials.'
    };
  }

  /**
   * Generates the HTML e-mail (verification, password reset or test)
   */
  function generatePasswordResetEmailHTML({ recipientName, recipientEmail, verificationCode, expiryMinutes = 10, institution = 'Apex International Academy', purpose = 'password_reset' }) {
    const copy = templateCopy(purpose, escapeHtml(recipientEmail));
    const formattedCode = escapeHtml(String(verificationCode).split('').join(' '));
    const safeInstitution = escapeHtml(institution);
    const safeName = escapeHtml(recipientName || 'Candidate');
    const safeEmail = escapeHtml(recipientEmail);
    return `
<!DOCTYPE html>
<html>
<head>
  <meta charset="utf-8">
  <title>${copy.title}</title>
  <style>
    body { font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, Helvetica, Arial, sans-serif; background-color: #f8fafc; color: #0f172a; margin: 0; padding: 20px; line-height: 1.6; }
    .email-wrapper { max-width: 560px; margin: 0 auto; background: #ffffff; border: 1px solid #e2e8f0; border-radius: 12px; overflow: hidden; box-shadow: 0 4px 6px -1px rgba(0,0,0,0.05); }
    .email-header { background: linear-gradient(135deg, #4f46e5 0%, #7c3aed 100%); padding: 28px 24px; text-align: center; color: #ffffff; }
    .email-emblem { font-size: 32px; margin-bottom: 6px; }
    .email-institution { font-size: 18px; font-weight: 800; letter-spacing: 0.05em; text-transform: uppercase; margin: 0; }
    .email-body { padding: 32px 28px; }
    .greeting { font-size: 17px; font-weight: 700; color: #0f172a; margin-bottom: 12px; }
    .intro-text { font-size: 14px; color: #475569; margin-bottom: 24px; }
    .code-box { background: #eef2ff; border: 2px dashed #6366f1; border-radius: 10px; padding: 18px; text-align: center; margin: 24px 0; }
    .code-label { font-size: 11px; text-transform: uppercase; letter-spacing: 0.1em; color: #4338ca; font-weight: 800; margin-bottom: 6px; }
    .code-value { font-family: 'Courier New', Courier, monospace; font-size: 34px; font-weight: 800; color: #312e81; letter-spacing: 0.15em; }
    .expiry-note { font-size: 12px; color: #64748b; margin-top: 6px; }
    .warning-box { background: #fffbeb; border-left: 4px solid #f59e0b; padding: 12px 16px; border-radius: 4px; font-size: 12px; color: #92400e; margin: 20px 0; }
    .email-footer { background: #f8fafc; border-top: 1px solid #e2e8f0; padding: 20px 24px; text-align: center; font-size: 11px; color: #94a3b8; }
  </style>
</head>
<body>
  <div class="email-wrapper">
    <div class="email-header">
      <div class="email-emblem">🏛️</div>
      <h1 class="email-institution">${safeInstitution}</h1>
      <div style="font-size: 12px; opacity: 0.85; margin-top: 4px;">Official Security & Authentication Services</div>
    </div>
    <div class="email-body">
      <div class="greeting">Hello ${safeName},</div>
      <p class="intro-text">
        ${copy.intro}
      </p>

      <div class="code-box">
        <div class="code-label">Your Security Verification Code</div>
        <div class="code-value">${formattedCode}</div>
        <div class="expiry-note">⏳ Valid for the next ${expiryMinutes} minutes</div>
      </div>

      <p class="intro-text">
        ${copy.instruction}
      </p>

      <div class="warning-box">
        <strong>⚠️ Security Notice:</strong> Never share this code with anyone. Apex Academy staff will never ask for your verification code. If you did not make this request, you can safely ignore this email.
      </div>
    </div>
    <div class="email-footer">
      <div>Apex International Academy • Central Authentication Authority</div>
      <div style="margin-top: 4px;">Message ID: MSG-${Date.now()}-${Math.random().toString(36).substring(2, 7).toUpperCase()}</div>
      <div>Sent securely via Third-Party Academic Delivery Gateway</div>
    </div>
  </div>
</body>
</html>
    `.trim();
  }

  const EMAILJS_ENDPOINT = 'https://api.emailjs.com/api/v1.0/email/send';

  /**
   * True when a real provider is fully configured (otherwise e-mails are NOT sent).
   */
  function isLiveConfigured(config = getConfig()) {
    const c = config.emailjs || {};
    return config.provider === 'emailjs' && !!(c.serviceId && c.templateId && c.publicKey);
  }

  /**
   * Turns EmailJS' terse HTTP errors into something a person can act on.
   */
  function explainEmailJSFailure(status, body) {
    const raw = String(body || '').trim();
    const lower = raw.toLowerCase();
    if (lower.includes('recipients address is empty') || (status === 422 && lower.includes('recipient'))) {
      return 'The EmailJS template has no recipient. Open the template in EmailJS and set its "To Email" field to {{to_email}}.';
    }
    if (status === 400 && lower.includes('public key')) {
      return 'EmailJS rejected the Public Key. Copy it again from EmailJS > Account > General.';
    }
    if (status === 400 && (lower.includes('service') || lower.includes('template') || lower.includes('not found'))) {
      return 'EmailJS could not find that Service ID or Template ID. Check both IDs against your EmailJS dashboard.';
    }
    if (status === 412 || lower.includes('gmail_api') || lower.includes('invalid grant') || lower.includes('insufficient authentication')) {
      return 'EmailJS cannot use the connected email account (its login expired or was revoked). Reconnect it in EmailJS > Email Services.';
    }
    if (status === 403) {
      return 'EmailJS refused the request (403). Check EmailJS > Account > Security: the site origin must be allowed and API access enabled.';
    }
    if (status === 429) return 'EmailJS rate limit reached. Wait a minute and try again.';
    return `EmailJS error ${status}${raw ? ': ' + raw : ''}`;
  }

  /**
   * Dispatch via the EmailJS REST API. Resolves only if EmailJS accepted the message; otherwise throws an
   * Error whose message explains what to fix. Many aliases are sent so an existing template that uses
   * {{email}}, {{passcode}}, {{name}}, {{message}} ... works without editing.
   */
  async function dispatchEmailJS(config, record) {
    const c = config.emailjs || {};
    if (!c.serviceId || !c.templateId || !c.publicKey) {
      throw new Error('EmailJS is selected but the Service ID, Template ID or Public Key is missing. Complete them in Gateway settings.');
    }
    if (typeof fetch === 'undefined') {
      throw new Error('This environment cannot make network requests (no fetch).');
    }
    const minutes = record.expiryMinutes;
    const params = {
      to_email: record.to,
      email: record.to,
      to: record.to,
      user_email: record.to,
      recipient: record.to,
      to_name: record.toName,
      name: record.toName,
      user_name: record.toName,
      verification_code: record.code,
      code: record.code,
      passcode: record.code,
      otp: record.code,
      expiry_minutes: minutes,
      time: `${minutes} minutes`,
      subject: record.subject,
      message: `Your Apex Grade Studio verification code is ${record.code}. It expires in ${minutes} minutes. Never share this code.`,
      purpose: record.type,
      institution: record.institution,
      app_name: 'Apex Grade Studio',
      html: record.html
    };

    let response;
    try {
      response = await fetch(EMAILJS_ENDPOINT, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ service_id: c.serviceId, template_id: c.templateId, user_id: c.publicKey, template_params: params })
      });
    } catch (networkError) {
      throw new Error('Could not reach EmailJS (offline, or blocked by a browser extension / firewall).');
    }
    if (!response.ok) {
      let body = '';
      try { body = await response.text(); } catch (e) {}
      throw new Error(explainEmailJSFailure(response.status, body));
    }
    return 'Accepted by EmailJS';
  }

  /**
   * Sends a 6-digit code ('email_verification', 'password_reset' or 'test').
   *
   * The result is honest about what happened:
   *   mode 'live'   - a real provider accepted the e-mail          (delivered: true)
   *   mode 'demo'   - no provider configured, NOTHING was e-mailed  (delivered: false)
   *   mode 'failed' - a provider is configured but refused/failed   (delivered: false, error explains why)
   * Every attempt is logged in the in-app Delivery Center; the code itself is only kept there when it was
   * not delivered by a real e-mail (a delivered code must come from the recipient's inbox).
   */
  async function sendVerificationEmail({ purpose = 'email_verification', recipientEmail, recipientName, verificationCode, expiryMinutes = 10, institution = 'Apex International Academy' }) {
    const config = getConfig();
    const cleanEmail = (recipientEmail || '').trim().toLowerCase();
    const html = generatePasswordResetEmailHTML({
      recipientName: recipientName || 'User',
      recipientEmail: cleanEmail,
      verificationCode,
      expiryMinutes,
      institution,
      purpose
    });
    const subject = purpose === 'password_reset'
      ? `Apex Security: Password Reset Verification Code [${verificationCode}]`
      : purpose === 'test'
        ? `Apex Grade Studio: test email [${verificationCode}]`
        : `Apex Grade Studio: verify your email, code ${verificationCode}`;

    const record = {
      id: 'msg_' + Date.now() + '_' + Math.random().toString(36).substring(2, 6),
      type: purpose,
      to: cleanEmail,
      toName: recipientName || 'Candidate',
      from: `${config.senderName} <${config.senderEmail}>`,
      subject,
      code: verificationCode,
      html,
      institution,
      expiryMinutes,
      dispatchedAt: new Date().toISOString(),
      expiresAt: new Date(Date.now() + (expiryMinutes * 60 * 1000)).toISOString(),
      provider: 'managed'
    };

    let mode = 'demo';
    let error = null;
    let details = 'Demo mode: no email provider is configured, so nothing was e-mailed.';

    if (config.provider === 'emailjs') {
      record.provider = 'emailjs';
      try {
        details = await dispatchEmailJS(config, record);
        mode = 'live';
      } catch (err) {
        mode = 'failed';
        error = err.message;
        details = 'Delivery failed: ' + err.message;
      }
    }

    record.status = mode === 'live' ? 'delivered' : mode === 'failed' ? 'failed' : 'demo';
    record.deliveryInfo = details;
    if (mode === 'live') {
      // Delivered for real: do not keep a copy of the code or body in the browser.
      record.code = '';
      record.html = '<p style="font-family:sans-serif;padding:16px;">Delivered through EmailJS. The code and message body are intentionally not stored here; read them in the recipient\'s inbox.</p>';
    }
    recordSentEmail(record);

    return {
      success: mode !== 'failed',
      delivered: mode === 'live',
      mode,
      error,
      details,
      messageId: record.id,
      code: verificationCode,
      provider: record.provider,
      dispatchedAt: record.dispatchedAt,
      email: cleanEmail,
      emailRecord: record
    };
  }

  /**
   * Backwards-compatible wrapper used by the password-reset flow.
   */
  function sendPasswordResetVerificationEmail(options) {
    return sendVerificationEmail({ ...options, purpose: 'password_reset' });
  }

  return {
    getConfig,
    saveConfig,
    getInbox,
    generatePasswordResetEmailHTML,
    isLiveConfigured,
    sendVerificationEmail,
    sendPasswordResetVerificationEmail
  };
})();

if (typeof module !== 'undefined' && module.exports) {
  module.exports = EmailService;
}
