"""Command line:  python -m mla_predict prepare|train|evaluate|predict|report|paths|all  (--help for details)."""

from __future__ import annotations

import argparse
import json
import logging
import sys
from collections.abc import Sequence
from pathlib import Path

from .config import ConfigError, load_config

log = logging.getLogger("mla_predict")


def _parser() -> argparse.ArgumentParser:
    p = argparse.ArgumentParser(prog="python -m mla_predict", description="MLA seat prediction model")
    p.add_argument(
        "command",
        choices=["prepare", "train", "evaluate", "predict", "report", "paths", "all"],
        help="prepare: clean data and build features; train/evaluate: back-test every model, choose and "
        "save the best; predict: forecast every seat; report: print the comparison table; "
        "paths: print output paths as JSON; all: prepare, train, predict, report",
    )
    p.add_argument("--config", type=Path, default=None, help="config file (default config/model.yaml)")
    p.add_argument("--log-level", default="INFO", choices=["DEBUG", "INFO", "WARNING", "ERROR"])
    return p


def main(argv: Sequence[str] | None = None) -> int:
    """Run one command; returns the process exit code."""
    args = _parser().parse_args(argv)
    logging.basicConfig(level=args.log_level, format="%(levelname)s %(name)s: %(message)s", stream=sys.stderr)
    try:
        cfg = load_config(args.config)
    except ConfigError as e:
        log.error("%s", e)
        return 2
    from . import pipeline as P

    if args.command == "paths":
        keys = ["prepared", "comparison_json", "comparison_xlsx", "model_results_xlsx", "best_model", "best_model_sha256"]
        sys.stdout.write(
            json.dumps({"output_dir": str(cfg.output_dir), "data_file": str(cfg.data_file), **{k: str(cfg.out(k)) for k in keys}})
            + "\n"
        )
        return 0
    if args.command in ("prepare", "all"):
        P.prepare(cfg)
    if args.command in ("train", "evaluate", "all"):
        P.train(cfg)
    if args.command in ("predict", "all"):
        P.run_predict(cfg)
    if args.command in ("report", "train", "evaluate", "all"):
        sys.stdout.write(P.report(cfg) + "\n")
    return 0
