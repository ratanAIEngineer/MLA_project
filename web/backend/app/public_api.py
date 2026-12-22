"""Public prediction data for the home page: no login, and no account data of any kind.

Everything here comes from the model's output files (the predictions workbook, model_results.xlsx) and the imported
election results. No response holds an email, username, sign-up, login or account count. Responses are cached for
5 minutes and each IP address may make 60 requests a minute.
"""
import json
import threading
import time
from collections import defaultdict, deque

import pandas as pd
from fastapi import APIRouter, Depends, HTTPException, Request, Response
from sqlalchemy import select

from . import admin_data as ad
from . import security as sec
from .db import get_db
from .models import Election, Person, SeatContest

router = APIRouter(prefix="/api/public")

CACHE_SECONDS = 300
RATE_PER_MINUTE = 60
_cache: dict = {}
_hits: dict[str, deque] = defaultdict(deque)
_lock = threading.Lock()


def _m():
    from . import main             # shared helpers live in main.py (imported lazily: main imports this module)
    return main


def rate_limit(request: Request):
    ip, now = sec.client_ip(request), time.monotonic()
    with _lock:
        q = _hits[ip]
        while q and now - q[0] > 60:
            q.popleft()
        if len(q) >= RATE_PER_MINUTE:
            raise HTTPException(429, "Too many requests. Please wait a minute and try again.")
        q.append(now)
        if len(_hits) > 10000:                       # forget idle addresses
            for k in [k for k, v in _hits.items() if not v or now - v[-1] > 60]:
                _hits.pop(k, None)


def cached(key: tuple, build):
    """Cache per (endpoint, args) for 5 minutes, and again whenever the prediction file changes."""
    stamp = ad._stamp(ad.settings.predictions_xlsx), ad._stamp(ad.settings.model_results_xlsx)
    now = time.monotonic()
    hit = _cache.get(key)
    if hit and hit[0] == stamp and now - hit[1] < CACHE_SECONDS:
        return hit[2]
    value = build()
    _cache[key] = (stamp, now, value)
    return value


def _public(response: Response):
    response.headers["Cache-Control"] = f"public, max-age={CACHE_SECONDS}"


def _num(v, nd=1):
    return None if v is None or pd.isna(v) else round(float(v), nd)


def _state(db, state: str) -> str | None:
    st = _m()._state_arg(state)
    if st is not None and st not in ad.states():
        raise HTTPException(400, "Unknown state")
    return st


# plain-English names for the model's inputs (About the Model page)
FEATURE_LABELS = {
    "age": "Candidate's age", "age_missing": "Age not recorded", "n_cand": "Number of candidates in the seat",
    "prev_contests": "Candidate's past contests", "prev_wins": "Candidate's past wins", "prev_win_rate": "Candidate's past win rate",
    "won_last": "Candidate won last time", "last_vote_share": "Candidate's vote share last time",
    "last_position": "Candidate's finishing place last time", "years_since_last": "Years since the candidate last stood",
    "contested_seat_before": "Stood in this seat before", "won_seat_before": "Won this seat before",
    "is_sitting_mla": "Sitting MLA of this seat", "is_sitting_mla_any_seat": "Sitting MLA of any seat",
    "is_independent": "Independent candidate", "switched_party": "Candidate changed party",
    "party_held_seat": "Party holds this seat", "party_contested_seat_last": "Party stood in this seat last time",
    "party_seat_vote_share_last": "Party's vote share in this seat last time",
    "party_state_vote_share_last": "Party's vote share in the state last time",
    "party_state_seat_share_last": "Party's seat share in the state last time",
    "party_largest_last": "Party was the largest last time", "party_group": "Party (main parties named, rest grouped)",
    "party_type": "Party type (national, state, other)", "seat_type": "Seat type (General, SC, ST)", "sex": "Candidate's sex",
    "state_reelects_largest_rate": "How often the state re-elects its largest party",
    "largest_x_reelect_rate": "Largest party, weighted by the state's re-election habit",
}


# ---------------------------------------------------------------- builders (one per card)
def _overview(db) -> dict:
    m = _m()
    d = ad.data()
    s = d["seats"]
    running = int(sum(d["sitting_running"].values()))
    won = int(s["Is_Sitting_MLA"].astype(bool).sum())
    hf = m.admin_holds_flips("All", a=None, db=db)
    known = hf["hold"] + hf["change"]
    return {"forecast_year": m._num_setting(db, "forecast_year", int), "total_seats": int(len(s)),
            "states": ad.states(), "toss_ups": int((s["Confidence"] == "Toss-up").sum()),
            "sitting": {"predicted_to_win": won, "running": running,
                        "pct": round(100 * won / running, 1) if running else None},
            "change": {"seats": hf["change"], "of": known, "pct": round(100 * hf["change"] / known, 1) if known else None,
                       "last_years": hf["last_years"]}}


def _closest(n=3) -> list[dict]:
    s = ad.data()["seats"].nsmallest(n, "Lead_%")
    return [{"state": r["State"], "seat_no": int(r["Seat_No"]), "seat": r["Constituency"], "party": r["Party"],
             "chance": _num(r["Chance_%"]), "runner_up_party": None if pd.isna(r["Runner_Up_Party"]) else r["Runner_Up_Party"],
             "runner_up_chance": _num(r["Runner_Up_Chance_%"]), "lead": _num(r["Lead_%"])} for _, r in s.iterrows()]


def _state_leaders(db) -> list[dict]:
    m = _m()
    out = []
    for st in ad.states():
        ps = m.admin_party_seats(st, a=None, db=db)
        rows = sorted(ps["rows"], key=lambda r: (-r["predicted_seats"], -r["expected_seats"]))
        top = rows[0]
        out.append({"state": st, "party": top["party"], "predicted_seats": top["predicted_seats"],
                    "expected_seats": top["expected_seats"], "last_seats": top["last_seats"],
                    "change": top["predicted_seats"] - top["last_seats"], "total_seats": ps["total_seats"],
                    "last_years": ps["last_years"]})
    return out


def _states_card(db) -> dict:
    """Leading party in each state, plus the same figures for all states together."""
    ps = _m().admin_party_seats("All", a=None, db=db)
    top = sorted(ps["rows"], key=lambda r: (-r["predicted_seats"], -r["expected_seats"]))[0]
    return {"rows": _state_leaders(db),
            "all": {"state": "All states", "party": top["party"], "predicted_seats": top["predicted_seats"],
                    "expected_seats": top["expected_seats"], "last_seats": top["last_seats"],
                    "change": top["predicted_seats"] - top["last_seats"], "total_seats": ps["total_seats"],
                    "last_years": ps["last_years"]}}


def _at_risk(n=10) -> dict:
    c = ad.data()["contenders"]
    risk = c[c["is_sitting_mla"].astype(bool) & (c["rank"] != 1)].sort_values(["chance_%", "state", "seat_no"])
    rows = [{"name": r["candidate"], "state": r["state"], "seat_no": int(r["seat_no"]), "seat": r["seat_name"],
             "party": r["party"], "chance": _num(r["chance_%"]), "rank": int(r["rank"])}
            for _, r in risk.head(n).iterrows()]
    return {"total": int(len(risk)), "rows": rows}


def _by_elections(db, n=12) -> list[dict]:
    rows = db.execute(select(Election, Person.name).join(Person, Person.person_id == Election.person_id)
                      .where(Election.won, Election.contest.ilike("bye%"))
                      .order_by(Election.year.desc(), Election.month.desc().nulls_last(), Election.id.desc())
                      .limit(n)).all()
    return [{"year": e.year, "state": e.state, "seat_no": e.constituency_no, "seat": e.constituency_name,
             "winner": name, "party": e.party, "margin_pct": _num(e.margin_pct)} for e, name in rows]


def _timeline(db) -> dict:
    rows = db.execute(select(SeatContest.state, SeatContest.year, SeatContest.contest)
                      .where(SeatContest.kind == "AC").distinct()).all()
    out: dict[str, dict] = {}
    for st, year, contest in rows:
        e = out.setdefault(st, {"general": set(), "bye": set()})
        e["bye" if contest.lower().startswith("bye") else "general"].add(int(year))
    fy = _m()._num_setting(db, "forecast_year", int)
    return {"forecast_year": fy, "states": {st: {"general": sorted(v["general"]), "bye": sorted(v["bye"] - v["general"])}
                                            for st, v in sorted(out.items())}}


def _accuracy(db) -> dict:
    m = _m()
    acc = ad.data()["accuracy"]
    conf = m.admin_confidence("All", a=None, db=db)
    tests = [{"year": y, "seats_correct_pct": v["overall"], "seats": v["seats"], "by_state": v["by_state"]}
             for y, v in sorted(acc.items(), reverse=True)]
    return {"tests": tests, "model": m._setting(db, "chosen_model"),
            "average_pct": round(sum(t["seats_correct_pct"] for t in tests) / len(tests), 1) if tests else None,
            "confidence": conf["rows"], "bands": conf["bands"], "total": conf["total"]}


# ---------------------------------------------------------------- endpoints
PUBLIC = [Depends(rate_limit)]


@router.get("/overview", dependencies=PUBLIC)
def overview(response: Response, db=Depends(get_db)):
    _public(response)
    return cached(("overview",), lambda: _overview(db))


@router.get("/party-seats", dependencies=PUBLIC)
def party_seats(response: Response, state: str = "All", db=Depends(get_db)):
    st = _state(db, state)
    _public(response)
    return cached(("party-seats", st), lambda: _m().admin_party_seats(st or "All", a=None, db=db))


@router.get("/confidence", dependencies=PUBLIC)
def confidence(response: Response, state: str = "All", db=Depends(get_db)):
    st = _state(db, state)
    _public(response)
    return cached(("confidence", st), lambda: _m().admin_confidence(st or "All", a=None, db=db))


@router.get("/holds-changes", dependencies=PUBLIC)
def holds_changes(response: Response, state: str = "All", db=Depends(get_db)):
    st = _state(db, state)
    _public(response)
    return cached(("holds", st), lambda: _m().admin_holds_flips(st or "All", a=None, db=db))


@router.get("/seat-share", dependencies=PUBLIC)
def seat_share(response: Response, db=Depends(get_db)):
    """Each party's share of the forecast expected seats (all states)."""
    def build():
        p = ad.party_table(None).sort_values("Expected_Seats", ascending=False)
        total = float(p["Expected_Seats"].sum())
        return {"total_expected": round(total, 1), "rows": [
            {"party": r.Party, "expected_seats": round(float(r.Expected_Seats), 1), "predicted_seats": int(r.Predicted_Seats),
             "share_pct": round(100 * float(r.Expected_Seats) / total, 1) if total else None}
            for r in p.itertuples(index=False)]}
    _public(response)
    return cached(("share",), build)


@router.get("/closest", dependencies=PUBLIC)
def closest(response: Response):
    _public(response)
    return cached(("closest",), lambda: {"rows": _closest()})


@router.get("/states", dependencies=PUBLIC)
def states(response: Response, db=Depends(get_db)):
    _public(response)
    return cached(("states",), lambda: _states_card(db))


@router.get("/at-risk", dependencies=PUBLIC)
def at_risk(response: Response):
    _public(response)
    return cached(("at-risk",), _at_risk)


@router.get("/by-elections", dependencies=PUBLIC)
def by_elections(response: Response, db=Depends(get_db)):
    _public(response)
    return cached(("bye",), lambda: {"rows": _by_elections(db)})


@router.get("/timeline", dependencies=PUBLIC)
def timeline(response: Response, db=Depends(get_db)):
    _public(response)
    return cached(("timeline",), lambda: _timeline(db))


@router.get("/accuracy", dependencies=PUBLIC)
def accuracy(response: Response, db=Depends(get_db)):
    _public(response)
    return cached(("accuracy",), lambda: _accuracy(db))


@router.get("/home", dependencies=PUBLIC)
def home(response: Response, state: str = "All", db=Depends(get_db)):
    """Everything the home page shows, in one request."""
    st = _state(db, state)
    _public(response)
    return {"overview": cached(("overview",), lambda: _overview(db)),
            "party_seats": cached(("party-seats", st), lambda: _m().admin_party_seats(st or "All", a=None, db=db)),
            "seat_share": seat_share(response, db),
            "closest": cached(("closest",), lambda: {"rows": _closest()}),
            "states": cached(("states",), lambda: _states_card(db)),
            "at_risk": cached(("at-risk",), _at_risk),
            "by_elections": cached(("bye",), lambda: {"rows": _by_elections(db)}),
            "timeline": cached(("timeline",), lambda: _timeline(db)),
            "accuracy": cached(("accuracy",), lambda: _accuracy(db)),
            "party_colours": _m()._party_colours()}


def _seat_rows(st, party, confidence, q, sort, order):
    m = _m()
    s = ad.seats_for(st)
    if party:
        s = s[s["Party"] == party]
    if confidence:
        if confidence not in ad.CONFIDENCE_ORDER:
            raise HTTPException(400, "Unknown confidence")
        s = s[s["Confidence"] == confidence]
    q = q.strip()[:60]
    if q:
        s = s[s["Constituency"].str.contains(q, case=False, regex=False)
              | s["Predicted_MLA"].str.contains(q, case=False, regex=False)
              | (s["Seat_No"].astype(str) == q)]
    s = s.assign(_conf=s["Confidence"].map({c: i for i, c in enumerate(ad.CONFIDENCE_ORDER)}))
    return s.sort_values(m.SEAT_SORTS.get(sort, m.SEAT_SORTS["state"]), ascending=order != "desc", kind="stable")


def _public_seat(r) -> dict:
    rec = ad.seat_record(r)
    rec.pop("person_id", None)
    rec.pop("runner_up", None)                     # the table shows the runner-up party only
    return rec


@router.get("/seats", dependencies=PUBLIC)
def seats(response: Response, state: str = "All", party: str = "", confidence: str = "", sitting: str = "",
          q: str = "", sort: str = "state", order: str = "asc", page: int = 1, size: int = 25, format: str = "json",
          db=Depends(get_db)):
    """Every seat's prediction, searchable; format=csv downloads the filtered rows."""
    m = _m()
    st = _state(db, state)
    s = _seat_rows(st, party, confidence, q, sort, order)
    if sitting == "lose":                          # seats whose sitting MLA is predicted to lose
        c = ad.data()["contenders"]
        lose = c[c["is_sitting_mla"].astype(bool) & (c["rank"] != 1)]
        keys = set(zip(lose["state"], lose["seat_no"].astype(int)))
        s = s[[(a, int(b)) in keys for a, b in zip(s["State"], s["Seat_No"])]]
    if format == "csv":
        import csv
        import io
        cols = [(k, h) for k, h in m.CSV_COLUMNS if k != "runner_up"]
        buf = io.StringIO()
        w = csv.writer(buf)
        w.writerow([h for _, h in cols])
        for _, r in s.iterrows():
            rec = _public_seat(r)
            w.writerow([m._csv_cell(rec[k]) for k, _ in cols])
        name = f"seat_predictions_{m._setting(db, 'forecast_year', '')}_{m._slug(st or 'all')}.csv"
        return Response("\ufeff" + buf.getvalue(), media_type="text/csv; charset=utf-8",
                        headers={"Content-Disposition": f'attachment; filename="{name}"',
                                 "Cache-Control": f"public, max-age={CACHE_SECONDS}"})
    _public(response)
    size = max(10, min(size, 100))
    total = int(len(s))
    pages = max(1, -(-total // size))
    page = max(1, min(page, pages))
    rows = [_public_seat(r) for _, r in s.iloc[(page - 1) * size: page * size].iterrows()]
    return {"total": total, "page": page, "pages": pages, "size": size, "rows": rows,
            "parties": sorted(ad.seats_for(st)["Party"].dropna().unique()), "states": ad.states(),
            "confidences": list(ad.CONFIDENCE_ORDER)}


@router.get("/states-detail", dependencies=PUBLIC)
def states_detail(response: Response, db=Depends(get_db)):
    """One card per state: forecast seats by party and confidence counts."""
    def build():
        m = _m()
        out = []
        for st in ad.states():
            ps = m.admin_party_seats(st, a=None, db=db)
            conf = m.admin_confidence(st, a=None, db=db)
            out.append({"state": st, "total_seats": ps["total_seats"], "last_years": ps["last_years"],
                        "parties": [r for r in ps["rows"] if r["predicted_seats"] or r["expected_seats"] >= 0.5 or r["last_seats"]],
                        "confidence": conf["rows"]})
        return {"rows": out, "forecast_year": m._num_setting(db, "forecast_year", int)}
    _public(response)
    return cached(("states-detail",), build)


@router.get("/model", dependencies=PUBLIC)
def model_info(response: Response, db=Depends(get_db)):
    """About the Model: back-test table per state and year, and the features the model uses most."""
    def build():
        mp = ad.settings.model_results_xlsx
        tests, features = [], []
        if mp.exists():
            mb = pd.read_excel(mp, sheet_name=["chosen_models", "backtest_by_state", "feature_importance"])
            chosen = dict(zip(mb["chosen_models"]["state"], mb["chosen_models"]["chosen_model"]))
            bt = mb["backtest_by_state"]
            bt = bt[bt["model"] == bt["state"].map(chosen)]
            tests = [{"state": r["state"], "test": r["test"], "model": r["model"],
                      "seat_accuracy_pct": _num(r["seat_accuracy_%"]), "roc_auc": _num(r["roc_auc"], 3)}
                     for _, r in bt.iterrows()]
            fi = mb["feature_importance"].groupby("feature", as_index=False)["importance"].mean()
            total = float(fi["importance"].clip(lower=0).sum()) or 1.0
            features = [{"feature": r.feature, "label": FEATURE_LABELS.get(r.feature, r.feature.replace("_", " ").capitalize()),
                         "importance": _num(r.importance, 4), "share_pct": _num(100 * max(r.importance, 0) / total)}
                        for r in fi.sort_values("importance", ascending=False).head(10).itertuples(index=False)]
        return {"tests": tests, "features": features, "overall": _accuracy(db)["tests"],
                "chosen_models": [{"state": k, "model": v} for k, v in sorted(_chosen().items())],
                "forecast_year": _m()._num_setting(db, "forecast_year", int)}
    _public(response)
    return cached(("model",), build)


# plain-English labels for the new seat-history and party-momentum inputs
FEATURE_LABELS.update({
    "years_since_first": "Years since the candidate first stood", "contested_other_seat_last": "Stood in another seat last time",
    "party_state_vote_share_change": "Party's state vote share change (last two elections)",
    "party_district_vote_share_last": "Party's vote share in the district last time",
    "state_largest_kept_share_last": "Seats the largest party kept last time", "seat_party_changes": "Times the seat changed party",
    "seat_holder_streak": "Elections in a row the seat's party has held it", "seat_last_margin": "Winning margin in the seat last time",
    "seat_last_turnout": "Turnout in the seat last time", "seat_turnout_change": "Turnout change in the seat", "state": "State",
})


def _comparison(db) -> dict:
    """The model comparison (no account data): every model and baseline on the same back-tests."""
    raw = _m()._setting(db, "model_comparison")
    if not raw:
        return {"available": False}
    c = json.loads(raw)
    chosen = c["chosen_model"]

    def pct(v):
        return None if v is None else round(100 * float(v), 1)

    rows = [{"model": r["model"], "kind": r["kind"], "chosen": r["model"] == chosen,
             "by_year": {str(y): pct(r.get(f"seat_acc_{y}")) for y in c["test_years"]},
             "seat_accuracy": pct(r["seat_accuracy"]), "top2_accuracy": pct(r["top2_accuracy"]),
             "roc_auc": _num(r.get("roc_auc"), 3), "log_loss": _num(r.get("log_loss"), 3), "brier": _num(r.get("brier"), 4),
             "seat_total_error": _num(r.get("seat_total_error"))} for r in c["summary"]]
    rows.sort(key=lambda r: (r["kind"] != "model", -(r["seat_accuracy"] or 0)))
    calib = [{"test_year": int(k.split("|")[1]), "bins": [{"predicted": pct(b["predicted"]), "observed": pct(b["observed"]),
                                                           "n": int(b["n"])} for b in v]}
             for k, v in sorted(c["calibration"].items())]
    fi = [r for r in c["feature_importance"] if r["importance"] is not None]
    total = sum(max(r["importance"], 0) for r in fi) or 1.0
    features = [{"feature": r["feature"], "label": FEATURE_LABELS.get(r["feature"], r["feature"].replace("_", " ").capitalize()),
                 "share_pct": _num(100 * max(r["importance"], 0) / total)} for r in fi[:12]]
    return {"available": True, "chosen_model": chosen, "reason": c["reason"], "test_years": c["test_years"],
            "rows": rows, "calibration": calib, "features": features, "generated_at": c.get("generated_at")}


@router.get("/model-comparison", dependencies=PUBLIC)
def model_comparison(response: Response, db=Depends(get_db)):
    """About the Model: the comparison table, calibration and feature importance of the chosen model."""
    _public(response)
    return cached(("model-comparison",), lambda: _comparison(db))


def _chosen() -> dict:
    mp = ad.settings.model_results_xlsx
    if not mp.exists():
        return {}
    c = pd.read_excel(mp, sheet_name="chosen_models")
    return dict(zip(c["state"], c["chosen_model"]))
