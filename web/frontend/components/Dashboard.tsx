"use client";
import { useCallback, useEffect, useState, type FormEvent } from "react";

import { ApiError, apiGet, apiPost } from "@/lib/api";
import { goFresh, toSignIn } from "@/lib/nav";
import { AuthShell } from "./AuthPage";
import type { DashData, Sync } from "@/lib/dash";
import MlaDashboard from "./MlaDashboard";
import { Alert, Arrow, ParliamentIcon, PasswordField } from "./ui";

type Me =
  | { role: "admin"; username: string }
  | { role: "leader"; full_name: string }
  | { role: "user"; username: string; full_name: string; rep_role: "mla" | "mp"; must_change: boolean };

async function logoutTo() {
  try { await apiPost("/api/auth/logout"); } catch {}
  goFresh("/");
}

export function TopBar({ name, onLogout }: { name?: string; onLogout?: () => void }) {
  return (
    <header className="border-b border-[#1b2b45] bg-[#0f1c33] text-white">
      <div className="mx-auto flex h-14 max-w-[1180px] items-center gap-3 px-5">
        <ParliamentIcon className="h-7 w-7 text-[#93b4e8]" />
        <span className="font-serif text-[16px] font-bold tracking-[.04em]">ELECTION INSIGHT PORTAL</span>
        <span className="ml-auto text-[13.5px] text-[#cbd5e1]">{name}</span>
        {onLogout && <button onClick={onLogout} className="h-9 rounded-md border border-[rgba(203,213,225,.4)] px-3 text-[13.5px] font-semibold hover:bg-[rgba(255,255,255,.08)]">Log out</button>}
      </div>
    </header>
  );
}

function ChangePassword({ onDone, onLogout }: { onDone: () => void; onLogout: () => void }) {
  const [pw, setPw] = useState("");
  const [pw2, setPw2] = useState("");
  const [err, setErr] = useState("");
  const [busy, setBusy] = useState(false);
  async function submit(e: FormEvent) {
    e.preventDefault();
    setErr("");
    if (pw.length < 8 || !/[A-Za-z]/.test(pw) || !/\d/.test(pw)) return setErr("At least 8 characters with a letter and a number.");
    if (pw !== pw2) return setErr("The passwords do not match.");
    setBusy(true);
    try {
      await apiPost("/api/auth/change-password", { password: pw, confirm: pw2 });
      onDone();
    } catch (x) { setErr(x instanceof ApiError ? x.message : "Could not reach the server."); setBusy(false); }
  }
  return (
    <AuthShell>
      <form onSubmit={submit} noValidate className="pt-[var(--gap)]">
        <h1 className="t-title text-[24px]">Choose a new password</h1>
        <p className="t-muted mt-1 text-[14px]">Your password was reset by the administrator. Choose your own password to continue.</p>
        <div className="mt-4 grid gap-3.5">
          <PasswordField label="New password" value={pw} onChange={setPw} autoComplete="new-password" />
          <PasswordField label="Confirm new password" value={pw2} onChange={setPw2} autoComplete="new-password" hint="At least 8 characters with a letter and a number" />
        </div>
        <div aria-live="polite">{err && <div className="mt-3"><Alert>{err}</Alert></div>}</div>
        <button type="submit" disabled={busy} className="btn-primary mt-5 w-full">{busy ? "Saving…" : <>Save password <Arrow /></>}</button>
        <p className="mt-3 text-center text-[13.5px]"><button type="button" onClick={onLogout} className="t-link">Log out</button></p>
      </form>
    </AuthShell>
  );
}

export default function Dashboard() {
  const [me, setMe] = useState<Me | null>(null);
  const [data, setData] = useState<DashData | null>(null);
  const [noData, setNoData] = useState("");
  const [reload, setReload] = useState(0);
  const [welcome, setWelcome] = useState(false);
  const [sync, setSync] = useState<Omit<Sync, "onRefresh">>({ at: null, busy: false, failed: false });

  // re-read the dashboard from the database: on a timer (interval set by the server) and on demand
  const refresh = useCallback(async () => {
    setSync((s) => ({ ...s, busy: true }));
    try {
      const d = await apiGet<DashData>("/api/me/dashboard");
      setData(d);
      setSync({ at: new Date(), busy: false, failed: false });
    } catch (e) {
      if (e instanceof ApiError && e.status === 401) return toSignIn();
      setSync((s) => ({ ...s, busy: false, failed: true }));
    }
  }, []);
  const every = data?.meta.refresh_seconds;
  useEffect(() => {
    if (!every) return;
    const id = setInterval(() => { if (document.visibilityState === "visible") refresh(); }, every * 1000);
    const back = () => { if (document.visibilityState === "visible") refresh(); };   // catch up when the tab comes back
    document.addEventListener("visibilitychange", back);
    return () => { clearInterval(id); document.removeEventListener("visibilitychange", back); };
  }, [every, refresh]);

  useEffect(() => {
    let live = true;
    apiGet<Me>("/api/auth/me").then((m) => {
      if (!live) return;
      if (m.role === "admin") return goFresh("/admin/overview");
      if (m.role === "leader") return goFresh("/leader");
      setMe(m);
      try {
        if (sessionStorage.getItem("welcome")) { sessionStorage.removeItem("welcome"); setWelcome(true); }  // once, after sign-up
      } catch {}
      if (m.role !== "user" || m.must_change) return;
      apiGet<DashData>("/api/me/dashboard").then((d) => {
        if (live) { setData(d); setSync({ at: new Date(), busy: false, failed: false }); }
      }, (e) => {
        if (!live) return;
        if (e instanceof ApiError && e.status === 401) toSignIn();
        else setNoData(e instanceof ApiError && e.status === 403 ? "No election records are linked to this account yet." : "Could not load your records. Please reload the page.");
      });
    }, () => toSignIn());
    return () => { live = false; };
  }, [reload]);

  const logout = () => logoutTo();

  if (!me) return <main className="adm grid min-h-screen place-items-center" aria-busy="true"><p className="adm-muted">Loading…</p></main>;
  if (me.role !== "user") return null;
  if (me.must_change) return <ChangePassword onDone={() => { setMe(null); setReload((n) => n + 1); }} onLogout={logout} />;

  const welcomeBar = welcome && (
    <div className="fixed bottom-6 left-1/2 z-50 flex w-[min(560px,92vw)] -translate-x-1/2 items-center gap-3 rounded-lg border border-[#2f5a3c] bg-[#123326] px-4 py-2.5 text-[14px] text-[#bbf7d0] shadow-xl" role="status">
      <span className="flex-1">Welcome! Next time sign in with your email and password.</span>
      <button className="adm-btn ghost h-8" onClick={() => setWelcome(false)} aria-label="Dismiss message">Close</button>
    </div>
  );
  if (data) return <>{welcomeBar}<MlaDashboard data={data} sync={{ ...sync, onRefresh: refresh }} onLogout={logout} /></>;
  return (
    <div className="adm min-h-screen">
      {welcomeBar}
      <main className="mx-auto max-w-[1180px] px-5 py-10">
        {noData ? <Alert kind="info">{noData}</Alert> : <p className="adm-muted" aria-busy="true">Loading your dashboard…</p>}
      </main>
    </div>
  );
}
