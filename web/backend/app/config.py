"""Settings come from environment variables (or a .env file). No secrets live in the code."""
import os
import re
from pathlib import Path

import yaml
from dotenv import load_dotenv

BACKEND_DIR = Path(__file__).resolve().parent.parent
PROJECT_DIR = BACKEND_DIR.parent.parent
load_dotenv(BACKEND_DIR / ".env")


def _bool(name, default=False):
    return os.getenv(name, str(default)).strip().lower() in ("1", "true", "yes", "on")


def _newest(folder: Path, pattern: str) -> Path:
    """The model's newest output (highest year in the file name), e.g. predictions_2027.xlsx."""
    found = sorted(folder.glob(pattern), key=lambda f: (int(m.group()) if (m := re.search(r"\d{4}", f.stem)) else 0, f.name))
    return found[-1] if found else folder / pattern.replace("*", "YEAR")


def _model_files() -> dict[str, Path]:
    """The model's data file and output files, from config/model.yaml (with the model's own environment overrides)."""
    cfg = yaml.safe_load((PROJECT_DIR / "config" / "model.yaml").read_text(encoding="utf-8"))
    out_dir = PROJECT_DIR / os.getenv("MLA_OUTPUT_DIR", cfg["paths"]["output_dir"])
    files = {key: out_dir / name for key, name in cfg["outputs"].items()}
    files["data_file"] = PROJECT_DIR / os.getenv("MLA_DATA_FILE", cfg["paths"]["data_file"])
    files["output_dir"] = out_dir
    return files


def _path(name, default):
    p = Path(os.getenv(name, str(default)))
    return p if p.is_absolute() else (BACKEND_DIR / p).resolve()


class Settings:
    def __init__(self):
        self.database_url = os.getenv("DATABASE_URL", f"sqlite:///{(BACKEND_DIR / 'app.db').as_posix()}")
        self.secret_key = os.getenv("SECRET_KEY", "")
        self.cookie_secure = _bool("COOKIE_SECURE", False)
        self.allowed_origins = [o.strip().rstrip("/") for o in os.getenv("ALLOWED_ORIGINS", "http://localhost:3000").split(",") if o.strip()]
        self.rp_id = os.getenv("WEBAUTHN_RP_ID", "localhost")
        self.rp_name = os.getenv("WEBAUTHN_RP_NAME", "Election Insight Portal")
        self.webauthn_origin = os.getenv("WEBAUTHN_ORIGIN", "http://localhost:3000").rstrip("/")
        self.trusted_proxies = {p.strip() for p in os.getenv("TRUSTED_PROXIES", "127.0.0.1,::1").split(",") if p.strip()}
        self.enable_docs = _bool("ENABLE_DOCS", False)
        model = _model_files()
        newest = _newest(model["output_dir"], model["predictions_xlsx"].name.replace("{year}", "*"))
        self.elections_xlsx = _path("ELECTIONS_XLSX", model["data_file"])
        self.predictions_xlsx = _path("PREDICTIONS_XLSX", newest)
        self.model_results_xlsx = _path("MODEL_RESULTS_XLSX", model["model_results_xlsx"])
        self.model_comparison_json = _path("MODEL_COMPARISON_JSON", model["comparison_json"])
        self.private_dir = BACKEND_DIR / "private"
        # dashboard
        self.party_colours_file = _path("PARTY_COLOURS_FILE", BACKEND_DIR / "app" / "party_colours.json")
        self.dashboard_refresh_seconds = max(15, int(os.getenv("DASHBOARD_REFRESH_SECONDS", "60")))

    def require_secret(self):
        if len(self.secret_key) < 32 or self.secret_key == "change-me":
            raise RuntimeError("SECRET_KEY is missing or too short. Copy .env.example to .env and set SECRET_KEY "
                               "(python -c \"import secrets; print(secrets.token_urlsafe(48))\").")


settings = Settings()

# security policy (fixed by the spec)
SESSION_HOURS = 8
REMEMBER_DAYS = 30
MAX_FAILS = 5
WINDOW_MINUTES = 15
LOCK_MINUTES = 15
PASSWORD_MIN = 8               # with at least one letter and one number
SIGNUPS_PER_HOUR = 5           # per IP address
SESSION_COOKIE = "mla_session"
ADMIN_COOKIE = "mla_admin_session"
LEADER_COOKIE = "mla_leader_session"
LEADER_SESSION_HOURS = 8
ADMIN_SESSION_HOURS = 8
CSRF_COOKIE = "mla_csrf"
CSRF_HEADER = "x-csrf-token"
GENERIC_LOGIN_ERROR = "Email/username or password is incorrect"
LOCKED_ERROR = f"Too many attempts. Please wait {LOCK_MINUTES} minutes and try again."
