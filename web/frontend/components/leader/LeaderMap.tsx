"use client";
import { geoIdentity, geoPath } from "d3-geo";
import type { Feature, FeatureCollection, Geometry } from "geojson";
import { useRouter } from "next/navigation";
import { useEffect, useMemo, useState } from "react";

import type { MapSeat } from "@/lib/leader";
import { colourOf } from "../StateMap";

type Shape = FeatureCollection<Geometry, { AC_NO: number; AC_NAME: string }>;
const W = 620, H = 440;

/** Constituency map (DataMeet boundaries) coloured by the predicted winning party; click a seat to open its report. */
export default function LeaderMap({ state, file, seats, colours, year }: { state: string; file: string; seats: MapSeat[]; colours: Record<string, string>; year: number | null }) {
  const router = useRouter();
  const [geo, setGeo] = useState<{ file: string; data: Shape | null } | null>(null);
  const [hover, setHover] = useState<{ seat: MapSeat; x: number; y: number } | null>(null);
  useEffect(() => {
    let live = true;
    fetch(`/maps/${file}`).then((r) => (r.ok ? r.json() : null)).then((g) => { if (live) setGeo({ file, data: g }); }, () => { if (live) setGeo({ file, data: null }); });
    return () => { live = false; };
  }, [file]);
  const bySeat = useMemo(() => new Map(seats.map((s) => [s.no, s])), [seats]);
  const data = geo?.file === file ? geo.data : undefined;
  const paths = useMemo(() => {
    if (!data) return null;
    let lat = 0, n = 0;
    const walk = (c: unknown, fn: (p: number[]) => void): void => {
      if (Array.isArray(c) && typeof c[0] === "number") fn(c as number[]); else if (Array.isArray(c)) c.forEach((x) => walk(x, fn));
    };
    for (const f of data.features) walk((f.geometry as { coordinates?: unknown }).coordinates, (p) => { lat += p[1]; n++; });
    const k = Math.cos(((n ? lat / n : 0) * Math.PI) / 180);
    const flat: Shape = JSON.parse(JSON.stringify(data));
    for (const f of flat.features) walk((f.geometry as { coordinates?: unknown }).coordinates, (p) => { p[0] *= k; });
    const path = geoPath(geoIdentity().reflectY(true).fitExtent([[6, 6], [W - 6, H - 6]], flat));
    return flat.features.map((f: Feature<Geometry, { AC_NO: number; AC_NAME: string }>, i) => ({
      key: `${f.properties.AC_NO}-${i}`, d: path(f) ?? "", seat: bySeat.get(Number(f.properties.AC_NO)),
    })).filter((p) => p.seat && p.d);
  }, [data, bySeat]);

  if (data === null) return <p className="ldr-muted grid h-full place-items-center text-center text-[13px]">The map of {state} is not available.</p>;
  if (!paths) return <p className="ldr-muted grid h-full place-items-center text-[13px]">Loading map…</p>;
  return (
    <div className="relative h-full min-h-0 w-full" onMouseLeave={() => setHover(null)}>
      <svg viewBox={`0 0 ${W} ${H}`} className="h-full w-full" role="img" aria-label={`Map of ${state}: each seat coloured by the party predicted to win it${year ? ` in ${year}` : ""}. Click a seat to open the predicted winner's report.`}>
        {paths.map((p) => (
          <path key={p.key} d={p.d} className={`ldr-seat ${p.seat!.person_id ? "go" : ""}`} fill={colourOf(colours, p.seat!.party)} stroke="var(--l-map-stroke)" strokeWidth={0.6}
            onMouseMove={(e) => {
              const box = (e.currentTarget.ownerSVGElement as SVGSVGElement).getBoundingClientRect();
              setHover({ seat: p.seat!, x: e.clientX - box.left, y: e.clientY - box.top });
            }}
            onClick={() => { if (p.seat!.person_id) router.push(`/leader/mla/${encodeURIComponent(p.seat!.person_id)}`); }} />
        ))}
      </svg>
      {hover && (
        <div className="ldr-tip" style={{ left: Math.min(hover.x + 12, 9999), top: hover.y + 12 }}>
          <b>{hover.seat.no}-{hover.seat.name}</b>
          <span>Predicted winner: {hover.seat.winner} ({hover.seat.party})</span>
          <span>Chance {hover.seat.chance != null ? `${hover.seat.chance.toFixed(1)}%` : "Not available"} · {hover.seat.confidence}</span>
        </div>
      )}
    </div>
  );
}
