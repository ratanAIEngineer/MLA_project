// Data from /api/leader/* (election and prediction data only; never account data of anyone).
import { createContext, useContext } from "react";

export type LeaderMe = { full_name: string; initials: string; must_change: boolean; states: string[]; all_states: boolean; forecast_year: number | null };
export type Hit = { person_id: string; name: string; party: string | null; seat_no: number | null; seat: string; state: string; sitting: boolean; chance: number | null };
export type MlaRow = {
  person_id: string; name: string; party: string | null; seat_no: number; seat: string; state: string;
  last_year: number | null; last_vote_share: number | null; chance: number | null; rank: number | null; lead: number | null;
  call: string | null; ahead: boolean | null; watched?: boolean;
};
export type PartyKpi = { party: string; seats: number; pct: number | null; prev_seats: number | null; change: number | null } | null;
export type MapSeat = { no: number; name: string; party: string; winner: string; person_id: string | null; chance: number | null;
  lead: number | null; runner_up_party: string | null; confidence: string };
export type LeaderOverview = {
  state: string; states: string[]; forecast_year: number | null; vs_year: number | null; total_seats: number; majority: number;
  lead: PartyKpi; second: PartyKpi; majority_margin: number | null;
  parties: { party: string; seats: number; prev_seats: number }[];
  map: { file: string; seats: MapSeat[] }; insights: { kind: string; text: string }[];
  party_colours: Record<string, string>;
};
export type ActivityRow = { at: string; action: string; text: string; target: string | null };
export type WatchRow = { person_id: string; name: string; state: string; party: string | null; seat_no: number | null; seat: string | null; chance: number | null; added_at: string };

export type LeaderCtx = { me: LeaderMe; state: string; setState: (s: string) => void };
export const LeaderContext = createContext<LeaderCtx | null>(null);
export function useLeader(): LeaderCtx {
  const c = useContext(LeaderContext);
  if (!c) throw new Error("useLeader outside LeaderShell");
  return c;
}

/** "Likely win" / "Leaning loss" / "Toss-up": the model's call with its direction. */
export function callText(r: { call: string | null; ahead: boolean | null }): string {
  if (!r.call) return "Not available";
  if (r.call === "Toss-up") return "Toss-up";
  return `${r.call} ${r.ahead ? "win" : "loss"}`;
}
export const callClass = (r: { call: string | null; ahead: boolean | null }) =>
  !r.call ? "na" : r.call === "Toss-up" ? "toss" : r.ahead ? (r.call === "Likely" ? "likely" : "leaning") : "loss";

export const leaderSignIn = (next?: string) => {
  const here = next ?? (typeof window !== "undefined" ? window.location.pathname + window.location.search : "/leader");
  window.location.replace(`/signin?role=leader&next=${encodeURIComponent(here)}`);
};
