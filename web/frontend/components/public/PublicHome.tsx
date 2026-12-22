"use client";
import Link from "next/link";
import { useMemo, useState } from "react";
import { Bar, BarChart, CartesianGrid, LabelList, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts";

import { initials, title } from "@/lib/format";
import { colourOf, inkOn, useCountUp, usePublic, type Home, type StateLead } from "@/lib/public";
import { FlatDonut, flatBar } from "@/lib/fx";
import { C } from "@/lib/theme";
import { Loading, Missing, PCard, Svg } from "./PublicShell";

const I = {
  seats: "M3 21h18M5 21V10l7-5 7 5v11M9 21v-6h6v6",
  toss: "M12 3v18M5 8l7-5 7 5M3 13h6l-3 5zM15 13h6l-3 5z",
  sitting: "M16 21v-2a4 4 0 00-4-4H6a4 4 0 00-4 4v2M9 11a4 4 0 100-8 4 4 0 000 8zM17 11l2 2 4-4",
  change: "M17 1l4 4-4 4M3 11V9a4 4 0 014-4h14M7 23l-4-4 4-4M21 13v2a4 4 0 01-4 4H3",
  up: "M7 17L17 7M9 7h8v8",
  down: "M7 7l10 10M17 9v8H9",
  prev: "M15 18l-6-6 6-6",
  next: "M9 18l6-6-6-6",
  close: "M18 6L6 18M6 6l12 12",
  trophy: "M8 21h8M12 17v4M7 4h10v5a5 5 0 01-10 0zM17 5h3v2a3 3 0 01-3 3M7 5H4v2a3 3 0 003 3",
};
const BAR_LAST = C.bar2022, BAR_NEXT = C.primary;
const LastBar = flatBar(BAR_LAST), NextBar = flatBar(BAR_NEXT);

/** Party badge in the party's colour, with whichever text colour reads better on it. */
function Badge({ colours, party }: { colours: Record<string, string>; party: string | null | undefined }) {
  const bg = colourOf(colours, party);
  return <span className="pub-pill" style={{ background: bg, color: inkOn(bg) }}>{party ?? "–"}</span>;
}

/** A number that counts up once on load (not with reduced motion). */

/** A number that counts up once on load (not with reduced motion). */
function Count({ value, decimals = 0, suffix = "" }: { value: number | null; decimals?: number; suffix?: string }) {
  const v = useCountUp(value);
  if (v == null) return <>Not available</>;
  return <>{v.toLocaleString("en-IN", { minimumFractionDigits: decimals, maximumFractionDigits: decimals })}{suffix}</>;
}

function SeatsChart({ home, state, setState }: { home: Home; state: string; setState: (s: string) => void }) {
  const ps = home.party_seats;
  const rows = useMemo(() => {
    // only parties that won a seat last time or are predicted to win one now
    const real = ps.rows.filter((r) => r.last_seats >= 1 || r.predicted_seats >= 1)
      .sort((a, b) => Math.max(b.predicted_seats, b.last_seats) - Math.max(a.predicted_seats, a.last_seats));
    const top = real.slice(0, 7);
    const rest = real.slice(7);
    const out = top.map((r) => ({ name: r.party, last: r.last_seats, next: r.predicted_seats, expected: r.expected_seats }));
    const o = { last: rest.reduce((s, r) => s + r.last_seats, 0), next: rest.reduce((s, r) => s + r.predicted_seats, 0) };
    if (o.last + o.next > 0) out.push({ name: "Others", ...o, expected: Math.round(rest.reduce((s, r) => s + r.expected_seats, 0) * 10) / 10 });
    return out;
  }, [ps.rows]);
  const last = ps.last_years.join(", ") || "last election";
  const fy = ps.forecast_year ?? "";
  return (
    <PCard title="Seats by party" sub={state === "All" ? `All seats · ${last} result vs ${fy} forecast` : `${state} · ${last} result vs ${fy} forecast`} className="pub-chart-card"
      right={
        <div className="pub-chart-tools">
          <span className="pub-key" aria-hidden="true"><span><i className="last" />{last}</span><span><i className="next" />{fy} forecast</span></span>
          <label className="sr-only" htmlFor="chart-state">Scope</label>
          <select id="chart-state" className="pub-select" value={state} onChange={(e) => setState(e.target.value)}>
            <option value="All">All states</option>
            {home.overview.states.map((s) => <option key={s} value={s}>{s}</option>)}
          </select>
        </div>
      }>
      <div className="pub-chart" role="img" aria-label={rows.map((r) => `${r.name}: ${r.last} won in ${last}, ${r.next} forecast in ${fy}`).join("; ")}>
        {rows.length ? (
          <ResponsiveContainer width="100%" height="100%">
            <BarChart data={rows} margin={{ top: 28, right: 10, left: -14, bottom: 0 }} barCategoryGap="24%" barGap={6}>
              <CartesianGrid vertical={false} stroke="var(--pub-grid)" />
              <XAxis dataKey="name" tickLine={false} axisLine={false} tick={{ fill: "var(--pub-muted)", fontSize: 12, fontWeight: 600 }} interval={0} />
              <YAxis tickLine={false} axisLine={false} tick={{ fill: "var(--pub-muted)", fontSize: 11 }} allowDecimals={false} />
              <Tooltip cursor={{ fill: "var(--pub-hover)" }} content={({ active, payload }) => {
                if (!active || !payload?.length) return null;
                const d = payload[0].payload as (typeof rows)[number];
                return <div className="pub-tip"><b>{d.name}</b><div>{last}: {d.last} seats won</div><div>{fy}: predicted winner in {d.next} seats</div><div>{fy} expected seats: {d.expected}</div></div>;
              }} />
              <Bar dataKey="last" fill={BAR_LAST} shape={LastBar} maxBarSize={40} isAnimationActive={false}>
                <LabelList dataKey="last" position="top" offset={12} className="pub-bar-l" />
              </Bar>
              <Bar dataKey="next" fill={BAR_NEXT} shape={NextBar} maxBarSize={40} isAnimationActive={false}>
                <LabelList dataKey="next" position="top" offset={12} className="pub-bar-l next" />
              </Bar>
            </BarChart>
          </ResponsiveContainer>
        ) : <Missing />}
      </div>
    </PCard>
  );
}

function ShareDonut({ home }: { home: Home }) {
  const s = home.seat_share;
  const [hover, setHover] = useState<number | null>(null);
  const data = useMemo(() => {
    const sorted = [...s.rows].sort((a, b) => b.expected_seats - a.expected_seats);
    const out = sorted.slice(0, 5).map((r) => ({ name: r.party, value: r.expected_seats, pct: r.share_pct, colour: colourOf(home.party_colours, r.party) }));
    const rest = sorted.slice(5);
    const v = rest.reduce((a, r) => a + r.expected_seats, 0);
    if (v > 0) out.push({ name: "Others", value: Math.round(v * 10) / 10, pct: s.total_expected ? Math.round((1000 * v) / s.total_expected) / 10 : null, colour: colourOf(home.party_colours, "Others") });
    return out;
  }, [s, home.party_colours]);
  const fy = home.overview.forecast_year ?? "";
  const h = hover == null ? null : data[hover];
  return (
    <PCard title={`${fy} seat share by party`} sub="Expected seats, all states" className="pub-donut-card">
      <div className="pub-donut" role="img" aria-label={data.map((d) => `${d.name} ${Math.round(d.value)} seats, ${d.pct}%`).join(", ")}>
        <FlatDonut data={data} hover={hover} setHover={setHover} />
        <div className="pub-donut-c" aria-live="polite">
          {h ? <><span>{h.name}</span><b>{Math.round(h.value)}</b><span>{h.pct == null ? "–" : `${h.pct}%`} of seats</span></>
            : <><b>{s.total_expected.toFixed(0)}</b><span>seats</span></>}
        </div>
      </div>
      <ul className="pub-share">
        {data.map((d, i) => (
          <li key={d.name} className={hover === i ? "on" : ""} onMouseEnter={() => setHover(i)} onMouseLeave={() => setHover(null)}>
            <span className="pub-share-dot" style={{ background: d.colour }} />
            <b>{d.name}</b>
            <span className="tabular-nums">{Math.round(d.value)}</span>
            <em className="tabular-nums">{d.pct == null ? "–" : `${d.pct.toFixed(1)}%`}</em>
          </li>
        ))}
      </ul>
    </PCard>
  );
}

function Ring({ pct }: { pct: number }) {
  const r = 42, c = 2 * Math.PI * r;
  const v = useCountUp(pct) ?? pct;
  return (
    <svg viewBox="0 0 100 100" className="pub-ring" aria-hidden="true">
      <defs><linearGradient id="ring3d" x1="0" y1="0" x2="1" y2="1"><stop offset="0%" stopColor={C.primary} /><stop offset="100%" stopColor={C.primary} /></linearGradient></defs>
      <circle cx="50" cy="50" r={r} className="pub-ring-bg" />
      <circle cx="50" cy="50" r={r} className="pub-ring-fg" strokeDasharray={`${(c * v) / 100} ${c}`} transform="rotate(-90 50 50)" />
      <text x="50" y="50" textAnchor="middle" dominantBaseline="central">{v.toFixed(1)}%</text>
    </svg>
  );
}

function Closest({ home }: { home: Home }) {
  const rows = home.closest.rows;
  return (
    <PCard title="Closest seats" sub="Smallest lead between the top two" className="pub-close-card">
      {rows.length ? (
        <ul className="pub-close">
          {rows.map((r) => (
            <li key={`${r.state}-${r.seat_no}`}>
              <div className="min-w-0 flex-1">
                <p className="break-words font-semibold">{title(r.seat)} <span className="pub-sub">· {r.state}</span></p>
                <p className="pub-sub break-words">Chance: {r.party} {r.chance?.toFixed(1) ?? "–"}% vs {r.runner_up_party ?? "–"} {r.runner_up_chance?.toFixed(1) ?? "–"}%</p>
                <span className="pub-duo">
                  <span style={{ width: `${r.chance ?? 0}%`, background: colourOf(home.party_colours, r.party) }} />
                  <span style={{ width: `${r.runner_up_chance ?? 0}%`, background: colourOf(home.party_colours, r.runner_up_party) }} />
                </span>
              </div>
              <span className="pub-badge">{r.lead == null ? "–" : `+${r.lead.toFixed(1)} pts`}</span>
            </li>
          ))}
        </ul>
      ) : <Missing />}
    </PCard>
  );
}

// ---------------------------------------------------------------- row 1: gradient KPI cards
function Kpi4({ tone, icon, label, value, decimals = 0, suffix = "", sub }: { tone: "green" | "blue" | "purple" | "orange"; icon: string; label: string; value: number | null; decimals?: number; suffix?: string; sub: string }) {
  return (
    <div className={`pub4-kpi ${tone}`}>
      <svg className="pub4-wave" viewBox="0 0 400 120" preserveAspectRatio="none" aria-hidden="true">
        <path d="M0 80 C80 50 140 110 220 80 S340 40 400 70 V120 H0Z" fill="currentColor" opacity=".1" />
        <path d="M0 96 C90 72 160 118 240 96 S350 70 400 88 V120 H0Z" fill="currentColor" opacity=".08" />
      </svg>
      <span className="pub4-kpi-ic"><Svg d={icon} className="h-9 w-9" /></span>
      <div className="min-w-0">
        <p className="pub4-kpi-l">{label}</p>
        <p className="pub4-kpi-v"><Count value={value} decimals={decimals} suffix={suffix} /></p>
        <p className="pub4-kpi-s">{sub}</p>
      </div>
    </div>
  );
}

// ---------------------------------------------------------------- states tiles
function StateTile4({ s, colours, label }: { s: StateLead; colours: Record<string, string>; label: string }) {
  const vs = s.last_years.join(", ");
  const pctChange = s.last_seats > 0 ? (100 * s.change) / s.last_seats : null;
  return (
    <li>
      <span className="pub-tile-n" title={label}>{label}</span>
      <span className="pub-tile-r"><b className="pub-states-v">{s.predicted_seats}<span>/{s.total_seats}</span></b><Badge colours={colours} party={s.party} /></span>
      <span className={`pub-chg ${s.change > 0 ? "up" : s.change < 0 ? "down" : "flat"}`}>
        {s.change !== 0 && <Svg d={s.change > 0 ? I.up : I.down} className="h-3.5 w-3.5" />}
        {s.last_seats} in {vs}{pctChange != null && s.change !== 0 ? ` (${s.change > 0 ? "+" : "−"}${Math.abs(pctChange).toFixed(0)}%)` : ""}
      </span>
    </li>
  );
}
function States4({ home }: { home: Home }) {
  const n = home.states.rows.length;
  return (
    <PCard title="States" sub={`Leading party, ${home.overview.forecast_year ?? ""} forecast seats`} className="pub-states-card"
      right={<Link href="/states" className="pub-more">See all →</Link>}>
      <ul className="pub-states">
        {home.states.rows.map((s) => <StateTile4 key={s.state} s={s} colours={home.party_colours} label={s.state} />)}
        {home.states.all && <StateTile4 s={home.states.all} colours={home.party_colours} label={`All ${n} states`} />}
      </ul>
    </PCard>
  );
}

// ---------------------------------------------------------------- accuracy, confidence, at risk
function Accuracy4({ home }: { home: Home }) {
  const tests = home.accuracy.tests;
  const t1 = tests[0];
  return (
    <PCard title="Model accuracy" sub={home.accuracy.model ? `${home.accuracy.model} · average ${home.accuracy.average_pct?.toFixed(1) ?? "–"}% over ${tests.length} back-tests` : "Back-tests on past assembly elections"} className="pub-acc-card">
      {t1 ? (
        <div className="pub4-acc">
          <div className="pub4-acc-top">
            <Ring pct={t1.seats_correct_pct} />
            <div className="min-w-0">
              <b>{t1.year} back-test</b>
              <p className="pub-sub">Correct: {Math.round((t1.seats_correct_pct * t1.seats) / 100).toLocaleString("en-IN")} / {t1.seats.toLocaleString("en-IN")} seats</p>
            </div>
          </div>
          <ul className="pub-accl">
            {tests.slice(0, 3).map((t, i) => (
              <li key={t.year} className={i === 0 ? "on" : ""}>
                <span>{t.year} assembly</span>
                <span className="pub-track sm"><span style={{ width: `${Math.min(100, t.seats_correct_pct)}%` }} /></span>
                <b>{t.seats_correct_pct.toFixed(1)}%</b>
              </li>
            ))}
          </ul>
        </div>
      ) : <Missing />}
    </PCard>
  );
}
function Confidence4({ home }: { home: Home }) {
  const b = home.accuracy.bands;
  const rows = home.accuracy.confidence;
  const total = home.accuracy.total || rows.reduce((a, c) => a + c.seats, 0);
  const range: Record<string, string> = b ? { Likely: `Lead over ${b.likely} pts`, Leaning: `Lead ${b.leaning}–${b.likely} pts`, "Toss-up": `Lead under ${b.leaning} pts` } : {};
  const cls: Record<string, string> = { Likely: "likely", Leaning: "lean", "Toss-up": "toss" };
  return (
    <PCard title="Forecast confidence" sub="How sure the model is, seat by seat" className="pub-conf-card">
      {rows.length ? (
        <ul className="pub4-conf">
          {rows.map((c) => (
            <li key={c.confidence}>
              <span className={`pub-conf ${cls[c.confidence]}`}>{c.confidence}</span>
              <b>{total ? `${Math.round((100 * c.seats) / total)}%` : "–"}</b>
              <span className="pub4-range">{range[c.confidence] ?? ""}</span>
              <span className={`pub4-cbar ${cls[c.confidence]}`} aria-hidden="true"><i style={{ width: total ? `${(100 * c.seats) / total}%` : 0 }} /></span>
            </li>
          ))}
        </ul>
      ) : <Missing />}
    </PCard>
  );
}
function AtRisk4({ home }: { home: Home }) {
  const rows = home.at_risk.rows.slice(0, 3);
  return (
    <PCard title="Sitting MLAs at risk" sub={`Predicted to lose in ${home.overview.forecast_year ?? ""}`} className="pub-risk-card"
      right={home.at_risk.total > 0 ? <Link href="/predictions?sitting=lose" className="pub-more">See all →</Link> : undefined}>
      {rows.length ? (
        <ul className="pub-list">
          {rows.map((r) => (
            <li key={`${r.state}-${r.seat_no}`}>
              <span className="pub-ini">{initials(title(r.name))}</span>
              <span className="min-w-0 flex-1">
                <b className="block break-words">{title(r.name)}</b>
                <span className="pub-sub block break-words">{r.party} · {r.seat_no}-{title(r.seat)}</span>
              </span>
              <span className="pub4-chance">{r.chance == null ? "–" : `${r.chance.toFixed(1)}%`}<span className="sr-only"> chance</span></span>
            </li>
          ))}
        </ul>
      ) : <Missing />}
    </PCard>
  );
}

export default function PublicHome() {
  const [state, setState] = useState("All");
  const { data: home, error } = usePublic<Home>(`/api/public/home?state=${encodeURIComponent(state)}`);
  if (error && !home) return <Missing>{error}</Missing>;
  if (!home) return <Loading />;
  const o = home.overview;
  const lastYears = o.change.last_years.join(", ");
  return (
    <div className="pub4-home">
      <div className="pub4-kpis">
        <Kpi4 tone="green" icon={I.seats} label="Total seats" value={o.total_seats} sub={`${o.states.length} states · ${o.forecast_year ?? ""} forecast`} />
        <Kpi4 tone="blue" icon={I.trophy} label="Toss-up seats" value={o.toss_ups} sub={o.total_seats ? `${Math.round((100 * o.toss_ups) / o.total_seats)}% of all seats` : ""} />
        <Kpi4 tone="purple" icon={I.sitting} label="Sitting MLAs predicted to win" value={o.sitting.pct} decimals={1} suffix="%" sub={`${o.sitting.predicted_to_win} of ${o.sitting.running} seats`} />
        <Kpi4 tone="orange" icon={I.change} label="Seats predicted to change party" value={o.change.pct} decimals={1} suffix="%" sub={`${o.change.seats} seats vs ${lastYears}`} />
      </div>
      <div className="pub4-r2">
        <SeatsChart home={home} state={state} setState={setState} />
        <States4 home={home} />
      </div>
      <div className="pub4-r3">
        <ShareDonut home={home} />
        <Accuracy4 home={home} />
        <Confidence4 home={home} />
        <Closest home={home} />
        <AtRisk4 home={home} />
      </div>
    </div>
  );
}
