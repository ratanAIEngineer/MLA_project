"""Honest evaluation: rolling-origin back-tests by election, tuning inside the training years, metrics, choice."""

from __future__ import annotations

import logging
from dataclasses import dataclass
from typing import Any, cast

import numpy as np
import pandas as pd
from sklearn.metrics import brier_score_loss, log_loss, roc_auc_score

from .config import Config, ModelSpec
from .data import TARGET
from .models import Calibrator, SeatModel, normalise_within_seat

log = logging.getLogger(__name__)
BASELINE_NAMES = {"sitting_mla": "Baseline: sitting MLA wins", "party_held_seat": "Baseline: party that held the seat wins"}


# ---------------------------------------------------------------- metrics
def _neutral_key(frame: pd.DataFrame) -> np.ndarray:
    """A fixed pseudo-random order of the candidates of a contest that knows nothing about the result."""
    who = frame["person_id"] if "person_id" in frame else frame.get("candidate", pd.Series("", index=frame.index))
    return np.asarray(pd.util.hash_pandas_object(frame["contest_id"].astype(str) + "|" + who.astype(str), index=False))


def _top(frame: pd.DataFrame, prob: str, k: int) -> pd.DataFrame:
    """The k highest-probability rows of every contest. Ties are broken by a result-blind key, never by row order
    (rows may be sorted by finishing position, which would leak the result into the score)."""
    f = frame.assign(_k=_neutral_key(frame)).sort_values(["contest_id", prob, "_k"], ascending=[True, False, True])
    f["_r"] = f.groupby("contest_id").cumcount() + 1
    return f[f["_r"] <= k].drop(columns="_k")


def _expected_hit(frame: pd.DataFrame, prob: str, k: int) -> float:
    """Share of contests whose winner is among the top k, sharing tied places fairly (expected value under
    random tie-breaking), so the score never depends on the order of the rows."""
    hits = []
    for _, g in frame.groupby("contest_id", sort=False):
        p = g[prob].to_numpy(dtype=float)
        won = g[TARGET].to_numpy() == 1
        v = np.sort(p)[::-1][min(k, len(p)) - 1]
        above, tied = p > v + 1e-12, np.abs(p - v) <= 1e-12
        slots = min(k, len(p)) - int(above.sum())
        inclusion = np.where(above, 1.0, np.where(tied, slots / max(int(tied.sum()), 1), 0.0))
        hits.append(float((inclusion * won).sum()))
    return float(np.mean(hits)) if hits else float("nan")


def seat_accuracy(frame: pd.DataFrame, prob: str = "prob") -> float:
    """Share of contests where the highest-probability candidate won (tied places shared fairly)."""
    return _expected_hit(frame, prob, 1)


def top2_accuracy(frame: pd.DataFrame, prob: str = "prob") -> float:
    """Share of contests where the winner was among the two highest-probability candidates (ties shared fairly)."""
    return _expected_hit(frame, prob, 2)


def seat_total_error(frame: pd.DataFrame, prob: str = "prob") -> float:
    """Mean absolute error of seats per party per state (predicted winners vs real winners)."""
    pred = _top(frame, prob, 1).groupby(["state", "party"]).size()
    real = frame[frame[TARGET] == 1].groupby(["state", "party"]).size()
    both = pd.concat({"p": pred, "r": real}, axis=1).fillna(0)
    return float((both["p"] - both["r"]).abs().mean())


def calibration_table(y: np.ndarray, p: np.ndarray, bins: int = 10) -> list[dict[str, float]]:
    """Mean predicted vs observed win rate in equal-width probability bins."""
    edges = np.linspace(0, 1, bins + 1)
    idx = np.clip(np.digitize(p, edges[1:-1]), 0, bins - 1)
    rows = []
    for b in range(bins):
        m = idx == b
        if m.any():
            rows.append(
                {
                    "bin_low": float(edges[b]),
                    "bin_high": float(edges[b + 1]),
                    "n": int(m.sum()),
                    "predicted": float(p[m].mean()),
                    "observed": float(y[m].mean()),
                }
            )
    return rows


def metrics(frame: pd.DataFrame, prob: str = "prob", probabilistic: bool = True) -> dict[str, float | None]:
    """All metrics for one model on one test election."""
    y = frame[TARGET].to_numpy(dtype=int)
    p = np.clip(frame[prob].to_numpy(dtype=float), 1e-6, 1 - 1e-6)
    out: dict[str, float | None] = {
        "seat_accuracy": seat_accuracy(frame, prob),
        "top2_accuracy": top2_accuracy(frame, prob),
        "seat_total_error": seat_total_error(frame, prob),
        "roc_auc": None,
        "log_loss": None,
        "brier": None,
    }
    if probabilistic and len(np.unique(y)) == 2:
        out.update(roc_auc=float(roc_auc_score(y, p)), log_loss=float(log_loss(y, p)), brier=float(brier_score_loss(y, p)))
    return out


def baseline_scores(frame: pd.DataFrame, name: str) -> np.ndarray:
    """Rule scores: the sitting MLA, or the candidate of the party that held the seat, is picked first."""
    tiebreak = frame["party_seat_vote_share_last"] / 100 + frame["party_state_vote_share_last"] / 1000
    if name == "sitting_mla":
        s = frame["is_sitting_mla"] * 10 + frame["party_held_seat"] * 5 + tiebreak
    else:
        s = frame["party_held_seat"] * 10 + tiebreak
    return normalise_within_seat(np.exp(s.to_numpy(dtype=float)), frame["contest_id"])


# ---------------------------------------------------------------- tuning and calibration (training years only)
def _sample_params(search: dict[str, list[Any]], n: int, rng: np.random.Generator) -> list[dict[str, Any]]:
    trials: list[dict[str, Any]] = [{}]
    if not search:
        return trials
    seen: set[str] = {repr({})}
    for _ in range(n * 5):
        if len(trials) >= n:
            break
        cand = {k: v[int(rng.integers(len(v)))] for k, v in search.items()}
        if repr(cand) not in seen:
            seen.add(repr(cand))
            trials.append(cand)
    return trials


def _choose_calibration(spec_methods: list[str], p: np.ndarray, frame: pd.DataFrame) -> str:
    """Pick the calibration method with the lowest log loss, fitted and scored on alternate validation seats."""
    y = frame[TARGET].to_numpy(dtype=int)
    contests = frame["contest_id"].to_numpy()
    codes = pd.factorize(contests)[0] % 2 == 0
    best, best_loss = "none", float(log_loss(y, np.clip(normalise_within_seat(p, contests), 1e-6, 1 - 1e-6)))
    for method in spec_methods:
        if method == "none" or codes.all() or (~codes).all():
            continue
        loss = 0.0
        for a, b in ((codes, ~codes), (~codes, codes)):
            cal = Calibrator(method).fit(p[a], y[a])
            q = normalise_within_seat(cal.transform(p[b]), contests[b])
            loss += float(log_loss(y[b], np.clip(q, 1e-6, 1 - 1e-6), labels=[0, 1]))
        if loss / 2 < best_loss:
            best, best_loss = method, loss / 2
    return best


def fit_tuned(spec: ModelSpec, train: pd.DataFrame, cfg: Config) -> tuple[SeatModel, dict[str, Any]]:
    """Tune on the latest training election (held out), pick calibration there, then refit on all training years."""
    years = sorted(train.loc[train["is_general"], "year"].unique())
    rng = np.random.default_rng(cfg.seed)
    best_params: dict[str, Any] = {}
    method = "none"
    if len(years) >= 2:
        fit_part, val = train[train["year"] < years[-1]], train[train["year"] == years[-1]]
        best_key: tuple[float, float] | None = None
        best_p: np.ndarray | None = None
        for params in _sample_params(spec.search, cfg.tuning.n_trials, rng):
            m = SeatModel(spec, params, cfg).fit(fit_part)
            p = m.raw(val)
            key = (-seat_accuracy(val.assign(prob=p)), float(log_loss(val[TARGET], np.clip(p, 1e-6, 1 - 1e-6))))
            if best_key is None or key < best_key:
                best_key, best_params, best_p = key, params, p
        if best_p is None:
            raise RuntimeError(f"No tuning trial ran for {spec.name}")
        method = _choose_calibration(list(cfg.tuning.calibration_methods), best_p, val)
        cal = Calibrator(method).fit(best_p, val[TARGET].to_numpy(dtype=int))
    else:
        cal = Calibrator("none")
    model = SeatModel(spec, best_params, cfg).fit(train)
    model.calibrator = cal
    return model, {"params": best_params, "calibration": method}


# ---------------------------------------------------------------- back-tests
@dataclass
class BacktestResult:
    """Every metric row, the per-seat predictions and the calibration tables of one back-test run."""

    rows: pd.DataFrame
    seats: pd.DataFrame
    calibration: dict[str, list[dict[str, float]]]
    settings: dict[str, dict[int, dict[str, Any]]]


def backtest_plan(feat: pd.DataFrame, cfg: Config, usable: list[int]) -> list[tuple[list[int], int]]:
    """(training years, test year) for every configured test year with enough earlier history."""
    plan = []
    for ty in cfg.backtest.test_years:
        train_years = [y for y in usable if y < ty]
        if ty in usable and len(train_years) >= cfg.backtest.min_train_elections:
            plan.append((train_years, ty))
    return plan


def _general(feat: pd.DataFrame, years: list[int]) -> pd.DataFrame:
    return feat[feat["is_general"] & feat["year"].isin(years) & feat[TARGET].notna()]


def run_backtests(feat: pd.DataFrame, cfg: Config, usable: list[int]) -> BacktestResult:
    """Train every model on earlier elections only and test it on each later election."""
    rows: list[dict[str, Any]] = []
    seat_frames: list[pd.DataFrame] = []
    calib: dict[str, list[dict[str, float]]] = {}
    settings: dict[str, dict[int, dict[str, Any]]] = {}
    plan = backtest_plan(feat, cfg, usable)
    if not plan:
        raise ValueError("No back-test year has enough earlier history; check backtest.test_years in the config")
    for train_years, ty in plan:
        train, test = _general(feat, train_years), _general(feat, [ty]).copy()
        log.info("Back-test %d: train on %s (%d rows), test on %d rows", ty, train_years, len(train), len(test))
        scored: list[tuple[str, str, np.ndarray, bool]] = [
            (BASELINE_NAMES[b], "baseline", baseline_scores(test, b), False) for b in cfg.baselines
        ]
        for spec in cfg.models:
            model, info = fit_tuned(spec, train, cfg)
            settings.setdefault(spec.name, {})[ty] = info
            scored.append((spec.name, "model", model.predict(test), True))
            log.info("  %-40s done (%s)", spec.name, info)
        y_all: dict[str, list[np.ndarray]] = {}
        for name, kind, p, probabilistic in scored:
            t = test.assign(prob=p)
            for scope, part in [("All states", t), *t.groupby("state")]:
                rows.append(
                    {
                        "model": name,
                        "kind": kind,
                        "test_year": ty,
                        "state": scope,
                        "seats": part["contest_id"].nunique(),
                        **metrics(part, "prob", probabilistic),
                    }
                )
            top = _top(t, "prob", 1)
            seat_frames.append(
                top[["state", "year", "seat_no", "seat_name", "candidate", "party", "prob", TARGET]].assign(model=name)
            )
            if probabilistic:
                y_all.setdefault(name, []).append(np.column_stack([t[TARGET].to_numpy(), p]))
        for name, arrs in y_all.items():
            stacked = np.vstack(arrs)
            calib[f"{name}|{ty}"] = calibration_table(stacked[:, 0], stacked[:, 1])
    return BacktestResult(
        pd.DataFrame(rows), pd.concat(seat_frames, ignore_index=True), {k: v for k, v in calib.items() if v}, settings
    )


def summary_table(rows: pd.DataFrame) -> pd.DataFrame:
    """One row per model: seat accuracy per test year and average, plus averaged metrics (all states)."""
    a = rows[rows["state"] == "All states"]
    acc = a.pivot_table(index="model", columns="test_year", values="seat_accuracy", sort=False)
    acc.columns = [f"seat_acc_{c}" for c in acc.columns]
    agg = a.groupby("model", sort=False).agg(
        seat_accuracy=("seat_accuracy", "mean"),
        top2_accuracy=("top2_accuracy", "mean"),
        roc_auc=("roc_auc", "mean"),
        log_loss=("log_loss", "mean"),
        brier=("brier", "mean"),
        seat_total_error=("seat_total_error", "mean"),
        kind=("kind", "first"),
    )
    return acc.join(agg).reset_index()


def choose_model(summary: pd.DataFrame, cfg: Config, current: str | None) -> tuple[str, str]:
    """Best average seat accuracy, ties broken by log loss; keep the current model unless a model beats it."""
    m = summary[summary["kind"] == "model"].copy()
    m["_ll"] = m["log_loss"].fillna(np.inf)
    tol = cfg.model_choice.tie_tolerance
    top_acc = m["seat_accuracy"].max()
    tied = m[m["seat_accuracy"] >= top_acc - tol].sort_values("_ll")
    best = str(tied.iloc[0]["model"])
    if current and current in set(m["model"]) and current != best:
        cur = m.set_index("model").loc[current]
        if cur["seat_accuracy"] >= top_acc - tol and cur["_ll"] <= tied.iloc[0]["_ll"]:
            return current, f"No model beats the current model ({current}) on the same back-tests, so it is kept."
    b = m.set_index("model").loc[best]
    reason = f"{best} has the best average seat accuracy over the back-tests ({100 * b['seat_accuracy']:.1f}%)" + (
        f", log loss {b['log_loss']:.3f}" if pd.notna(b["log_loss"]) else ""
    )
    if current and current != best and current in set(m["model"]):
        cur_acc = float(cast(float, m.set_index("model").loc[current, "seat_accuracy"]))
        reason += f"; it beats the current model ({current}, {100 * cur_acc:.1f}%)"
    return best, reason + "."
