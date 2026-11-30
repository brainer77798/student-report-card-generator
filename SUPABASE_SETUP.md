# Setting up cloud accounts and e-mail verification (Supabase + Resend)

Apex Grade Studio's web app creates accounts in **Supabase Auth**. Supabase stores the accounts and the one-time
codes, and sends the e-mails through **Resend** over SMTP. This guide takes you from an empty Supabase project to a
working "forgot password → e-mailed code → new password" flow. Menu names in the Supabase dashboard change from time
to time; if a label differs, search the dashboard for the field name given here.

What you will need: a Supabase account, a Resend account with a **verified domain** (the sender address must be on
it), and about 30 minutes.

> **Never** put the service-role key, an SMTP password or a Resend API key in `js/`, `index.html`, the repository or
> a screenshot. The web app only uses the **project URL** and the **publishable key**.

---

## 1. Create the Supabase project

1. Go to https://supabase.com, sign in and choose **New project**.
2. Pick a name, a region close to your users, and a strong **database password** (keep it in a password manager).
3. Wait until the project is ready.

## 2. Turn on e-mail and password sign-in

1. **Authentication → Sign In / Providers → Email**.
2. Make sure **Email** is enabled, with password sign-in allowed.
3. Keep **Confirm email** turned **on**. New accounts then prove they own their address with the code.
   (The app also works with it off: the new account is signed in straight away.)
4. In the same section set **OTP length = 6** (the app expects 6 digits; change `otpLength` in
   `js/supabase-config.js` if you choose another length).
5. Set **OTP expiration = 3600 seconds** (one hour). The e-mail templates say "one hour", so keep these two in step.

## 3. Copy the project URL and the publishable key

1. **Project Settings → Data API**: copy the **Project URL**, for example
   `https://abcdefghijklmnop.supabase.co`.
2. **Project Settings → API Keys**: copy the **publishable key** (it starts with `sb_publishable_`). On older
   projects, use the **anon** key instead (a long string starting with `eyJ`).
3. Do **not** copy the **service_role** / secret key here. It belongs only in the Edge Function (step 9).

## 3b. Create the table that holds each account's workspace

The Streamlit edition saves each account's workspace (students, marks and tasks) into one table, `workspaces`. Row-level
security lets each account read and change only its own row. (The web app keeps its gradebook in the browser and does not
use this table.)

1. **Supabase Dashboard → SQL Editor → New query**.
2. Paste the whole of `supabase/schema.sql` and press **Run**. It is safe to run again.

The Streamlit edition shows a clear message until this has been done.

## 4. Put the public values in the web app

Open `js/supabase-config.js` and fill in the two values:

```js
window.APEX_SUPABASE_CONFIG = {
  url: 'https://abcdefghijklmnop.supabase.co',
  publishableKey: 'sb_publishable_xxxxxxxxxxxxxxxx',
  otpLength: 6
};
```

These values are public by design (anyone who opens the page can see them). Access is protected by Supabase's
row rules and by its auth checks, not by hiding the key. If the app refuses the key with a "service-role" message,
you copied the wrong key.

Reload the app: the yellow "cloud accounts are not set up yet" banner should be gone.

## 5. Set the Site URL and the redirect list

1. **Authentication → URL Configuration**.
2. **Site URL**: the address people open the app at. For local work `http://localhost:3000`; in production your
   HTTPS address (for example `https://grades.apex.edu`).
3. **Redirect URLs**: add every address the app runs at, including `http://localhost:3000` and your production address.
   The app's e-mail codes do not need a redirect, but Supabase uses this list for any link it sends.

## 6. Write the e-mail templates

1. **Authentication → Emails → Templates**.
2. Open **Reset password**. Set the subject to `Your Apex Grade Studio Password Reset Code` and paste the HTML from
   [SUPABASE_EMAIL_TEMPLATES.md](SUPABASE_EMAIL_TEMPLATES.md), section 1. It must contain `{{ .Token }}`.
3. Open **Confirm signup**. Set the subject to `Your Apex Grade Studio verification code` and paste section 2.
4. Save both templates.

The app never shows a code on screen for a cloud account. Codes arrive only in the inbox, as the templates say.

## 7. Turn on custom SMTP with Resend

Supabase's built-in mail is for testing and is rate-limited. For real use, send through your own provider.

**In Resend**

1. https://resend.com → **Domains** → add your domain (for example `apex.edu`) and add the DNS records it shows.
   Wait until the domain says **Verified**.
2. **API Keys** → **Create API Key**. Give it *Sending access* only. Copy the key (it starts with `re_`).

**In Supabase**

1. **Authentication → Emails → SMTP Settings** → turn on **Enable Custom SMTP**.
2. Fill in:

| Field | Value |
|---|---|
| Sender email | an address on your verified domain, for example `no-reply@apex.edu` |
| Sender name | `Apex Grade Studio` |
| Host | `smtp.resend.com` |
| Port | `465` (SSL) or `587` (STARTTLS) |
| Username | `resend` |
| Password | the Resend API key (`re_…`) from above |

3. Save. Supabase then sends every account e-mail through Resend.
4. **Authentication → Rate Limits**: check the e-mail rate limits. The defaults protect you from code spam; the app
   also shows a 60-second wait between codes.

## 8. Test the recovery e-mail

Do this with a real inbox you own:

1. Create a test account in the app (**Create Account**). Enter the code from the **Confirm signup** e-mail.
2. Sign out. Click **Forgot Password?**, enter the test address and press **Send Verification Code**.
   The message on screen is the same whatever address you type (that is deliberate).
3. Open the e-mail. It must show the **Password Reset** subject and a six-digit code. Check spam if it is missing.
4. Type the code. A wrong code shows "invalid or has expired". The right code opens **Choose a new password**.
5. Set a new password (8+ characters, a letter and a number). You are returned to sign-in. Sign in with the new password.
6. Check the result in **Resend → Emails** (delivered) and **Supabase → Authentication → Logs** if something failed.

If the e-mail never arrives: confirm the domain is verified in Resend, the sender matches it, and the SMTP settings
match the table above. Use **Authentication → Logs** to see the reason Supabase reported.

## 9. Deploy the account-deletion function

"Delete account" removes the Supabase account itself. That needs the service-role key, so it runs as a **Supabase Edge
Function** on the server, never in the browser. The function checks who is calling from their own login token.

```bash
npm install -g supabase            # or: npx supabase ...
supabase login
supabase link --project-ref abcdefghijklmnop
supabase functions deploy delete-account
supabase secrets set APP_ORIGIN=https://grades.apex.edu
```

`APP_ORIGIN` restricts which web address may call the function. Use the same address as your Site URL. The
service-role key is provided to the function automatically by Supabase; you do not copy it anywhere.

Until this function is deployed, the **Delete Account** button reports that deletion is not set up yet, and it
deletes nothing.

## 10. Run the app

```bash
npm install
npm start          # serves http://localhost:3000 (only the app files; the Streamlit code is never served)
```

Open `http://localhost:3000`, create an account and try the flows above.

Run the automated tests (they never send e-mail and never call Supabase):

```bash
npm test           # grading engine, cloud-account logic with a fake Supabase, CLI
npm run test:ui    # the real index.html in a DOM, with the same fake Supabase
npm run test:app   # Streamlit edition and backend (needs requirements.txt)
```

## 11. Deploy

Any static HTTPS host works (for example Netlify, Cloudflare Pages or your school's web server), as long as it serves
the files `index.html`, `css/`, and `js/` (including `js/vendor/`). Before publishing:

1. Set `js/supabase-config.js` to the production project's URL and publishable key.
2. Set the Site URL and Redirect URLs to the production address (step 5).
3. Deploy the Edge Function and set `APP_ORIGIN` to the production address (step 9).
4. Check that the page loads without the yellow banner, then run one sign-up, one reset and one sign-in.

## 12. No local or demo accounts

Earlier builds kept accounts in each browser and included demo logins. Those are removed: the app has no local
account, no demo login and no sample data. Every account is a Supabase account, created with a six-digit code sent to
the owner's inbox. Accounts from older browser-only builds were never uploaded and cannot be recovered by this app.

## 13. Where the data lives

Each account's workspace (students, marks, attendance, tasks and settings) is one row in the `workspaces` table
(step 3b), readable and writable only by that account. The web app and the Streamlit edition both save there, so the
same account sees the same data on any browser. Deleting the account also deletes its row.

## 14. Security notes (read before going live)

- **Codes** are one-time, expire, and are checked by Supabase. The app never stores a code and never shows one for a
  cloud account.
- **Enumeration:** the reset and sign-up answers are the same whether or not an address has an account.
- **Remember this device:** when ticked, the session is kept in the browser's storage; when not, it lives in this tab only.
- **Passwords:** cloud passwords travel to Supabase over HTTPS and are stored there, never in the app or in
  the browser's storage (session only). There are no local accounts.
- **Roles** (Faculty, Student, Administrator) are self-declared labels that shape the screens. They are **not** an
  access-control boundary: the gradebook is in the browser, so anyone with the device can read it.
- **Rate limits** come from Supabase (send and sign-in limits) and from the 60-second wait between codes.
- **CAPTCHA** is not enabled. If sign-up is abused, enable CAPTCHA in Supabase's auth settings.
