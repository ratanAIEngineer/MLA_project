"""Model features. Every feature of a row uses only contests held strictly BEFORE that row's election date.

Outcome columns of the row's own election (won, votes, vote_share, position, turnout, margin_pct) are never read
for that election, so the same code builds features for past elections and for the forecast election (won = NaN).
Contest-relative features (gaps to the strongest rival) are built only from those history features.
"""

from __future__ import annotations

from typing import Any, cast

import numpy as np
import pandas as pd

from .config import Config
from .data import TARGET

OUTCOME_COLUMNS = ["won", "votes", "vote_share", "position", "turnout", "margin_pct"]

# party vote-share features that move with a what-if swing, and the uniform-swing projection built from them
SWING_FEATURES = ["party_state_vote_share_last", "party_seat_vote_share_last", "party_district_vote_share_last"]
PROJECTED = "projected_vote_share"
# features compared with the strongest OTHER candidate of the same contest (a seat is won against rivals, not alone)
GAP_SOURCES = ["last_vote_share", *SWING_FEATURES, PROJECTED]


def state_party_group(df: pd.DataFrame, min_seats: int, other: str = "OTHER", independent: str = "") -> np.ndarray:
    """Party name if the party won `min_seats`+ seats in one general election in the SAME state strictly before
    this contest, else `other`. Derived from the data per state, so a party that is big in one state is not an
    unseen category in another state's model."""
    is_gen = df["is_general"]
    year = df["year"].to_numpy()
    known = df[TARGET].notna()
    seats = df[is_gen & known].groupby(["state", "year", "party"])[TARGET].sum()
    first = seats[seats >= min_seats].reset_index().groupby(["state", "party"])["year"].min()
    key = pd.MultiIndex.from_arrays([df["state"], df["party"]])
    fy = first.reindex(key).to_numpy(dtype=float)
    before = (fy < year) | ((fy == year) & ~is_gen.to_numpy())
    return np.where(before & (df["party"] != independent).to_numpy(), df["party"].to_numpy(), other)


def _prev_by_date(events: pd.DataFrame, keys: list[str], rows: pd.DataFrame, cols: list[str]) -> pd.DataFrame:
    """For every row, the latest `events` record with the same keys and a date_key strictly before the row's."""
    left = rows[keys + ["date_key"]].copy()
    left["_i"] = np.arange(len(rows))
    left = left.sort_values("date_key", kind="stable")
    right = events[keys + ["date_key"] + cols].sort_values("date_key", kind="stable")
    out = pd.merge_asof(left, right, on="date_key", by=keys, allow_exact_matches=False, direction="backward")
    return out.sort_values("_i").reset_index(drop=True)[cols]


def _person_history(df: pd.DataFrame) -> pd.DataFrame:
    known = df[TARGET].notna()
    p = (
        df.assign(w=df[TARGET].where(known, 0.0))
        .groupby(["person_id", "date_key"], sort=True)
        .agg(
            n=("candidate", "size"),
            wins=("w", "sum"),
            vs=("vote_share", "max"),
            pos=("position", "min"),
            party=("party", "first"),
            seat=("seat_key", "first"),
            year=("year", "first"),
        )
        .reset_index()
    )
    g = p.groupby("person_id", sort=False)
    p["prev_contests"] = g["n"].cumsum()
    p["prev_wins"] = g["wins"].cumsum()
    p["won_any"] = (p["wins"] > 0).astype(float)
    p["first_year"] = g["year"].cummin()
    cols = ["prev_contests", "prev_wins", "won_any", "vs", "pos", "party", "seat", "year", "first_year"]
    return _prev_by_date(p, ["person_id"], df, cols)


def _seat_history(df: pd.DataFrame) -> pd.DataFrame:
    """Per seat contest with a known result: winner, margin, turnout and the seat's run of holders."""
    win = df[df[TARGET] == 1].drop_duplicates("contest_id")
    s = (
        win[["seat_key", "contest_id", "date_key", "party", "person_id", "margin_pct", "turnout"]]
        .sort_values("date_key", kind="stable")
        .copy()
    )
    g = s.groupby("seat_key", sort=False)
    changed = (s["party"] != g["party"].shift(1)) & g["party"].shift(1).notna()
    s["seat_party_changes"] = changed.astype(int).groupby(s["seat_key"]).cumsum()
    run_id = (s["party"] != g["party"].shift(1)).astype(int).groupby(s["seat_key"]).cumsum()
    s["seat_holder_streak"] = s.groupby([s["seat_key"], run_id]).cumcount() + 1
    s["seat_turnout_change"] = s["turnout"] - g["turnout"].shift(1)
    return s.rename(
        columns={
            "party": "holder_party",
            "person_id": "holder_person",
            "margin_pct": "seat_last_margin",
            "turnout": "seat_last_turnout",
            "contest_id": "prev_seat_contest",
        }
    )


def build_features(df: pd.DataFrame, cfg: Config) -> pd.DataFrame:
    """Add every history feature. Rows of a future election (won = NaN) get features from earlier contests only."""
    ind, other = cfg.data.independent_label, cfg.party_grouping.other_label
    df = df.sort_values(["date_key", "contest_id"], kind="stable").reset_index(drop=True).copy()
    known = df[TARGET].notna()
    df["party_group"] = state_party_group(df, cfg.party_grouping.min_seats, other, ind)
    is_ind = (df["party"] == ind).to_numpy()

    # ---------- the candidate's own past
    h = _person_history(df)
    df["prev_contests"] = h["prev_contests"].fillna(0).to_numpy()
    df["prev_wins"] = h["prev_wins"].fillna(0).to_numpy()
    df["prev_win_rate"] = np.where(df["prev_contests"] > 0, df["prev_wins"] / df["prev_contests"].clip(lower=1), 0.0)
    df["won_last"] = h["won_any"].fillna(0).to_numpy()
    df["last_vote_share"] = h["vs"].fillna(0).to_numpy()
    df["last_position"] = h["pos"].fillna(10).clip(upper=10).to_numpy()
    df["years_since_last"] = (df["year"] - h["year"]).fillna(-1).to_numpy()
    df["years_since_first"] = (df["year"] - h["first_year"]).fillna(-1).to_numpy()
    df["switched_party"] = (h["party"].notna() & (h["party"].to_numpy() != df["party"].to_numpy())).astype(int).to_numpy()
    df["contested_other_seat_last"] = (
        (h["seat"].notna() & (h["seat"].to_numpy() != df["seat_key"].to_numpy())).astype(int).to_numpy()
    )

    ps = (
        df.assign(w=df[TARGET].where(known, 0.0))
        .groupby(["person_id", "seat_key", "date_key"])["w"]
        .sum()
        .groupby(level=[0, 1])
        .cumsum()
        .rename("seat_wins")
        .reset_index()
    )
    ps["seat_contests"] = ps.groupby(["person_id", "seat_key"]).cumcount() + 1
    sh = _prev_by_date(ps, ["person_id", "seat_key"], df, ["seat_wins", "seat_contests"])
    df["contested_seat_before"] = (sh["seat_contests"].fillna(0) > 0).astype(int).to_numpy()
    df["won_seat_before"] = (sh["seat_wins"].fillna(0) > 0).astype(int).to_numpy()

    # ---------- the seat's previous contest
    seat = _seat_history(df[known])
    sp = _prev_by_date(
        seat,
        ["seat_key"],
        df,
        [
            "prev_seat_contest",
            "holder_party",
            "holder_person",
            "seat_last_margin",
            "seat_last_turnout",
            "seat_turnout_change",
            "seat_party_changes",
            "seat_holder_streak",
        ],
    )
    df["is_sitting_mla"] = (df["person_id"].to_numpy() == sp["holder_person"].to_numpy()).astype(int)
    df["party_held_seat"] = ((df["party"].to_numpy() == sp["holder_party"].to_numpy()) & ~is_ind).astype(int)
    for c in ("seat_last_margin", "seat_last_turnout", "seat_turnout_change", "seat_party_changes", "seat_holder_streak"):
        df[c] = sp[c].to_numpy(dtype=float)
    shares = df[known].groupby(["contest_id", "party"])["vote_share"].sum()
    val = shares.reindex(pd.MultiIndex.from_arrays([sp["prev_seat_contest"].astype(object), df["party"]])).to_numpy()
    df["party_seat_vote_share_last"] = np.where(is_ind, 0.0, np.nan_to_num(val, nan=0.0))
    df["party_contested_seat_last"] = (~np.isnan(val) & ~is_ind).astype(int)

    # ---------- the party in the state (and district) at the previous general election
    gen = df[known & df["is_general"]]
    gdates = gen.groupby(["state", "year"])["date_key"].min().reset_index().sort_values("date_key")
    gdates["prev_gen_year"] = gdates.groupby("state")["year"].shift(1)
    last = _prev_by_date(gdates.rename(columns={"year": "lg"}), ["state"], df, ["lg", "prev_gen_year"])
    st_tot = gen.groupby(["state", "year"]).agg(seats=(TARGET, "sum"), votes=("votes", "sum"))
    st_party = gen.groupby(["state", "year", "party"]).agg(seats=(TARGET, "sum"), votes=("votes", "sum"))
    share = st_party["votes"] / st_tot["votes"].reindex(cast(pd.MultiIndex, st_party.index).droplevel(2)).to_numpy() * 100
    seat_sh = st_party["seats"] / st_tot["seats"].reindex(cast(pd.MultiIndex, st_party.index).droplevel(2)).to_numpy()
    largest = st_party["seats"].groupby(level=[0, 1]).idxmax().map(lambda k: k[2])

    def lookup(series: pd.Series, years: pd.Series) -> np.ndarray:
        idx = pd.MultiIndex.from_arrays([df["state"], years.astype(float), df["party"]])
        s2 = series.copy()
        mi = cast(pd.MultiIndex, s2.index)
        s2.index = mi.set_levels(list(mi.levels[1].astype(float)), level=1)
        return s2.reindex(idx).to_numpy(dtype=float)

    vs_last, vs_prev = lookup(share, last["lg"]), lookup(share, last["prev_gen_year"])
    df["party_state_vote_share_last"] = np.where(is_ind, 0.0, np.nan_to_num(vs_last))
    df["party_state_vote_share_change"] = np.where(is_ind, 0.0, np.nan_to_num(vs_last) - np.nan_to_num(vs_prev))
    df["party_state_seat_share_last"] = np.where(is_ind, 0.0, np.nan_to_num(lookup(seat_sh, last["lg"])))
    lg_key = pd.MultiIndex.from_arrays([df["state"], last["lg"].astype(float)])
    li = cast(pd.MultiIndex, largest.index)
    largest.index = li.set_levels(list(li.levels[1].astype(float)), level=1)
    largest_party = largest.reindex(lg_key).to_numpy()
    df["party_largest_last"] = ((largest_party == df["party"].to_numpy()) & ~is_ind).astype(int)

    # district: the party's vote share in the same district at the previous general election
    dist = gen.groupby(["state", "year", "district", "party"])["votes"].sum()
    dist_share = (dist / dist.groupby(level=[0, 1, 2]).transform("sum") * 100).rename("v").reset_index()
    dist_share["year"] = dist_share["year"].astype(float)
    dk = df[["state", "district", "party"]].assign(year=last["lg"].astype(float).to_numpy())
    dv = dk.merge(dist_share, on=["state", "year", "district", "party"], how="left")["v"].to_numpy()
    df["party_district_vote_share_last"] = np.where(is_ind, 0.0, np.nan_to_num(dv))

    # anti-incumbency: how often the state re-elected its largest party; and how many seats it kept last time
    lp = largest.reset_index()
    lp.columns = ["state", "year", "party"]
    rate: dict[tuple[Any, Any], float] = {}
    kept: dict[tuple[Any, Any], float] = {}
    streak: dict[tuple[Any, Any], int] = {}
    for s_, g in lp.sort_values("year").groupby("state"):
        ys, ps_ = g["year"].tolist(), g["party"].tolist()
        for i, y_ in enumerate(ys):
            same = sum(ps_[j] == ps_[j - 1] for j in range(1, i + 1))
            rate[(s_, y_)] = (same + 1) / (i + 2)
            streak[(s_, y_)] = streak.get((s_, ys[i - 1]), 0) + 1 if i > 0 and ps_[i] == ps_[i - 1] else 1
            if i > 0:
                before = st_party["seats"].get((s_, int(ys[i - 1]), ps_[i - 1]), np.nan)
                now = st_party["seats"].get((s_, int(y_), ps_[i - 1]), 0.0)
                kept[(s_, y_)] = float(min(now / before, 2.0)) if before and before > 0 else np.nan
    keys = list(zip(df["state"], last["lg"].astype(float), strict=True))
    df["state_reelects_largest_rate"] = [rate.get(k, 0.5) for k in keys]
    df["state_largest_kept_share_last"] = [kept.get(k, np.nan) for k in keys]
    df["largest_x_reelect_rate"] = df["party_largest_last"] * df["state_reelects_largest_rate"]
    # terms in a row as the state's largest party (anti-incumbency builds up over terms)
    df["party_largest_streak"] = df["party_largest_last"] * np.array([streak.get(k, 0) for k in keys], dtype=float)

    # sitting MLA anywhere in the state: won the last general election or a later by-election
    win_rows = df[known & (df[TARGET] == 1)][["state", "person_id", "date_key"]].assign(w=1)
    wins = win_rows.groupby(["state", "person_id", "date_key"], as_index=False).agg(w=("w", "max"))
    lw = _prev_by_date(
        wins.rename(columns={"date_key": "wdk"}).assign(date_key=lambda x: x["wdk"]), ["state", "person_id"], df, ["wdk"]
    )
    lg_date = _prev_by_date(gdates.assign(lgd=gdates["date_key"]), ["state"], df, ["lgd"])
    df["is_sitting_mla_any_seat"] = (lw["wdk"].to_numpy() >= lg_date["lgd"].to_numpy()).astype(int)

    df["party_bye_swing"] = np.where(is_ind, 0.0, _bye_swing(df, lg_date["lgd"].to_numpy()))
    df["is_independent"] = is_ind.astype(int)
    df["age_missing"] = df["age"].isna().astype(int)
    add_derived_features(df)
    return df


def _bye_swing(df: pd.DataFrame, last_general_date: np.ndarray) -> np.ndarray:
    """The party's average vote-share change in the state's by-elections held after its last general election and
    before this contest (change vs the party's share in the same seat at that seat's previous contest)."""
    bye = df[df[TARGET].notna() & ~df["is_general"] & (df["party_contested_seat_last"] == 1)]
    ev = (
        bye.groupby(["state", "party", "contest_id", "date_key"], as_index=False)
        .agg(now=("vote_share", "sum"), before=("party_seat_vote_share_last", "first"))
        .sort_values("date_key", kind="stable")
    )
    ev["change"] = ev["now"] - ev["before"]
    ev["date_key"] = ev["date_key"].astype(float)
    g = ev.groupby(["state", "party"], sort=False)
    ev["cum_change"], ev["cum_n"] = g["change"].cumsum(), g.cumcount() + 1
    cols, keys = ["cum_change", "cum_n"], ["state", "party"]
    rows = df[keys].assign(date_key=df["date_key"].astype(float))
    no_general = np.nan_to_num(np.asarray(last_general_date, dtype=float), nan=-np.inf)  # no earlier general election
    at_row = _prev_by_date(ev, keys, rows, cols).fillna(0.0)
    at_general = _prev_by_date(ev, keys, rows.assign(date_key=no_general), cols).fillna(0.0)
    n = (at_row["cum_n"] - at_general["cum_n"]).to_numpy()
    total = (at_row["cum_change"] - at_general["cum_change"]).to_numpy()
    return np.where(n > 0, total / np.maximum(n, 1), 0.0)


def _best_other(df: pd.DataFrame, col: str) -> np.ndarray:
    """For every row, the highest value of `col` among the OTHER candidates of the same contest (NaN if alone)."""
    v = df[col].to_numpy(dtype=float)
    order = pd.DataFrame({"c": df["contest_id"].to_numpy(), "v": v}, index=df.index).sort_values(
        ["c", "v"], ascending=[True, False]
    )
    rank = order.groupby("c", sort=False).cumcount().to_numpy()
    first = order["v"].where(rank == 0).groupby(order["c"]).transform("max").reindex(df.index).to_numpy()
    second = order["v"].where(rank == 1).groupby(order["c"]).transform("max").reindex(df.index).to_numpy()
    return np.asarray(np.where(v >= first, second, first), dtype=float)


def add_derived_features(df: pd.DataFrame) -> None:
    """Projected vote share and gaps to the strongest rival, from the history features above (in place).
    Party candidates: the party's share in the seat last time moved by its by-election swing since the last general
    election; independents: their own last vote share if they stood in this seat before."""
    party = df["is_independent"].to_numpy() == 0
    projected = df["party_seat_vote_share_last"] + df["party_bye_swing"]
    own = df["last_vote_share"].where(df["contested_seat_before"] == 1, 0.0)
    df[PROJECTED] = np.where(party, projected.clip(lower=0, upper=100), own)
    for c in GAP_SOURCES:
        df[f"{c}_gap"] = np.nan_to_num(df[c].to_numpy(dtype=float) - _best_other(df, c), nan=0.0)


def apply_swing(f: pd.DataFrame, swing: float) -> pd.DataFrame:
    """A copy of `f` where each party candidate's own party vote share moves by `swing` points and every rival's
    stays as it was (so the gaps to the strongest rival move by the same amount). Independents are unchanged."""
    out = f.copy()
    party = out["is_independent"].to_numpy() == 0
    for c in [*SWING_FEATURES, PROJECTED]:
        moved = np.clip(out[c].to_numpy(dtype=float) + swing, 0, 100)
        step = moved - out[c].to_numpy(dtype=float)
        out[c] = np.where(party, moved, out[c])
        out[f"{c}_gap"] = np.where(party, out[f"{c}_gap"] + step, out[f"{c}_gap"])
    return out
