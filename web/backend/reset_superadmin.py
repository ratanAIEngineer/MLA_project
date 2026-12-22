"""Reset the super admin password by typing a new one yourself.

    python reset_superadmin.py                    # resets "superadmin"
    python reset_superadmin.py --username chief   # another admin

- The password is typed twice with hidden input (min 12 characters). It is never printed, saved or logged;
  only its argon2id hash goes into the database.
- Any login lockout for this admin is cleared (also for this computer's own address), every old admin
  session is ended, and "superadmin password reset" is written to the activity log.
"""
import argparse
import getpass
import sys

from sqlalchemy import delete

from app import security as sec
from app.db import SessionLocal, engine, init_db
from app.models import Admin, AdminSession, AuditLog, LoginFailure

MIN_LEN = 12


def main():
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("--username", default="superadmin")
    name = ap.parse_args().username.strip().lower()
    if not sys.stdin.isatty():
        sys.exit("Run this in a terminal: the password must be typed with hidden input.")
    init_db(engine)
    with SessionLocal() as db:
        if db.get(Admin, name) is None:
            sys.exit(f"No admin called '{name}'. Create one with: python create_admin.py")

    pw = getpass.getpass(f"New password for '{name}' (min {MIN_LEN} characters, hidden): ")
    if len(pw) < MIN_LEN:
        sys.exit(f"Too short: use at least {MIN_LEN} characters. Nothing was changed.")
    if name in pw.lower():
        sys.exit("The password must not contain the username. Nothing was changed.")
    if getpass.getpass("Type it again: ") != pw:
        sys.exit("The two passwords do not match. Nothing was changed.")

    with SessionLocal() as db:
        admin = db.get(Admin, name)
        admin.password_hash = sec.hash_secret(pw)
        ended = db.execute(delete(AdminSession).where(AdminSession.username == name)).rowcount
        # login lockouts: the account key, plus this computer's own address (127.0.0.1 / ::1)
        db.execute(delete(LoginFailure).where(LoginFailure.key.in_(
            [f"id:{name}", f"id:{name.upper()}", "ip:127.0.0.1", "ip:::1", "ip:localhost"])))
        db.add(AuditLog(at=sec.now(), admin=name, action="superadmin password reset", target=name, ip="local console"))
        db.commit()
    del pw
    print(f"Password for '{name}' changed. {ended} old session(s) ended, lockout cleared. Log in at the portal.")


if __name__ == "__main__":
    main()
