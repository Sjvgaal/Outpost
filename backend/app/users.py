"""Manage accounts from the command line (e.g. on the Raspberry Pi):

    python -m app.users list
    python -m app.users add NAME            # asks for a password
    python -m app.users reset-password NAME # asks for a new one; logs NAME out everywhere
    python -m app.users delete NAME         # removes NAME and all of their data

Uses DATA_DIR like the server. In Docker: docker compose exec chessrep python -m app.users list
"""

from __future__ import annotations

import getpass
import sys
from datetime import datetime

from .auth import MIN_PASSWORD, USERNAME
from .config import load_settings
from .db import Database
from .passwords import hash_password


def ask_password() -> str:
    first = getpass.getpass("New password: ")
    if first != getpass.getpass("Repeat: "):
        raise SystemExit("Passwords do not match")
    if len(first) < MIN_PASSWORD:
        raise SystemExit(f"Use at least {MIN_PASSWORD} characters")
    return first


def main(argv: list[str]) -> None:
    if not argv or argv[0] not in ("list", "add", "reset-password", "delete") or (argv[0] != "list" and len(argv) != 2):
        raise SystemExit(__doc__)
    db = Database(load_settings().db_path)
    command = argv[0]
    if command == "list":
        for u in db.list_users():
            print(f"{u['username']}\t(since {datetime.fromtimestamp(u['createdAt']):%Y-%m-%d})")
        return
    name = argv[1]
    user = db.user_by_name(name)
    if command == "add":
        if user:
            raise SystemExit(f"{name} already exists")
        if not USERNAME.match(name):
            raise SystemExit("Username: 2–32 letters, digits, _ . or -")
        db.create_user(name, hash_password(ask_password()))
        print(f"Added {name}")
        return
    if not user:
        raise SystemExit(f"No user {name}")
    if command == "reset-password":
        db.set_password(user["id"], hash_password(ask_password()))
        print(f"New password set for {user['username']}; their devices must log in again")
    else:
        if input(f"Delete {user['username']} and all their courses, games and notes? Type the name: ") != name:
            raise SystemExit("Not deleted")
        db.delete_user(user["id"])
        print(f"Deleted {user['username']}")


if __name__ == "__main__":
    main(sys.argv[1:])
