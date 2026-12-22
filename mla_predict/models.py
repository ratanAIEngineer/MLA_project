"""The candidate models, their pipelines, calibration and within-seat normalisation."""

from __future__ import annotations

from dataclasses import dataclass, field
from typing import Any

import numpy as np
import pandas as pd
from sklearn.base import BaseEstimator
from sklearn.compose import ColumnTransformer
from sklearn.ensemble import HistGradientBoostingClassifier, RandomForestClassifier
from sklearn.impute import SimpleImputer
from sklearn.isotonic import IsotonicRegression
from sklearn.linear_model import LogisticRegression
from sklearn.neural_network import MLPClassifier
from sklearn.pipeline import Pipeline
from sklearn.preprocessing import OneHotEncoder, OrdinalEncoder, StandardScaler
from xgboost.sklearn import XGBClassifier, XGBRanker

from .config import Config, ModelSpec
from .data import TARGET


def normalise_within_seat(prob: np.ndarray, contest: pd.Series | np.ndarray) -> np.ndarray:
    """Scale probabilities so they sum to 1 within each contest (seat)."""
    p = np.clip(np.asarray(prob, dtype=float), 1e-9, None)
    total = pd.Series(p).groupby(np.asarray(contest)).transform("sum").to_numpy()
    return np.asarray(p / total, dtype=float)


ORDER_EPS = 1e-6


def keep_order(calibrated: np.ndarray, raw: np.ndarray) -> np.ndarray:
    """Isotonic calibration is a step function and maps nearby scores to the same value; add a tiny multiple of the
    raw score so candidates keep the model's own order (no artificial ties) while the probabilities barely move."""
    return np.asarray(np.asarray(calibrated, dtype=float) + ORDER_EPS * np.asarray(raw, dtype=float), dtype=float)


def softmax_within_seat(score: np.ndarray, contest: pd.Series | np.ndarray) -> np.ndarray:
    """Turn ranking scores into probabilities that sum to 1 within each contest."""
    s = pd.Series(np.asarray(score, dtype=float))
    g = np.asarray(contest)
    e = np.exp(s - s.groupby(g).transform("max"))
    return np.asarray((e / e.groupby(g).transform("sum")).to_numpy(), dtype=float)


def _prep(cfg: Config, kind: str, cats: list[str]) -> ColumnTransformer:
    num = cfg.features.numeric
    if kind in ("logistic_regression", "mlp"):  # scaled numbers and one-hot categories
        num_pipe: Any = Pipeline(
            [("impute", SimpleImputer(strategy="median", keep_empty_features=True)), ("scale", StandardScaler())]
        )
        cat_pipe: Any = OneHotEncoder(handle_unknown="ignore", min_frequency=10, sparse_output=False)
    elif kind == "random_forest":
        num_pipe = SimpleImputer(strategy="median", keep_empty_features=True)
        cat_pipe = OrdinalEncoder(handle_unknown="use_encoded_value", unknown_value=-1, encoded_missing_value=-1)
    else:
        num_pipe = "passthrough"
        cat_pipe = OrdinalEncoder(handle_unknown="use_encoded_value", unknown_value=-1, encoded_missing_value=-1)
    return ColumnTransformer([("num", num_pipe, num), ("cat", cat_pipe, cats)], verbose_feature_names_out=False)


def make_estimator(spec: ModelSpec, cfg: Config, params: dict[str, Any], cats: list[str]) -> Pipeline:
    """A fresh pipeline (preprocessing + estimator) for one model spec with the given settings."""
    p = {**spec.params, **params}
    seed = cfg.seed
    clf: BaseEstimator
    if spec.kind == "logistic_regression":
        clf = LogisticRegression(**p)
    elif spec.kind == "random_forest":
        clf = RandomForestClassifier(random_state=seed, **p)
    elif spec.kind == "xgb_classifier":
        clf = XGBClassifier(random_state=seed, eval_metric="logloss", **p)
    elif spec.kind == "xgb_ranker":
        clf = XGBRanker(random_state=seed, **p)
    elif spec.kind == "mlp":
        clf = MLPClassifier(random_state=seed, **p)
    else:
        n_num = len(cfg.features.numeric)
        clf = HistGradientBoostingClassifier(random_state=seed, categorical_features=list(range(n_num, n_num + len(cats))), **p)
    return Pipeline([("prep", _prep(cfg, spec.kind, cats)), ("clf", clf)])


@dataclass
class Calibrator:
    """Isotonic or Platt (sigmoid) map from raw within-seat probability to calibrated probability."""

    method: str = "none"
    model: Any = None

    def fit(self, p: np.ndarray, y: np.ndarray) -> Calibrator:
        if self.method == "isotonic":
            self.model = IsotonicRegression(out_of_bounds="clip", y_min=1e-4, y_max=1 - 1e-4).fit(p, y)
        elif self.method == "sigmoid":
            self.model = LogisticRegression().fit(_logit(p).reshape(-1, 1), y)
        return self

    def transform(self, p: np.ndarray) -> np.ndarray:
        if self.method == "isotonic":
            return np.asarray(self.model.predict(p), dtype=float)
        if self.method == "sigmoid":
            return np.asarray(self.model.predict_proba(_logit(p).reshape(-1, 1))[:, 1], dtype=float)
        return p


def _logit(p: np.ndarray) -> np.ndarray:
    q = np.clip(p, 1e-6, 1 - 1e-6)
    return np.asarray(np.log(q / (1 - q)))


@dataclass
class SeatModel:
    """One trained model: pooled (state is a feature) or one estimator per state; scores sum to 1 per seat."""

    spec: ModelSpec
    params: dict[str, Any]
    cfg: Config
    estimators: dict[str, Pipeline] = field(default_factory=dict)
    calibrator: Calibrator = field(default_factory=Calibrator)

    @property
    def cats(self) -> list[str]:
        c = self.cfg.features.categorical
        return [x for x in c if x != "state"] if self.spec.scope == "per_state" else list(c)

    @property
    def columns(self) -> list[str]:
        return self.cfg.features.numeric + self.cats

    def _groups(self, df: pd.DataFrame) -> dict[str, pd.Index]:
        if self.spec.scope == "per_state":
            return {str(k): v for k, v in df.groupby("state").groups.items()}
        return {"*": df.index}

    def fit(self, df: pd.DataFrame) -> SeatModel:
        """Train on rows with a known result (sorted by contest so the ranker sees whole groups)."""
        df = df[df[TARGET].notna()].sort_values("contest_id", kind="stable")
        self.estimators = {}
        for key, idx in self._groups(df).items():
            part = df.loc[idx]
            est = make_estimator(self.spec, self.cfg, self.params, self.cats)
            if self.spec.kind == "xgb_ranker":
                sizes = part.groupby("contest_id", sort=False).size().to_numpy()
                est.fit(part[self.columns], part[TARGET].astype(int), clf__group=sizes)
            else:
                est.fit(part[self.columns], part[TARGET].astype(int))
            self.estimators[key] = est
        return self

    def raw(self, df: pd.DataFrame) -> np.ndarray:
        """Uncalibrated within-seat probabilities (sum to 1 per contest)."""
        out = pd.Series(np.nan, index=df.index)
        for key, idx in self._groups(df).items():
            est = self.estimators.get(key)
            if est is None:
                raise KeyError(f"No trained model for state {key!r}")
            part = df.loc[idx]
            if self.spec.kind == "xgb_ranker":
                out.loc[idx] = est.predict(part[self.columns])
            else:
                out.loc[idx] = est.predict_proba(part[self.columns])[:, 1]
        if self.spec.kind == "xgb_ranker":
            return softmax_within_seat(out.to_numpy(), df["contest_id"])
        return normalise_within_seat(out.to_numpy(), df["contest_id"])

    def predict(self, df: pd.DataFrame) -> np.ndarray:
        """Calibrated win probabilities, normalised to sum to 1 within each seat, in the model's own order."""
        raw = self.raw(df)
        return normalise_within_seat(keep_order(self.calibrator.transform(raw), raw), df["contest_id"])
