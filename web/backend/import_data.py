"""Phase 1: load the election data into SQLite (app.db).

    python import_data.py

Safe to run again: election data is refreshed, user accounts and the super admin are kept.
"""
import json
import sys
from pathlib import Path

import pandas as pd
from sqlalchemy import delete, insert

from app.config import settings
from app.db import SessionLocal, engine, init_db
from app.models import (CurrentSeat, Election, LokSabhaResult, MpPerson, Person, PersonFactor, Prediction, Seat,
                        SeatContest, SeatForecast, SeatPartyVote, SeatWinner, Setting, WhatIfChance)


def _n(v, cast=float):
    return None if pd.isna(v) else cast(v)


def _s(v):
    return None if pd.isna(v) else str(v).strip()


# the Lok Sabha sheets: one state's results, its candidates, and the column names used below
LS_COLUMNS = {"Seat no.": "Seat_No", "Person ID": "Person_ID", "Vote %": "Vote_Pct", "Seat type": "Seat_Type"}
LS_FIRST_CURRENT_YEAR = 2009      # first Lok Sabha election on the 2008 boundaries (older seats are matched by name)


def lok_sabha_state(candidates: pd.DataFrame, people: pd.DataFrame) -> str:
    """The state the Lok Sabha sheets cover: the state of the people who stood in them."""
    states = candidates[["Person_ID"]].dropna().merge(people[["Person_ID", "State"]], on="Person_ID")["State"]
    if states.empty:
        sys.exit("The Lok Sabha sheets share no Person_ID with All_People; cannot tell their state.")
    return str(states.mode().iloc[0])


COMPARISON_KEYS = {"chosen_model", "reason", "test_years", "summary", "by_year_state", "calibration", "feature_importance"}


def load_comparison(path: Path) -> dict:
    """model_comparison.json written by the model (python -m mla_predict train); its shape is checked."""
    if not path.exists():
        sys.exit(f"Missing {path}. Run  python main.py --rebuild  first.")
    data = json.loads(path.read_text(encoding="utf-8"))
    if not isinstance(data, dict) or not COMPARISON_KEYS <= set(data):
        sys.exit(f"{path.name} is not a model comparison file (missing {sorted(COMPARISON_KEYS - set(data or {}))})")
    return data


def main():
    for f in (settings.elections_xlsx, settings.predictions_xlsx, settings.model_results_xlsx, settings.model_comparison_json):
        if not f.exists():
            sys.exit(f"Missing {f}. Run  python main.py --no-server  in the project folder first.")
    init_db(engine)
    xl = pd.ExcelFile(settings.elections_xlsx)

    careers = pd.read_excel(xl, "MLA_Careers").rename(columns={"Win_Rate_%": "Win_Rate"})
    careers = careers[careers["Times_Won"] >= 1].drop_duplicates("Person_ID")
    ids = set(careers["Person_ID"])

    cand = pd.read_excel(xl, "All_Candidates")
    cand = cand[~cand["Is_NOTA"].fillna(False).astype(bool)]
    key = ["State", "Year", "Month", "Contest", "Constituency_No"]
    cand["vv"] = pd.to_numeric(cand["Votes"], errors="coerce")
    cand["pp"] = pd.to_numeric(cand["Vote_Share_Percentage"], errors="coerce")
    ranked = cand.sort_values("vv", ascending=False).groupby(key, dropna=False)
    first_v, second_v = ranked["vv"].transform(lambda s: s.iloc[0]), ranked["vv"].transform(lambda s: s.iloc[1] if len(s) > 1 else float("nan"))
    first_p, second_p = ranked["pp"].transform(lambda s: s.iloc[0]), ranked["pp"].transform(lambda s: s.iloc[1] if len(s) > 1 else float("nan"))
    won = cand["Won"].fillna(False).astype(bool)
    cand["mv"] = (cand["vv"] - second_v).where(won, cand["vv"] - first_v)
    cand["mp"] = (cand["pp"] - second_p).where(won, cand["pp"] - first_p)
    mine = cand[cand["Person_ID"].isin(ids)]

    cur = pd.read_excel(xl, "Current_MLAs")
    cur = cur[cur["Person_ID"].isin(ids)].drop_duplicates("Person_ID")

    pred_file = settings.predictions_xlsx.name
    contenders = pd.read_excel(settings.predictions_xlsx, "All_Contenders").rename(columns={"chance_%": "chance"})
    if "person_id" not in contenders.columns:
        sys.exit(f"{pred_file} has no person_id column. Re-run  python main.py --no-server  first.")
    contenders["n"] = contenders.groupby(["state", "seat_no"])["person_id"].transform("size")
    seats = pd.read_excel(settings.predictions_xlsx, "Seat_Predictions")
    conf = {(r.State, int(r.Seat_No)): str(r.Confidence) for r in seats.itertuples()}
    seat_count = seats.groupby("State").size().to_dict()
    pred = contenders[contenders["person_id"].isin(ids)]

    # what the model says about itself (main.py writes the Model_Info sheet): forecast year, newest back-test year,
    # and the lead (points) that separates Toss-up / Leaning / Likely seat calls
    try:
        info = pd.read_excel(settings.predictions_xlsx, "Model_Info").set_index("key")["value"].to_dict()
    except ValueError:
        sys.exit(f"{pred_file} has no Model_Info sheet. Re-run  python main.py --no-server  first.")

    # real tested accuracy: the chosen model on the newest back-test, from model_comparison.json
    comparison = load_comparison(settings.model_comparison_json)
    test_year = int(info.get("test_year", max(comparison["test_years"])))
    chosen_rows = [r for r in comparison["by_year_state"]
                   if r["model"] == comparison["chosen_model"] and int(r["test_year"]) == test_year]
    acc = {r["state"]: round(100 * float(r["seat_accuracy"]), 1) for r in chosen_rows if r["state"] != "All states"}
    overall = next((round(100 * float(r["seat_accuracy"]), 1) for r in chosen_rows if r["state"] == "All states"), None)
    try:
        what_if = pd.read_excel(settings.predictions_xlsx, "What_If")
    except ValueError:
        what_if = pd.DataFrame(columns=["person_id", "swing", "chance_%"])

    # seats people can sign up for, and who won each of them (matched by current number, or by name before 2008)
    norm = lambda v: " ".join(str(v).upper().replace("(SC)", "").replace("(ST)", "").split())
    seats_ac = cur[["State", "Constituency_No", "Constituency_Name"]].drop_duplicates(["State", "Constituency_No"])
    by_name = {(r.State, norm(r.Constituency_Name)): int(r.Constituency_No) for r in seats_ac.itertuples()}
    res = pd.read_excel(xl, "Results_by_Seat")
    mla = pd.read_excel(xl, "MLA_List").merge(res[key + ["Delimitation"]], on=key, how="left")
    winners = []
    for r in mla.itertuples():
        if pd.isna(r.Person_ID):
            continue
        current = str(r.Delimitation) != "pre-2008"
        no = int(r.Constituency_No) if current else by_name.get((r.State, norm(r.Constituency_Name)))
        if no is not None:
            winners.append(("AC", r.State, no, int(r.Year), r.Person_ID, _s(r.MLA_Name), _s(r.Party)))
    ls_res = pd.read_excel(xl, "PB_LokSabha_Results").rename(columns=LS_COLUMNS)
    all_ls = pd.read_excel(xl, "PB_LokSabha_Candidates").rename(columns=LS_COLUMNS)
    all_ls["vv"] = pd.to_numeric(all_ls["Votes"], errors="coerce")
    ls_state = lok_sabha_state(all_ls, pd.read_excel(xl, "All_People"))
    ls = all_ls[all_ls["Person_ID"].notna()].copy()
    ls_won = ls["Result"].eq("Won")
    mp_ids = set(ls.loc[ls_won, "Person_ID"])
    latest = ls_res[ls_res["Year"] == ls_res["Year"].max()]
    pc_by_name = {norm(r.Constituency): int(r.Seat_No) for r in latest.itertuples()}
    for r in ls[ls_won].itertuples():
        no = int(r.Seat_No) if int(r.Year) >= LS_FIRST_CURRENT_YEAR else pc_by_name.get(norm(r.Constituency))
        if no is not None:
            winners.append(("PC", ls_state, no, int(r.Year), r.Person_ID, _s(r.Candidate), _s(r.Party)))
    ls_mine = ls[ls["Person_ID"].isin(mp_ids)]
    lkey = ["Year", "Seat_No"]
    by_votes = all_ls.sort_values("vv", ascending=False).groupby(lkey)
    top2 = by_votes["vv"].apply(lambda v: list(v[:2])).to_dict()
    toppct = by_votes["Vote_Pct"].apply(lambda v: list(v[:2])).to_dict()
    contests = len(res) + len(ls_res)

    # ---- dashboard data: every contest (turnout, winning party) and the votes per party in it - no candidate names
    seat_contests, party_votes = [], []
    ckey = {}
    for r in res.to_dict("records"):
        cid = len(seat_contests) + 1
        ckey[(r["State"], int(r["Year"]), _n(r["Month"], int), r["Contest"], int(r["Constituency_No"]))] = cid
        seat_contests.append({"id": cid, "kind": "AC", "state": r["State"], "year": int(r["Year"]),
                              "month": _n(r["Month"], int), "contest": r["Contest"], "delimitation": str(r["Delimitation"]),
                              "seat_no": int(r["Constituency_No"]), "seat_name": _s(r["Constituency_Name"]),
                              "seat_type": _s(r["Constituency_Type"]), "district": _s(r["District"]),
                              "electors": _n(r["Electors"], int), "votes_cast": _n(r["Total_Votes"], int),
                              "turnout": _n(r["Turnout_%"]), "winner_party": _s(r["Winner_Party"])})
    for r in cand[["State", "Year", "Month", "Contest", "Constituency_No", "Party", "vv", "pp", "Person_ID"]].to_dict("records"):
        cid = ckey.get((r["State"], int(r["Year"]), _n(r["Month"], int), r["Contest"], int(r["Constituency_No"])))
        if cid is not None:
            party_votes.append({"contest_id": cid, "party": _s(r["Party"]) or "Unknown", "votes": _n(r["vv"], int),
                                "vote_share": _n(r["pp"]), "person_id": _s(r["Person_ID"])})
    lkey2 = {}
    for r in ls_res.to_dict("records"):
        cid = len(seat_contests) + 1
        lkey2[(int(r["Year"]), int(r["Seat_No"]))] = cid
        current = int(r["Year"]) >= LS_FIRST_CURRENT_YEAR
        seat_contests.append({"id": cid, "kind": "PC", "state": ls_state, "year": int(r["Year"]), "month": None,
                              "contest": "Bye-election" if "by-election" in str(r["Election"]) else "Lok Sabha",
                              "delimitation": "post-2008" if current else "pre-2008",
                              "seat_no": int(r["Seat_No"]), "seat_name": _s(r["Constituency"]),
                              "seat_type": _s(r["Seat_Type"]), "district": _s(r["District"]),
                              "electors": _n(r["Electors"], int), "votes_cast": _n(r["Total votes"], int),
                              "turnout": _n(r["Turnout %"]), "winner_party": _s(r["Winning party"])})
    for r in all_ls.to_dict("records"):
        cid = lkey2.get((int(r["Year"]), int(r["Seat_No"])))
        if cid is not None:
            party_votes.append({"contest_id": cid, "party": _s(r["Party"]) or "Unknown", "votes": _n(r["vv"], int),
                                "vote_share": _n(r["Vote_Pct"]), "person_id": _s(r["Person_ID"])})
    all_cont = pd.read_excel(settings.predictions_xlsx, "All_Contenders")
    forecasts = [{"state": r["state"], "seat_no": int(r["seat_no"]), "party": _s(r["party"]) or "Unknown",
                  "chance": float(r["chance_%"]), "person_id": _s(r["person_id"])} for r in all_cont.to_dict("records")]
    try:
        fac = pd.read_excel(settings.predictions_xlsx, "Factors")
    except ValueError:
        sys.exit(f"{pred_file} has no Factors sheet. Re-run  python main.py --no-server  first.")
    fac = fac[fac["person_id"].isin(ids)]
    factors = [{"person_id": r["person_id"], "state": r["state"], "seat_no": int(r["seat"]), "rank": int(r["rank"]),
                "factor": r["factor"], "effect": r["effect"], "size": float(r["size"]),
                "explanation": _s(r.get("explanation"))} for r in fac.to_dict("records")]
    # labels and bands the dashboard shows, read from the model's files instead of written into the code
    meta_settings = {"forecast_year": _n(info.get("forecast_year"), int), "test_year": test_year,
                     "confidence_leaning": _n(info.get("confidence_leaning")),
                     "confidence_likely": _n(info.get("confidence_likely")),
                     "data_source": _s(res["Source"].mode().iloc[0]) if res["Source"].notna().any() else None}

    with SessionLocal() as db:
        for r in careers.itertuples():
            db.merge(Person(person_id=r.Person_ID, state=r.State, name=_s(r.Name), sex=_s(r.Sex),
                            times_contested=int(r.Times_Contested), times_won=int(r.Times_Won),
                            win_rate=_n(r.Win_Rate), sitting_now=bool(r.Sitting_MLA_Now),
                            first_contest=_n(r.First_Contest, int), last_contest=_n(r.Last_Contest, int),
                            constituencies=_s(r.Constituencies), parties=_s(r.Parties), last_party=_s(r.Last_Party),
                            best_vote_share=_n(r.Best_Vote_Share), total_votes=_n(r.Total_Votes, int),
                            education=_s(r.Education), profession=_s(r.Profession)))
        db.commit()                     # people first: the other tables point to them
        for model in (Election, CurrentSeat, Prediction, Setting, Seat, SeatWinner, LokSabhaResult, MpPerson,
                      SeatPartyVote, SeatContest, SeatForecast, PersonFactor, WhatIfChance):
            db.execute(delete(model))
        db.execute(insert(SeatContest), seat_contests)
        db.execute(insert(SeatPartyVote), party_votes)
        db.execute(insert(SeatForecast), forecasts)
        if factors:
            db.execute(insert(PersonFactor), factors)
        db.add_all(Seat(kind="AC", state=r.State, no=int(r.Constituency_No), name=_s(r.Constituency_Name))
                   for r in seats_ac.itertuples())
        db.add_all(Seat(kind="PC", state=ls_state, no=int(r.Seat_No), name=_s(r.Constituency)) for r in latest.itertuples())
        db.add_all(SeatWinner(kind=k, state=st, seat_no=no, year=y, person_id=pid, name=n, party=pt)
                   for k, st, no, y, pid, n, pt in winners)
        for pid, g in ls_mine.groupby("Person_ID"):
            last = g.sort_values("Year").iloc[-1]
            db.add(MpPerson(person_id=pid, state=ls_state, name=_s(last["Candidate"]), sex=_s(last["Sex"]),
                            times_contested=len(g), times_won=int(g["Result"].eq("Won").sum()),
                            last_party=_s(last["Party"]), best_vote_share=_n(pd.to_numeric(g["Vote_Pct"], errors="coerce").max()),
                            total_votes=_n(g["vv"].sum(), int)))
        db.flush()
        for r in ls_mine.itertuples():
            k = (r.Year, r.Seat_No)
            v1, v2 = (top2.get(k, []) + [None, None])[:2]
            p1, p2 = (toppct.get(k, []) + [None, None])[:2]
            won_ = r.Result == "Won"
            mv = None if pd.isna(r.vv) or v1 is None else (r.vv - (v2 or 0) if won_ else r.vv - v1)
            mp_ = None if pd.isna(r.Vote_Pct) or p1 is None else (r.Vote_Pct - (p2 or 0) if won_ else r.Vote_Pct - p1)
            db.add(LokSabhaResult(person_id=r.Person_ID, year=int(r.Year), constituency_no=int(r.Seat_No),
                                  constituency_name=_s(r.Constituency), constituency_type=_s(r.Seat_Type), party=_s(r.Party),
                                  votes=_n(r.vv, int), vote_share=_n(r.Vote_Pct), position=_n(r.Position, int), won=won_,
                                  margin_votes=_n(mv, int), margin_pct=_n(mp_)))
        db.add_all(Election(person_id=r.Person_ID, state=r.State, year=int(r.Year), month=_n(r.Month, int),
                            contest=str(r.Contest), constituency_no=int(r.Constituency_No),
                            constituency_name=_s(r.Constituency_Name), constituency_type=_s(r.Constituency_Type),
                            party=_s(r.Party), votes=_n(r.vv, int), vote_share=_n(r.pp), position=_n(r.Position, int),
                            won=bool(r.Won) if not pd.isna(r.Won) else False,
                            margin_votes=_n(r.mv, int), margin_pct=_n(r.mp), age=_n(r.Age, int)) for r in mine.itertuples())
        db.add_all(CurrentSeat(person_id=r.Person_ID, state=r.State, assembly_elected=int(r.Assembly_Elected),
                               constituency_no=int(r.Constituency_No), constituency_name=_s(r.Constituency_Name),
                               constituency_type=_s(r.Constituency_Type), party=_s(r.Party),
                               elected_in=_s(r.Elected_In), votes=_n(r.Votes, int), margin=_n(r.Margin, int))
                   for r in cur.itertuples())
        db.add_all(Prediction(person_id=r.person_id, state=r.state, seat_no=int(r.seat_no), seat_name=_s(r.seat_name),
                                  party=_s(r.party), chance=float(r.chance), rank=int(r.rank), contenders=int(r.n),
                                  confidence=conf.get((r.state, int(r.seat_no)))) for r in pred.itertuples())
        db.add(Setting(key="model_accuracy_overall", value=str(overall)))
        db.add(Setting(key="model_comparison", value=json.dumps(comparison)))
        for k in ("what_if_min", "what_if_max", "what_if_step", "chosen_model"):
            if info.get(k) is not None:
                db.add(Setting(key=k, value=str(info[k])))
        mine_wi = what_if[what_if["person_id"].isin(ids)]
        db.add_all(WhatIfChance(person_id=str(r["person_id"]), swing=int(r["swing"]), chance=float(r["chance_%"]))
                   for r in mine_wi.to_dict("records"))
        db.add(Setting(key="contests_covered", value=str(contests)))
        for k, v in meta_settings.items():
            if v is not None:
                db.add(Setting(key=k, value=str(v)))
        for s, v in acc.items():
            db.add(Setting(key=f"model_accuracy:{s}", value=str(v)))
        db.commit()

    print(f"MLAs (people who won at least once): {len(careers):,}")
    print(f"Elections they fought:               {len(mine):,}")
    print(f"Sitting MLAs (current seats):        {len(cur):,}")
    print(f"{meta_settings['forecast_year']} forecasts for these MLAs:       {len(pred):,}")
    print(f"Contests covered (assembly + {ls_state} Lok Sabha): {contests:,}")
    print(f"{ls_state} MPs (Lok Sabha winners):      {len(mp_ids):,}")
    print(f"Seat contests / party vote rows:     {len(seat_contests):,} / {len(party_votes):,}")
    print(f"Forecast contender rows / factor rows: {len(forecasts):,} / {len(factors):,}")
    print(f"Seat-call bands (lead, pts):         Leaning > {meta_settings['confidence_leaning']}, Likely > {meta_settings['confidence_likely']}")
    print(f"Model accuracy, {test_year} test:           {overall}% of seats overall; " +
          ", ".join(f"{s} {v}%" for s, v in acc.items()))


if __name__ == "__main__":
    main()
