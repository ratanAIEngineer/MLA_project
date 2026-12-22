"use client";
// Shared 3D helpers for the public site, the sign-in page and the MLA dashboard.
import { useEffect } from "react";

/** Lighten (k > 0) or darken (k < 0) a #rrggbb colour. */
export function shade(hex: string, k: number): string {
  const m = /^#?([0-9a-f]{6})$/i.exec(hex);
  if (!m) return hex;
  const n = parseInt(m[1], 16);
  const ch = (v: number) => Math.round(k < 0 ? v * (1 + k) : v + (255 - v) * k);
  return `#${[n >> 16, (n >> 8) & 255, n & 255].map((v) => ch(v).toString(16).padStart(2, "0")).join("")}`;
}

type ShapeProps = { x?: number; y?: number; width?: number; height?: number };

/** A Recharts bar drawn as a block: front face, a darker side face and a lighter top face. */
export function bar3d(colour: string, opts: { top?: string; bottom?: string; maxDepth?: number } = {}) {
  const Shape = (p: ShapeProps) => {
    const { x = 0, y = 0, width: w = 0, height: h = 0 } = p;
    if (w <= 0 || h <= 0) return null;
    const d = Math.min(opts.maxDepth ?? 8, w * 0.32);                       // depth of the block
    const fw = w - d;
    const front = opts.top && opts.bottom ? `url(#${gradId(opts.top, opts.bottom)})` : colour;
    return (
      <g>
        {opts.top && opts.bottom && (
          <defs>
            <linearGradient id={gradId(opts.top, opts.bottom)} x1="0" y1="0" x2="0" y2="1">
              <stop offset="0%" stopColor={opts.top} /><stop offset="100%" stopColor={opts.bottom} />
            </linearGradient>
          </defs>
        )}
        <path d={`M${x + fw},${y} l${d},${-d} v${h} l${-d},${d} z`} fill={shade(opts.bottom ?? colour, -0.22)} />
        <path d={`M${x},${y} l${d},${-d} h${fw} l${-d},${d} z`} fill={shade(opts.top ?? colour, 0.35)} />
        <rect x={x} y={y} width={fw} height={h} fill={front} />
        <rect x={x} y={y} width={Math.max(1, fw * 0.18)} height={h} fill="#fff" opacity={0.2} />
      </g>
    );
  };
  return Shape;
}
const gradId = (a: string, b: string) => `b3d-${a.replace(/\W/g, "")}-${b.replace(/\W/g, "")}`;

/** The card under the mouse tilts slightly towards it (off with reduced motion and on touch). Big cards tilt less. */
export function useTilt(selector: string) {
  useEffect(() => {
    if (window.matchMedia("(prefers-reduced-motion: reduce)").matches) return;
    let card: HTMLElement | null = null;
    const reset = () => { if (card) { card.style.removeProperty("--rx"); card.style.removeProperty("--ry"); card.classList.remove("tilt"); card = null; } };
    const move = (e: PointerEvent) => {
      if (e.pointerType !== "mouse") return;
      const c = (e.target as HTMLElement | null)?.closest?.(selector) as HTMLElement | null;
      if (c !== card) reset();
      if (!c || c.closest("dialog")) return;
      card = c;
      const b = c.getBoundingClientRect();
      const max = Math.max(0.6, Math.min(2.4, 520 / Math.max(b.width, b.height)));
      c.style.setProperty("--rx", `${(((e.clientY - b.top) / b.height) - 0.5) * -2 * max}deg`);
      c.style.setProperty("--ry", `${(((e.clientX - b.left) / b.width) - 0.5) * 2 * max}deg`);
      c.classList.add("tilt");
    };
    document.addEventListener("pointermove", move, { passive: true });
    document.addEventListener("pointerleave", reset);
    return () => { document.removeEventListener("pointermove", move); document.removeEventListener("pointerleave", reset); reset(); };
  }, [selector]);
}

/** Arc path of a ring segment, angles in radians from 12 o'clock, clockwise. */
function arc(a0: number, a1: number, r0: number, r1: number) {
  const p = (r: number, a: number) => `${(100 + r * Math.sin(a)).toFixed(2)},${(100 - r * Math.cos(a)).toFixed(2)}`;
  const big = a1 - a0 > Math.PI ? 1 : 0;
  return `M${p(r1, a0)} A${r1},${r1} 0 ${big} 1 ${p(r1, a1)} L${p(r0, a1)} A${r0},${r0} 0 ${big} 0 ${p(r0, a0)} Z`;
}

/** Donut tilted in 3D: stacked layers give it real thickness; the top layer answers the mouse. */
export function Donut3D({ data, hover, setHover }: { data: { name: string; value: number; colour: string }[]; hover: number | null; setHover: (i: number | null) => void }) {
  const total = data.reduce((a, d) => a + d.value, 0) || 1;
  const gap = 0.025;
  const ends = data.map((_, i) => data.slice(0, i + 1).reduce((sum, d) => sum + (2 * Math.PI * d.value) / total, 0));
  const segs = data.map((d, i) => {
    const a0 = i ? ends[i - 1] : 0, a1 = ends[i];
    return { ...d, a0: a0 + gap / 2, a1: Math.max(a0 + gap / 2 + 0.001, a1 - gap / 2) };
  });
  const LAYERS = 10;
  return (
    <div className="pub-d3" onMouseLeave={() => setHover(null)}>
      {Array.from({ length: LAYERS }, (_, k) => LAYERS - k).map((k) => (
        <svg key={k} viewBox="0 0 200 200" className="pub-d3-l" style={{ transform: `translateZ(${-k * 1.6}px)` }} aria-hidden="true">
          {segs.map((sg, i) => <path key={sg.name} d={arc(sg.a0, sg.a1, 62, 94)} fill={shade(sg.colour, -0.32)} opacity={hover == null || hover === i ? 1 : 0.4} />)}
        </svg>
      ))}
      <svg viewBox="0 0 200 200" className="pub-d3-l top" aria-hidden="true">
        <defs><radialGradient id="d3-shine" cx="35%" cy="30%" r="80%"><stop offset="0%" stopColor="#fff" stopOpacity=".35" /><stop offset="60%" stopColor="#fff" stopOpacity="0" /></radialGradient></defs>
        {segs.map((sg, i) => (
          <g key={sg.name} onMouseEnter={() => setHover(i)} style={{ transform: hover === i ? "translateZ(6px)" : undefined }}>
            <path d={arc(sg.a0, sg.a1, 62, 94)} fill={sg.colour} opacity={hover == null || hover === i ? 1 : 0.45} />
          </g>
        ))}
        <circle cx="100" cy="100" r="92" fill="url(#d3-shine)" pointerEvents="none" />
      </svg>
    </div>
  );
}

/** A plain flat bar (light theme): no depth, no gradient, small rounded top. */
export function flatBar(colour: string) {
  const Shape = (p: ShapeProps) => {
    const { x = 0, y = 0, width: w = 0, height: h = 0 } = p;
    if (w <= 0 || h <= 0) return null;
    const r = Math.min(4, w / 2, h);
    return <path d={`M${x},${y + h} V${y + r} Q${x},${y} ${x + r},${y} H${x + w - r} Q${x + w},${y} ${x + w},${y + r} V${y + h} Z`} fill={colour} />;
  };
  return Shape;
}

/** A flat donut (light theme) with the same props as Donut3D. */
export function FlatDonut({ data, hover, setHover }: { data: { name: string; value: number; colour: string }[]; hover: number | null; setHover: (i: number | null) => void }) {
  const total = data.reduce((a, d) => a + d.value, 0) || 1;
  const gap = 0.02;
  const ends = data.map((_, i) => data.slice(0, i + 1).reduce((sum, d) => sum + (2 * Math.PI * d.value) / total, 0));
  return (
    <div className="pub-d3 flat" onMouseLeave={() => setHover(null)}>
      <svg viewBox="0 0 200 200" className="pub-d3-l top" aria-hidden="true">
        {data.map((d, i) => {
          const a0 = (i ? ends[i - 1] : 0) + gap / 2, a1 = Math.max(a0 + 0.001, ends[i] - gap / 2);
          return <path key={d.name} d={arc(a0, a1, 64, 94)} fill={d.colour} opacity={hover == null || hover === i ? 1 : 0.45} onMouseEnter={() => setHover(i)} />;
        })}
      </svg>
    </div>
  );
}
