"use client";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useMemo, useState } from "react";
import { Bar, BarChart, CartesianGrid, LabelList, Legend, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts";

import { timeAgo } from "@/lib/admin";
import { ApiError, apiGet, apiPost } from "@/lib/api";
import { bar3d } from "@/lib/fx";
import { callClass, callText, useLeader, type ActivityRow, type LeaderOverview, type MlaRow } from "@/lib/leader";
import { colourOf } from "../StateMap";
import LeaderMap from "./LeaderMap";
import { LI, Svg } from "./LeaderShell";

const NA = "Not available";
const signedN = (v: number | null | undefined) => (v == null ? NA : `${v > 0 ? "+" : v < 0 ? "−" : ""}${Math.abs(v)}`);
const ini = (n: string) => n.split(/\s+/).filter(Boolean).slice(0, 2).map((w) => w[0]).join("").toUpperCase();

export function useOverview(state: string) {
  const [got, setGot] = useState<{ state: string; data: LeaderOverview | null; error: string }>({ state: "", data: null, error: "" });
  useEffect(() => {
    if (!state) return;
    let live = true;
    apiGet<LeaderOverview>(`/api/leader/overview?state=${encodeURIComponent(state)}`).then(
      (d) => { if (live) setGot({ state, data: d, error: "" }); },
      (e) => { if (live) setGot({ state, data: null, error: e instanceof ApiError ? e.message : "Could not load the overview." }); });
    return () => { live = false; };
  }, [state]);
  return got.state === state ? got : { state, data: null, error: "" };
}

export function useMlas(state: string) {
  const [got, setGot] = useState<{ state: string; rows: MlaRow[] | null }>({ state: "", rows: null });
  const [n, setN] = useState(0);
  useEffect(() => {
    if (!state) return;
    let live = true;
    apiGet<{ rows: MlaRow[] }>(`/api/leader/mlas?state=${encodeURIComponent(state)}`).then((d) => { if (live) setGot({ state, rows: d.rows }); }, () => { if (live) setGot({ state, rows: [] }); });
    return () => { live = false; };
  }, [state, n]);
  const rows = got.state === state ? got.rows : null;
  async function toggleWatch(r: MlaRow) {
    try {
      await apiPost(`/api/leader/watchlist/${encodeURIComponent(r.person_id)}/${r.watched ? "remove" : "add"}`);
      setGot((g) => ({ ...g, rows: g.rows?.map((x) => (x.person_id === r.person_id ? { ...x, watched: !r.watched } : x)) ?? null }));
    } catch (e) { alert(e instanceof ApiError ? e.message : "Could not update the watchlist."); }
  }
  return { rows, toggleWatch, reload: () => setN((v) => v + 1) };
}

export function Card({ title, icon, right, className = "", dark, children }: { title: string; icon?: string; right?: React.ReactNode; className?: string; dark?: boolean; children: React.ReactNode }) {
  return (
    <section className={`ldr-card ${className}`} aria-label={title}>
      <header className={`ldr-card-h ${dark ? "dark" : ""}`}>
        {icon && <Svg d={icon} className="h-5 w-5 shrink-0" />}
        <h2>{title}</h2>
        {right && <div className="ml-auto flex items-center gap-2">{right}</div>}
      </header>
      <div className="ldr-card-b">{children}</div>
    </section>
  );
}

function Kpi({ tone, icon, label, value, sub, up }: { tone: string; icon: string; label: string; value: string; sub: string; up?: boolean | null }) {
  return (
    <div className={`ldr-kpi ${tone}`}>
      <span className="ldr-kpi-ic"><Svg d={icon} className="h-7 w-7" /></span>
      <div className="min-w-0">
        <p className="ldr-kpi-l">{label}</p>
        <p className="ldr-kpi-v">{value}</p>
        <p className="ldr-kpi-s">{up != null && <span aria-hidden="true" className={up ? "up" : "down"}>{up ? "↗ " : "↘ "}</span>}{sub}</p>
      </div>
      <svg className="ldr-kpi-art" viewBox="0 0 120 70" aria-hidden="true"><g fill="none" stroke="rgba(255,255,255,.22)" strokeWidth="2"><path d="M30 34 Q60 6 90 34" /><path d="M14 36 H106 M10 66 H110" />{[22, 38, 54, 70, 86, 102].map((x) => <path key={x} d={`M${x - 4} 40 V64`} />)}</g></svg>
    </div>
  );
}

function Gauge({ value, label, colour }: { value: number | null; label: string; colour: string }) {
  const v = Math.max(0, Math.min(100, value ?? 0));
  const r = 80, c = Math.PI * r;
  return (
    <svg viewBox="0 0 200 120" className="ldr-gauge" role="img" aria-label={`${label}: ${value == null ? NA : `${v.toFixed(1)}% of seats`}`}>
      <path d="M20 100 A80 80 0 0 1 180 100" fill="none" stroke="#f59e0b" strokeWidth="22" strokeLinecap="butt" opacity=".9" />
      <path d="M20 100 A80 80 0 0 1 180 100" fill="none" stroke={colour} strokeWidth="22" strokeDasharray={`${(v / 100) * c} ${c}`} />
      <text x="100" y="88" textAnchor="middle" className="ldr-gauge-v">{value == null ? "—" : `${v.toFixed(1)}%`}</text>
      <text x="100" y="110" textAnchor="middle" className="ldr-gauge-l">{label}</text>
    </svg>
  );
}

const Name2 = ({ x = 0, y = 0, payload }: { x?: number | string; y?: number | string; payload?: { value?: unknown } }) => {
  const all = String(payload?.value ?? "").split(" ").filter(Boolean);
  const words = all.length > 2 ? [all[0], all[all.length - 1]] : all;          // first and last name keep the ticks apart
  const a = words.slice(0, Math.ceil(words.length / 2)).join(" "), b = words.slice(Math.ceil(words.length / 2)).join(" ");
  return <text x={Number(x)} y={Number(y) + 12} textAnchor="middle" className="ldr-tick"><tspan x={Number(x)}>{a}</tspan>{b && <tspan x={Number(x)} dy={13}>{b}</tspan>}</text>;
};

export default function LeaderHome() {
  const router = useRouter();
  const { state } = useLeader();
  const { data: o, error } = useOverview(state);
  const { rows, toggleWatch } = useMlas(state);
  const [acts, setActs] = useState<ActivityRow[] | null>(null);
  const [pick, setPick] = useState({ state: "", party: "All" });
  const party = pick.state === state ? pick.party : "All";              // a new state starts with all parties
  const setParty = (v: string) => setPick({ state, party: v });
  useEffect(() => { apiGet<{ rows: ActivityRow[] }>("/api/leader/activity").then((d) => setActs(d.rows), () => setActs([])); }, []);

  const sorted = useMemo(() => (rows ? [...rows].sort((a, b) => (b.chance ?? -1) - (a.chance ?? -1)) : null), [rows]);
  const parties = useMemo(() => [...new Set((rows ?? []).map((r) => r.party).filter(Boolean) as string[])].sort(), [rows]);
  const top5 = (sorted ?? []).filter((r) => party === "All" || r.party === party).slice(0, 5)
    .map((r) => ({ name: r.name, chance: r.chance, share: r.last_vote_share, pid: r.person_id }));
  const vsYear = sorted?.find((r) => r.last_year)?.last_year;

  if (error) return <p className="ldr-muted p-8 text-center">{error}</p>;
  const colours = o?.party_colours ?? {};
  const fy = o?.forecast_year ?? "Next";
  const lead = o?.lead, second = o?.second;
  return (
    <div className="ldr-grid">
      <div className="ldr-kpis">
        <Kpi tone="blue" icon="M17 21v-2a4 4 0 00-4-4H5a4 4 0 00-4 4v2M9 11a4 4 0 100-8 4 4 0 000 8zM23 21v-2a4 4 0 00-3-3.9M16 3.1a4 4 0 010 7.8" label="Total seats" value={o ? String(o.total_seats) : "…"} sub={o ? `${state} assembly · majority ${o.majority}` : ""} />
        <Kpi tone="green" icon="M18 20V10M12 20V4M6 20v-6" label={`Leading party (${fy} forecast)`} value={lead ? `${lead.party} ${lead.seats}` : o ? NA : "…"}
          sub={lead ? `${lead.pct}% of seats · ${signedN(lead.change)} vs ${o?.vs_year ?? "last"}` : ""} up={lead?.change != null ? lead.change >= 0 : null} />
        <Kpi tone="purple" icon="M8 21h8M12 17v4M7 4h10v5a5 5 0 01-10 0zM17 5h3v2a3 3 0 01-3 3M7 5H4v2a3 3 0 003 3" label={`Second party (${fy} forecast)`} value={second ? `${second.party} ${second.seats}` : o ? NA : "…"}
          sub={second ? `${second.pct}% of seats · ${signedN(second.change)} vs ${o?.vs_year ?? "last"}` : ""} up={second?.change != null ? second.change >= 0 : null} />
        <Kpi tone="orange" icon="M23 6l-9.5 9.5-5-5L1 18M17 6h6v6" label={`Seat change vs ${o?.vs_year ?? "last election"}`} value={lead ? `${signedN(lead.change)} seats` : o ? NA : "…"}
          sub={lead ? `${lead.party}: ${lead.prev_seats ?? NA} → ${lead.seats}` : ""} up={lead?.change != null ? lead.change >= 0 : null} />
      </div>

      <Card title={`${state} – prediction map`} icon={LI.pin} className="ldr-c-map" right={<span className="ldr-chip">Election {fy}</span>}>
        <div className="ldr-map-wrap">
          <div className="ldr-map">{o ? <LeaderMap state={state} file={o.map.file} seats={o.map.seats} colours={colours} year={o.forecast_year} /> : <p className="ldr-muted">Loading…</p>}</div>
          <div className="ldr-map-side">
            <ul className="ldr-legend" aria-label="Predicted seats per party">
              {o?.parties.filter((p) => p.seats > 0).map((p) => (
                <li key={p.party}><i style={{ background: colourOf(colours, p.party) }} /><span><b>{p.party}</b><em>{o.total_seats ? ((100 * p.seats) / o.total_seats).toFixed(1) : "0"}% ({p.seats} seat{p.seats === 1 ? "" : "s"})</em></span></li>
              ))}
            </ul>
            {o && o.majority_margin != null && (
              <div className="ldr-margin">
                <p>Majority margin</p>
                <b>{signedN(o.majority_margin)} seats</b>
                <span>{lead?.party} {lead?.seats} vs majority mark {o.majority}</span>
              </div>
            )}
          </div>
        </div>
      </Card>

      <Card title="MLAs performance" icon="M18 20V10M12 20V4M6 20v-6" className="ldr-c-perf"
        right={<select className="ldr-select" aria-label="Party filter" value={party} onChange={(e) => setParty(e.target.value)}><option value="All">All parties</option>{parties.map((p) => <option key={p}>{p}</option>)}</select>}>
        <ul className="ldr-keys" aria-label="Legend"><li><i className="a" />{fy} win chance</li><li><i className="b" />{vsYear ?? "Last"} vote share</li></ul>
        <div className="ldr-chart">
          {sorted === null ? <p className="ldr-muted">Loading…</p> : !top5.length ? <p className="ldr-muted">No sitting MLAs for this filter.</p> : (
            <ResponsiveContainer width="100%" height="100%">
              <BarChart data={top5} margin={{ top: 30, right: 6, bottom: 4, left: -14 }} barGap={6} onClick={(e) => { const i = Number(e?.activeTooltipIndex ?? -1); if (i >= 0 && top5[i]) router.push(`/leader/mla/${encodeURIComponent(top5[i].pid)}`); }}>
                <CartesianGrid vertical={false} stroke="var(--l-grid)" />
                <XAxis dataKey="name" tick={<Name2 />} interval={0} height={34} tickLine={false} axisLine={false} />
                <YAxis domain={[0, 100]} ticks={[0, 20, 40, 60, 80, 100]} tickFormatter={(v) => `${v}%`} tick={{ fontSize: 11.5, fill: "var(--l-muted)" }} tickLine={false} axisLine={false} />
                <Tooltip cursor={{ fill: "var(--l-hover)" }} formatter={(v) => (v == null ? NA : `${Number(v).toFixed(1)}%`)} />
                <Bar dataKey="chance" name={`${fy} win chance`} fill="#1d4ed8" maxBarSize={34} shape={bar3d("#1d4ed8", { maxDepth: 7 })}>
                  <LabelList dataKey="chance" position="top" formatter={(v) => (v == null ? "" : `${Number(v).toFixed(1)}%`)} className="ldr-lbl" />
                </Bar>
                <Bar dataKey="share" name={`${vsYear ?? "Last"} vote share`} fill="#93c5fd" maxBarSize={34} shape={bar3d("#93c5fd", { maxDepth: 7 })}>
                  <LabelList dataKey="share" position="top" formatter={(v) => (v == null ? "" : `${Number(v).toFixed(1)}%`)} className="ldr-lbl sm" />
                </Bar>
                <Legend content={() => null} />
              </BarChart>
            </ResponsiveContainer>
          )}
        </div>
      </Card>

      <Card title="Recent activity" icon="M13 2L3 14h9l-1 8 10-12h-9z" className="ldr-c-act" dark right={<Link href="/leader/downloads" className="ldr-see">See all →</Link>}>
        <ol className="ldr-acts">
          {acts === null && <li className="ldr-muted">Loading…</li>}
          {acts && !acts.length && <li className="ldr-muted">No activity yet. Open an MLA report to start.</li>}
          {acts?.slice(0, 8).map((a, i) => (
            <li key={i} className={a.action.includes("download") ? "dl" : a.action.includes("view") ? "view" : a.action.includes("watch") ? "watch" : ""}>
              <b>{a.text}</b><span className="ldr-when">{timeAgo(a.at)}</span>
              {a.target && <span className="ldr-act-t">{a.target}</span>}
            </li>
          ))}
        </ol>
      </Card>

      <Card title="All MLAs overview" icon={LI.reports} className="ldr-c-table" dark right={<Link href="/leader/mlas" className="ldr-see">View all →</Link>}>
        <div className="ldr-tablewrap">
          <table className="ldr-table">
            <thead><tr><th>#</th><th>MLA name</th><th>Constituency</th><th>Party</th><th>{fy} win chance</th><th>Status</th><th><span className="sr-only">Watchlist</span></th></tr></thead>
            <tbody>
              {sorted === null && <tr><td colSpan={7} className="ldr-muted">Loading…</td></tr>}
              {sorted?.map((r, i) => (
                <tr key={r.person_id}>
                  <td className="tabular-nums">{i + 1}</td>
                  <td><Link href={`/leader/mla/${encodeURIComponent(r.person_id)}`} className="ldr-namecell"><span className="ldr-ini xs">{ini(r.name)}</span>{r.name}</Link></td>
                  <td className="whitespace-nowrap">{r.seat_no}-{r.seat}</td>
                  <td><span className="ldr-party" style={{ background: colourOf(colours, r.party) }}>{r.party ?? NA}</span></td>
                  <td><span className="ldr-bar"><span className="tabular-nums">{r.chance != null ? `${r.chance.toFixed(1)}%` : NA}</span><i><b style={{ width: `${r.chance ?? 0}%` }} /></i></span></td>
                  <td><span className={`ldr-st ${callClass(r)}`}>{callText(r)}</span></td>
                  <td><button type="button" className={`ldr-star ${r.watched ? "on" : ""}`} aria-pressed={!!r.watched} aria-label={`${r.watched ? "Remove" : "Add"} ${r.name} ${r.watched ? "from" : "to"} watchlist`} onClick={() => toggleWatch(r)}><Svg d={LI.star} className="h-4 w-4" /></button></td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </Card>

      <Card title="Key insights" icon="M9 18h6M10 22h4M12 2a7 7 0 00-4 12.7V17h8v-2.3A7 7 0 0012 2z" className="ldr-c-ins" dark>
        <ul className="ldr-ins">
          {!o && <li className="ldr-muted">Loading…</li>}
          {o?.insights.map((x) => (
            <li key={x.kind} className={x.kind}>
              <span className="ldr-ins-ic"><Svg d={x.kind === "lead" ? "M18 20V10M12 20V4M6 20v-6" : x.kind === "closest" ? "M12 3v18M5 7h14M5 7l-3 7h6zM19 7l-3 7h6z" : "M23 6l-9.5 9.5-5-5L1 18M17 6h6v6"} className="h-5 w-5" /></span>
              <p>{x.text}</p>
            </li>
          ))}
        </ul>
      </Card>

      <Card title={`${state} summary`} icon={LI.star} className="ldr-c-sum" dark>
        <div className="ldr-sum">
          <Gauge value={lead?.pct ?? null} label={lead ? lead.party : "Leading party"} colour={lead ? colourOf(colours, lead.party) : "#1d4ed8"} />
          <ul>
            <li><i style={{ background: lead ? colourOf(colours, lead.party) : "#1d4ed8" }} />{lead?.party ?? "Leading party"}<b>{lead?.pct != null ? `${lead.pct}%` : NA}</b></li>
            <li><i style={{ background: "#f59e0b" }} />All others<b>{lead?.pct != null ? `${(100 - lead.pct).toFixed(1)}%` : NA}</b></li>
          </ul>
          <p className="ldr-muted text-[11.5px]">Share of {o?.total_seats ?? "the"} seats in the {fy} forecast</p>
        </div>
      </Card>
    </div>
  );
}
