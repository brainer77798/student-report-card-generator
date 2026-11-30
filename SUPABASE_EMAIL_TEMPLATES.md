# Apex Grade Studio: Supabase e-mail templates

Paste these into **Supabase Dashboard → Authentication → Emails → Templates**. Both templates show the
six-digit code with `{{ .Token }}`, so the user types the code into Apex Grade Studio. They contain **no
clickable recovery link as the primary step**.

The text says the code expires "one hour". That matches the setting in SUPABASE_SETUP.md (OTP expiration
3600 seconds). If you choose a different expiry, change the sentence in both templates to match.

---

## 1. Reset Password (password recovery)

**Subject heading:** `Your Apex Grade Studio Password Reset Code`

**Message body:** paste the HTML below into the template's body.

```html
<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <title>Your Apex Grade Studio Password Reset Code</title>
</head>
<body style="margin:0;padding:0;background:#f4f6fb;font-family:Arial,Helvetica,sans-serif;color:#1f2937;">
  <table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="background:#f4f6fb;padding:24px 0;">
    <tr>
      <td align="center">
        <table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="max-width:560px;background:#ffffff;border-radius:12px;border:1px solid #e5e7eb;">
          <tr>
            <td style="padding:28px 32px;">
              <div style="font-size:13px;font-weight:700;color:#4338ca;letter-spacing:0.06em;">APEX GRADE STUDIO</div>
              <h1 style="font-size:22px;line-height:1.3;margin:10px 0 8px;color:#111827;">Your password reset code</h1>
              <p style="font-size:15px;line-height:1.55;margin:0 0 18px;">
                We received a request to reset the password of your Apex Grade Studio account.
                Enter this code in the app to choose a new password:
              </p>
              <div style="font-size:32px;font-weight:700;letter-spacing:10px;text-align:center;background:#eef2ff;border:1px solid #c7d2fe;border-radius:10px;padding:18px 12px;color:#1e1b4b;font-family:'Courier New',Courier,monospace;">{{ .Token }}</div>
              <p style="font-size:14px;line-height:1.55;margin:18px 0 0;">
                The code can be used once and expires one hour after it was sent.
                <strong>Never share this code</strong>, not even with someone who says they work for Apex.
              </p>
              <p style="font-size:13px;line-height:1.55;margin:18px 0 0;color:#6b7280;">
                If you did not request a password reset, ignore this e-mail. Your password will not change.
              </p>
            </td>
          </tr>
        </table>
        <p style="font-size:12px;line-height:1.5;color:#9ca3af;margin:16px 0 0;">
          Apex Grade Studio · This is an automated message. Please do not reply.
        </p>
      </td>
    </tr>
  </table>
</body>
</html>
```

---

## 2. Confirm signup (new account verification)

Used when a new cloud account is created. Apex Grade Studio asks for this code on the screen that follows
"Create Account". Turn on **Confirm email** in the Email provider settings (see SUPABASE_SETUP.md).

**Subject heading:** `Your Apex Grade Studio verification code`

```html
<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <title>Your Apex Grade Studio verification code</title>
</head>
<body style="margin:0;padding:0;background:#f4f6fb;font-family:Arial,Helvetica,sans-serif;color:#1f2937;">
  <table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="background:#f4f6fb;padding:24px 0;">
    <tr>
      <td align="center">
        <table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="max-width:560px;background:#ffffff;border-radius:12px;border:1px solid #e5e7eb;">
          <tr>
            <td style="padding:28px 32px;">
              <div style="font-size:13px;font-weight:700;color:#4338ca;letter-spacing:0.06em;">APEX GRADE STUDIO</div>
              <h1 style="font-size:22px;line-height:1.3;margin:10px 0 8px;color:#111827;">Confirm your e-mail address</h1>
              <p style="font-size:15px;line-height:1.55;margin:0 0 18px;">
                Thank you for creating an Apex Grade Studio account. Enter this code in the app to confirm
                your e-mail address and finish creating your account:
              </p>
              <div style="font-size:32px;font-weight:700;letter-spacing:10px;text-align:center;background:#eef2ff;border:1px solid #c7d2fe;border-radius:10px;padding:18px 12px;color:#1e1b4b;font-family:'Courier New',Courier,monospace;">{{ .Token }}</div>
              <p style="font-size:14px;line-height:1.55;margin:18px 0 0;">
                The code can be used once and expires one hour after it was sent. Never share it with anyone.
              </p>
              <p style="font-size:13px;line-height:1.55;margin:18px 0 0;color:#6b7280;">
                If you did not create an account, ignore this e-mail and no account will be activated.
              </p>
            </td>
          </tr>
        </table>
        <p style="font-size:12px;line-height:1.5;color:#9ca3af;margin:16px 0 0;">
          Apex Grade Studio · This is an automated message. Please do not reply.
        </p>
      </td>
    </tr>
  </table>
</body>
</html>
```

---

## Checking the templates

- Both templates must contain `{{ .Token }}`. Without it the e-mail has no code and the app cannot finish.
- Send yourself a test: request a password reset for a test account and open the e-mail.
- Plain-text fallback: Supabase generates one from the HTML. Check that it still shows the code.
