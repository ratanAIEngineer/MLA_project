// small display helpers shared by the dashboard, admin console and sign-up pages
export const title = (s: string) => s.toLowerCase().replace(/(^|[\s(.-])([a-z])/g, (_, a, b) => a + b.toUpperCase());
export const NA = "Not available";
export const num = (v: number | null | undefined) => (v == null ? NA : v.toLocaleString("en-IN"));
export const pct = (v: number | null | undefined, d = 1) => (v == null ? NA : `${v.toFixed(d)}%`);
export const signed = (v: number) => `${v > 0 ? "+" : v < 0 ? "−" : ""}${Math.abs(v).toLocaleString("en-IN")}`;
export const initials = (n: string) => n.split(/\s+/).filter(Boolean).slice(0, 2).map((w) => w[0]).join("").toUpperCase();
