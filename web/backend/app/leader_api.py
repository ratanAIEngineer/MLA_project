"""Leaders: accounts created only by the super admin, each allowed one or more states.

A leader can search the MLAs and next-election contenders of their allowed states and open the same read-only
prediction report an MLA sees for themselves. A person outside the allowed states is answered with 404, as if they
did not exist. No leader response holds account data of anyone (no emails, usernames, password or login info, account
status): only election and prediction data. Every report view and download is written to the audit log, which the
leader sees as Recent activity and the super admin sees in Activity.

Imported by main.py after its helpers are defined (it reuses them), so import app.main, not this module, first.
"""
import csv
import io
import re
import threading
import time
from collections import defaultdict, deque
from datetime import datetime, timezone
from types import SimpleNamespace

from fastapi import APIRouter, Depends, HTTPException, Query, Request, Response
from pydantic import BaseModel, Field
from sqlalchemy import delete, func, select

from . import admin_data as ad
from . import security as sec
from .db import get_db
from .main import (EMAIL_RE, PERSON_ID_RE, ChangePasswordIn, _audit, _bands, _confidence, _csv_cell, _last_general,
                   _latest, _load_admin_session, _load_leader_session, _load_session, _num_setting, _party_colours,
                   _slug, _start_leader_session, _states, _tokens, build_dashboard, csrf_check, current_admin,
                   leader_actor, password_problem, title_case)
from .models import (AdminSession, AuditLog, CurrentSeat, Election, Leader, LeaderSession, LeaderWatch, Person,
                     Prediction, SeatForecast, User)

router = APIRouter(prefix="/api/leader")
admin_router = APIRouter(prefix="/api/admin/leaders")

SEARCH_MIN, SEARCH_MAX_LEN, SEARCH_RESULTS = 2, 80, 20
WATCHLIST_MAX = 50
RATE_PER_MINUTE = 120            # all leader requests, per leader
SEARCH_PER_MINUTE = 60           # searches (typed live), per leader
ACTIVITY_ROWS = 30
ALL = "*"

_hits: dict[str, deque] = defaultdict(deque)
_lock = threading.Lock()


# ---------------------------------------------------------------- session, rate limit
def current_leader(request: Request, db=Depends(get_db)) -> Leader:
    s = _load_leader_session(request, db)
    leader = db.get(Leader, s.leader_id) if s else None
    if leader is None or leader.status != "active":
        if _load_session(request, db) is not None or _load_admin_session(request, db) is not None:
            raise HTTPException(403, "Not allowed")
        raise HTTPException(401, "Leader login required")
    return leader


def _limit(key: str, per_minute: int):
    now = time.monotonic()
    with _lock:
        q = _hits[key]
        while q and now - q[0] > 60:
            q.popleft()
        if len(q) >= per_minute:
            raise HTTPException(429, "Too many requests. Please wait a minute and try again.")
        q.append(now)


def ready_leader(leader: Leader = Depends(current_leader)) -> Leader:
    """A leader with their own password (not the temporary one), within the request limit."""
    _limit(f"all:{leader.id}", RATE_PER_MINUTE)
    if leader.must_change:
        raise HTTPException(403, "Choose a new password first.")
    return leader


def allowed_states(db, leader: Leader) -> list[str]:
    known = _states(db)
    if leader.states == ALL:
        return known
    want = set(leader.states.split("|"))
    return [s for s in known if s in want]


def _person_in_scope(db, leader: Leader, person_id: str) -> Person:
    p = db.get(Person, person_id) if PERSON_ID_RE.match(person_id or "") else None
    if p is None or p.state not in allowed_states(db, leader):
        raise HTTPException(404, "No such MLA")
    return p


def _state_in_scope(db, leader: Leader, state: str) -> str:
    states = allowed_states(db, leader)
    if not states:
        raise HTTPException(404, "No states are assigned to this account.")
    if not state:
        return states[0]
    if state not in states:
        raise HTTPException(404, "No such state")
    return state


def _iso(t: datetime | None) -> str | None:
    return t.isoformat(timespec="seconds") if t else None


def _predictions_time() -> datetime | None:
    stamp = ad._stamp(ad.settings.predictions_xlsx)
    return datetime.fromtimestamp(stamp / 1e9, timezone.utc).replace(tzinfo=None) if stamp else None


# ---------------------------------------------------------------- the leader's own account
@router.get("/me")
def leader_me(leader: Leader = Depends(current_leader), db=Depends(get_db)):
    _limit(f"all:{leader.id}", RATE_PER_MINUTE)
    words = [w for w in re.split(r"\s+", leader.full_name.strip()) if w]
    initials = "".join(w[0] for w in (words[:1] + words[1:][-1:])).upper() or "L"
    return {"full_name": leader.full_name, "initials": initials, "must_change": leader.must_change,
            "states": allowed_states(db, leader), "all_states": leader.states == ALL,
            "forecast_year": _num_setting(db, "forecast_year", int)}


@router.post("/change-password", dependencies=[Depends(csrf_check)])
def leader_change_password(body: ChangePasswordIn, request: Request, response: Response,
                           leader: Leader = Depends(current_leader), db=Depends(get_db)):
    problem = password_problem(body.password, body.confirm)
    if problem:
        raise HTTPException(400, problem)
    leader.password_hash = sec.hash_secret(body.password)
    leader.must_change = False
    db.execute(delete(LeaderSession).where(LeaderSession.leader_id == leader.id))      # sign out everywhere
    db.commit()
    csrf = _start_leader_session(db, response, leader.id)
    _audit(db, leader_actor(leader), "leader_change_password", None, request)
    return {"status": "ok", "csrf": csrf}


@router.get("/notifications")
def leader_notifications(leader: Leader = Depends(ready_leader)):
    """Real events only: new predictions imported since the leader last opened the bell."""
    t = _predictions_time()
    seen = leader.seen_at or leader.created_at
    events = [{"kind": "predictions", "at": _iso(t), "text": "New predictions were imported"}] if t and t > seen else []
    return {"count": len(events), "events": events}


@router.post("/notifications/seen", dependencies=[Depends(csrf_check)])
def leader_notifications_seen(leader: Leader = Depends(ready_leader), db=Depends(get_db)):
    leader.seen_at = sec.now()
    db.commit()
    return {"status": "ok"}


# ---------------------------------------------------------------- people in the allowed states
def _best_predictions(db, states: list[str]) -> dict[str, Prediction]:
    best: dict[str, Prediction] = {}
    for r in db.scalars(select(Prediction).where(Prediction.state.in_(states))):
        if r.person_id not in best or r.chance > best[r.person_id].chance:
            best[r.person_id] = r
    return best


def _seat_chances(db, states: list[str]) -> dict[tuple, list[tuple[float, str | None]]]:
    out: dict[tuple, list] = defaultdict(list)
    for f in db.scalars(select(SeatForecast).where(SeatForecast.state.in_(states))):
        out[(f.state, f.seat_no)].append((f.chance, f.person_id))
    for v in out.values():
        v.sort(key=lambda x: -x[0])
    return out


def _call(pred: Prediction | None, chances: dict, bands) -> dict:
    """Forecast chance, lead over the strongest other contender and the model's call (Likely / Leaning / Toss-up)."""
    if pred is None:
        return {"chance": None, "rank": None, "lead": None, "call": None, "ahead": None, "forecast_seat": None}
    others = [c for c, pid in chances.get((pred.state, pred.seat_no), []) if pid != pred.person_id]
    lead = pred.chance - (others[0] if others else 0.0)
    ahead = pred.rank == 1
    conf = pred.confidence if ahead and pred.confidence else _confidence(bands, abs(lead))
    return {"chance": round(pred.chance, 1), "rank": pred.rank, "lead": round(lead, 1), "call": conf, "ahead": ahead,
            "forecast_seat": {"no": pred.seat_no, "name": title_case(pred.seat_name)}}


def _sitting_rows(db, state: str) -> list[dict]:
    """Every sitting MLA of one state with their forecast chance and their last general-election vote share."""
    seats = db.scalars(select(CurrentSeat).where(CurrentSeat.state == state).order_by(CurrentSeat.constituency_no)).all()
    ids = [c.person_id for c in seats]
    names = dict(db.execute(select(Person.person_id, Person.name).where(Person.person_id.in_(ids))).all()) if ids else {}
    best = _best_predictions(db, [state])
    chances = _seat_chances(db, [state])
    bands = _bands(db)
    last_share: dict[str, tuple] = {}
    if ids:
        for e in db.scalars(select(Election).where(Election.person_id.in_(ids), Election.contest == "General")
                            .order_by(Election.year, Election.month)):
            last_share[e.person_id] = (e.year, None if e.vote_share is None else round(e.vote_share, 1))
    rows = []
    for c in seats:
        yr, share = last_share.get(c.person_id, (None, None))
        rows.append({"person_id": c.person_id, "name": title_case(names.get(c.person_id, "")), "party": c.party,
                     "seat_no": c.constituency_no, "seat": title_case(c.constituency_name), "state": state,
                     "last_year": yr, "last_vote_share": share, **_call(best.get(c.person_id), chances, bands)})
    return rows


@router.get("/search")
def leader_search(q: str = Query("", max_length=SEARCH_MAX_LEN), leader: Leader = Depends(ready_leader),
                  db=Depends(get_db)):
    """Sitting MLAs and next-election contenders of the allowed states, by name or seat (name or number)."""
    _limit(f"search:{leader.id}", SEARCH_PER_MINUTE)
    text = q.strip()
    if len(text) < SEARCH_MIN:
        raise HTTPException(422, f"Type at least {SEARCH_MIN} characters")
    states = allowed_states(db, leader)
    if not states:
        return {"rows": []}
    words, digits = _tokens(text), re.findall(r"\d+", text)
    best = _best_predictions(db, states)
    sitting = {c.person_id: c for c in db.scalars(select(CurrentSeat).where(CurrentSeat.state.in_(states)))}
    ids = set(best) | set(sitting)
    people = {p.person_id: p for p in db.scalars(select(Person).where(Person.person_id.in_(ids)))} if ids else {}
    out = []
    for pid, p in people.items():
        cs, pr = sitting.get(pid), best.get(pid)
        seat_no = cs.constituency_no if cs else pr.seat_no if pr else None
        seat = cs.constituency_name if cs else pr.seat_name if pr else ""
        hay = " ".join(_tokens(f"{p.name} {seat}"))
        if not words and not digits:
            continue
        if any(w not in hay for w in words) or any(int(d) != seat_no for d in digits):
            continue
        starts = any(t.startswith(words[0]) for t in _tokens(p.name)) if words else True
        out.append((0 if starts else 1, 0 if cs else 1, -(pr.chance if pr else 0), p.name, {
            "person_id": pid, "name": title_case(p.name), "party": (cs.party if cs else None) or (pr.party if pr else None)
            or p.last_party, "seat_no": seat_no, "seat": title_case(seat), "state": p.state, "sitting": cs is not None,
            "chance": round(pr.chance, 1) if pr else None}))
    out.sort(key=lambda x: x[:4])
    return {"rows": [x[4] for x in out[:SEARCH_RESULTS]]}


@router.get("/mlas")
def leader_mlas(state: str = "", leader: Leader = Depends(ready_leader), db=Depends(get_db)):
    st = _state_in_scope(db, leader, state)
    watched = set(db.scalars(select(LeaderWatch.person_id).where(LeaderWatch.leader_id == leader.id)))
    rows = _sitting_rows(db, st)
    for r in rows:
        r["watched"] = r["person_id"] in watched
    return {"state": st, "rows": rows}


# ---------------------------------------------------------------- one state's overview
@router.get("/overview")
def leader_overview(state: str = "", leader: Leader = Depends(ready_leader), db=Depends(get_db)):
    st = _state_in_scope(db, leader, state)
    seats = ad.seats_for(st)
    total = int(len(seats))
    majority = total // 2 + 1
    prev: dict[str, int] = {}
    years = set()
    for (sst, _no), (yr, party) in _last_general(db).items():
        if sst == st and party:
            prev[party] = prev.get(party, 0) + 1
            years.add(yr)
    vs_year = max(years) if years else None
    table = ad.party_table(st)
    pred = {str(r.Party): int(r.Predicted_Seats) for r in table.itertuples(index=False)}
    order = sorted(pred, key=lambda k: (-pred[k], -prev.get(k, 0), k))

    def party_kpi(i):
        if len(order) <= i:
            return None
        k = order[i]
        n, before = pred[k], prev.get(k)
        return {"party": k, "seats": n, "pct": round(100 * n / total, 1) if total else None,
                "prev_seats": before, "change": None if before is None else n - before}

    lead, second = party_kpi(0), party_kpi(1)
    parties = sorted(set(pred) | set(prev), key=lambda k: (-pred.get(k, 0), -prev.get(k, 0), k))
    seat_rows = [{"no": int(r["Seat_No"]), "name": title_case(r["Constituency"]), "party": r["Party"],
                  "winner": title_case(r["Predicted_MLA"]), "person_id": r["person_id"],
                  "chance": None if r["Chance_%"] != r["Chance_%"] else round(float(r["Chance_%"]), 1),
                  "lead": None if r["Lead_%"] != r["Lead_%"] else round(float(r["Lead_%"]), 1),
                  "runner_up_party": r["Runner_Up_Party"] if isinstance(r["Runner_Up_Party"], str) else None,
                  "confidence": r["Confidence"]} for _, r in seats.iterrows()]

    # key insights: fixed sentences from real numbers (no generated text)
    insights = []
    if lead:
        gap = lead["seats"] - majority
        insights.append({"kind": "lead", "text": f"{lead['party']} is forecast to win {lead['seats']} of {total} seats "
                         f"({lead['pct']}%), {abs(gap)} {'above' if gap >= 0 else 'short of'} the majority mark of {majority}."})
    with_lead = [r for r in seat_rows if r["lead"] is not None]
    if with_lead:
        c = min(with_lead, key=lambda r: r["lead"])
        rival = f" over {c['runner_up_party']}" if c["runner_up_party"] else ""
        insights.append({"kind": "closest", "text": f"Closest seat: {c['no']}-{c['name']}, where {c['party']} leads{rival} "
                         f"by {c['lead']} points (a {c['confidence']} call)."})
    if vs_year and parties:
        big = max(parties, key=lambda k: (abs(pred.get(k, 0) - prev.get(k, 0)), pred.get(k, 0)))
        d = pred.get(big, 0) - prev.get(big, 0)
        insights.append({"kind": "change", "text": f"Biggest change vs {vs_year}: {big} goes from {prev.get(big, 0)} to "
                         f"{pred.get(big, 0)} seats ({'+' if d >= 0 else '−'}{abs(d)})."})
    return {
        "state": st, "states": allowed_states(db, leader), "forecast_year": _num_setting(db, "forecast_year", int),
        "vs_year": vs_year, "total_seats": total, "majority": majority,
        "lead": lead, "second": second, "majority_margin": None if not lead else lead["seats"] - majority,
        "parties": [{"party": k, "seats": pred.get(k, 0), "prev_seats": prev.get(k, 0)} for k in parties],
        "map": {"file": f"{_slug(st)}.geojson", "seats": seat_rows},
        "insights": insights, "party_colours": _party_colours(), "confidence_bands": _bands(db)}


# ---------------------------------------------------------------- one person's report (read-only)
def _report(db, leader: Leader, person_id: str) -> tuple[Person, dict]:
    p = _person_in_scope(db, leader, person_id)
    dash = build_dashboard(db, SimpleNamespace(role="mla", person_id=p.person_id))
    dash["meta"]["read_only"] = True
    seat = dash["profile"]["seat"]
    dash["viewing"] = {"person_id": p.person_id, "name": p.name, "state": p.state,
                       "seat": f"{seat['no']}-{seat['name']}" if seat and seat.get("name") else None}
    return p, dash


@router.get("/report/{person_id}")
def leader_report(person_id: str, request: Request, leader: Leader = Depends(ready_leader), db=Depends(get_db)):
    p, dash = _report(db, leader, person_id)
    dash["watched"] = db.scalar(select(LeaderWatch.id).where(LeaderWatch.leader_id == leader.id,
                                                             LeaderWatch.person_id == p.person_id)) is not None
    _audit(db, leader_actor(leader), "leader_view_report", f"{p.person_id} {p.name}", request)
    return dash


def _report_rows(dash: dict) -> tuple[list[tuple], list[list]]:
    pr, f = dash["profile"], dash["kpi"]["forecast"]
    fy = dash["meta"].get("forecast_year") or "Next election"
    seat = pr["seat"]
    facts = [("Name", title_case(pr["name"])), ("State", pr["state"]),
             ("Seat", f"{seat['no']}-{title_case(seat['name'])}" if seat and seat.get("name") else "Not available"),
             ("Party", pr["party"] or "Not available"), ("Elections won", f"{pr['terms_won']} of {pr['times_contested']}"),
             ("Win rate %", pr["win_rate"]), (f"{fy} chance to win %", f["chance"] if f else "Not available"),
             (f"{fy} forecast", f["call"] if f else "Not available"),
             ("Rank", f"{f['rank']} of {f['contenders']}" if f else "Not available"),
             ("Confidence", (f["confidence"] if f else None) or "Not available")]
    hist = [[h["year"], h["type"], f"{h['seat_no']}-{title_case(h['seat'])}", h["party"], h["vote_share"],
             "Won" if h["won"] else "Lost", h.get("rival_party") or "", h.get("rival_share")] for h in dash["history"]]
    return facts, hist


HIST_HEAD = ["Year", "Election", "Seat", "Party", "Vote share %", "Result", "Strongest rival party", "Rival vote share %"]


@router.get("/report/{person_id}/csv")
def leader_report_csv(person_id: str, request: Request, leader: Leader = Depends(ready_leader), db=Depends(get_db)):
    p, dash = _report(db, leader, person_id)
    facts, hist = _report_rows(dash)
    buf = io.StringIO()
    w = csv.writer(buf)
    w.writerow(["Item", "Value"])
    w.writerows([[_csv_cell(a), _csv_cell(b)] for a, b in facts])
    w.writerow([])
    w.writerow(HIST_HEAD)
    w.writerows([[_csv_cell(x) for x in r] for r in hist])
    _audit(db, leader_actor(leader), "leader_download_csv", f"{p.person_id} {p.name}", request)
    return Response("\ufeff" + buf.getvalue(), media_type="text/csv; charset=utf-8",
                    headers={"Content-Disposition": f'attachment; filename="report_{_slug(p.name)}.csv"'})


@router.get("/report/{person_id}/pdf")
def leader_report_pdf(person_id: str, request: Request, leader: Leader = Depends(ready_leader), db=Depends(get_db)):
    from reportlab.lib import colors
    from reportlab.lib.pagesizes import A4
    from reportlab.lib.styles import getSampleStyleSheet
    from reportlab.lib.units import mm
    from reportlab.platypus import Paragraph, SimpleDocTemplate, Spacer, Table, TableStyle

    p, dash = _report(db, leader, person_id)
    facts, hist = _report_rows(dash)
    buf = io.BytesIO()
    doc = SimpleDocTemplate(buf, pagesize=A4, leftMargin=16 * mm, rightMargin=16 * mm, topMargin=16 * mm,
                            bottomMargin=16 * mm, title=f"Prediction report - {title_case(p.name)}",
                            author="Election Insight Portal")
    ss = getSampleStyleSheet()
    green = colors.HexColor("#065f46")
    cell = lambda v: "" if v is None else str(v)  # noqa: E731
    t1 = Table([[a, cell(b)] for a, b in facts], colWidths=[55 * mm, 115 * mm])
    t1.setStyle(TableStyle([("FONTSIZE", (0, 0), (-1, -1), 9.5), ("TEXTCOLOR", (0, 0), (0, -1), colors.HexColor("#475569")),
                            ("LINEBELOW", (0, 0), (-1, -1), 0.3, colors.HexColor("#e2e8f0")),
                            ("BOTTOMPADDING", (0, 0), (-1, -1), 4)]))
    t2 = Table([HIST_HEAD] + [[cell(x) for x in r] for r in hist], repeatRows=1,
               colWidths=[12 * mm, 22 * mm, 38 * mm, 16 * mm, 18 * mm, 14 * mm, 28 * mm, 22 * mm])
    t2.setStyle(TableStyle([("FONTSIZE", (0, 0), (-1, -1), 7.5), ("BACKGROUND", (0, 0), (-1, 0), green),
                            ("TEXTCOLOR", (0, 0), (-1, 0), colors.white),
                            ("ROWBACKGROUNDS", (0, 1), (-1, -1), [colors.white, colors.HexColor("#f1f5f9")]),
                            ("GRID", (0, 0), (-1, -1), 0.25, colors.HexColor("#cbd5e1"))]))
    meta = dash["meta"]
    doc.build([Paragraph("Election Insight Portal - prediction report", ss["Title"]),
               Paragraph(f"{title_case(p.name)} - {p.state}", ss["Heading2"]), Spacer(1, 4 * mm), t1, Spacer(1, 6 * mm),
               Paragraph("Election history", ss["Heading3"]), t2, Spacer(1, 6 * mm),
               Paragraph(f"Data up to {meta.get('data_up_to') or 'Not available'}. Forecasts are model estimates, "
                         "not results. Rival candidates are shown by party only.", ss["Italic"])])
    _audit(db, leader_actor(leader), "leader_download_pdf", f"{p.person_id} {p.name}", request)
    return Response(buf.getvalue(), media_type="application/pdf",
                    headers={"Content-Disposition": f'attachment; filename="report_{_slug(p.name)}.pdf"'})


@router.get("/compare")
def leader_compare(a: str, b: str, request: Request, leader: Leader = Depends(ready_leader), db=Depends(get_db)):
    if a == b:
        raise HTTPException(400, "Choose two different MLAs")
    out = []
    for pid in (a, b):
        p, dash = _report(db, leader, pid)
        pr, f = dash["profile"], dash["kpi"]["forecast"]
        out.append({"person_id": p.person_id, "name": title_case(p.name), "state": p.state, "party": pr["party"],
                    "seat": pr["seat"] and {"no": pr["seat"]["no"], "name": title_case(pr["seat"]["name"])},
                    "sitting": pr["sitting"], "terms_won": pr["terms_won"], "times_contested": pr["times_contested"],
                    "win_rate": pr["win_rate"], "best_vote_share": pr["best_vote_share"],
                    "forecast": f and {"chance": f["chance"], "call": f["call"], "rank": f["rank"],
                                       "contenders": f["contenders"], "confidence": f["confidence"]},
                    "history": [{"year": h["year"], "type": h["type"], "vote_share": h["vote_share"], "won": h["won"],
                                 "party": h["party"]} for h in dash["history"]]})
    _audit(db, leader_actor(leader), "leader_compare", f"{a} vs {b}"[:80], request)
    return {"forecast_year": _num_setting(db, "forecast_year", int), "people": out, "party_colours": _party_colours()}


# ---------------------------------------------------------------- watchlist and own activity
def _watch_rows(db, leader: Leader) -> list[dict]:
    rows = db.scalars(select(LeaderWatch).where(LeaderWatch.leader_id == leader.id).order_by(LeaderWatch.added_at.desc())).all()
    states = allowed_states(db, leader)
    people = {p.person_id: p for p in db.scalars(select(Person).where(Person.person_id.in_([r.person_id for r in rows])))}
    best = _best_predictions(db, states)
    out = []
    for r in rows:
        p = people.get(r.person_id)
        if p is None or p.state not in states:            # states changed since: hidden, not shown
            continue
        pr = best.get(p.person_id)
        out.append({"person_id": p.person_id, "name": title_case(p.name), "state": p.state, "party": p.last_party,
                    "seat_no": pr.seat_no if pr else None, "seat": title_case(pr.seat_name) if pr else None,
                    "chance": round(pr.chance, 1) if pr else None, "added_at": _iso(r.added_at)})
    return out


@router.get("/watchlist")
def leader_watchlist(leader: Leader = Depends(ready_leader), db=Depends(get_db)):
    return {"max": WATCHLIST_MAX, "rows": _watch_rows(db, leader)}


@router.post("/watchlist/{person_id}/add", dependencies=[Depends(csrf_check)])
def leader_watch_add(person_id: str, request: Request, leader: Leader = Depends(ready_leader), db=Depends(get_db)):
    p = _person_in_scope(db, leader, person_id)
    have = db.scalar(select(LeaderWatch.id).where(LeaderWatch.leader_id == leader.id, LeaderWatch.person_id == p.person_id))
    if have is None:
        n = db.scalar(select(func.count()).select_from(LeaderWatch).where(LeaderWatch.leader_id == leader.id))
        if n >= WATCHLIST_MAX:
            raise HTTPException(400, f"The watchlist holds at most {WATCHLIST_MAX} MLAs. Remove one first.")
        db.add(LeaderWatch(leader_id=leader.id, person_id=p.person_id, added_at=sec.now()))
        db.commit()
        _audit(db, leader_actor(leader), "leader_watch_add", f"{p.person_id} {p.name}", request)
    return {"status": "ok", "rows": _watch_rows(db, leader)}


@router.post("/watchlist/{person_id}/remove", dependencies=[Depends(csrf_check)])
def leader_watch_remove(person_id: str, request: Request, leader: Leader = Depends(ready_leader), db=Depends(get_db)):
    if not PERSON_ID_RE.match(person_id):
        raise HTTPException(404, "No such MLA")
    gone = db.execute(delete(LeaderWatch).where(LeaderWatch.leader_id == leader.id, LeaderWatch.person_id == person_id))
    db.commit()
    if gone.rowcount:
        _audit(db, leader_actor(leader), "leader_watch_remove", person_id, request)
    return {"status": "ok", "rows": _watch_rows(db, leader)}


ACTION_TEXT = {"leader_view_report": "Report viewed", "leader_download_pdf": "PDF downloaded",
               "leader_download_csv": "CSV downloaded", "leader_compare": "MLAs compared",
               "leader_watch_add": "Added to watchlist", "leader_watch_remove": "Removed from watchlist",
               "leader_login": "Signed in", "leader_change_password": "Password changed"}


@router.get("/activity")
def leader_activity(leader: Leader = Depends(ready_leader), db=Depends(get_db)):
    """This leader's own actions only (by their audit prefix), newest first. No IP addresses."""
    prefix = f"leader#{leader.id} "
    rows = db.scalars(select(AuditLog).where(AuditLog.admin.startswith(prefix, autoescape=True))
                      .order_by(AuditLog.id.desc()).limit(ACTIVITY_ROWS)).all()
    names = {}
    pids = {r.target.split(" ", 1)[0] for r in rows if r.target}
    if pids:
        names = dict(db.execute(select(Person.person_id, Person.name).where(Person.person_id.in_(pids))).all())

    def what(r):
        if not r.target:
            return None
        if r.action == "leader_compare":
            a, _, b = r.target.partition(" vs ")
            return f"{title_case(names.get(a, a))} vs {title_case(names.get(b, b))}"
        pid = r.target.split(" ", 1)[0]
        return title_case(names.get(pid, r.target))
    return {"rows": [{"at": _iso(r.at), "action": r.action, "text": ACTION_TEXT.get(r.action, r.action),
                      "target": what(r)} for r in rows]}


# ---------------------------------------------------------------- super admin: Admin > Leaders
class LeaderIn(BaseModel):
    full_name: str = Field(max_length=120)
    email: str = Field(max_length=254)
    states: list[str] = Field(max_length=10)


class StatesIn(BaseModel):
    states: list[str] = Field(max_length=10)


def _states_value(db, states: list[str]) -> str:
    known = _states(db)
    if not states:
        raise HTTPException(400, "Choose at least one state, or All.")
    if "All" in states or ALL in states:
        return ALL
    bad = [s for s in states if s not in known]
    if bad:
        raise HTTPException(400, f"Unknown state: {bad[0]}")
    return "|".join(sorted(set(states)))


def _leader_row(db, x: Leader) -> dict:
    return {"id": x.id, "full_name": x.full_name, "email": x.email, "status": x.status, "must_change": x.must_change,
            "states": allowed_states(db, x), "all_states": x.states == ALL, "created_at": _iso(x.created_at),
            "last_login_at": _iso(x.last_login_at)}


def _get_leader(db, leader_id: int) -> Leader:
    x = db.get(Leader, leader_id)
    if x is None:
        raise HTTPException(404, "No such leader")
    return x


@admin_router.get("")
def admin_leaders(a: AdminSession = Depends(current_admin), db=Depends(get_db)):
    rows = db.scalars(select(Leader).order_by(Leader.created_at.desc())).all()
    return {"states": _states(db), "rows": [_leader_row(db, x) for x in rows]}


@admin_router.post("", dependencies=[Depends(csrf_check)])
def admin_leader_create(body: LeaderIn, request: Request, a: AdminSession = Depends(current_admin), db=Depends(get_db)):
    """The temporary password is returned once, for the admin to hand over; only its hash is kept."""
    name = " ".join(body.full_name.split())
    email = body.email.strip().lower()
    if len(name) < 3:
        raise HTTPException(400, "Enter the leader's full name.")
    if not EMAIL_RE.match(email):
        raise HTTPException(400, "Enter a valid email address.")
    if (db.scalar(select(Leader.id).where(Leader.email == email)) is not None
            or db.scalar(select(User.id).where(User.email == email)) is not None):
        raise HTTPException(400, "An account with this email already exists.")
    states = _states_value(db, body.states)
    temp = sec.new_temp_password()
    x = Leader(full_name=name, email=email, states=states, status="active", password_hash=sec.hash_secret(temp),
               must_change=True, created_at=sec.now())
    db.add(x)
    db.commit()
    _audit(db, a.username, "leader_create", leader_actor(x), request)
    return {"leader": _leader_row(db, x), "temp_password": temp}


@admin_router.post("/{leader_id}/states", dependencies=[Depends(csrf_check)])
def admin_leader_states(leader_id: int, body: StatesIn, request: Request, a: AdminSession = Depends(current_admin),
                        db=Depends(get_db)):
    x = _get_leader(db, leader_id)
    x.states = _states_value(db, body.states)
    db.commit()
    _audit(db, a.username, "leader_states", f"{leader_actor(x)}"[:80], request)
    return {"leader": _leader_row(db, x)}


@admin_router.post("/{leader_id}/disable", dependencies=[Depends(csrf_check)])
def admin_leader_disable(leader_id: int, request: Request, a: AdminSession = Depends(current_admin), db=Depends(get_db)):
    x = _get_leader(db, leader_id)
    x.status = "disabled"
    db.execute(delete(LeaderSession).where(LeaderSession.leader_id == x.id))
    db.commit()
    _audit(db, a.username, "leader_disable", leader_actor(x), request)
    return {"leader": _leader_row(db, x)}


@admin_router.post("/{leader_id}/enable", dependencies=[Depends(csrf_check)])
def admin_leader_enable(leader_id: int, request: Request, a: AdminSession = Depends(current_admin), db=Depends(get_db)):
    x = _get_leader(db, leader_id)
    x.status = "active"
    db.commit()
    _audit(db, a.username, "leader_enable", leader_actor(x), request)
    return {"leader": _leader_row(db, x)}


@admin_router.post("/{leader_id}/reset-password", dependencies=[Depends(csrf_check)])
def admin_leader_reset(leader_id: int, request: Request, a: AdminSession = Depends(current_admin), db=Depends(get_db)):
    x = _get_leader(db, leader_id)
    temp = sec.new_temp_password()
    x.password_hash = sec.hash_secret(temp)
    x.must_change = True
    db.execute(delete(LeaderSession).where(LeaderSession.leader_id == x.id))
    db.commit()
    sec.clear_failures(db, f"id:{x.email}")
    _audit(db, a.username, "leader_reset_password", leader_actor(x), request)
    return {"temp_password": temp}


@admin_router.post("/{leader_id}/delete", dependencies=[Depends(csrf_check)])
def admin_leader_delete(leader_id: int, request: Request, a: AdminSession = Depends(current_admin), db=Depends(get_db)):
    x = _get_leader(db, leader_id)
    label = leader_actor(x)
    db.execute(delete(LeaderSession).where(LeaderSession.leader_id == x.id))
    db.execute(delete(LeaderWatch).where(LeaderWatch.leader_id == x.id))
    db.delete(x)
    db.commit()
    _audit(db, a.username, "leader_delete", label, request)
    return {"status": "ok"}
