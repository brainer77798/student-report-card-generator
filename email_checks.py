"""Sign-up e-mail checks for the Streamlit edition: syntax and disposable domains (the same rules as js/email-checks.js).

The lists are read from verify/data, the same files the browser list is generated from, so both editions agree.
Mail-server checks (DNS, SMTP probing, paid providers) live in the Node tools under verify/.
"""

from __future__ import annotations

import os
import re
from dataclasses import dataclass
from typing import Set

_DATA = os.path.join(os.path.dirname(os.path.abspath(__file__)), "verify", "data")
_LOCAL_RE = re.compile(r"^[a-z0-9!#$%&'*+/=?^_`{|}~-]+(\.[a-z0-9!#$%&'*+/=?^_`{|}~-]+)*$")
_LABEL_RE = re.compile(r"^[a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?$")


def _read_list(name: str) -> Set[str]:
    with open(os.path.join(_DATA, name), encoding="utf-8") as handle:
        return {line.strip().lower() for line in handle if line.strip() and not line.lstrip().startswith("#")}


DISPOSABLE: Set[str] = _read_list("disposable-domains.txt")
ROLE: Set[str] = _read_list("role-accounts.txt")


@dataclass(frozen=True)
class EmailCheck:
    ok: bool
    email: str
    reason: str | None
    message: str
    role: bool
    disposable: bool


def _valid_domain(domain: str) -> bool:
    if not domain or len(domain) > 253:
        return False
    labels = domain.split(".")
    if len(labels) < 2 or not all(_LABEL_RE.match(label) for label in labels):
        return False
    return re.match(r"^[a-z]{2,63}$", labels[-1]) is not None


def check_email(value: str) -> EmailCheck:
    email = (value or "").strip().lower() if isinstance(value, str) else ""
    at = email.find("@")
    bad = EmailCheck(False, email, "syntax_invalid", "Please enter a valid email address.", False, False)
    if not email or at < 1 or email.rfind("@") != at or len(email) > 254:
        return bad
    local, domain = email[:at], email[at + 1:]
    if len(local) > 64 or not _LOCAL_RE.match(local) or not _valid_domain(domain):
        return bad
    parts = domain.split(".")
    disposable = any(".".join(parts[i:]) in DISPOSABLE for i in range(len(parts) - 1))
    if disposable:
        return EmailCheck(
            False, email, "disposable_domain",
            "Please use a permanent email address. Temporary (disposable) addresses cannot reliably receive your confirmation link.",
            local in ROLE, True,
        )
    return EmailCheck(True, email, None, "", local in ROLE, False)
