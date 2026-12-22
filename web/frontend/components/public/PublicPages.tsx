"use client";
import { useEffect, useState } from "react";

import { title } from "@/lib/format";
import { colourOf, usePublic, type ConfRow, type Home, type PartyRow, type SeatPage } from "@/lib/public";
import { ModelComparison } from "./ModelComparison";
import { Loading, Missing, PCard, Svg } from "./PublicShell";

// ---------------------------------------------------------------- Seat Predictions: all seats, searchable
export function SeatPredictions() {
  const [f, setF] = useState({ state: "All", party: "", confidence: "", sitting: "", q: "", page: 1 });
  const [q, setQ] = useState("");
  useEffect(() => {                                    // ?sitting=lose from "See all" (read once, no Suspense needed)
    const p = new URLSearchParams(window.location.search);
    const sitting = p.get("sitting") === "lose" ? "lose" : "";
    const state = p.get("state") ?? "All";
    if (!sitting && state === "All") return;
    const t = setTimeout(() => setF((x) => ({ ...x, sitting, state })), 0);
    return () => clearTimeout(t);
  }, []);
  useEffect(() => {
    const t = setTimeout(() => setF((x) => (x.q === q.trim() ? x : { ...x, q: q.trim(), page: 1 })), 250);
    return () => clearTimeout(t);
  }, [q]);
  const params = new URLSearchParams({ state: f.state, party: f.party, confidence: f.confidence, sitting: f.sitting, q: f.q, page: String(f.page), size: "25" });
  const { data, error } = usePublic<SeatPage>(`/api/public/seats?${params}`);
  const csv = new URLSearchParams({ state: f.state, party: f.party, confidence: f.confidence, sitting: f.sitting, q: f.q, format: "csv" });
  const set = (k: keyof typeof f, v: string) => setF((x) => ({ ...x, [k]: v, page: 1 }));
  return (
    <PCard title="Seat predictions" sub={data ? `${data.total.toLocaleString("en-IN")} seats${f.sitting ? " where the sitting MLA is predicted to lose" : ""}` : " "}
      right={<a className="pub-btn" href={`/api/public/seats?${csv}`} download><Svg d="M12 3v12M7 10l5 5 5-5M5 21h14" className="h-4 w-4" />Download CSV</a>}>
      <div className="pub-filters">
        <label className="pub-search"><span className="sr-only">Search</span>
          <Svg d="M11 19a8 8 0 100-16 8 8 0 000 16zM21 21l-4.3-4.3" className="h-4 w-4" />
          <input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search seat, number or predicted winner" maxLength={60} />
        </label>
        <select aria-label="State" value={f.state} onChange={(e) => set("state", e.target.value)}>
          <option value="All">All states</option>{data?.states.map((s) => <option key={s}>{s}</option>)}
        </select>
        <select aria-label="Party" value={f.party} onChange={(e) => set("party", e.target.value)}>
          <option value="">All parties</option>{data?.parties.map((s) => <option key={s}>{s}</option>)}
        </select>
        <select aria-label="Confidence" value={f.confidence} onChange={(e) => set("confidence", e.target.value)}>
          <option value="">All confidence</option>{data?.confidences.map((s) => <option key={s}>{s}</option>)}
        </select>
        <select aria-label="Sitting MLA" value={f.sitting} onChange={(e) => set("sitting", e.target.value)}>
          <option value="">All seats</option><option value="lose">Sitting MLA predicted to lose</option>
        </select>
      </div>
      {error && !data ? <Missing>{error}</Missing> : !data ? <Loading /> : (
        <>
          <div className="pub-table-wrap">
            <table className="pub-table">
              <thead><tr><th>State</th><th>Seat</th><th>Predicted winner</th><th>Party</th><th className="r">Chance</th><th>Runner-up party</th><th className="r">Lead</th><th>Confidence</th><th>Sitting MLA</th></tr></thead>
              <tbody>
                {data.rows.map((r) => (
                  <tr key={`${r.state}-${r.seat_no}`}>
                    <td>{r.state}</td><td>{r.seat_no}-{title(r.seat)}</td><td className="font-semibold">{title(r.predicted_mla)}</td>
                    <td>{r.party}</td><td className="r">{r.chance == null ? "–" : `${r.chance.toFixed(1)}%`}</td><td>{r.runner_up_party ?? "–"}</td>
                    <td className="r">{r.lead == null ? "–" : `${r.lead.toFixed(1)} pts`}</td>
                    <td><span className={`pub-conf ${r.confidence === "Toss-up" ? "toss" : r.confidence === "Likely" ? "likely" : "lean"}`}>{r.confidence}</span></td>
                    <td>{r.sitting_mla ? "Yes" : "No"}</td>
                  </tr>
                ))}
                {!data.rows.length && <tr><td colSpan={9} className="py-6 text-center">No seats match.</td></tr>}
              </tbody>
            </table>
          </div>
          <div className="pub-pager">
            <span className="pub-sub">Page {data.page} of {data.pages}</span>
            <button type="button" className="pub-btn" disabled={data.page <= 1} onClick={() => setF((x) => ({ ...x, page: x.page - 1 }))}>Previous</button>
            <button type="button" className="pub-btn" disabled={data.page >= data.pages} onClick={() => setF((x) => ({ ...x, page: x.page + 1 }))}>Next</button>
          </div>
        </>
      )}
    </PCard>
  );
}

// ---------------------------------------------------------------- States: forecast seats by party and confidence
type StatesDetail = { forecast_year: number | null; rows: { state: string; total_seats: number; last_years: number[]; parties: PartyRow[]; confidence: ConfRow[] }[] };

export function StatesPage() {
  const { data, error } = usePublic<StatesDetail>("/api/public/states-detail");
  const { data: home } = usePublic<Home>("/api/public/home");
  const colours = home?.party_colours ?? {};
  if (error && !data) return <Missing>{error}</Missing>;
  if (!data) return <Loading />;
  const fy = data.forecast_year ?? "";
  return (
    <div className="pub-cards">
      {data.rows.map((s) => {
        const max = Math.max(1, ...s.parties.map((p) => Math.max(p.predicted_seats, p.last_seats)));
        return (
          <PCard key={s.state} title={s.state} sub={`${s.total_seats} seats · majority ${Math.floor(s.total_seats / 2) + 1}`}>
            <table className="pub-table compact fit">
              <colgroup><col className="w-[22%]" /><col className="w-[17%]" /><col className="w-[17%]" /><col className="w-[19%]" /><col /></colgroup>
              <thead>
                <tr><th>Party</th><th className="r" title={`${fy} predicted winner in this many seats`}>Seats {fy}</th>
                  <th className="r" title={`${fy} expected seats from the simulations`}>Expected</th><th className="r">Won {s.last_years.join(", ")}</th><th aria-label="Seats bar" /></tr>
              </thead>
              <tbody>
                {s.parties.map((p) => (
                  <tr key={p.party}>
                    <td className="font-semibold truncate"><span className="pub-sq" style={{ background: colourOf(colours, p.party) }} />{p.party}</td>
                    <td className="r font-semibold">{p.predicted_seats}</td><td className="r">{p.expected_seats.toFixed(1)}</td><td className="r">{p.last_seats}</td>
                    <td><span className="pub-track sm pub-tube"><span style={{ width: `${(100 * p.predicted_seats) / max}%`, background: colourOf(colours, p.party) }} /></span></td>
                  </tr>
                ))}
              </tbody>
            </table>
            <ul className="pub-confs">
              {s.confidence.map((c) => <li key={c.confidence}><span className={`pub-conf ${c.confidence === "Toss-up" ? "toss" : c.confidence === "Likely" ? "likely" : "lean"}`}>{c.confidence}</span><b>{c.seats}</b> seats</li>)}
            </ul>
          </PCard>
        );
      })}
    </div>
  );
}

// ---------------------------------------------------------------- About the Model
type ModelInfo = { forecast_year: number | null; tests: { state: string; test: string; model: string; seat_accuracy_pct: number | null; roc_auc: number | null }[];
  overall: { year: number; seats_correct_pct: number; seats: number }[];
  chosen_models: { state: string; model: string }[] };

export function AboutPage() {
  const { data, error } = usePublic<ModelInfo>("/api/public/model");
  if (error && !data) return <Missing>{error}</Missing>;
  if (!data) return <Loading />;
  const fy = data.forecast_year ?? "the next election";
  // one row per state: chosen model, both tests side by side
  const byState = new Map<string, { model: string; acc: Record<string, number | null>; auc: Record<string, number | null> }>();
  for (const t of data.tests) {
    const y = /(\d{4})/.exec(t.test)?.[1] ?? t.test;
    const e = byState.get(t.state) ?? { model: t.model, acc: {}, auc: {} };
    e.acc[y] = t.seat_accuracy_pct; e.auc[y] = t.roc_auc;
    byState.set(t.state, e);
  }
  const years = [...new Set(data.tests.map((t) => /(\d{4})/.exec(t.test)?.[1] ?? t.test))].sort();
  const lastY = years[years.length - 1];
  const pct = (v: number | null | undefined) => (v == null ? "–" : `${v.toFixed(1)}%`);
  return (
    <>
    <ModelComparison />
    <div className="pub-about">
      <PCard title="How it works" sub={`Seat-by-seat forecasts for ${fy}`} className="pub-about-how">
        <ol className="pub-prose">
          <li>Every assembly result in the data (Election Commission of India reports via Lok Dhaba) is cleaned and joined per candidate and seat.</li>
          <li>For each candidate the model builds features from past results: earlier wins and contests, last vote share, whether they hold the seat, the party&apos;s record in the seat and the state, age and more.</li>
          <li>Several models are trained on past elections only and tested on each later election they have not seen. The one with the best average seat accuracy is used for every state.</li>
          <li>For {fy} it gives every candidate a chance to win; the highest chance is the predicted winner. The lead over the runner-up sets the confidence: Likely, Leaning or Toss-up.</li>
          <li>Each state is simulated many times to get expected seats per party.</li>
        </ol>
      </PCard>
      <PCard title="Back-tests" sub={`Seats called correctly: ${data.overall.map((o) => `${o.year} ${o.seats_correct_pct.toFixed(1)}%`).join(" · ")}`} className="pub-about-bt">
        {byState.size ? (
          <>
            <table className="pub-table compact fit">
              <thead><tr><th>State</th><th>Model kept</th>{years.map((y) => <th key={y} className="r">{y} test</th>)}<th className="r" title="ROC AUC: 0.5 is a coin flip, 1 is perfect">Ranking score</th></tr></thead>
              <tbody>
                {[...byState.entries()].map(([st, e]) => (
                  <tr key={st}><td className="font-semibold">{st}</td><td className="truncate">{e.model}</td>
                    {years.map((y) => <td key={y} className="r font-semibold">{pct(e.acc[y])}</td>)}
                    <td className="r">{e.auc[lastY]?.toFixed(2) ?? "–"}</td></tr>
                ))}
              </tbody>
            </table>
            <p className="pub-sub mt-3">Test columns: share of seats where the predicted winner really won. Ranking score ({lastY} test, ROC AUC): 0.5 is a coin flip, 1 is perfect.</p>
          </>
        ) : <Missing />}
      </PCard>
      <PCard title="Limits" sub="Read the forecasts with these in mind">
        <ul className="pub-prose">
          <li>The model learns only from past results. It cannot see new candidates, party switches or a state-wide wave.</li>
          <li>Alliances, candidate lists and campaign events after the data was collected are not included.</li>
          <li>A Toss-up seat is close to a coin flip; even Likely seats are sometimes lost.</li>
          <li>Forecasts are model estimates, not results.</li>
        </ul>
      </PCard>
    </div>
    </>
  );
}
