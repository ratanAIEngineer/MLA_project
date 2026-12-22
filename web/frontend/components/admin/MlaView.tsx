"use client";
import Link from "next/link";
import { use, useEffect, useState } from "react";

import { ApiError, apiGet } from "@/lib/api";
import { rememberMla } from "@/lib/admin";
import { title } from "@/lib/format";
import { goFresh, toSignIn } from "@/lib/nav";
import type { DashData, Tab } from "@/lib/dash";
import MlaDashboard from "../MlaDashboard";

type AdminDash = DashData & { viewing: { person_id: string; name: string; state: string; seat: string | null } };
const TABS: Tab[] = ["overview", "map", "forecast", "history"];

/** One MLA's full dashboard, read-only, for the super admin. The person comes from the URL (admin API only). */
export default function MlaView({ params }: { params: Promise<{ personId: string; tab?: string[] }> }) {
  const { personId, tab } = use(params);
  const pid = decodeURIComponent(personId);
  const initialTab = TABS.includes(tab?.[0] as Tab) ? (tab![0] as Tab) : "overview";
  const [got, setGot] = useState<{ pid: string; data: AdminDash | null; error: string }>({ pid: "", data: null, error: "" });
  const data = got.pid === pid ? got.data : null, error = got.pid === pid ? got.error : "";

  useEffect(() => {
    let live = true;
    apiGet<AdminDash>(`/api/admin/mla/${encodeURIComponent(pid)}/dashboard`).then((d) => {
      if (!live) return;
      setGot({ pid, data: d, error: "" });
      const wins = d.history.filter((h) => h.won).map((h) => h.year);
      rememberMla({ person_id: d.viewing.person_id, name: d.viewing.name, state: d.viewing.state, seat_no: d.profile.seat?.no ?? 0,
        seat: d.profile.seat?.name ?? null, party: d.profile.party, years: [...new Set(wins)], username: null });
    }, (e) => {
      if (!live) return;
      if (e instanceof ApiError && e.status === 401) return toSignIn();
      if (e instanceof ApiError && e.status === 403) return goFresh("/dashboard");
      setGot({ pid, data: null, error: e instanceof ApiError ? e.message : "Could not load the dashboard." });
    });
    return () => { live = false; };
  }, [pid]);

  const onTab = (t: Tab) => {
    const base = `/admin/mla/${encodeURIComponent(pid)}`;
    window.history.replaceState(null, "", t === "overview" ? base : `${base}/${t}`);
  };

  if (!data) {
    return (
      <main className="adm grid min-h-screen place-items-center p-6 text-center">
        <div>
          <p className="adm-muted">{error || "Loading the dashboard…"}</p>
          <Link href="/admin/overview" className="adm-btn mt-4">Back to overview</Link>
        </div>
      </main>
    );
  }
  const v = data.viewing;
  const banner = (
    <div className="flex shrink-0 flex-wrap items-center gap-x-4 gap-y-1 rounded-[12px] bg-[#1e3a8a] px-4 py-1.5 text-[13px] text-[#e0e7ff]" role="note">
      <span><b className="text-white">Viewing as admin:</b> {title(v.name)}{v.seat ? `, ${v.seat.replace(/-(.*)$/, (_, n) => `-${title(n)}`)}` : ""} · {v.state}</span>
      <span className="rounded-full bg-[rgba(255,255,255,.16)] px-2 py-0.5 text-[11.5px] font-semibold">Read-only</span>
      <Link href="/admin/overview" className="ml-auto font-semibold text-white hover:underline">← Back to overview</Link>
    </div>
  );
  return <MlaDashboard key={pid} data={data} banner={banner} initialTab={initialTab} onTabChange={onTab} onClose={() => goFresh("/admin/overview")} />;
}
