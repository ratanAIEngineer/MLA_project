"""Forecast every seat of the next general election with the chosen model."""

from __future__ import annotations

import logging
import re
from typing import Any, cast

import numpy as np
import pandas as pd

from .config import Config
from .data import TARGET, forecast_year
from .features import apply_swing, build_features
from .models import SeatModel, normalise_within_seat

log = logging.getLogger(__name__)

# readable factor groups for the MLA dashboard; each groups model features (presentation text only)
FACTOR_GROUPS: dict[str, list[str]] = {
    "Sitting MLA": ["is_sitting_mla", "is_sitting_mla_any_seat"],
    "Won this seat before": ["won_seat_before", "contested_seat_before", "contested_other_seat_last"],
    "Party held this seat": ["party_held_seat", "party_contested_seat_last", "seat_holder_streak"],
    "Party's vote share in this seat last time": [
        "party_seat_vote_share_last",
        "party_seat_vote_share_last_gap",
        "party_district_vote_share_last",
        "party_district_vote_share_last_gap",
        "projected_vote_share",
        "projected_vote_share_gap",
    ],
    "Party's state-wide vote share": [
        "party_state_vote_share_last",
        "party_state_vote_share_last_gap",
        "party_state_seat_share_last",
        "party_largest_last",
        "party_state_vote_share_change",
    ],
    "Recent by-elections": ["party_bye_swing"],
    "Past wins": ["prev_wins", "prev_win_rate", "won_last", "prev_contests", "years_since_first"],
    "Last vote share": ["last_vote_share", "last_vote_share_gap", "last_position"],
    "State re-elects largest party": [
        "state_reelects_largest_rate",
        "largest_x_reelect_rate",
        "state_largest_kept_share_last",
        "party_largest_streak",
    ],
    "Seat history": ["seat_party_changes", "seat_last_margin", "seat_last_turnout", "seat_turnout_change"],
    "Independent": ["is_independent"],
    "Age": ["age", "age_missing"],
}
FACTOR_TEXT: dict[str, tuple[str, str]] = {
    "Sitting MLA": ("Holding the seat now helps", "Not holding the seat now lowers the chance"),
    "Won this seat before": ("Your record in this seat helps", "Your past record in this seat counts against you"),
    "Party held this seat": ("Your party holds this seat", "Your party does not hold this seat"),
    "Party's vote share in this seat last time": (
        "Your party polled well here last time",
        "Your party polled weakly here last time",
    ),
    "Party's state-wide vote share": ("Your party is strong across the state", "Your party is weaker across the state"),
    "Recent by-elections": ("Your party gained in recent by-elections", "Your party lost ground in recent by-elections"),
    "Past wins": ("Your past wins help", "Your past win record lowers the chance"),
    "Last vote share": ("Your last vote share was high", "Your last vote share was low"),
    "State re-elects largest party": (
        "This state tends to re-elect the largest party",
        "This state tends to vote out the largest party",
    ),
    "Seat history": ("This seat's history works for you", "This seat's history works against you"),
    "Independent": ("Standing for a party helps", "Standing as an independent lowers the chance"),
    "Age": ("Age works in your favour", "Age counts against you"),
}


def _name_key(s: object) -> str:
    return re.sub(r"[^A-Z]", "", str(s).upper())


def current_seats(df: pd.DataFrame) -> pd.DataFrame:
    """Seats of the present assemblies: those of each state's latest general election."""
    gen = df[df["is_general"]]
    last = gen.groupby("state")["year"].max()
    cur = gen[gen["year"] == gen["state"].map(last)]
    return (
        cur.groupby(["state", "seat_no"])
        .agg(
            seat_name=("seat_name", "first"),
            seat_key=("seat_key", "first"),
            seat_type=("seat_type", "first"),
            district=("district", "first"),
            n_cand_last=("n_cand", "first"),
        )
        .reset_index()
    )


def contenders_from_history(df: pd.DataFrame, cfg: Config, seats: pd.DataFrame, fy: int) -> pd.DataFrame:
    """Top N of the last general election, top M of a later by-election and the sitting MLA (one per party)."""
    latest = df.sort_values("date_key").groupby("person_id").tail(1).set_index("person_id")
    last_gen = df[df["is_general"]].groupby("state")["year"].max()
    recent = df[df["seat_key"].isin(seats["seat_key"]) & (df["year"] >= df["state"].map(last_gen))]
    rows: list[dict[str, Any]] = []
    for sk, g in recent.groupby("seat_key"):
        gen = g[g["is_general"]].nsmallest(cfg.forecast.contenders_per_seat, "position")
        bye = g[~g["is_general"]]
        last_bye = bye[bye["date_key"] == bye["date_key"].max()].nsmallest(cfg.forecast.bye_contenders, "position")
        sitting = g[g[TARGET] == 1].sort_values("date_key").tail(1)["person_id"].tolist()
        for pid in dict.fromkeys(pd.concat([last_bye, gen])["person_id"]):
            info = latest.loc[pid]
            rows.append(
                {
                    "seat_key": sk,
                    "person_id": pid,
                    "candidate": info["candidate"],
                    "party": info["party"],
                    "party_type": info["party_type"],
                    "sex": info["sex"],
                    "age": info["age"] + (fy - info["year"]) if pd.notna(info["age"]) else np.nan,
                    "sitting": pid in sitting,
                    "recent": g.loc[g["person_id"] == pid, "date_key"].max(),
                }
            )
    c = pd.DataFrame(rows).sort_values(["seat_key", "sitting", "recent"], ascending=[True, False, False])
    ind = cfg.data.independent_label
    c = pd.concat([c[c["party"] != ind].drop_duplicates(["seat_key", "party"]), c[c["party"] == ind]])
    return c.drop(columns=["sitting", "recent"])


def contenders_from_file(df: pd.DataFrame, cfg: Config, seats: pd.DataFrame, fy: int) -> pd.DataFrame:
    """Real candidate list (State, Constituency_No, Candidate, Party, optional Sex, Age), linked to past records by name."""
    latest = df.sort_values("date_key").groupby("person_id").tail(1).set_index("person_id")
    f = pd.read_csv(cfg.candidates_file)
    need = {"State", "Constituency_No", "Candidate", "Party"}
    if not need <= set(f.columns):
        raise ValueError(f"{cfg.candidates_file.name} needs the columns {sorted(need)}")
    f = f.merge(
        seats[["state", "seat_no", "seat_key"]], left_on=["State", "Constituency_No"], right_on=["state", "seat_no"], how="inner"
    )
    name_to_pid = df.assign(k=df["state"] + "|" + df["candidate"].map(_name_key)).groupby("k")["person_id"].last()
    rows = []
    for r in f.to_dict("records"):
        pid = name_to_pid.get(f"{r['state']}|{_name_key(r['Candidate'])}", f"NEW|{r['state']}|{_name_key(r['Candidate'])}")
        info = latest.loc[pid] if pid in latest.index else None
        age = r.get("Age", np.nan)
        if pd.isna(age) and info is not None and pd.notna(info["age"]):
            age = info["age"] + (fy - info["year"])
        rows.append(
            {
                "seat_key": r["seat_key"],
                "person_id": pid,
                "candidate": r["Candidate"],
                "party": str(r["Party"]).strip(),
                "party_type": info["party_type"] if info is not None else "Unknown",
                "sex": r.get("Sex") or (info["sex"] if info is not None else "Unknown"),
                "age": age,
            }
        )
    return pd.DataFrame(rows)


def forecast_rows(df: pd.DataFrame, cfg: Config) -> tuple[pd.DataFrame, int]:
    """Feature rows for every contender of the forecast election (features from earlier contests only)."""
    fy = forecast_year(df, cfg)
    seats = current_seats(df)
    use_file = cfg.candidates_file.exists()
    cand = (contenders_from_file if use_file else contenders_from_history)(df, cfg, seats, fy)
    log.info(
        "Forecast %d from %s: %d candidates in %d seats",
        fy,
        cfg.candidates_file.name if use_file else "likely contenders in past results",
        len(cand),
        cand["seat_key"].nunique(),
    )
    fut = cand.merge(seats, on="seat_key")
    fut = fut.assign(
        year=fy,
        month=cfg.forecast.month,
        date_key=fy * 100 + cfg.forecast.month,
        contest=cfg.data.general_contest,
        is_general=True,
        contest_id=fut["state"] + f"|{fy}|{cfg.data.general_contest}|" + fut["seat_no"].astype(str),
        votes=np.nan,
        vote_share=np.nan,
        position=np.nan,
        turnout=np.nan,
        margin_pct=np.nan,
        won=np.nan,
    )
    fut["n_cand"] = fut.groupby("contest_id")["candidate"].transform("size") if use_file else fut["n_cand_last"]
    fut = fut[df.columns]
    feat = build_features(pd.concat([df, fut], ignore_index=True), cfg)
    return feat[feat["year"] == fy].reset_index(drop=True), fy


def simulate(f: pd.DataFrame, cfg: Config) -> dict[str, dict[str, Any]]:
    """Monte Carlo: replay each state's election; each seat draws its winner from the candidates' chances."""
    rng = np.random.default_rng(cfg.seed)
    n = cfg.forecast.simulations
    out: dict[str, dict[str, Any]] = {}
    for state, g in f.groupby("state"):
        parties = sorted(g["party"].unique())
        pidx = {p: i for i, p in enumerate(parties)}
        counts = np.zeros((n, len(parties)), dtype=np.int32)
        run = np.arange(n)
        for _, c in g.groupby("contest_id"):
            p = c["prob"].to_numpy(float)
            win = np.minimum(np.searchsorted(np.cumsum(p / p.sum()), rng.random(n), side="right"), len(p) - 1)
            counts[run, c["party"].map(pidx).to_numpy()[win]] += 1
        total = int(g["contest_id"].nunique())
        majority = total // 2 + 1
        res = [
            {
                "party": p,
                "mean": float(counts[:, i].mean()),
                "p5": float(np.percentile(counts[:, i], 5)),
                "p95": float(np.percentile(counts[:, i], 95)),
                "p_majority": float((counts[:, i] >= majority).mean()),
            }
            for p, i in pidx.items()
        ]
        out[str(state)] = {"total": total, "majority": majority, "parties": sorted(res, key=lambda r: -r["mean"])}
    return out


def explain_factors(model: SeatModel, f: pd.DataFrame, train_means: pd.Series, cfg: Config) -> pd.DataFrame:
    """Top factors behind each contender's chance: change in log-odds when a group is set to its training average."""

    def logit(p: np.ndarray) -> np.ndarray:
        q = np.clip(p, 1e-6, 1 - 1e-6)
        return np.asarray(np.log(q / (1 - q)))

    base = logit(f["prob"].to_numpy())
    effects = {}
    for name, cols in FACTOR_GROUPS.items():
        f2 = f.copy()
        for c in cols:
            if c in cfg.features.numeric:
                f2[c] = float(train_means.get(c, 0.0))
        effects[name] = base - logit(model.predict(f2))
    eff = pd.DataFrame(effects, index=f.index)
    rows = []
    for i in f.index:
        top = eff.loc[i].reindex(eff.loc[i].abs().sort_values(ascending=False).index).head(cfg.forecast.top_factors)
        for rank, (name, v) in enumerate(top.items(), 1):
            rows.append(
                {
                    "person_id": f.at[i, "person_id"],
                    "state": f.at[i, "state"],
                    "seat": int(cast(int, f.at[i, "seat_no"])),
                    "seat_name": f.at[i, "seat_name"],
                    "rank": rank,
                    "factor": name,
                    "effect": "positive" if v >= 0 else "negative",
                    "size": round(abs(float(v)), 3),
                    "explanation": FACTOR_TEXT[str(name)][0 if v >= 0 else 1],
                    "method": "change vs training average",
                }
            )
    return pd.DataFrame(rows)


def what_if(model: SeatModel, f: pd.DataFrame, cfg: Config) -> pd.DataFrame:
    """Each contender's chance if their party's vote share swings by s points (others in the seat unchanged)."""
    w = cfg.what_if
    base = model.calibrator.transform(model.raw(f))
    # only the contender's own party moves: renormalise their swung score against the others' unswung scores
    others = pd.Series(base).groupby(f["contest_id"].to_numpy()).transform("sum").to_numpy() - base
    rows = []
    for s in range(w.min_swing, w.max_swing + 1, w.step):
        raw = model.calibrator.transform(model.raw(apply_swing(f, s)))
        chance = raw / (raw + others)
        rows.append(
            pd.DataFrame(
                {
                    "person_id": f["person_id"],
                    "state": f["state"],
                    "seat_no": f["seat_no"],
                    "swing": s,
                    "chance_%": np.round(100 * chance, 1),
                }
            )
        )
    return pd.concat(rows, ignore_index=True)


def predict(model: SeatModel, df: pd.DataFrame, train_means: pd.Series, cfg: Config) -> dict[str, Any]:
    """Score every contender and build the tables the website imports."""
    f, fy = forecast_rows(df, cfg)
    f["prob"] = model.predict(f)
    f["chance_%"] = (100 * f["prob"]).round(1)
    f = f.sort_values(["state", "seat_no", "chance_%"], ascending=[True, True, False]).reset_index(drop=True)
    f["rank"] = f.groupby("contest_id").cumcount() + 1
    seat_rows = []
    for _, g in f.groupby("contest_id", sort=False):
        r1, r2 = g.iloc[0], (g.iloc[1] if len(g) > 1 else None)
        seat_rows.append(
            {
                "State": r1["state"],
                "Seat_No": r1["seat_no"],
                "Constituency": r1["seat_name"],
                "Seat_Type": r1["seat_type"],
                "Predicted_MLA": r1["candidate"],
                "Party": r1["party"],
                "Chance_%": r1["chance_%"],
                "Is_Sitting_MLA": bool(r1["is_sitting_mla"]),
                "Runner_Up": r2["candidate"] if r2 is not None else None,
                "Runner_Up_Party": r2["party"] if r2 is not None else None,
                "Runner_Up_Chance_%": r2["chance_%"] if r2 is not None else None,
                "Lead_%": round(r1["chance_%"] - (r2["chance_%"] if r2 is not None else 0), 1),
            }
        )
    pred = pd.DataFrame(seat_rows).sort_values(["State", "Seat_No"])
    c = cfg.confidence
    pred["Confidence"] = pd.cut(pred["Lead_%"], [-1, c.leaning, c.likely, 101], labels=["Toss-up", "Leaning", "Likely"])
    summary = pred.groupby(["State", "Party"]).size().rename("Predicted_Seats").reset_index()
    expected = (
        f.groupby(["state", "party"])["prob"]
        .sum()
        .round(1)
        .rename("Expected_Seats")
        .reset_index()
        .rename(columns={"state": "State", "party": "Party"})
    )
    summary = (
        summary.merge(expected, on=["State", "Party"], how="outer")
        .fillna(0)
        .sort_values(["State", "Expected_Seats"], ascending=[True, False])
    )
    summary["Predicted_Seats"] = summary["Predicted_Seats"].astype(int)
    sim = simulate(f, cfg)
    sim_table = pd.DataFrame(
        [
            {
                "State": s,
                "Party": q["party"],
                "Simulated_Mean_Seats": round(q["mean"], 1),
                "Range_Low_5%": int(q["p5"]),
                "Range_High_95%": int(q["p95"]),
                "Chance_of_Majority_%": round(100 * q["p_majority"], 1),
            }
            for s, v in sim.items()
            for q in v["parties"]
            if q["mean"] >= 0.05
        ]
    )
    state_rows = []
    for state, g in pred.groupby("State"):
        total, ps = len(g), g["Party"].value_counts()
        best = g.sort_values(["Chance_%", "Lead_%"], ascending=False).iloc[0]
        p_maj = next(q["p_majority"] for q in sim[str(state)]["parties"] if q["party"] == ps.index[0])
        state_rows.append(
            {
                "State": state,
                "Total_Seats": total,
                "Majority_Needed": total // 2 + 1,
                "Predicted_Govt_Party": ps.index[0],
                "Party_Predicted_Seats": int(ps.iloc[0]),
                "Majority": "Yes" if ps.iloc[0] >= total // 2 + 1 else "No (hung assembly)",
                "Chance_of_Majority_%": round(100 * p_maj, 1),
                "Best_Predicted_MLA": best["Predicted_MLA"],
                "MLA_Party": best["Party"],
                "MLA_Constituency": best["Constituency"],
                "MLA_Seat_No": best["Seat_No"],
                "MLA_Win_Chance_%": best["Chance_%"],
                "MLA_Is_Sitting_MLA": best["Is_Sitting_MLA"],
                "MLA_Runner_Up": best["Runner_Up"],
                "MLA_Runner_Up_Party": best["Runner_Up_Party"],
            }
        )
    detail = f[
        [
            "state",
            "seat_no",
            "seat_name",
            "rank",
            "person_id",
            "candidate",
            "party",
            "chance_%",
            "is_sitting_mla",
            "prev_contests",
            "prev_wins",
            "last_vote_share",
            "party_held_seat",
            "age",
            "sex",
        ]
    ]
    return {
        "year": fy,
        "pred": pred,
        "summary": summary,
        "sim": sim_table,
        "state_best": pd.DataFrame(state_rows),
        "detail": detail,
        "factors": explain_factors(model, f, train_means, cfg),
        "what_if": what_if(model, f, cfg),
        "features": f,
    }


def check_probabilities(f: pd.DataFrame) -> None:
    """Raise if the chances of any seat do not sum to 1."""
    s = f.groupby("contest_id")["prob"].sum()
    if not np.allclose(s.to_numpy(), 1.0, atol=1e-6):
        raise ValueError("Seat probabilities do not sum to 1")


__all__ = ["check_probabilities", "forecast_rows", "normalise_within_seat", "predict", "simulate", "what_if"]
