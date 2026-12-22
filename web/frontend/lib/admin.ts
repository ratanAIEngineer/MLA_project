"use client";
// Super admin: API types, theme and the "recently viewed MLAs" list (kept in this browser only).
import { useCallback, useEffect, useState } from "react";

export type SeatRow = {
  state: string; seat_no: number; seat: string; seat_type: string | null; person_id: string | null; predicted_mla: string;
  party: string; chance: number | null; runner_up: string | null; runner_up_party: string | null; runner_up_chance: number | null;
  lead: number | null; confidence: string; sitting_mla: boolean;
};
export type Overview = {
  forecast_year: number | null; total_seats: number; states: string[]; accounts: number; toss_ups: number;
  sitting: { predicted_to_win: number; running: number; pct: number | null;
    by_state: { state: string; predicted_to_win: number; running: number; pct: number | null }[] };
  top_party: { party: string; expected_seats: number; predicted_seats: number };
  closest_seat: SeatRow;
  accuracy: { year: number; overall: number; seats: number; by_state: Record<string, number> }[];
};
export type PartySeats = { state: string; last_years: number[]; forecast_year: number | null; total_seats: number;
  rows: { party: string; predicted_seats: number; expected_seats: number; last_seats: number }[] };
export type Confidence = { state: string; total: number; bands: { leaning: number; likely: number } | null;
  rows: { confidence: string; seats: number }[] };
export type HoldsFlips = { state: string; total: number; last_years: number[]; hold: number; change: number; unknown: number };
export type Recent = { rows: { at: string; actor: string; action: string; name: string }[] };
export type MlaHit = { person_id: string; name: string; state: string; seat_no: number; seat: string | null; party: string | null;
  years: number[]; username: string | null };

export const ACTION_WORD: Record<string, string> = { signup: "Signed up", login: "Signed in", admin_login: "Admin signed in" };

export function timeAgo(iso: string, now = Date.now()) {
  const t = Date.parse(iso.endsWith("Z") ? iso : `${iso}Z`);
  const s = Math.max(0, Math.round((now - t) / 1000));
  if (s < 60) return "just now";
  const m = Math.round(s / 60);
  if (m < 60) return `${m} min ago`;
  const h = Math.round(m / 60);
  if (h < 24) return `${h} h ago`;
  const d = Math.round(h / 24);
  return d < 30 ? `${d} d ago` : new Date(t).toLocaleDateString("en-IN", { day: "numeric", month: "short", year: "numeric" });
}

/** "Name - 1-Mandrem - Goa - BJP - Won 2002, 2007" */
export function mlaLine(m: MlaHit, title: (s: string) => string) {
  return [title(m.name), `${m.seat_no}-${m.seat ? title(m.seat) : ""}`, m.state, m.party ?? "IND",
    m.years.length ? `Won ${m.years.join(", ")}` : null].filter(Boolean).join(" - ");
}

// ---------------------------------------------------------------- theme (light by default)
export type Theme = "light" | "dark";
const THEME_KEY = "adm-theme";
const THEME_EVENT = "adm-theme";

export function useTheme(): [Theme, (t: Theme) => void] {
  const [theme, setThemeState] = useState<Theme>("light");
  useEffect(() => {
    const read = () => { try { setThemeState(localStorage.getItem(THEME_KEY) === "dark" ? "dark" : "light"); } catch {} };
    read();
    window.addEventListener(THEME_EVENT, read);
    return () => window.removeEventListener(THEME_EVENT, read);
  }, []);
  const setTheme = useCallback((t: Theme) => {
    try { localStorage.setItem(THEME_KEY, t); } catch {}
    setThemeState(t);
    window.dispatchEvent(new Event(THEME_EVENT));
  }, []);
  return [theme, setTheme];
}

// ---------------------------------------------------------------- last 5 MLAs viewed
const RECENT_KEY = "adm-recent-mlas";

export function readRecentMlas(): MlaHit[] {
  try {
    const v = JSON.parse(localStorage.getItem(RECENT_KEY) ?? "[]");
    return Array.isArray(v) ? v.slice(0, 5) : [];
  } catch { return []; }
}

export function rememberMla(m: MlaHit) {
  try {
    const list = [m, ...readRecentMlas().filter((x) => x.person_id !== m.person_id)].slice(0, 5);
    localStorage.setItem(RECENT_KEY, JSON.stringify(list));
  } catch {}
}

/** download rows as a CSV file (cells that look like formulas are made inert) */
export function downloadCsv(name: string, header: string[], rows: (string | number | null)[][]) {
  const cell = (v: string | number | null) => {
    let s = v == null ? "" : String(v);
    if (/^[=+\-@\t\r]/.test(s)) s = `'${s}`;
    return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
  };
  const text = "\ufeff" + [header, ...rows].map((r) => r.map(cell).join(",")).join("\r\n");
  const url = URL.createObjectURL(new Blob([text], { type: "text/csv;charset=utf-8" }));
  const a = Object.assign(document.createElement("a"), { href: url, download: name });
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}
