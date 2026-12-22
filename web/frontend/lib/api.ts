// Small API client. Every write sends the CSRF token; cookies are same-origin via the /api rewrite.
let csrfToken: string | null = null;

export class ApiError extends Error {
  constructor(public status: number, message: string, public errors: Record<string, string> = {}) {
    super(message);
  }
}

async function readError(r: Response): Promise<ApiError> {
  let msg = r.status === 429 ? "Too many attempts. Please wait and try again." : "Something went wrong. Please try again.";
  let errors: Record<string, string> = {};
  try {
    const j = await r.json();
    if (typeof j?.detail === "string") msg = j.detail;
    if (j?.errors && typeof j.errors === "object") errors = j.errors;
  } catch {}
  return new ApiError(r.status, msg, errors);
}

export async function getCsrf(force = false): Promise<string> {
  if (csrfToken && !force) return csrfToken;
  const r = await fetch("/api/auth/csrf", { credentials: "same-origin", cache: "no-store" });
  if (!r.ok) throw await readError(r);
  csrfToken = (await r.json()).csrf;
  return csrfToken!;
}

export function setCsrf(token: string | undefined) {
  if (token) csrfToken = token;
}

export async function apiGet<T>(path: string): Promise<T> {
  const r = await fetch(path, { credentials: "same-origin", cache: "no-store" });
  if (!r.ok) throw await readError(r);
  return r.json();
}

export async function apiPost<T>(path: string, body: unknown = {}): Promise<T> {
  const send = async () =>
    fetch(path, {
      method: "POST",
      credentials: "same-origin",
      cache: "no-store",
      headers: { "Content-Type": "application/json", "X-CSRF-Token": await getCsrf() },
      body: JSON.stringify(body),
    });
  let r = await send();
  const csrfFailed = r.status === 403 && /security check/i.test(await r.clone().text());
  if (csrfFailed) {                // token rotated (e.g. after login elsewhere): refresh once and retry
    await getCsrf(true);
    r = await send();
  }
  if (!r.ok) throw await readError(r);
  const j = await r.json();
  if (j && typeof j.csrf === "string") setCsrf(j.csrf);
  return j;
}

