"""Save and load the chosen model safely.

joblib/pickle files can run code when loaded, so a model is loaded only from inside the configured outputs folder
and only when its SHA-256 matches the checksum file written when it was saved. Anything else is refused.
"""

from __future__ import annotations

import json
import logging
from pathlib import Path
from typing import Any

import joblib

from .config import Config
from .data import file_sha256

log = logging.getLogger(__name__)


class UnsafeModelError(RuntimeError):
    """The model file is outside the outputs folder or does not match its checksum."""


def _inside(path: Path, folder: Path) -> bool:
    try:
        path.resolve().relative_to(folder.resolve())
    except ValueError:
        return False
    return True


def save_model(obj: Any, meta: dict[str, Any], cfg: Config) -> Path:
    """Write the model, its metadata JSON and its SHA-256 file (written last, atomically)."""
    path, sha_path, meta_path = cfg.out("best_model"), cfg.out("best_model_sha256"), cfg.out("best_model_meta")
    path.parent.mkdir(parents=True, exist_ok=True)
    tmp = path.with_suffix(".tmp")
    joblib.dump(obj, tmp)
    tmp.replace(path)
    digest = file_sha256(path)
    meta_path.write_text(json.dumps({**meta, "sha256": digest}, indent=2, default=str), encoding="utf-8")
    sha_path.write_text(f"{digest}  {path.name}\n", encoding="utf-8")
    log.info("Saved %s (sha256 %s...)", path.name, digest[:12])
    return path


def load_model(cfg: Config, path: Path | None = None) -> Any:
    """Load the saved model after checking its location and SHA-256; raise UnsafeModelError otherwise."""
    path = path or cfg.out("best_model")
    sha_path = cfg.out("best_model_sha256") if path == cfg.out("best_model") else path.with_name(path.name + ".sha256")
    if not _inside(path, cfg.output_dir):
        raise UnsafeModelError(f"Refusing to load {path}: models are loaded only from {cfg.output_dir}")
    if path.is_symlink() or not path.is_file():
        raise UnsafeModelError(f"Refusing to load {path}: not a regular file")
    if not sha_path.is_file():
        raise UnsafeModelError(f"Refusing to load {path.name}: checksum file {sha_path.name} is missing; retrain the model")
    expected = sha_path.read_text(encoding="utf-8").split()[0].strip().lower()
    actual = file_sha256(path)
    if actual != expected:
        raise UnsafeModelError(
            f"Refusing to load {path.name}: SHA-256 does not match {sha_path.name} "
            "(the file was changed or replaced); retrain the model"
        )
    return joblib.load(path)  # nosec B301 - location and checksum verified above
