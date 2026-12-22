"""Create (or reset) the super admin account.

    python create_admin.py                       # creates "superadmin" with a strong random password
    python create_admin.py --username chief      # another username
    python create_admin.py --reset               # new random password (signs the admin out everywhere)
    python create_admin.py --set-password        # type your own password instead (min 14 characters)

The password is shown once and saved to private/superadmin_login.txt (git-ignored).
Store it in a password manager, then delete that file. Only an argon2id hash is kept in the database.
"""
import argparse
import getpass
import re
import secrets
import string
import sys

from sqlalchemy import delete

from app import security as sec
from app.config import settings
from app.db import SessionLocal, engine, init_db
from sqlalchemy import select

from app.models import Admin, AdminSession, User

NAME_RE = re.compile(r"^[a-z][a-z0-9_.-]{2,39}$")


def random_password(n=20):
    alphabet = string.ascii_letters + string.digits + "!@#%^*-_=+"
    while True:
        pw = "".join(secrets.choice(alphabet) for _ in range(n))
        if (any(c.islower() for c in pw) and any(c.isupper() for c in pw) and any(c.isdigit() for c in pw)
                and any(not c.isalnum() for c in pw)):
            return pw


def main():
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("--username", default="superadmin")
    ap.add_argument("--reset", action="store_true", help="give an existing admin a new password")
    ap.add_argument("--set-password", action="store_true", help="type the password instead of a random one")
    args = ap.parse_args()
    name = args.username.strip().lower()
    if not NAME_RE.match(name):
        sys.exit("Username: 3-40 characters, starts with a letter, only a-z 0-9 . _ -.")
    init_db(engine)
    with SessionLocal() as db:
        admin = db.get(Admin, name)
        if db.scalar(select(User.id).where(User.username == name)) is not None:
            sys.exit(f"'{name}' is already a user's username. Choose another admin name.")
        if admin and not args.reset:
            sys.exit(f"Admin '{name}' already exists. Use --reset for a new password.")
        if args.set_password:
            pw = getpass.getpass("New admin password (min 14 characters): ")
            if len(pw) < 14 or name in pw.lower() or len(set(pw)) < 6:
                sys.exit("Too weak: use at least 14 characters, not containing the username.")
            if getpass.getpass("Repeat: ") != pw:
                sys.exit("The passwords do not match.")
        else:
            pw = random_password()
        if admin is None:
            admin = Admin(username=name, password_hash=sec.hash_secret(pw), created_at=sec.now())
            db.add(admin)
        else:
            admin.password_hash = sec.hash_secret(pw)
            db.execute(delete(AdminSession).where(AdminSession.username == name))
        db.commit()
    settings.private_dir.mkdir(exist_ok=True)
    out = settings.private_dir / "superadmin_login.txt"
    if not args.set_password:
        out.write_text(f"Super admin login for the MLA Election Predictor\nUser ID: {name}\nPassword: {pw}\n"
                       "Store this in a password manager, then delete this file.\n", encoding="utf-8")
    print(f"Super admin '{name}' {'reset' if args.reset else 'created'}.")
    if not args.set_password:
        print(f"Login: User ID = {name}   Password = {pw}")
        print(f"(also saved to {out}; delete it after storing the password safely)")


if __name__ == "__main__":
    main()
