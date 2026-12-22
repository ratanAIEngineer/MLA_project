"use client";
import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { useCallback, useEffect, useId, useRef, useState, type FormEvent, type KeyboardEvent, type ReactNode } from "react";

import { timeAgo, useTheme } from "@/lib/admin";
import { ApiError, apiGet, apiPost } from "@/lib/api";
import { useTilt } from "@/lib/fx";
import { LeaderContext, leaderSignIn, type Hit, type LeaderMe } from "@/lib/leader";
import { goFresh } from "@/lib/nav";
import { AuthShell } from "../AuthPage";
import { Alert, HallIcon, PasswordField } from "../ui";

export function Svg({ d, className = "h-5 w-5" }: { d: string; className?: string }) {
  return (
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={1.9} strokeLinecap="round" strokeLinejoin="round" className={className} aria-hidden="true">
      <path d={d} />
    </svg>
  );
}

export const LI = {
  home: "M3 13h8V3H3zM13 21h8V11h-8zM3 21h8v-6H3zM13 3v6h8V3z",
  reports: "M14 3H6a2 2 0 00-2 2v14a2 2 0 002 2h12a2 2 0 002-2V9zM14 3v6h6M8 13h8M8 17h5",
  compare: "M8 3v18M16 3v18M3 8h5M16 8h5M3 16h5M16 16h5",
  map: "M9 3L3 6v15l6-3 6 3 6-3V3l-6 3zM9 3v15M15 6v15",
  download: "M12 3v12M7 10l5 5 5-5M5 21h14",
  settings: "M12 15a3 3 0 100-6 3 3 0 000 6zM19.4 15a1.7 1.7 0 00.3 1.8l.1.1a2 2 0 11-2.8 2.8l-.1-.1a1.7 1.7 0 00-1.8-.3 1.7 1.7 0 00-1 1.5V21a2 2 0 11-4 0v-.1a1.7 1.7 0 00-1.1-1.5 1.7 1.7 0 00-1.8.3l-.1.1a2 2 0 11-2.8-2.8l.1-.1a1.7 1.7 0 00.3-1.8 1.7 1.7 0 00-1.5-1H3a2 2 0 110-4h.1a1.7 1.7 0 001.5-1.1 1.7 1.7 0 00-.3-1.8l-.1-.1a2 2 0 112.8-2.8l.1.1a1.7 1.7 0 001.8.3H9a1.7 1.7 0 001-1.5V3a2 2 0 114 0v.1a1.7 1.7 0 001 1.5 1.7 1.7 0 001.8-.3l.1-.1a2 2 0 112.8 2.8l-.1.1a1.7 1.7 0 00-.3 1.8V9a1.7 1.7 0 001.5 1H21a2 2 0 110 4h-.1a1.7 1.7 0 00-1.5 1z",
  out: "M9 21H5a2 2 0 01-2-2V5a2 2 0 012-2h4M16 17l5-5-5-5M21 12H9",
  search: "M11 19a8 8 0 100-16 8 8 0 000 16zM21 21l-4.3-4.3",
  bell: "M18 8a6 6 0 10-12 0c0 7-3 9-3 9h18s-3-2-3-9M13.7 21a2 2 0 01-3.4 0",
  pin: "M12 22s7-6.2 7-12a7 7 0 10-14 0c0 5.8 7 12 7 12zM12 12.5a2.5 2.5 0 100-5 2.5 2.5 0 000 5z",
  sun: "M12 4V2M12 22v-2M4 12H2M22 12h-2M5.6 5.6L4.2 4.2M19.8 19.8l-1.4-1.4M5.6 18.4l-1.4 1.4M19.8 4.2l-1.4 1.4M12 17a5 5 0 100-10 5 5 0 000 10z",
  moon: "M21 12.8A9 9 0 1111.2 3a7 7 0 009.8 9.8z",
  star: "M12 3l2.6 5.3 5.9.9-4.3 4.1 1 5.8L12 16.4 6.8 19.1l1-5.8L3.5 9.2l5.9-.9z",
  chev: "M6 9l6 6 6-6",
};

const NAV = [
  { href: "/leader", label: "Leader Dashboard", icon: LI.home },
  { href: "/leader/mlas", label: "MLA Reports", icon: LI.reports },
  { href: "/leader/compare", label: "Compare MLAs", icon: LI.compare },
  { href: "/leader/map", label: "Constituency Map", icon: LI.map },
  { href: "/leader/downloads", label: "Download Reports", icon: LI.download },
  { href: "/leader/settings", label: "Settings", icon: LI.settings },
];

export async function leaderLogout() {
  try { await apiPost("/api/auth/logout"); } catch {}
  goFresh("/");
}

/** The sidebar art: a clean building drawing (no flag) and a waving tricolour ribbon (colour bands only). */
function SideArt() {
  return (
    <div className="ldr-side-art" aria-hidden="true">
      <svg viewBox="0 0 240 110" className="ldr-hall">
        <g fill="none" stroke="rgba(191,219,254,.75)" strokeWidth="1.5" strokeLinejoin="round">
          <path d="M84 46 Q120 8 156 46" /><path d="M120 8 V2" /><path d="M96 46 Q120 22 144 46" />
          <path d="M30 50 H210 M24 58 H216 M14 104 H226 M18 98 H222" />
          {Array.from({ length: 15 }, (_, i) => <path key={i} d={`M${34 + i * 12.3} 60 V96`} />)}
        </g>
      </svg>
      <p className="ldr-side-quote">Smarter Analytics<br />for a Stronger Democracy</p>
      <svg viewBox="0 0 260 90" preserveAspectRatio="none" className="ldr-ribbon">
        <path d="M0 40 C60 10 110 70 170 38 S240 18 260 26 L260 44 C240 36 220 54 170 58 S60 30 0 60 Z" fill="#FF9933" />
        <path d="M0 60 C60 30 110 90 170 58 S240 38 260 44 L260 62 C240 54 220 72 170 76 S60 50 0 80 Z" fill="#ffffff" />
        <path d="M0 80 C60 50 110 110 170 76 S240 56 260 62 L260 90 L0 90 Z" fill="#138808" />
      </svg>
    </div>
  );
}

/** Search MLA by name or seat, with live suggestions (name, party, seat, state). */
function SearchBox() {
  const router = useRouter();
  const id = useId();
  const [q, setQ] = useState("");
  const [res, setRes] = useState<{ q: string; rows: Hit[]; err: string } | null>(null);
  const cur = res && res.q === q.trim() ? res : null;
  const hits = cur ? cur.rows : null, err = cur?.err ?? "";
  const [open, setOpen] = useState(false);
  const [at, setAt] = useState(-1);
  const box = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const t = q.trim();
    if (t.length < 2) return;
    let live = true;
    const timer = setTimeout(() => {
      apiGet<{ rows: Hit[] }>(`/api/leader/search?q=${encodeURIComponent(t)}`).then(
        (r) => { if (live) { setRes({ q: t, rows: r.rows, err: "" }); setAt(-1); } },
        (e) => { if (live) setRes({ q: t, rows: [], err: e instanceof ApiError ? e.message : "Search failed" }); });
    }, 180);
    return () => { live = false; clearTimeout(timer); };
  }, [q]);
  useEffect(() => {
    const out = (e: MouseEvent) => { if (box.current && !box.current.contains(e.target as Node)) setOpen(false); };
    document.addEventListener("mousedown", out);
    return () => document.removeEventListener("mousedown", out);
  }, []);
  const go = (h: Hit) => { setOpen(false); setQ(""); router.push(`/leader/mla/${encodeURIComponent(h.person_id)}`); };
  function key(e: KeyboardEvent<HTMLInputElement>) {
    if (!hits?.length) return;
    if (e.key === "ArrowDown") { e.preventDefault(); setAt((a) => Math.min(hits.length - 1, a + 1)); setOpen(true); }
    else if (e.key === "ArrowUp") { e.preventDefault(); setAt((a) => Math.max(0, a - 1)); }
    else if (e.key === "Enter") { e.preventDefault(); go(hits[Math.max(0, at)]); }
    else if (e.key === "Escape") setOpen(false);
  }
  const show = open && q.trim().length >= 2;
  return (
    <div className="ldr-search" ref={box}>
      <Svg d={LI.search} className="h-5 w-5 shrink-0 text-[var(--l-muted)]" />
      <label htmlFor={`${id}-q`} className="sr-only">Search MLA by name or seat</label>
      <input id={`${id}-q`} role="combobox" aria-expanded={show} aria-controls={`${id}-list`} aria-autocomplete="list"
        aria-activedescendant={at >= 0 ? `${id}-o${at}` : undefined} placeholder="Search MLA by name or seat..." value={q} maxLength={80}
        autoComplete="off" spellCheck={false} onChange={(e) => { setQ(e.target.value); setOpen(true); }} onFocus={() => setOpen(true)} onKeyDown={key} />
      {show && (
        <ul id={`${id}-list`} role="listbox" aria-label="MLAs" className="ldr-sugg">
          {hits === null && <li className="ldr-sugg-note">Searching…</li>}
          {err && <li className="ldr-sugg-note">{err}</li>}
          {hits && !err && !hits.length && <li className="ldr-sugg-note">No MLA or contender matches in your states.</li>}
          {hits?.map((h, i) => (
            <li key={h.person_id} id={`${id}-o${i}`} role="option" aria-selected={i === at}>
              <button type="button" className={i === at ? "on" : ""} onMouseEnter={() => setAt(i)} onClick={() => go(h)}>
                <span className="ldr-ini sm">{h.name.split(/\s+/).slice(0, 2).map((w) => w[0]).join("")}</span>
                <span className="min-w-0 flex-1">
                  <b className="block truncate">{h.name}{h.sitting && <em className="ldr-tag">Sitting MLA</em>}</b>
                  <span className="block truncate text-[12.5px] text-[var(--l-muted)]">{h.party ?? "No party"} · {h.seat_no != null ? `${h.seat_no}-${h.seat}` : "No seat"} · {h.state}</span>
                </span>
                {h.chance != null && <span className="ldr-sugg-pct">{h.chance.toFixed(1)}%</span>}
              </button>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

function Bell() {
  const [n, setN] = useState<{ count: number; events: { at: string; text: string }[] } | null>(null);
  const [open, setOpen] = useState(false);
  useEffect(() => { apiGet<typeof n>("/api/leader/notifications").then(setN, () => {}); }, []);
  async function toggle() {
    setOpen((o) => !o);
    if (!open && n?.count) { try { await apiPost("/api/leader/notifications/seen"); } catch {} }
  }
  return (
    <div className="relative">
      <button type="button" className="ldr-icbtn" onClick={toggle} aria-expanded={open} aria-label={n?.count ? `${n.count} new notification${n.count > 1 ? "s" : ""}` : "Notifications"}>
        <Svg d={LI.bell} className="h-5 w-5" />
        {!!n?.count && !open && <span className="ldr-badge">{n.count}</span>}
      </button>
      {open && (
        <div className="ldr-pop" role="dialog" aria-label="Notifications">
          {n?.events.length ? n.events.map((e, i) => <p key={i}><b>{e.text}</b><span>{e.at ? timeAgo(e.at) : ""}</span></p>)
            : <p className="text-[var(--l-muted)]">No new predictions since your last visit.</p>}
        </div>
      )}
    </div>
  );
}

export function ChangePasswordForm({ onDone, forced }: { onDone: () => void; forced?: boolean }) {
  const [pw, setPw] = useState("");
  const [pw2, setPw2] = useState("");
  const [err, setErr] = useState("");
  const [busy, setBusy] = useState(false);
  async function submit(e: FormEvent) {
    e.preventDefault();
    setErr("");
    if (pw.length < 8 || !/[A-Za-z]/.test(pw) || !/\d/.test(pw)) return setErr("At least 8 characters with a letter and a number.");
    if (pw !== pw2) return setErr("The passwords do not match.");
    setBusy(true);
    try { await apiPost("/api/leader/change-password", { password: pw, confirm: pw2 }); onDone(); }
    catch (x) { setErr(x instanceof ApiError ? x.message : "Could not reach the server."); setBusy(false); }
  }
  return (
    <form onSubmit={submit} noValidate className="g4-form">
      {forced && <p className="text-[14px] text-[#475569]">Your account was created with a temporary password. Choose your own password to continue.</p>}
      <PasswordField label="New password" value={pw} onChange={setPw} autoComplete="new-password" />
      <PasswordField label="Confirm new password" value={pw2} onChange={setPw2} autoComplete="new-password" hint="At least 8 characters with a letter and a number" />
      <div aria-live="polite">{err && <Alert>{err}</Alert>}</div>
      <button type="submit" disabled={busy} className="g4-btn">{busy ? "Saving…" : "Save password"}</button>
    </form>
  );
}

/** Sidebar, top bar and the leader session for every leader page except the full-screen MLA report. */
export default function LeaderShell({ children }: { children: ReactNode }) {
  const path = usePathname();
  const [theme, setTheme] = useTheme();
  const [me, setMe] = useState<LeaderMe | null>(null);
  const [state, setStateRaw] = useState("");
  const [reload, setReload] = useState(0);
  useTilt(".ldr-kpi, .ldr-card");

  useEffect(() => {
    let live = true;
    apiGet<{ role: string }>("/api/auth/me").then((m) => {
      if (!live) return;
      if (m.role === "admin") return goFresh("/admin/overview");
      if (m.role !== "leader") return goFresh("/dashboard");          // an MLA: their own dashboard
      apiGet<LeaderMe>("/api/leader/me").then((x) => {
        if (!live) return;
        setMe(x);
        let saved = "";
        try { saved = sessionStorage.getItem("leader-state") ?? ""; } catch {}
        setStateRaw(x.states.includes(saved) ? saved : x.states[0] ?? "");
      }, () => leaderSignIn());
    }, () => leaderSignIn());
    return () => { live = false; };
  }, [reload]);
  const setState = useCallback((s: string) => { setStateRaw(s); try { sessionStorage.setItem("leader-state", s); } catch {} }, []);

  if (!me) return <main className="grid min-h-screen place-items-center bg-[#eef2f7]" aria-busy="true"><p className="text-[#64748b]">Loading…</p></main>;
  if (me.must_change) {
    return (
      <AuthShell heading="Choose a new password" sub="Leader dashboard access">
        <div className="g4-panelbody"><ChangePasswordForm forced onDone={() => { setMe(null); setReload((n) => n + 1); }} /></div>
      </AuthShell>
    );
  }
  const active = (href: string) => (href === "/leader" ? path === "/leader" : path.startsWith(href));
  return (
    <LeaderContext.Provider value={{ me, state, setState }}>
      <div className="ldr" data-theme={theme}>
        <aside className="ldr-side" aria-label="Menu">
          <div className="ldr-brand">
            <span className="ldr-brand-logo"><HallIcon className="h-full w-full" /></span>
            <b>MLA Predict</b>
            <span>Leader Dashboard</span>
          </div>
          <nav className="ldr-nav" aria-label="Pages">
            {NAV.map((n) => (
              <Link key={n.href} href={n.href} className={active(n.href) ? "on" : ""} aria-current={active(n.href) ? "page" : undefined}>
                <Svg d={n.icon} className="h-5 w-5 shrink-0" /><span>{n.label}</span>
              </Link>
            ))}
            <button type="button" onClick={leaderLogout}><Svg d={LI.out} className="h-5 w-5 shrink-0" /><span>Log out</span></button>
          </nav>
          <SideArt />
        </aside>
        <div className="ldr-body">
          <header className="ldr-top">
            <div className="ldr-hello">
              <span className="ldr-ini">{me.initials}</span>
              <div className="min-w-0">
                <p className="ldr-hello-w">Welcome back,</p>
                <p className="ldr-hello-n">{me.full_name}</p>
                <p className="ldr-hello-s">Leader dashboard</p>
              </div>
            </div>
            <SearchBox />
            <div className="ldr-top-r">
              {me.forecast_year && <span className="ldr-pill"><Svg d="M8 2v4M16 2v4M3 10h18M5 4h14a2 2 0 012 2v14a2 2 0 01-2 2H5a2 2 0 01-2-2V6a2 2 0 012-2z" className="h-4 w-4" />Election {me.forecast_year}</span>}
              <label className="ldr-pill ldr-state">
                <Svg d={LI.pin} className="h-4 w-4 shrink-0" />
                <span className="sr-only">State</span>
                <select value={state} onChange={(e) => setState(e.target.value)} aria-label="State">
                  {me.states.map((s) => <option key={s} value={s}>{s}</option>)}
                </select>
                <Svg d={LI.chev} className="pointer-events-none h-4 w-4 shrink-0" />
              </label>
              <div className="ldr-theme" role="group" aria-label="Theme">
                <button type="button" aria-pressed={theme === "light"} onClick={() => setTheme("light")} aria-label="Light theme"><Svg d={LI.sun} className="h-4 w-4" /></button>
                <button type="button" aria-pressed={theme === "dark"} onClick={() => setTheme("dark")} aria-label="Dark theme"><Svg d={LI.moon} className="h-4 w-4" /></button>
              </div>
              <Bell />
            </div>
          </header>
          <main className="ldr-main">{me.states.length ? children : <Alert kind="info">No states are assigned to your account yet. Contact the administrator.</Alert>}</main>
        </div>
      </div>
    </LeaderContext.Provider>
  );
}
