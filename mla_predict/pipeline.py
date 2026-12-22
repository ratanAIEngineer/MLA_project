"""The steps: prepare -> evaluate/train -> predict -> report. Each reads and writes files under the outputs folder."""

from __future__ import annotations

import json
import logging
import platform
from datetime import UTC, datetime
from importlib.metadata import PackageNotFoundError, version
from typing import Any

import numpy as np
import pandas as pd
from sklearn.metrics import roc_auc_score

from . import data as D
from .artifacts import load_model, save_model
from .config import Config
from .evaluate import BASELINE_NAMES, choose_model, fit_tuned, run_backtests, summary_table
from .features import build_features
from .models import SeatModel
from .predict import check_probabilities, predict

log = logging.getLogger(__name__)
PACKAGES = ["numpy", "pandas", "scikit-learn", "xgboost", "joblib", "pydantic", "openpyxl"]


def prepare(cfg: Config) -> dict[str, Any]:
    """Read and clean the data, build features, save them with the data file's hash."""
    raw = D.load_raw(cfg)
    df = D.clean(raw, cfg)
    feat = build_features(df, cfg)
    out = cfg.out("prepared")
    out.parent.mkdir(parents=True, exist_ok=True)
    bundle = {"df": df, "feat": feat, "data_sha256": D.file_sha256(cfg.data_file)}
    tmp = out.with_suffix(".tmp")
    pd.to_pickle(bundle, tmp)  # type: ignore[attr-defined]
    tmp.replace(out)
    log.info("Prepared %d candidate rows in %d contests -> %s", len(df), df["contest_id"].nunique(), out)
    return bundle


def load_prepared(cfg: Config) -> dict[str, Any]:
    """The prepared data (our own cache file under the outputs folder)."""
    p = cfg.out("prepared")
    if not p.exists():
        raise FileNotFoundError(f"{p} is missing; run  python -m mla_predict prepare  first")
    obj: dict[str, Any] = pd.read_pickle(p)  # nosec B301 - our own cache file in the outputs folder
    return obj


def _versions() -> dict[str, str]:
    out = {"python": platform.python_version()}
    for p in PACKAGES:
        try:
            out[p] = version(p)
        except PackageNotFoundError:
            out[p] = "not installed"
    return out


def _permutation_importance(model: SeatModel, test: pd.DataFrame, cfg: Config, repeats: int = 3) -> pd.DataFrame:
    rng = np.random.default_rng(cfg.seed)
    y = test[D.TARGET].to_numpy(dtype=int)
    base = roc_auc_score(y, model.predict(test))
    rows = []
    for col in cfg.features.numeric + cfg.features.categorical:
        drops = []
        for _ in range(repeats):
            t = test.copy()
            t[col] = rng.permutation(t[col].to_numpy())
            drops.append(base - roc_auc_score(y, model.predict(t)))
        rows.append({"feature": col, "importance": float(np.mean(drops)), "std": float(np.std(drops))})
    return pd.DataFrame(rows).sort_values("importance", ascending=False).reset_index(drop=True)


def _previous_model(cfg: Config) -> str | None:
    meta = cfg.out("best_model_meta")
    if meta.exists():
        try:
            name = json.loads(meta.read_text(encoding="utf-8")).get("model")
            return str(name) if name else None
        except (json.JSONDecodeError, OSError):
            return None
    cur = [m.name for m in cfg.models if m.current]
    return cur[0] if cur else None


def train(cfg: Config) -> dict[str, Any]:
    """Back-test every model and baseline, choose one, refit it on all usable elections, save everything."""
    prep = load_prepared(cfg)
    feat = prep["feat"]
    usable = D.usable_years(feat, cfg)
    bt = run_backtests(feat, cfg, usable)
    summary = summary_table(bt.rows)
    chosen, reason = choose_model(summary, cfg, _previous_model(cfg))
    log.info("Chosen model: %s. %s", chosen, reason)
    spec = next(m for m in cfg.models if m.name == chosen)

    train_rows = feat[feat["is_general"] & feat["year"].isin(usable) & feat[D.TARGET].notna()]
    model, info = fit_tuned(spec, train_rows, cfg)
    last_test = max(bt.rows["test_year"])
    chk, _ = fit_tuned(spec, train_rows[train_rows["year"] < last_test], cfg)
    importance = _permutation_importance(chk, train_rows[train_rows["year"] == last_test], cfg)
    means = train_rows[cfg.features.numeric].mean(numeric_only=True)
    meta = {
        "model": chosen,
        "kind": spec.kind,
        "scope": spec.scope,
        "settings": info,
        "reason": reason,
        "features": {"numeric": cfg.features.numeric, "categorical": cfg.features.categorical},
        "training_years": usable,
        "data_file": cfg.data_file.name,
        "data_sha256": prep["data_sha256"],
        "trained_at": datetime.now(UTC).isoformat(timespec="seconds"),
        "versions": _versions(),
        "seed": cfg.seed,
    }
    save_model({"model": model, "train_means": means}, meta, cfg)
    _write_results(cfg, bt, summary, chosen, reason, importance, last_test)
    return {"summary": summary, "chosen": chosen, "reason": reason}


def _write_results(
    cfg: Config, bt: Any, summary: pd.DataFrame, chosen: str, reason: str, importance: pd.DataFrame, last_test: int
) -> None:
    rows = bt.rows
    payload = {
        "generated_at": datetime.now(UTC).isoformat(timespec="seconds"),
        "chosen_model": chosen,
        "reason": reason,
        "test_years": sorted(int(y) for y in rows["test_year"].unique()),
        "summary": json.loads(summary.to_json(orient="records")),
        "by_year_state": json.loads(rows.to_json(orient="records")),
        "calibration": {k: v for k, v in bt.calibration.items() if k.startswith(f"{chosen}|")},
        "settings": {m: {str(y): s for y, s in v.items()} for m, v in bt.settings.items()},
        "feature_importance": json.loads(importance.to_json(orient="records")),
        "baselines": [BASELINE_NAMES[b] for b in cfg.baselines],
    }
    cfg.out("comparison_json").write_text(json.dumps(payload, indent=2), encoding="utf-8")
    with pd.ExcelWriter(cfg.out("comparison_xlsx")) as xw:
        summary.to_excel(xw, sheet_name="summary", index=False)
        rows.to_excel(xw, sheet_name="by_year_state", index=False)
        importance.to_excel(xw, sheet_name="feature_importance", index=False)
        pd.DataFrame(
            [{"model": k.split("|")[0], "test_year": k.split("|")[1], **r} for k, v in bt.calibration.items() for r in v]
        ).to_excel(xw, sheet_name="calibration", index=False)
    # the sheets the website reads (one model for every state now)
    st = rows[rows["state"] != "All states"]
    legacy = pd.DataFrame(
        {
            "state": st["state"],
            "test": "Test (predict " + st["test_year"].astype(str) + ")",
            "model": st["model"],
            "seat_accuracy_%": (100 * st["seat_accuracy"]).round(1),
            "roc_auc": st["roc_auc"].round(3),
            "log_loss": st["log_loss"].round(3),
            "brier": st["brier"].round(4),
        }
    )
    seats = bt.seats.rename(columns={"candidate": "predicted_mla", "party": "predicted_party", "prob": "probability"})
    seats["correct"] = seats[D.TARGET] == 1
    with pd.ExcelWriter(cfg.out("model_results_xlsx")) as xw:
        legacy.to_excel(xw, sheet_name="backtest_by_state", index=False)
        pd.DataFrame({"state": sorted(st["state"].unique()), "chosen_model": chosen}).to_excel(
            xw, sheet_name="chosen_models", index=False
        )
        importance.assign(state="All")[["state", "feature", "importance"]].to_excel(
            xw, sheet_name="feature_importance", index=False
        )
        seats.drop(columns=[D.TARGET]).to_excel(xw, sheet_name="seat_backtest", index=False)
    log.info("Results saved to %s", cfg.out("comparison_xlsx").parent)


def run_predict(cfg: Config) -> dict[str, Any]:
    """Forecast every seat with the saved (checksum-verified) model and write the prediction workbook."""
    bundle = load_model(cfg)
    model: SeatModel = bundle["model"]
    df = load_prepared(cfg)["df"]
    res = predict(model, df, bundle["train_means"], cfg)
    check_probabilities(res["features"])
    fy = res["year"]
    meta = json.loads(cfg.out("best_model_meta").read_text(encoding="utf-8"))
    comp = json.loads(cfg.out("comparison_json").read_text(encoding="utf-8"))
    out = cfg.out("predictions_xlsx", year=fy)
    with pd.ExcelWriter(out) as xw:
        res["state_best"].to_excel(xw, sheet_name="State_Best_Prediction", index=False)
        res["pred"].to_excel(xw, sheet_name="Seat_Predictions", index=False)
        res["summary"].to_excel(xw, sheet_name="Party_Seat_Totals", index=False)
        res["sim"].to_excel(xw, sheet_name="Simulation", index=False)
        res["detail"].to_excel(xw, sheet_name="All_Contenders", index=False)
        res["factors"].to_excel(xw, sheet_name="Factors", index=False)
        res["what_if"].to_excel(xw, sheet_name="What_If", index=False)
        pd.DataFrame(
            [
                {"key": "forecast_year", "value": fy},
                {"key": "test_year", "value": max(comp["test_years"])},
                {"key": "confidence_leaning", "value": cfg.confidence.leaning},
                {"key": "confidence_likely", "value": cfg.confidence.likely},
                {"key": "chosen_model", "value": meta["model"]},
                {"key": "what_if_min", "value": cfg.what_if.min_swing},
                {"key": "what_if_max", "value": cfg.what_if.max_swing},
                {"key": "what_if_step", "value": cfg.what_if.step},
            ]
        ).to_excel(xw, sheet_name="Model_Info", index=False)
    res["pred"].to_csv(cfg.out("predictions_csv", year=fy), index=False)
    res["state_best"].to_csv(cfg.out("state_best_csv", year=fy), index=False)
    log.info("Saved %s", out)
    return res


def report(cfg: Config) -> str:
    """The model comparison table as text (from the saved results)."""
    p = cfg.out("comparison_json")
    if not p.exists():
        raise FileNotFoundError(f"{p} is missing; run  python -m mla_predict train  first")
    comp = json.loads(p.read_text(encoding="utf-8"))
    return format_table(comp) + f"\nResults saved to {p.parent}"


def format_table(comp: dict[str, Any]) -> str:
    """A fixed-width comparison table: models and baselines, the chosen model marked with *."""
    years = comp["test_years"]

    def pct(v: float | None) -> str:
        return "   -  " if v is None else f"{100 * v:5.1f}%"

    def num(v: float | None, nd: int = 3) -> str:
        return "  -  " if v is None else f"{v:.{nd}f}"

    head = (
        f"{'':2}{'Model':40}"
        + "".join(f"{y:>8}" for y in years)
        + f"{'Avg':>8}{'Top-2':>8}{'AUC':>7}{'LogLoss':>9}{'Brier':>8}{'SeatErr':>9}"
    )
    lines = [
        "Model comparison (seat accuracy = predicted winner really won; rolling back-tests, all states)",
        head,
        "-" * len(head),
    ]
    rows = sorted(comp["summary"], key=lambda r: (r["kind"] != "model", -(r["seat_accuracy"] or 0)))
    for r in rows:
        mark = "* " if r["model"] == comp["chosen_model"] else "  "
        lines.append(
            f"{mark}{r['model'][:40]:40}"
            + "".join(f"{pct(r.get(f'seat_acc_{y}')):>8}" for y in years)
            + f"{pct(r['seat_accuracy']):>8}{pct(r['top2_accuracy']):>8}{num(r['roc_auc']):>7}"
            + f"{num(r['log_loss']):>9}{num(r['brier'], 4):>8}{num(r['seat_total_error'], 1):>9}"
        )
    lines.append(f"* chosen: {comp['chosen_model']}. {comp['reason']}")
    return "\n".join(lines)
