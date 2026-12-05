# Deploying the Streamlit app (Streamlit Community Cloud)

The hosted app is the Streamlit edition. It signs people in through the same Supabase project as the web app, sends
their codes by e-mail through Supabase, and saves each account's workspace in Supabase. Nothing secret is needed on
Streamlit Cloud.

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
2. **The e-mail templates.** Both the *Confirm signup* and *Reset password* templates must contain `{{ .Token }}`, the
   six-digit code. The text is in `SUPABASE_EMAIL_TEMPLATES.md`. A link-only template means no code arrives.
3. **Email settings.** Email confirmation on, a six-digit code, one-hour expiry (see `SUPABASE_SETUP.md`).

Redirect addresses do not matter for the code flows the Streamlit app uses.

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
3. The six-digit code arrives by e-mail (check spam). Enter it. Your workspace opens blank.
4. Open **Class Gradebook**, add a student, and reload the page. Sign in again, and the student is still there.
5. **Forgot Password** with the same address: the code arrives, and you can set a new password.

## 5. Updating the hosted app

Streamlit Cloud redeploys automatically when `main` changes. Changes to the Supabase settings or the e-mail templates
take effect without a redeploy.

## 6. Limits to know about

* A browser refresh signs the person out, because the Streamlit edition does not keep a cookie. They sign in again.
* The Streamlit edition still stores each account's workspace as one row. The school, administrator and teacher model
  in `supabase/migrations/20261204000000_schools.sql` is not connected to the Streamlit screens yet.
* Locally this app was tested on Python 3.9 with Streamlit 1.50; Streamlit Cloud's newer Python version has not been
  tried from here.
