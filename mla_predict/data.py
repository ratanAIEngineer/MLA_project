"""Read the election workbook and clean it into one row per candidate per contest."""

from __future__ import annotations

import hashlib
import logging
from pathlib import Path

import numpy as np
import pandas as pd

from .config import Config

log = logging.getLogger(__name__)
TARGET = "won"

KEEP = [
    "state",
    "year",
    "month",
    "date_key",
    "contest",
    "is_general",
    "contest_id",
    "seat_no",
    "seat_name",
    "seat_key",
    "seat_type",
    "district",
    "candidate",
    "person_id",
    "sex",
    "age",
    "party",
    "party_type",
    "votes",
    "vote_share",
    "position",
    "turnout",
    "margin_pct",
    "n_cand",
    TARGET,
]


def file_sha256(path: Path) -> str:
    """SHA-256 of a file, read in chunks."""
    h = hashlib.sha256()
    with path.open("rb") as f:
        for chunk in iter(lambda: f.read(1 << 20), b""):
            h.update(chunk)
    return h.hexdigest()


def load_raw(cfg: Config) -> pd.DataFrame:
    """Read the candidate sheet of the data workbook."""
    path = cfg.data_file
    if not path.exists():
        raise FileNotFoundError(f"Data file not found: {path} (set paths.data_file or MLA_DATA_FILE)")
    log.info("Reading %s (sheet %s) ...", path.name, cfg.paths.data_sheet)
    return pd.read_excel(path, sheet_name=cfg.paths.data_sheet)


def clean(raw: pd.DataFrame, cfg: Config) -> pd.DataFrame:
    """Drop NOTA and flagged contests, normalise names and types, add contest and seat keys."""
    d = cfg.data
    df = raw[~raw["Is_NOTA"].fillna(False).astype(bool)].copy()
    df = df[~df["Data_Note"].fillna("").astype(str).str.startswith(tuple(d.exclude_note_prefixes))].copy()
    if d.states:
        df = df[df["State"].isin(d.states)].copy()

    df["state"] = df["State"].astype(str)
    df["year"] = df["Year"].astype(int)
    df["contest"] = df["Contest"].astype(str)
    df["is_general"] = df["contest"].eq(d.general_contest)
    default_month = pd.Series(np.where(df["is_general"], d.default_month_general, d.default_month_bye), index=df.index)
    df["month"] = pd.to_numeric(df["Month"], errors="coerce").fillna(default_month).astype(int)
    df["date_key"] = df["year"] * 100 + df["month"]
    df["seat_no"] = df["Constituency_No"].astype(int)
    df["seat_name"] = df["Constituency_Name"].astype(str).str.upper().str.strip()
    df["seat_key"] = df["state"] + "|" + df["Delimitation"].astype(str) + "|" + df["seat_no"].astype(str)
    df["contest_id"] = df["state"] + "|" + df["year"].astype(str) + "|" + df["contest"] + "|" + df["seat_no"].astype(str)
    df["district"] = df["District_Name"].fillna("").astype(str).str.upper().str.strip()
    df["candidate"] = df["Candidate"].astype(str).str.strip()
    df["person_id"] = df["Person_ID"].fillna("NAME_" + df["state"] + "|" + df["candidate"].str.upper())
    sex = df["Sex"].astype(str).str.upper().str.strip()
    df["sex"] = np.select([sex.isin(["M", "MALE"]), sex.isin(["F", "FEMALE"])], ["M", "F"], "Unknown")
    df["age"] = pd.to_numeric(df["Age"], errors="coerce")
    df["party"] = df["Party"].astype(str).str.strip().replace(d.party_alias)
    df["party_type"] = df["Party_Type_TCPD"].fillna("Unknown").astype(str)
    df["seat_type"] = df["Constituency_Type"].fillna("GEN").astype(str)
    df["votes"] = pd.to_numeric(df["Votes"], errors="coerce")
    df["vote_share"] = pd.to_numeric(df["Vote_Share_Percentage"], errors="coerce")
    df["position"] = pd.to_numeric(df["Position"], errors="coerce")
    df["turnout"] = pd.to_numeric(df["Turnout_Percentage"], errors="coerce")
    df["margin_pct"] = pd.to_numeric(df["Margin_Percentage"], errors="coerce")
    df["n_cand"] = df.groupby("contest_id")["candidate"].transform("size")
    df[TARGET] = df["Won"].fillna(False).astype(bool).astype(float)
    # sorted by contest and candidate id, never by result (row order must not carry the outcome)
    return df[KEEP].sort_values(["date_key", "contest_id", "person_id"], kind="stable").reset_index(drop=True)


def general_years(df: pd.DataFrame) -> dict[str, list[int]]:
    """General-election years per state, derived from the data."""
    gen = df[df["is_general"]]
    return {str(s): sorted(int(y) for y in g["year"].unique()) for s, g in gen.groupby("state")}


def usable_years(df: pd.DataFrame, cfg: Config) -> list[int]:
    """General-election years that have enough earlier history in every state that held them."""
    years: set[int] = set()
    for ys in general_years(df).values():
        years.update(ys[cfg.backtest.min_history_elections :])
    return sorted(years)


def forecast_year(df: pd.DataFrame, cfg: Config) -> int:
    """The election to forecast: from config, else the latest general election in the data plus one cycle."""
    if cfg.forecast.year is not None:
        return cfg.forecast.year
    return int(df.loc[df["is_general"], "year"].max()) + cfg.forecast.cycle_years
