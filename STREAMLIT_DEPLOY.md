# Deploying the Streamlit app (Streamlit Community Cloud)

The hosted app is the Streamlit edition. It signs people in through the same Supabase project as the web app, sends
their confirmation and reset **links** by e-mail through Supabase, and saves each account's workspace in Supabase.
Nothing secret is needed on Streamlit Cloud.

## 1. The app settings to enter

On https://share.streamlit.io choose **Create app → Deploy a public app from GitHub**, then enter:

| Field | Value |
|---|---|
| Repository | `brainer77798/student-report-card-generator` |
| Branch | `main` |
| Main file path | `streamlit_app.py` |
| Python version (Advanced settings) | `3.12` (the newest version Streamlit offers is also fine) |
| Secrets | leave empty (see section 3) |

Streamlit installs `requirements.txt` by itself. It lists `streamlit`, `pandas`, `plotly` and `requests`, with upper
limits so that a future major release cannot change the app unannounced.

## 2. Supabase must be ready first

The hosted app uses the Supabase project `gpzwbeeadxxnuanbcvav`. Before the first sign-up, that project needs:

1. **The tables.** Run `supabase/schema.sql` once in the SQL Editor, or run `npm run setup:cloud` from a computer with
   Node.js. The app shows "The workspaces table is not set up yet" until this is done.
2. **The Site URL is the Streamlit address.** The buttons in the e-mails open the project's Site URL, so set it to the
   address of this app once Streamlit gives it to you (for example `https://apex-grade-studio.streamlit.app`):
   **Authentication → URL Configuration → Site URL** (SUPABASE_SETUP.md, step 5). Run `npm run setup:cloud` with
   `APEX_SITE_URL` set to the same address, or change both by hand.
3. **The e-mail templates.** The *Confirm signup* and *Reset password* templates must contain `{{ .TokenHash }}` in
   their links. The HTML is `supabase/templates/confirmation.html` and `supabase/templates/recovery.html`; see
   `SUPABASE_EMAIL_TEMPLATES.md`. A template without the link does nothing when clicked.
4. **Email settings.** Email confirmation on, one-hour expiry, and custom SMTP through Resend (see `SUPABASE_SETUP.md`).

The e-mail links open the Site URL, so the Redirect URLs list does not change what the Streamlit app does.

## 3. Secrets (optional)

Nothing is required. The project URL and the **publishable** key are public and built into the app. To point the app
at another Supabase project, add these top-level keys in **Settings → Secrets** on Streamlit Cloud:

```toml
APEX_SUPABASE_URL = "https://your-project.supabase.co"
APEX_SUPABASE_PUBLISHABLE_KEY = "sb_publishable_..."
```

Never add a secret or service-role key here. The app refuses one, and the account-deletion function runs on Supabase's
servers instead.

## 4. After it is deployed: a short test

1. Open the app's address. The sign-in screen has no demo login and no demo text.
2. **Create Account** with your own e-mail address and a password of 8 or more characters with a letter and a number.
   The page says a confirmation link was sent.
3. Open the e-mail *"Welcome to Apex Grade Studio: confirm your sign-up"* (check spam) and click its button. The app
   opens signed in, and your workspace opens blank.
4. Open **Class Gradebook**, add a student, and reload the page. Sign in again, and the student is still there.
5. **Forgot Password** with the same address, then open the e-mail *"Reset your Apex Grade Studio password"* and click
   its button. Choose a new password, then sign in with it.

## 5. Updating the hosted app

Streamlit Cloud redeploys automatically when `main` changes. Changes to the Supabase settings or the e-mail templates
take effect without a redeploy.

## 6. Limits to know about

* A browser refresh signs the person out, because the Streamlit edition does not keep a cookie. They sign in again.
* The Streamlit edition still stores each account's workspace as one row. The school, administrator and teacher model
  in `supabase/migrations/20261204000000_schools.sql` is not connected to the Streamlit screens yet.
* Locally this app was tested on Python 3.9 with Streamlit 1.50; Streamlit Cloud's newer Python version has not been
  tried from here.
