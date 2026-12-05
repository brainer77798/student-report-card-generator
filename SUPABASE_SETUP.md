# Setting up cloud accounts and e-mail links (Supabase + Resend)

Apex Grade Studio creates accounts in **Supabase Auth**. Supabase stores the accounts and the one-time links, and sends
the e-mails through **Resend** over SMTP. This guide takes you from an empty Supabase project to a working
"create account → e-mailed link → signed in" and "forgot password → e-mailed link → new password" flow. Menu names in the
Supabase dashboard change from time to time; if a label differs, search the dashboard for the field name given here.

What you will need: a Supabase account, a Resend account with a **verified domain** (the sender address must be on
it), and about 30 minutes.

> **Never** put the service-role key, an SMTP password or a Resend API key in `js/`, `index.html`, the repository or
> a screenshot. The apps only use the **project URL** and the **publishable key**.

---

## How the e-mails work

Nobody types a code. Each e-mail has one button that opens the app (the Streamlit app, once it is live) with a
one-time link in the address:

- **Sign-up:** "Welcome to Apex Grade Studio: confirm your sign-up". The button confirms the account and signs the
  person in.
- **Password reset:** "Reset your Apex Grade Studio password". The button opens the "Choose a new password" step.

Each link works once and expires after one hour. The address of the app in these links is the project's **Site URL**
(step 5), which the setup command takes from `APEX_SITE_URL`. The templates are in `supabase/templates/`; see
[SUPABASE_EMAIL_TEMPLATES.md](SUPABASE_EMAIL_TEMPLATES.md).

---

## Quick start: make the e-mails real (read this first)

Everything below the line "Manual steps" is done for you by one command. You only need to do three things once:
a Resend account, one settings file, and one command.

### What you need

1. **Node.js 20 or newer** (`node --version`).
2. **Your Supabase project** (already created: project ref `gpzwbeeadxxnuanbcvav`).
3. **Your Supabase database password** (chosen when the project was created; if you forgot it, reset it in the
   Supabase dashboard under *Project Settings → Database*). The setup asks for it when it creates the tables.
4. **A domain you own** (for example `apex.edu`). Resend only delivers e-mail to other people from a domain you have
   verified. Without that, e-mail reaches only the address of your Resend account.
5. **The address of the Streamlit app**, once it is live (for example `https://apex-grade-studio.streamlit.app`).
   Until then, use `http://localhost:3000` while testing the web app on your computer.

### Step 1: set up Resend (sends the confirmation and reset e-mails)

1. Create an account at https://resend.com.
2. **Domains → Add Domain**, enter your domain, and add the DNS records Resend shows at your domain's DNS host
   (the DNS panel where you bought the domain). Wait until Resend shows the domain as **Verified** (this can take
   a few minutes to a few hours).
3. **API Keys → Create API Key**, choose *Sending access*, and copy the key. It starts with `re_`. You see it once.

### Step 2: create the settings file

Create the file `supabase/.env` in this project folder. It is git-ignored, so it stays on your computer:

```
RESEND_API_KEY=re_paste_your_key_here
APEX_SENDER_EMAIL=no-reply@yourdomain.edu
APEX_SITE_URL=https://apex-grade-studio.streamlit.app
```

* `APEX_SENDER_EMAIL` must be an address on the domain you verified in Step 1.
* `APEX_SITE_URL` is the address the e-mail buttons open. Use the **Streamlit app's** address once it is live (the
  same address you give your users). While testing on your computer, use `http://localhost:3000`.
  It must start with `https://` (http is accepted only for localhost). The setup also sets it on the hosting
  provider (step 9).

### Step 3: run the one command

```bash
npm install
npm run setup:cloud
```

The command runs these steps in order and stops at the first one that fails:

| Step | What it does | What you may be asked |
|---|---|---|
| 1. Log in | Opens your browser to sign in to Supabase. | Approve the login in the browser. |
| 2. Link | Connects this folder to project `gpzwbeeadxxnuanbcvav`. | none |
| 3. Tables and rules | Creates the `schools`, `memberships`, `subjects`, `grades`, `topics`, `schedules` and `workspaces` tables, with the security rules. | Your database password. |
| 4. E-mail links | Turns on confirmation by e-mailed link, sets the links to expire after one hour, sends mail through Resend, and installs the two e-mails. The CLI shows you the changes first. | Confirm the changes. |
| 5. Account deletion | Deploys the `delete-account` function. | none |
| 6. Allowed address | Records `APEX_SITE_URL` as the Site URL and as the allowed website. | none |

Preview without changing anything: `npm run setup:cloud -- --dry-run`.

If a step fails, the message says which one and why. Fix that, then run `npm run setup:cloud` again. Every step can be
run again safely.

### Step 4: test it with your own inbox

1. Open the app (the Streamlit app once it is live; locally, `npm start` and http://localhost:3000).
2. Click **Create Account**, enter your name and **your own e-mail address**, and choose a password. The page says a
   confirmation link was sent.
3. Open your inbox. The e-mail *"Welcome to Apex Grade Studio: confirm your sign-up"* arrives within about a minute.
   Check the spam folder too. Click its button. The app opens signed in, and your workspace is saved in the cloud.
4. Test the reset: sign out, click **Forgot Password?**, enter the same address and press **Send Reset Link**. Open the
   e-mail *"Reset your Apex Grade Studio password"* and click its button. Choose a new password.

### If no e-mail arrives

| What you see | What it means | What to do |
|---|---|---|
| Nothing in the inbox or spam, after 5 minutes | Resend did not send it. | Resend dashboard → **Emails**: look for the message and its status. A "failed" status shows the reason. |
| Resend says the sender is not allowed | The sender address is not on a verified domain. | Use an address on the domain verified in Step 1, set `APEX_SENDER_EMAIL` in `supabase/.env`, run `npm run setup:cloud` again. |
| "Too many requests. Please wait …" | The 60-second wait between e-mails, or the hourly limit. | Wait, then request again. |
| "This link is invalid, has expired, or has already been used" | Links last one hour and work once. | Use **Send a new link** (or request a reset again); the previous link stops working. |
| The button opens the app but not signed in, and the page says the link expired | The link was opened after an hour, or a second time. | Request a new e-mail. |
| Supabase says "Error sending confirmation mail" | The SMTP settings were not accepted. | Run `npm run setup:cloud` again and read the message from step 4. |

Supabase keeps a log of every authentication request: **Supabase Dashboard → Authentication → Logs**.

### Keep your keys safe

* The setup never needs Supabase's **secret** key. Do not put it in any file.
* Please rotate (replace) the secret key that was pasted into a chat earlier: *Project Settings → API Keys*.
* `supabase/.env` holds the Resend key. It is git-ignored. Do not paste it into chats, screenshots or issues.

---

## Manual steps (what the command does, if you prefer the dashboard)

The sections below describe the same settings by hand. The one command above does all of this for you.

## 1. Create the Supabase project

1. Go to https://supabase.com, sign in and choose **New project**.
2. Pick a name, a region close to your users, and a strong **database password** (keep it in a password manager).
3. Wait until the project is ready.

## 2. Turn on e-mail and password sign-in

1. **Authentication → Sign In / Providers → Email**.
2. Make sure **Email** is enabled, with password sign-in allowed.
3. Keep **Confirm email** turned **on**. New accounts then prove they own their address by opening the e-mailed link.
   (The apps also work with it off: the new account is signed in straight away.)
4. In the same section, leave **OTP length = 6**. The e-mails carry a link, not a code, so no one types it; six is the
   minimum Supabase accepts.
5. Set **OTP expiration = 3600 seconds** (one hour). The e-mails say "one hour", so keep these two in step.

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

Every account gets its row when the account is created (an empty row, until the first change). The same script installs
a trigger on the accounts table for this, and creates the rows for accounts that already exist. The migration
`supabase/migrations/20261206000000_workspace_on_signup.sql` does the same thing if you apply migrations instead.

## 4. Put the public values in the web app

Open `js/supabase-config.js` and fill in the two values:

```js
window.APEX_SUPABASE_CONFIG = {
  url: 'https://abcdefghijklmnop.supabase.co',
  publishableKey: 'sb_publishable_xxxxxxxxxxxxxxxx'
};
```

These values are public by design (anyone who opens the page can see them). Access is protected by Supabase's
row rules and by its auth checks, not by hiding the key. If the app refuses the key with a "service-role" message,
you copied the wrong key.

Reload the app: the yellow "cloud accounts are not set up yet" banner should be gone. The Streamlit app reads the same
two values from its secrets (see [STREAMLIT_DEPLOY.md](STREAMLIT_DEPLOY.md)).

## 5. Set the Site URL and the redirect list

1. **Authentication → URL Configuration**.
2. **Site URL**: the address the e-mail buttons open. Use the **Streamlit app's** address once it is live (for example
   `https://apex-grade-studio.streamlit.app`), and `http://localhost:3000` while testing locally. It must be the same
   address as `APEX_SITE_URL`.
3. **Redirect URLs**: add every address the apps run at, including `http://localhost:3000` and the Streamlit address.
   The e-mail buttons open the Site URL directly, so they do not depend on this list.

## 6. Write the e-mail templates

1. **Authentication → Emails → Templates**.
2. Open **Reset password**. Set the subject to `Reset your Apex Grade Studio password` and paste the contents of
   `supabase/templates/recovery.html`. It must contain `{{ .TokenHash }}`.
3. Open **Confirm signup**. Set the subject to `Welcome to Apex Grade Studio: confirm your sign-up` and paste the
   contents of `supabase/templates/confirmation.html`. It must contain `{{ .TokenHash }}`.
4. Save both templates. [SUPABASE_EMAIL_TEMPLATES.md](SUPABASE_EMAIL_TEMPLATES.md) lists the exact links.

The apps never ask for a code: the button in the e-mail does the work.

## 7. Turn on custom SMTP with Resend

Supabase's built-in mail is for testing and is rate-limited. For real use, send through your own provider. Supabase
does not let you edit the e-mail templates until custom SMTP is on.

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
4. **Authentication → Rate Limits**: check the e-mail rate limits. The defaults protect you from e-mail spam; the apps
   also show a 60-second wait between requests.

## 8. Test the e-mails with a real inbox

Do this with a real inbox you own:

1. Create a test account in the app (**Create Account**). The page says a confirmation link was sent.
2. Open the e-mail *"Welcome to Apex Grade Studio: confirm your sign-up"* and click its button. The app opens signed in,
   with a blank workspace.
3. Sign out. Click **Forgot Password?**, enter the test address and press **Send Reset Link**. The message on screen is
   the same whatever address you type (that is deliberate).
4. Open the e-mail *"Reset your Apex Grade Studio password"* and click its button. The **Choose a new password** step
   opens.
5. Set a new password (8+ characters, a letter and a number). You are returned to sign-in. Sign in with the new password.
6. Click the same button a second time, or wait more than an hour and click it: the app says the link is invalid, has
   expired, or has already been used.
7. Check the result in **Resend → Emails** (delivered) and **Supabase → Authentication → Logs** if something failed.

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
supabase secrets set APP_ORIGIN=https://apex-grade-studio.streamlit.app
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
npm run test:db    # the database schema and its security rules (test_school_schema.js)
```

## 11. Deploy

Any static HTTPS host works (for example Netlify, Cloudflare Pages or your school's web server), as long as it serves
the files `index.html`, `css/`, and `js/` (including `js/vendor/`). Before publishing:

1. Set `js/supabase-config.js` to the production project's URL and publishable key.
2. Set the Site URL and Redirect URLs to the production address (step 5). The e-mail buttons open the Site URL.
3. Deploy the Edge Function and set `APP_ORIGIN` to the production address (step 9).
4. Check that the page loads without the yellow banner, then run one sign-up (with its e-mailed link), one reset and one
   sign-in.

## 12. No local or demo accounts

Earlier builds kept accounts in each browser and included demo logins. Those are removed: the apps have no local
account, no demo login and no sample data. Every account is a Supabase account, confirmed by the link sent to the
owner's inbox. Accounts from older browser-only builds were never uploaded and cannot be recovered by this app.

## 13. Where the data lives

Each account's workspace (students, marks, attendance, tasks and settings) is one row in the `workspaces` table
(step 3b), created with the account and readable and writable only by that account. The web app and the Streamlit edition both save there, so the
same account sees the same data on any browser. Deleting the account also deletes its row.

## 14. Security notes (read before going live)

- **Links** are one-time, expire after one hour, and are checked by Supabase. The app reads the token from the address
  and clears the address bar at once, so it is not left on screen or in the browser history.
- **Enumeration:** the reset and sign-up answers are the same whether or not an address has an account.
- **Remember this device:** when ticked, the session is kept in the browser's storage; when not, it lives in this tab only.
- **Passwords:** cloud passwords travel to Supabase over HTTPS and are stored there, never in the app or in
  the browser's storage (session only). There are no local accounts.
- **Roles** (Faculty, Student, Administrator) are self-declared labels that shape the screens. They are **not** an
  access-control boundary: the gradebook is in the browser, so anyone with the device can read it.
- **Rate limits** come from Supabase (send and sign-in limits) and from the 60-second wait between e-mails.
- **CAPTCHA** is not enabled. If sign-up is abused, enable CAPTCHA in Supabase's auth settings.
