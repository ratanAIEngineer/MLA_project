"use client";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { useEffect, useState, type ReactNode } from "react";

import { useTheme } from "@/lib/admin";
import { apiGet, apiPost } from "@/lib/api";
import { useTilt } from "@/lib/fx";
import { goFresh } from "@/lib/nav";
import { HallIcon, PersonIcon } from "../ui";

const NAV = [
  { href: "/", label: "Home", icon: "M3 11l9-8 9 8M5 10v10h5v-6h4v6h5V10" },
  { href: "/predictions", label: "Seat Predictions", icon: "M4 6h16M4 12h16M4 18h10" },
  { href: "/states", label: "States", icon: "M4 5l5-2 6 2 5-2v16l-5 2-6-2-5 2zM9 3v16M15 5v16" },
  { href: "/about", label: "About the Model", icon: "M12 22a10 10 0 100-20 10 10 0 000 20zM12 16v-4M12 8h.01" },
];
const SUN = "M12 4V2M12 22v-2M4 12H2M22 12h-2M5.6 5.6L4.2 4.2M19.8 19.8l-1.4-1.4M5.6 18.4l-1.4 1.4M19.8 4.2l-1.4 1.4M12 17a5 5 0 100-10 5 5 0 000 10z";
const MOON = "M21 12.8A9 9 0 1111.2 3a7 7 0 009.8 9.8z";
const OUT = "M9 21H5a2 2 0 01-2-2V5a2 2 0 012-2h4M16 17l5-5-5-5M21 12H9";
const LEADER = "M12 3l2.6 5.3 5.9.9-4.3 4.1 1 5.8L12 16.4 6.8 19.1l1-5.8L3.5 9.2l5.9-.9z";

export function Svg({ d, className = "h-5 w-5" }: { d: string; className?: string }) {
  return (
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={1.9} strokeLinecap="round" strokeLinejoin="round" className={className} aria-hidden="true">
      <path d={d} />
    </svg>
  );
}

type Me = { role: "admin" | "user" | "leader" } | null;

const HOUSE = "M3 11l9-8 9 8M5 10v10h5v-6h4v6h5V10";

export default function PublicShell({ children }: { children: ReactNode }) {
  const path = usePathname();
  const [theme, setTheme] = useTheme();
  const [me, setMe] = useState<Me | undefined>(undefined);
  const [dataUpTo, setDataUpTo] = useState<string | null>(null);
  useEffect(() => {
    apiGet<{ role: "admin" | "user" | "leader" }>("/api/auth/me").then((m) => setMe({ role: m.role }), () => setMe(null));
    apiGet<{ data_up_to: string | null }>("/api/public/info").then((i) => setDataUpTo(i.data_up_to ?? null), () => {});
  }, []);
  async function logout() {
    try { await apiPost("/api/auth/logout"); } catch {}
    goFresh("/");
  }
  useTilt(".pub-card");                                 // 3D: the card under the mouse tilts towards it
  const active = (href: string) => (href === "/" ? path === "/" : path.startsWith(href));

  // signed out: Sign in (MLA) and Leader sign in; signed in: that role's dashboard with Log out (never both kinds)
  const home = me?.role === "admin" ? ["/admin/overview", "Admin"] : me?.role === "leader" ? ["/leader", "Leader dashboard"] : ["/dashboard", "My dashboard"];
  const auth = me === undefined ? <span className="pub4-auth-wait" aria-hidden="true" />
    : me === null ? (
      <>
        <Link href="/signin?tab=signin" className="pub-signin"><PersonIcon className="h-[18px] w-[18px]" />Sign in</Link>
        <Link href="/signin?role=leader" className="pub-out pub-leader"><Svg d={LEADER} className="h-[18px] w-[18px]" />Leader sign in</Link>
      </>
    )
    : (
      <>
        <Link href={home[0]} className="pub-signin"><PersonIcon className="h-[18px] w-[18px]" />{home[1]}</Link>
        <button type="button" onClick={logout} className="pub-out"><Svg d={OUT} className="h-[18px] w-[18px]" />Log out</button>
      </>
    );

  return (
    <div className="pub pub4" data-theme={theme}>
      <aside className="pub4-side" aria-label="Menu">
        <div className="pub4-side-brand">
          <span className="pub4-side-logo"><HallIcon className="h-full w-full" /></span>
          <b>MLA Predict</b>
          <span>Election Analytics Dashboard</span>
        </div>
        <nav className="pub4-side-nav" aria-label="Pages">
          {NAV.map((n) => (
            <Link key={n.href} href={n.href} className={active(n.href) ? "on" : ""} aria-current={active(n.href) ? "page" : undefined} title={n.label}>
              <Svg d={n.icon} className="h-5 w-5 shrink-0" /><span className="pub4-lbl">{n.label}</span>
            </Link>
          ))}
        </nav>
        <div className="pub4-side-foot">
          <svg viewBox="0 0 64 72" className="pub4-india" aria-hidden="true">
            <path d="M22 4 L30 2 L34 8 L30 12 L36 16 L42 14 L46 20 L56 22 L60 28 L54 30 L50 28 L46 32 L44 38 L40 42 L36 50 L32 60 L30 68 L26 60 L24 50 L18 44 L12 42 L6 36 L10 32 L16 30 L14 24 L18 18 L16 12 Z"
              fill="rgba(74,222,128,.25)" stroke="#86efac" strokeWidth="1.4" strokeLinejoin="round" />
          </svg>
          <p>Smarter analytics from past election results</p>
        </div>
        <svg className="pub4-asm" viewBox="0 0 200 90" preserveAspectRatio="xMidYMax meet" aria-hidden="true">
          <g fill="none" stroke="#86efac" strokeWidth="1.6" opacity=".55">
            <path d="M70 48 Q100 14 130 48" /><path d="M100 14 V6" /><path d="M30 48 H170 M24 56 H176 M18 86 H182" />
            {Array.from({ length: 11 }, (_, i) => <path key={i} d={`M${34 + i * 13} 56 V84`} />)}
          </g>
        </svg>
      </aside>
      <div className="pub4-body">
        <header className="pub-band pub4-top">
          <div className="pub-band-in">
            <Link href="/" className="pub-brand" aria-label="MLA Predict, home">
              <span className="pub-logo"><Svg d={HOUSE} className="h-6 w-6" /></span>
              <span>MLA Predict</span>
            </Link>
            <nav className="pub-nav" aria-label="Sections">
              {NAV.map((n) => (
                <Link key={n.href} href={n.href} className={active(n.href) ? "on" : ""} aria-current={active(n.href) ? "page" : undefined}>
                  <span className="pub-nav-ic"><Svg d={n.icon} className="h-[15px] w-[15px]" /></span>{n.label}
                </Link>
              ))}
            </nav>
            <div className="pub-right">
              <div className="pub-theme" role="group" aria-label="Theme">
                <button type="button" aria-pressed={theme === "light"} onClick={() => setTheme("light")}><Svg d={SUN} /><span>Light</span></button>
                <button type="button" aria-pressed={theme === "dark"} onClick={() => setTheme("dark")}><Svg d={MOON} /><span>Dark</span></button>
              </div>
              {auth}
            </div>
          </div>
        </header>
        <span className="pub4-stripe" aria-hidden="true" />
        <main className="pub-main">{children}</main>
        <footer className="pub-foot pub4-foot">
          <span className="pub4-src"><span className="pub4-ok" aria-hidden="true"><Svg d="M5 12l5 5 9-10" className="h-3.5 w-3.5" /></span>
            Source: Election Commission of India reports via Lok Dhaba (Ashoka University) · Data up to {dataUpTo ?? "Not available"} · Forecasts are model estimates, not results</span>
          <span className="pub4-ver">MLA Predict v1.0</span>
        </footer>
      </div>
    </div>
  );
}

export function PCard({ title, sub, right, className = "", children }: { title: string; sub?: ReactNode; right?: ReactNode; className?: string; children: ReactNode }) {
  return (
    <section aria-label={title} className={`pub-card ${className}`}>
      <header className="pub-card-h">
        <div className="min-w-0 flex-1">
          <h2>{title}</h2>
          {sub && <p className="pub-sub">{sub}</p>}
        </div>
        {right}
      </header>
      {children}
    </section>
  );
}

export const Loading = () => <p className="pub-sub py-6 text-center" aria-busy="true">Loading…</p>;
export const Missing = ({ children = "Not available" }: { children?: ReactNode }) => <p className="pub-sub py-6 text-center">{children}</p>;
