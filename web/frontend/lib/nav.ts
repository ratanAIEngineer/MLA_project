/**
 * Navigation for sign-in, sign-up, logout and any redirect caused by the session (expired, wrong role).
 *
 * With cacheComponents on, Next.js keeps pages you leave mounted (React <Activity>) with their state, so a client-side
 * router.replace() would bring back the sign-in form still "Signing in…", or the previous account's dashboard.
 * A full page load starts every page fresh for the new account. replace() also keeps Back from returning to a page of
 * the account that just signed out.
 */
export function goFresh(path: string) {
  window.location.replace(path);
}

/** The sign-in page, coming back to the current page (or `next`) after signing in. */
export function toSignIn(next?: string) {
  const here = next ?? (typeof window !== "undefined" ? window.location.pathname + window.location.search : "/");
  goFresh(`/signin?next=${encodeURIComponent(here)}`);
}

/** A same-site path to return to after sign-in, or null (never another site: no "//", no scheme). */
export type Role = "admin" | "user" | "leader";
const HOME: Record<Role, string> = { admin: "/admin", user: "/dashboard", leader: "/leader" };

export function safeNext(v: string | null | undefined, role: Role): string | null {
  if (!v || !v.startsWith("/") || v.startsWith("//") || v.includes("\\") || v.startsWith("/signin")) return null;
  const home = HOME[role];
  if (!(v === home || v.startsWith(home + "/") || v.startsWith(home + "?"))) return null;   // each role to its own pages
  return v;
}

/** Home page after signing in. */
export const homeFor = (role: Role) => (role === "admin" ? "/admin/overview" : role === "leader" ? "/leader" : "/dashboard");
