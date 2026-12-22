"use client";
import { useId, useState, type ReactNode } from "react";

type IconProps = { className?: string };
const base = { fill: "none", stroke: "currentColor", strokeWidth: 1.8, strokeLinecap: "round" as const, strokeLinejoin: "round" as const };

export function ParliamentIcon({ className = "h-9 w-9" }: IconProps) {
  return (
    <svg viewBox="0 0 40 40" className={className} aria-hidden="true" {...base} strokeWidth={1.6}>
      <path d="M20 5v4" />
      <path d="M20 5l5 2-5 2" />
      <path d="M10 17a10 7 0 0 1 20 0" />
      <path d="M6 17h28" />
      <path d="M9 17v13M14 17v13M20 17v13M26 17v13M31 17v13" />
      <path d="M5 30h30M3 34h34" />
    </svg>
  );
}
/** Solid classical building (pediment, columns, steps) for the sidebar brand. No flag or emblem. */
export function HallIcon({ className = "h-16 w-16" }: IconProps) {
  return (
    <svg viewBox="0 0 64 64" className={className} aria-hidden="true" fill="currentColor">
      <path d="M32 4L4 19v4h56v-4z" />
      <path d="M32 9.5L13 19h38z" fill="#0b3d2e" opacity=".35" />
      <rect x="6" y="25" width="52" height="4" rx="1" />
      <rect x="9" y="31" width="6" height="19" rx="1.2" /><rect x="19.5" y="31" width="6" height="19" rx="1.2" />
      <rect x="29" y="31" width="6" height="19" rx="1.2" /><rect x="38.5" y="31" width="6" height="19" rx="1.2" />
      <rect x="49" y="31" width="6" height="19" rx="1.2" />
      <rect x="5" y="51" width="54" height="3.5" rx="1" /><rect x="2" y="56" width="60" height="4" rx="1" />
    </svg>
  );
}
export function PersonIcon({ className = "h-5 w-5" }: IconProps) {
  return <svg viewBox="0 0 24 24" className={className} aria-hidden="true" {...base}><circle cx="12" cy="8" r="4" /><path d="M4 21c1.5-4 4.5-6 8-6s6.5 2 8 6" /></svg>;
}
export function MailIcon({ className = "h-5 w-5" }: IconProps) {
  return <svg viewBox="0 0 24 24" className={className} aria-hidden="true" {...base}><rect x="3" y="5" width="18" height="14" rx="2" /><path d="m3 7 9 6 9-6" /></svg>;
}
export function EyeIcon({ off, className = "h-5 w-5" }: IconProps & { off?: boolean }) {
  return (
    <svg viewBox="0 0 24 24" className={className} aria-hidden="true" {...base}>
      <path d="M2 12s3.5-7 10-7 10 7 10 7-3.5 7-10 7S2 12 2 12z" />
      <circle cx="12" cy="12" r="3" />
      {off && <path d="M4 4l16 16" />}
    </svg>
  );
}
export function LockIcon({ className = "h-[18px] w-[18px]" }: IconProps) {
  return <svg viewBox="0 0 24 24" className={className} aria-hidden="true" {...base}><rect x="5" y="11" width="14" height="10" rx="2" /><path d="M8 11V7a4 4 0 0 1 8 0v4" /></svg>;
}
/** Outline building with dome and columns: the portal mark (gold in the auth pages). */
export function BuildingIcon({ className = "h-8 w-8" }: IconProps) {
  return (
    <svg viewBox="0 0 40 40" className={className} aria-hidden="true" {...base} strokeWidth={1.5}>
      <path d="M20 4v3" /><path d="M12 14a8 6 0 0 1 16 0" /><path d="M8 14h24" /><path d="M10 14v2h20v-2" />
      <path d="M11 16v14M15.5 16v14M20 16v14M24.5 16v14M29 16v14" /><path d="M7 30h26M5 34h30" />
    </svg>
  );
}
export const Arrow = () => <span aria-hidden="true">→</span>;

/** Label + input + inline error, wired up for screen readers. The icon sits at the left (give the input pl-10). */
export function Field({ label, error, hint, icon, children }: {
  label: string; error?: string; hint?: string; icon?: ReactNode;
  children: (p: { id: string; "aria-invalid": boolean; "aria-describedby"?: string }) => ReactNode;
}) {
  const id = useId();
  const desc = [hint ? `${id}-hint` : "", error ? `${id}-err` : ""].filter(Boolean).join(" ") || undefined;
  return (
    <div>
      <label htmlFor={id} className="lbl">{label}</label>
      <div className="relative">
        {children({ id, "aria-invalid": !!error, "aria-describedby": desc })}
        {icon && <span className="field-icon pointer-events-none absolute left-3 top-1/2 -translate-y-1/2">{icon}</span>}
      </div>
      {hint && <p id={`${id}-hint`} className="hint">{hint}</p>}
      {error && <p id={`${id}-err`} className="err-text">{error}</p>}
    </div>
  );
}

export function PasswordField({ label, value, onChange, error, hint, autoComplete, placeholder }: {
  label: string; value: string; onChange: (v: string) => void; error?: string; hint?: string; autoComplete: string; placeholder?: string;
}) {
  const [show, setShow] = useState(false);
  const id = useId();
  const desc = [hint ? `${id}-hint` : "", error ? `${id}-err` : ""].filter(Boolean).join(" ") || undefined;
  return (
    <div>
      <label htmlFor={id} className="lbl">{label}</label>
      <div className="relative">
        <span className="field-icon pointer-events-none absolute left-3 top-1/2 -translate-y-1/2"><LockIcon /></span>
        <input id={id} type={show ? "text" : "password"} className="field pl-10 pr-11" value={value} placeholder={placeholder}
          onChange={(e) => onChange(e.target.value)} autoComplete={autoComplete} maxLength={256}
          aria-invalid={!!error} aria-describedby={desc} />
        <button type="button" onClick={() => setShow((s) => !s)} aria-label={show ? "Hide password" : "Show password"} aria-pressed={show}
          className="field-icon absolute right-1.5 top-1/2 grid h-8 w-8 -translate-y-1/2 place-items-center rounded hover:opacity-80">
          <EyeIcon off={show} className="h-[18px] w-[18px]" />
        </button>
      </div>
      {hint && <p id={`${id}-hint`} className="hint">{hint}</p>}
      {error && <p id={`${id}-err`} className="err-text">{error}</p>}
    </div>
  );
}

export function Alert({ kind = "error", children }: { kind?: "error" | "info" | "success"; children: ReactNode }) {
  return <div className={`alert alert-${kind}`}>{children}</div>;
}

