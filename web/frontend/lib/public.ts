// Public prediction data (GET /api/public/*): no login, no account data.
"use client";
import { useEffect, useState } from "react";

import { apiGet } from "./api";

export type PartyRow = { party: string; predicted_seats: number; expected_seats: number; last_seats: number };
export type StateLead = { state: string; party: string; predicted_seats: number; expected_seats: number; last_seats: number; change: number; total_seats: number; last_years: number[] };
export type ConfRow = { confidence: "Likely" | "Leaning" | "Toss-up"; seats: number };
export type Home = {
  overview: {
    forecast_year: number | null; total_seats: number; states: string[]; toss_ups: number;
    sitting: { predicted_to_win: number; running: number; pct: number | null };
    change: { seats: number; of: number; pct: number | null; last_years: number[] };
  };
  party_seats: { state: string; last_years: number[]; forecast_year: number | null; total_seats: number; rows: PartyRow[] };
  seat_share: { total_expected: number; rows: { party: string; expected_seats: number; predicted_seats: number; share_pct: number | null }[] };
  closest: { rows: { state: string; seat_no: number; seat: string; party: string; chance: number | null; runner_up_party: string | null; runner_up_chance: number | null; lead: number | null }[] };
  states: { rows: StateLead[]; all?: StateLead };
  at_risk: { total: number; rows: { name: string; state: string; seat_no: number; seat: string; party: string; chance: number | null; rank: number }[] };
  by_elections: { rows: { year: number; state: string; seat_no: number; seat: string; winner: string; party: string | null; margin_pct: number | null }[] };
  timeline: { forecast_year: number | null; states: Record<string, { general: number[]; bye: number[] }> };
  accuracy: { model?: string | null; average_pct?: number | null; tests: { year: number; seats_correct_pct: number; seats: number; by_state: Record<string, number> }[]; confidence: ConfRow[];
    bands: { leaning: number; likely: number } | null; total: number };
  party_colours: Record<string, string>;
};

export type SeatRow = { state: string; seat_no: number; seat: string; seat_type: string | null; predicted_mla: string; party: string;
  chance: number | null; runner_up_party: string | null; runner_up_chance: number | null; lead: number | null; confidence: string; sitting_mla: boolean };
export type SeatPage = { total: number; page: number; pages: number; size: number; rows: SeatRow[]; parties: string[]; states: string[]; confidences: string[] };

/** GET a public endpoint; `error` is a plain sentence when it fails. */
export function usePublic<T>(path: string | null): { data: T | null; error: string } {
  const [state, setState] = useState<{ path: string | null; data: T | null; error: string }>({ path: null, data: null, error: "" });
  useEffect(() => {
    if (!path) return;
    let live = true;
    apiGet<T>(path).then((d) => { if (live) setState({ path, data: d, error: "" }); },
      (e) => { if (live) setState({ path, data: null, error: e?.status === 429 ? "Too many requests. Please wait a minute." : "Could not load the predictions. Please reload the page." }); });
    return () => { live = false; };
  }, [path]);
  return state.path === path ? { data: state.data, error: state.error } : { data: state.data, error: "" };
}

export const colourOf = (colours: Record<string, string>, party: string | null | undefined) =>
  (party && colours[party]) || colours.Others || "#64748b";

/** Dark or white text, whichever reads better on a party colour. */
export function inkOn(hex: string): string {
  const m = /^#?([0-9a-f]{6})$/i.exec(hex.trim());
  if (!m) return "#fff";
  const lin = (i: number) => { const c = parseInt(m[1].slice(i, i + 2), 16) / 255; return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4; };
  const L = 0.2126 * lin(0) + 0.7152 * lin(2) + 0.0722 * lin(4);
  return (L + 0.05) / 0.0604 >= 1.05 / (L + 0.05) ? "#0f172a" : "#ffffff";   // dark ink is #0f172a (L = 0.0104)
}

/** Count from 0 up to `target` once on load; jumps straight there when the user prefers reduced motion. */
export function useCountUp(target: number | null, ms = 700): number | null {
  const [v, setV] = useState<number | null>(target);
  const reduced = typeof window !== "undefined" && window.matchMedia("(prefers-reduced-motion: reduce)").matches;
  useEffect(() => {
    if (target == null || reduced) return;
    let raf = 0;
    const t0 = performance.now();
    const step = (t: number) => {
      const k = Math.min(1, (t - t0) / ms);
      setV(target * (1 - (1 - k) ** 3));
      if (k < 1) raf = requestAnimationFrame(step);
    };
    raf = requestAnimationFrame(step);
    return () => cancelAnimationFrame(raf);
  }, [target, ms, reduced]);
  return target == null ? null : reduced ? target : v;
}
