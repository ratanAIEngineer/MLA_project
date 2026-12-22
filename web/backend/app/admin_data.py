"""Forecast results for the super admin overview, read straight from the model's output files.

Seat rows come from the predictions workbook (Seat_Predictions, with person ids from All_Contenders), party totals from
Party_Seat_Totals, and the back-test accuracy from model_results.xlsx (seat_backtest, each state's chosen model).
The files are read once and read again only when they change on disk.
"""
from functools import lru_cache
from pathlib import Path

import pandas as pd
from fastapi import HTTPException

from .config import settings

CONFIDENCE_ORDER = ("Likely", "Leaning", "Toss-up")


def _stamp(p: Path):
    return p.stat().st_mtime_ns if p.exists() else None


@lru_cache(maxsize=2)
def _load(pred_path: str, _pred_m, model_path: str, _model_m) -> dict:
    book = pd.read_excel(pred_path, sheet_name=["Seat_Predictions", "Party_Seat_Totals", "All_Contenders"])
    seats = book["Seat_Predictions"].copy()
    cont = book["All_Contenders"]
    ids = {(r.state, int(r.seat_no), int(r.rank)): str(r.person_id) for r in cont.itertuples() if r.rank in (1, 2)}
    seats["person_id"] = [ids.get((s, int(n), 1)) for s, n in zip(seats["State"], seats["Seat_No"])]
    seats["runner_up_person_id"] = [ids.get((s, int(n), 2)) for s, n in zip(seats["State"], seats["Seat_No"])]
    sitting = cont[cont["is_sitting_mla"].astype(bool)]

    accuracy: dict = {}
    if model_path and Path(model_path).exists():
        mb = pd.read_excel(model_path, sheet_name=["chosen_models", "seat_backtest"])
        chosen = dict(zip(mb["chosen_models"]["state"], mb["chosen_models"]["chosen_model"]))
        bt = mb["seat_backtest"]
        bt = bt[bt["model"] == bt["state"].map(chosen)]
        for year, g in bt.groupby("year"):
            accuracy[int(year)] = {"overall": round(100 * g["correct"].mean(), 1), "seats": int(len(g)),
                                   "by_state": {s: round(100 * x["correct"].mean(), 1) for s, x in g.groupby("state")}}
    return {"seats": seats, "party": book["Party_Seat_Totals"], "accuracy": accuracy, "contenders": cont,
            "sitting_running": sitting.groupby("state")["person_id"].nunique().to_dict()}


def data() -> dict:
    p, m = settings.predictions_xlsx, settings.model_results_xlsx
    if not p.exists():
        raise HTTPException(503, "No predictions found. Run python main.py to build them.")
    return _load(str(p), _stamp(p), str(m), _stamp(m))


def states() -> list[str]:
    return sorted(data()["seats"]["State"].unique())


def seats_for(state: str | None) -> pd.DataFrame:
    s = data()["seats"]
    if state and state != "All":
        if state not in set(s["State"]):
            raise HTTPException(400, "Unknown state")
        s = s[s["State"] == state]
    return s


def seat_record(r) -> dict:
    """One seat prediction as the API returns it."""
    def num(v, nd=1):
        return None if pd.isna(v) else round(float(v), nd)
    return {"state": r["State"], "seat_no": int(r["Seat_No"]), "seat": r["Constituency"], "seat_type": r["Seat_Type"],
            "person_id": r["person_id"], "predicted_mla": r["Predicted_MLA"], "party": r["Party"],
            "chance": num(r["Chance_%"]), "runner_up": None if pd.isna(r["Runner_Up"]) else r["Runner_Up"],
            "runner_up_party": None if pd.isna(r["Runner_Up_Party"]) else r["Runner_Up_Party"],
            "runner_up_chance": num(r["Runner_Up_Chance_%"]), "lead": num(r["Lead_%"]),
            "confidence": r["Confidence"], "sitting_mla": bool(r["Is_Sitting_MLA"])}


def party_table(state: str | None) -> pd.DataFrame:
    p = data()["party"]
    if state and state != "All":
        p = p[p["State"] == state]
    return p.groupby("Party", as_index=False)[["Predicted_Seats", "Expected_Seats"]].sum()
