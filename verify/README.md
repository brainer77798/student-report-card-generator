# Email verification

Checks whether an email address is well formed, whether its domain can receive mail, and (optionally) whether the mailbox
exists. It is separate from the sign-up code: the six-digit code is sent by Supabase (see `SUPABASE_SETUP.md`). This tool
answers a different question: *is this address worth sending to?*

Nothing here sends mail to the address. The optional SMTP check opens a session with the domain's mail server, asks
whether it would accept a recipient, and disconnects.

## What it checks, in order

Each step stops early when the answer is already clear, so no network is used for addresses that fail on syntax.

| # | Step | Network | Outcome when it decides |
|---|---|---|---|
| 1 | Syntax and normalization (trim, lowercase, RFC 5321/5322 forms) | no | `invalid` / `syntax_invalid` |
| 2 | Disposable domain (domain or a parent is on the list) | no | `risky` / `disposable_domain` |
| 2 | Role address (`info@`, `support@` ...) | no | flagged only; never `invalid` |
| 3 | DNS: MX records (lowest priority first); A/AAAA only when there is no MX | yes | `invalid` / `domain_not_found`, `mx_missing`, `null_mx` |
| 4 | Mail provider from MX names (Google, Microsoft 365, Yahoo, Zoho, Proofpoint) | from step 3 | none |
| 5 | SMTP `RCPT TO` probe and a random-address catch-all probe (**off by default**) | yes | `valid` / `mailbox_exists`, `invalid` / `mailbox_not_found`, `risky` / `catch_all`, `unknown` |
| 6 | Paid provider (ZeroBounce, MillionVerifier or Emailable), only when the answer is `unknown` or catch-all and a key is set | yes (the address is sent to that company) | the provider's answer, reason `provider_fallback` |

Result for each address:

```json
{
  "email": "jaisiv.2022@gmail.com",
  "status": "unknown",
  "sub_status": "smtp_disabled",
  "reason": "smtp_disabled",
  "score": 75,
  "checks": { "syntax": true, "dns": "ok", "mx": ["gmail-smtp-in.l.google.com"], "disposable": false, "role": false,
              "catch_all": "unknown", "smtp": "disabled", "provider": "google_workspace" },
  "provider": null,
  "checked_at": "2026-12-05T02:48:36.314Z",
  "from_cache": false
}
```

`status` is one of `valid`, `invalid`, `risky`, `unknown`. `score` (0 to 100) is a confidence estimate: syntax 20, a
working mail server 30, not disposable 15, a confirmed mailbox 35 (a catch-all domain gives 15). Without the SMTP probe
the highest score is 75, because the mailbox itself was not checked.

## Setup

```bash
npm install            # the tools use only Node's built-in modules
cp verify/.env.example verify/.env    # then edit it; the file is git-ignored
```

Requires Node.js 20 or newer.

## Settings (`verify/.env`, or the environment; the environment wins)

| Variable | Default | Meaning |
|---|---|---|
| `VERIFY_SMTP_ENABLED` | `false` | Run the mailbox probe. Leave off unless you have checked that your network allows port 25. |
| `VERIFY_SMTP_FROM` | empty | The sender address used in the probe. Use an address you control. |
| `VERIFY_SMTP_TIMEOUT_MS` | `10000` | Timeout for each step of an SMTP session. |
| `VERIFY_DNS_TIMEOUT_MS` | `5000` | Timeout for each DNS lookup. |
| `VERIFY_CACHE_TTL_HOURS` | `168` | How long a settled result is reused (7 days). |
| `VERIFY_CACHE_FILE` | `verify/data/cache.json` | The cache file (git-ignored: it contains addresses). |
| `VERIFY_FALLBACK_PROVIDER` | `none` | `none`, `zerobounce`, `millionverifier` or `emailable`. |
| `VERIFY_FALLBACK_API_KEY` | empty | The provider's key. Never written to results or logs. |
| `VERIFY_CONCURRENCY` | `5` | Addresses checked at the same time in a batch. |
| `VERIFY_DOMAIN_INTERVAL_MS` | `1000` | Minimum time between two checks of the same domain. |
| `VERIFY_RETRIES` | `2` | Retries for temporary failures (DNS timeout, greylisting), with doubling waits. |
| `VERIFY_API_KEY` | empty | When set, every API call needs `Authorization: Bearer <key>`. |
| `VERIFY_API_PORT` | `8787` | The API port. |
| `VERIFY_DISPOSABLE_FILE`, `VERIFY_ROLE_FILE` | built-in lists | Your own lists, one entry per line. |

The built-in disposable list (`verify/data/disposable-domains.txt`) is a starter list. Replace it with a maintained list
for real use. A domain that is not on it is not proven permanent.

## Command line

```bash
npm run verify -- check someone@example.com            # one address, readable output
npm run verify -- check someone@example.com --json     # machine-readable
npm run verify -- check someone@example.com --smtp     # with the mailbox probe, for this run only
npm run verify -- batch addresses.csv results.csv      # reads an "email" column (or the first column)
npm run verify -- batch addresses.csv results.csv --concurrency 3 --force
npm run verify -- serve --port 8787                    # the REST API, on 127.0.0.1
```

The input file is never overwritten. Results go to a new CSV with these columns: `email, status, sub_status, score,
provider, from_cache, checked_at, checks`. Cells that start with `=`, `+`, `-` or `@` are written as text, so the
file cannot run a formula in a spreadsheet. An existing output file is refused unless you pass `--force`.

## REST API

```bash
curl -s -X POST http://127.0.0.1:8787/verify -H 'Content-Type: application/json' \
  -H 'Authorization: Bearer YOUR_KEY' -d '{"email":"someone@example.com"}'

curl -s -X POST http://127.0.0.1:8787/verify/batch -H 'Content-Type: application/json' \
  -H 'Authorization: Bearer YOUR_KEY' -d '{"emails":["a@example.com","b@example.com"]}'

curl -s http://127.0.0.1:8787/health      # no key needed; reveals nothing
```

The server listens on `127.0.0.1` only. Set `VERIFY_API_KEY` before you expose it anywhere else. A batch request may
hold at most 500 addresses, and a request body at most 1 MB.

## Sign-up checks

The sign-up forms in the web app and the Streamlit edition run the two checks that need no network: syntax and disposable
domains. They use the same rules as this tool. The lists come from `verify/data`; after editing them, run
`npm run sync:email-lists` so the browser copy matches. `test_verify.js` fails if they differ.

## Limits and caveats

* **Port 25.** The SMTP probe needs outbound TCP port 25. Most home and many cloud networks block it, so the probe
  reports `smtp_blocked` and the answer stays `unknown`. That is the correct answer, not a bug.
* **Big providers.** Gmail and Microsoft 365 often accept any recipient during a probe, greylist probing servers, or
  rate-limit them. A probe result from those providers is a hint. A `valid` from Gmail is not proof of a mailbox.
* **Probing and consent.** Probing asks a mail server about a person's address without that person knowing. Use it on
  lists you have a right to check, and keep to your provider's and the law's rules.
* **Connections are not pooled.** Each probe opens and closes its own connection. The batch runner limits how often one
  domain is checked, which protects mail servers from bursts.
* **Caching.** A result is reused for `VERIFY_CACHE_TTL_HOURS`. Temporary failures are never cached. SMTP-on and
  SMTP-off answers are kept apart.
* **Paid providers receive the address.** Enabling a fallback sends each inconclusive address to that company.
* **Disposable lists go stale.** New disposable services appear constantly. Keep the list updated.
