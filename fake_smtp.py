"""
Minimal in-process SMTP server for tests (stdlib only).

Speaks enough ESMTP for smtplib: EHLO/HELO, AUTH PLAIN, MAIL, RCPT, DATA, RSET, NOOP, QUIT. It does NOT
offer STARTTLS (so tests can also check the "server does not support STARTTLS" path). Received messages are
parsed with the standard `email` package so tests can assert on real MIME content.
"""

import base64
import email
import email.policy
import socketserver
import threading


class FakeSMTPServer:
    def __init__(self, username="mailer@example.com", password="s3cret", require_auth=True, reject_recipients=False):
        self.username = username
        self.password = password
        self.require_auth = require_auth
        self.reject_recipients = reject_recipients
        self.messages = []          # parsed email.message.EmailMessage objects
        self.envelopes = []         # (mail_from, [rcpt_to]) tuples
        self.auth_attempts = 0
        outer = self

        class Handler(socketserver.StreamRequestHandler):
            def handle(self):
                def reply(line):
                    self.wfile.write((line + "\r\n").encode("utf-8"))

                reply("220 fake.local ESMTP ready")
                authed = False
                mail_from, rcpts = None, []
                while True:
                    raw = self.rfile.readline()
                    if not raw:
                        return
                    line = raw.decode("utf-8", "replace").rstrip("\r\n")
                    upper = line.upper()
                    if upper.startswith("EHLO"):
                        self.wfile.write(b"250-fake.local\r\n250-AUTH PLAIN\r\n250 8BITMIME\r\n")
                    elif upper.startswith("HELO"):
                        reply("250 fake.local")
                    elif upper.startswith("AUTH PLAIN"):
                        outer.auth_attempts += 1
                        parts = line.split(None, 2)
                        try:
                            fields = base64.b64decode(parts[2]).split(b"\0")
                            ok = fields[-2:] == [outer.username.encode(), outer.password.encode()]
                        except Exception:
                            ok = False
                        authed = ok
                        reply("235 2.7.0 Authentication successful" if ok else "535 5.7.8 Username and Password not accepted")
                    elif upper.startswith("MAIL FROM"):
                        if outer.require_auth and not authed:
                            reply("530 5.7.0 Authentication required")
                        else:
                            mail_from, rcpts = line[10:].strip(), []
                            reply("250 2.1.0 ok")
                    elif upper.startswith("RCPT TO"):
                        if outer.reject_recipients:
                            reply("550 5.1.1 no such user")
                        else:
                            rcpts.append(line[8:].strip())
                            reply("250 2.1.5 ok")
                    elif upper == "DATA":
                        reply("354 end with <CRLF>.<CRLF>")
                        chunks = []
                        while True:
                            data_line = self.rfile.readline()
                            if data_line in (b".\r\n", b".\n", b""):
                                break
                            chunks.append(data_line[1:] if data_line.startswith(b"..") else data_line)
                        outer.messages.append(email.message_from_bytes(b"".join(chunks), policy=email.policy.default))
                        outer.envelopes.append((mail_from, rcpts))
                        reply("250 2.0.0 queued")
                    elif upper in ("RSET", "NOOP"):
                        reply("250 ok")
                    elif upper == "QUIT":
                        reply("221 bye")
                        return
                    else:
                        reply("502 5.5.2 command not recognized")

        class Server(socketserver.ThreadingTCPServer):
            allow_reuse_address = True
            daemon_threads = True

        self._server = Server(("127.0.0.1", 0), Handler)
        self.host, self.port = self._server.server_address
        self._thread = threading.Thread(target=self._server.serve_forever, daemon=True)

    def start(self):
        self._thread.start()
        return self

    def stop(self):
        self._server.shutdown()
        self._server.server_close()
        self._thread.join(timeout=5)

    def __enter__(self):
        return self.start()

    def __exit__(self, *exc):
        self.stop()

    # -- helpers for assertions
    @staticmethod
    def parts(message):
        """(plain_text, html) of a parsed message."""
        plain = message.get_body(preferencelist=("plain",))
        html_part = message.get_body(preferencelist=("html",))
        return (plain.get_content() if plain else ""), (html_part.get_content() if html_part else "")
