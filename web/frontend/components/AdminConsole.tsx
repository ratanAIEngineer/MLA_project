"use client";
import Link from "next/link";
import { useEffect, useRef, useState, type ReactNode } from "react";

import { ApiError, apiGet, apiPost } from "@/lib/api";
import { goFresh, toSignIn } from "@/lib/nav";
import { title } from "@/lib/format";
import { Alert } from "./ui";

type PersonInfo = { person_id: string; name: string; seat: string | null; party: string | null; years_won: number[] };
type User = {
  id: number; username: string; full_name: string; email: string; role: "mla" | "mp"; state: string; constituency: string;
  status: "active" | "disabled"; must_change: boolean; created_at: string; last_login_at: string | null; person: PersonInfo | null;
};
type UserList = { total: number; page: number; pages: number; rows: User[] };
type Summary = { admin: string; counts: { active: number; disabled: number } };
type Activity = { page: number; pages: number; rows: { at: string; actor: string; action: string; target: string | null; ip: string | null }[] };
export type View = "accounts" | "activity";

const when = (s: string | null) => (s ? s.replace("T", " ").slice(0, 16) + " UTC" : "—");
const ACTION_LABEL: Record<string, string> = {
  signup: "Created account", delete_account: "Deleted account", reset_password: "Reset password",
  disable: "Disabled", enable: "Enabled", login: "Signed in", admin_login: "Admin signed in", view_dashboard: "Viewed dashboard", view_mla: "Viewed MLA dashboard", export_seats: "Downloaded seat list",
  change_password: "Changed password",
  leader_login: "Leader signed in", leader_change_password: "Leader changed password", leader_view_report: "Leader viewed report",
  leader_download_pdf: "Leader downloaded PDF", leader_download_csv: "Leader downloaded CSV", leader_compare: "Leader compared MLAs",
  leader_watch_add: "Leader added to watchlist", leader_watch_remove: "Leader removed from watchlist",
  leader_create: "Created leader", leader_states: "Changed leader states", leader_disable: "Disabled leader",
  leader_enable: "Enabled leader", leader_reset_password: "Reset leader password", leader_delete: "Deleted leader",
};

export function Modal({ title: t, onClose, children }: { title: string; onClose: () => void; children: ReactNode }) {
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    ref.current?.querySelector<HTMLElement>("input, textarea, button")?.focus();
    const esc = (e: KeyboardEvent) => { if (e.key === "Escape") onClose(); };
    window.addEventListener("keydown", esc);
    return () => window.removeEventListener("keydown", esc);
  }, [onClose]);
  return (
    <div className="fixed inset-0 z-50 grid place-items-center bg-[rgba(15,28,51,.55)] p-4" onMouseDown={(e) => { if (e.target === e.currentTarget) onClose(); }}>
      <div ref={ref} role="dialog" aria-modal="true" aria-labelledby="modal-title" className="w-full max-w-[560px] rounded-[12px] bg-white p-6 shadow-2xl">
        <h2 id="modal-title" className="text-[19px] font-bold text-[#111827]">{t}</h2>
        {children}
      </div>
    </div>
  );
}

function PersonCell({ u }: { u: User }) {
  if (!u.person) return <span className="text-[#6b7280]">Not linked</span>;
  return (
    <div>
      <div className="font-semibold text-[#111827]">{title(u.person.name)}</div>
      <div className="text-[12.5px] text-[#4b5563]">{u.person.seat ?? "—"}{u.person.party ? ` · ${u.person.party}` : ""}</div>
      <div className="text-[12px] text-[#6b7280]">Won {u.person.years_won.join(", ") || "—"}</div>
    </div>
  );
}

function StatusChip({ s, mustChange }: { s: User["status"]; mustChange?: boolean }) {
  const cls = s === "active" ? "border-[#86efac] bg-[#f0fdf4] text-[#166534]" : "border-[#d1d5db] bg-[#f3f4f6] text-[#4b5563]";
  return (
    <span className={`whitespace-nowrap rounded-full border px-2 py-0.5 text-[12px] font-semibold ${cls}`}>
      {s === "active" ? "Active" : "Disabled"}{mustChange && s === "active" ? " · must change password" : ""}
    </span>
  );
}

function DeleteDialog({ u, onClose, onDone }: { u: User; onClose: () => void; onDone: (msg: string) => void }) {
  const [err, setErr] = useState("");
  const [busy, setBusy] = useState(false);
  async function del() {
    setBusy(true); setErr("");
    try {
      await apiPost(`/api/admin/users/${u.id}/delete`);
      onDone(`Account of ${u.full_name} deleted. That person can now sign up again.`);
    } catch (e) { setErr(e instanceof ApiError ? e.message : "Could not delete."); setBusy(false); }
  }
  return (
    <Modal title="Delete this account?" onClose={onClose}>
      <p className="mt-2 text-[14px] text-[#374151]">
        The account <b>{u.username}</b> ({u.email}) for <b>{u.full_name}</b> is removed and signed out. This frees that person, so the real representative can sign up. This cannot be undone.
      </p>
      {err && <div className="mt-3"><Alert>{err}</Alert></div>}
      <div className="mt-5 flex justify-end gap-3">
        <button className="btn-secondary" onClick={onClose}>Cancel</button>
        <button className="btn-sm-danger" disabled={busy} onClick={del}>{busy ? "Deleting…" : "Delete account"}</button>
      </div>
    </Modal>
  );
}

function ResetDialog({ u, onClose, onDone }: { u: User; onClose: () => void; onDone: () => void }) {
  const [temp, setTemp] = useState("");
  const [err, setErr] = useState("");
  const [busy, setBusy] = useState(false);
  async function reset() {
    setBusy(true); setErr("");
    try {
      const r = await apiPost<{ temp_password: string }>(`/api/admin/users/${u.id}/reset-password`);
      setTemp(r.temp_password);
      onDone();
    } catch (e) { setErr(e instanceof ApiError ? e.message : "Could not reset."); } finally { setBusy(false); }
  }
  return (
    <Modal title={temp ? `Temporary password for ${u.full_name}` : "Reset password?"} onClose={() => { setTemp(""); onClose(); }}>
      {temp ? (
        <>
          <p className="mt-2 text-[14px] text-[#374151]">Give this to <b>{u.full_name}</b> ({u.username}) privately. It is shown only now.</p>
          <div className="mt-3 rounded-md border border-[#bfdbfe] bg-[#eff6ff] px-4 py-3 font-mono text-[20px] font-bold tracking-[.06em] text-[#1e3a8a]">{temp}</div>
          <p className="mt-2 text-[13px] text-[#6b7280]">The user must change it at next sign-in</p>
          <div className="mt-5 flex justify-end"><button className="btn-primary" onClick={() => { setTemp(""); onClose(); }}>Done</button></div>
        </>
      ) : (
        <>
          <p className="mt-2 text-[14px] text-[#374151]">This makes a temporary password for <b>{u.full_name}</b>. Their current password stops working and they are signed out everywhere.</p>
          {err && <div className="mt-3"><Alert>{err}</Alert></div>}
          <div className="mt-5 flex justify-end gap-3">
            <button className="btn-secondary" onClick={onClose}>Cancel</button>
            <button className="btn-sm-primary" disabled={busy} onClick={reset}>{busy ? "Resetting…" : "Reset password"}</button>
          </div>
        </>
      )}
    </Modal>
  );
}

/** Accounts and Activity log panels of the super admin console (the shell around them checks the admin session). */
export default function AdminConsole({ view }: { view: View }) {
  const [summary, setSummary] = useState<Summary | null>(null);
  const [list, setList] = useState<UserList | null>(null);
  const [activity, setActivity] = useState<Activity | null>(null);
  const [page, setPage] = useState(1);
  const [q, setQ] = useState("");
  const [qInput, setQInput] = useState("");
  const [refresh, setRefresh] = useState(0);
  const [msg, setMsg] = useState<{ kind: "success" | "error"; text: string } | null>(null);
  const [dialog, setDialog] = useState<null | { kind: "delete" | "reset"; u: User }>(null);
  const [busyId, setBusyId] = useState<number | null>(null);

  const fail = (e: unknown) => {
    if (e instanceof ApiError && e.status === 401) return toSignIn();
    if (e instanceof ApiError && e.status === 403 && e.message === "Not allowed") return goFresh("/dashboard");
    setMsg({ kind: "error", text: e instanceof ApiError ? e.message : "Could not reach the server." });
  };

  useEffect(() => {
    let live = true;
    apiGet<Summary>("/api/admin/summary").then((s) => { if (live) setSummary(s); }, () => {});
    if (view === "activity") {
      apiGet<Activity>(`/api/admin/activity?page=${page}`).then((a) => { if (live) setActivity(a); }, fail);
    } else {
      apiGet<UserList>(`/api/admin/users?q=${encodeURIComponent(q)}&page=${page}`).then((l) => { if (live) setList(l); }, fail);
    }
    return () => { live = false; };
  }, [view, page, q, refresh]);

  const done = (text: string) => { setDialog(null); setMsg({ kind: "success", text }); setRefresh((n) => n + 1); };

  async function act(u: User, action: "disable" | "enable") {
    setBusyId(u.id); setMsg(null);
    try {
      await apiPost(`/api/admin/users/${u.id}/${action}`);
      done({ disable: `${u.full_name} disabled.`, enable: `${u.full_name} enabled.` }[action]);
    } catch (e) { fail(e); } finally { setBusyId(null); }
  }

  const pager = view === "activity" ? activity : list;
  const th = "px-3 py-2.5 text-left text-[12px] font-semibold uppercase tracking-[.05em] text-[#6b7280]";
  const td = "px-3 py-3 align-top";

  return (
    <div className="adm-scroll min-h-0 flex-1 overflow-auto">
        <main>
          <div className="mb-4 flex flex-wrap items-end justify-between gap-3">
            <div>
              <p className="text-[13.5px] text-[#6b7280]">
                {view === "accounts" ? `${summary ? `${summary.counts.active} active, ${summary.counts.disabled} disabled. ` : ""}Each account sees only its own records. Delete an account to free that person for the real representative.`
                  : "Every sign-up, sign-in, reset, disable, enable and delete."}
              </p>
            </div>
            {view !== "activity" && (
              <form className="flex gap-2" onSubmit={(e) => { e.preventDefault(); setQ(qInput.trim()); setPage(1); }}>
                <label htmlFor="user-q" className="sr-only">Search users</label>
                <input id="user-q" className="field w-[240px]" placeholder="Name, email, username" value={qInput} onChange={(e) => setQInput(e.target.value)} maxLength={80} />
                <button className="btn-primary" type="submit">Search</button>
              </form>
            )}
          </div>

          <div aria-live="polite">{msg && <div className="mb-4"><Alert kind={msg.kind}>{msg.text}</Alert></div>}</div>

          {view === "activity" ? (
            <div className="card overflow-x-auto">
              <table className="w-full min-w-[640px] text-[13.5px]">
                <thead className="border-b border-[#e5e7eb]"><tr><th className={th}>Time</th><th className={th}>Who</th><th className={th}>Action</th><th className={th}>Target</th><th className={th}>IP</th></tr></thead>
                <tbody>
                  {activity?.rows.map((r, i) => (
                    <tr key={i} className="border-b border-[#f3f4f6]">
                      <td className="px-3 py-2.5 tabular-nums text-[#4b5563]">{when(r.at)}</td>
                      <td className="px-3 py-2.5 font-medium">{r.actor}</td>
                      <td className="px-3 py-2.5">{ACTION_LABEL[r.action] ?? r.action}</td>
                      <td className="px-3 py-2.5">{r.target ?? "—"}</td>
                      <td className="px-3 py-2.5 text-[#6b7280]">{r.ip ?? "—"}</td>
                    </tr>
                  ))}
                  {activity && activity.rows.length === 0 && <tr><td colSpan={5} className="px-3 py-8 text-center text-[#6b7280]">No activity yet.</td></tr>}
                  {!activity && <tr><td colSpan={5} className="px-3 py-8 text-center text-[#6b7280]">Loading…</td></tr>}
                </tbody>
              </table>
            </div>
          ) : (
            <div className="card overflow-x-auto">
              <table className="w-full min-w-[860px] text-[13.5px]">
                <thead className="border-b border-[#e5e7eb]">
                  <tr>
                    <th className={th}>Account</th><th className={th}>Role · seat</th><th className={th}>Linked person</th>
                    <th className={th}>Created · last sign-in</th><th className={th}>Status</th><th className={`${th} text-right`}>Actions</th>
                  </tr>
                </thead>
                <tbody>
                  {list?.rows.map((u) => (
                    <tr key={u.id} className="border-b border-[#f3f4f6]">
                      <td className={td}>
                        <div className="font-semibold text-[#111827]">{title(u.full_name)}</div>
                        <div className="text-[12.5px] text-[#4b5563]">{u.email}</div>
                        <div className="text-[12px] text-[#6b7280]">@{u.username}</div>
                      </td>
                      <td className={td}>
                        <div className="font-medium">{u.role.toUpperCase()} · {u.state}</div>
                        <div className="text-[12.5px] text-[#4b5563]">{u.constituency}</div>
                      </td>
                      <td className={td}><PersonCell u={u} /></td>
                      <td className={td}>
                        <div className="tabular-nums text-[#4b5563]">{when(u.created_at)}</div>
                        <div className="tabular-nums text-[12px] text-[#6b7280]">{when(u.last_login_at)}</div>
                      </td>
                      <td className={td}><StatusChip s={u.status} mustChange={u.must_change} /></td>
                      <td className={`${td} text-right`}>
                        <div className="flex flex-wrap justify-end gap-2">
                          {u.person && u.role === "mla"
                            ? <Link className="btn-sm-primary" href={`/admin/mla/${encodeURIComponent(u.person.person_id)}`}>View dashboard</Link>
                            : <button className="btn-sm-primary" disabled>View dashboard</button>}
                          <button className="btn-secondary" onClick={() => setDialog({ kind: "reset", u })}>Reset password</button>
                          {u.status === "disabled"
                            ? <button className="btn-secondary" disabled={busyId === u.id} onClick={() => act(u, "enable")}>Enable</button>
                            : <button className="btn-secondary" disabled={busyId === u.id} onClick={() => act(u, "disable")}>Disable</button>}
                          <button className="btn-sm-danger" onClick={() => setDialog({ kind: "delete", u })}>Delete</button>
                        </div>
                      </td>
                    </tr>
                  ))}
                  {list && list.rows.length === 0 && <tr><td colSpan={6} className="px-3 py-10 text-center text-[#6b7280]">No accounts yet.</td></tr>}
                  {!list && <tr><td colSpan={6} className="px-3 py-10 text-center text-[#6b7280]">Loading…</td></tr>}
                </tbody>
              </table>
            </div>
          )}

          {pager && (
            <div className="mt-3 flex items-center justify-between text-[13.5px] text-[#6b7280]">
              <span>Page {pager.page} of {pager.pages}{view !== "activity" && list ? ` · ${list.total} total` : ""}</span>
              <div className="flex gap-2">
                <button className="btn-secondary" disabled={page <= 1} onClick={() => setPage((p) => p - 1)}>Previous</button>
                <button className="btn-secondary" disabled={page >= pager.pages} onClick={() => setPage((p) => p + 1)}>Next</button>
              </div>
            </div>
          )}
        </main>

      {dialog?.kind === "delete" && <DeleteDialog u={dialog.u} onClose={() => setDialog(null)} onDone={done} />}
      {dialog?.kind === "reset" && <ResetDialog u={dialog.u} onClose={() => setDialog(null)} onDone={() => setRefresh((n) => n + 1)} />}
    </div>
  );
}

