"use client";
import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { useEffect, useId, useRef, useState, type KeyboardEvent, type ReactNode } from "react";

import { apiGet, apiPost } from "@/lib/api";
import { mlaLine, readRecentMlas, rememberMla, useTheme, type MlaHit, type Theme } from "@/lib/admin";
import { title } from "@/lib/format";
import { goFresh, toSignIn } from "@/lib/nav";
import { ParliamentIcon } from "../ui";

// ---------------------------------------------------------------- icons (24px stroke paths)
export const AI = {
  overview: "M4 4h7v7H4zM13 4h7v4h-7zM13 10h7v10h-7zM4 13h7v7H4z",
  seats: "M4 6h16M4 12h16M4 18h10",
  states: "M3 7l6-3 6 3 6-3v13l-6 3-6-3-6 3zM9 4v13M15 7v13",
  accounts: "M16 19v-1a4 4 0 00-4-4H7a4 4 0 00-4 4v1M9.5 10a3.5 3.5 0 100-7 3.5 3.5 0 000 7zM21 19v-1a4 4 0 00-3-3.9M16 3.1a3.5 3.5 0 010 6.8",
  activity: "M3 12h4l3-8 4 16 3-8h4",
  settings: "M12 15a3 3 0 100-6 3 3 0 000 6zM19.4 15a1.7 1.7 0 00.3 1.8l.1.1a2 2 0 11-2.8 2.8l-.1-.1a1.7 1.7 0 00-1.8-.3 1.7 1.7 0 00-1 1.5V21a2 2 0 01-4 0v-.1a1.7 1.7 0 00-1.1-1.5 1.7 1.7 0 00-1.8.3l-.1.1a2 2 0 11-2.8-2.8l.1-.1a1.7 1.7 0 00.3-1.8 1.7 1.7 0 00-1.5-1H3a2 2 0 010-4h.1a1.7 1.7 0 001.5-1.1 1.7 1.7 0 00-.3-1.8l-.1-.1a2 2 0 112.8-2.8l.1.1a1.7 1.7 0 001.8.3H9a1.7 1.7 0 001-1.5V3a2 2 0 014 0v.1a1.7 1.7 0 001 1.5 1.7 1.7 0 001.8-.3l.1-.1a2 2 0 112.8 2.8l-.1.1a1.7 1.7 0 00-.3 1.8V9a1.7 1.7 0 001.5 1H21a2 2 0 010 4h-.1a1.7 1.7 0 00-1.5 1z",
  search: "M11 19a8 8 0 100-16 8 8 0 000 16zM21 21l-4.3-4.3",
  sun: "M12 17a5 5 0 100-10 5 5 0 000 10zM12 1v2M12 21v2M4.2 4.2l1.4 1.4M18.4 18.4l1.4 1.4M1 12h2M21 12h2M4.2 19.8l1.4-1.4M18.4 5.6l1.4-1.4",
  moon: "M21 12.8A9 9 0 1111.2 3a7 7 0 009.8 9.8z",
  logout: "M9 21H5a2 2 0 01-2-2V5a2 2 0 012-2h4M16 17l5-5-5-5M21 12H9",
  download: "M21 15v4a2 2 0 01-2 2H5a2 2 0 01-2-2v-4M7 10l5 5 5-5M12 15V3",
  seat: "M3 21h18M5 21V8l7-5 7 5v13M9 21v-6h6v6",
  map: "M12 21s-7-6.5-7-12a7 7 0 0114 0c0 5.5-7 12-7 12zM12 11.5a2.5 2.5 0 100-5 2.5 2.5 0 000 5z",
  scale: "M12 3v18M5 7h14M5 7l-3 7a4 4 0 006 0zM19 7l-3 7a4 4 0 006 0z",
  user: "M20 21v-2a4 4 0 00-4-4H8a4 4 0 00-4 4v2M12 11a4 4 0 100-8 4 4 0 000 8z",
  trophy: "M8 21h8M12 17v4M7 4h10v5a5 5 0 01-10 0zM17 5h3v2a3 3 0 01-3 3M7 5H4v2a3 3 0 003 3",
  target: "M12 21a9 9 0 100-18 9 9 0 000 18zM12 16a4 4 0 100-8 4 4 0 000 8zM12 12h.01",
  close: "M18 6L6 18M6 6l12 12",
  history: "M3 12a9 9 0 109-9 9 9 0 00-6.4 2.6L3 8M3 3v5h5M12 7v5l3 3",
};

export function Icon({ d, className = "h-5 w-5" }: { d: string; className?: string }) {
  return (
    <svg viewBox="0 0 24 24" className={className} fill="none" stroke="currentColor" strokeWidth={1.9} strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d={d} />
    </svg>
  );
}

const NAV = [
  { href: "/admin/overview", label: "Overview", sub: "prediction results", icon: AI.overview },
  { href: "/admin/seats", label: "Seat Predictions", sub: "every seat, searchable", icon: AI.seats },
  { href: "/admin/states", label: "States", sub: "predicted seats by state", icon: AI.states },
  { href: "/admin/accounts", label: "Accounts", sub: "MLA and MP sign-ups", icon: AI.accounts },
  { href: "/admin/leaders", label: "Leaders", sub: "leader accounts and their states", icon: "M12 3l2.6 5.3 5.9.9-4.3 4.1 1 5.8L12 16.4 6.8 19.1l1-5.8L3.5 9.2l5.9-.9z" },
  { href: "/admin/activity", label: "Activity log", sub: "sign-ins, sign-ups and admin actions", icon: AI.activity },
  { href: "/admin/settings", label: "Settings", sub: "appearance and model", icon: AI.settings },
];

// ---------------------------------------------------------------- Select MLA (combobox)
function MlaPicker({ onPick }: { onPick: (m: MlaHit) => void }) {
  const [open, setOpen] = useState(false);
  const [q, setQ] = useState("");
  const [state, setState] = useState("");
  const [seat, setSeat] = useState("");
  const [states, setStates] = useState<string[]>([]);
  const [seats, setSeats] = useState<{ no: number; name: string }[]>([]);
  const [hits, setHits] = useState<MlaHit[] | null>(null);
  const [total, setTotal] = useState(0);
  const [recent, setRecent] = useState<MlaHit[]>([]);
  const [active, setActive] = useState(0);
  const box = useRef<HTMLDivElement>(null);
  const input = useRef<HTMLInputElement>(null);
  const id = useId();
  const searching = Boolean(q.trim() || state);
  const list = searching ? hits ?? [] : recent;

  useEffect(() => {
    if (!open) return;
    if (!states.length) apiGet<{ state_list: string[] }>("/api/public/info").then((i) => setStates(i.state_list), () => {});
    const off = (e: MouseEvent) => { if (!box.current?.contains(e.target as Node)) setOpen(false); };
    document.addEventListener("mousedown", off);
    return () => document.removeEventListener("mousedown", off);
  }, [open, states.length]);

  useEffect(() => {
    if (state) apiGet<{ rows: { no: number; name: string }[] }>(`/api/admin/constituencies?state=${encodeURIComponent(state)}`).then((r) => setSeats(r.rows), () => {});
  }, [state]);

  useEffect(() => {
    if (!searching) return;
    let live = true;
    const t = setTimeout(() => {
      const p = new URLSearchParams({ q: q.trim(), limit: "20" });
      if (state) p.set("state", state);
      if (seat) p.set("seat_no", seat);
      apiGet<{ total: number; rows: MlaHit[] }>(`/api/admin/mlas?${p}`).then((r) => {
        if (live) { setHits(r.rows); setTotal(r.total); setActive(0); }
      }, () => { if (live) setHits([]); });
    }, 180);
    return () => { live = false; clearTimeout(t); };
  }, [q, state, seat, searching]);

  const show = () => { if (!open) setRecent(readRecentMlas()); setOpen(true); };
  const chooseState = (v: string) => { setState(v); setSeat(""); setSeats([]); setHits(null); };
  const pick = (m: MlaHit) => { rememberMla(m); setOpen(false); setQ(""); onPick(m); };
  const onKey = (e: KeyboardEvent<HTMLInputElement>) => {
    if (e.key === "Escape") { setOpen(false); return; }
    if (e.key === "ArrowDown" || e.key === "ArrowUp") {
      e.preventDefault();
      show();
      if (list.length) setActive((a) => (a + (e.key === "ArrowDown" ? 1 : list.length - 1)) % list.length);
    }
    if (e.key === "Enter" && open && list[active]) { e.preventDefault(); pick(list[active]); }
  };

  return (
    <div className="adm-picker" ref={box}>
      <label htmlFor={`${id}-q`} className="sr-only">Select MLA by name, constituency or user ID</label>
      <Icon d={AI.search} className="h-[18px] w-[18px] shrink-0 opacity-80" />
      <input ref={input} id={`${id}-q`} role="combobox" aria-expanded={open} aria-controls={`${id}-list`} aria-autocomplete="list"
        aria-activedescendant={open && list[active] ? `${id}-o${active}` : undefined}
        placeholder="Select MLA: name, constituency or user ID" value={q} autoComplete="off" maxLength={80}
        onFocus={show} onChange={(e) => { setQ(e.target.value); show(); }} onKeyDown={onKey} />
      {open && (
        <div className="adm-pop" role="dialog" aria-label="Select MLA">
          <div className="grid grid-cols-2 gap-2">
            <select aria-label="State" className="adm-select" value={state} onChange={(e) => chooseState(e.target.value)}>
              <option value="">All states</option>
              {states.map((s) => <option key={s}>{s}</option>)}
            </select>
            <select aria-label="Constituency" className="adm-select" value={seat} disabled={!state} onChange={(e) => setSeat(e.target.value)}>
              <option value="">{state ? "All constituencies" : "Choose a state first"}</option>
              {seats.map((s) => <option key={s.no} value={s.no}>{s.no}-{title(s.name)}</option>)}
            </select>
          </div>
          <p className="adm-pop-h">{searching ? (hits ? `${total} MLA${total === 1 ? "" : "s"} found${total > list.length ? `, first ${list.length} shown` : ""}` : "Searching…") : recent.length ? "Recently viewed" : "Type a name, constituency or user ID, or choose a state"}</p>
          <ul id={`${id}-list`} role="listbox" aria-label="MLAs" className="adm-pop-list">
            {list.map((m, i) => (
              <li key={m.person_id} id={`${id}-o${i}`} role="option" aria-selected={i === active}
                className={i === active ? "on" : ""} onMouseEnter={() => setActive(i)} onMouseDown={(e) => e.preventDefault()} onClick={() => pick(m)}>
                <span className="adm-ini" aria-hidden="true">{m.name.split(/\s+/).slice(0, 2).map((w) => w[0]).join("").toUpperCase()}</span>
                <span className="min-w-0">
                  <span className="block truncate font-semibold">{title(m.name)}{m.username ? <span className="adm-muted font-normal"> · @{m.username}</span> : null}</span>
                  <span className="adm-muted block truncate text-[12px]">{mlaLine(m, title).split(" - ").slice(1).join(" - ")}</span>
                </span>
              </li>
            ))}
          </ul>
          <p className="sr-only" role="status" aria-live="polite">{searching && hits ? `${hits.length} results` : ""}</p>
        </div>
      )}
    </div>
  );
}

// ---------------------------------------------------------------- theme switch
export function ThemeSwitch({ theme, setTheme }: { theme: Theme; setTheme: (t: Theme) => void }) {
  return (
    <div className="adm-theme" role="group" aria-label="Theme">
      {(["light", "dark"] as Theme[]).map((t) => (
        <button key={t} type="button" aria-pressed={theme === t} onClick={() => setTheme(t)}>
          <Icon d={t === "light" ? AI.sun : AI.moon} className="h-4 w-4" />{t === "light" ? "Light" : "Dark"}
        </button>
      ))}
    </div>
  );
}

// ---------------------------------------------------------------- shell
export default function AdminShell({ children }: { children: ReactNode }) {
  const [admin, setAdmin] = useState("");
  const [theme, setTheme] = useTheme();
  const path = usePathname();
  const router = useRouter();
  const current = NAV.find((n) => (path.startsWith(n.href) || (n.href === "/admin/overview" && path === "/admin"))) ?? NAV[0];

  useEffect(() => {
    apiGet<{ role: string; username: string }>("/api/auth/me").then((m) => {
      if (m.role !== "admin") goFresh("/dashboard");
      else setAdmin(m.username);
    }, () => toSignIn());
  }, []);

  async function logout() {
    try { await apiPost("/api/auth/logout"); } catch {}
    goFresh("/");
  }

  if (!admin) return <main className="adm grid min-h-screen place-items-center" data-theme={theme} aria-busy="true"><p className="adm-muted">Loading…</p></main>;

  return (
    <div className="adm adm-fit" data-theme={theme}>
      <nav className="adm-side" aria-label="Admin menu">
        <Link href="/admin/overview" className="adm-logo" aria-label="Election Insight, overview">
          <span className="grid h-11 w-11 place-items-center rounded-[14px] bg-white text-[#3b82f6]"><ParliamentIcon className="h-6 w-6" /></span>
          <span className="mt-1.5 text-[11px] font-semibold leading-tight text-white">Election Insight</span>
        </Link>
        <ul className="mt-6 flex flex-1 flex-col items-center gap-2">
          {NAV.map((n) => (
            <li key={n.href}>
              <Link href={n.href} className={`adm-nav ${n === current ? "on" : ""}`} aria-current={n === current ? "page" : undefined} aria-label={n.label} data-tip={n.label}>
                <Icon d={n.icon} className="h-[22px] w-[22px]" />
              </Link>
            </li>
          ))}
        </ul>
      </nav>

      <div className="adm-body">
        <header className="adm-top">
          <div className="min-w-0">
            <h1 className="truncate text-[clamp(20px,1.6vw,28px)] font-bold leading-tight tracking-[-.01em]">{current.label}</h1>
            <p className="adm-muted truncate text-[13px]">{current.href === "/admin/overview" ? "Forecast results" : current.sub}</p>
          </div>
          <MlaPicker onPick={(m) => router.push(`/admin/mla/${encodeURIComponent(m.person_id)}`)} />
          <ThemeSwitch theme={theme} setTheme={setTheme} />
          <div className="adm-profile">
            <span className="adm-ini light" aria-hidden="true">SA</span>
            <span className="hidden leading-tight xl:block">
              <span className="block text-[13px] font-semibold">Super admin</span>
              <span className="block text-[11.5px] opacity-75">@{admin}</span>
            </span>
            <button type="button" onClick={logout} className="adm-logout"><Icon d={AI.logout} className="h-4 w-4" />Log out</button>
          </div>
        </header>
        <span className="tricolour mx-1" aria-hidden="true" />
        <main className="adm-main">{children}</main>
      </div>
    </div>
  );
}
