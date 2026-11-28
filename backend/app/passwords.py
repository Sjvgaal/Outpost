"""Password hashing with scrypt (stdlib only).

Generate a hash for APP_PASSWORD_HASH:  python -m app.passwords
"""

from __future__ import annotations

import base64
import getpass
import hashlib
import hmac
import secrets

N, R, P = 2**14, 8, 1


def hash_password(password: str) -> str:
    salt = secrets.token_bytes(16)
    digest = hashlib.scrypt(password.encode(), salt=salt, n=N, r=R, p=P, dklen=32)
    b64 = lambda b: base64.b64encode(b).decode()
    return f"scrypt${N}${R}${P}${b64(salt)}${b64(digest)}"


def verify_password(password: str, stored: str) -> bool:
    try:
        kind, n, r, p, salt, digest = stored.split("$")
        if kind != "scrypt":
            return False
        got = hashlib.scrypt(
            password.encode(),
            salt=base64.b64decode(salt),
            n=int(n),
            r=int(r),
            p=int(p),
            dklen=len(base64.b64decode(digest)),
        )
        return hmac.compare_digest(got, base64.b64decode(digest))
    except (ValueError, TypeError):
        return False


if __name__ == "__main__":
    first = getpass.getpass("New app password: ")
    if first != getpass.getpass("Repeat: "):
        raise SystemExit("Passwords do not match")
    if len(first) < 8:
        raise SystemExit("Use at least 8 characters")
    print(hash_password(first))
