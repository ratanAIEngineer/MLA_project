"use client";
import Link from "next/link";
import { useEffect, useState, type ReactNode } from "react";
import { Bar, BarChart, CartesianGrid, LabelList, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts";

import { ApiError, apiGet } from "@/lib/api";
import {
  ACTION_WORD, downloadCsv, timeAgo, type Confidence, type HoldsFlips, type Overview as OverviewT, type PartySeats, type Recent,
} from "@/lib/admin";
import { initials, title } from "@/lib/format";
import { goFresh, toSignIn } from "@/lib/nav";
import { AI, Icon } from "./AdminShell";

// series: last-election seats = context grey with stripes, forecast expected seats = blue (pair validated in light and dark)
const C = {
  prev: "var(--adm-prev)", next: "var(--adm-primary)", ink: "var(--adm-ink)", muted: "var(--adm-muted)", grid: "var(--adm-grid)",
  likely: "var(--adm-likely)", leaning: "var(--adm-leaning)", toss: "var(--adm-toss)", hold: "var(--adm-hold)", change: "var(--adm-change)",
};
const CONF_COLOUR: Record<string, string> = { Likely: C.likely, Leaning: C.leaning, "Toss-up": C.toss };
const MAX_PARTIES = 9;

export function useAdminData<T>(path: string | null): { data: T | null; error: string } {
  const [state, setState] = useState<{ path: string | null; data: T | null; error: string }>({ path: null, data: null, error: "" });
  useEffect(() => {
    if (!path) return;
    let live = true;
    apiGet<T>(path).then((d) => { if (live) setState({ path, data: d, error: "" }); }, (e) => {
      if (!live) return;
      if (e instanceof ApiError && e.status === 401) return toSignIn();
      if (e instanceof ApiError && e.status === 403) return goFresh("/dashboard");
      setState({ path, data: null, error: e instanceof ApiError ? e.message : "Could not reach the server." });
    });
    return () => { live = false; };
  }, [path]);
  return { data: state.path === path ? state.data : null, error: state.path === path ? state.error : "" };
}

export function Card({ label, className = "", children }: { label: string; className?: string; children: ReactNode }) {
  return <section aria-label={label} className={`adm-card ${className}`}>{children}</section>;
}
export function CardHead({ t, sub, right }: { t: string; sub?: ReactNode; right?: ReactNode }) {
  return (
    <header className="mb-2 flex shrink-0 items-start gap-x-3 gap-y-1">
      <div className="min-w-0 flex-1">
        <h2 className="truncate text-[15px] font-bold leading-tight">{t}</h2>
        {sub && <p className="adm-card-sub adm-muted mt-0.5 truncate text-[12px]">{sub}</p>}
      </div>
      {right}
    </header>
  );
}
const Loading = ({ error }: { error?: string }) => <p className="adm-muted grid flex-1 place-items-center text-[13px]">{error || "Loading…"}</p>;
const pctOf = (n: number, d: number) => (d ? `${((100 * n) / d).toFixed(1)}%` : "–");

export function Ring({ value }: { value: number }) {
  const size = 118, r = size / 2 - 9, c = 2 * Math.PI * r;
  return (
    <svg viewBox={`0 0 ${size} ${size}`} className="adm-ring shrink-0" aria-hidden="true">
      <circle cx={size / 2} cy={size / 2} r={r} fill="none" stroke="var(--adm-track)" strokeWidth={13} />
      <circle cx={size / 2} cy={size / 2} r={r} fill="none" stroke={C.next} strokeWidth={13} strokeLinecap="round"
        strokeDasharray={`${(c * Math.min(100, value)) / 100} ${c}`} transform={`rotate(-90 ${size / 2} ${size / 2})`} />
      <text x="50%" y="50%" dy="0.35em" textAnchor="middle" fill={C.ink} fontSize={22} fontWeight={700}>{value.toFixed(0)}%</text>
    </svg>
  );
}

/** one headline figure under a card title */
export function Headline({ value, caption }: { value: ReactNode; caption: ReactNode }) {
  return <p className="adm-headline"><b>{value}</b><span>{caption}</span></p>;
}

export type BarItem = { key: string; label: ReactNode; value: number; display: ReactNode; colour: string; strong?: boolean; note?: ReactNode };
/** compact one-line rows: dot + label | bar | value (bars share one scale) */
export function BarList({ items, max }: { items: BarItem[]; max?: number }) {
  const top = max ?? Math.max(1, ...items.map((i) => i.value));
  return (
    <ul className="adm-bars">
      {items.map((i) => (
        <li key={i.key}>
          <span className={`adm-bars-l ${i.strong ? "font-bold" : ""}`}>
            <span className="adm-dot" style={{ background: i.colour }} />
            <span className="truncate">{i.label}</span>
            {i.note && <span className="adm-muted shrink-0 text-[11px] font-normal">{i.note}</span>}
          </span>
          <span className="adm-track"><span style={{ width: `${Math.min(100, (100 * i.value) / top)}%`, background: i.colour }} /></span>
          <span className="adm-bars-v">{i.display}</span>
        </li>
      ))}
    </ul>
  );
}
export const countPct = (n: number, total: number) => <><b>{n}</b> <span className="adm-muted font-normal">{total ? `${Math.round((100 * n) / total)}%` : ""}</span></>;

export function Kpi({ icon, label, value, chip }: { icon: string; label: string; value: ReactNode; chip: ReactNode }) {
  return (
    <div className="adm-kpi">
      <span className="adm-kpi-ic"><Icon d={icon} className="h-5 w-5" /></span>
      <div className="min-w-0">
        <div className="adm-kpi-l">{label}</div>
        <div className="adm-kpi-v">{value}</div>
        {chip != null && <span className="adm-chip">{chip}</span>}
      </div>
    </div>
  );
}
export function Badge({ icon, tone, label, value, sub }: { icon: string; tone: string; label: string; value: ReactNode; sub: ReactNode }) {
  return (
    <div className="adm-badge">
      <span className="adm-badge-ic" style={{ background: tone }}><Icon d={icon} className="h-5 w-5" /></span>
      <span className="adm-muted mt-1 text-[11.5px] font-semibold">{label}</span>
      <span className="max-w-full truncate text-[14.5px] font-bold leading-tight">{value}</span>
      <span className="adm-muted text-[11.5px] tabular-nums">{sub}</span>
    </div>
  );
}

function StripeDefs() {
  return (
    <defs>
      <pattern id="adm-stripe" width="6" height="6" patternUnits="userSpaceOnUse" patternTransform="rotate(45)">
        <rect width="6" height="6" fill="var(--adm-prev)" />
        <line x1="0" y1="0" x2="0" y2="6" stroke="var(--adm-card)" strokeWidth="2.2" strokeOpacity=".55" />
      </pattern>
    </defs>
  );
}

export default function Overview() {
  const [state, setState] = useState("All");
  const q = `state=${encodeURIComponent(state)}`;
  const ov = useAdminData<OverviewT>("/api/admin/overview");
  const ps = useAdminData<PartySeats>(`/api/admin/party-seats?${q}`);
  const cf = useAdminData<Confidence>(`/api/admin/confidence?${q}`);
  const hf = useAdminData<HoldsFlips>(`/api/admin/holds-flips?${q}`);
  const rc = useAdminData<Recent>("/api/admin/activity/recent");
  const o = ov.data;
  const fy = o?.forecast_year ?? ps.data?.forecast_year ?? null;
  const fyText = fy ? String(fy) : "Forecast";
  const lastYear = ps.data?.last_years.length === 1 ? String(ps.data.last_years[0]) : "Last election";
  const scope = state === "All" ? "All states" : state;

  // party bars: the biggest parties by expected seats (or last result), the rest folded into "Others"
  const bars = (() => {
    const rows = ps.data?.rows ?? [];
    const keep = rows.filter((r) => r.expected_seats >= 0.5 || r.last_seats > 0 || r.predicted_seats > 0);
    const top = keep.slice(0, MAX_PARTIES), rest = [...keep.slice(MAX_PARTIES), ...rows.filter((r) => !keep.includes(r))];
    const out = top.map((r) => ({ name: r.party, prev: r.last_seats, next: r.expected_seats, called: r.predicted_seats }));
    if (rest.length) out.push({ name: "Others", prev: rest.reduce((a, r) => a + r.last_seats, 0),
      next: Math.round(rest.reduce((a, r) => a + r.expected_seats, 0) * 10) / 10, called: rest.reduce((a, r) => a + r.predicted_seats, 0) });
    return out;
  })();
  const accNew = o?.accuracy[0], accOld = o?.accuracy[1];

  const kpiCard = (
    <Card label="Key figures" className="adm-a">
      {o ? (
        <div className="adm-kpis">
          <Kpi icon={AI.seat} label="Total seats" value={o.total_seats.toLocaleString("en-IN")} chip={`${o.states.length} states`} />
          <Kpi icon={AI.map} label="States" value={o.states.length} chip={`${o.accounts} MLA account${o.accounts === 1 ? "" : "s"}`} />
          <Kpi icon={AI.scale} label="Toss-up seats" value={o.toss_ups} chip={`${pctOf(o.toss_ups, o.total_seats)} of seats`} />
          <Kpi icon={AI.user} label="Sitting MLAs predicted to win" value={o.sitting.predicted_to_win} chip={`${o.sitting.pct ?? "–"}% of ${o.sitting.running}`} />
          <div className="adm-badges">
            <Badge icon={AI.trophy} tone="var(--adm-primary)" label="Most seats (forecast)" value={`${o.top_party.party} ${Math.round(o.top_party.expected_seats)}`}
              sub={`${o.top_party.predicted_seats} seats called`} />
            <Badge icon={AI.target} tone="var(--adm-toss)" label="Closest seat" value={title(o.closest_seat.seat)}
              sub={`${o.closest_seat.lead?.toFixed(1)} pts · ${o.closest_seat.state}`} />
          </div>
        </div>
      ) : <Loading error={ov.error} />}
    </Card>
  );

  const chartCard = (
    <Card label="Seats by party" className="adm-b">
      <CardHead t="Seats by party" sub={`${scope}: ${lastYear} seats won and ${fyText} expected seats (sum of each candidate's win chance)`}
        right={
          <div className="flex items-center gap-2">
            <label className="sr-only" htmlFor="adm-state">State</label>
            <select id="adm-state" className="adm-select pill" value={state} onChange={(e) => setState(e.target.value)}>
              <option value="All">All states</option>
              {o?.states.map((s) => <option key={s}>{s}</option>)}
            </select>
            <button type="button" className="adm-iconbtn" aria-label="Download seats by party as CSV" title="Download CSV" disabled={!ps.data}
              onClick={() => ps.data && downloadCsv(`seats_by_party_${state.toLowerCase().replace(/\s+/g, "_")}.csv`,
                ["Party", `${lastYear} seats won`, `${fyText} expected seats`, `${fyText} seats called`],
                ps.data.rows.map((r) => [r.party, r.last_seats, r.expected_seats, r.predicted_seats]))}>
              <Icon d={AI.download} className="h-[18px] w-[18px]" />
            </button>
          </div>
        } />
      <ul className="mb-1 flex flex-wrap gap-x-4 gap-y-1 text-[12px]" aria-label="Legend">
        <li className="flex items-center gap-1.5"><svg width="14" height="10" aria-hidden="true"><StripeDefs /><rect width="14" height="10" rx="2" fill="url(#adm-stripe)" /></svg>{lastYear} seats won</li>
        <li className="flex items-center gap-1.5"><span className="h-2.5 w-3.5 rounded-[2px]" style={{ background: C.next }} />{fyText} expected seats</li>
      </ul>
      {ps.data ? (
        <div className="adm-chart" role="img" aria-label={`Seats by party, ${scope}: ${bars.map((b) => `${b.name} ${b.prev} won in ${lastYear}, ${b.next} expected in ${fyText}`).join("; ")}`}>
          <ResponsiveContainer width="100%" height="100%">
            <BarChart data={bars} margin={{ top: 20, right: 4, left: -14, bottom: 0 }} barGap={2} barCategoryGap="22%">
              <StripeDefs />
              <CartesianGrid vertical={false} stroke={C.grid} />
              <XAxis dataKey="name" tickLine={false} axisLine={false} tick={{ fill: C.muted, fontSize: 12, fontWeight: 600 }} interval={0} />
              <YAxis tickLine={false} axisLine={false} tick={{ fill: C.muted, fontSize: 11 }} allowDecimals={false} />
              <Tooltip cursor={{ fill: "var(--adm-hover)" }} content={({ active, payload }) => {
                if (!active || !payload?.length) return null;
                const d = payload[0].payload as (typeof bars)[number];
                return (
                  <div className="adm-tip">
                    <b>{d.name}</b>
                    <div>{lastYear} seats won: <b>{d.prev}</b></div>
                    <div>{fyText} expected seats: <b>{d.next.toFixed(1)}</b></div>
                    <div>{fyText} seats called: <b>{d.called}</b></div>
                  </div>
                );
              }} />
              <Bar dataKey="prev" name={`${lastYear} seats won`} fill="url(#adm-stripe)" radius={[4, 4, 0, 0]} maxBarSize={34} isAnimationActive={false}>
                <LabelList dataKey="prev" position="top" fill={C.muted} fontSize={11} />
              </Bar>
              <Bar dataKey="next" name={`${fyText} expected seats`} fill={C.next} radius={[4, 4, 0, 0]} maxBarSize={34} isAnimationActive={false}>
                <LabelList dataKey="next" position="top" fill={C.ink} fontSize={11} fontWeight={700} formatter={(v) => Math.round(Number(v))} />
              </Bar>
            </BarChart>
          </ResponsiveContainer>
        </div>
      ) : <Loading error={ps.error} />}
    </Card>
  );

  const accuracyCard = (
    <Card label="Model accuracy" className="adm-c">
      <CardHead t="Model accuracy" sub="Seats called right when the model predicted past elections" />
      {o ? accNew ? (
        <div className="flex flex-1 items-center justify-between gap-3">
          <div className="min-w-0">
            <div className="adm-big-num">{accNew.overall.toFixed(1)}%</div>
            <p className="adm-muted mt-1.5 text-[12px] leading-snug">{accNew.year} test · {accNew.seats} seats</p>
            {accOld && <p className="mt-2 text-[12.5px] font-semibold">{accOld.year} test: {accOld.overall.toFixed(1)}%</p>}
          </div>
          <Ring value={accNew.overall} />
        </div>
      ) : <Loading error="Not available: no back-test results found." /> : <Loading error={ov.error} />}
    </Card>
  );

  const recentCard = (
    <Card label="Recent activity" className="adm-d">
      <CardHead t="Recent activity" sub="Latest sign-ups and sign-ins" right={<Link href="/admin/activity" className="adm-link text-[12.5px]">View all</Link>} />
      {rc.data ? rc.data.rows.length ? (
        <ul className="adm-scroll -mr-2 min-h-0 flex-1 overflow-auto pr-2">
          {rc.data.rows.map((r, i) => (
            <li key={i} className="flex items-center gap-3 py-[5px]">
              <span className="adm-ini" aria-hidden="true">{initials(r.name) || "?"}</span>
              <span className="min-w-0 flex-1">
                <span className="block truncate text-[13px] font-semibold">{title(r.name)}</span>
                <span className="adm-muted block truncate text-[11.5px]">{ACTION_WORD[r.action] ?? r.action}</span>
              </span>
              <span className="adm-muted shrink-0 text-[11px] tabular-nums">{timeAgo(r.at)}</span>
            </li>
          ))}
        </ul>
      ) : <Loading error="No sign-ups or sign-ins yet." /> : <Loading error={rc.error} />}
    </Card>
  );

  const confCard = (
    <Card label="Forecast confidence" className="adm-e">
      <CardHead t="Forecast confidence" sub={`${scope} · by the leader's lead over the runner-up`} right={cf.data ? <Headline value={cf.data.total} caption="seats forecast" /> : undefined} />
      {cf.data ? (
        <>
          <BarList max={cf.data.total} items={cf.data.rows.map((r) => ({
            key: r.confidence, label: r.confidence, value: r.seats, colour: CONF_COLOUR[r.confidence], display: countPct(r.seats, cf.data!.total),
            note: cf.data!.bands ? (r.confidence === "Toss-up" ? `≤${cf.data!.bands.leaning} pts` : r.confidence === "Leaning" ? `≤${cf.data!.bands.likely} pts` : `>${cf.data!.bands.likely} pts`) : null,
          }))} />
        </>
      ) : <Loading error={cf.error} />}
    </Card>
  );

  const holdCard = (
    <Card label="Seats holding vs changing" className="adm-f">
      <CardHead t="Party hold vs change" sub={`${scope} · ${fyText} party vs ${hf.data?.last_years.length === 1 ? hf.data.last_years[0] : "last"} winner`} right={hf.data ? <Headline value={hf.data.change} caption="seats change party" /> : undefined} />
      {hf.data ? (
        <>
          <BarList max={hf.data.total} items={[
            { key: "hold", label: "Same party", value: hf.data.hold, colour: C.hold, display: countPct(hf.data.hold, hf.data.total) },
            { key: "change", label: "Change party", value: hf.data.change, colour: C.change, display: countPct(hf.data.change, hf.data.total) },
            ...(hf.data.unknown ? [{ key: "unknown", label: "No earlier result", value: hf.data.unknown, colour: C.prev, display: countPct(hf.data.unknown, hf.data.total) }] : []),
          ]} />
        </>
      ) : <Loading error={hf.error} />}
    </Card>
  );

  const sittingCard = (
    <Card label="Sitting MLAs" className="adm-g">
      <CardHead t="Sitting MLAs" sub={`Predicted to win again in ${fyText}`} right={o && o.sitting.pct != null ? <Headline value={`${o.sitting.pct.toFixed(0)}%`} caption={`${o.sitting.predicted_to_win} of ${o.sitting.running} win again`} /> : undefined} />
      {o && o.sitting.pct != null ? (
        <>
          <BarList max={100} items={o.sitting.by_state.map((st) => ({
            key: st.state, label: st.state, value: st.pct ?? 0, colour: C.hold,
            display: <><b>{st.pct?.toFixed(0) ?? "–"}%</b> <span className="adm-muted font-normal">{st.predicted_to_win}/{st.running}</span></>,
          }))} />
        </>
      ) : <Loading error={ov.error} />}
    </Card>
  );

  return (
    <div className="adm-grid">
      {kpiCard}{chartCard}{accuracyCard}
      {confCard}{holdCard}{sittingCard}{recentCard}
    </div>
  );
}
