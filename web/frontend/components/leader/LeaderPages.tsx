"use client";
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { useEffect, useMemo, useState } from "react";
import { Bar, BarChart, CartesianGrid, LabelList, Legend, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts";

import { timeAgo, useTheme } from "@/lib/admin";
import { ApiError, apiGet, apiPost } from "@/lib/api";
import { callClass, callText, useLeader, type ActivityRow, type Hit, type MlaRow, type WatchRow } from "@/lib/leader";
import { colourOf } from "../StateMap";
import { Alert } from "../ui";
import { Card, useMlas, useOverview } from "./LeaderHome";
import LeaderMap from "./LeaderMap";
import { ChangePasswordForm, LI, Svg } from "./LeaderShell";

const NA = "Not available";
const PAGE = 25;
type SortKey = "name" | "seat_no" | "party" | "chance" | "last_vote_share";

/** MLA Reports: every sitting MLA of the chosen state, searchable, sortable, paginated. */
export function LeaderMlas() {
  const { state } = useLeader();
  const { rows, toggleWatch } = useMlas(state);
  const [q, setQ] = useState("");
  const [sort, setSort] = useState<{ k: SortKey; up: boolean }>({ k: "chance", up: false });
  const listKey = `${state}|${q}|${sort.k}|${sort.up}`;
  const [pg, setPg] = useState({ key: "", page: 1 });
  const page = pg.key === listKey ? pg.page : 1;                          // a new filter or sort starts at page 1
  const setPage = (f: (p: number) => number) => setPg({ key: listKey, page: f(page) });
  const list = useMemo(() => {
    const words = q.toLowerCase().split(/\s+/).filter(Boolean);
    const f = (rows ?? []).filter((r) => words.every((w) => `${r.name} ${r.seat} ${r.seat_no} ${r.party ?? ""}`.toLowerCase().includes(w)));
    const v = (r: MlaRow) => r[sort.k] ?? (sort.k === "name" || sort.k === "party" ? "" : -1);
    return f.sort((a, b) => { const x = v(a), y = v(b); const c = typeof x === "string" ? x.localeCompare(String(y)) : Number(x) - Number(y); return sort.up ? c : -c; });
  }, [rows, q, sort]);
  const pages = Math.max(1, Math.ceil(list.length / PAGE));
  const head = (k: SortKey, label: string) => (
    <th aria-sort={sort.k === k ? (sort.up ? "ascending" : "descending") : "none"}>
      <button type="button" onClick={() => setSort((s) => ({ k, up: s.k === k ? !s.up : k === "name" || k === "party" || k === "seat_no" }))}>{label}{sort.k === k ? (sort.up ? " ▲" : " ▼") : ""}</button>
    </th>
  );
  return (
    <Card title={`MLA reports – ${state}`} icon={LI.reports} className="ldr-page-card" dark
      right={<input className="ldr-input" placeholder="Filter by name, seat or party" value={q} onChange={(e) => setQ(e.target.value)} maxLength={80} aria-label="Filter MLAs" />}>
      <div className="ldr-tablewrap">
        <table className="ldr-table">
          <thead><tr><th>#</th>{head("name", "MLA name")}{head("seat_no", "Constituency")}{head("party", "Party")}{head("last_vote_share", "Last vote share")}{head("chance", "Win chance")}<th>Status</th><th>Report</th><th><span className="sr-only">Watchlist</span></th></tr></thead>
          <tbody>
            {rows === null && <tr><td colSpan={9} className="ldr-muted">Loading…</td></tr>}
            {rows && !list.length && <tr><td colSpan={9} className="ldr-muted">No MLA matches.</td></tr>}
            {list.slice((page - 1) * PAGE, page * PAGE).map((r, i) => (
              <tr key={r.person_id}>
                <td className="tabular-nums">{(page - 1) * PAGE + i + 1}</td>
                <td className="font-semibold">{r.name}</td>
                <td>{r.seat_no}-{r.seat}</td>
                <td>{r.party ?? NA}</td>
                <td className="tabular-nums">{r.last_vote_share != null ? `${r.last_vote_share.toFixed(1)}% (${r.last_year})` : NA}</td>
                <td><span className="ldr-bar"><span className="tabular-nums">{r.chance != null ? `${r.chance.toFixed(1)}%` : NA}</span><i><b style={{ width: `${r.chance ?? 0}%` }} /></i></span></td>
                <td><span className={`ldr-st ${callClass(r)}`}>{callText(r)}</span></td>
                <td><Link className="ldr-btn sm" href={`/leader/mla/${encodeURIComponent(r.person_id)}`}>Open report</Link></td>
                <td><button type="button" className={`ldr-star ${r.watched ? "on" : ""}`} aria-pressed={!!r.watched} aria-label={`${r.watched ? "Remove" : "Add"} ${r.name} ${r.watched ? "from" : "to"} watchlist`} onClick={() => toggleWatch(r)}><Svg d={LI.star} className="h-4 w-4" /></button></td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <div className="ldr-pager">
        <span>{list.length} MLAs · page {page} of {pages}</span>
        <button type="button" className="ldr-btn ghost sm" disabled={page <= 1} onClick={() => setPage((p) => p - 1)}>Previous</button>
        <button type="button" className="ldr-btn ghost sm" disabled={page >= pages} onClick={() => setPage((p) => p + 1)}>Next</button>
      </div>
    </Card>
  );
}

/** A small search-as-you-type picker for one MLA (same search as the top bar). */
function Picker({ label, value, onPick }: { label: string; value: Hit | null; onPick: (h: Hit) => void }) {
  const [q, setQ] = useState("");
  const [found, setHits] = useState<Hit[]>([]);
  const hits = q.trim().length >= 2 ? found : [];
  useEffect(() => {
    const t = q.trim();
    if (t.length < 2) return;
    let live = true;
    const timer = setTimeout(() => apiGet<{ rows: Hit[] }>(`/api/leader/search?q=${encodeURIComponent(t)}`).then((r) => { if (live) setHits(r.rows); }, () => {}), 180);
    return () => { live = false; clearTimeout(timer); };
  }, [q]);
  return (
    <div className="ldr-picker">
      <label className="ldr-picker-l">{label}
        <input className="ldr-input" placeholder={value ? `${value.name} (change…)` : "Type a name or seat"} value={q} onChange={(e) => setQ(e.target.value)} maxLength={80} />
      </label>
      {!!hits.length && (
        <ul className="ldr-sugg static" role="listbox" aria-label={`${label} suggestions`}>
          {hits.slice(0, 8).map((h) => (
            <li key={h.person_id} role="option" aria-selected={false}>
              <button type="button" onClick={() => { onPick(h); setQ(""); setHits([]); }}>
                <span className="min-w-0 flex-1"><b className="block truncate">{h.name}</b><span className="block truncate text-[12px] text-[var(--l-muted)]">{h.party ?? "No party"} · {h.seat_no}-{h.seat} · {h.state}</span></span>
                {h.chance != null && <span className="ldr-sugg-pct">{h.chance.toFixed(1)}%</span>}
              </button>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

type Cmp = { forecast_year: number | null; party_colours: Record<string, string>; people: {
  person_id: string; name: string; state: string; party: string | null; seat: { no: number; name: string } | null; sitting: boolean;
  terms_won: number; times_contested: number; win_rate: number | null; best_vote_share: number | null;
  forecast: { chance: number; call: string; rank: number; contenders: number; confidence: string | null } | null;
  history: { year: number; type: string; vote_share: number | null; won: boolean; party: string | null }[] }[] };

/** Compare MLAs: two people side by side (forecast chance, past results, vote share history, terms won). */
export function LeaderCompare() {
  const params = useSearchParams();
  const router = useRouter();
  const [a, setA] = useState<string>(params.get("a") ?? "");
  const [b, setB] = useState<string>(params.get("b") ?? "");
  const [pa, setPa] = useState<Hit | null>(null);
  const [pb, setPb] = useState<Hit | null>(null);
  const [data, setData] = useState<Cmp | null>(null);
  const [err, setErr] = useState("");
  useEffect(() => {
    if (!a || !b) return;
    router.replace(`/leader/compare?a=${encodeURIComponent(a)}&b=${encodeURIComponent(b)}`);
    let live = true;
    apiGet<Cmp>(`/api/leader/compare?a=${encodeURIComponent(a)}&b=${encodeURIComponent(b)}`).then((d) => { if (live) { setData(d); setErr(""); } },
      (e) => { if (live) { setData(null); setErr(e instanceof ApiError ? e.message : "Could not compare."); } });
    return () => { live = false; };
  }, [a, b, router]);
  const fy = data?.forecast_year ?? "Next";
  const [x, y] = data?.people ?? [];
  const metrics = x && y ? [
    { name: `${fy} win chance`, A: x.forecast?.chance ?? null, B: y.forecast?.chance ?? null },
    { name: "Win rate", A: x.win_rate, B: y.win_rate },
    { name: "Best vote share", A: x.best_vote_share, B: y.best_vote_share },
    { name: "Last vote share", A: x.history.at(-1)?.vote_share ?? null, B: y.history.at(-1)?.vote_share ?? null },
  ] : [];
  const years = x && y ? [...new Set([...x.history, ...y.history].map((h) => `${h.year}${h.type === "Bye-election" ? " (bye)" : ""}`))].sort() : [];
  const shareOf = (p: Cmp["people"][number], key: string) => p.history.find((h) => `${h.year}${h.type === "Bye-election" ? " (bye)" : ""}` === key)?.vote_share ?? null;
  const history = x && y ? years.map((k) => ({ name: k, A: shareOf(x, k), B: shareOf(y, k) })) : [];
  const fmt = (v: unknown) => (v == null ? NA : `${Number(v).toFixed(1)}%`);
  return (
    <div className="ldr-cmp">
      <Card title="Compare MLAs" icon={LI.compare} className="ldr-cmp-pick" dark>
        <div className="ldr-cmp-pickers">
          <Picker label="First MLA" value={pa} onPick={(h) => { setPa(h); setA(h.person_id); }} />
          <span className="ldr-vs">vs</span>
          <Picker label="Second MLA" value={pb} onPick={(h) => { setPb(h); setB(h.person_id); }} />
        </div>
        {err && <div className="mt-2"><Alert>{err}</Alert></div>}
        {!a || !b ? <p className="ldr-muted mt-2 text-[13px]">Pick two MLAs from your states to compare them.</p> : null}
      </Card>
      {x && y && (
        <>
          {[x, y].map((p, i) => (
            <Card key={p.person_id} title={p.name} icon={LI.reports} className={`ldr-cmp-p ${i ? "b" : "a"}`}
              right={<Link className="ldr-btn sm" href={`/leader/mla/${encodeURIComponent(p.person_id)}`}>Open report</Link>}>
              <p className="ldr-muted text-[13px]">{p.party ?? NA} · {p.seat ? `${p.seat.no}-${p.seat.name}` : NA} · {p.state}{p.sitting ? " · Sitting MLA" : ""}</p>
              <p className="ldr-cmp-big">{p.forecast ? `${p.forecast.chance.toFixed(1)}%` : NA}<span>{fy} win chance</span></p>
              <dl className="ldr-cmp-dl">
                <div><dt>Forecast</dt><dd>{p.forecast?.call ?? NA}</dd></div>
                <div><dt>Rank</dt><dd>{p.forecast ? `${p.forecast.rank} of ${p.forecast.contenders}` : NA}</dd></div>
                <div><dt>Terms won</dt><dd>{p.terms_won} of {p.times_contested}</dd></div>
                <div><dt>Win rate</dt><dd>{fmt(p.win_rate)}</dd></div>
                <div><dt>Best vote share</dt><dd>{fmt(p.best_vote_share)}</dd></div>
                <div><dt>Past results</dt><dd className="ldr-res">{p.history.map((h, k) => <i key={k} className={h.won ? "w" : "l"} title={`${h.year} ${h.type}: ${h.won ? "won" : "lost"}`}>{String(h.year).slice(2)}</i>)}</dd></div>
              </dl>
            </Card>
          ))}
          <Card title="Key numbers" icon="M18 20V10M12 20V4M6 20v-6" className="ldr-cmp-c1">
            <div className="ldr-chart"><ResponsiveContainer width="100%" height="100%">
              <BarChart data={metrics} margin={{ top: 22, right: 8, bottom: 0, left: -14 }}>
                <CartesianGrid vertical={false} stroke="var(--l-grid)" />
                <XAxis dataKey="name" tick={{ fontSize: 12, fill: "var(--l-muted)" }} tickLine={false} axisLine={false} interval={0} />
                <YAxis domain={[0, 100]} tickFormatter={(v) => `${v}%`} tick={{ fontSize: 11.5, fill: "var(--l-muted)" }} tickLine={false} axisLine={false} />
                <Tooltip formatter={fmt} /><Legend />
                <Bar dataKey="A" name={x.name} fill="#1d4ed8" radius={[6, 6, 0, 0]} maxBarSize={38}><LabelList dataKey="A" position="top" formatter={(v) => (v == null ? "" : `${Number(v).toFixed(1)}%`)} className="ldr-lbl" /></Bar>
                <Bar dataKey="B" name={y.name} fill="#f97316" radius={[6, 6, 0, 0]} maxBarSize={38}><LabelList dataKey="B" position="top" formatter={(v) => (v == null ? "" : `${Number(v).toFixed(1)}%`)} className="ldr-lbl" /></Bar>
              </BarChart>
            </ResponsiveContainer></div>
          </Card>
          <Card title="Vote share history" icon="M3 3v18h18M7 14l4-4 4 4 5-6" className="ldr-cmp-c2">
            <div className="ldr-chart"><ResponsiveContainer width="100%" height="100%">
              <BarChart data={history} margin={{ top: 22, right: 8, bottom: 0, left: -14 }}>
                <CartesianGrid vertical={false} stroke="var(--l-grid)" />
                <XAxis dataKey="name" tick={{ fontSize: 12, fill: "var(--l-muted)" }} tickLine={false} axisLine={false} />
                <YAxis domain={[0, 100]} tickFormatter={(v) => `${v}%`} tick={{ fontSize: 11.5, fill: "var(--l-muted)" }} tickLine={false} axisLine={false} />
                <Tooltip formatter={fmt} /><Legend />
                <Bar dataKey="A" name={x.name} fill="#1d4ed8" radius={[6, 6, 0, 0]} maxBarSize={30}><LabelList dataKey="A" position="top" formatter={(v) => (v == null ? "" : `${Number(v).toFixed(1)}%`)} className="ldr-lbl" /></Bar>
                <Bar dataKey="B" name={y.name} fill="#f97316" radius={[6, 6, 0, 0]} maxBarSize={30}><LabelList dataKey="B" position="top" formatter={(v) => (v == null ? "" : `${Number(v).toFixed(1)}%`)} className="ldr-lbl" /></Bar>
              </BarChart>
            </ResponsiveContainer></div>
          </Card>
        </>
      )}
    </div>
  );
}

/** Constituency Map: the full map with the predicted seats per party against the last election. */
export function LeaderMapPage() {
  const { state } = useLeader();
  const { data: o, error } = useOverview(state);
  if (error) return <p className="ldr-muted p-8 text-center">{error}</p>;
  const colours = o?.party_colours ?? {};
  return (
    <div className="ldr-mappage">
      <Card title={`${state} – constituency map`} icon={LI.map} className="ldr-mp-map" right={<span className="ldr-chip">Election {o?.forecast_year ?? ""}</span>}>
        <div className="ldr-map big">{o ? <LeaderMap state={state} file={o.map.file} seats={o.map.seats} colours={colours} year={o.forecast_year} /> : <p className="ldr-muted">Loading…</p>}</div>
        <p className="ldr-muted mt-1 text-right text-[11px]">Boundaries: DataMeet (CC BY 2.5 IN) · click a seat to open the predicted winner&apos;s report</p>
      </Card>
      <Card title="Seats by party" icon="M18 20V10M12 20V4M6 20v-6" className="ldr-mp-side" dark>
        <table className="ldr-table">
          <thead><tr><th>Party</th><th>{o?.forecast_year ?? "Forecast"}</th><th>{o?.vs_year ?? "Last"}</th><th>Change</th></tr></thead>
          <tbody>{o?.parties.map((p) => (
            <tr key={p.party}><td><span className="ldr-party" style={{ background: colourOf(colours, p.party) }}>{p.party}</span></td><td className="tabular-nums">{p.seats}</td><td className="tabular-nums">{p.prev_seats}</td>
              <td className={`tabular-nums ${p.seats - p.prev_seats > 0 ? "text-[#16a34a]" : p.seats - p.prev_seats < 0 ? "text-[#dc2626]" : ""}`}>{p.seats - p.prev_seats > 0 ? "+" : p.seats - p.prev_seats < 0 ? "−" : ""}{Math.abs(p.seats - p.prev_seats)}</td></tr>
          ))}</tbody>
        </table>
        {o && <p className="ldr-muted mt-3 text-[12.5px]">{o.total_seats} seats · majority mark {o.majority}</p>}
      </Card>
    </div>
  );
}

/** Download Reports: the watchlist with PDF/CSV downloads, and the leader's own activity. */
export function LeaderDownloads() {
  const [rows, setRows] = useState<WatchRow[] | null>(null);
  const [acts, setActs] = useState<ActivityRow[] | null>(null);
  const [n, setN] = useState(0);
  useEffect(() => {
    apiGet<{ rows: WatchRow[] }>("/api/leader/watchlist").then((d) => setRows(d.rows), () => setRows([]));
    apiGet<{ rows: ActivityRow[] }>("/api/leader/activity").then((d) => setActs(d.rows), () => setActs([]));
  }, [n]);
  async function remove(pid: string) { try { await apiPost(`/api/leader/watchlist/${encodeURIComponent(pid)}/remove`); setN((v) => v + 1); } catch {} }
  return (
    <div className="ldr-two">
      <Card title="Watchlist – download reports" icon={LI.download} dark>
        <div className="ldr-tablewrap">
          <table className="ldr-table">
            <thead><tr><th>MLA</th><th>Seat</th><th>Party</th><th>Win chance</th><th>Download</th><th><span className="sr-only">Remove</span></th></tr></thead>
            <tbody>
              {rows === null && <tr><td colSpan={6} className="ldr-muted">Loading…</td></tr>}
              {rows && !rows.length && <tr><td colSpan={6} className="ldr-muted">Your watchlist is empty. Use the star in MLA Reports to add MLAs (up to 50).</td></tr>}
              {rows?.map((r) => (
                <tr key={r.person_id}>
                  <td><Link className="font-semibold hover:underline" href={`/leader/mla/${encodeURIComponent(r.person_id)}`}>{r.name}</Link><div className="ldr-muted text-[12px]">{r.state}</div></td>
                  <td>{r.seat_no != null ? `${r.seat_no}-${r.seat}` : NA}</td>
                  <td>{r.party ?? NA}</td>
                  <td className="tabular-nums">{r.chance != null ? `${r.chance.toFixed(1)}%` : NA}</td>
                  <td className="whitespace-nowrap"><a className="ldr-btn sm" href={`/api/leader/report/${encodeURIComponent(r.person_id)}/pdf`} download onClick={() => setTimeout(() => setN((v) => v + 1), 800)}>PDF</a> <a className="ldr-btn ghost sm" href={`/api/leader/report/${encodeURIComponent(r.person_id)}/csv`} download onClick={() => setTimeout(() => setN((v) => v + 1), 800)}>CSV</a></td>
                  <td><button type="button" className="ldr-star on" aria-label={`Remove ${r.name} from watchlist`} onClick={() => remove(r.person_id)}><Svg d={LI.star} className="h-4 w-4" /></button></td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </Card>
      <Card title="Your recent activity" icon="M13 2L3 14h9l-1 8 10-12h-9z" dark>
        <ol className="ldr-acts">
          {acts === null && <li className="ldr-muted">Loading…</li>}
          {acts && !acts.length && <li className="ldr-muted">No activity yet.</li>}
          {acts?.map((a, i) => (
            <li key={i} className={a.action.includes("download") ? "dl" : a.action.includes("view") ? "view" : a.action.includes("watch") ? "watch" : ""}>
              <b>{a.text}</b><span className="ldr-when">{timeAgo(a.at)}</span>{a.target && <span className="ldr-act-t">{a.target}</span>}
            </li>
          ))}
        </ol>
      </Card>
    </div>
  );
}

export function LeaderSettings() {
  const { me } = useLeader();
  const [theme, setTheme] = useTheme();
  const [saved, setSaved] = useState(false);
  return (
    <div className="ldr-two">
      <Card title="Account" icon={LI.settings} dark>
        <dl className="ldr-cmp-dl">
          <div><dt>Name</dt><dd>{me.full_name}</dd></div>
          <div><dt>Allowed states</dt><dd>{me.all_states ? "All states" : me.states.join(", ")}</dd></div>
          <div><dt>Theme</dt><dd>
            <div className="ldr-theme inline-flex" role="group" aria-label="Theme">
              <button type="button" aria-pressed={theme === "light"} onClick={() => setTheme("light")}>Light</button>
              <button type="button" aria-pressed={theme === "dark"} onClick={() => setTheme("dark")}>Dark</button>
            </div>
          </dd></div>
        </dl>
        <p className="ldr-muted mt-3 text-[12.5px]">Only the administrator can change your states or reset your password.</p>
      </Card>
      <Card title="Change password" icon="M7 11V7a5 5 0 0110 0v4M5 11h14v10H5z" dark>
        {saved ? <Alert kind="success">Password changed. Other sessions were signed out.</Alert> : <ChangePasswordForm onDone={() => setSaved(true)} />}
      </Card>
    </div>
  );
}
