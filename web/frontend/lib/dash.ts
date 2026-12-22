// Data from GET /api/me/dashboard (and the admin read-only view of one MLA).
import type { MapSeat } from "@/components/StateMap";

export type DashData = {
  profile: {
    name: string; party: string | null; state: string; sex: string | null; role: "mla" | "mp";
    seat: { no: number; name: string | null; type: string | null; district: string | null } | null;
    age: { age: number; year: number; years_since: number } | null; education: string | null; profession: string | null;
    first_won: number | null; terms_won: number; times_contested: number; win_rate: number | null; sitting: boolean;
    best_vote_share: number | null; last_vote_share: number | null;
  };
  kpi: {
    last_vote_share: number | null; last_year: number | null; prev_vote_share: number | null; prev_year: number | null;
    change: number | null; electors: number | null; votes_cast: number | null; turnout: number | null;
    forecast: null | { seat_no: number; seat: string; party: string | null; chance: number; rank: number; contenders: number;
      ahead: boolean; lead: number; confidence: string; call: string };
  };
  seat_parties: { year: number | null; rows: { label: string; party: string | null; own: boolean; vote_share: number | null; forecast_chance: number | null }[] };
  history: { year: number; type: string; seat_no: number; seat: string; party: string | null; votes: number | null;
    vote_share: number | null; position: number | null; won: boolean; margin: number | null;
    rival_share?: number | null; rival_party?: string | null }[];
  turnout: { year: number; type: string; turnout: number | null; winner_party?: string | null }[];
  state_map: { year: number; file: string; seats: MapSeat[] } | null;
  factors: { factor: string; effect: "positive" | "negative"; size: number; explanation: string | null }[];
  meta: {
    data_up_to: string | null; coverage: string | null; states_count: number; source: string | null;
    forecast_year: number | null; test_year: number | null; accuracy_state: number | null; accuracy_overall: number | null;
    confidence_bands: { likely: number; leaning: number } | null; party_colours: Record<string, string>;
    refresh_seconds: number; generated_at: string; read_only: boolean;
  };
};

export type Sync = { at: Date | null; busy: boolean; failed: boolean; onRefresh: () => void };
export type Tab = "overview" | "map" | "forecast" | "history";
