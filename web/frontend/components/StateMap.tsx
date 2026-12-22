"use client";
import { geoIdentity, geoPath } from "d3-geo";
import type { Feature, FeatureCollection, Geometry } from "geojson";
import { useEffect, useMemo, useState, type ReactNode } from "react";

import { NA, title } from "@/lib/format";

export type MapSeat = { no: number; name: string; party: string | null; mine: boolean };
type Props = {
  state: string; file: string; year: number; seats: MapSeat[]; colours: Record<string, string>; fallback: ReactNode;
};
type Shape = FeatureCollection<Geometry, { AC_NO: number; AC_NAME: string }>;

const W = 620, H = 420;
const MIN_MATCH = 0.95;                      // below this share of seats with a shape, show the seat table instead

export function colourOf(colours: Record<string, string>, party?: string | null) {
  return (party && colours[party]) || colours.Others || "#64748b";
}

export default function StateMap({ state, file, year, seats, colours, fallback }: Props) {
  const [geo, setGeo] = useState<{ file: string; data: Shape | null } | null>(null);
  const [hover, setHover] = useState<{ seat: MapSeat; x: number; y: number } | null>(null);
  const [asTable, setAsTable] = useState(false);

  useEffect(() => {
    let live = true;
    fetch(`/maps/${file}`).then((r) => (r.ok ? r.json() : null)).then(
      (g) => { if (live) setGeo({ file, data: g }); }, () => { if (live) setGeo({ file, data: null }); });
    return () => { live = false; };
  }, [file]);

  const bySeat = useMemo(() => new Map(seats.map((s) => [s.no, s])), [seats]);
  const data = geo?.file === file ? geo.data : undefined;

  const drawn = useMemo(() => {
    if (!data) return null;
    // planar drawing (no ring-direction surprises): longitude scaled by cos(latitude), north up
    let lat = 0, n = 0;
    const walk = (c: unknown, fn: (p: number[]) => void): void => {
      if (Array.isArray(c) && typeof c[0] === "number") fn(c as number[]); else if (Array.isArray(c)) c.forEach((x) => walk(x, fn));
    };
    for (const f of data.features) walk((f.geometry as { coordinates?: unknown }).coordinates, (p) => { lat += p[1]; n++; });
    const k = Math.cos(((n ? lat / n : 0) * Math.PI) / 180);
    const flat: Shape = JSON.parse(JSON.stringify(data));
    for (const f of flat.features) walk((f.geometry as { coordinates?: unknown }).coordinates, (p) => { p[0] *= k; });
    const path = geoPath(geoIdentity().reflectY(true).fitExtent([[8, 8], [W - 8, H - 8]], flat));
    const paths = flat.features.map((f: Feature<Geometry, { AC_NO: number; AC_NAME: string }>, i) => ({
      key: `${f.properties.AC_NO}-${i}`, d: path(f) ?? "", seat: bySeat.get(Number(f.properties.AC_NO)),
    })).filter((p) => p.seat && p.d);
    const matched = new Set(paths.map((p) => p.seat!.no)).size;            // checked live against the seat list
    return { paths, matched };
  }, [data, bySeat]);

  const legend = useMemo(() => {
    const n = new Map<string, number>();
    for (const s of seats) {
      const key = s.party && colours[s.party] ? s.party : "Others";
      n.set(key, (n.get(key) ?? 0) + 1);
    }
    return [...n.entries()].sort((a, b) => (a[0] === "Others" ? 1 : b[0] === "Others" ? -1 : b[1] - a[1]));
  }, [seats, colours]);

  if (data === null || (drawn && seats.length && drawn.matched / seats.length < MIN_MATCH)) return <>{fallback}</>;
  const mine = drawn?.paths.filter((p) => p.seat?.mine) ?? [];

  return (
    <div className="flex h-full min-h-0 flex-col">
      <div className="mb-1 flex items-center gap-2 text-[12.5px] text-[var(--map-muted,#9aa0b8)]">
        <span className="min-w-0 truncate">{year} winners · {drawn ? `${drawn.matched}/${seats.length}` : seats.length} seats mapped</span>
        <button type="button" className="dash-chip ml-auto shrink-0" onClick={() => setAsTable((v) => !v)} aria-pressed={asTable}>
          {asTable ? "Map" : "Table"}
        </button>
      </div>
      {asTable ? (
        <div className="dash-scroll min-h-0 flex-1 overflow-auto rounded-md border border-[var(--map-line,#2b3050)]">
          <table className="dash-table w-full">
            <thead><tr><th>Seat</th><th>Winning party ({year})</th></tr></thead>
            <tbody>{seats.map((s) => (
              <tr key={s.no} className={s.mine ? "dash-mine" : ""}><td>{s.no}-{title(s.name)}{s.mine ? " (your seat)" : ""}</td><td>{s.party ?? NA}</td></tr>
            ))}</tbody>
          </table>
        </div>
      ) : (
        <div className="relative min-h-0 flex-1" onMouseLeave={() => setHover(null)}>
          {!drawn ? <p className="grid h-full place-items-center text-[13px] text-[var(--map-muted,#9aa0b8)]">Loading map…</p> : (
            <svg viewBox={`0 0 ${W} ${H}`} className="h-full w-full" role="img"
              aria-label={`Map of ${state}: each seat coloured by the party that won it in ${year}. Your seat is outlined in gold.`}>
              {drawn.paths.map((p) => (
                <path key={p.key} d={p.d} className="dash-seat" fill={colourOf(colours, p.seat!.party)} stroke="var(--map-stroke, #161a2c)" strokeWidth={0.6}
                  onMouseMove={(e) => {
                    const box = (e.currentTarget.ownerSVGElement as SVGSVGElement).getBoundingClientRect();
                    setHover({ seat: p.seat!, x: e.clientX - box.left, y: e.clientY - box.top });
                  }} />
              ))}
              {mine.map((p) => <path key={`pulse-${p.key}`} d={p.d} className="seat-pulse" fill="none" stroke="#d4af6a" strokeWidth={6} pointerEvents="none" />)}
              {mine.map((p) => <path key={`mine-${p.key}`} d={p.d} fill="none" stroke="#f3d28b" strokeWidth={2.6} pointerEvents="none" />)}
            </svg>
          )}
          {hover && (
            <div className="dash-tip pointer-events-none absolute z-10" style={{ left: hover.x + 12, top: hover.y + 12 }}>
              <div className="font-semibold">{hover.seat.no}-{title(hover.seat.name)}{hover.seat.mine ? " · your seat" : ""}</div>
              <div className="text-[#c9cde0]">Won by {hover.seat.party ?? NA} ({year})</div>
            </div>
          )}
        </div>
      )}
      <ul className="mt-1.5 flex flex-wrap items-center gap-x-3 gap-y-1 text-[12px] text-[var(--map-ink2,#c9cde0)]" aria-label="Legend">
        {legend.map(([p, n]) => (
          <li key={p} className="flex items-center gap-1.5">
            <span className="inline-block h-2.5 w-2.5 rounded-sm" style={{ background: colourOf(colours, p === "Others" ? null : p) }} />{p} {n}
          </li>
        ))}
        <li className="flex items-center gap-1.5"><span className="inline-block h-2.5 w-3.5 rounded-sm border-2 border-[#d4af6a]" />Your seat</li>
      </ul>
      <p className="mt-0.5 text-right text-[11px] text-[var(--map-muted,#6b7190)]">Boundaries: DataMeet (CC BY 2.5 IN)</p>
    </div>
  );
}
