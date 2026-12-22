"use client";
import { Bar, BarChart, CartesianGrid, Legend, Line, LineChart, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts";

import { usePublic } from "@/lib/public";
import { Loading, Missing, PCard } from "./PublicShell";

type Row = { model: string; kind: "model" | "baseline"; chosen: boolean; by_year: Record<string, number | null>;
  seat_accuracy: number | null; top2_accuracy: number | null; roc_auc: number | null; log_loss: number | null;
  brier: number | null; seat_total_error: number | null };
type Comparison = { available: boolean; chosen_model?: string; reason?: string; test_years?: number[]; rows?: Row[];
  calibration?: { test_year: number; bins: { predicted: number; observed: number; n: number }[] }[];
  features?: { feature: string; label: string; share_pct: number | null }[] };

const YEAR_COLOURS = ["#94a3b8", "#4ade80", "#166534", "#0f766e", "#a855f7"];
const pct = (v: number | null | undefined) => (v == null ? "–" : `${v.toFixed(1)}%`);
const num = (v: number | null | undefined, d = 3) => (v == null ? "–" : v.toFixed(d));

/** About the Model: every model and baseline on the same back-tests, with the chosen model marked. */
export function ModelComparison() {
  const { data, error } = usePublic<Comparison>("/api/public/model-comparison");
  if (error && !data) return <Missing>{error}</Missing>;
  if (!data) return <Loading />;
  if (!data.available || !data.rows || !data.test_years) return <Missing>The model comparison has not been made yet.</Missing>;
  const years = data.test_years.map(String);
  const chart = data.rows.map((r) => ({ model: r.model.replace("Baseline: ", "Rule: "), ...Object.fromEntries(years.map((y) => [y, r.by_year[y]])) }));
  const maxF = Math.max(0.1, ...(data.features ?? []).map((f) => f.share_pct ?? 0));
  return (
    <div className="pub-cmp">
      <PCard title="Model comparison" sub="Every model trained only on earlier elections and tested on each later one" className="pub-cmp-table">
        <p className="pub-cmp-badge" data-testid="chosen-model"><span>Chosen model</span><b>{data.chosen_model}</b></p>
        <p className="pub-sub">{data.reason}</p>
        <div className="pub-cmp-scroll">
          <table className="pub-table compact">
            <thead><tr><th>Model</th>{years.map((y) => <th key={y} className="r">{y}</th>)}<th className="r">Average</th><th className="r" title="Winner among the top two">Top-2</th>
              <th className="r" title="0.5 is a coin flip, 1 is perfect">AUC</th><th className="r" title="Lower is better">Log loss</th><th className="r" title="Lower is better">Brier</th><th className="r" title="Mean seats wrong per party per state">Seat error</th></tr></thead>
            <tbody>
              {data.rows.map((r) => (
                <tr key={r.model} className={r.chosen ? "on" : r.kind === "baseline" ? "muted" : ""}>
                  <td className="font-semibold">{r.chosen ? "★ " : ""}{r.model}</td>
                  {years.map((y) => <td key={y} className="r">{pct(r.by_year[y])}</td>)}
                  <td className="r font-semibold">{pct(r.seat_accuracy)}</td><td className="r">{pct(r.top2_accuracy)}</td>
                  <td className="r">{num(r.roc_auc)}</td><td className="r">{num(r.log_loss)}</td><td className="r">{num(r.brier, 4)}</td><td className="r">{num(r.seat_total_error, 1)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        <p className="pub-sub mt-3">Seat accuracy: share of seats where the predicted winner really won. Rules are simple baselines for comparison.</p>
      </PCard>
      <PCard title="Seat accuracy by model and test year" sub="All five states together" className="pub-cmp-bars">
        <div style={{ width: "100%", height: 320 }}>
          <ResponsiveContainer>
            <BarChart data={chart} layout="vertical" margin={{ left: 8, right: 16 }}>
              <CartesianGrid strokeDasharray="3 3" horizontal={false} />
              <XAxis type="number" domain={[0, 100]} unit="%" />
              <YAxis type="category" dataKey="model" width={190} tick={{ fontSize: 11 }} />
              <Tooltip formatter={(v) => `${Number(v).toFixed(1)}%`} />
              <Legend />
              {years.map((y, i) => <Bar key={y} dataKey={y} name={`${y} test`} fill={YEAR_COLOURS[i % YEAR_COLOURS.length]} radius={[0, 3, 3, 0]} />)}
            </BarChart>
          </ResponsiveContainer>
        </div>
      </PCard>
      <PCard title="Calibration" sub={`${data.chosen_model}: predicted chance vs how often it happened`} className="pub-cmp-cal">
        {data.calibration?.length ? (
          <div style={{ width: "100%", height: 280 }}>
            <ResponsiveContainer>
              <LineChart margin={{ left: 0, right: 16 }}>
                <CartesianGrid strokeDasharray="3 3" />
                <XAxis type="number" dataKey="predicted" domain={[0, 100]} unit="%" />
                <YAxis type="number" domain={[0, 100]} unit="%" />
                <Tooltip formatter={(v) => `${Number(v).toFixed(1)}%`} />
                <Legend />
                <Line data={[{ predicted: 0, observed: 0 }, { predicted: 100, observed: 100 }]} dataKey="observed" name="Perfect" stroke="#cbd5e1" strokeDasharray="4 4" dot={false} />
                {data.calibration.map((c, i) => (
                  <Line key={c.test_year} data={c.bins} dataKey="observed" name={`${c.test_year} test`} stroke={YEAR_COLOURS[(i + 1) % YEAR_COLOURS.length]} />
                ))}
              </LineChart>
            </ResponsiveContainer>
          </div>
        ) : <Missing />}
      </PCard>
      <PCard title="What the chosen model looks at most" sub="Drop in test score when one input is shuffled (newest back-test)" className="pub-cmp-feat">
        {data.features?.length ? (
          <ul className="pub-feat">
            {data.features.map((f, i) => (
              <li key={f.feature}><span className="pub-feat-n">{i + 1}</span><span className="pub-feat-l">{f.label}</span>
                <span className="pub-track pub-tube"><span style={{ width: `${(100 * (f.share_pct ?? 0)) / maxF}%` }} /></span>
                <b>{pct(f.share_pct)}</b></li>
            ))}
          </ul>
        ) : <Missing />}
      </PCard>
      <PCard title="Honest limits" sub="Read the numbers with these in mind" className="pub-cmp-limits">
        <ul className="pub-prose">
          <li>Only three back-test elections exist per state, so one wave year moves the average a lot. Accuracy swings widely between years for every model.</li>
          <li>Features use only results known before each election (checked by an automated leakage test). The model cannot see new candidates, alliances, campaigns or a fresh wave.</li>
          <li>Party momentum (vote-share change between the last two elections) helps in wave years and can mislead when a wave reverses.</li>
          <li>Chances are calibrated on past elections and add up to 100% in every seat; they are estimates, not results.</li>
        </ul>
      </PCard>
    </div>
  );
}
