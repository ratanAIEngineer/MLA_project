"use client";
import Link from "next/link";
import { useEffect, useRef, useState, type ReactNode } from "react";
import { Bar, BarChart, CartesianGrid, LabelList, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts";

import { downloadCsv } from "@/lib/admin";
import { FlatDonut, flatBar, useTilt } from "@/lib/fx";
import { C } from "@/lib/theme";
import type { DashData, Sync, Tab } from "@/lib/dash";
import { initials, NA, num, pct, signed, title } from "@/lib/format";
import { AI, Icon } from "./admin/AdminShell";
import { Card, CardHead, Headline } from "./admin/Overview";
import StateMap, { colourOf } from "./StateMap";
import { HallIcon } from "./ui";

/** One MLA's dashboard: white top bar with nav pills, light cards (dark theme from the menu). Data: GET /api/me/dashboard. */
const NAV: { tab: Tab; label: string; icon: string }[] = [
  { tab: "overview", label: "Dashboard", icon: AI.overview },
  { tab: "map", label: "Constituency Map", icon: AI.map },
  { tab: "forecast", label: "Seat Forecast", icon: AI.target },
  { tab: "history", label: "History & Profile", icon: AI.history },
];
const seatLabel = (no?: number | null, name?: string | null) => (no == null ? NA : `${no}-${name ? title(name) : ""}`);
const yearTag = (y: number, type: string) => `${y}${type === "Bye-election" ? " bye" : ""}`;
const pts = (v: number) => `${Math.abs(v).toFixed(1)} pts`;
const Empty = ({ children }: { children: ReactNode }) => <p className="adm-muted grid flex-1 place-items-center text-center text-[13px]">{children}</p>;
const YouBar = flatBar(C.primary);
const RivalBar = flatBar(C.bar2022);
const TurnBar = flatBar(C.primary);
const RIVAL = C.bar2022;
const LostBar = flatBar(C.danger);
const OWN = C.primary;

/** Thin bar for a share 0-100. */
const SBar = ({ v }: { v: number | null | undefined }) => (v == null ? null : <span className="mla-sbar" aria-hidden="true"><i style={{ width: `${Math.min(100, v)}%` }} /></span>);
/** One dot per contest, oldest first: green won, red lost. */
const Dots = ({ h }: { h: DashData["history"] }) => (
  <span className="mla-dots" aria-hidden="true">{h.map((x, i) => <i key={i} className={x.won ? "won" : "lost"} title={`${yearTag(x.year, x.type)}: ${x.won ? "won" : "lost"}`} />)}</span>
);
/** Small ring for a share 0-100. */
function TinyRing({ v }: { v: number | null | undefined }) {
  if (v == null) return null;
  const r = 15, c = 2 * Math.PI * r;
  return (
    <svg viewBox="0 0 40 40" className="mla-tring" aria-hidden="true">
      <circle cx="20" cy="20" r={r} className="bg" />
      <circle cx="20" cy="20" r={r} className="fg" strokeDasharray={`${(c * Math.min(100, v)) / 100} ${c}`} transform="rotate(-90 20 20)" />
    </svg>
  );
}
/** X-axis label on two lines: "Competitor A" over "(BJP)". */
function TwoLineTick({ x: xs = 0, y: ys = 0, payload }: { x?: number | string; y?: number | string; payload?: { value?: unknown } }) {
  const x = Number(xs), y = Number(ys);
  const v = String(payload?.value ?? "");
  const m = /^(.*?)\s*(\(.*\))$/.exec(v);
  const [a, b] = m ? [m[1], m[2]] : [v, ""];
  return (
    <text x={x} y={y + 12} textAnchor="middle" fill="var(--adm-muted)" fontSize={11.5} fontWeight={600}>
      <tspan x={x}>{a}</tspan>{b && <tspan x={x} dy={14}>{b}</tspan>}
    </text>
  );
}
type ShapeArgs = { x?: number; y?: number; width?: number; height?: number; payload?: { colour?: string } };
/** A 3D bar in the row's own party colour. */
const PartyBar = (props: ShapeArgs) => {
  const c = props.payload?.colour ?? OWN;
  return flatBar(c)(props);
};

export default function MlaDashboard({ data, sync, onLogout, onClose, banner, initialTab = "overview", onTabChange }: {
  data: DashData; sync?: Sync; onLogout?: () => void; onClose?: () => void;
  /** shown above the top bar (admin "Viewing as" banner) */ banner?: ReactNode;
  initialTab?: Tab; onTabChange?: (t: Tab) => void;
}) {
  const { profile: p, kpi: k, meta } = data;
  const colours = meta.party_colours;
  const [tab, setTabState] = useState<Tab>(initialTab);
  const setTab = (t: Tab) => { setTabState(t); onTabChange?.(t); };
  useTilt(".mla .adm-card");
  const roleWord = p.role === "mp" ? "MP" : "MLA";
  const fy = meta.forecast_year ? String(meta.forecast_year) : "Next election";
  const f = k.forecast;
  const seatText = p.seat ? seatLabel(p.seat.no, p.seat.name) : NA;
  const noForecast = "Not available: the model has no forecast for this seat.";

  const contests = data.history.filter((h) => h.vote_share != null);
  const last = data.history.at(-1);
  const turnout = data.turnout.filter((t) => t.turnout != null).map((t) => ({ name: yearTag(t.year, t.type), value: t.turnout as number, party: t.winner_party ?? null }));
  const lastTurnout = turnout.at(-1);
  const partyRows = data.seat_parties.rows;
  const raceRows = partyRows.filter((r) => r.forecast_chance != null);
  const partyColour = (r: (typeof partyRows)[number]) => (r.own ? "var(--adm-primary)" : colourOf(colours, r.label === "Others" ? null : r.party));
  const [scope, setScope] = useState<"all" | "general" | "bye">("all");
  const [raceHover, setRaceHover] = useState<number | null>(null);

  // "Your vote share": green hero card with a dark strip (votes, result, contests)
  const voteCard = (
    <Card label="Your vote share" className="mla-a mla3-hero">
      <HeroArt />
      <div className="mla3-hero-in">
        <h2 className="mla3-hero-t"><Icon d={AI.activity} className="h-6 w-6" />Your vote share</h2>
        <p className="mla3-hero-s">{last ? `${last.year} - ${last.seat_no} ${title(last.seat)}` : seatText}</p>
        <p className="mla3-hero-v">{pct(k.last_vote_share)}</p>
        <p className="mla3-hero-c">
          {k.change != null && k.prev_year
            ? <><span aria-hidden="true">{k.change >= 0 ? "↑" : "↓"}</span> {k.change >= 0 ? "+" : "−"}{Math.abs(k.change).toFixed(1)} pts vs {k.prev_year}</>
            : "No earlier contest to compare"}
        </p>
      </div>
      <dl className="mla3-strip">
        <div><dt>Votes</dt><dd>{num(last?.votes)}</dd></div>
        <div><dt>Result</dt><dd className={last ? (last.won ? "won" : "lost") : ""}>{last ? `${last.won ? "Won" : "Lost"}${last.margin != null ? ` by ${num(Math.abs(last.margin))}` : ""}` : NA}</dd></div>
        <div><dt>Contests</dt><dd>{p.times_contested}</dd></div>
      </dl>
    </Card>
  );

  // "Your result vs strongest rival": paired bars per election (rival = party only)
  const rivalRows = contests.filter((h) => scope === "all" || (scope === "bye" ? h.type === "Bye-election" : h.type !== "Bye-election"))
    .map((h) => ({ name: yearTag(h.year, h.type), you: h.vote_share, rival: h.rival_share ?? null, rivalLabel: h.rival_party ? `Competitor A (${h.rival_party})` : "Strongest rival", won: h.won }));
  const rivalCard = (
    <Card label="Your result vs strongest rival" className="mla-b">
      <CardHead t="Your result vs strongest rival" sub="Vote share in each of your contests"
        right={
          <div className="mla-chips" role="group" aria-label="Elections">
            {([["all", "All"], ["general", "General"], ["bye", "By-elections"]] as const).map(([v, l]) => (
              <button key={v} type="button" className={scope === v ? "on" : ""} aria-pressed={scope === v} onClick={() => setScope(v)}>{l}</button>
            ))}
          </div>
        } />
      <ul className="mb-1 flex flex-wrap gap-x-4 gap-y-1 text-[12px]" aria-label="Legend">
        <li className="flex items-center gap-1.5"><span className="h-2.5 w-3.5 rounded-[2px]" style={{ background: C.primary }} />You</li>
        <li className="flex items-center gap-1.5"><span className="h-2.5 w-3.5 rounded-[2px]" style={{ background: RIVAL }} />Strongest rival (party)</li>
      </ul>
      {rivalRows.length ? (
        <div className="adm-chart" role="img" aria-label={rivalRows.map((r) => `${r.name}: you ${r.you?.toFixed(1)}%, ${r.rivalLabel} ${r.rival?.toFixed(1) ?? "not available"}%`).join("; ")}>
          <ResponsiveContainer width="100%" height="100%">
            <BarChart data={rivalRows} margin={{ top: 28, right: 4, left: -14, bottom: 0 }} barCategoryGap="30%" barGap={8}>
              <CartesianGrid vertical={false} stroke="var(--adm-grid)" />
              <XAxis dataKey="name" tickLine={false} axisLine={false} tick={{ fill: "var(--adm-muted)", fontSize: 12, fontWeight: 600 }} interval={0} />
              <YAxis tickLine={false} axisLine={false} tick={{ fill: "var(--adm-muted)", fontSize: 11 }} domain={[0, 100]} unit="%" />
              <Tooltip cursor={{ fill: "var(--adm-hover)" }} content={({ active, payload }) => {
                if (!active || !payload?.length) return null;
                const d = payload[0].payload as (typeof rivalRows)[number];
                return <div className="adm-tip"><b>{d.name} · {d.won ? "won" : "lost"}</b><div>You: {d.you?.toFixed(1)}%</div><div>{d.rivalLabel}: {d.rival == null ? NA : `${d.rival.toFixed(1)}%`}</div></div>;
              }} />
              <Bar dataKey="you" fill={C.primary} shape={YouBar} maxBarSize={44} isAnimationActive={false}>
                <LabelList dataKey="you" position="top" offset={12} fill="var(--adm-ink)" fontSize={12} fontWeight={700} formatter={(v) => `${Number(v).toFixed(1)}%`} />
              </Bar>
              <Bar dataKey="rival" fill={RIVAL} shape={RivalBar} maxBarSize={44} isAnimationActive={false}>
                {rivalRows.length <= 4 && <LabelList dataKey="rival" position="top" offset={12} fill="var(--adm-muted)" fontSize={11.5} fontWeight={600} formatter={(v) => (v == null ? "" : `${Number(v).toFixed(1)}%`)} />}
              </Bar>
            </BarChart>
          </ResponsiveContainer>
        </div>
      ) : <Empty>No {scope === "bye" ? "by-elections" : "general elections"} in your record.</Empty>}
    </Card>
  );

  // two ring cards: elections won (win rate), registered voters (turnout)
  const ringCards = (
    <div className="mla-c">
      <Card label="Elections won" className="mla-ringcard">
        <span className="mla3-ic green"><Icon d={AI.trophy} className="h-7 w-7" /></span>
        <div className="min-w-0 flex-1">
          <p className="mla3-kl">Elections won</p>
          <p className="mla-kv">{p.terms_won} / {p.times_contested}</p>
          <p className="mla3-ks">{p.first_won ? `First won in ${p.first_won}` : "Not won yet"}</p>
        </div>
        <GradRing value={p.win_rate} caption="Win rate" from={C.primary} to={C.primary} id="ring-win" />
      </Card>
      <Card label="Registered voters" className="mla-ringcard">
        <span className="mla3-ic blue"><Icon d={AI.accounts} className="h-7 w-7" /></span>
        <div className="min-w-0 flex-1">
          <p className="mla3-kl">Registered voters{k.last_year ? ` (${k.last_year})` : ""}</p>
          <p className="mla-kv">{num(k.electors)}</p>
          <p className="mla3-ks">{k.votes_cast != null ? `${num(k.votes_cast)} votes cast` : NA}</p>
        </div>
        <GradRing value={k.turnout} caption="Turnout" from={C.secondary} to={C.secondary} id="ring-turnout" />
      </Card>
    </div>
  );

  // "Your contests": newest first, change pill vs the contest before
  const contestRows = data.history.map((h, i) => {
    const prev = data.history[i - 1];
    const change = h.vote_share != null && prev?.vote_share != null ? h.vote_share - prev.vote_share : null;
    return { ...h, change };
  }).reverse();
  const contestsCard = (
    <Card label="Your contests" className="mla-d">
      <CardHead t="Your contests" sub="Newest first · vote share" right={<button type="button" className="adm-link shrink-0 text-[13px] font-semibold" onClick={() => setTab("history")}>View all →</button>} />
      <ul className="adm-scroll -mr-2 min-h-0 shrink overflow-auto pr-2">
        {contestRows.slice(0, 3).map((h, i) => (
          <li key={i} className="mla-row">
            <span className="mla-rowic"><Icon d={h.won ? AI.trophy : AI.seat} className="h-[18px] w-[18px]" /></span>
            <span className="min-w-0 flex-1">
              <span className="block truncate text-[13px] font-semibold">{h.year} {h.type === "Bye-election" ? "bye-election" : "Assembly"}</span>
              <span className="adm-muted block truncate text-[11.5px]">{seatLabel(h.seat_no, h.seat)} · {h.party ?? NA} · {h.won ? "Won" : `Lost (${h.position ?? "?"})`}</span>
            </span>
            <span className="shrink-0 text-right text-[12.5px] tabular-nums">
              <b className="block text-[15px]">{pct(h.vote_share)}</b>
              <span className="adm-muted block text-[11px]">Vote share</span>
            </span>
            <span className={`mla-pill ${h.won ? "up" : "down"}`}>{h.won ? "Won" : "Lost"}</span>
          </li>
        ))}
      </ul>
      {partyRows.length > 0 && (
        <div className="mla-seat">
          <p className="mla-seat-h">Vote share in your seat{data.seat_parties.year ? `, ${data.seat_parties.year}` : ""}</p>
          <ul className="mla-mini">
            {partyRows.slice(0, 6).map((r) => (
              <li key={r.label} className={r.own ? "own" : ""}>
                <span>{r.own ? `${r.label} (You)` : r.label}</span>
                <span className="mla-tube"><span style={{ width: `${Math.min(100, r.vote_share ?? 0)}%`, background: partyColour(r) }} /></span>
                <b>{r.vote_share == null ? NA : `${r.vote_share.toFixed(1)}%`}</b>
              </li>
            ))}
          </ul>
        </div>
      )}
    </Card>
  );

  // "Turnout overview": the seat's turnout in each election
  const turnoutCard = (
    <Card label="Turnout overview" className="mla-e">
      <CardHead t="Turnout overview" sub={`${seatText}, each election`} />
      {turnout.length ? (
        <div className="adm-chart" role="img" aria-label={turnout.map((t) => `${t.name}: ${t.value.toFixed(1)}%`).join("; ")}>
          <ResponsiveContainer width="100%" height="100%">
            <BarChart data={turnout} margin={{ top: 28, right: 4, left: -14, bottom: 0 }} barCategoryGap="34%">
              <CartesianGrid vertical={false} stroke="var(--adm-grid)" />
              <XAxis dataKey="name" tickLine={false} axisLine={false} tick={{ fill: "var(--adm-muted)", fontSize: 12 }} interval={0} />
              <YAxis tickLine={false} axisLine={false} tick={{ fill: "var(--adm-muted)", fontSize: 11 }} domain={[0, 100]} unit="%" />
              <Tooltip cursor={{ fill: "var(--adm-hover)" }} content={({ active, payload }) => active && payload?.length
                ? <div className="adm-tip"><b>{payload[0].payload.name}</b><div>Turnout: {Number(payload[0].value).toFixed(1)}%</div><div>Won by {payload[0].payload.party ?? NA}</div></div> : null} />
              <Bar dataKey="value" fill={C.primary} shape={TurnBar} maxBarSize={48} isAnimationActive={false}>
                <LabelList dataKey="value" position="top" offset={12} fill="var(--adm-ink)" fontSize={12} fontWeight={700} formatter={(v) => `${Number(v).toFixed(1)}%`} />
              </Bar>
            </BarChart>
          </ResponsiveContainer>
        </div>
      ) : <Empty>Turnout not available.</Empty>}
      <dl className="mla3-tfoot">
        <div><Icon d={AI.accounts} className="h-6 w-6" /><span><dt>Latest turnout</dt><dd>{lastTurnout ? `${lastTurnout.value.toFixed(1)}%` : NA}</dd></span></div>
        <div><span><dt>Registered voters</dt><dd>{num(k.electors)}</dd></span></div>
        <div><span><dt>Votes cast</dt><dd>{num(k.votes_cast)}</dd></span></div>
      </dl>
    </Card>
  );

  // the blue "Win probability" card
  function downloadReport() {
    const rows: (string | number | null)[][] = [
      ["Name", p.name], ["Role", roleWord], ["State", p.state], ["Seat", seatText], ["Party", p.party],
      ["Elections won", `${p.terms_won} of ${p.times_contested}`], ["Win rate %", p.win_rate],
      [`${fy} chance to win %`, f?.chance ?? NA], [`${fy} forecast`, f?.call ?? NA], ["Rank", f ? `${f.rank} of ${f.contenders}` : NA],
      ["Confidence", f?.confidence ?? NA], [],
      ["Year", "Election", "Seat", "Party", "Vote share %", "Result", "Strongest rival party", "Rival vote share %"],
      ...data.history.map((h) => [h.year, h.type, seatLabel(h.seat_no, h.seat), h.party, h.vote_share, h.won ? "Won" : "Lost", h.rival_party ?? "", h.rival_share ?? ""]),
    ];
    downloadCsv(`my_report_${fy}.csv`, ["Item", "Value"], rows);
  }
  const winCard = (
    <Card label="Win probability" className="mla-f mla-win mla3-win">
      <AssemblyArt />
      <div className="flex items-start justify-between gap-3">
        <h2 className="mla3-win-t"><Icon d={AI.trophy} className="h-6 w-6" />Win probability</h2>
        <span className="mla-chip-light"><Icon d={AI.activity} className="h-3.5 w-3.5" />{fy} forecast</span>
      </div>
      <p className="mla-win-note">
        {f ? (f.ahead ? `Ahead of the next contender by ${pts(f.lead)}` : `Behind the leading contender by ${pts(f.lead)}`)
          : "Not available: the model has no forecast for this person in this seat"}
      </p>
      <WinGauge value={f?.chance ?? null} words={f ? `${f.call} · ${f.confidence} confidence` : "Forecast not available"} />
      <div className="mla-win-btns">
        <button type="button" className="mla-wbtn solid" onClick={() => setTab("forecast")}><Icon d={AI.target} className="h-4 w-4" />View full model</button>
        <button type="button" className="mla-wbtn" onClick={downloadReport}><Icon d="M12 3v12M7 10l5 5 5-5M5 21h14" className="h-4 w-4" />Download report</button>
      </div>
    </Card>
  );

  const ownShare = partyRows.find((r) => r.own)?.vote_share;
  const solid = (r: (typeof partyRows)[number]) => (r.own ? OWN : colourOf(colours, r.label === "Others" ? null : r.party));
  const partyData = partyRows.map((r) => ({ name: r.own ? `${r.label} (you)` : r.label, value: r.vote_share ?? 0, colour: solid(r) }));
  const raceData = [...raceRows].sort((a, b) => (b.forecast_chance ?? 0) - (a.forecast_chance ?? 0))
    .map((r) => ({ name: r.own ? `${r.label} (you)` : r.label, value: r.forecast_chance ?? 0, colour: solid(r), own: r.own }));
  const rh = raceHover == null ? null : raceData[raceHover];
  const partyCard = (
    <Card label="Party comparison">
      <CardHead t="Party comparison" sub={`Vote share in ${seatText}${data.seat_parties.year ? `, ${data.seat_parties.year}` : ""}`} right={partyRows.length ? <Headline value={ownShare != null ? `${ownShare.toFixed(1)}%` : "–"} caption="your vote share" /> : undefined} />
      {partyRows.length ? (
        <div className="adm-chart mla-fill" role="img" aria-label={partyData.map((d) => `${d.name}: ${d.value.toFixed(1)}%`).join("; ")}>
          <ResponsiveContainer width="100%" height="100%">
            <BarChart data={partyData} margin={{ top: 28, right: 4, left: -14, bottom: 0 }} barCategoryGap="30%">
              <CartesianGrid vertical={false} stroke="var(--adm-grid)" />
              <XAxis dataKey="name" tickLine={false} axisLine={false} interval={0} height={40} tick={TwoLineTick} />
              <YAxis tickLine={false} axisLine={false} tick={{ fill: "var(--adm-muted)", fontSize: 11 }} domain={[0, 100]} unit="%" />
              <Tooltip cursor={{ fill: "var(--adm-hover)" }} content={({ active, payload }) => active && payload?.length
                ? <div className="adm-tip"><b>{payload[0].payload.name}</b><div>Vote share: {Number(payload[0].value).toFixed(1)}%</div></div> : null} />
              <Bar dataKey="value" shape={PartyBar} maxBarSize={56} isAnimationActive={false}>
                <LabelList dataKey="value" position="top" offset={12} fill="var(--adm-ink)" fontSize={12} fontWeight={700} formatter={(v) => `${Number(v).toFixed(1)}%`} />
              </Bar>
            </BarChart>
          </ResponsiveContainer>
        </div>
      ) : <Empty>Not available for this seat.</Empty>}
    </Card>
  );

  const raceCard = (
    <Card label={`${fy} race in your seat`}>
      <CardHead t={`${fy} race in your seat`} sub="Chance to win, by party" right={raceRows.length ? <Headline value={f ? `${f.chance.toFixed(1)}%` : "–"} caption="your chance to win" /> : undefined} />
      {raceRows.length ? (
        <div className="mla-race3d">
          <div className="mla-donut" role="img" aria-label={raceData.map((d) => `${d.name}: ${d.value.toFixed(1)}% chance`).join("; ")}>
            <FlatDonut data={raceData} hover={raceHover} setHover={setRaceHover} />
            <div className="mla-donut-c" aria-live="polite">
              {rh ? <><span>{rh.name}</span><b>{rh.value.toFixed(1)}%</b></> : <><b>{f ? `${f.chance.toFixed(1)}%` : "–"}</b><span>your chance</span></>}
            </div>
          </div>
          <ul className="mla-legend">
            {raceData.map((d, i) => (
              <li key={d.name} className={`${d.own ? "own" : ""} ${raceHover === i ? "on" : ""}`} onMouseEnter={() => setRaceHover(i)} onMouseLeave={() => setRaceHover(null)}>
                <span className="dot" style={{ background: d.colour }} />
                <span className="truncate">{d.name}</span>
                <span className="mla-tube"><span style={{ width: `${Math.min(100, d.value)}%`, background: d.colour }} /></span>
                <b>{d.value.toFixed(1)}%</b>
              </li>
            ))}
          </ul>
        </div>
      ) : <Empty>{noForecast}</Empty>}
    </Card>
  );

  const seatYears = (
    <div className="adm-scroll min-h-0 flex-1 overflow-auto">
      <table className="adm-table">
        <thead><tr><th>Year</th><th>Election</th><th>Winning party</th><th className="text-right">Turnout</th></tr></thead>
        <tbody>{data.turnout.length ? data.turnout.map((t, i) => (
          <tr key={i}><td>{t.year}</td><td>{t.type}</td><td>{t.winner_party ?? NA}</td><td className="text-right tabular-nums">{pct(t.turnout, 2)}</td></tr>
        )) : <tr><td colSpan={4}>{NA}</td></tr>}</tbody>
      </table>
    </div>
  );
  const two = "grid min-h-0 flex-1 gap-[var(--adm-gap)] lg:grid-cols-2";

  const mapView = (
    <div className={two}>
      <Card label="Constituency map" className="min-h-[420px]">
        <CardHead t={data.state_map ? `${p.state} constituency map` : "Your seat over the years"} sub={data.state_map ? `Each seat coloured by the party that won it in ${data.state_map.year}` : seatText} />
        {data.state_map
          ? <StateMap state={p.state} file={data.state_map.file} year={data.state_map.year} seats={data.state_map.seats} colours={colours}
              fallback={<><p className="adm-muted mb-1 text-[12.5px]">Map not available for this state</p>{seatYears}</>} />
          : seatYears}
      </Card>
      <Card label="Your seat over the years">
        <CardHead t="Your seat over the years" sub={`${seatText}${p.seat?.type ? ` (${p.seat.type})` : ""} · ${p.seat?.district ? title(p.seat.district) : "District not available"}`} />
        <div className="shrink-0">{seatYears}</div>
        {data.turnout.length > 0 && (
          <>
            <p className="mla-sec">Who won, election by election</p>
            <ol className="mla-ribbon">
              {data.turnout.map((t, i) => {
                const c = colourOf(colours, t.winner_party ?? null);
                return (
                  <li key={i}>
                    <span className="mla-block" style={{ background: c }}>{t.winner_party ?? NA}</span>
                    <span className="adm-muted text-[11.5px]">{yearTag(t.year, t.type)}</span>
                  </li>
                );
              })}
            </ol>
          </>
        )}
        {turnout.length > 0 && (
          <>
            <p className="mla-sec">Turnout, each election</p>
            <div className="adm-chart mla-chart-sm" role="img" aria-label={turnout.map((t) => `${t.name}: ${t.value.toFixed(1)}%`).join("; ")}>
              <ResponsiveContainer width="100%" height="100%">
                <BarChart data={turnout} margin={{ top: 26, right: 4, left: -14, bottom: 0 }} barCategoryGap="38%">
                  <CartesianGrid vertical={false} stroke="var(--adm-grid)" />
                  <XAxis dataKey="name" tickLine={false} axisLine={false} tick={{ fill: "var(--adm-muted)", fontSize: 12 }} interval={0} />
                  <YAxis tickLine={false} axisLine={false} tick={{ fill: "var(--adm-muted)", fontSize: 11 }} domain={[0, 100]} unit="%" />
                  <Bar dataKey="value" fill={C.primary} shape={TurnBar} maxBarSize={48} isAnimationActive={false}>
                    <LabelList dataKey="value" position="top" offset={12} fill="var(--adm-ink)" fontSize={12} fontWeight={700} formatter={(v) => `${Number(v).toFixed(1)}%`} />
                  </Bar>
                </BarChart>
              </ResponsiveContainer>
            </div>
          </>
        )}
      </Card>
    </div>
  );

  const maxFactor = Math.max(0.001, ...data.factors.map((x) => x.size));
  const upF = data.factors.filter((x) => x.effect === "positive"), downF = data.factors.filter((x) => x.effect !== "positive");
  const upW = upF.reduce((a, x) => a + x.size, 0), downW = downF.reduce((a, x) => a + x.size, 0);
  const forecastView = (
    <div className={two}>
      <div className="grid min-h-0 gap-[var(--adm-gap)]">{raceCard}{partyCard}</div>
      <Card label={`What drives your ${fy} forecast`}>
        <CardHead t={`What drives your ${fy} forecast`} sub="Strength of each factor's effect" />
        {data.factors.length ? (
          <>
            <div className="mla-fsum">
              <p><b className="up">{upF.length}</b> {upF.length === 1 ? "factor pushes" : "factors push"} your chance up · <b className="down">{downF.length}</b> {downF.length === 1 ? "pushes" : "push"} it down</p>
              <span className="mla-fsplit" role="img" aria-label={`Combined strength: up ${upW.toFixed(2)}, down ${downW.toFixed(2)}`}>
                {upW > 0 && <i className="up" style={{ flexGrow: upW }}>{Math.round((100 * upW) / (upW + downW))}% up</i>}
                {downW > 0 && <i className="down" style={{ flexGrow: downW }}>{Math.round((100 * downW) / (upW + downW))}% down</i>}
              </span>
            </div>
            <div className="mla-divh" aria-hidden="true"><span>Lowers the chance</span><span>Raises the chance</span></div>
            <ul className="adm-scroll mla-div">
              {data.factors.map((x) => {
                const up = x.effect === "positive";
                const w = `${(x.size / maxFactor) * 100}%`;
                return (
                  <li key={x.factor}>
                    <div className="min-w-0">
                      <div className="truncate text-[13.5px] font-semibold" title={x.explanation ?? x.factor}>{x.explanation ?? x.factor}</div>
                      <div className="adm-muted truncate text-[12px]">{x.factor}</div>
                    </div>
                    <div className="mla-divbar" role="img" aria-label={`${up ? "Raises" : "Lowers"} the chance, strength ${Math.round((x.size / maxFactor) * 100)} of 100`}>
                      <span className="l">{!up && <i style={{ width: w }} />}</span>
                      <span className="r">{up && <i style={{ width: w }} />}</span>
                    </div>
                  </li>
                );
              })}
            </ul>
          </>
        ) : <Empty>{noForecast}</Empty>}
        <p className="adm-muted mt-3 border-t border-[var(--adm-line)] pt-2.5 text-[12.5px]">
          Model tested: {meta.accuracy_state != null ? `${meta.accuracy_state.toFixed(1)}% of ${p.state} seats correct${meta.test_year ? ` in ${meta.test_year}` : ""}` : NA}
          {meta.accuracy_overall != null && meta.states_count > 1 ? ` (${meta.accuracy_overall.toFixed(1)}% across ${meta.states_count} states)` : ""}
          {meta.confidence_bands ? ` · Toss-up up to ${meta.confidence_bands.leaning} pts lead, Leaning up to ${meta.confidence_bands.likely}, Likely above.` : ""}
        </p>
      </Card>
    </div>
  );

  const votesRows = data.history.filter((h) => h.votes != null).map((h) => ({ name: yearTag(h.year, h.type), value: h.votes as number, won: h.won }));
  const historyView = (
    <div className={two}>
      <Card label="Your election history">
        <CardHead t="Your election history" sub={`${data.history.length} contests`} />
        <div className="adm-scroll min-h-0 shrink-0 overflow-auto">
          <table className="adm-table">
            <thead><tr><th>Year</th><th>Seat</th><th>Party</th><th className="text-right">Votes</th><th className="text-right">Vote %</th><th className="text-right">Result · margin</th></tr></thead>
            <tbody>{[...data.history].reverse().map((h, i) => (
              <tr key={i}>
                <td>{h.year}{h.type === "Bye-election" ? <span className="adm-muted"> bye</span> : ""}</td>
                <td>{seatLabel(h.seat_no, h.seat)}</td>
                <td>{h.party ?? NA}</td>
                <td className="text-right tabular-nums">{num(h.votes)}</td>
                <td className="text-right tabular-nums">{h.vote_share == null ? NA : h.vote_share.toFixed(2)}</td>
                <td className="text-right tabular-nums" style={{ color: h.won ? "var(--adm-hold)" : "var(--adm-change)" }}>
                  {h.won ? "Won" : `Lost (${h.position ?? "?"})`} {h.margin == null ? "" : signed(h.margin)}
                </td>
              </tr>
            ))}</tbody>
          </table>
        </div>
        {contests.length > 0 && (
          <>
            <p className="mla-sec">Vote share in each contest</p>
            <ul className="mb-1 flex flex-wrap gap-x-4 gap-y-1 text-[12px]" aria-label="Legend">
              <li className="flex items-center gap-1.5"><span className="h-2.5 w-3.5 rounded-[2px] bg-[var(--c-primary)]" />Won</li>
              <li className="flex items-center gap-1.5"><span className="h-2.5 w-3.5 rounded-[2px] bg-[var(--c-danger)]" />Lost</li>
            </ul>
            <div className="adm-chart mla-chart-sm" role="img" aria-label={contests.map((h) => `${yearTag(h.year, h.type)}: ${h.vote_share?.toFixed(1)}%, ${h.won ? "won" : "lost"}`).join("; ")}>
              <ResponsiveContainer width="100%" height="100%">
                <BarChart data={contests.map((h) => ({ name: yearTag(h.year, h.type), value: h.vote_share, won: h.won, party: h.party }))} margin={{ top: 26, right: 4, left: -14, bottom: 0 }} barCategoryGap="38%">
                  <CartesianGrid vertical={false} stroke="var(--adm-grid)" />
                  <XAxis dataKey="name" tickLine={false} axisLine={false} tick={{ fill: "var(--adm-muted)", fontSize: 12, fontWeight: 600 }} interval={0} />
                  <YAxis tickLine={false} axisLine={false} tick={{ fill: "var(--adm-muted)", fontSize: 11 }} domain={[0, 100]} unit="%" />
                  <Tooltip cursor={{ fill: "var(--adm-hover)" }} content={({ active, payload }) => active && payload?.length
                    ? <div className="adm-tip"><b>{payload[0].payload.name} · {payload[0].payload.won ? "won" : "lost"}</b><div>{payload[0].payload.party ?? NA}: {Number(payload[0].value).toFixed(1)}%</div></div> : null} />
                  <Bar dataKey="value" fill={C.primary} maxBarSize={52} isAnimationActive={false}
                    shape={(props: { x?: number; y?: number; width?: number; height?: number; payload?: { won?: boolean } }) => (props.payload?.won ? <YouBar {...props} /> : <LostBar {...props} />)}>
                    <LabelList dataKey="value" position="top" offset={12} fill="var(--adm-ink)" fontSize={12} fontWeight={700} formatter={(v) => `${Number(v).toFixed(1)}%`} />
                  </Bar>
                </BarChart>
              </ResponsiveContainer>
            </div>
          </>
        )}
      </Card>
      <Card label="Profile">
        <CardHead t="Profile" sub={`${roleWord} · ${seatText}`} />
        <dl className="mla-tiles">
          {([
            ["Party", p.party ?? NA],
            ["Age", p.age ? `${p.age.age} in ${p.age.year}${p.age.years_since > 0 ? ` (about ${p.age.age + p.age.years_since} now)` : ""}` : NA],
            ["Education", p.education ?? NA],
            ["Profession", p.profession ?? NA],
            ["First won", p.first_won ?? NA],
            ["Terms won", p.terms_won, <Dots key="d" h={data.history} />],
            ["Win rate", pct(p.win_rate), <TinyRing key="r" v={p.win_rate} />],
            ["Last vote share", pct(p.last_vote_share, 2), <SBar key="b" v={p.last_vote_share} />],
            ["Best vote share", pct(p.best_vote_share, 2), <SBar key="b" v={p.best_vote_share} />],
          ] as [string, ReactNode, ReactNode?][]).map(([kk, v, viz]) => (
            <div key={kk} className={viz ? "viz" : ""}><dt>{kk}</dt><dd title={typeof v === "string" ? v : undefined}>{v}</dd>{viz}</div>
          ))}
        </dl>
        {data.history.length > 0 && (
          <>
            <p className="mla-sec">Career timeline</p>
            <ol className="mla-tl">
              {[...data.history].reverse().map((h, i) => (
                <li key={i} className={h.won ? "won" : "lost"}>
                  <span className="mla-tl-y">{h.year}</span>
                  <span className="min-w-0 flex-1">
                    <b className="block truncate text-[13.5px]">{h.type === "Bye-election" ? "Bye-election" : "Assembly election"} · {seatLabel(h.seat_no, h.seat)}</b>
                    <span className="adm-muted block truncate text-[12px]">{h.party ?? NA} · {pct(h.vote_share)} of the vote</span>
                  </span>
                  <span className={`mla-pill ${h.won ? "up" : "down"}`}>
                    {h.won ? "Won" : `Lost (${h.position ?? "?"})`}{h.margin != null ? ` · ${num(Math.abs(h.margin))} votes` : ""}
                  </span>
                </li>
              ))}
            </ol>
          </>
        )}
        {votesRows.length > 0 && (
          <div className="mla-votes">
            <p className="mla-sec">Votes won in each contest</p>
            <div className="adm-chart mla-fill" role="img" aria-label={votesRows.map((v) => `${v.name}: ${num(v.value)} votes, ${v.won ? "won" : "lost"}`).join("; ")}>
              <ResponsiveContainer width="100%" height="100%">
                <BarChart data={votesRows} margin={{ top: 26, right: 4, left: 4, bottom: 0 }} barCategoryGap="38%">
                  <CartesianGrid vertical={false} stroke="var(--adm-grid)" />
                  <XAxis dataKey="name" tickLine={false} axisLine={false} tick={{ fill: "var(--adm-muted)", fontSize: 12, fontWeight: 600 }} interval={0} />
                  <YAxis tickLine={false} axisLine={false} tick={{ fill: "var(--adm-muted)", fontSize: 11 }} width={48} tickFormatter={(v) => Number(v).toLocaleString("en-IN")} />
                  <Tooltip cursor={{ fill: "var(--adm-hover)" }} content={({ active, payload }) => active && payload?.length
                    ? <div className="adm-tip"><b>{payload[0].payload.name} · {payload[0].payload.won ? "won" : "lost"}</b><div>{num(Number(payload[0].value))} votes</div></div> : null} />
                  <Bar dataKey="value" maxBarSize={52} isAnimationActive={false}
                    shape={(props: { x?: number; y?: number; width?: number; height?: number; payload?: { won?: boolean } }) => (props.payload?.won ? <YouBar {...props} /> : <LostBar {...props} />)}>
                    <LabelList dataKey="value" position="top" offset={12} fill="var(--adm-ink)" fontSize={12} fontWeight={700} formatter={(v) => Number(v).toLocaleString("en-IN")} />
                  </Bar>
                </BarChart>
              </ResponsiveContainer>
            </div>
          </div>
        )}
      </Card>
    </div>
  );

  const syncText = sync ? (sync.failed ? "Sync failed, retrying" : `Synced ${sync.at ? sync.at.toLocaleTimeString("en-IN") : "…"}`) : "";

  return (
    <div className="adm mla mla3" data-theme="light">
      {banner}
      <div className="mla3-shell">
        <aside className="mla3-side" aria-label="Menu">
          <div className="mla3-side-brand">
            <span className="mla3-side-logo"><HallIcon className="h-full w-full" /></span>
            <b>MLA Predict</b>
            <span>Election analytics for representatives</span>
          </div>
          <nav className="mla3-side-nav" aria-label="Dashboard pages">
            {NAV.map((n) => (
              <button key={n.tab} type="button" className={n.tab === tab ? "on" : ""} aria-current={n.tab === tab ? "page" : undefined} onClick={() => setTab(n.tab)} title={n.label}>
                <Icon d={n.icon} className="h-5 w-5 shrink-0" /><span className="mla3-lbl">{n.label}</span>
              </button>
            ))}
          </nav>
          <div className="mla3-side-foot">
            <IndiaOutline />
            <p>Forecasts from past election results</p>
          </div>
          <svg className="mla3-wave" viewBox="0 0 200 80" preserveAspectRatio="none" aria-hidden="true">
            <path d="M0 40 C40 10 80 70 130 40 S190 20 200 30 V80 H0Z" fill="#22c55e" opacity=".28" />
            <path d="M0 55 C50 30 90 80 140 55 S190 45 200 50 V80 H0Z" fill="#16a34a" opacity=".45" />
          </svg>
        </aside>
        <div className="mla3-body">
          <header className="mla3-top">
            <span className="mla3-brand">
              <svg viewBox="0 0 48 48" className="h-11 w-11 shrink-0" aria-hidden="true">
                <rect x="4" y="28" width="8" height="16" rx="2" fill="#16a34a" /><rect x="16" y="20" width="8" height="24" rx="2" fill="#16a34a" />
                <rect x="28" y="24" width="8" height="20" rx="2" fill="#15803d" /><rect x="40" y="12" width="6" height="32" rx="2" fill="#22c55e" />
                <path d="M4 22 L18 12 L30 18 L44 4" fill="none" stroke="#15803d" strokeWidth="3.5" strokeLinecap="round" strokeLinejoin="round" />
                <path d="M36 4 H44 V12" fill="none" stroke="#15803d" strokeWidth="3.5" strokeLinecap="round" strokeLinejoin="round" />
              </svg>
              <span className="min-w-0"><b>MLA Predict</b><small>Election Analytics Dashboard</small></span>
            </span>
            <nav className="mla3-tabs" aria-label="Dashboard sections">
              {NAV.map((n) => (
                <button key={n.tab} type="button" className={n.tab === tab ? "on" : ""} aria-current={n.tab === tab ? "page" : undefined} onClick={() => setTab(n.tab)}>
                  <Icon d={n.icon} className="h-[18px] w-[18px]" />{n.label}
                </button>
              ))}
            </nav>
            <span className="sr-only" role="status" aria-live="polite">{syncText}</span>
            {meta.read_only && <span className="adm-chip">Read-only view</span>}
            <UserMenu name={title(p.name)} line={`${roleWord} · ${seatText}`} onLogout={onLogout} onClose={onClose} />
          </header>
          <main className="adm-main">
            {tab === "overview" && (
              <div className="mla-grid">
                {voteCard}{rivalCard}{ringCards}
                {contestsCard}{turnoutCard}{winCard}
              </div>
            )}
            {tab === "map" && mapView}
            {tab === "forecast" && forecastView}
            {tab === "history" && historyView}
          </main>
          <footer className="mla3-foot">
            <Skyline />
            <span className="mla3-src"><span className="mla3-ok" aria-hidden="true"><Icon d="M5 12l5 5 9-10" className="h-3.5 w-3.5" /></span>
            <span className="min-w-0">Source: Election Commission of India reports via Lok Dhaba (Ashoka University) · Data up to {meta.data_up_to ?? NA} · Forecasts are model estimates, not results</span></span>
            <span className="mla3-ver">MLA Predict v1.0</span>
          </footer>
        </div>
      </div>
    </div>
  );
}

// ---------------------------------------------------------------- decorative drawings (plain shapes, no flag of any country, no emblem)
/** Hero background: a soft crowd, a plain flag on a pole and a rising line. */
function HeroArt() {
  const heads = [[232, 132, 9], [252, 126, 10], [274, 130, 9], [296, 122, 11], [318, 128, 9], [338, 120, 10], [360, 126, 9], [382, 118, 11], [404, 124, 9]];
  return (
    <svg className="mla3-hero-art" viewBox="0 0 420 220" preserveAspectRatio="xMaxYMax slice" aria-hidden="true">
      <path d="M150 190 L230 165 L290 172 L350 120 L420 70 V220 H150Z" fill="#fff" opacity=".1" />
      <path d="M150 190 L230 165 L290 172 L350 120 L420 70" fill="none" stroke="#bbf7d0" strokeWidth="3" opacity=".75" />
      <line x1="330" y1="30" x2="330" y2="150" stroke="#052e1a" strokeWidth="3" opacity=".45" />
      <path d="M332 32 C350 26 362 40 384 32 V62 C362 70 350 56 332 62Z" fill="#052e1a" opacity=".4" />
      {heads.map(([x, y, r], i) => (
        <g key={i} fill="#052e1a" opacity=".38"><circle cx={x} cy={y} r={r} /><path d={`M${x - r * 1.9} 220 Q${x - r * 1.9} ${y + r * 1.3} ${x} ${y + r * 1.2} Q${x + r * 1.9} ${y + r * 1.3} ${x + r * 1.9} 220Z`} /></g>
      ))}
    </svg>
  );
}
/** Win card background: a simple assembly building (dome and columns). */
function AssemblyArt() {
  return (
    <svg className="mla3-asm" viewBox="0 0 400 90" preserveAspectRatio="xMidYMax meet" aria-hidden="true">
      <g fill="#fff" opacity=".09">
        <path d="M150 52 Q200 6 250 52Z" /><rect x="196" y="4" width="8" height="12" />
        <rect x="60" y="52" width="280" height="8" />
        {Array.from({ length: 15 }, (_, i) => <rect key={i} x={68 + i * 18} y="60" width="8" height="22" />)}
        <rect x="40" y="82" width="320" height="8" />
      </g>
    </svg>
  );
}
/** Footer: a light city skyline. */
function Skyline() {
  return (
    <svg className="mla3-sky" viewBox="0 0 420 60" preserveAspectRatio="xMinYMax meet" aria-hidden="true">
      <g fill="#16a34a" opacity=".16">
        <rect x="0" y="34" width="26" height="26" /><rect x="30" y="20" width="18" height="40" /><rect x="52" y="28" width="30" height="32" />
        <path d="M90 60 V36 Q110 10 130 36 V60Z" /><rect x="108" y="8" width="4" height="10" /><rect x="136" y="24" width="20" height="36" />
        <rect x="160" y="14" width="14" height="46" /><rect x="178" y="32" width="34" height="28" /><path d="M218 60 V40 L232 26 L246 40 V60Z" />
        <rect x="250" y="22" width="18" height="38" /><rect x="272" y="36" width="40" height="24" /><path d="M316 60 V38 Q332 18 348 38 V60Z" />
        <rect x="352" y="28" width="22" height="32" /><rect x="378" y="40" width="42" height="20" />
      </g>
    </svg>
  );
}
/** Simple outline of India, for the sidebar. */
function IndiaOutline() {
  return (
    <svg viewBox="0 0 64 72" className="mla3-india" aria-hidden="true">
      <path d="M22 4 L30 2 L34 8 L30 12 L36 16 L42 14 L46 20 L56 22 L60 28 L54 30 L50 28 L46 32 L44 38 L40 42 L36 50 L32 60 L30 68 L26 60 L24 50 L18 44 L12 42 L6 36 L10 32 L16 30 L14 24 L18 18 L16 12 Z"
        fill="#4ade80" stroke="#bbf7d0" strokeWidth="1.2" strokeLinejoin="round" />
    </svg>
  );
}

/** Semicircle gauge for the win chance; "N/A" when there is no forecast. */
function WinGauge({ value, words }: { value: number | null; words: string }) {
  const r = 80, len = Math.PI * r;
  return (
    <div className="mla3-gauge" role="img" aria-label={value == null ? "Win chance not available" : `Win chance ${value.toFixed(1)}%, ${words}`}>
      <svg viewBox="0 0 200 112" aria-hidden="true">
        <defs><linearGradient id="mla3-g" x1="0" y1="0" x2="1" y2="0"><stop offset="0%" stopColor={C.primary} /><stop offset="100%" stopColor={C.primary} /></linearGradient></defs>
        <path d="M20 100 A80 80 0 0 1 180 100" fill="none" stroke={C.ringTrack} strokeWidth="16" strokeLinecap="round" />
        {value != null && <path d="M20 100 A80 80 0 0 1 180 100" fill="none" stroke="url(#mla3-g)" strokeWidth="16" strokeLinecap="round" strokeDasharray={`${(len * Math.min(100, value)) / 100} ${len}`} />}
      </svg>
      <div className="mla3-gauge-c">
        <b>{value == null ? "N/A" : `${value.toFixed(1)}%`}</b>
        <span>{words}</span>
      </div>
    </div>
  );
}

/** Ring with a two-colour gradient on a light track; "Not available" when the value is missing. */
function GradRing({ value, caption, from, to, id }: { value: number | null | undefined; caption: string; from: string; to: string; id: string }) {
  const size = 112, r = size / 2 - 9, c = 2 * Math.PI * r;
  return (
    <svg viewBox={`0 0 ${size} ${size}`} className="mla-ring" role="img" aria-label={`${caption}: ${value == null ? NA : `${value.toFixed(1)}%`}`}>
      <defs><linearGradient id={id} x1="0" y1="0" x2="1" y2="1"><stop offset="0%" stopColor={from} /><stop offset="100%" stopColor={to} /></linearGradient></defs>
      <circle cx={size / 2} cy={size / 2} r={r} fill="none" stroke="var(--adm-track)" strokeWidth={11} />
      {value != null && <circle cx={size / 2} cy={size / 2} r={r} fill="none" stroke={`url(#${id})`} strokeWidth={11} strokeLinecap="round"
        strokeDasharray={`${(c * Math.min(100, value)) / 100} ${c}`} transform={`rotate(-90 ${size / 2} ${size / 2})`} />}
      <text x="50%" y="47%" textAnchor="middle" fill="var(--adm-ink)" fontSize={value == null ? 12 : 19} fontWeight={800}>{value == null ? NA : `${value.toFixed(1)}%`}</text>
      <text x="50%" y="64%" textAnchor="middle" fill="var(--adm-muted)" fontSize={10.5}>{caption}</text>
    </svg>
  );
}

/** Initials, name and seat; the menu holds Public predictions and Log out (or Back to admin overview in the admin view). */
function UserMenu({ name, line, onLogout, onClose }: { name: string; line: string; onLogout?: () => void; onClose?: () => void }) {
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!open) return;
    const off = (e: MouseEvent) => { if (!ref.current?.contains(e.target as Node)) setOpen(false); };
    const esc = (e: KeyboardEvent) => { if (e.key === "Escape") setOpen(false); };
    document.addEventListener("mousedown", off);
    document.addEventListener("keydown", esc);
    return () => { document.removeEventListener("mousedown", off); document.removeEventListener("keydown", esc); };
  }, [open]);
  return (
    <div className="mla-user" ref={ref}>
      <button type="button" className="mla-user-btn" aria-haspopup="menu" aria-expanded={open} onClick={() => setOpen((o) => !o)}>
        <span className="mla-ini" aria-hidden="true">{initials(name)}</span>
        <span className="hidden min-w-0 text-left leading-tight md:block">
          <span className="block max-w-[220px] truncate text-[13.5px] font-semibold">{name}</span>
          <span className="adm-muted block max-w-[220px] truncate text-[11.5px]">{line}</span>
        </span>
        <svg viewBox="0 0 24 24" className="h-4 w-4 shrink-0" fill="none" stroke="currentColor" strokeWidth={2} aria-hidden="true"><path d="M6 9l6 6 6-6" /></svg>
      </button>
      {open && (
        <div className="mla-menu" role="menu">
          <Link role="menuitem" href="/">Public predictions</Link>
          {onLogout && <button role="menuitem" type="button" onClick={onLogout}>Log out</button>}
          {!onLogout && onClose && <button role="menuitem" type="button" onClick={onClose}>Back to admin overview</button>}
        </div>
      )}
    </div>
  );
}
