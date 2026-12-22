from sqlalchemy import create_engine, event
from sqlalchemy.orm import DeclarativeBase, sessionmaker

from .config import settings


class Base(DeclarativeBase):
    pass


def make_engine(url):
    eng = create_engine(url, connect_args={"check_same_thread": False} if url.startswith("sqlite") else {})
    if url.startswith("sqlite"):
        @event.listens_for(eng, "connect")
        def _fk_on(dbapi_conn, _):
            cur = dbapi_conn.cursor()
            cur.execute("PRAGMA foreign_keys=ON")
            cur.execute("PRAGMA journal_mode=WAL")
            cur.close()
    return eng


engine = make_engine(settings.database_url)
SessionLocal = sessionmaker(bind=engine, autoflush=False, expire_on_commit=False)


def get_db():
    db = SessionLocal()
    try:
        yield db
    finally:
        db.close()


OLD_TABLES = ("webauthn_challenges", "passkeys", "setup_tokens", "sessions", "accounts")


def init_db(eng=None):
    """Create tables. Migration: the old pre-created MLA accounts (login slips, passkeys) are dropped;
    election data, the super admin and the activity log are kept."""
    from sqlalchemy import inspect, text
    from . import models  # noqa: F401  (registers the tables)
    eng = eng or engine
    if "accounts" in inspect(eng).get_table_names():
        with eng.begin() as con:
            con.execute(text("PRAGMA foreign_keys=OFF"))
            for t in OLD_TABLES:
                con.execute(text(f"DROP TABLE IF EXISTS {t}"))
            con.execute(text("PRAGMA foreign_keys=ON"))
    Base.metadata.create_all(eng)
    for table, col, kind in (("elections", "age", "INTEGER"), ("person_factors", "explanation", "VARCHAR(160)")):
        if col not in {c["name"] for c in inspect(eng).get_columns(table)}:      # columns added after the first release
            with eng.begin() as con:
                con.execute(text(f"ALTER TABLE {table} ADD COLUMN {col} {kind}"))
    # no approval step any more: pending/approved accounts become active, rejected ones stay unable to sign in
    with eng.begin() as con:
        con.execute(text("UPDATE users SET status='active' WHERE status IN ('pending','approved')"))
        con.execute(text("UPDATE users SET status='disabled' WHERE status='rejected'"))
