"use client";
import { useRouter } from "next/navigation";
import { useEffect, useState } from "react";

import { rememberMla, type SeatRow } from "@/lib/admin";
import { title } from "@/lib/format";
import { AI, Icon } from "./AdminShell";
import { Card, useAdminData } from "./Overview";

type Page = { total: number; page: number; pages: number; size: number; rows: SeatRow[]; parties: string[]; states: string[]; confidences: string[] };
type SortKey = "state" | "seat" | "predicted_mla" | "party" | "chance" | "runner_up" | "lead" | "confidence" | "sitting_mla";

const COLS: { key: SortKey; label: string; num?: boolean }[] = [
  { key: "state", label: "Seat" }, { key: "predicted_mla", label: "Predicted MLA" }, { key: "party", label: "Party" },
  { key: "chance", label: "Chance", num: true }, { key: "runner_up", label: "Runner-up" }, { key: "lead", label: "Lead", num: true },
  { key: "confidence", label: "Confidence" }, { key: "sitting_mla", label: "Sitting MLA" },
];
const DOT: Record<string, string> = { Likely: "var(--adm-likely)", Leaning: "var(--adm-leaning)", "Toss-up": "var(--adm-toss)" };

export default function SeatPredictions() {
  const router = useRouter();
  const [qInput, setQInput] = useState("");
  const [q, setQ] = useState("");
  const [state, setState] = useState("All");
  const [party, setParty] = useState("");
  const [conf, setConf] = useState("");
  const [sort, setSort] = useState<{ key: SortKey; order: "asc" | "desc" }>({ key: "state", order: "asc" });
  const [page, setPage] = useState(1);
  useEffect(() => { const t = setTimeout(() => { setQ(qInput.trim()); setPage(1); }, 250); return () => clearTimeout(t); }, [qInput]);

  const params = new URLSearchParams({ state, party, confidence: conf, q, sort: sort.key, order: sort.order, page: String(page), size: "25" });
  const { data, error } = useAdminData<Page>(`/api/admin/seats?${params}`);
  const csv = new URLSearchParams({ state, party, confidence: conf, q, sort: sort.key, order: sort.order, format: "csv" });
  const set = (f: () => void) => { f(); setPage(1); };
  const toggle = (key: SortKey) => set(() => setSort((s) => ({ key, order: s.key === key && s.order === "asc" ? "desc" : key === "chance" || key === "lead" ? "desc" : "asc" })));
  const open = (r: SeatRow) => {
    if (!r.person_id) return;
    rememberMla({ person_id: r.person_id, name: r.predicted_mla, state: r.state, seat_no: r.seat_no, seat: r.seat, party: r.party, years: [], username: null });
    router.push(`/admin/mla/${encodeURIComponent(r.person_id)}`);
  };

  return (
    <Card label="Seat predictions" className="adm-fill">
      <form className="mb-3 flex flex-wrap items-center gap-2" role="search" onSubmit={(e) => { e.preventDefault(); setQ(qInput.trim()); setPage(1); }}>
        <label htmlFor="seat-q" className="sr-only">Search seats</label>
        <input id="seat-q" className="adm-field w-[min(100%,280px)]" placeholder="Seat, seat no or candidate" value={qInput} maxLength={60} onChange={(e) => setQInput(e.target.value)} />
        <label className="sr-only" htmlFor="seat-state">State</label>
        <select id="seat-state" className="adm-select h-[38px]" value={state} onChange={(e) => set(() => { setState(e.target.value); setParty(""); })}>
          <option value="All">All states</option>
          {data?.states.map((s) => <option key={s}>{s}</option>)}
        </select>
        <label className="sr-only" htmlFor="seat-party">Party</label>
        <select id="seat-party" className="adm-select h-[38px]" value={party} onChange={(e) => set(() => setParty(e.target.value))}>
          <option value="">All parties</option>
          {data?.parties.map((p) => <option key={p}>{p}</option>)}
        </select>
        <label className="sr-only" htmlFor="seat-conf">Confidence</label>
        <select id="seat-conf" className="adm-select h-[38px]" value={conf} onChange={(e) => set(() => setConf(e.target.value))}>
          <option value="">All confidence</option>
          {data?.confidences.map((c) => <option key={c}>{c}</option>)}
        </select>
        <span className="adm-muted ml-auto text-[12.5px]" role="status" aria-live="polite">{data ? `${data.total} seat${data.total === 1 ? "" : "s"}` : ""}</span>
        <a className="adm-btn" href={`/api/admin/seats?${csv}`} download><Icon d={AI.download} className="h-4 w-4" />Download CSV</a>
      </form>

      <div className="adm-scroll min-h-0 flex-1 overflow-auto">
        <table className="adm-table min-w-[980px]">
          <caption className="sr-only">Seat predictions. Select a row to open that MLA&apos;s dashboard.</caption>
          <thead>
            <tr>
              {COLS.map((c) => (
                <th key={c.key} aria-sort={sort.key === c.key ? (sort.order === "asc" ? "ascending" : "descending") : "none"} className={c.num ? "text-right" : ""}>
                  <button type="button" className="adm-sort" onClick={() => toggle(c.key)}>
                    {c.label}<span aria-hidden="true">{sort.key === c.key ? (sort.order === "asc" ? "▲" : "▼") : ""}</span>
                  </button>
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {data?.rows.map((r) => (
              <tr key={`${r.state}-${r.seat_no}`} className={r.person_id ? "click" : ""} onClick={() => open(r)}>
                <td><div className="font-semibold">{r.seat_no}-{title(r.seat)}</div><div className="adm-muted text-[11.5px]">{r.state}{r.seat_type && r.seat_type !== "GEN" ? ` · ${r.seat_type}` : ""}</div></td>
                <td>
                  {r.person_id ? (
                    <button type="button" className="adm-link text-left" onClick={(e) => { e.stopPropagation(); open(r); }} aria-label={`Open dashboard of ${title(r.predicted_mla)}`}>{title(r.predicted_mla)}</button>
                  ) : title(r.predicted_mla)}
                </td>
                <td className="font-semibold">{r.party}</td>
                <td className="text-right tabular-nums">{r.chance?.toFixed(1)}%</td>
                <td><div>{r.runner_up ? title(r.runner_up) : "–"}</div><div className="adm-muted text-[11.5px]">{r.runner_up_party ?? ""}{r.runner_up_chance != null ? ` · ${r.runner_up_chance.toFixed(1)}%` : ""}</div></td>
                <td className="text-right tabular-nums">{r.lead?.toFixed(1)} pts</td>
                <td><span className="adm-conf"><span className="h-2 w-2 rounded-full" style={{ background: DOT[r.confidence] }} />{r.confidence}</span></td>
                <td>{r.sitting_mla ? "Yes" : "No"}</td>
              </tr>
            ))}
            {data && !data.rows.length && <tr><td colSpan={8} className="adm-muted py-10 text-center">No seats match these filters.</td></tr>}
            {!data && <tr><td colSpan={8} className="adm-muted py-10 text-center">{error || "Loading…"}</td></tr>}
          </tbody>
        </table>
      </div>

      {data && (
        <nav className="mt-3 flex items-center justify-between gap-2 text-[13px]" aria-label="Pages">
          <span className="adm-muted">Page {data.page} of {data.pages}</span>
          <div className="flex gap-2">
            <button type="button" className="adm-btn ghost" disabled={data.page <= 1} onClick={() => setPage(data.page - 1)}>Previous</button>
            <button type="button" className="adm-btn ghost" disabled={data.page >= data.pages} onClick={() => setPage(data.page + 1)}>Next</button>
          </div>
        </nav>
      )}
    </Card>
  );
}
