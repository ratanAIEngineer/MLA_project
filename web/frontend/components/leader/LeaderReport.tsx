"use client";
import Link from "next/link";
import { use, useEffect, useState } from "react";

import { ApiError, apiGet, apiPost } from "@/lib/api";
import type { DashData } from "@/lib/dash";
import { title } from "@/lib/format";
import { leaderSignIn } from "@/lib/leader";
import { goFresh } from "@/lib/nav";
import MlaDashboard from "../MlaDashboard";

type LeaderDash = DashData & { watched: boolean; viewing: { person_id: string; name: string; state: string; seat: string | null } };

/** One MLA's prediction report, read-only, for a leader (only people in the leader's allowed states). */
export default function LeaderReport({ params }: { params: Promise<{ id: string }> }) {
  const { id } = use(params);
  const pid = decodeURIComponent(id);
  const [got, setGot] = useState<{ pid: string; data: LeaderDash | null; error: string }>({ pid: "", data: null, error: "" });
  const data = got.pid === pid ? got.data : null, error = got.pid === pid ? got.error : "";
  const [watched, setWatched] = useState(false);
  const [note, setNote] = useState("");
  useEffect(() => {
    let live = true;
    apiGet<LeaderDash>(`/api/leader/report/${encodeURIComponent(pid)}`).then((d) => { if (live) { setGot({ pid, data: d, error: "" }); setWatched(d.watched); } }, (e) => {
      if (!live) return;
      if (e instanceof ApiError && e.status === 401) return leaderSignIn();
      if (e instanceof ApiError && e.status === 403) return goFresh(/password/i.test(e.message) ? "/leader" : "/dashboard");
      setGot({ pid, data: null, error: e instanceof ApiError && e.status === 404 ? "This MLA is not in your allowed states, or does not exist." : e instanceof ApiError ? e.message : "Could not load the report." });
    });
    return () => { live = false; };
  }, [pid]);
  async function watch() {
    try {
      await apiPost(`/api/leader/watchlist/${encodeURIComponent(pid)}/${watched ? "remove" : "add"}`);
      setNote(watched ? "Removed from your watchlist" : "Added to your watchlist");
      setWatched(!watched);
    } catch (e) { setNote(e instanceof ApiError ? e.message : "Could not update the watchlist."); }
  }
  if (!data) {
    return (
      <main className="grid min-h-screen place-items-center bg-[#eef2f7] p-6 text-center">
        <div>
          <p className="text-[15px] text-[#334155]" role={error ? "alert" : undefined}>{error || "Loading the report…"}</p>
          <Link href="/leader" className="ldr-btn mt-4 inline-flex">Back to leader dashboard</Link>
        </div>
      </main>
    );
  }
  const v = data.viewing;
  const q = encodeURIComponent(pid);
  const banner = (
    <div className="ldr-banner" role="note">
      <span><b>Leader view:</b> {title(v.name)}{v.seat ? `, ${v.seat.replace(/-(.*)$/, (_, n) => `-${title(n)}`)}` : ""} · {v.state}</span>
      <span className="ldr-banner-chip">Read-only</span>
      <span className="ml-auto flex flex-wrap items-center gap-2">
        {note && <span className="text-[12.5px] text-[#bfdbfe]" aria-live="polite">{note}</span>}
        <a className="ldr-bbtn" href={`/api/leader/report/${q}/pdf`} download>Download PDF</a>
        <a className="ldr-bbtn" href={`/api/leader/report/${q}/csv`} download>Download CSV</a>
        <button type="button" className="ldr-bbtn" aria-pressed={watched} onClick={watch}>{watched ? "★ In watchlist" : "☆ Add to watchlist"}</button>
        <Link className="ldr-bbtn" href={`/leader/compare?a=${q}`}>Compare with…</Link>
        <Link className="ldr-bbtn solid" href="/leader">← Leader dashboard</Link>
      </span>
    </div>
  );
  return <MlaDashboard key={pid} data={data} banner={banner} onClose={() => goFresh("/leader")} />;
}
