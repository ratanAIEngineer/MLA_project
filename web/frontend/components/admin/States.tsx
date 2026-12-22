"use client";
import { useTheme, type Confidence, type Overview as OverviewT, type PartySeats } from "@/lib/admin";
import { ThemeSwitch } from "./AdminShell";
import { Card, CardHead, useAdminData } from "./Overview";

const DOT: Record<string, string> = { Likely: "var(--adm-likely)", Leaning: "var(--adm-leaning)", "Toss-up": "var(--adm-toss)" };

function StateCard({ state }: { state: string }) {
  const q = `state=${encodeURIComponent(state)}`;
  const ps = useAdminData<PartySeats>(`/api/admin/party-seats?${q}`);
  const cf = useAdminData<Confidence>(`/api/admin/confidence?${q}`);
  const total = ps.data?.total_seats ?? 0;
  const majority = Math.floor(total / 2) + 1;
  const rows = (ps.data?.rows ?? []).filter((r) => r.predicted_seats > 0).sort((a, b) => b.predicted_seats - a.predicted_seats);
  const top = rows.slice(0, 5), rest = rows.slice(5).reduce((a, r) => a + r.predicted_seats, 0);
  const shown = rest ? [...top, { party: "Others", predicted_seats: rest, expected_seats: 0, last_seats: 0 }] : top;
  const max = Math.max(1, ...shown.map((r) => r.predicted_seats), majority);
  const fy = ps.data?.forecast_year ?? "";
  return (
    <Card label={state} className="min-h-[260px]">
      <CardHead t={state} sub={ps.data ? `${total} seats · majority ${majority} · ${fy} seats called by party` : "Loading…"} />
      {ps.data ? (
        <ul className="grid gap-2" aria-label={`${state}: predicted seats by party`}>
          {shown.map((r) => (
            <li key={r.party} className="grid grid-cols-[64px_1fr_40px] items-center gap-2 text-[12.5px]">
              <span className="truncate font-semibold">{r.party}</span>
              <span className="adm-track relative h-[12px]">
                <span style={{ width: `${(100 * r.predicted_seats) / max}%`, background: r.party === "Others" ? "var(--adm-prev)" : "var(--adm-primary)" }} />
                <span className="absolute inset-y-[-3px] w-[2px] bg-[var(--adm-ink)] opacity-60" style={{ left: `${(100 * majority) / max}%` }} aria-hidden="true" />
              </span>
              <span className="text-right font-bold tabular-nums">{r.predicted_seats}</span>
            </li>
          ))}
          <li className="adm-muted text-[11px]">Dark line: majority ({majority} seats)</li>
        </ul>
      ) : <p className="adm-muted text-[13px]">{ps.error || "Loading…"}</p>}
      {cf.data && (
        <ul className="mt-auto flex flex-wrap gap-2 pt-3" aria-label={`${state}: forecast confidence`}>
          {cf.data.rows.map((r) => (
            <li key={r.confidence} className="adm-conf"><span className="h-2 w-2 rounded-full" style={{ background: DOT[r.confidence] }} />{r.confidence} <b className="tabular-nums">{r.seats}</b></li>
          ))}
        </ul>
      )}
    </Card>
  );
}

export default function States() {
  const ov = useAdminData<OverviewT>("/api/admin/overview");
  if (!ov.data) return <p className="adm-muted p-6">{ov.error || "Loading…"}</p>;
  return (
    <div className="adm-scroll grid min-h-0 flex-1 auto-rows-min gap-[var(--adm-gap)] overflow-auto sm:grid-cols-2 xl:grid-cols-3">
      {ov.data.states.map((s) => <StateCard key={s} state={s} />)}
    </div>
  );
}

export function SettingsPanel() {
  const [theme, setTheme] = useTheme();
  const ov = useAdminData<OverviewT>("/api/admin/overview");
  const cf = useAdminData<Confidence>("/api/admin/confidence?state=All");
  const o = ov.data;
  return (
    <div className="grid max-w-[900px] gap-[var(--adm-gap)] md:grid-cols-2">
      <Card label="Appearance">
        <CardHead t="Appearance" sub="Saved in this browser" />
        <ThemeSwitch theme={theme} setTheme={setTheme} />
      </Card>
      <Card label="Model">
        <CardHead t="Model" sub="From the model's output files (Model_Info, back-tests)" />
        {o ? (
          <dl className="grid gap-1.5 text-[13px]">
            <div className="flex justify-between gap-3"><dt className="adm-muted">Forecast year</dt><dd className="font-semibold">{o.forecast_year ?? "–"}</dd></div>
            {o.accuracy.map((a) => (
              <div key={a.year} className="flex justify-between gap-3"><dt className="adm-muted">{a.year} back-test, seats called right</dt><dd className="font-semibold tabular-nums">{a.overall.toFixed(1)}%</dd></div>
            ))}
            {cf.data?.bands && (
              <div className="flex justify-between gap-3"><dt className="adm-muted">Confidence bands (lead)</dt><dd className="font-semibold">Toss-up ≤ {cf.data.bands.leaning} · Leaning ≤ {cf.data.bands.likely} · Likely above</dd></div>
            )}
            <div className="flex justify-between gap-3"><dt className="adm-muted">Seats · states</dt><dd className="font-semibold">{o.total_seats} · {o.states.join(", ")}</dd></div>
          </dl>
        ) : <p className="adm-muted text-[13px]">{ov.error || "Loading…"}</p>}
        <p className="adm-muted mt-3 text-[12px]">To refresh the numbers, run <code>python main.py</code>: it re-runs the model only when the data changed.</p>
      </Card>
    </div>
  );
}
