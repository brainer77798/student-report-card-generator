# Apex Grade Studio: Supabase e-mail templates

Apex Grade Studio sends two e-mails, and both carry a **link**, not a code. Nobody types a code into the app.

| E-mail | Dashboard template | Subject | Body file |
| --- | --- | --- | --- |
| Sign-up confirmation | **Confirm signup** | `Welcome to Apex Grade Studio: confirm your sign-up` | `supabase/templates/confirmation.html` |
| Password reset | **Reset password** | `Reset your Apex Grade Studio password` | `supabase/templates/recovery.html` |

The HTML is kept in the repository, so paste the file's contents into the template; do not retype it. Both files are
also set in `supabase/config.jsonc`, which `npm run setup:cloud` pushes to the project.

## The link

Each e-mail has one button, which opens the site with the link in the address:

- Sign-up: `{{ .SiteURL }}/?token_hash={{ .TokenHash }}&type=email`
- Reset: `{{ .SiteURL }}/?token_hash={{ .TokenHash }}&type=recovery`

- `{{ .SiteURL }}` is the **Site URL** of the project (Authentication → URL Configuration). Set it to the address of the
  Streamlit app once it is live, for example `https://your-app.streamlit.app`. The same value goes in `APP_ORIGIN`.
- The token is one-time. It works once, and it expires one hour after the e-mail was sent (the expiry is set in
  SUPABASE_SETUP.md, step 4).
- The app reads the link when the page opens, confirms the sign-up (or starts the reset), and clears the address bar.

The text says the link works once and expires one hour after it was sent. Keep that in step with the expiry setting.

## Checking the templates

- Both templates must contain `{{ .TokenHash }}` and `{{ .SiteURL }}`. A template without them sends a link that does
  nothing.
- The templates must not contain `{{ .Token }}` (the code). The app does not accept codes.
- Send yourself a test: create a test account, then open the e-mail from the **Confirm signup** template. The button
  must open the site with `?token_hash=` in the address, and the account must be signed in.
- Request a password reset for the same account and open the e-mail from the **Reset password** template. The button
  must open the "Choose a new password" step.
- Plain-text fallback: Supabase generates one from the HTML. Check that it still contains the link.
