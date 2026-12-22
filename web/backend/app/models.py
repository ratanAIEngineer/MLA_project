from datetime import datetime

from sqlalchemy import Boolean, DateTime, Float, ForeignKey, Integer, String, Text
from sqlalchemy.orm import Mapped, mapped_column

from .db import Base


# ---------------------------------------------------------------- election data (read-only, from import_data.py)
class Person(Base):
    __tablename__ = "people"
    person_id: Mapped[str] = mapped_column(String(32), primary_key=True)
    state: Mapped[str] = mapped_column(String(40))
    name: Mapped[str] = mapped_column(String(200))
    sex: Mapped[str | None] = mapped_column(String(8))
    times_contested: Mapped[int] = mapped_column(Integer)
    times_won: Mapped[int] = mapped_column(Integer)
    win_rate: Mapped[float | None] = mapped_column(Float)
    sitting_now: Mapped[bool] = mapped_column(Boolean, default=False)
    first_contest: Mapped[int | None] = mapped_column(Integer)
    last_contest: Mapped[int | None] = mapped_column(Integer)
    constituencies: Mapped[str | None] = mapped_column(Text)
    parties: Mapped[str | None] = mapped_column(Text)
    last_party: Mapped[str | None] = mapped_column(String(40))
    best_vote_share: Mapped[float | None] = mapped_column(Float)
    total_votes: Mapped[int | None] = mapped_column(Integer)
    education: Mapped[str | None] = mapped_column(String(100))
    profession: Mapped[str | None] = mapped_column(String(200))


class Election(Base):
    __tablename__ = "elections"
    id: Mapped[int] = mapped_column(Integer, primary_key=True)
    person_id: Mapped[str] = mapped_column(ForeignKey("people.person_id"), index=True)
    state: Mapped[str] = mapped_column(String(40))
    year: Mapped[int] = mapped_column(Integer)
    month: Mapped[int | None] = mapped_column(Integer)
    contest: Mapped[str] = mapped_column(String(40))
    constituency_no: Mapped[int] = mapped_column(Integer)
    constituency_name: Mapped[str] = mapped_column(String(120))
    constituency_type: Mapped[str | None] = mapped_column(String(10))
    party: Mapped[str | None] = mapped_column(String(40))
    votes: Mapped[int | None] = mapped_column(Integer)
    vote_share: Mapped[float | None] = mapped_column(Float)
    position: Mapped[int | None] = mapped_column(Integer)
    won: Mapped[bool] = mapped_column(Boolean)
    margin_votes: Mapped[int | None] = mapped_column(Integer)      # + lead over runner-up if won, - gap to winner if lost
    margin_pct: Mapped[float | None] = mapped_column(Float)
    age: Mapped[int | None] = mapped_column(Integer)                # age at this election, if published


class CurrentSeat(Base):
    __tablename__ = "current_seat"
    person_id: Mapped[str] = mapped_column(ForeignKey("people.person_id"), primary_key=True)
    state: Mapped[str] = mapped_column(String(40))
    assembly_elected: Mapped[int] = mapped_column(Integer)
    constituency_no: Mapped[int] = mapped_column(Integer)
    constituency_name: Mapped[str] = mapped_column(String(120))
    constituency_type: Mapped[str | None] = mapped_column(String(10))
    party: Mapped[str | None] = mapped_column(String(40))
    elected_in: Mapped[str | None] = mapped_column(String(60))
    votes: Mapped[int | None] = mapped_column(Integer)
    margin: Mapped[int | None] = mapped_column(Integer)


class Prediction(Base):
    __tablename__ = "prediction"
    id: Mapped[int] = mapped_column(Integer, primary_key=True)
    person_id: Mapped[str] = mapped_column(ForeignKey("people.person_id"), index=True)
    state: Mapped[str] = mapped_column(String(40))
    seat_no: Mapped[int] = mapped_column(Integer)
    seat_name: Mapped[str] = mapped_column(String(120))
    party: Mapped[str | None] = mapped_column(String(40))
    chance: Mapped[float] = mapped_column(Float)
    rank: Mapped[int] = mapped_column(Integer)
    contenders: Mapped[int] = mapped_column(Integer)
    confidence: Mapped[str | None] = mapped_column(String(20))      # confidence of the seat call (lead of the top contender)


class Setting(Base):
    __tablename__ = "settings"
    key: Mapped[str] = mapped_column(String(80), primary_key=True)
    value: Mapped[str] = mapped_column(Text)


class Seat(Base):
    """Current seats people can sign up for: assembly (AC) seats per state, Lok Sabha (PC) seats for Punjab."""
    __tablename__ = "seats"
    id: Mapped[int] = mapped_column(Integer, primary_key=True)
    kind: Mapped[str] = mapped_column(String(2))                                   # "AC" or "PC"
    state: Mapped[str] = mapped_column(String(40), index=True)
    no: Mapped[int] = mapped_column(Integer)
    name: Mapped[str] = mapped_column(String(120))


class SeatWinner(Base):
    """Who won each current seat (for "Is this you?" matching)."""
    __tablename__ = "seat_winners"
    id: Mapped[int] = mapped_column(Integer, primary_key=True)
    kind: Mapped[str] = mapped_column(String(2))
    state: Mapped[str] = mapped_column(String(40), index=True)
    seat_no: Mapped[int] = mapped_column(Integer, index=True)                     # current seat number
    year: Mapped[int] = mapped_column(Integer)
    person_id: Mapped[str] = mapped_column(String(32), index=True)
    name: Mapped[str] = mapped_column(String(200))
    party: Mapped[str | None] = mapped_column(String(40))


class MpPerson(Base):
    __tablename__ = "mp_people"
    person_id: Mapped[str] = mapped_column(String(32), primary_key=True)
    state: Mapped[str] = mapped_column(String(40))
    name: Mapped[str] = mapped_column(String(200))
    sex: Mapped[str | None] = mapped_column(String(8))
    times_contested: Mapped[int] = mapped_column(Integer)
    times_won: Mapped[int] = mapped_column(Integer)
    last_party: Mapped[str | None] = mapped_column(String(40))
    best_vote_share: Mapped[float | None] = mapped_column(Float)
    total_votes: Mapped[int | None] = mapped_column(Integer)


class LokSabhaResult(Base):
    __tablename__ = "ls_results"
    id: Mapped[int] = mapped_column(Integer, primary_key=True)
    person_id: Mapped[str] = mapped_column(ForeignKey("mp_people.person_id"), index=True)
    year: Mapped[int] = mapped_column(Integer)
    constituency_no: Mapped[int] = mapped_column(Integer)
    constituency_name: Mapped[str] = mapped_column(String(120))
    constituency_type: Mapped[str | None] = mapped_column(String(10))
    party: Mapped[str | None] = mapped_column(String(40))
    votes: Mapped[int | None] = mapped_column(Integer)
    vote_share: Mapped[float | None] = mapped_column(Float)
    position: Mapped[int | None] = mapped_column(Integer)
    won: Mapped[bool] = mapped_column(Boolean)
    margin_votes: Mapped[int | None] = mapped_column(Integer)
    margin_pct: Mapped[float | None] = mapped_column(Float)


class SeatContest(Base):
    """One contest in one seat (assembly "AC" or Punjab Lok Sabha "PC"): turnout and the winning party.
    Holds no candidate names."""
    __tablename__ = "seat_contests"
    id: Mapped[int] = mapped_column(Integer, primary_key=True)
    kind: Mapped[str] = mapped_column(String(2))
    state: Mapped[str] = mapped_column(String(40), index=True)
    year: Mapped[int] = mapped_column(Integer)
    month: Mapped[int | None] = mapped_column(Integer)
    contest: Mapped[str] = mapped_column(String(40))                                # General / Bye-election / Lok Sabha
    delimitation: Mapped[str] = mapped_column(String(20))                           # boundaries in force
    seat_no: Mapped[int] = mapped_column(Integer, index=True)
    seat_name: Mapped[str] = mapped_column(String(120))
    seat_type: Mapped[str | None] = mapped_column(String(10))
    district: Mapped[str | None] = mapped_column(String(80))
    electors: Mapped[int | None] = mapped_column(Integer)
    votes_cast: Mapped[int | None] = mapped_column(Integer)
    turnout: Mapped[float | None] = mapped_column(Float)
    winner_party: Mapped[str | None] = mapped_column(String(40))


class SeatPartyVote(Base):
    """Votes per party in one contest. Independents are one row each (party "IND"), still without names."""
    __tablename__ = "seat_party_votes"
    id: Mapped[int] = mapped_column(Integer, primary_key=True)
    contest_id: Mapped[int] = mapped_column(ForeignKey("seat_contests.id", ondelete="CASCADE"), index=True)
    party: Mapped[str] = mapped_column(String(40))
    votes: Mapped[int | None] = mapped_column(Integer)
    vote_share: Mapped[float | None] = mapped_column(Float)
    person_id: Mapped[str | None] = mapped_column(String(32), index=True)       # internal: finds the user's own row; never returned


class SeatForecast(Base):
    """Forecast chance of each contender in each current assembly seat, stored without names."""
    __tablename__ = "seat_forecasts"
    id: Mapped[int] = mapped_column(Integer, primary_key=True)
    state: Mapped[str] = mapped_column(String(40), index=True)
    seat_no: Mapped[int] = mapped_column(Integer, index=True)
    party: Mapped[str] = mapped_column(String(40))
    chance: Mapped[float] = mapped_column(Float)
    person_id: Mapped[str | None] = mapped_column(String(32), index=True)       # internal: finds the user's own row; never returned


class WhatIfChance(Base):
    """A contender's forecast chance if their party's vote share swings by `swing` points (sheet What_If)."""
    __tablename__ = "what_if"
    id: Mapped[int] = mapped_column(Integer, primary_key=True)
    person_id: Mapped[str] = mapped_column(String(32), index=True)
    swing: Mapped[int] = mapped_column(Integer)
    chance: Mapped[float] = mapped_column(Float)


class PersonFactor(Base):
    """Top factors behind one person's forecast chance (from the predictions workbook, sheet Factors)."""
    __tablename__ = "person_factors"
    id: Mapped[int] = mapped_column(Integer, primary_key=True)
    person_id: Mapped[str] = mapped_column(String(32), index=True)
    state: Mapped[str] = mapped_column(String(40))
    seat_no: Mapped[int] = mapped_column(Integer)
    rank: Mapped[int] = mapped_column(Integer)
    factor: Mapped[str] = mapped_column(String(80))
    effect: Mapped[str] = mapped_column(String(10))                                # positive / negative
    size: Mapped[float] = mapped_column(Float)                                     # log-odds
    explanation: Mapped[str | None] = mapped_column(String(160))                   # plain English, from the model output


# ---------------------------------------------------------------- accounts (self sign-up, active straight away)
class User(Base):
    __tablename__ = "users"
    id: Mapped[int] = mapped_column(Integer, primary_key=True)
    username: Mapped[str] = mapped_column(String(60), unique=True)
    email: Mapped[str] = mapped_column(String(254), unique=True)                  # stored lower case
    full_name: Mapped[str] = mapped_column(String(120))
    role: Mapped[str] = mapped_column(String(3))                                   # "mla" or "mp"
    state: Mapped[str] = mapped_column(String(40))
    constituency_no: Mapped[int] = mapped_column(Integer)
    constituency_name: Mapped[str] = mapped_column(String(120))
    person_id: Mapped[str | None] = mapped_column(String(32), unique=True)         # one account per person
    status: Mapped[str] = mapped_column(String(10), default="active")             # active / disabled
    password_hash: Mapped[str] = mapped_column(String(255))
    must_change: Mapped[bool] = mapped_column(Boolean, default=False)
    created_at: Mapped[datetime] = mapped_column(DateTime)
    last_login_at: Mapped[datetime | None] = mapped_column(DateTime)


class Session(Base):
    __tablename__ = "user_sessions"
    token_hash: Mapped[str] = mapped_column(String(64), primary_key=True)          # sha256 of the cookie value
    user_id: Mapped[int] = mapped_column(ForeignKey("users.id", ondelete="CASCADE"), index=True)
    csrf_token: Mapped[str] = mapped_column(String(128))
    created_at: Mapped[datetime] = mapped_column(DateTime)
    expires_at: Mapped[datetime] = mapped_column(DateTime)
    remember: Mapped[bool] = mapped_column(Boolean, default=False)


class LoginFailure(Base):
    __tablename__ = "login_failures"
    id: Mapped[int] = mapped_column(Integer, primary_key=True)
    key: Mapped[str] = mapped_column(String(120), index=True)                      # "id:PB0001" or "ip:1.2.3.4"
    at: Mapped[datetime] = mapped_column(DateTime, index=True)


# ---------------------------------------------------------------- super admin (approves sign-ups)
class Admin(Base):
    __tablename__ = "admins"
    username: Mapped[str] = mapped_column(String(40), primary_key=True)           # lower case, never MLA-ID shaped
    password_hash: Mapped[str] = mapped_column(String(255))
    created_at: Mapped[datetime] = mapped_column(DateTime)
    last_login_at: Mapped[datetime | None] = mapped_column(DateTime)


class AdminSession(Base):
    __tablename__ = "admin_sessions"
    token_hash: Mapped[str] = mapped_column(String(64), primary_key=True)
    username: Mapped[str] = mapped_column(ForeignKey("admins.username", ondelete="CASCADE"), index=True)
    csrf_token: Mapped[str] = mapped_column(String(128))
    created_at: Mapped[datetime] = mapped_column(DateTime)
    expires_at: Mapped[datetime] = mapped_column(DateTime)


class AuditLog(Base):
    __tablename__ = "audit_log"
    id: Mapped[int] = mapped_column(Integer, primary_key=True)
    at: Mapped[datetime] = mapped_column(DateTime, index=True)
    admin: Mapped[str] = mapped_column(String(60))                                 # who did it (admin or username)
    action: Mapped[str] = mapped_column(String(40))
    target: Mapped[str | None] = mapped_column(String(80))
    ip: Mapped[str | None] = mapped_column(String(64))


# ---------------------------------------------------------------- leaders (created only by the super admin)
class Leader(Base):
    """A party/state leader: may open the prediction report of any MLA in their allowed states. No self sign-up."""
    __tablename__ = "leaders"
    __table_args__ = {"sqlite_autoincrement": True}                                 # ids are never reused
    id: Mapped[int] = mapped_column(Integer, primary_key=True)
    full_name: Mapped[str] = mapped_column(String(120))
    email: Mapped[str] = mapped_column(String(254), unique=True)                  # stored lower case
    states: Mapped[str] = mapped_column(Text)                                      # "*" = all, else "Goa|Punjab"
    status: Mapped[str] = mapped_column(String(10), default="active")             # active / disabled
    password_hash: Mapped[str] = mapped_column(String(255))
    must_change: Mapped[bool] = mapped_column(Boolean, default=True)
    created_at: Mapped[datetime] = mapped_column(DateTime)
    last_login_at: Mapped[datetime | None] = mapped_column(DateTime)
    seen_at: Mapped[datetime | None] = mapped_column(DateTime)                    # last time the bell was opened


class LeaderSession(Base):
    __tablename__ = "leader_sessions"
    token_hash: Mapped[str] = mapped_column(String(64), primary_key=True)
    leader_id: Mapped[int] = mapped_column(ForeignKey("leaders.id", ondelete="CASCADE"), index=True)
    csrf_token: Mapped[str] = mapped_column(String(128))
    created_at: Mapped[datetime] = mapped_column(DateTime)
    expires_at: Mapped[datetime] = mapped_column(DateTime)


class LeaderWatch(Base):
    __tablename__ = "leader_watchlist"
    id: Mapped[int] = mapped_column(Integer, primary_key=True)
    leader_id: Mapped[int] = mapped_column(ForeignKey("leaders.id", ondelete="CASCADE"), index=True)
    person_id: Mapped[str] = mapped_column(String(32))
    added_at: Mapped[datetime] = mapped_column(DateTime)
