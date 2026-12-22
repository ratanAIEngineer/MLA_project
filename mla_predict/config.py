"""Load and validate config/model.yaml (pydantic). Environment variables may override the paths."""

from __future__ import annotations

import os
from pathlib import Path
from typing import Any, Literal

import yaml
from pydantic import BaseModel, ConfigDict, Field, ValidationError, field_validator, model_validator

PROJECT_DIR = Path(__file__).resolve().parent.parent
DEFAULT_CONFIG = PROJECT_DIR / "config" / "model.yaml"
ENV_OVERRIDES = {"MLA_DATA_FILE": "data_file", "MLA_CANDIDATES_FILE": "candidates_file", "MLA_OUTPUT_DIR": "output_dir"}

ModelKind = Literal["logistic_regression", "random_forest", "xgb_classifier", "xgb_ranker", "hist_gradient_boosting", "mlp"]


class ConfigError(ValueError):
    """The configuration file is missing or invalid."""


class _Strict(BaseModel):
    model_config = ConfigDict(extra="forbid", frozen=True)


class Paths(_Strict):
    data_file: Path
    data_sheet: str
    candidates_file: Path
    output_dir: Path


class Outputs(_Strict):
    prepared: str
    comparison_xlsx: str
    comparison_json: str
    model_results_xlsx: str
    best_model: str
    best_model_meta: str
    best_model_sha256: str
    predictions_xlsx: str
    predictions_csv: str
    state_best_csv: str


class DataCfg(_Strict):
    states: list[str] = Field(default_factory=list)
    general_contest: str
    exclude_note_prefixes: list[str]
    party_alias: dict[str, str]
    independent_label: str
    default_month_general: int = Field(ge=1, le=12)
    default_month_bye: int = Field(ge=1, le=12)


class PartyGrouping(_Strict):
    min_seats: int = Field(ge=1)
    other_label: str


class Forecast(_Strict):
    year: int | None = None
    cycle_years: int = Field(ge=1, le=10)
    month: int = Field(ge=1, le=12)
    contenders_per_seat: int = Field(ge=2, le=20)
    bye_contenders: int = Field(ge=0, le=10)
    simulations: int = Field(ge=100, le=1_000_000)
    top_factors: int = Field(ge=1, le=20)


class Confidence(_Strict):
    leaning: float = Field(gt=0, lt=100)
    likely: float = Field(gt=0, lt=100)

    @model_validator(mode="after")
    def _ordered(self) -> Confidence:
        if self.leaning >= self.likely:
            raise ValueError("confidence.leaning must be smaller than confidence.likely")
        return self


class WhatIf(_Strict):
    min_swing: int = Field(ge=-50, le=0)
    max_swing: int = Field(ge=0, le=50)
    step: int = Field(ge=1, le=10)


class Backtest(_Strict):
    test_years: list[int] = Field(min_length=1)
    min_train_elections: int = Field(ge=1)
    min_history_elections: int = Field(ge=0)

    @field_validator("test_years")
    @classmethod
    def _sorted(cls, v: list[int]) -> list[int]:
        return sorted(set(v))


class ModelChoice(_Strict):
    metric: Literal["seat_accuracy"]
    tie_breaker: Literal["log_loss"]
    tie_tolerance: float = Field(ge=0, le=0.1)


class Tuning(_Strict):
    n_trials: int = Field(ge=1, le=200)
    calibration_methods: list[Literal["sigmoid", "isotonic", "none"]] = Field(min_length=1)


class Features(_Strict):
    numeric: list[str] = Field(min_length=1)
    categorical: list[str]


class ModelSpec(_Strict):
    name: str
    kind: ModelKind
    scope: Literal["pooled", "per_state"] = "pooled"
    current: bool = False
    params: dict[str, Any] = Field(default_factory=dict)
    search: dict[str, list[Any]] = Field(default_factory=dict)


class Config(_Strict):
    paths: Paths
    outputs: Outputs
    data: DataCfg
    party_grouping: PartyGrouping
    forecast: Forecast
    confidence: Confidence
    what_if: WhatIf
    backtest: Backtest
    model_choice: ModelChoice
    tuning: Tuning
    seed: int = Field(ge=0)
    features: Features
    models: list[ModelSpec] = Field(min_length=1)
    baselines: list[Literal["sitting_mla", "party_held_seat"]]

    @model_validator(mode="after")
    def _unique_models(self) -> Config:
        names = [m.name for m in self.models]
        if len(names) != len(set(names)):
            raise ValueError("model names must be unique")
        if sum(m.current for m in self.models) > 1:
            raise ValueError("at most one model can be marked current: true")
        return self

    # ---------------------------------------------------------------- resolved paths
    @property
    def output_dir(self) -> Path:
        return _abs(self.paths.output_dir)

    def out(self, key: str, **fmt: object) -> Path:
        """Absolute path of an output file named in the `outputs` section."""
        name: str = getattr(self.outputs, key)
        return self.output_dir / name.format(**fmt)

    @property
    def data_file(self) -> Path:
        return _abs(self.paths.data_file)

    @property
    def candidates_file(self) -> Path:
        return _abs(self.paths.candidates_file)


def _abs(p: Path) -> Path:
    return p if p.is_absolute() else PROJECT_DIR / p


def load_config(path: Path | None = None, env: dict[str, str] | None = None) -> Config:
    """Read, override from the environment and validate the config; raise ConfigError with a readable message."""
    path = path or DEFAULT_CONFIG
    env = dict(os.environ) if env is None else env
    try:
        raw = yaml.safe_load(path.read_text(encoding="utf-8"))
    except FileNotFoundError as e:
        raise ConfigError(f"Config file not found: {path}") from e
    except yaml.YAMLError as e:
        raise ConfigError(f"{path.name} is not valid YAML: {e}") from e
    if not isinstance(raw, dict):
        raise ConfigError(f"{path.name} must contain a mapping of settings")
    for var, key in ENV_OVERRIDES.items():
        if env.get(var):
            raw.setdefault("paths", {})[key] = env[var]
    try:
        return Config.model_validate(raw)
    except ValidationError as e:
        lines = [f"  {'.'.join(str(p) for p in err['loc'])}: {err['msg']}" for err in e.errors()]
        raise ConfigError(f"{path.name} has invalid settings:\n" + "\n".join(lines)) from e
