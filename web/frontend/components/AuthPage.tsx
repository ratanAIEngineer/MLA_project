"use client";
import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { useEffect, useId, useState, type FormEvent, type ReactNode } from "react";

import { ApiError, apiGet, apiPost } from "@/lib/api";
import { goFresh, homeFor, safeNext } from "@/lib/nav";
import { Alert, BuildingIcon, Field, MailIcon, PasswordField } from "./ui";

type Role = "mla" | "mp";
type Winner = { person_id: string; role: Role; name: string; party: string | null; years_won: number[] };
type Info = { states: number; assembly_seats: number | null; model_accuracy: number | null; test_year: number | null; forecast_year: number | null };
type Errors = Partial<Record<"state" | "seat" | "person" | "full_name" | "email" | "password" | "confirm" | "confirmed", string>>;

const title = (s: string) => s.toLowerCase().replace(/(^|[\s(.-])([a-z])/g, (_, a, b) => a + b.toUpperCase());
const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;
const PASSWORD_RULE = "At least 8 characters with a letter and a number";
const ICON = {
  pin: "M12 21s-7-6.2-7-11a7 7 0 1114 0c0 4.8-7 11-7 11zM12 12a2 2 0 100-4 2 2 0 000 4z",
  seat: "M3 21h18M5 21V10l7-5 7 5v11M9 21v-6h6v6",
  login: "M15 3h4a2 2 0 012 2v14a2 2 0 01-2 2h-4M10 17l5-5-5-5M15 12H3",
  add: "M16 21v-2a4 4 0 00-4-4H6a4 4 0 00-4 4v2M9 11a4 4 0 100-8 4 4 0 000 8zM20 8v6M23 11h-6",
  back: "M15 18l-6-6 6-6",
  check: "M5 12l5 5 9-10",
  seats: "M3 21h18M5 21V10l7-5 7 5v11M9 21v-6h6v6",
  chart: "M3 3v18h18M7 15l4-4 3 3 5-6",
  target: "M12 22a10 10 0 100-20 10 10 0 000 20zM12 18a6 6 0 100-12 6 6 0 000 12zM12 14a2 2 0 100-4 2 2 0 000 4z",
  lock: "M5 11h14v10H5zM8 11V7a4 4 0 118 0v4",
  arrowL: "M19 12H5M11 18l-6-6 6-6",
  arrowR: "M5 12h14M13 6l6 6-6 6",
  bars: "M4 20h16M6 16v-4M10 16V8M14 16v-6M18 16V5",
  shield: "M12 3l8 3v6c0 5-3.5 8-8 9-4.5-1-8-4-8-9V6zM8.5 12l2.5 2.5L15.5 10",
  refresh: "M20 11a8 8 0 00-14.3-4.9L4 8M4 4v4h4M4 13a8 8 0 0014.3 4.9L20 16M20 20v-4h-4",
};
const Svg = ({ d, className = "h-[18px] w-[18px]" }: { d: string; className?: string }) => (
  <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={1.8} strokeLinecap="round" strokeLinejoin="round" className={className} aria-hidden="true"><path d={d} /></svg>
);

// ---------------------------------------------------------------- page frame

/** Real numbers for the header line and the stat cards (public, no account data). */
function useAuthInfo() {
  const [info, setInfo] = useState<Info | null>(null);
  const [years, setYears] = useState<{ from: number; to: number } | null>(null);
  useEffect(() => {
    apiGet<Info>("/api/public/info").then(setInfo, () => {});
    apiGet<{ states: Record<string, { general: number[]; bye: number[] }> }>("/api/public/timeline").then((t) => {
      const ys = Object.values(t.states).flatMap((s) => [...s.general, ...s.bye]);
      if (ys.length) setYears({ from: Math.min(...ys), to: Math.max(...ys) });
    }, () => {});
  }, []);
  return { info, years };
}

function TopBar() {
  return (
    <header className="g4-top">
      <span className="g4-logo"><BuildingIcon className="h-8 w-8" /></span>
      <span className="min-w-0"><span className="g4-top-t">Election Insight Portal</span></span>
      <Link href="/" className="g4-back"><Svg d={ICON.arrowL} className="h-[18px] w-[18px]" />Back to predictions</Link>
    </header>
  );
}

function LeftPanel({ info, years }: ReturnType<typeof useAuthInfo>) {
  const na = "Not available";
  return (
    <aside className="g4-left">
      <h1 className="g4-h1 g4-3d">Your seat, your record,<br /><em>your next election</em></h1>
      <div className="g4-stats">
        <div className="g4-stat"><i className="g"><Svg d={ICON.seats} className="h-7 w-7" /></i><span><b>{info?.assembly_seats ?? na}</b><small>Seats</small></span></div>
        <div className="g4-stat"><i className="b"><Svg d={ICON.chart} className="h-7 w-7" /></i><span><b>{years ? `${years.to - years.from} years` : na}</b><small>{years ? `Results since ${years.from}` : "Results"}</small></span></div>
        <div className="g4-stat"><i className="p"><Svg d={ICON.target} className="h-7 w-7" /></i>
          <span><b>{info?.model_accuracy != null ? `${info.model_accuracy.toFixed(1)}%` : na}</b><small>Seats correct{info?.test_year ? ` (${info.test_year} test)` : ""}</small></span></div>
      </div>
    </aside>
  );
}

function Strip() {
  const items: [string, string, string][] = [
    [ICON.bars, "Data-driven", "insights"],
    [ICON.shield, "Tested on", "past elections"],
    [ICON.refresh, "Updated after", "every election"],
  ];
  return (
    <ul className="g4-strip" aria-label="About the forecasts">
      {items.map(([d, a, b]) => <li key={a}><Svg d={d} className="g4-strip-i" /><span>{a}<br />{b}</span></li>)}
    </ul>
  );
}

/** Generic decorative skyline (domes and towers, no real monument). */
function Skyline() {
  return (
    <svg className="g4-sky" viewBox="0 0 600 120" preserveAspectRatio="xMaxYMax meet" aria-hidden="true">
      <path fill="currentColor" d="M0 120V96h30V80h14v16h20V70l10-8 10 8v26h18V58h8V46h6v12h8v38h22V84a18 18 0 0136 0v12h16V64h4V50h4v14h4v32h24V76h40v20h14V60a26 26 0 0152 0v36h18V72h10V58h6v14h10v24h20V82h30v14h16V66l8-6 8 6v30h22V78a14 14 0 0128 0v18h30v24z" />
    </svg>
  );
}

/** Saffron / white / green colour bands sweeping across the top-left corner (no symbols). */
function Swoosh() {
  return (
    <svg className="g4-swoosh" viewBox="0 0 520 260" preserveAspectRatio="xMinYMin meet" aria-hidden="true">
      <path d="M0 150C70 76 210 28 470 14C250 12 92 36 0 92z" fill="#FF9933" opacity=".92" />
      <path d="M0 196C80 108 230 46 500 26C260 32 100 76 0 150z" fill="#ffffff" opacity=".95" />
      <path d="M0 250C90 148 250 64 520 38C270 54 104 116 0 196z" fill="#138808" opacity=".9" />
    </svg>
  );
}

/** Background, header, left panel and the card. Shared with the change-password page. */
export function AuthShell({ children, heading = "Representative access", sub = "Election Insight Portal" }: { children: ReactNode; heading?: string; sub?: string }) {
  const data = useAuthInfo();
  return (
    <div className="g4">
      <div className="g4-bg" aria-hidden="true" />
      <div className="g4-panel" aria-hidden="true"><span className="a1" /><span className="a2" /></div>
      <Skyline />
      <Swoosh />
      <TopBar />
      <main className="g4-main">
        <LeftPanel {...data} />
        <section className="g4-right">
          <div className="g4-card">
            <div className="g4-card-h">
              <span className="g4-logo"><BuildingIcon className="h-8 w-8" /></span>
              <div className="min-w-0">
                <p className="g4-card-t">{heading}</p>
                <p className="g4-card-s">{sub}</p>
              </div>
            </div>
            {children}
          </div>
        </section>
      </main>
      <Strip />
    </div>
  );
}

// ---------------------------------------------------------------- small parts
function RoleCards({ role, setRole }: { role: Role; setRole: (r: Role) => void }) {
  const opts: [Role, string, string][] = [["mla", "MLA", "Member of Legislative Assembly (State)"], ["mp", "MP", "Member of Parliament (Lok Sabha)"]];
  return (
    <fieldset>
      <legend className="lbl">Role</legend>
      <div className="grid grid-cols-2 gap-3">
        {opts.map(([v, t, s]) => (
          <label key={v} className={`g4-role ${role === v ? "on" : ""}`}>
            <input type="radio" name="role" value={v} checked={role === v} onChange={() => setRole(v)} className="g4-radio" />
            <span className="min-w-0 flex-1"><b>{t}</b><span>{s}</span></span>
            {role === v && <svg viewBox="0 0 24 24" className="h-[18px] w-[18px] shrink-0 text-[#166534]" fill="none" stroke="currentColor" strokeWidth={2.4} aria-hidden="true"><path d="M5 12l5 5 9-10" /></svg>}
          </label>
        ))}
      </div>
    </fieldset>
  );
}

function SelectField({ label, icon, error, value, onChange, disabled, children }: {
  label: string; icon: string; error?: string; value: string; onChange: (v: string) => void; disabled?: boolean; children: ReactNode;
}) {
  const id = useId();
  return (
    <div className="min-w-0">
      <label htmlFor={id} className="lbl">{label}</label>
      <div className="relative">
        <span className="field-icon pointer-events-none absolute left-3 top-1/2 -translate-y-1/2"><Svg d={icon} /></span>
        <select id={id} className="field g4-select pl-10" value={value} onChange={(e) => onChange(e.target.value)} disabled={disabled}
          aria-invalid={!!error} aria-describedby={error ? `${id}-err` : undefined}>{children}</select>
      </div>
      {error && <p id={`${id}-err`} className="err-text">{error}</p>}
    </div>
  );
}

// ---------------------------------------------------------------- CREATE ACCOUNT
function CreateAccount({ onSignIn, announce }: { onSignIn: () => void; announce: (m: string) => void }) {
  const [role, setRole] = useState<Role>("mla");
  const [states, setStates] = useState<string[]>([]);
  const [state, setState] = useState("");
  const [seats, setSeats] = useState<{ no: number; name: string }[]>([]);
  const [seat, setSeat] = useState("");
  const [winners, setWinners] = useState<Winner[] | null>(null);
  const [person, setPerson] = useState("");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [confirm, setConfirm] = useState("");
  const [confirmed, setConfirmed] = useState(false);
  const [errors, setErrors] = useState<Errors>({});
  const [formError, setFormError] = useState("");
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    let live = true;
    apiGet<{ states: string[] }>(`/api/public/signup-seats?role=${role}`).then((d) => { if (live) setStates(d.states); }, () => {});
    return () => { live = false; };
  }, [role]);
  useEffect(() => {
    if (!state) return;
    let live = true;
    apiGet<{ seats: { no: number; name: string }[] }>(`/api/public/signup-seats?role=${role}&state=${encodeURIComponent(state)}`)
      .then((d) => { if (live) setSeats(d.seats); }, () => {});
    return () => { live = false; };
  }, [role, state]);
  useEffect(() => {
    if (!state || !seat) return;
    let live = true;
    apiGet<{ people: Winner[] }>(`/api/public/seat-winners?role=${role}&state=${encodeURIComponent(state)}&seat_no=${seat}`)
      .then((d) => { if (live) { setWinners(d.people); if (d.people.length === 1) setPerson(d.people[0].person_id); } },
        () => { if (live) setWinners([]); });
    return () => { live = false; };
  }, [role, state, seat]);

  const pickRole = (r: Role) => { setRole(r); setState(""); setSeats([]); setSeat(""); setWinners(null); setPerson(""); };
  const picked = winners?.find((w) => w.person_id === person) ?? null;

  function validate(): Errors {
    const e: Errors = {};
    if (!state) e.state = "Choose your state.";
    if (!seat) e.seat = "Choose your constituency.";
    if (!picked) e.person = "Choose your name.";
    if (!EMAIL_RE.test(email.trim())) e.email = "Enter a valid email address.";
    if (password.length < 8 || !/[A-Za-z]/.test(password) || !/\d/.test(password)) e.password = PASSWORD_RULE + ".";
    if (confirm !== password) e.confirm = "The passwords do not match.";
    if (!confirmed) e.confirmed = "Please confirm that you are an elected representative.";
    return e;
  }

  async function submit(ev: FormEvent) {
    ev.preventDefault();
    setFormError("");
    const e = validate();
    setErrors(e);
    if (Object.keys(e).length) { announce("Please correct the highlighted fields."); return; }
    setBusy(true);
    try {
      await apiPost("/api/auth/signup", { full_name: picked!.name, person_id: picked!.person_id, email: email.trim(), password, confirm, confirmed });
      try { sessionStorage.setItem("welcome", "1"); } catch {}
      announce("Account created. Opening your dashboard.");
      goFresh("/dashboard");
    } catch (err) {
      if (err instanceof ApiError) {
        const fe = err.errors as Errors;
        if (err.status === 409) setErrors({ person: err.message });
        else if (Object.keys(fe).length) setErrors({ ...fe, person: fe.full_name });
        else setFormError(err.message);
        announce(err.message);
      } else {
        setFormError("Could not reach the server. Please try again.");
        announce("Could not reach the server.");
      }
      setBusy(false);
    }
  }

  return (
    <form onSubmit={submit} noValidate className="g4-form">
      <RoleCards role={role} setRole={pickRole} />
      <div className="grid grid-cols-1 gap-3 min-[480px]:grid-cols-2">
        <SelectField label="State" icon={ICON.pin} error={errors.state} value={state}
          onChange={(v) => { setState(v); setSeats([]); setSeat(""); setWinners(null); setPerson(""); }}>
          <option value="">Select state</option>
          {states.map((s) => <option key={s}>{s}</option>)}
        </SelectField>
        <SelectField label="Constituency" icon={ICON.seat} error={errors.seat} value={seat} disabled={!state}
          onChange={(v) => { setSeat(v); setWinners(null); setPerson(""); }}>
          <option value="">{state ? "Select constituency" : "Choose a state first"}</option>
          {seats.map((s) => <option key={s.no} value={s.no}>{s.no}. {s.name}</option>)}
        </SelectField>
      </div>
      <SelectField label="Full Name" icon="M20 21v-2a4 4 0 00-4-4H8a4 4 0 00-4 4v2M12 11a4 4 0 100-8 4 4 0 000 8z" error={errors.person}
        value={person} onChange={setPerson} disabled={!seat || !winners?.length}>
        <option value="">{!seat ? "Choose your constituency first" : winners === null ? "Loading…" : winners.length ? "Select your name" : "No winners recorded for this seat"}</option>
        {winners?.map((w) => <option key={w.person_id} value={w.person_id}>{title(w.name)}{w.party ? ` (${w.party})` : ""} · won {w.years_won.join(", ")}</option>)}
      </SelectField>
      <Field label="Email" error={errors.email} icon={<MailIcon className="h-[18px] w-[18px]" />}>
        {(p) => <input {...p} type="email" className="field pl-10" placeholder="Enter email address" autoComplete="email" maxLength={254} value={email} onChange={(e) => setEmail(e.target.value)} />}
      </Field>
      <div>
        <div className="grid grid-cols-1 gap-3 min-[480px]:grid-cols-2">
          <PasswordField label="Password" value={password} onChange={setPassword} error={errors.password} autoComplete="new-password" placeholder="Enter password" />
          <PasswordField label="Confirm Password" value={confirm} onChange={setConfirm} error={errors.confirm} autoComplete="new-password" placeholder="Repeat password" />
        </div>
        <p className="hint">{PASSWORD_RULE}</p>
      </div>
      <div>
        <label className="g4-check">
          <input type="checkbox" checked={confirmed} onChange={(e) => setConfirmed(e.target.checked)} required aria-invalid={!!errors.confirmed} />
          <span>I confirm that I am an elected representative (MLA/MP) authorized to view my prediction data</span>
        </label>
        {errors.confirmed && <p className="err-text">{errors.confirmed}</p>}
      </div>
      {formError && <Alert>{formError}</Alert>}
      <button type="submit" disabled={busy} className="g4-btn"><Svg d={ICON.add} className="h-5 w-5" />{busy ? "Creating account…" : "Create Account & Access Dashboard"}</button>
      <p className="g4-alt">Already have an account? <button type="button" onClick={onSignIn}>Sign In<Svg d={ICON.arrowR} className="h-4 w-4" /></button></p>
    </form>
  );
}

// ---------------------------------------------------------------- SIGN IN
function SignIn({ onCreate, announce, leader = false }: { onCreate?: () => void; announce: (m: string) => void; leader?: boolean }) {
  const params = useSearchParams();
  const [identifier, setIdentifier] = useState("");
  const [password, setPassword] = useState("");
  const [remember, setRemember] = useState(false);
  const [forgot, setForgot] = useState(false);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);

  async function submit(ev: FormEvent) {
    ev.preventDefault();
    setError("");
    if (!identifier.trim() || !password) {
      setError("Enter your email or username and your password.");
      announce("Enter your email or username and your password.");
      return;
    }
    setBusy(true);
    try {
      const r = await apiPost<{ role: "admin" | "user" | "leader" }>("/api/auth/login", { identifier: identifier.trim(), password, remember });
      goFresh(safeNext(params.get("next"), r.role) ?? homeFor(r.role));
    } catch (err) {
      const msg = err instanceof ApiError ? err.message : "Could not reach the server. Please try again.";
      setError(msg);
      announce(msg);
      setBusy(false);
    }
  }

  return (
    <form onSubmit={submit} noValidate className="g4-form">
      <Field label={leader ? "Email" : "Email or Username"} icon={<MailIcon className="h-[18px] w-[18px]" />}>
        {(p) => <input {...p} aria-invalid={!!error} placeholder={leader ? "Enter your email" : "Enter your email or username"} className="field pl-10" autoComplete="username" maxLength={254} autoCapitalize="none" spellCheck={false} value={identifier} onChange={(e) => setIdentifier(e.target.value)} />}
      </Field>
      <PasswordField label="Password" value={password} onChange={setPassword} autoComplete="current-password" placeholder="Enter your password" />
      <div className="flex items-center justify-between">
        {leader ? <span /> : (
          <label className="g4-check">
            <input type="checkbox" checked={remember} onChange={(e) => setRemember(e.target.checked)} />
            <span>Remember this device</span>
          </label>
        )}
        <button type="button" onClick={() => setForgot((f) => !f)} aria-expanded={forgot} className="g4-link">Forgot password?</button>
      </div>
      {forgot && <Alert kind="info">Contact the portal administrator to reset your password</Alert>}
      {error && <Alert>{error}</Alert>}
      <button type="submit" disabled={busy} className="g4-btn"><Svg d={ICON.login} className="h-5 w-5" />{busy ? "Signing in…" : "Sign In"}</button>
      {leader
        ? <p className="g4-alt">Leader accounts are created by the administrator</p>
        : <p className="g4-alt">Don&apos;t have an account? <button type="button" onClick={onCreate}>Create Account<Svg d={ICON.arrowR} className="h-4 w-4" /></button></p>}
    </form>
  );
}

// ---------------------------------------------------------------- the page
export default function AuthPage() {
  const params = useSearchParams();
  const [tab, setTab] = useState<"create" | "signin">(params.get("tab") === "create" ? "create" : params.get("tab") === "signin" || params.get("next") ? "signin" : "create");
  const [live, setLive] = useState("");
  if (params.get("role") === "leader") {
    return (
      <AuthShell heading="Leader sign in" sub="Leader dashboard access">
        <div className="g4-panelbody">
          <SignIn leader announce={setLive} />
        </div>
        <p className="sr-only" aria-live="polite" role="status">{live}</p>
      </AuthShell>
    );
  }
  return (
    <AuthShell heading={tab === "create" ? "Create your account" : "Welcome back"}
      sub={tab === "create" ? "Sign up to see your own dashboard" : "Sign in to your dashboard"}>
      <div role="tablist" aria-label="Account" className="g4-tabs">
        <button role="tab" id="tab-create" aria-selected={tab === "create"} aria-controls="panel-auth" onClick={() => setTab("create")} className={tab === "create" ? "on" : ""}>
          <Svg d={ICON.add} />Create Account
        </button>
        <button role="tab" id="tab-signin" aria-selected={tab === "signin"} aria-controls="panel-auth" onClick={() => setTab("signin")} className={tab === "signin" ? "on" : ""}>
          <Svg d={ICON.login} />Sign In
        </button>
      </div>
      <div id="panel-auth" role="tabpanel" className="g4-panelbody" aria-labelledby={tab === "create" ? "tab-create" : "tab-signin"}>
        {tab === "create"
          ? <CreateAccount onSignIn={() => setTab("signin")} announce={setLive} />
          : <SignIn onCreate={() => setTab("create")} announce={setLive} />}
      </div>
      <p className="sr-only" aria-live="polite" role="status">{live}</p>
    </AuthShell>
  );
}
