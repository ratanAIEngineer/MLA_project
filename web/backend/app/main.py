"""Election Insight Portal API.

People sign up themselves by choosing their own seat and name from the list of that seat's winners; the account is
active straight away and linked to that one person (one account per person). Every /api/me/* endpoint reads the
person from the server-side session only: no endpoint accepts a person id from an MLA/MP. Disabled accounts cannot
sign in. Admin sessions use their own table and
cookie, and only they can reach /api/admin/*.
"""
import calendar
import csv
import io
import difflib
import hmac
import json
import re
import unicodedata
from functools import lru_cache
from contextlib import asynccontextmanager
from datetime import timedelta
from types import SimpleNamespace

from fastapi import Depends, FastAPI, HTTPException, Query, Request, Response
from fastapi.responses import JSONResponse
from pydantic import BaseModel, Field
from sqlalchemy import delete, func, or_, select
from sqlalchemy.exc import IntegrityError

from . import admin_data as ad
from . import security as sec
from .config import (ADMIN_COOKIE, ADMIN_SESSION_HOURS, CSRF_COOKIE, CSRF_HEADER, GENERIC_LOGIN_ERROR, LEADER_COOKIE,
                     LEADER_SESSION_HOURS, LOCKED_ERROR, PASSWORD_MIN,
                     REMEMBER_DAYS, SESSION_COOKIE, SESSION_HOURS, SIGNUPS_PER_HOUR, settings)
from .db import get_db, init_db
from .models import (Admin, AdminSession, AuditLog, CurrentSeat, Election, Leader, LeaderSession, LokSabhaResult, MpPerson,
                     Person, PersonFactor,
                     Prediction, Seat, SeatContest, SeatForecast, SeatPartyVote, SeatWinner, Session, Setting,
                     User, WhatIfChance)

settings.require_secret()
EMAIL_RE = re.compile(r"^[A-Za-z0-9._%+-]{1,64}@[A-Za-z0-9-]+(\.[A-Za-z0-9-]+)*\.[A-Za-z]{2,}$")
SEAT_KIND = {"mla": "AC", "mp": "PC"}


@asynccontextmanager
async def lifespan(_app):
    init_db()
    yield


app = FastAPI(title="Election Insight Portal API", lifespan=lifespan,
              docs_url="/api/docs" if settings.enable_docs else None, redoc_url=None,
              openapi_url="/api/openapi.json" if settings.enable_docs else None)


@app.middleware("http")
async def security_headers(request: Request, call_next):
    response = await call_next(request)
    response.headers["X-Content-Type-Options"] = "nosniff"
    response.headers["X-Frame-Options"] = "DENY"
    response.headers["Referrer-Policy"] = "no-referrer"
    response.headers["Content-Security-Policy"] = "default-src 'none'; frame-ancestors 'none'; base-uri 'none'"
    if not (request.url.path.startswith("/api/public/") and "Cache-Control" in response.headers):
        response.headers["Cache-Control"] = "no-store"          # only public prediction data may be cached
    response.headers["Cross-Origin-Resource-Policy"] = "same-origin"
    if settings.cookie_secure:
        response.headers["Strict-Transport-Security"] = "max-age=31536000; includeSubDomains"
    return response


# ---------------------------------------------------------------- sessions and CSRF
def _cookie(response: Response, name: str, value: str, max_age: int | None):
    response.set_cookie(name, value, max_age=max_age, path="/", httponly=True, secure=settings.cookie_secure,
                        samesite="lax")


def _clear_cookies(response: Response):
    for name in (SESSION_COOKIE, ADMIN_COOKIE, LEADER_COOKIE, CSRF_COOKIE):
        response.delete_cookie(name, path="/", httponly=True, secure=settings.cookie_secure, samesite="lax")


def _load_session(request: Request, db) -> Session | None:
    token = request.cookies.get(SESSION_COOKIE)
    if not token or len(token) > 100:
        return None
    s = db.get(Session, sec.token_hash(token))
    if s is None:
        return None
    if s.expires_at <= sec.now():
        db.delete(s)
        db.commit()
        return None
    return s


def _load_admin_session(request: Request, db) -> AdminSession | None:
    token = request.cookies.get(ADMIN_COOKIE)
    if not token or len(token) > 100:
        return None
    s = db.get(AdminSession, sec.token_hash(token))
    if s is None:
        return None
    if s.expires_at <= sec.now():
        db.delete(s)
        db.commit()
        return None
    return s


def _load_leader_session(request: Request, db) -> LeaderSession | None:
    token = request.cookies.get(LEADER_COOKIE)
    if not token or len(token) > 100:
        return None
    s = db.get(LeaderSession, sec.token_hash(token))
    if s is None:
        return None
    if s.expires_at <= sec.now():
        db.delete(s)
        db.commit()
        return None
    return s


def current_admin(request: Request, db=Depends(get_db)) -> AdminSession:
    s = _load_admin_session(request, db)
    if s is None:
        if _load_session(request, db) is not None or _load_leader_session(request, db) is not None:   # signed in: forbidden
            raise HTTPException(403, "Not allowed")
        raise HTTPException(401, "Admin login required")
    return s


def _audit(db, actor: str, action: str, target: str | None, request: Request):
    db.add(AuditLog(at=sec.now(), admin=actor[:60], action=action, target=(target or None) and target[:80],
                    ip=sec.client_ip(request)))
    db.commit()


def _end_sessions(request: Request, db):
    """Signing in as someone ends any other session in this browser (MLA, leader or admin)."""
    for s in (_load_session(request, db), _load_admin_session(request, db), _load_leader_session(request, db)):
        if s is not None:
            db.delete(s)
    db.commit()


def current_session(request: Request, db=Depends(get_db)) -> Session:
    s = _load_session(request, db)
    if s is None:
        raise HTTPException(401, "Not logged in")
    return s


def current_user(s: Session = Depends(current_session), db=Depends(get_db)) -> User:
    user = db.get(User, s.user_id)
    if user is None or user.status != "active":
        raise HTTPException(401, "Not logged in")
    return user


def data_user(user: User = Depends(current_user)) -> User:
    """Only active users who have chosen their own password and are linked to a person get election data."""
    if user.must_change or not user.person_id:
        raise HTTPException(403, "No election records are available for this account.")
    return user


def csrf_check(request: Request, db=Depends(get_db)):
    """Every POST/PUT/DELETE: allowed Origin, and header token == cookie token == session token (if logged in)."""
    origin = request.headers.get("origin")
    if origin and origin.rstrip("/") not in settings.allowed_origins:
        raise HTTPException(403, "Request blocked")
    header = request.headers.get(CSRF_HEADER)
    cookie = request.cookies.get(CSRF_COOKIE)
    if not (header and cookie and sec.csrf_is_valid(header) and hmac.compare_digest(header, cookie)):
        raise HTTPException(403, "Security check failed. Reload the page and try again.")
    for s in (_load_session(request, db), _load_admin_session(request, db), _load_leader_session(request, db)):
        if s is not None and not hmac.compare_digest(header, s.csrf_token):
            raise HTTPException(403, "Security check failed. Reload the page and try again.")


def _start_session(db, response: Response, user_id: int, remember: bool) -> str:
    token = sec.new_token()
    csrf = sec.new_csrf()
    life = timedelta(days=REMEMBER_DAYS) if remember else timedelta(hours=SESSION_HOURS)
    db.add(Session(token_hash=sec.token_hash(token), user_id=user_id, csrf_token=csrf, created_at=sec.now(),
                   expires_at=sec.now() + life, remember=remember))
    db.commit()
    max_age = int(life.total_seconds()) if remember else None     # not remembered: cookie ends with the browser too
    _cookie(response, SESSION_COOKIE, token, max_age)
    _cookie(response, CSRF_COOKIE, csrf, max_age)
    return csrf


def _start_admin_session(db, response: Response, username: str) -> str:
    token = sec.new_token()
    csrf = sec.new_csrf()
    db.add(AdminSession(token_hash=sec.token_hash(token), username=username, csrf_token=csrf, created_at=sec.now(),
                        expires_at=sec.now() + timedelta(hours=ADMIN_SESSION_HOURS)))
    db.commit()
    _cookie(response, ADMIN_COOKIE, token, None)        # browser-session cookie; the server ends it after 8 hours
    _cookie(response, CSRF_COOKIE, csrf, None)
    return csrf


def _start_leader_session(db, response: Response, leader_id: int) -> str:
    token = sec.new_token()
    csrf = sec.new_csrf()
    db.add(LeaderSession(token_hash=sec.token_hash(token), leader_id=leader_id, csrf_token=csrf, created_at=sec.now(),
                         expires_at=sec.now() + timedelta(hours=LEADER_SESSION_HOURS)))
    db.commit()
    _cookie(response, LEADER_COOKIE, token, None)       # browser-session cookie; the server ends it after 8 hours
    _cookie(response, CSRF_COOKIE, csrf, None)
    return csrf


def leader_actor(leader: Leader) -> str:
    """How a leader appears in the audit log (one leader's own activity is read back by this prefix)."""
    return f"leader#{leader.id} {leader.full_name}"[:60]


def _setting(db, key, default=None):
    row = db.get(Setting, key)
    return row.value if row else default


def _num_setting(db, key, cast=float):
    v = _setting(db, key)
    return cast(float(v)) if v not in (None, "") else None


def _accuracy(db, state=None):
    """Seat accuracy of the model on its newest back-test, as imported from model_results.xlsx."""
    key = f"model_accuracy:{state}" if state else "model_accuracy_overall"
    return _num_setting(db, key)


def _bands(db) -> dict | None:
    """Lead (points) separating the model's Toss-up / Leaning / Likely seat calls, from the model's Model_Info sheet."""
    leaning, likely = _num_setting(db, "confidence_leaning"), _num_setting(db, "confidence_likely")
    return {"leaning": leaning, "likely": likely} if leaning is not None and likely is not None else None


# ---------------------------------------------------------------- public (no personal data)
@app.get("/api/health")
def health():
    return {"ok": True}


def _states(db, kind: str = "AC") -> list[str]:
    """States that have seats of this kind in the imported data (AC: assembly, PC: Lok Sabha)."""
    return sorted(db.scalars(select(Seat.state).where(Seat.kind == kind).distinct()))


@app.get("/api/public/info")
def public_info(db=Depends(get_db)):
    acc = _accuracy(db)
    contests = _setting(db, "contests_covered")
    fy = _setting(db, "forecast_year")
    seats = db.scalar(select(func.count()).select_from(Seat).where(Seat.kind == "AC"))
    states = _states(db)
    newest = db.scalars(select(SeatContest).where(SeatContest.kind == "AC")
                        .order_by(SeatContest.year.desc(), SeatContest.month.desc().nulls_last())).first()
    data_up_to = (f"{calendar.month_abbr[newest.month]} {newest.year}" if newest.month else str(newest.year)) if newest else None
    return {"states": len(states), "state_list": states, "mp_states": _states(db, "PC"), "assembly_seats": seats,
            "contests": int(contests) if contests else None, "data_up_to": data_up_to,
            "model_accuracy": acc, "test_year": _num_setting(db, "test_year", int), "forecast_year": int(fy) if fy else None}


@app.get("/api/auth/csrf")
def get_csrf(request: Request, response: Response, db=Depends(get_db)):
    s = _load_session(request, db) or _load_admin_session(request, db)
    if s is not None:
        token = s.csrf_token
    else:
        token = request.cookies.get(CSRF_COOKIE)
        if not sec.csrf_is_valid(token):
            token = sec.new_csrf()
    _cookie(response, CSRF_COOKIE, token, None)
    return {"csrf": token}


# ---------------------------------------------------------------- the people who won a seat
def _name_key(v: str) -> str:
    return re.sub(r"[^a-z]", "", (v or "").lower())


def person_card(db, role: str, person_id: str | None) -> dict | None:
    """Public election facts about one person (name, seat, party, years won)."""
    if not person_id:
        return None
    if role == "mp":
        p = db.get(MpPerson, person_id)
        rows = db.scalars(select(LokSabhaResult).where(LokSabhaResult.person_id == person_id, LokSabhaResult.won)
                          .order_by(LokSabhaResult.year)).all() if p else []
    else:
        p = db.get(Person, person_id)
        rows = db.scalars(select(Election).where(Election.person_id == person_id, Election.won)
                          .order_by(Election.year)).all() if p else []
    if p is None:
        return None
    seat = f"{rows[-1].constituency_no}. {rows[-1].constituency_name.title()}" if rows else None
    return {"person_id": p.person_id, "name": p.name, "state": p.state, "seat": seat, "party": p.last_party,
            "years_won": sorted({r.year for r in rows})}


# ---------------------------------------------------------------- finding a person by the name they type
_INDEX: dict = {"sig": None, "people": [], "vocab": ()}
MIN_TOKEN_MATCH = 0.75          # every word typed must be at least this close to a word of the name
SEARCH_LIMIT = 8
SEARCHES_PER_HOUR = 600         # per IP address


def _tokens(v: str) -> list[str]:
    v = unicodedata.normalize("NFKD", v or "").encode("ascii", "ignore").decode().lower()
    return re.sub(r"[^a-z ]", " ", v).split()


def _people_index(db) -> list[dict]:
    """Everyone who can sign up (MLAs who won at least once, Punjab MPs), with every spelling of their name used in
    the results. Rebuilt automatically when the imported data changes."""
    sig = (db.scalar(select(func.count()).select_from(Person)), db.scalar(select(func.count()).select_from(MpPerson)),
           db.scalar(select(func.count()).select_from(SeatWinner)), db.scalar(select(func.count()).select_from(Election)))
    if _INDEX["sig"] == sig:
        return _INDEX["people"]
    people: dict[str, dict] = {}
    for kind, model in (("mla", Person), ("mp", MpPerson)):
        for r in db.scalars(select(model)):
            people[r.person_id] = {"person_id": r.person_id, "role": kind, "name": r.name, "state": r.state,
                                   "party": r.last_party, "names": {r.name}, "wins": []}
    for w in db.scalars(select(SeatWinner)):
        e = people.get(w.person_id)
        if e is not None and e["role"] == ("mla" if w.kind == "AC" else "mp"):
            e["names"].add(w.name)
    for kind, model in (("mla", Election), ("mp", LokSabhaResult)):
        for r in db.scalars(select(model).where(model.won).order_by(model.year, model.id)):
            e = people.get(r.person_id)
            if e is not None and e["role"] == kind:
                e["wins"].append((r.year, r.constituency_no, r.constituency_name))
    out = []
    for e in people.values():
        last = e["wins"][-1] if e["wins"] else (None, None, None)
        e["seat_no"], e["seat_name"] = last[1], last[2]
        e["years_won"] = sorted({w[0] for w in e["wins"]})
        e["token_sets"] = [t for t in {tuple(_tokens(n)) for n in e["names"]} if t]
        out.append(e)
    _INDEX.update(sig=sig, people=out, vocab=tuple(sorted({t for e in out for ts in e["token_sets"] for t in ts})))
    return out


_SOUNDS = (("ksh", "x"), ("ph", "f"), ("ee", "i"), ("oo", "u"), ("ou", "u"), ("w", "v"), ("z", "j"), ("q", "k"),
           ("y", "i"))


@lru_cache(maxsize=65536)
def _sound(word: str) -> str:
    """A rough sound-alike key for Indian names written in English: Cheema/Chima, Laxmikant/Laximikant, Bhupinder/Bupinder."""
    for a, b in _SOUNDS:
        word = word.replace(a, b)
    word = re.sub(r"([bcdgjkpt])h", r"\1", word)                # aspirated consonants: bh, ch, dh, gh, kh, th ...
    word = re.sub(r"(.)\1+", r"\1", word)                         # doubled letters
    return word[0] + re.sub(r"(?<=[^aeiou])[aeiou](?=[^aeiou])", "", word[1:]) if word else word   # inner vowels


def _word_match(q: str, t: str) -> float:
    if t.startswith(q):
        return 1.0
    sq, st = _sound(q), _sound(t)
    if len(q) >= 3 and (sq == st or (len(sq) >= 3 and st.startswith(sq))):
        return 0.95
    best = 0.0
    if len(q) >= 4 and len(t) > len(q):                              # a word still being typed: compare the starts
        best = difflib.SequenceMatcher(None, q, t[:len(q)]).ratio() - 0.02
    for a, b, penalty in ((q, t, 0.0), (sq, st, 0.05)):
        m = difflib.SequenceMatcher(None, a, b)
        if m.real_quick_ratio() - penalty >= MIN_TOKEN_MATCH and m.quick_ratio() - penalty >= MIN_TOKEN_MATCH:
            best = max(best, m.ratio() - penalty)
    return best


@lru_cache(maxsize=512)
def _close_words(q: str, vocab: tuple) -> dict:
    """Words of the index close to one typed word (kept across keystrokes, since earlier words stay the same)."""
    return {t: v for t in vocab if (v := _word_match(q, t)) >= MIN_TOKEN_MATCH}


def _match(query: list[str], sims: dict, e: dict) -> tuple[float, bool] | None:
    """(score, exact) for the best spelling of this person's name. Every typed word must be close to a word of the
    name, or (for longer typed names such as "Yogi Adityanath") every word of the name must be in what was typed."""
    best = None
    for toks in e["token_sets"]:
        by_q = [max(sims[q].get(t, 0.0) for t in toks) for q in query]
        if min(by_q) >= MIN_TOKEN_MATCH:
            score = sum(by_q) / len(by_q)
        elif len(query) >= 2:
            by_t = [max((sims[q].get(t, 0.0) for q in query if len(q) >= 3), default=0.0) for t in toks]
            if min(by_t) < MIN_TOKEN_MATCH or max(len(t) for t in toks) < 4:
                continue
            score = sum(by_t) / len(by_t) - 0.1
        else:
            continue
        score += 0.05 * min(len(query), len(toks)) / max(len(query), len(toks))
        exact = sorted(query) == sorted(toks)
        if best is None or (exact, score) > (best[1], best[0]):
            best = (score, exact)
    return best


def find_people(db, text: str) -> list[dict]:
    query = _tokens(text)[:8]
    if not query or len("".join(query)) < 3:
        return []
    people = _people_index(db)
    sims = {q: _close_words(q, _INDEX["vocab"]) for q in set(query)}
    found = []
    for e in people:
        m = _match(query, sims, e)
        if m:
            found.append((m[1], m[0], len(e["years_won"]), e))
    found.sort(key=lambda x: (x[0], x[1], x[2]), reverse=True)
    if found and found[0][1] >= 1.0:
        found = [f for f in found if f[1] >= 0.8]                      # a strong match: drop the far-off ones
    return [{**f[3], "exact": f[0], "score": round(f[1], 3)} for f in found]


def _card(e: dict) -> dict:
    """Public election facts only; whether an account exists is never said (sign-up answers that, for its own pick)."""
    seat = f"{e['seat_no']}. {title_case(e['seat_name'])}" if e["seat_no"] is not None and e["seat_name"] else None
    return {"person_id": e["person_id"], "role": e["role"], "name": e["name"], "state": e["state"], "seat": seat,
            "party": e["party"], "years_won": e["years_won"]}


def title_case(v: str | None) -> str:
    return " ".join(w.capitalize() for w in (v or "").split())


@app.get("/api/public/name-search")
def public_name_search(request: Request, q: str = "", db=Depends(get_db)):
    """Suggestions for the sign-up name box: public election facts only (no account data)."""
    key = f"search:{sec.client_ip(request)}"
    if _rate_limited(db, key, SEARCHES_PER_HOUR):
        raise HTTPException(429, "Too many searches. Please try again later.")
    sec.record_failure(db, [key])
    people = find_people(db, q[:80])[:SEARCH_LIMIT]
    return {"people": [_card(p) for p in people]}


@app.get("/api/public/signup-seats")
def public_signup_seats(request: Request, role: str = "mla", state: str = "", db=Depends(get_db)):
    """Sign-up step 1: states, then that state's seats (assembly for MLAs, Lok Sabha for MPs)."""
    kind = SEAT_KIND.get(role)
    if kind is None:
        raise HTTPException(400, "Unknown role")
    states = _states(db, kind)
    if not state:
        return {"states": states, "seats": []}
    if state not in states:
        raise HTTPException(400, "Unknown state")
    rows = db.scalars(select(Seat).where(Seat.kind == kind, Seat.state == state).order_by(Seat.no)).all()
    return {"states": states, "seats": [{"no": r.no, "name": title_case(r.name)} for r in rows]}


@app.get("/api/public/seat-winners")
def public_seat_winners(request: Request, role: str = "mla", state: str = "", seat_no: int = 0, db=Depends(get_db)):
    """Sign-up step 2: everyone who won this seat (public election results: name, party, years won)."""
    kind = SEAT_KIND.get(role)
    if kind is None:
        raise HTTPException(400, "Unknown role")
    key = f"search:{sec.client_ip(request)}"
    if _rate_limited(db, key, SEARCHES_PER_HOUR):
        raise HTTPException(429, "Too many searches. Please try again later.")
    sec.record_failure(db, [key])
    people: dict[str, dict] = {}
    for w in db.scalars(select(SeatWinner).where(SeatWinner.kind == kind, SeatWinner.state == state,
                                                 SeatWinner.seat_no == seat_no).order_by(SeatWinner.year)):
        e = people.setdefault(w.person_id, {"person_id": w.person_id, "role": role, "name": w.name, "party": w.party,
                                            "years_won": []})
        e.update(name=w.name, party=w.party)
        if w.year not in e["years_won"]:
            e["years_won"].append(w.year)
    return {"people": sorted(people.values(), key=lambda e: -max(e["years_won"]))}


# ---------------------------------------------------------------- sign-up: full name, email, password; active straight away
class SignupIn(BaseModel):
    full_name: str = Field(default="", max_length=120)
    person_id: str | None = Field(default=None, max_length=32)      # the suggestion they picked (optional)
    email: str = Field(default="", max_length=300)
    password: str = Field(default="", max_length=256)
    confirm: str = Field(default="", max_length=256)
    confirmed: bool = False                     # "I confirm that I am an elected representative ..." (required)
    remember: bool = False


def password_problem(password: str, confirm: str | None = None) -> str | None:
    if len(password) < PASSWORD_MIN or not re.search(r"[A-Za-z]", password) or not re.search(r"\d", password):
        return f"At least {PASSWORD_MIN} characters with a letter and a number"
    if confirm is not None and password != confirm:
        return "The passwords do not match"
    return None


TAKEN = "An account already exists for this person. Use Sign in, or contact the administrator."
NOT_FOUND = "No MLA or MP with this name was found. Check the spelling, or contact the administrator."
CHOOSE = "More than one person has this name. Choose yours from the list."


def _field_errors(body: SignupIn, db) -> tuple[dict, dict | None]:
    """The person is found from the typed full name. A picked suggestion is used only if it matches that name;
    without one, the name must match exactly one person exactly."""
    errors, person = {}, None
    matches = find_people(db, body.full_name) if len(body.full_name.strip()) >= 3 else []
    if len(body.full_name.strip()) < 3:
        errors["full_name"] = "Enter your full name"
    elif body.person_id:
        person = next((m for m in matches if m["person_id"] == body.person_id), None)
        if person is None:
            errors["full_name"] = "This name does not match the person you chose. Choose your name from the list."
    else:
        exact = [m for m in matches if m["exact"]]
        if len(exact) == 1:
            person = exact[0]
        elif not matches:
            errors["full_name"] = NOT_FOUND
        else:
            errors["full_name"] = CHOOSE
    email = body.email.strip().lower()
    if not EMAIL_RE.match(email) or len(email) > 254:
        errors["email"] = "Enter a valid email address"
    elif (db.scalar(select(User.id).where(User.email == email)) is not None
          or db.scalar(select(Leader.id).where(Leader.email == email)) is not None):
        errors["email"] = "This email is already registered. Sign in instead."
    pw = password_problem(body.password)
    if pw:
        errors["password"] = pw
    elif body.password != body.confirm:
        errors["confirm"] = "The passwords do not match"
    if not body.confirmed:
        errors["confirmed"] = "Confirm that you are an elected representative authorized to view your prediction data"
    return errors, person


def _bad(errors: dict):
    return JSONResponse({"detail": "Please correct the highlighted fields.", "errors": errors}, status_code=400)


def _rate_limited(db, key: str, limit: int) -> bool:
    return sec.count_recent(db, key, minutes=60) >= limit


def _new_username(db, full_name: str) -> str:
    parts = re.sub(r"[^a-z ]", " ", full_name.lower()).split() or ["user"]
    base = ".".join([parts[0], parts[-1]] if len(parts) > 1 else parts)[:40]
    taken = lambda u: (db.scalar(select(User.id).where(User.username == u)) is not None or db.get(Admin, u) is not None)
    name, n = base, 1
    while taken(name):
        n += 1
        name = f"{base}{n}"
    return name


@app.post("/api/auth/signup", dependencies=[Depends(csrf_check)])
def signup(body: SignupIn, request: Request, response: Response, db=Depends(get_db)):
    key = f"signup:{sec.client_ip(request)}"
    if _rate_limited(db, key, SIGNUPS_PER_HOUR):
        raise HTTPException(429, "Too many sign-ups from this network. Please try again later.")
    errors, person = _field_errors(body, db)
    if errors:
        return _bad(errors)
    if db.scalar(select(User.id).where(User.person_id == person["person_id"])) is not None:
        raise HTTPException(409, TAKEN)
    sec.record_failure(db, [key])
    user = User(username=_new_username(db, person["name"]), email=body.email.strip().lower(), full_name=person["name"],
                role=person["role"], state=person["state"], constituency_no=person["seat_no"] or 0,
                constituency_name=title_case(person["seat_name"]) or "", person_id=person["person_id"], status="active",
                password_hash=sec.hash_secret(body.password), must_change=False, created_at=sec.now(),
                last_login_at=sec.now())
    db.add(user)
    try:
        db.commit()
    except IntegrityError:
        db.rollback()
        raise HTTPException(409, TAKEN)
    _audit(db, user.username, "signup", f"{user.username} -> {user.person_id}", request)
    _end_sessions(request, db)
    csrf = _start_session(db, response, user.id, body.remember)
    response.delete_cookie(ADMIN_COOKIE, path="/")
    response.delete_cookie(LEADER_COOKIE, path="/")
    return {"status": "ok", "role": "user", "username": user.username, "csrf": csrf}


# ---------------------------------------------------------------- sign in (users and the super admin)
class LoginIn(BaseModel):
    identifier: str = Field(max_length=254)
    password: str = Field(min_length=1, max_length=256)
    remember: bool = False


class ChangePasswordIn(BaseModel):
    password: str = Field(max_length=256)
    confirm: str = Field(max_length=256)


def _fail(db, keys, status=401):
    sec.record_failure(db, keys)
    raise HTTPException(status, GENERIC_LOGIN_ERROR)


@app.post("/api/auth/login", dependencies=[Depends(csrf_check)])
def login(body: LoginIn, request: Request, response: Response, db=Depends(get_db)):
    ident = body.identifier.strip().lower()
    keys = [f"id:{ident[:100]}", f"ip:{sec.client_ip(request)}"]
    if sec.is_locked(db, keys):
        raise HTTPException(429, LOCKED_ERROR)

    admin = db.get(Admin, ident) if "@" not in ident else None
    if admin is not None:
        if not sec.verify_secret(admin.password_hash, body.password):
            _fail(db, keys)
        sec.clear_failures(db, keys[0])
        _end_sessions(request, db)
        admin.last_login_at = sec.now()
        db.commit()
        csrf = _start_admin_session(db, response, admin.username)
        response.delete_cookie(SESSION_COOKIE, path="/")
        response.delete_cookie(LEADER_COOKIE, path="/")
        _audit(db, admin.username, "admin_login", None, request)
        return {"status": "ok", "role": "admin", "csrf": csrf}

    leader = db.scalar(select(Leader).where(Leader.email == ident)) if "@" in ident else None
    if leader is not None:
        if not sec.verify_secret(leader.password_hash, body.password):
            _fail(db, keys)
        sec.clear_failures(db, keys[0])
        if leader.status != "active":
            raise HTTPException(403, "This account is disabled. Contact the portal administrator.")
        _end_sessions(request, db)
        leader.last_login_at = sec.now()
        db.commit()
        csrf = _start_leader_session(db, response, leader.id)
        response.delete_cookie(SESSION_COOKIE, path="/")
        response.delete_cookie(ADMIN_COOKIE, path="/")
        _audit(db, leader_actor(leader), "leader_login", None, request)
        return {"status": "ok", "role": "leader", "must_change": leader.must_change, "csrf": csrf}

    user = db.scalar(select(User).where(User.email == ident if "@" in ident else User.username == ident))
    if not sec.verify_secret(user.password_hash if user else None, body.password):     # same cost if unknown
        _fail(db, keys)
    sec.clear_failures(db, keys[0])
    if user.status != "active":
        raise HTTPException(403, "This account is disabled. Contact the portal administrator.")
    _end_sessions(request, db)
    user.last_login_at = sec.now()
    db.commit()
    csrf = _start_session(db, response, user.id, body.remember)
    response.delete_cookie(ADMIN_COOKIE, path="/")
    response.delete_cookie(LEADER_COOKIE, path="/")
    _audit(db, user.username, "login", user.username, request)
    return {"status": "ok", "role": "user", "must_change": user.must_change, "csrf": csrf}


@app.post("/api/auth/change-password", dependencies=[Depends(csrf_check)])
def change_password(body: ChangePasswordIn, request: Request, response: Response,
                    user: User = Depends(current_user), s: Session = Depends(current_session), db=Depends(get_db)):
    problem = password_problem(body.password, body.confirm)
    if problem:
        raise HTTPException(400, problem)
    user.password_hash = sec.hash_secret(body.password)
    user.must_change = False
    db.execute(delete(Session).where(Session.user_id == user.id))        # sign out everywhere, then start fresh
    db.commit()
    csrf = _start_session(db, response, user.id, s.remember)
    _audit(db, user.username, "change_password", user.username, request)
    return {"status": "ok", "csrf": csrf}


@app.post("/api/auth/logout", dependencies=[Depends(csrf_check)])
def logout(request: Request, response: Response, db=Depends(get_db)):
    _end_sessions(request, db)
    _clear_cookies(response)
    return {"status": "ok"}


@app.get("/api/auth/me")
def auth_me(request: Request, db=Depends(get_db)):
    a = _load_admin_session(request, db)
    if a is not None:
        return {"role": "admin", "username": a.username, "csrf": a.csrf_token}
    ls = _load_leader_session(request, db)
    leader = db.get(Leader, ls.leader_id) if ls else None
    if leader is not None and leader.status == "active":
        return {"role": "leader", "full_name": leader.full_name, "must_change": leader.must_change, "csrf": ls.csrf_token}
    s = _load_session(request, db)
    user = db.get(User, s.user_id) if s else None
    if user is None or user.status != "active":
        raise HTTPException(401, "Not logged in")
    return {"role": "user", "username": user.username, "full_name": user.full_name, "rep_role": user.role,
            "must_change": user.must_change, "csrf": s.csrf_token}


# ---------------------------------------------------------------- one MLA's report (built the same way for /me and admin)
def _f(v, nd=2):
    return None if v is None else round(float(v), nd)


def build_profile(db, person: Person, user: User) -> dict:
    seat = db.get(CurrentSeat, person.person_id)
    return {
        "username": user.username, "full_name": user.full_name, "kind": "mla",
        "name": person.name, "state": person.state, "sex": person.sex,
        "party": person.last_party, "sitting": seat is not None,
        "current_seat": None if seat is None else {
            "constituency_no": seat.constituency_no, "constituency": seat.constituency_name,
            "type": seat.constituency_type, "party": seat.party, "assembly": seat.assembly_elected,
            "elected_in": seat.elected_in, "votes": seat.votes, "margin": seat.margin},
        "stats": {"times_contested": person.times_contested, "times_won": person.times_won,
                  "win_rate": _f(person.win_rate, 1), "best_vote_share": _f(person.best_vote_share),
                  "total_votes": person.total_votes},
        "education": person.education, "profession": person.profession}


def build_elections(db, person: Person) -> dict:
    rows = db.scalars(select(Election).where(Election.person_id == person.person_id)
                      .order_by(Election.year, Election.month)).all()
    return {"elections": [{
        "year": r.year, "month": r.month, "type": "Bye-election" if r.contest.lower().startswith("bye") else "General",
        "constituency_no": r.constituency_no, "constituency": r.constituency_name, "party": r.party,
        "votes": r.votes, "vote_share": _f(r.vote_share), "position": r.position, "won": r.won,
        "margin_votes": r.margin_votes, "margin_pct": _f(r.margin_pct)} for r in rows]}


def build_prediction(db, person: Person) -> dict:
    row = db.scalars(select(Prediction).where(Prediction.person_id == person.person_id)
                     .order_by(Prediction.chance.desc())).first()
    base = {"year": _num_setting(db, "forecast_year", int), "state": person.state,
            "test_year": _num_setting(db, "test_year", int),
            "model_accuracy_state": _accuracy(db, person.state), "model_accuracy_overall": _accuracy(db)}
    if row is None:
        return {**base, "available": False}
    return {**base, "available": True, "constituency_no": row.seat_no, "constituency": row.seat_name,
            "party": row.party, "chance": _f(row.chance, 1), "rank": row.rank, "contenders": row.contenders,
            "predicted_to_win": row.rank == 1, "confidence": row.confidence}


def build_mp_profile(db, p: MpPerson, user: User) -> dict:
    rows = db.scalars(select(LokSabhaResult).where(LokSabhaResult.person_id == p.person_id)
                      .order_by(LokSabhaResult.year)).all()
    latest_year = db.scalar(select(func.max(LokSabhaResult.year)))
    cur = next((r for r in reversed(rows) if r.won and r.year == latest_year), None)
    won = sum(r.won for r in rows)
    return {
        "username": user.username, "full_name": user.full_name, "kind": "mp",
        "name": p.name, "state": p.state, "sex": p.sex, "party": p.last_party, "sitting": cur is not None,
        "current_seat": None if cur is None else {
            "constituency_no": cur.constituency_no, "constituency": cur.constituency_name, "type": cur.constituency_type,
            "party": cur.party, "assembly": cur.year, "elected_in": f"Lok Sabha {cur.year}", "votes": cur.votes,
            "margin": cur.margin_votes},
        "stats": {"times_contested": len(rows), "times_won": won,
                  "win_rate": _f(100 * won / len(rows), 1) if rows else None,
                  "best_vote_share": _f(p.best_vote_share), "total_votes": p.total_votes},
        "education": None, "profession": None}


def build_mp_elections(db, p: MpPerson) -> dict:
    rows = db.scalars(select(LokSabhaResult).where(LokSabhaResult.person_id == p.person_id)
                      .order_by(LokSabhaResult.year)).all()
    return {"elections": [{
        "year": r.year, "month": None, "type": "Lok Sabha", "constituency_no": r.constituency_no,
        "constituency": r.constituency_name, "party": r.party, "votes": r.votes, "vote_share": _f(r.vote_share),
        "position": r.position, "won": r.won, "margin_votes": r.margin_votes, "margin_pct": _f(r.margin_pct)}
        for r in rows]}


def build_report(db, user: User) -> dict:
    """Everything one active user may see, keyed only by the person linked to their account."""
    if user.role == "mp":
        p = db.get(MpPerson, user.person_id)
        if p is None:
            raise HTTPException(403, "No election records are available for this account.")
        return {"profile": build_mp_profile(db, p, user), **build_mp_elections(db, p),
                "prediction": {"year": _num_setting(db, "forecast_year", int), "state": p.state, "available": False}}
    p = db.get(Person, user.person_id)
    if p is None:
        raise HTTPException(403, "No election records are available for this account.")
    return {"profile": build_profile(db, p, user), **build_elections(db, p), "prediction": build_prediction(db, p)}


# ---------------------------------------------------------------- the dashboard (one person; other candidates never named)
def _confidence(bands: dict | None, lead: float) -> str | None:
    """The model's own rule (main.py, pd.cut on the lead): up to Leaning = Toss-up, up to Likely = Leaning, above = Likely."""
    if bands is None:
        return None
    return "Toss-up" if lead <= bands["leaning"] else "Leaning" if lead <= bands["likely"] else "Likely"


def _party_colours() -> dict:
    try:
        data = json.loads(settings.party_colours_file.read_text(encoding="utf-8"))
        return {k: v for k, v in data.items() if not k.startswith("_") and isinstance(v, str)}
    except (OSError, ValueError):
        return {}


def _slug(text: str) -> str:
    return re.sub(r"[^a-z0-9]+", "-", text.lower()).strip("-")


def _contest_row(db, kind, state, year, contest, seat_no, month=None) -> SeatContest | None:
    q = select(SeatContest).where(SeatContest.kind == kind, SeatContest.state == state, SeatContest.year == year,
                                  SeatContest.seat_no == seat_no)
    rows = db.scalars(q if contest is None else q.where(SeatContest.contest == contest)).all()
    return next((r for r in rows if month is None or r.month == month), rows[0] if rows else None)


def _seat_contests(db, kind, state, seat_no, delimitation) -> list[SeatContest]:
    return db.scalars(select(SeatContest).where(SeatContest.kind == kind, SeatContest.state == state,
                                                SeatContest.seat_no == seat_no, SeatContest.delimitation == delimitation)
                      .order_by(SeatContest.year, SeatContest.month)).all()


def _latest(db, kind, state, general_only=False) -> SeatContest | None:
    q = select(SeatContest).where(SeatContest.kind == kind, SeatContest.state == state)
    if general_only:
        q = q.where(SeatContest.contest == ("Lok Sabha" if kind == "PC" else "General"))
    return db.scalars(q.order_by(SeatContest.year.desc(), SeatContest.month.desc().nulls_last())).first()


def _seat_parties(db, last: SeatContest | None, person_id: str, own_party: str | None, state: str) -> list[dict]:
    """Party vote % in the seat's last general election and each party's forecast chance, labelled
    own party / "Competitor A (BJP)" ... C / Others. Rows are by party; no candidate is named."""
    if last is None:
        return []
    votes = db.scalars(select(SeatPartyVote).where(SeatPartyVote.contest_id == last.id)).all()
    mine = next((v for v in votes if v.person_id == person_id), None)
    own = mine.party if mine else own_party
    by_party: dict[str, dict] = {}
    for v in votes:
        key = "__own__" if (v is mine or (mine is None and v.party == own and own != "IND")) else v.party
        d = by_party.setdefault(key, {"party": own if key == "__own__" else v.party, "votes": 0, "share": 0.0})
        d["votes"] += v.votes or 0
        d["share"] += v.vote_share or 0.0
    chances: dict[str, float] = {}
    if last.kind == "AC":
        for f in db.scalars(select(SeatForecast).where(SeatForecast.state == state, SeatForecast.seat_no == last.seat_no)):
            key = "__own__" if (f.person_id == person_id or (f.party == own and own != "IND")) else f.party
            chances[key] = chances.get(key, 0.0) + f.chance
    others = sorted((k for k in by_party if k != "__own__"), key=lambda k: -by_party[k]["votes"])
    out = []
    if "__own__" in by_party:
        out.append({"label": own, "party": own, "own": True, "vote_share": _f(by_party["__own__"]["share"], 1),
                    "forecast_chance": _f(chances.get("__own__"), 1)})
    for i, k in enumerate(others[:3]):
        out.append({"label": f"Competitor {'ABC'[i]} ({by_party[k]['party'] or 'IND'})", "party": by_party[k]["party"], "own": False,
                    "vote_share": _f(by_party[k]["share"], 1), "forecast_chance": _f(chances.get(k), 1)})
    shown = {"__own__", *others[:3]}
    rest = others[3:]
    # Others: every remaining party, including forecast contenders whose party did not stand last time
    rest_chance = [v for k, v in chances.items() if k not in shown]
    if rest or rest_chance:
        out.append({"label": "Others", "party": None, "own": False,
                    "vote_share": _f(sum(by_party[k]["share"] for k in rest), 1) if rest else None,
                    "forecast_chance": _f(sum(rest_chance), 1) if rest_chance else None})
    return out


def _history_rows(rows, kind) -> list[dict]:
    return [{"year": r.year, "type": ("Lok Sabha" if kind == "PC" else
                                      "Bye-election" if r.contest.lower().startswith("bye") else "General"),
             "seat_no": r.constituency_no, "seat": r.constituency_name, "party": r.party, "votes": r.votes,
             "vote_share": _f(r.vote_share), "position": r.position, "won": r.won, "margin": r.margin_votes}
            for r in rows]


def _with_rivals(db, out: list[dict], rows, contest_of, person_id: str) -> list[dict]:
    """Each contest's strongest rival: vote share from the stored margin (own share minus margin points) and the
    rival's party from the seat's party votes. Party only; the rival is never named."""
    for h, r in zip(out, rows):
        share, margin = getattr(r, "vote_share", None), getattr(r, "margin_pct", None)
        h["rival_share"] = _f(share - margin) if share is not None and margin is not None else None
        h["rival_party"] = None
        c = contest_of(r)
        if c is not None:
            votes = sorted(db.scalars(select(SeatPartyVote).where(SeatPartyVote.contest_id == c.id)),
                           key=lambda v: -(v.vote_share or 0))
            others = [v for v in votes if v.person_id != person_id and not (v.person_id is None and v.party == r.party
                                                                          and r.party != "IND" and v is votes[0] and r.won)]
            if others:
                h["rival_party"] = others[0].party or "IND"
                if h["rival_share"] is None and others[0].vote_share is not None:
                    h["rival_share"] = _f(others[0].vote_share)
    return out


def build_dashboard(db, user: User) -> dict:
    """Everything on the dashboard, for the one person linked to this account."""
    is_mp = user.role == "mp"
    kind = "PC" if is_mp else "AC"
    if is_mp:
        p = db.get(MpPerson, user.person_id)
        if p is None:
            raise HTTPException(403, "No election records are available for this account.")
        rows = db.scalars(select(LokSabhaResult).where(LokSabhaResult.person_id == p.person_id)
                          .order_by(LokSabhaResult.year)).all()
        contest_of = lambda r: _contest_row(db, "PC", p.state, r.year, None, r.constituency_no)  # noqa: E731
        education = profession = None
        state = p.state
    else:
        p = db.get(Person, user.person_id)
        if p is None:
            raise HTTPException(403, "No election records are available for this account.")
        rows = db.scalars(select(Election).where(Election.person_id == p.person_id)
                          .order_by(Election.year, Election.month)).all()
        contest_of = lambda r: _contest_row(db, "AC", r.state, r.year, r.contest, r.constituency_no, r.month)  # noqa: E731
        education, profession = p.education, p.profession
        state = p.state

    last_gen = _latest(db, kind, state, general_only=True)
    cur_delim = last_gen.delimitation if last_gen else None
    pred = None if is_mp else db.scalars(select(Prediction).where(Prediction.person_id == p.person_id)
                                         .order_by(Prediction.chance.desc())).first()
    cs = None if is_mp else db.get(CurrentSeat, p.person_id)
    bands = _bands(db)

    # current seat: the seat they hold, else their forecast seat, else their last seat if its boundaries are current
    seat_no = cs.constituency_no if cs else pred.seat_no if pred else None
    sitting = cs is not None
    if is_mp:                     # sitting = won the latest Lok Sabha general election (or a later bye-election)
        sitting = bool(last_gen) and any(r.won and r.year >= last_gen.year for r in rows)
    if seat_no is None and rows:
        c = contest_of(rows[-1])
        if c is not None and c.delimitation == cur_delim:
            seat_no = c.seat_no
    seat_hist = _seat_contests(db, kind, state, seat_no, cur_delim) if seat_no is not None else []
    seat_gen = [c for c in seat_hist if c.contest in ("General", "Lok Sabha")]
    seat_last = seat_gen[-1] if seat_gen else None
    district = next((c.district for c in reversed(seat_hist) if c.district), None)
    seat_type = next((c.seat_type for c in reversed(seat_hist) if c.seat_type), None)

    # profile
    wins = [r for r in rows if r.won]
    ages = [(r.age, r.year) for r in rows if getattr(r, "age", None)]
    this_year = sec.now().year
    age = {"age": ages[-1][0], "year": ages[-1][1], "years_since": this_year - ages[-1][1]} if ages else None
    shares = [r.vote_share for r in rows if r.vote_share is not None]
    profile = {
        "name": p.name, "party": p.last_party, "state": state, "sex": p.sex, "role": user.role,
        "seat": None if seat_no is None else {
            "no": seat_no, "name": seat_last.seat_name if seat_last else (cs.constituency_name if cs else None),
            "type": seat_type, "district": district},
        "age": age, "education": education, "profession": profession,
        "first_won": wins[0].year if wins else None, "terms_won": len(wins), "times_contested": len(rows),
        "win_rate": _f(100 * len(wins) / len(rows), 1) if rows else None, "sitting": sitting,
        "best_vote_share": _f(max(shares)) if shares else None,
        "last_vote_share": _f(rows[-1].vote_share) if rows else None}

    # KPIs
    last, prev = (rows[-1] if rows else None), (rows[-2] if len(rows) > 1 else None)
    last_c = contest_of(last) if last else None
    forecast = None
    if pred is not None:
        others = [f.chance for f in db.scalars(select(SeatForecast).where(
            SeatForecast.state == state, SeatForecast.seat_no == pred.seat_no)) if f.person_id != p.person_id]
        lead = pred.chance - (max(others) if others else 0.0)
        ahead = pred.rank == 1
        # leading: the model's own call for the seat; trailing: the model's bands applied to the gap to the leader
        conf = (pred.confidence if ahead and pred.confidence else _confidence(bands, abs(lead)))
        forecast = {"seat_no": pred.seat_no, "seat": pred.seat_name, "party": pred.party, "chance": _f(pred.chance, 1),
                    "rank": pred.rank, "contenders": pred.contenders, "ahead": ahead,
                    "lead": _f(lead, 1), "confidence": conf,
                    "call": "Toss-up" if conf == "Toss-up" else
                    f"{conf + ' ' if conf else 'Predicted '}{'win' if ahead else 'loss'}"}
    kpi = {
        "last_vote_share": _f(last.vote_share) if last else None, "last_year": last.year if last else None,
        "prev_vote_share": _f(prev.vote_share) if prev else None, "prev_year": prev.year if prev else None,
        "change": _f(last.vote_share - prev.vote_share) if last and prev and last.vote_share is not None
        and prev.vote_share is not None else None,
        "forecast": forecast,
        "electors": last_c.electors if last_c else None, "votes_cast": last_c.votes_cast if last_c else None,
        "turnout": _f(last_c.turnout) if last_c else None}

    # state map: every current seat with the party that won the last general election
    state_map = None
    if not is_mp and last_gen is not None:
        seats = db.scalars(select(SeatContest).where(SeatContest.kind == "AC", SeatContest.state == state,
                                                     SeatContest.contest == "General", SeatContest.year == last_gen.year)
                           .order_by(SeatContest.seat_no)).all()
        state_map = {"year": last_gen.year, "file": f"{_slug(state)}.geojson", "seats": [{"no": c.seat_no, "name": c.seat_name, "party": c.winner_party,
                                                       "mine": c.seat_no == seat_no} for c in seats]}

    factors = [] if is_mp else [{"factor": f.factor, "effect": f.effect, "size": _f(f.size, 3),
                                 "explanation": f.explanation} for f in db.scalars(
        select(PersonFactor).where(PersonFactor.person_id == p.person_id).order_by(PersonFactor.rank))]
    newest = _latest(db, kind, state)
    acc_state, acc_all = _accuracy(db, state), _accuracy(db)
    covered = _setting(db, "contests_covered")
    states = sorted(db.scalars(select(SeatContest.state).distinct()))
    first_year, last_year = db.execute(select(func.min(SeatContest.year), func.max(SeatContest.year))).one()
    fy, ty = _setting(db, "forecast_year"), _setting(db, "test_year")
    return {
        "profile": profile, "kpi": kpi,
        "seat_parties": {"year": seat_last.year if seat_last else None,
                         "rows": _seat_parties(db, seat_last, p.person_id, p.last_party, state)},
        "history": _with_rivals(db, _history_rows(rows, kind), rows, contest_of, p.person_id),
        "turnout": [{"year": c.year, "type": c.contest, "turnout": _f(c.turnout), "winner_party": c.winner_party}
                    for c in seat_hist],
        "state_map": state_map, "factors": factors,
        "meta": {"data_up_to": (f"{calendar.month_abbr[newest.month]} {newest.year}" if newest and newest.month
                                else str(newest.year) if newest else None),
                 "coverage": (f"{int(covered):,} contests, {first_year}-{last_year}, {', '.join(states)}"
                              if covered and states else None),
                 "states_count": len(states), "source": _setting(db, "data_source"),
                 "forecast_year": int(fy) if fy else None, "test_year": int(ty) if ty else None,
                 "accuracy_state": acc_state, "accuracy_overall": acc_all, "confidence_bands": bands,
                 "party_colours": _party_colours(), "refresh_seconds": settings.dashboard_refresh_seconds,
                 "generated_at": sec.now().isoformat(timespec="seconds"), "read_only": False}}


@app.get("/api/me/dashboard")
def my_dashboard(user: User = Depends(data_user), db=Depends(get_db)):
    return build_dashboard(db, user)


@app.get("/api/me/what-if")
def my_what_if(swing: int = Query(..., ge=-50, le=50, description="party vote-share swing in points"),
               user: User = Depends(data_user), db=Depends(get_db)):
    """The signed-in MLA's own forecast chance if their party's vote share swings by `swing` points."""
    lo, hi = _num_setting(db, "what_if_min", int), _num_setting(db, "what_if_max", int)
    step = _num_setting(db, "what_if_step", int) or 1
    if lo is None or hi is None:
        raise HTTPException(503, "What-if is not available. Run python main.py --rebuild.")
    if not lo <= swing <= hi or (swing - lo) % step:
        raise HTTPException(422, f"swing must be between {lo} and {hi} in steps of {step}")
    row = db.scalars(select(WhatIfChance).where(WhatIfChance.person_id == user.person_id,
                                                WhatIfChance.swing == swing)).first()
    if row is None:
        raise HTTPException(404, "No forecast for you in the next election")
    base = db.scalars(select(WhatIfChance).where(WhatIfChance.person_id == user.person_id,
                                                 WhatIfChance.swing == 0)).first()
    return {"swing": swing, "chance": round(row.chance, 1), "base_chance": round(base.chance, 1) if base else None,
            "min": lo, "max": hi, "step": step}


# ---------------------------------------------------------------- the logged-in user's own data only
@app.get("/api/me/profile")
def my_profile(user: User = Depends(data_user), db=Depends(get_db)):
    return build_report(db, user)["profile"]


@app.get("/api/me/elections")
def my_elections(user: User = Depends(data_user), db=Depends(get_db)):
    return {"elections": build_report(db, user)["elections"]}


@app.get("/api/me/prediction")
def my_prediction(user: User = Depends(data_user), db=Depends(get_db)):
    return build_report(db, user)["prediction"]


# ---------------------------------------------------------------- super admin: approve sign-ups
STATUSES = ("active", "disabled")


def _user_row(db, u: User) -> dict:
    return {"id": u.id, "username": u.username, "full_name": u.full_name, "email": u.email, "role": u.role,
            "state": u.state, "constituency": f"{u.constituency_no}. {u.constituency_name}", "status": u.status,
            "must_change": u.must_change, "created_at": u.created_at.isoformat(timespec="seconds"),
            "last_login_at": u.last_login_at.isoformat(timespec="seconds") if u.last_login_at else None,
            "person": person_card(db, u.role, u.person_id)}


def _get_user(db, user_id: int) -> User:
    u = db.get(User, user_id)
    if u is None:
        raise HTTPException(404, "No such account")
    return u


@app.get("/api/admin/summary")
def admin_summary(a: AdminSession = Depends(current_admin), db=Depends(get_db)):
    counts = dict(db.execute(select(User.status, func.count()).group_by(User.status)).all())
    return {"admin": a.username, "counts": {k: counts.get(k, 0) for k in STATUSES}}


@app.get("/api/admin/users")
def admin_users(status: str = "", q: str = "", page: int = 1,
                a: AdminSession = Depends(current_admin), db=Depends(get_db)):
    wanted = [x for x in status.split(",") if x in STATUSES] or list(STATUSES)
    stmt = select(User).where(User.status.in_(wanted))
    if q.strip():
        like = f"%{q.strip()[:60]}%"
        stmt = stmt.where(or_(User.full_name.ilike(like), User.username.ilike(like), User.email.ilike(like),
                              User.constituency_name.ilike(like)))
    total = db.scalar(select(func.count()).select_from(stmt.subquery()))
    size, page = 25, max(1, min(page, 1000))
    rows = db.scalars(stmt.order_by(User.created_at.desc()).offset((page - 1) * size).limit(size)).all()
    return {"total": total, "page": page, "pages": max(1, -(-total // size)), "rows": [_user_row(db, u) for u in rows]}


def _set_status(db, u: User, status: str):
    u.status = status
    if status == "disabled":
        db.execute(delete(Session).where(Session.user_id == u.id))
    db.commit()


@app.post("/api/admin/users/{user_id}/disable", dependencies=[Depends(csrf_check)])
def admin_disable(user_id: int, request: Request, a: AdminSession = Depends(current_admin), db=Depends(get_db)):
    u = _get_user(db, user_id)
    if u.status != "active":
        raise HTTPException(400, "Only active accounts can be disabled.")
    _set_status(db, u, "disabled")
    _audit(db, a.username, "disable", u.username, request)
    return {"status": "ok"}


@app.post("/api/admin/users/{user_id}/enable", dependencies=[Depends(csrf_check)])
def admin_enable(user_id: int, request: Request, a: AdminSession = Depends(current_admin), db=Depends(get_db)):
    u = _get_user(db, user_id)
    if u.status != "disabled":
        raise HTTPException(400, "Only disabled accounts can be enabled.")
    _set_status(db, u, "active")
    _audit(db, a.username, "enable", u.username, request)
    return {"status": "ok"}


@app.post("/api/admin/users/{user_id}/delete", dependencies=[Depends(csrf_check)])
def admin_delete(user_id: int, request: Request, a: AdminSession = Depends(current_admin), db=Depends(get_db)):
    """Removes the account and its sessions, so the person it was linked to can sign up again."""
    u = _get_user(db, user_id)
    label = f"{u.username} ({u.person_id or 'no person'})"
    db.execute(delete(Session).where(Session.user_id == u.id))
    db.delete(u)
    db.commit()
    _audit(db, a.username, "delete_account", label, request)
    return {"status": "ok"}


@app.post("/api/admin/users/{user_id}/reset-password", dependencies=[Depends(csrf_check)])
def admin_reset_password(user_id: int, request: Request, a: AdminSession = Depends(current_admin), db=Depends(get_db)):
    """A temporary password, shown to the admin once (never stored in plain or logged); it must be changed."""
    u = _get_user(db, user_id)
    temp = sec.new_temp_password()
    u.password_hash = sec.hash_secret(temp)
    u.must_change = True
    db.execute(delete(Session).where(Session.user_id == u.id))
    db.commit()
    sec.clear_failures(db, f"id:{u.username}")
    sec.clear_failures(db, f"id:{u.email}")
    _audit(db, a.username, "reset_password", u.username, request)
    return {"temp_password": temp}


@app.get("/api/admin/users/{user_id}/dashboard")
def admin_dashboard(user_id: int, request: Request, a: AdminSession = Depends(current_admin), db=Depends(get_db)):
    u = _get_user(db, user_id)
    if not u.person_id:
        raise HTTPException(404, "This account is not linked to a person.")
    dash = build_dashboard(db, u)
    dash["meta"]["read_only"] = True
    dash["account"] = {"username": u.username, "email": u.email, "status": u.status}
    _audit(db, a.username, "view_dashboard", u.username, request)
    return dash


@app.get("/api/admin/activity")
def admin_activity(page: int = 1, a: AdminSession = Depends(current_admin), db=Depends(get_db)):
    size, page = 50, max(1, min(page, 10000))
    total = db.scalar(select(func.count()).select_from(AuditLog))
    rows = db.scalars(select(AuditLog).order_by(AuditLog.id.desc()).offset((page - 1) * size).limit(size)).all()
    return {"page": page, "pages": max(1, -(-total // size)),
            "rows": [{"at": r.at.isoformat(timespec="seconds"), "actor": r.admin, "action": r.action,
                      "target": r.target, "ip": r.ip} for r in rows]}


# ---------------------------------------------------------------- super admin: forecast overview (every seat)
def _state_arg(state: str) -> str | None:
    state = (state or "").strip()
    return None if state in ("", "All") else state


def _last_general(db) -> dict:
    """(state, seat no) -> (year, winning party) of each state's newest general assembly election."""
    out = {}
    for st in _states(db):
        last = _latest(db, "AC", st, general_only=True)
        if last is None:
            continue
        for c in db.scalars(select(SeatContest).where(SeatContest.kind == "AC", SeatContest.state == st,
                                                      SeatContest.contest == "General", SeatContest.year == last.year)):
            out[(st, c.seat_no)] = (c.year, c.winner_party)
    return out


@app.get("/api/admin/overview")
def admin_overview(a: AdminSession = Depends(current_admin), db=Depends(get_db)):
    d = ad.data()
    s = d["seats"]
    sitting = s["Is_Sitting_MLA"].astype(bool)
    running = d["sitting_running"]
    won = int(sitting.sum())
    total_running = int(sum(running.values()))
    party = ad.party_table(None).sort_values(["Expected_Seats", "Predicted_Seats"], ascending=False)
    top = party.iloc[0]
    by_state = []
    for st, g in s.groupby("State"):
        n, r = int(g["Is_Sitting_MLA"].astype(bool).sum()), int(running.get(st, 0))
        by_state.append({"state": st, "predicted_to_win": n, "running": r, "pct": round(100 * n / r, 1) if r else None})
    return {
        "forecast_year": _num_setting(db, "forecast_year", int),
        "total_seats": int(len(s)), "states": ad.states(),
        "accounts": db.scalar(select(func.count()).select_from(User)),
        "toss_ups": int((s["Confidence"] == "Toss-up").sum()),
        "sitting": {"predicted_to_win": won, "running": total_running,
                    "pct": round(100 * won / total_running, 1) if total_running else None, "by_state": by_state},
        "top_party": {"party": top["Party"], "expected_seats": round(float(top["Expected_Seats"]), 1),
                      "predicted_seats": int(top["Predicted_Seats"])},
        "closest_seat": ad.seat_record(s.loc[s["Lead_%"].idxmin()]),
        "accuracy": [{"year": y, "overall": v["overall"], "seats": v["seats"], "by_state": v["by_state"]}
                     for y, v in sorted(d["accuracy"].items(), reverse=True)],
    }


@app.get("/api/admin/party-seats")
def admin_party_seats(state: str = "All", a: AdminSession = Depends(current_admin), db=Depends(get_db)):
    st = _state_arg(state)
    seats = ad.seats_for(st)
    in_scope = set(seats["State"])
    prev: dict[str, int] = {}
    years = set()
    for (sst, _no), (yr, party) in _last_general(db).items():
        if sst in in_scope and party:
            prev[party] = prev.get(party, 0) + 1
            years.add(yr)
    rows = {}
    for r in ad.party_table(st).itertuples(index=False):
        rows[r.Party] = {"party": r.Party, "predicted_seats": int(r.Predicted_Seats),
                         "expected_seats": round(float(r.Expected_Seats), 1), "last_seats": prev.pop(r.Party, 0)}
    for party, n in prev.items():
        rows[party] = {"party": party, "predicted_seats": 0, "expected_seats": 0.0, "last_seats": n}
    out = sorted(rows.values(), key=lambda r: (-r["expected_seats"], -r["last_seats"], r["party"]))
    return {"state": st or "All", "last_years": sorted(years), "forecast_year": _num_setting(db, "forecast_year", int),
            "total_seats": int(len(seats)), "rows": out}


@app.get("/api/admin/confidence")
def admin_confidence(state: str = "All", a: AdminSession = Depends(current_admin), db=Depends(get_db)):
    seats = ad.seats_for(_state_arg(state))
    counts = seats["Confidence"].value_counts()
    return {"state": _state_arg(state) or "All", "total": int(len(seats)), "bands": _bands(db),
            "rows": [{"confidence": c, "seats": int(counts.get(c, 0))} for c in ad.CONFIDENCE_ORDER]}


@app.get("/api/admin/holds-flips")
def admin_holds_flips(state: str = "All", a: AdminSession = Depends(current_admin), db=Depends(get_db)):
    seats = ad.seats_for(_state_arg(state))
    last = _last_general(db)
    hold = change = unknown = 0
    years = set()
    for st, no, party in zip(seats["State"], seats["Seat_No"], seats["Party"]):
        prev = last.get((st, int(no)))
        if prev is None or not prev[1]:
            unknown += 1
            continue
        years.add(prev[0])
        if prev[1] == party:
            hold += 1
        else:
            change += 1
    return {"state": _state_arg(state) or "All", "total": int(len(seats)), "last_years": sorted(years),
            "hold": hold, "change": change, "unknown": unknown}


SEAT_SORTS = {"state": ["State", "Seat_No"], "seat_no": ["Seat_No", "State"], "seat": ["Constituency"],
              "predicted_mla": ["Predicted_MLA"], "party": ["Party", "State", "Seat_No"], "chance": ["Chance_%"],
              "runner_up": ["Runner_Up"], "runner_up_party": ["Runner_Up_Party"], "lead": ["Lead_%"],
              "confidence": ["_conf", "Lead_%"], "sitting_mla": ["Is_Sitting_MLA", "State", "Seat_No"]}
CSV_COLUMNS = [("state", "State"), ("seat_no", "Seat no"), ("seat", "Constituency"), ("predicted_mla", "Predicted MLA"),
               ("party", "Party"), ("chance", "Chance %"), ("runner_up", "Runner-up"),
               ("runner_up_party", "Runner-up party"), ("runner_up_chance", "Runner-up chance %"), ("lead", "Lead pts"),
               ("confidence", "Confidence"), ("sitting_mla", "Sitting MLA")]


def _csv_cell(v):
    if isinstance(v, bool):
        return "Yes" if v else "No"
    if isinstance(v, str) and v[:1] in ("=", "+", "-", "@", "\t", "\r"):
        return "'" + v                                      # never let a spreadsheet run a cell as a formula
    return "" if v is None else v


@app.get("/api/admin/seats")
def admin_seats(request: Request, state: str = "All", party: str = "", confidence: str = "", q: str = "", sort: str = "state",
                order: str = "asc", page: int = 1, size: int = 25, format: str = "json",
                a: AdminSession = Depends(current_admin), db=Depends(get_db)):
    s = ad.seats_for(_state_arg(state))
    parties = sorted(s["Party"].dropna().unique())
    if party:
        s = s[s["Party"] == party]
    if confidence:
        if confidence not in ad.CONFIDENCE_ORDER:
            raise HTTPException(400, "Unknown confidence")
        s = s[s["Confidence"] == confidence]
    q = q.strip()[:60]
    if q:
        hit = (s["Constituency"].str.contains(q, case=False, regex=False)
               | s["Predicted_MLA"].str.contains(q, case=False, regex=False)
               | s["Runner_Up"].fillna("").str.contains(q, case=False, regex=False)
               | (s["Seat_No"].astype(str) == q))
        s = s[hit]
    cols = SEAT_SORTS.get(sort, SEAT_SORTS["state"])
    s = s.assign(_conf=s["Confidence"].map({c: i for i, c in enumerate(ad.CONFIDENCE_ORDER)}))
    s = s.sort_values(cols, ascending=order != "desc", kind="stable")
    if format == "csv":
        buf = io.StringIO()
        w = csv.writer(buf)
        w.writerow([h for _, h in CSV_COLUMNS])
        for _, r in s.iterrows():
            rec = ad.seat_record(r)
            w.writerow([_csv_cell(rec[k]) for k, _ in CSV_COLUMNS])
        name = f"seat_predictions_{_setting(db, 'forecast_year', '')}_{_slug(_state_arg(state) or 'all')}.csv"
        _audit(db, a.username, "export_seats", f"{state or 'All'} {len(s)} rows", request)
        return Response("\ufeff" + buf.getvalue(), media_type="text/csv; charset=utf-8",
                        headers={"Content-Disposition": f'attachment; filename="{name}"'})
    size = max(10, min(size, 100))
    total = int(len(s))
    pages = max(1, -(-total // size))
    page = max(1, min(page, pages))
    rows = [ad.seat_record(r) for _, r in s.iloc[(page - 1) * size: page * size].iterrows()]
    return {"total": total, "page": page, "pages": pages, "size": size, "rows": rows, "parties": parties,
            "states": ad.states(), "confidences": list(ad.CONFIDENCE_ORDER)}


RECENT_ACTIONS = ("signup", "login", "admin_login")


@app.get("/api/admin/activity/recent")
def admin_activity_recent(a: AdminSession = Depends(current_admin), db=Depends(get_db)):
    rows = db.scalars(select(AuditLog).where(AuditLog.action.in_(RECENT_ACTIONS))
                      .order_by(AuditLog.id.desc()).limit(10)).all()
    names = dict(db.execute(select(User.username, User.full_name)
                            .where(User.username.in_({r.admin for r in rows}))).all())
    return {"rows": [{"at": r.at.isoformat(timespec="seconds"), "actor": r.admin, "action": r.action,
                      "name": names.get(r.admin) or ("Super admin" if r.action == "admin_login" else r.admin)}
                     for r in rows]}


# ---------------------------------------------------------------- super admin: pick any MLA and view their dashboard
PERSON_ID_RE = re.compile(r"^[A-Za-z0-9_.-]{1,32}$")


def _mla_index(db) -> list[dict]:
    """Every person who won a current assembly seat: their newest seat and party, and the years they won it."""
    seat_names = {(s.state, s.no): s.name for s in db.scalars(select(Seat).where(Seat.kind == "AC"))}
    accounts = dict(db.execute(select(User.person_id, User.username).where(User.person_id.is_not(None))).all())
    people: dict[str, dict] = {}
    for w in db.scalars(select(SeatWinner).where(SeatWinner.kind == "AC").order_by(SeatWinner.year)):
        e = people.setdefault(w.person_id, {"person_id": w.person_id, "years": []})
        e.update(name=w.name, state=w.state, seat_no=w.seat_no, seat=seat_names.get((w.state, w.seat_no)),
                 party=w.party)
        if w.year not in e["years"]:
            e["years"].append(w.year)
    for e in people.values():
        e["username"] = accounts.get(e["person_id"])
    return list(people.values())


@app.get("/api/admin/mlas")
def admin_mlas(q: str = "", state: str = "", seat_no: int | None = None, limit: int = 20,
               a: AdminSession = Depends(current_admin), db=Depends(get_db)):
    rows = _mla_index(db)
    if state:
        rows = [e for e in rows if e["state"] == state]
    if seat_no is not None:
        rows = [e for e in rows if e["seat_no"] == seat_no]
    words = _tokens(q[:80])
    if words:
        def hay(e):
            return " ".join(_tokens(" ".join(str(x) for x in (e["name"], e["seat"], e["seat_no"], e["state"],
                                                               e["party"], e["username"] or "", e["person_id"]))))
        rows = [e for e in rows if all(w in hay(e) for w in words)]
    rows.sort(key=lambda e: (-max(e["years"]), e["name"]))
    return {"total": len(rows), "rows": rows[:max(1, min(limit, 50))]}


@app.get("/api/admin/constituencies")
def admin_constituencies(state: str, a: AdminSession = Depends(current_admin), db=Depends(get_db)):
    rows = db.scalars(select(Seat).where(Seat.kind == "AC", Seat.state == state).order_by(Seat.no)).all()
    return {"state": state, "rows": [{"no": s.no, "name": s.name} for s in rows]}


@app.get("/api/admin/mla/{person_id}/dashboard")
def admin_mla_dashboard(person_id: str, request: Request, a: AdminSession = Depends(current_admin), db=Depends(get_db)):
    """The person comes from the URL here (admin only); /api/me/* still takes it only from the MLA's own session."""
    p = db.get(Person, person_id) if PERSON_ID_RE.match(person_id) else None
    if p is None:
        raise HTTPException(404, "No such MLA")
    dash = build_dashboard(db, SimpleNamespace(role="mla", person_id=p.person_id))
    dash["meta"]["read_only"] = True
    acct = db.scalar(select(User).where(User.person_id == p.person_id))
    dash["account"] = {"username": acct.username, "status": acct.status} if acct else None
    seat = dash["profile"]["seat"]
    dash["viewing"] = {"person_id": p.person_id, "name": p.name, "state": p.state,
                       "seat": f"{seat['no']}-{seat['name']}" if seat and seat.get("name") else None}
    _audit(db, a.username, "view_mla", f"{p.person_id} {p.name}", request)
    return dash


from .public_api import router as public_router  # noqa: E402  (uses the helpers above)
from .leader_api import admin_router as admin_leader_router, router as leader_router  # noqa: E402

app.include_router(public_router)
app.include_router(leader_router)
app.include_router(admin_leader_router)


@app.exception_handler(HTTPException)
async def http_error(_: Request, exc: HTTPException):
    return JSONResponse({"detail": exc.detail}, status_code=exc.status_code, headers=exc.headers)
