"use client";
import { useEffect, useState, type FormEvent } from "react";

import { ApiError, apiGet, apiPost } from "@/lib/api";
import { toSignIn } from "@/lib/nav";
import { Modal } from "../AdminConsole";
import { Alert } from "../ui";

type Leader = {
  id: number; full_name: string; email: string; status: "active" | "disabled"; must_change: boolean;
  states: string[]; all_states: boolean; created_at: string; last_login_at: string | null;
};
type List = { states: string[]; rows: Leader[] };
const when = (s: string | null) => (s ? s.replace("T", " ").slice(0, 16) + " UTC" : "—");

/** The states picker: "All" or one or more of the states. */
function StatePick({ all, value, onChange }: { all: string[]; value: string[]; onChange: (v: string[]) => void }) {
  const isAll = value.includes("All");
  const flip = (s: string) => onChange(value.includes(s) ? value.filter((x) => x !== s) : [...value.filter((x) => x !== "All"), s]);
  return (
    <fieldset className="flex flex-wrap gap-2">
      <legend className="mb-1.5 text-[13px] font-semibold text-[#374151]">Allowed states</legend>
      <label className={`adm-chip cursor-pointer ${isAll ? "on" : ""}`}><input type="checkbox" className="mr-1.5" checked={isAll} onChange={() => onChange(isAll ? [] : ["All"])} />All states</label>
      {all.map((s) => (
        <label key={s} className={`adm-chip cursor-pointer ${value.includes(s) ? "on" : ""}`}>
          <input type="checkbox" className="mr-1.5" disabled={isAll} checked={!isAll && value.includes(s)} onChange={() => flip(s)} />{s}
        </label>
      ))}
    </fieldset>
  );
}

function TempBox({ name, temp, onDone }: { name: string; temp: string; onDone: () => void }) {
  return (
    <>
      <p className="mt-2 text-[14px] text-[#374151]">Give this to <b>{name}</b> privately. It is shown only now and is not stored.</p>
      <div className="mt-3 rounded-md border border-[#bfdbfe] bg-[#eff6ff] px-4 py-3 font-mono text-[20px] font-bold tracking-[.06em] text-[#1e3a8a]" data-testid="temp-password">{temp}</div>
      <p className="mt-2 text-[13px] text-[#6b7280]">The leader must choose a new password at first sign-in.</p>
      <div className="mt-5 flex justify-end"><button className="btn-primary" onClick={onDone}>Done</button></div>
    </>
  );
}

function CreateDialog({ states, onClose, onMade }: { states: string[]; onClose: () => void; onMade: () => void }) {
  const [name, setName] = useState("");
  const [email, setEmail] = useState("");
  const [pick, setPick] = useState<string[]>([]);
  const [err, setErr] = useState("");
  const [busy, setBusy] = useState(false);
  const [temp, setTemp] = useState("");
  async function submit(e: FormEvent) {
    e.preventDefault();
    setErr("");
    if (name.trim().length < 3) return setErr("Enter the leader's full name.");
    if (!/^\S+@\S+\.\S+$/.test(email.trim())) return setErr("Enter a valid email address.");
    if (!pick.length) return setErr("Choose at least one state, or All states.");
    setBusy(true);
    try {
      const r = await apiPost<{ temp_password: string }>("/api/admin/leaders", { full_name: name.trim(), email: email.trim(), states: pick });
      setTemp(r.temp_password);
      onMade();
    } catch (x) { setErr(x instanceof ApiError ? x.message : "Could not create the leader."); } finally { setBusy(false); }
  }
  return (
    <Modal title={temp ? `Temporary password for ${name.trim()}` : "Add a leader"} onClose={() => { setTemp(""); onClose(); }}>
      {temp ? <TempBox name={name.trim()} temp={temp} onDone={() => { setTemp(""); onClose(); }} /> : (
        <form onSubmit={submit} noValidate className="mt-3 grid gap-3">
          <label className="grid gap-1 text-[13px] font-semibold text-[#374151]">Full name
            <input className="field" value={name} onChange={(e) => setName(e.target.value)} maxLength={120} autoComplete="off" />
          </label>
          <label className="grid gap-1 text-[13px] font-semibold text-[#374151]">Email
            <input className="field" type="email" value={email} onChange={(e) => setEmail(e.target.value)} maxLength={254} autoComplete="off" />
          </label>
          <StatePick all={states} value={pick} onChange={setPick} />
          {err && <Alert>{err}</Alert>}
          <div className="mt-2 flex justify-end gap-3">
            <button type="button" className="btn-secondary" onClick={onClose}>Cancel</button>
            <button type="submit" className="btn-sm-primary" disabled={busy}>{busy ? "Creating…" : "Create leader"}</button>
          </div>
        </form>
      )}
    </Modal>
  );
}

function StatesDialog({ x, states, onClose, onDone }: { x: Leader; states: string[]; onClose: () => void; onDone: () => void }) {
  const [pick, setPick] = useState<string[]>(x.all_states ? ["All"] : x.states);
  const [err, setErr] = useState("");
  async function save() {
    try { await apiPost(`/api/admin/leaders/${x.id}/states`, { states: pick }); onDone(); onClose(); }
    catch (e) { setErr(e instanceof ApiError ? e.message : "Could not save."); }
  }
  return (
    <Modal title={`States for ${x.full_name}`} onClose={onClose}>
      <div className="mt-3"><StatePick all={states} value={pick} onChange={setPick} /></div>
      {err && <div className="mt-3"><Alert>{err}</Alert></div>}
      <div className="mt-5 flex justify-end gap-3">
        <button className="btn-secondary" onClick={onClose}>Cancel</button>
        <button className="btn-sm-primary" disabled={!pick.length} onClick={save}>Save states</button>
      </div>
    </Modal>
  );
}

function ResetDialog({ x, onClose }: { x: Leader; onClose: () => void }) {
  const [temp, setTemp] = useState("");
  const [err, setErr] = useState("");
  async function reset() {
    try { setTemp((await apiPost<{ temp_password: string }>(`/api/admin/leaders/${x.id}/reset-password`)).temp_password); }
    catch (e) { setErr(e instanceof ApiError ? e.message : "Could not reset."); }
  }
  return (
    <Modal title={temp ? `Temporary password for ${x.full_name}` : "Reset password?"} onClose={() => { setTemp(""); onClose(); }}>
      {temp ? <TempBox name={x.full_name} temp={temp} onDone={() => { setTemp(""); onClose(); }} /> : (
        <>
          <p className="mt-2 text-[14px] text-[#374151]">This makes a temporary password for <b>{x.full_name}</b>. Their current password stops working and they are signed out.</p>
          {err && <div className="mt-3"><Alert>{err}</Alert></div>}
          <div className="mt-5 flex justify-end gap-3">
            <button className="btn-secondary" onClick={onClose}>Cancel</button>
            <button className="btn-sm-primary" onClick={reset}>Reset password</button>
          </div>
        </>
      )}
    </Modal>
  );
}

/** Admin > Leaders: the only place leader accounts are made. */
export default function Leaders() {
  const [list, setList] = useState<List | null>(null);
  const [n, setN] = useState(0);
  const [msg, setMsg] = useState<{ kind: "success" | "error"; text: string } | null>(null);
  const [dialog, setDialog] = useState<{ kind: "create" } | { kind: "states" | "reset" | "delete"; x: Leader } | null>(null);
  useEffect(() => {
    apiGet<List>("/api/admin/leaders").then(setList, (e) => { if (e instanceof ApiError && e.status === 401) toSignIn(); });
  }, [n]);
  const reload = () => setN((v) => v + 1);
  async function act(x: Leader, what: "disable" | "enable" | "delete") {
    try {
      await apiPost(`/api/admin/leaders/${x.id}/${what}`);
      setMsg({ kind: "success", text: `${x.full_name}: ${what === "delete" ? "deleted" : what + "d"}.` });
      setDialog(null);
      reload();
    } catch (e) { setMsg({ kind: "error", text: e instanceof ApiError ? e.message : "Could not do that." }); }
  }
  const th = "px-3 py-2.5 text-left text-[12px] font-semibold uppercase tracking-[.05em] text-[#6b7280]";
  const td = "px-3 py-3 align-top";
  return (
    <div className="adm-scroll min-h-0 flex-1 overflow-auto">
      <main>
        <div className="mb-4 flex flex-wrap items-end justify-between gap-3">
          <p className="text-[13.5px] text-[#6b7280]">Leaders can open the prediction report of any MLA in their allowed states. They never see account data. There is no self sign-up for leaders.</p>
          <button className="btn-primary" onClick={() => setDialog({ kind: "create" })}>Add leader</button>
        </div>
        <div aria-live="polite">{msg && <div className="mb-4"><Alert kind={msg.kind}>{msg.text}</Alert></div>}</div>
        <div className="card overflow-x-auto">
          <table className="w-full min-w-[860px] text-[13.5px]">
            <thead className="border-b border-[#e5e7eb]"><tr>
              <th className={th}>Leader</th><th className={th}>Allowed states</th><th className={th}>Created · last sign-in</th>
              <th className={th}>Status</th><th className={`${th} text-right`}>Actions</th>
            </tr></thead>
            <tbody>
              {list?.rows.map((x) => (
                <tr key={x.id} className="border-b border-[#f3f4f6]">
                  <td className={td}><div className="font-semibold text-[#111827]">{x.full_name}</div><div className="text-[12.5px] text-[#4b5563]">{x.email}</div></td>
                  <td className={td}>{x.all_states ? "All states" : x.states.join(", ") || "—"}</td>
                  <td className={td}><div className="tabular-nums text-[#4b5563]">{when(x.created_at)}</div><div className="tabular-nums text-[12px] text-[#6b7280]">{when(x.last_login_at)}</div></td>
                  <td className={td}><span className={`adm-chip ${x.status === "active" ? "on" : ""}`}>{x.status === "active" ? "Active" : "Disabled"}{x.must_change && x.status === "active" ? " · must change password" : ""}</span></td>
                  <td className={`${td} text-right`}>
                    <div className="flex flex-wrap justify-end gap-2">
                      <button className="btn-secondary" onClick={() => setDialog({ kind: "states", x })}>Change states</button>
                      <button className="btn-secondary" onClick={() => setDialog({ kind: "reset", x })}>Reset password</button>
                      {x.status === "disabled"
                        ? <button className="btn-secondary" onClick={() => act(x, "enable")}>Enable</button>
                        : <button className="btn-secondary" onClick={() => act(x, "disable")}>Disable</button>}
                      <button className="btn-sm-danger" onClick={() => setDialog({ kind: "delete", x })}>Delete</button>
                    </div>
                  </td>
                </tr>
              ))}
              {list && !list.rows.length && <tr><td colSpan={5} className="px-3 py-10 text-center text-[#6b7280]">No leaders yet. Use Add leader.</td></tr>}
              {!list && <tr><td colSpan={5} className="px-3 py-10 text-center text-[#6b7280]">Loading…</td></tr>}
            </tbody>
          </table>
        </div>
      </main>
      {dialog?.kind === "create" && list && <CreateDialog states={list.states} onClose={() => setDialog(null)} onMade={reload} />}
      {dialog?.kind === "states" && list && <StatesDialog x={dialog.x} states={list.states} onClose={() => setDialog(null)} onDone={reload} />}
      {dialog?.kind === "reset" && <ResetDialog x={dialog.x} onClose={() => { setDialog(null); reload(); }} />}
      {dialog?.kind === "delete" && (
        <Modal title="Delete this leader?" onClose={() => setDialog(null)}>
          <p className="mt-2 text-[14px] text-[#374151]">The leader account <b>{dialog.x.full_name}</b> ({dialog.x.email}) is removed and signed out. This cannot be undone.</p>
          <div className="mt-5 flex justify-end gap-3">
            <button className="btn-secondary" onClick={() => setDialog(null)}>Cancel</button>
            <button className="btn-sm-danger" onClick={() => act(dialog.x, "delete")}>Delete leader</button>
          </div>
        </Modal>
      )}
    </div>
  );
}
