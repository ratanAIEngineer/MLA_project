"""Password/code hashing, tokens, CSRF, rate limiting. All secrets are random and only their hashes are stored."""
import hashlib
import hmac
import secrets
from datetime import datetime, timedelta, timezone

from argon2 import PasswordHasher
from argon2.exceptions import InvalidHashError, VerificationError
from sqlalchemy import delete, func, select

from .config import LOCK_MINUTES, MAX_FAILS, WINDOW_MINUTES, settings
from .models import LoginFailure

# argon2id (the library default type) with OWASP-recommended cost
_ph = PasswordHasher(time_cost=3, memory_cost=64 * 1024, parallelism=2)
_DUMMY_HASH = _ph.hash(secrets.token_urlsafe(24))
PASSWORD_ALPHABET = "abcdefghjkmnpqrstuvwxyz23456789"   # no look-alikes (0/o, 1/i/l): easy to read and type


def now():
    """Current UTC time (naive, as stored in SQLite). Tests replace this to move the clock."""
    return datetime.now(timezone.utc).replace(tzinfo=None)


def hash_secret(value: str) -> str:
    return _ph.hash(value)


def verify_secret(stored_hash: str | None, value: str) -> bool:
    """Constant-work check: an unknown account still costs one argon2 verification."""
    try:
        return _ph.verify(stored_hash or _DUMMY_HASH, value) and stored_hash is not None
    except (VerificationError, InvalidHashError):
        return False


def new_temp_password() -> str:
    """Temporary password after an admin reset: xxxx-xxxx-xxxx with letters and digits (about 59 bits)."""
    while True:
        raw = "".join(secrets.choice(PASSWORD_ALPHABET) for _ in range(12))
        if any(c.isdigit() for c in raw) and any(c.isalpha() for c in raw):
            return f"{raw[:4]}-{raw[4:8]}-{raw[8:]}"


def new_token() -> str:
    return secrets.token_urlsafe(32)


def token_hash(token: str) -> str:
    return hashlib.sha256(token.encode()).hexdigest()


# ---------------------------------------------------------------- CSRF (signed double-submit token)
def _sign(raw: str) -> str:
    return hmac.new(settings.secret_key.encode(), raw.encode(), hashlib.sha256).hexdigest()


def new_csrf() -> str:
    raw = secrets.token_urlsafe(32)
    return f"{raw}.{_sign(raw)}"


def csrf_is_valid(token: str | None) -> bool:
    if not token or token.count(".") != 1 or len(token) > 200:
        return False
    raw, sig = token.split(".")
    return hmac.compare_digest(sig, _sign(raw))


# ---------------------------------------------------------------- rate limiting
def is_locked(db, keys) -> bool:
    since = now() - timedelta(minutes=max(WINDOW_MINUTES, LOCK_MINUTES))
    for k in keys:
        n = db.scalar(select(func.count()).select_from(LoginFailure).where(LoginFailure.key == k, LoginFailure.at >= since))
        if n >= MAX_FAILS:
            return True
    return False


def record_failure(db, keys):
    t = now()
    for k in keys:
        db.add(LoginFailure(key=k, at=t))
    db.execute(delete(LoginFailure).where(LoginFailure.at < t - timedelta(days=1)))   # keep the table small
    db.commit()


def count_recent(db, key, minutes) -> int:
    since = now() - timedelta(minutes=minutes)
    return db.scalar(select(func.count()).select_from(LoginFailure).where(LoginFailure.key == key, LoginFailure.at >= since))


def clear_failures(db, key):
    db.execute(delete(LoginFailure).where(LoginFailure.key == key))
    db.commit()


def client_ip(request) -> str:
    host = request.client.host if request.client else "unknown"
    fwd = request.headers.get("x-forwarded-for")
    if fwd and host in settings.trusted_proxies:
        parts = [p.strip() for p in fwd.split(",") if p.strip()]
        if parts:
            return parts[-1][:64]       # the address added by our own proxy (Next.js), not one the client typed
    return host
