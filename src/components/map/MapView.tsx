"use client";

import { forceCollide, forceLink, forceManyBody, forceSimulation, forceX, forceY, type SimulationLinkDatum, type SimulationNodeDatum } from "d3-force";
import { select } from "d3-selection";
import { zoom, zoomIdentity, type ZoomBehavior } from "d3-zoom";
import Link from "next/link";
import { useCallback, useEffect, useMemo, useRef, useState, useTransition } from "react";
import { addToFolderAction, deleteMapAction, listenToWorkAction, mapFromPaperAction, mapStatusAction, rebuildMapAction } from "@/app/actions/map";
import type { MapCluster, MapGraph, MapInsights, MapNode, ResearchMap } from "@/server/researchMap";
import { Icon } from "../Icons";

const THEME = ["#0f6b47", "#e07a2f", "#3b6ea5", "#8e5bb5", "#2f9e8f", "#c94f6d", "#7a8b2f", "#9c6b3f"];
const themeColor = (c: number) => (c < 0 ? "#8a8f8b" : THEME[c % THEME.length]);
const STATUS: Record<string, { label: string; ring: string; dash?: string }> = {
  include: { label: "Included in your search", ring: "#0f3d2a" },
  maybe: { label: "Possibly relevant", ring: "#e9a23b" },
  folder: { label: "In your folder", ring: "#3b6ea5" },
  requested: { label: "Being retrieved by our team", ring: "#e9a23b", dash: "3 2" },
  candidate: { label: "In your search, not read yet", ring: "#8a8f8b", dash: "2 2" },
};
const W = 1000;
const H = 720;

type Pos = { x: number; y: number };
type SimNode = SimulationNodeDatum & { id: string; r: number; cluster: number };

const radius = (n: MapNode) => Math.min(26, 6 + 4.2 * Math.log10(1 + n.citedBy));
const lastName = (s: string) => s.split(/\s+/).pop() ?? s;
const label = (n: MapNode) => `${n.authors[0] ? lastName(n.authors[0]) : "Unknown"}${n.authors.length > 1 ? " et al." : ""} ${n.year ?? ""}`;

function yearColor(year: number | undefined, from: number, to: number) {
  if (!year || to <= from) return "#5b8a6f";
  const t = Math.max(0, Math.min(1, (year - from) / (to - from)));
  // light (older) → deep green (newer)
  const a = [0xd3, 0xe6, 0xda];
  const b = [0x0b, 0x3a, 0x24];
  const c = a.map((x, i) => Math.round(x + (b[i] - x) * t));
  return `rgb(${c[0]},${c[1]},${c[2]})`;
}

/** Lays the map out once: a force layout with each theme pulled to its own area. */
function layout(g: MapGraph): Map<string, Pos> {
  const k = Math.max(1, g.clusters.length);
  const centre = new Map(g.clusters.map((c, i) => [c.id, { x: W / 2 + Math.cos((2 * Math.PI * i) / k) * (k > 1 ? 260 : 0), y: H / 2 + Math.sin((2 * Math.PI * i) / k) * (k > 1 ? 210 : 0) }]));
  const nodes: SimNode[] = g.nodes.map((n, i) => {
    const c = centre.get(n.cluster) ?? { x: W / 2, y: H / 2 };
    return { id: n.id, r: radius(n), cluster: n.cluster, x: c.x + Math.cos(i) * 40, y: c.y + Math.sin(i) * 40 };
  });
  const links: (SimulationLinkDatum<SimNode> & { w: number })[] = g.edges.map((e) => ({ source: e.s, target: e.t, w: e.w }));
  const sim = forceSimulation(nodes)
    .force("link", forceLink<SimNode, SimulationLinkDatum<SimNode> & { w: number }>(links).id((d) => d.id).distance((l) => 40 + 110 * (1 - Math.min(1, l.w * 2))).strength((l) => 0.2 + Math.min(0.6, l.w)))
    .force("charge", forceManyBody().strength(-140))
    .force("collide", forceCollide<SimNode>().radius((d) => d.r + 5))
    .force("x", forceX<SimNode>((d) => centre.get(d.cluster)?.x ?? W / 2).strength(0.07))
    .force("y", forceY<SimNode>((d) => centre.get(d.cluster)?.y ?? H / 2).strength(0.07))
    .stop();
  for (let i = 0; i < 360; i++) sim.tick();
  return new Map(nodes.map((n) => [n.id, { x: n.x ?? 0, y: n.y ?? 0 }]));
}

export function MapView({ initial, canListen }: { initial: ResearchMap; canListen: boolean }) {
  const [m, setM] = useState(initial);
  const g = m.graph;
  const building = m.status === "building";

  useEffect(() => {
    if (!building) return;
    const t = setInterval(async () => {
      const s = await mapStatusAction(m.id);
      if (s) setM(s as ResearchMap);
    }, 4000);
    return () => clearInterval(t);
  }, [building, m.id]);

  if (building || !g) return <Building m={m} onRetry={async () => { await rebuildMapAction(m.id); const s = await mapStatusAction(m.id); if (s) setM(s as ResearchMap); }} />;
  return <Explorer m={m} g={g} insights={m.insights} canListen={canListen} onRefresh={async () => { const s = await mapStatusAction(m.id); if (s) setM(s as ResearchMap); }} />;
}

const STAGES = ["Finding your papers", "Following references and citations", "Reading", "Measuring how the papers relate", "Finding the foundations and the newest work", "Naming the themes"];

function Building({ m, onRetry }: { m: ResearchMap; onRetry: () => Promise<void> }) {
  const [busy, start] = useTransition();
  const at = Math.max(0, STAGES.findIndex((s) => m.stage?.startsWith(s)));
  if (m.status === "failed")
    return (
      <div className="card p-6">
        <h2 className="text-xl font-extrabold">The map couldn&apos;t be built</h2>
        <p className="mt-1 text-ink-muted">{m.error}</p>
        <button onClick={() => start(onRetry)} disabled={busy} className="btn-primary mt-4">{busy ? "Starting…" : "Try again"}</button>
      </div>
    );
  return (
    <div className="card p-6">
      <div className="flex items-center gap-3">
        <span className="h-6 w-6 animate-spin rounded-full border-2 border-green/30 border-t-green" />
        <h2 className="text-xl font-extrabold">Building your map…</h2>
      </div>
      <ol className="mt-4 flex flex-col gap-1.5 text-sm">
        {STAGES.map((s, i) => (
          <li key={s} className={i < at ? "text-green" : i === at ? "font-bold" : "text-ink-muted"}>
            {i < at ? "✓ " : i === at ? "… " : "· "}
            {i === at && m.stage ? m.stage : s}
          </li>
        ))}
      </ol>
      <p className="mt-4 text-[13px] text-ink-muted">This takes about a minute. You can leave this page; the map will be here when you come back.</p>
    </div>
  );
}

type View = "map" | "timeline" | "list";

function Explorer({ m, g, insights, canListen, onRefresh }: { m: ResearchMap; g: MapGraph; insights: MapInsights | null; canListen: boolean; onRefresh: () => Promise<void> }) {
  const years = g.nodes.map((n) => n.year).filter((y): y is number => !!y);
  const minY = years.length ? Math.min(...years) : 1990;
  const maxY = years.length ? Math.max(...years) : new Date().getFullYear();
  const [view, setView] = useState<View>("map");
  const [colour, setColour] = useState<"theme" | "year">("theme");
  const [from, setFrom] = useState(minY);
  const [to, setTo] = useState(maxY);
  const [minCites, setMinCites] = useState(0);
  const [oaOnly, setOaOnly] = useState(false);
  const [theme, setTheme] = useState<number | null>(null);
  const [q, setQ] = useState("");
  const [sel, setSel] = useState<string | null>(null);
  const [hover, setHover] = useState<string | null>(null);

  const all = useMemo(() => new Map([...g.nodes, ...g.foundations, ...g.frontier].map((n) => [n.id, n])), [g]);
  const visible = useCallback(
    (n: MapNode) => (!n.year || (n.year >= from && n.year <= to)) && n.citedBy >= minCites && (!oaOnly || !!n.oaUrl) && (theme === null || n.cluster === theme),
    [from, to, minCites, oaOnly, theme],
  );
  const match = useCallback((n: MapNode) => !!q.trim() && `${n.title} ${n.authors.join(" ")} ${n.venue ?? ""}`.toLowerCase().includes(q.trim().toLowerCase()), [q]);
  const fill = (n: MapNode) => (colour === "theme" ? themeColor(n.cluster) : yearColor(n.year, minY, maxY));
  const selected = sel ? all.get(sel) ?? null : null;
  const counts = {
    include: g.nodes.filter((n) => n.status === "include").length,
    missing: g.nodes.filter((n) => !n.status && !n.seed).length,
  };

  return (
    <div className="flex flex-col gap-4">
      {/* toolbar */}
      <div className="card flex flex-wrap items-center gap-x-4 gap-y-3 p-3 text-sm">
        <div className="flex rounded-sm bg-parchment p-1 font-bold">
          {(["map", "timeline", "list"] as const).map((v) => (
            <button key={v} onClick={() => setView(v)} className={`rounded-sm px-3 py-1.5 capitalize ${view === v ? "bg-white shadow-sm" : "text-ink-muted"}`}>{v}</button>
          ))}
        </div>
        {view !== "list" && (
          <label className="flex items-center gap-1.5">
            Colour by
            <select value={colour} onChange={(e) => setColour(e.target.value as "theme" | "year")} className="field w-auto py-1 text-sm">
              <option value="theme">Theme</option>
              <option value="year">Year</option>
            </select>
          </label>
        )}
        <label className="flex items-center gap-1.5">
          Years
          <input type="number" value={from} min={minY} max={to} onChange={(e) => setFrom(Number(e.target.value) || minY)} className="field w-20 py-1 text-sm" aria-label="From year" />
          –
          <input type="number" value={to} min={from} max={maxY} onChange={(e) => setTo(Number(e.target.value) || maxY)} className="field w-20 py-1 text-sm" aria-label="To year" />
        </label>
        <label className="flex items-center gap-1.5">
          Cited at least
          <input type="number" min={0} value={minCites} onChange={(e) => setMinCites(Math.max(0, Number(e.target.value) || 0))} className="field w-20 py-1 text-sm" />
        </label>
        <label className="flex items-center gap-1.5">
          <input type="checkbox" checked={oaOnly} onChange={(e) => setOaOnly(e.target.checked)} className="accent-green" /> Free to read
        </label>
        <input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Find a paper or author" className="field min-w-[180px] flex-1 py-1.5 text-sm" />
      </div>

      <div className="flex flex-wrap gap-4">
        <div className="min-w-0 flex-[999_1_560px]">
          {view === "map" && <Graph g={g} fill={fill} visible={visible} match={match} sel={sel} hover={hover} setSel={setSel} setHover={setHover} title={m.title} />}
          {view === "timeline" && <Timeline g={g} fill={fill} visible={visible} match={match} sel={sel} setSel={setSel} minY={minY} maxY={maxY} />}
          {view === "list" && <List g={g} visible={visible} match={match} setSel={setSel} sel={sel} />}
          {/* legend */}
          <div className="mt-3 flex flex-wrap items-center gap-x-5 gap-y-2 text-[13px] text-ink-muted">
            {colour === "theme" || view === "list" ? (
              g.clusters.map((c) => (
                <button key={c.id} onClick={() => setTheme(theme === c.id ? null : c.id)} className={`flex items-center gap-1.5 ${theme !== null && theme !== c.id ? "opacity-40" : ""}`}>
                  <span className="h-3 w-3 rounded-full" style={{ background: themeColor(c.id) }} /> {c.name}
                </button>
              ))
            ) : (
              <span className="flex items-center gap-2">
                {minY} <span className="h-2.5 w-32 rounded-full" style={{ background: `linear-gradient(90deg, ${yearColor(minY, minY, maxY)}, ${yearColor(maxY, minY, maxY)})` }} /> {maxY}
              </span>
            )}
            <span className="flex items-center gap-1.5"><svg width="14" height="14" aria-hidden="true"><circle cx="7" cy="7" r="5" fill="none" stroke="#f4a261" strokeWidth="2.5" /></svg> Your starting papers</span>
            {Object.entries(STATUS).filter(([k]) => g.nodes.some((n) => n.status === k)).map(([k, s]) => (
              <span key={k} className="flex items-center gap-1.5"><svg width="14" height="14" aria-hidden="true"><circle cx="7" cy="7" r="5" fill="none" stroke={s.ring} strokeWidth="2.5" strokeDasharray={s.dash} /></svg> {s.label}</span>
            ))}
            <span>Bigger = more cited</span>
          </div>
        </div>

        {/* side panel */}
        <aside className="flex-[1_1_320px] lg:max-w-[380px]">
          <div className="card max-h-[78vh] overflow-y-auto p-4">
            {selected ? (
              <Paper n={selected} m={m} g={g} canListen={canListen} onClose={() => setSel(null)} onRefresh={onRefresh} all={all} />
            ) : (
              <Overview g={g} insights={insights} m={m} counts={counts} setSel={setSel} setTheme={setTheme} theme={theme} />
            )}
          </div>
        </aside>
      </div>
    </div>
  );
}

function Graph({ g, fill, visible, match, sel, hover, setSel, setHover, title }: { g: MapGraph; fill: (n: MapNode) => string; visible: (n: MapNode) => boolean; match: (n: MapNode) => boolean; sel: string | null; hover: string | null; setSel: (id: string | null) => void; setHover: (id: string | null) => void; title: string }) {
  const pos = useMemo(() => layout(g), [g]);
  const svg = useRef<SVGSVGElement>(null);
  const layer = useRef<SVGGElement>(null);
  const zoomer = useRef<ZoomBehavior<SVGSVGElement, unknown> | null>(null);
  const near = useMemo(() => {
    const m = new Map<string, Set<string>>();
    for (const e of g.edges) {
      if (!m.has(e.s)) m.set(e.s, new Set());
      if (!m.has(e.t)) m.set(e.t, new Set());
      m.get(e.s)!.add(e.t);
      m.get(e.t)!.add(e.s);
    }
    return m;
  }, [g]);
  const focus = hover ?? sel;

  const fit = useCallback(() => {
    if (!svg.current || !zoomer.current) return;
    const xs = [...pos.values()].map((p) => p.x);
    const ys = [...pos.values()].map((p) => p.y);
    const [x0, x1, y0, y1] = [Math.min(...xs) - 40, Math.max(...xs) + 40, Math.min(...ys) - 40, Math.max(...ys) + 40];
    const k = Math.min(W / (x1 - x0), H / (y1 - y0), 2);
    select(svg.current).call(zoomer.current.transform, zoomIdentity.translate(W / 2 - (k * (x0 + x1)) / 2, H / 2 - (k * (y0 + y1)) / 2).scale(k));
  }, [pos]);

  useEffect(() => {
    if (!svg.current) return;
    const z = zoom<SVGSVGElement, unknown>()
      .scaleExtent([0.3, 6])
      .on("zoom", (e) => layer.current?.setAttribute("transform", e.transform.toString()));
    zoomer.current = z;
    select(svg.current).call(z).on("dblclick.zoom", null);
    fit();
  }, [fit]);

  const savePng = () => {
    if (!svg.current) return;
    const clone = svg.current.cloneNode(true) as SVGSVGElement;
    clone.setAttribute("xmlns", "http://www.w3.org/2000/svg");
    clone.setAttribute("width", String(W * 2));
    clone.setAttribute("height", String(H * 2));
    const data = new XMLSerializer().serializeToString(clone);
    const img = new Image();
    img.onload = () => {
      const c = document.createElement("canvas");
      c.width = W * 2;
      c.height = H * 2;
      const ctx = c.getContext("2d")!;
      ctx.fillStyle = "#ffffff";
      ctx.fillRect(0, 0, c.width, c.height);
      ctx.drawImage(img, 0, 0, c.width, c.height);
      const a = document.createElement("a");
      a.download = `${title.replace(/[^a-z0-9]+/gi, "_").slice(0, 50)}_map.png`;
      a.href = c.toDataURL("image/png");
      a.click();
    };
    img.src = `data:image/svg+xml;charset=utf-8,${encodeURIComponent(data)}`;
  };

  return (
    <div className="relative overflow-hidden rounded-md border border-line bg-white">
      <svg ref={svg} viewBox={`0 0 ${W} ${H}`} className="block h-[62vh] min-h-[420px] w-full cursor-grab touch-none active:cursor-grabbing" role="img" aria-label="Map of papers and how they relate" onClick={(e) => e.target === e.currentTarget && setSel(null)}>
        <rect width={W} height={H} fill="#ffffff" onClick={() => setSel(null)} />
        <g ref={layer}>
          {g.edges.map((e) => {
            const a = pos.get(e.s)!;
            const b = pos.get(e.t)!;
            const lit = focus && (e.s === focus || e.t === focus);
            const na = g.nodes.find((n) => n.id === e.s)!;
            const nb = g.nodes.find((n) => n.id === e.t)!;
            const shown = visible(na) && visible(nb);
            return <line key={`${e.s}-${e.t}`} x1={a.x} y1={a.y} x2={b.x} y2={b.y} stroke={lit ? "#13261c" : "#9aa59e"} strokeWidth={lit ? 1.8 : 0.6 + e.w * 3} strokeOpacity={!shown ? 0.04 : focus ? (lit ? 0.9 : 0.08) : 0.35} />;
          })}
          {g.nodes.map((n) => {
            const p = pos.get(n.id)!;
            const r = radius(n);
            const on = visible(n);
            const dim = !on || (focus && focus !== n.id && !near.get(focus)?.has(n.id));
            const st = n.status ? STATUS[n.status] : null;
            const showLabel = r >= 11 || n.seed || n.id === focus || near.get(focus ?? "")?.has(n.id) || match(n);
            return (
              <g key={n.id} transform={`translate(${p.x},${p.y})`} opacity={dim ? 0.15 : 1} style={{ cursor: "pointer" }} onClick={(e) => { e.stopPropagation(); setSel(n.id); }} onMouseEnter={() => setHover(n.id)} onMouseLeave={() => setHover(null)}>
                {n.seed && <circle r={r + 5} fill="none" stroke="#f4a261" strokeWidth={3} />}
                {st && <circle r={r + (n.seed ? 9 : 4)} fill="none" stroke={st.ring} strokeWidth={2.5} strokeDasharray={st.dash} />}
                {match(n) && <circle r={r + 12} fill="none" stroke="#c94f6d" strokeWidth={2} />}
                <circle r={r} fill={fill(n)} stroke={sel === n.id ? "#13261c" : "#ffffff"} strokeWidth={sel === n.id ? 3 : 1.5} />
                {n.bridge && <circle r={2.5} fill="#ffffff" />}
                {showLabel && (
                  <text y={r + 13} textAnchor="middle" fontSize={11} fontFamily="system-ui, sans-serif" fill="#13261c" stroke="#ffffff" strokeWidth={3} paintOrder="stroke">
                    {label(n)}
                  </text>
                )}
              </g>
            );
          })}
        </g>
      </svg>
      <div className="absolute top-3 right-3 flex flex-col gap-1.5">
        <button aria-label="Zoom in" onClick={() => svg.current && zoomer.current && select(svg.current).call(zoomer.current.scaleBy, 1.4)} className="grid h-9 w-9 place-items-center rounded-sm border border-line bg-white text-lg font-bold shadow-sm">+</button>
        <button aria-label="Zoom out" onClick={() => svg.current && zoomer.current && select(svg.current).call(zoomer.current.scaleBy, 1 / 1.4)} className="grid h-9 w-9 place-items-center rounded-sm border border-line bg-white text-lg font-bold shadow-sm">−</button>
        <button aria-label="Fit the map" onClick={fit} className="grid h-9 w-9 place-items-center rounded-sm border border-line bg-white text-[11px] font-bold shadow-sm">Fit</button>
        <button aria-label="Save as a picture" onClick={savePng} className="grid h-9 w-9 place-items-center rounded-sm border border-line bg-white shadow-sm"><Icon name="download" size={16} /></button>
      </div>
      <p className="absolute bottom-2 left-3 text-[11.5px] text-ink-muted">Drag to move · scroll or pinch to zoom · click a paper</p>
    </div>
  );
}

function Timeline({ g, fill, visible, match, sel, setSel, minY, maxY }: { g: MapGraph; fill: (n: MapNode) => string; visible: (n: MapNode) => boolean; match: (n: MapNode) => boolean; sel: string | null; setSel: (id: string) => void; minY: number; maxY: number }) {
  const lane = 92;
  const left = 170;
  const width = 1000;
  const span = Math.max(1, maxY - minY);
  const x = (y: number) => left + ((y - minY) / span) * (width - left - 30);
  const height = g.clusters.length * lane + 40;
  const ticks: number[] = [];
  const step = span > 30 ? 10 : span > 12 ? 5 : span > 5 ? 2 : 1;
  for (let y = Math.ceil(minY / step) * step; y <= maxY; y += step) ticks.push(y);
  return (
    <div className="overflow-x-auto rounded-md border border-line bg-white">
      <svg viewBox={`0 0 ${width} ${height}`} className="block w-full min-w-[640px]" role="img" aria-label="Papers by theme and year">
        {ticks.map((t) => (
          <g key={t}>
            <line x1={x(t)} x2={x(t)} y1={10} y2={height - 24} stroke="#ece3d3" />
            <text x={x(t)} y={height - 8} textAnchor="middle" fontSize={11} fill="#6b7a70" fontFamily="system-ui, sans-serif">{t}</text>
          </g>
        ))}
        {g.clusters.map((c, i) => {
          const y0 = 14 + i * lane;
          const ns = g.nodes.filter((n) => n.cluster === c.id && n.year).sort((a, b) => b.citedBy - a.citedBy);
          const used = new Map<number, number>();
          return (
            <g key={c.id}>
              <rect x={0} y={y0} width={width} height={lane - 6} fill={i % 2 ? "#ffffff" : "#fbf8f1"} />
              <text x={10} y={y0 + 22} fontSize={12.5} fontWeight={700} fill={themeColor(c.id)} fontFamily="system-ui, sans-serif">{c.name.slice(0, 24)}</text>
              <text x={10} y={y0 + 40} fontSize={11} fill="#6b7a70" fontFamily="system-ui, sans-serif">{c.size} papers</text>
              {ns.map((n) => {
                const k = used.get(n.year!) ?? 0;
                used.set(n.year!, k + 1);
                const r = Math.min(14, radius(n) * 0.6);
                const cy = y0 + 18 + ((k * 22) % (lane - 30));
                return (
                  <g key={n.id} opacity={visible(n) ? 1 : 0.12} onClick={() => setSel(n.id)} style={{ cursor: "pointer" }}>
                    {match(n) && <circle cx={x(n.year!)} cy={cy} r={r + 5} fill="none" stroke="#c94f6d" strokeWidth={2} />}
                    <circle cx={x(n.year!)} cy={cy} r={r} fill={fill(n)} stroke={sel === n.id ? "#13261c" : n.status ? STATUS[n.status].ring : "#fff"} strokeWidth={sel === n.id || n.status ? 2.5 : 1} />
                    <title>{`${n.title} (${n.year})`}</title>
                  </g>
                );
              })}
            </g>
          );
        })}
      </svg>
    </div>
  );
}

function List({ g, visible, match, setSel, sel }: { g: MapGraph; visible: (n: MapNode) => boolean; match: (n: MapNode) => boolean; setSel: (id: string) => void; sel: string | null }) {
  const [sort, setSort] = useState<"score" | "year" | "citedBy">("score");
  const rows = g.nodes.filter(visible).sort((a, b) => (sort === "year" ? (b.year ?? 0) - (a.year ?? 0) : sort === "citedBy" ? b.citedBy - a.citedBy : Number(b.seed) - Number(a.seed) || b.score - a.score));
  const theme = new Map(g.clusters.map((c) => [c.id, c.name]));
  return (
    <div className="overflow-x-auto rounded-md border border-line bg-white">
      <table className="w-full min-w-[640px] text-sm">
        <thead className="bg-parchment text-left text-xs tracking-wide text-ink-muted uppercase">
          <tr>
            <th className="px-3 py-2">Paper</th>
            <th className="px-3 py-2">Theme</th>
            <th className="px-3 py-2"><button onClick={() => setSort("year")}>Year{sort === "year" ? " ↓" : ""}</button></th>
            <th className="px-3 py-2 text-right"><button onClick={() => setSort("citedBy")}>Cited{sort === "citedBy" ? " ↓" : ""}</button></th>
            <th className="px-3 py-2"><button onClick={() => setSort("score")}>Closeness{sort === "score" ? " ↓" : ""}</button></th>
          </tr>
        </thead>
        <tbody>
          {rows.map((n) => (
            <tr key={n.id} onClick={() => setSel(n.id)} className={`cursor-pointer border-t border-line hover:bg-parchment ${sel === n.id ? "bg-green-tint" : ""} ${match(n) ? "outline outline-2 outline-[#c94f6d]" : ""}`}>
              <td className="px-3 py-2">
                <div className="font-bold leading-snug">{n.title}</div>
                <div className="text-xs text-ink-muted">{label(n)}{n.venue ? ` · ${n.venue}` : ""}{n.status ? ` · ${STATUS[n.status].label}` : n.seed ? " · your paper" : ""}</div>
              </td>
              <td className="px-3 py-2"><span className="inline-flex items-center gap-1.5"><span className="h-2.5 w-2.5 rounded-full" style={{ background: themeColor(n.cluster) }} />{theme.get(n.cluster)}</span></td>
              <td className="px-3 py-2">{n.year ?? ""}</td>
              <td className="px-3 py-2 text-right tabular-nums">{n.citedBy.toLocaleString()}</td>
              <td className="px-3 py-2">{n.seed ? "Starting paper" : <span className="inline-block h-1.5 rounded-full bg-green" style={{ width: `${Math.max(6, Math.min(80, n.score * 160))}px` }} />}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

function Overview({ g, insights, m, counts, setSel, setTheme, theme }: { g: MapGraph; insights: MapInsights | null; m: ResearchMap; counts: { include: number; missing: number }; setSel: (id: string) => void; setTheme: (t: number | null) => void; theme: number | null }) {
  const all = new Map([...g.nodes, ...g.foundations, ...g.frontier].map((n) => [n.id, n]));
  const [busy, start] = useTransition();
  return (
    <div className="flex flex-col gap-5 text-sm">
      <div>
        <p className="text-[13px] text-ink-muted">{g.nodes.length} papers, chosen from {g.poolSize} connected to {m.projectId ? "your search" : "your starting papers"}, in {g.clusters.length} themes.{m.projectId && counts.missing ? ` ${counts.missing} of them aren't in your search yet.` : ""}</p>
        {insights?.overview && <p className="mt-2 text-[14.5px] leading-relaxed">{insights.overview}</p>}
        {insights && <p className="mt-1 text-[11.5px] text-ink-muted">Written by AI from the papers&apos; titles, years and abstracts. Check before you rely on it.</p>}
      </div>
      <section>
        <h3 className="font-extrabold">Themes</h3>
        <ul className="mt-2 flex flex-col gap-2">
          {g.clusters.map((c: MapCluster) => (
            <li key={c.id}>
              <button onClick={() => setTheme(theme === c.id ? null : c.id)} className={`w-full rounded-sm p-2 text-left hover:bg-parchment ${theme === c.id ? "bg-green-tint" : ""}`}>
                <span className="flex items-center gap-2 font-bold"><span className="h-3 w-3 flex-none rounded-full" style={{ background: themeColor(c.id) }} />{c.name}</span>
                <span className="mt-0.5 block text-[12.5px] text-ink-muted">{c.size} papers{c.from ? `, ${c.from}–${c.to}` : ""}{c.summary ? `. ${c.summary}` : ""}</span>
              </button>
            </li>
          ))}
        </ul>
      </section>
      {insights?.emerging && <section><h3 className="font-extrabold">What&apos;s growing</h3><p className="mt-1">{insights.emerging}</p></section>}
      {(insights?.bridges || g.nodes.some((n) => n.bridge)) && (
        <section>
          <h3 className="font-extrabold">Bridges between themes</h3>
          {insights?.bridges && <p className="mt-1">{insights.bridges}</p>}
          <ul className="mt-1.5 flex flex-col gap-1">{g.nodes.filter((n) => n.bridge).map((n) => <PaperLink key={n.id} n={n} setSel={setSel} />)}</ul>
        </section>
      )}
      {!!insights?.gaps.length && (
        <section>
          <h3 className="font-extrabold">Possible gaps and directions</h3>
          <ul className="mt-1.5 flex flex-col gap-2">
            {insights.gaps.map((x, i) => (
              <li key={i} className="rounded-sm border-l-4 border-amber bg-parchment px-3 py-2"><b>{x.title}</b><span className="block text-[12.5px] text-ink-muted">{x.why}</span></li>
            ))}
          </ul>
        </section>
      )}
      {!!insights?.readingOrder.length && (
        <section>
          <h3 className="font-extrabold">Suggested reading order</h3>
          <ol className="mt-1.5 flex list-decimal flex-col gap-1.5 pl-5">
            {insights.readingOrder.map((r) => {
              const n = all.get(r.id);
              return n ? (
                <li key={r.id}>
                  <button onClick={() => setSel(r.id)} className="text-left font-bold text-green hover:underline">{n.title}</button>
                  <span className="block text-[12.5px] text-ink-muted">{label(n)}. {r.why}</span>
                </li>
              ) : null;
            })}
          </ol>
        </section>
      )}
      {!!g.foundations.length && (
        <section>
          <h3 className="font-extrabold">Foundations</h3>
          <p className="text-[12.5px] text-ink-muted">Cited by much of this map, though outside it: the classics the field builds on.</p>
          <ul className="mt-1.5 flex flex-col gap-1">{g.foundations.map((n) => <PaperLink key={n.id} n={n} setSel={setSel} extra={`cited by ${n.refCount} map papers`} />)}</ul>
        </section>
      )}
      {!!g.frontier.length && (
        <section>
          <h3 className="font-extrabold">Newest work building on this</h3>
          <p className="text-[12.5px] text-ink-muted">Recent papers that cite several papers on the map.</p>
          <ul className="mt-1.5 flex flex-col gap-1">{g.frontier.map((n) => <PaperLink key={n.id} n={n} setSel={setSel} extra={`cites ${n.refCount} map papers`} />)}</ul>
        </section>
      )}
      <section className="flex flex-col gap-2 border-t border-line pt-4">
        <h3 className="font-extrabold">Export</h3>
        <div className="flex flex-wrap gap-2">
          <a href={`/api/map/${m.id}?what=csv`} className="btn-outline min-h-9 px-3 text-sm">Spreadsheet</a>
          <a href={`/api/map/${m.id}?what=ris`} className="btn-outline min-h-9 px-3 text-sm">References (.ris)</a>
        </div>
        <p className="text-[12.5px] text-ink-muted">Save the map as a picture with the download button on the map.</p>
        <div className="mt-2 flex flex-wrap gap-3">
          <button disabled={busy} onClick={() => start(async () => { await rebuildMapAction(m.id, Math.min(100, m.size + 25)); window.location.reload(); })} className="font-bold text-green">{busy ? "Starting…" : `Make it bigger (${Math.min(100, m.size + 25)} papers)`}</button>
          <button disabled={busy} onClick={() => start(async () => { await rebuildMapAction(m.id); window.location.reload(); })} className="text-ink-muted">Rebuild</button>
          <form action={() => deleteMapAction(m.id)} onSubmit={(e) => { if (!confirm("Delete this map?")) e.preventDefault(); }}>
            <button className="text-red-700">Delete map</button>
          </form>
        </div>
      </section>
    </div>
  );
}

function PaperLink({ n, setSel, extra }: { n: MapNode; setSel: (id: string) => void; extra?: string }) {
  return (
    <li>
      <button onClick={() => setSel(n.id)} className="text-left hover:underline">
        <span className="font-bold">{n.title}</span>
        <span className="block text-[12px] text-ink-muted">{label(n)}{extra ? ` · ${extra}` : ""}</span>
      </button>
    </li>
  );
}

function Paper({ n, m, g, canListen, onClose, onRefresh, all }: { n: MapNode; m: ResearchMap; g: MapGraph; canListen: boolean; onClose: () => void; onRefresh: () => Promise<void>; all: Map<string, MapNode> }) {
  const [busy, start] = useTransition();
  const [msg, setMsg] = useState<string | null>(null);
  const theme = g.clusters.find((c) => c.id === n.cluster);
  const kind = g.foundations.some((f) => f.id === n.id) ? "Foundation" : g.frontier.some((f) => f.id === n.id) ? "Newest work" : n.seed ? "Your starting paper" : null;
  const neighbours = g.edges
    .filter((e) => e.s === n.id || e.t === n.id)
    .sort((a, b) => b.w - a.w)
    .slice(0, 5)
    .map((e) => all.get(e.s === n.id ? e.t : e.s))
    .filter((x): x is MapNode => !!x);
  const run = (fn: () => Promise<{ error?: string; ok?: string } | undefined>) =>
    start(async () => {
      setMsg(null);
      const r = await fn();
      if (r?.error) setMsg(r.error);
      else if (r?.ok) {
        setMsg(r.ok);
        await onRefresh();
      }
    });
  return (
    <div className="flex flex-col gap-3 text-sm">
      <button onClick={onClose} className="self-start text-[13px] font-bold text-green">‹ Back to the overview</button>
      <div className="flex flex-wrap gap-1.5">
        {kind && <span className="rounded-full bg-amber px-2 py-0.5 text-[11px] font-bold text-ink uppercase">{kind}</span>}
        {theme && <span className="rounded-full px-2 py-0.5 text-[11px] font-bold text-white" style={{ background: themeColor(theme.id) }}>{theme.name}</span>}
        {n.bridge && <span className="rounded-full bg-ink px-2 py-0.5 text-[11px] font-bold text-white">Bridge between themes</span>}
        {n.status && <span className="rounded-full border px-2 py-0.5 text-[11px] font-bold" style={{ borderColor: STATUS[n.status].ring }}>{STATUS[n.status].label}</span>}
      </div>
      <h3 className="text-[17px] leading-snug font-extrabold">{n.title}</h3>
      <p className="text-[13px] text-ink-muted">
        {n.authors.slice(0, 6).join(", ")}{n.authors.length > 6 ? " et al." : ""}
        <br />
        {[n.year, n.venue, `cited ${n.citedBy.toLocaleString()} times`].filter(Boolean).join(" · ")}
      </p>
      {n.abstract ? <p className="leading-relaxed">{n.abstract}</p> : <p className="text-ink-muted">No abstract available.</p>}
      <div className="flex flex-col gap-2">
        {m.projectId && !n.status && (
          <button disabled={busy} onClick={() => run(() => addToFolderAction(m.id, n.id))} className="btn-amber min-h-10 justify-center text-sm">{busy ? "Adding…" : "Add to my folder"}</button>
        )}
        {canListen && n.oaUrl && (
          <button disabled={busy} onClick={() => run(() => listenToWorkAction(m.id, n.id))} className="btn-outline min-h-10 justify-center text-sm"><Icon name="headphones" size={15} /> Listen to it</button>
        )}
        <button disabled={busy} onClick={() => run(() => mapFromPaperAction(n.id))} className="btn-outline min-h-10 justify-center text-sm">Map from this paper</button>
        <div className="flex flex-wrap gap-3 pt-1">
          {n.doi && <a href={`https://doi.org/${n.doi}`} target="_blank" rel="noreferrer" className="font-bold text-green">Publisher page ↗</a>}
          {n.oaUrl && <a href={n.oaUrl} target="_blank" rel="noreferrer" className="font-bold text-green">Free copy ↗</a>}
          <a href={`https://openalex.org/${n.id}`} target="_blank" rel="noreferrer" className="text-ink-muted">OpenAlex ↗</a>
        </div>
        {msg && <p className="text-[13px] text-green">{msg}</p>}
      </div>
      {!!neighbours.length && (
        <div className="border-t border-line pt-3">
          <h4 className="font-bold">Most similar on the map</h4>
          <ul className="mt-1 flex flex-col gap-1">
            {neighbours.map((x) => (
              <li key={x.id} className="text-[13px]">{x.title} <span className="text-ink-muted">({label(x)})</span></li>
            ))}
          </ul>
        </div>
      )}
      {!m.projectId && <p className="text-[12px] text-ink-muted">Tip: make a map from a <Link href="/tools/find" className="font-bold text-green">Literature Retrieval</Link> search to add papers straight to your folder.</p>}
    </div>
  );
}
