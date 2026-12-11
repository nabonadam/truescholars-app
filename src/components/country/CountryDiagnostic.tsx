"use client";

import { useRouter } from "next/navigation";
import { useEffect, useMemo, useState, useTransition } from "react";
import { Icon } from "@/components/Icons";
import {
  INCOME_NAMES, MODELS, REGION_ORDER, aligned, fmt, latest, suffix, verdict,
  type Indicator, type Model, type Series,
} from "@/lib/countryDiagnostic";
import type { Comparison, Slice } from "@/server/worldBank";

type Lite = { iso3: string; name: string; region: string; income: string };
const STEPS = [{ key: "c", title: "Country" }, ...MODELS.map((m) => ({ key: m.key, title: m.title })), { key: "sum", title: "Summary" }];
const NOTES_KEY = "ts-country-notes-v1";
const incomeName = (code: string) => INCOME_NAMES[code] ?? "Not classified";

export function CountryDiagnostic({ countries, slice }: { countries: Lite[]; slice: Slice | null }) {
  const router = useRouter();
  const [pending, start] = useTransition();
  const [step, setStep] = useState(slice ? "c" : "c");
  const [region, setRegion] = useState(slice?.country.region ?? "West Africa");
  const [notes, setNotes] = useState<Record<string, string>>({});

  useEffect(() => {
    try { setNotes(JSON.parse(localStorage.getItem(NOTES_KEY) ?? "{}")); } catch { /* private mode */ }
  }, []);
  const saveNote = (k: string, v: string) => {
    const n = { ...notes, [k]: v };
    setNotes(n);
    try { localStorage.setItem(NOTES_KEY, JSON.stringify(n)); } catch { /* private mode */ }
  };

  const go = (c: string | null, vs?: string | null) => {
    const q = new URLSearchParams();
    if (c) q.set("c", c);
    if (vs) q.set("vs", vs);
    start(() => router.push(`/tools/country${q.size ? `?${q}` : ""}`, { scroll: false }));
  };
  const goStep = (k: string) => {
    setStep(k);
    window.scrollTo({ top: 0, behavior: "smooth" });
  };

  const idx = STEPS.findIndex((s) => s.key === step);
  return (
    <div className="mx-auto max-w-6xl">
      <nav aria-label="Steps" className="sticky top-0 z-10 -mx-5 mb-6 border-b border-line bg-parchment/95 px-5 backdrop-blur">
        <div className="flex gap-1 overflow-x-auto py-2">
          {STEPS.map((s, i) => (
            <button
              key={s.key}
              type="button"
              disabled={!slice && i > 0}
              aria-current={step === s.key ? "step" : undefined}
              onClick={() => goStep(s.key)}
              className={`flex min-h-11 shrink-0 items-center gap-2 rounded-full py-1.5 pr-4 pl-1.5 text-[14.5px] font-bold disabled:opacity-40 ${
                step === s.key ? "bg-green text-white" : "text-ink-muted hover:text-ink"
              }`}
            >
              <span className={`grid h-7 w-7 place-items-center rounded-full text-[13px] ${step === s.key ? "bg-amber text-ink" : slice && i < idx ? "bg-green text-white" : "border-[1.5px] border-current"}`}>
                {slice && i < idx && step !== s.key ? <Icon name="check" size={14} /> : i + 1}
              </span>
              {s.title}
            </button>
          ))}
        </div>
      </nav>

      <div className={pending ? "opacity-60 transition-opacity" : ""} aria-busy={pending}>
        {step === "c" || !slice ? (
          <Pick countries={countries} slice={slice} region={region} setRegion={setRegion} go={go} next={() => goStep("fin")} />
        ) : step === "sum" ? (
          <Summary slice={slice} notes={notes} back={() => goStep("tax")} />
        ) : (
          <ModelStep
            model={MODELS.find((m) => m.key === step)!}
            n={idx + 1}
            slice={slice}
            note={notes[`${slice.country.iso3}:${step}`] ?? ""}
            setNote={(v) => saveNote(`${slice.country.iso3}:${step}`, v)}
            back={() => goStep(STEPS[idx - 1].key)}
            next={STEPS[idx + 1]}
            goNext={() => goStep(STEPS[idx + 1].key)}
          />
        )}
      </div>

      <footer className="mt-12 grid gap-2 border-t border-line pt-6 text-[13.5px] text-ink-muted">
        <p><b className="text-ink">Sources.</b> World Bank, World Development Indicators and the Global Findex Database (survey waves 2011–2024), through the World Bank API{slice ? `, updated ${new Date(slice.fetchedAt).toLocaleDateString("en-GB", { day: "numeric", month: "long", year: "numeric" })}` : ""}. Income groups and regions follow the World Bank; Africa is split into the UN&apos;s sub-regions.</p>
        <p><b className="text-ink">How averages work.</b> The income-group, regional and world figures are the World Bank&apos;s official aggregates. They are weighted by population, so large countries pull them strongly (India, for example, dominates the lower-middle-income figure). &ldquo;Regional peers&rdquo; is the simple average of the other countries in the same region and income group, using each one&apos;s latest value. Where a figure is missing the tool says so and does not estimate.</p>
      </footer>
    </div>
  );
}

function Pick({ countries, slice, region, setRegion, go, next }: { countries: Lite[]; slice: Slice | null; region: string; setRegion: (r: string) => void; go: (c: string | null, vs?: string | null) => void; next: () => void }) {
  const regions = REGION_ORDER.filter((r) => countries.some((c) => c.region === r));
  const inRegion = countries.filter((c) => c.region === region);
  const byIncome = ["LIC", "LMC", "UMC", "HIC", ""].map((g) => ({ g, list: inRegion.filter((c) => (g ? c.income === g : !INCOME_NAMES[c.income])) })).filter((x) => x.list.length);
  const chip = (on: boolean) => `min-h-11 rounded-full border-[1.5px] px-4 py-2 text-[15px] font-medium ${on ? "border-green bg-green text-white" : "border-line bg-white text-ink hover:border-green"}`;
  const c = slice?.country;
  return (
    <div>
      <h2 className="text-[30px] leading-tight font-extrabold sm:text-[38px]">Step 1 · Choose your country</h2>
      <p className="mt-2 max-w-2xl text-ink-muted">The country you choose is your case study for the whole exercise. Its income group decides which averages you compare it with.</p>

      <p className="label mt-6">Region</p>
      <div className="flex flex-wrap gap-2">
        {regions.map((r) => (
          <button key={r} type="button" aria-pressed={region === r} onClick={() => setRegion(r)} className={chip(region === r)}>{r}</button>
        ))}
      </div>

      <p className="label mt-6">Country</p>
      <div className="grid gap-5 sm:grid-cols-2 lg:grid-cols-3">
        {byIncome.map(({ g, list }) => (
          <div key={g || "none"}>
            <p className="mb-2 text-[13px] font-bold text-ink-muted">{g ? INCOME_NAMES[g] : "Not classified"}</p>
            <div className="flex flex-wrap gap-2">
              {list.map((x) => (
                <button key={x.iso3} type="button" aria-pressed={c?.iso3 === x.iso3} onClick={() => go(x.iso3)} className={chip(c?.iso3 === x.iso3)}>{x.name}</button>
              ))}
            </div>
          </div>
        ))}
      </div>

      {c ? (
        <div className="card mt-8">
          <div className="grid grid-cols-2 gap-x-6 gap-y-4 md:grid-cols-3 lg:grid-cols-6">
            <Fact k="Country" v={c.name} />
            <Fact k="Region" v={c.region} />
            <Fact k="World Bank region" v={c.wbRegion} />
            <Fact k="Income group" v={incomeName(c.income)} />
            <Fact k={`GDP per person${slice.gdp.me ? ` (${slice.gdp.me[0]})` : ""}`} v={slice.gdp.me ? fmt(slice.gdp.me[1], true) : "—"} />
            <Fact k={`${incomeName(c.income)} average`} v={slice.gdp.group ? fmt(slice.gdp.group[1], true) : "—"} />
          </div>
          <div className="mt-5 flex flex-wrap items-center gap-3 border-t border-line pt-5">
            <label htmlFor="vs" className="text-sm font-bold">Also compare with</label>
            <select id="vs" className="field w-auto min-w-56" value={slice.vs?.iso3 ?? ""} onChange={(e) => go(c.iso3, e.target.value || null)}>
              <option value="">No second country</option>
              {countries.filter((x) => x.iso3 !== c.iso3).map((x) => <option key={x.iso3} value={x.iso3}>{x.name}</option>)}
            </select>
            {slice.peerNames.length > 0 && <span className="text-sm text-ink-muted">Regional peers: {slice.peerNames.join(", ")}</span>}
          </div>
        </div>
      ) : (
        <p className="mt-8 text-ink-muted">Pick a country to begin.</p>
      )}

      {c && (
        <div className="mt-8 flex justify-end">
          <button type="button" className="btn-primary" onClick={next}>Next: Fintech access <span aria-hidden="true">→</span></button>
        </div>
      )}
    </div>
  );
}

function Fact({ k, v }: { k: string; v: string }) {
  return (
    <div>
      <span className="block text-[13px] text-ink-muted">{k}</span>
      <strong className="font-display text-[22px] leading-tight">{v}</strong>
    </div>
  );
}

function ModelStep({ model, n, slice, note, setNote, back, next, goNext }: { model: Model; n: number; slice: Slice; note: string; setNote: (v: string) => void; back: () => void; next: { key: string; title: string }; goNext: () => void }) {
  const g = incomeName(slice.country.income);
  return (
    <div>
      <h2 className="text-[30px] leading-tight font-extrabold sm:text-[38px]">Step {n} · {model.title}</h2>
      <p className="mt-2 max-w-2xl text-ink-muted">{model.line} {slice.country.name} is compared with the {g.toLowerCase()} average.</p>
      <div className="mt-6 grid gap-5">
        {model.indicators.map((ind) => <Row key={ind.id} ind={ind} slice={slice} r={slice.rows[ind.id]} />)}
      </div>
      <div className="mt-8">
        <label htmlFor="note" className="label">Your insights on {model.title.toLowerCase()}</label>
        <textarea id="note" className="field min-h-28" value={note} onChange={(e) => setNote(e.target.value)} placeholder="What stands out? Which gaps might be binding constraints?" />
        <p className="mt-1 text-[13px] text-ink-muted">Saved in this browser only.</p>
      </div>
      <div className="mt-8 flex flex-wrap justify-between gap-3">
        <button type="button" className="btn-outline" onClick={back}><span aria-hidden="true">←</span> Back</button>
        <button type="button" className="btn-primary" onClick={goNext}>Next: {next.title} <span aria-hidden="true">→</span></button>
      </div>
    </div>
  );
}

function Row({ ind, slice, r }: { ind: Indicator; slice: Slice; r: Comparison }) {
  const c = slice.country;
  const me = latest(r.me);
  const grp = aligned(r.group, me);
  const v = verdict(ind, me, grp);
  const list: { name: string; p: [number, number] | null; tone: string; strong?: boolean }[] = [
    { name: c.name, p: me, tone: "bg-amber", strong: true },
    ...(slice.vs ? [{ name: slice.vs.name, p: aligned(r.vs, me), tone: "bg-green" }] : []),
    { name: `${incomeName(c.income)} avg.`, p: grp, tone: "bg-ink-muted/45" },
    { name: `Regional peers${r.peers ? ` (${r.peers.n})` : ""}`, p: r.peers ? [0, r.peers.value] : null, tone: "bg-ink-muted/45" },
    ...(slice.regionAggName ? [{ name: slice.regionAggName, p: aligned(r.region, me), tone: "bg-ink-muted/45" }] : []),
    { name: "World", p: aligned(r.world, me), tone: "bg-ink-muted/45" },
  ];
  const max = Math.max(ind.unit === "%" ? 100 : 0, ...list.map((l) => l.p?.[1] ?? 0)) || 1;

  let gap: string | null = null;
  if (ind.gender) {
    const w = latest(r.women), m = latest(r.men);
    if (w && m) {
      const d = m[1] - w[1];
      const gw = aligned(r.groupWomen, w), gm = aligned(r.groupMen, m);
      gap = `Men ${fmt(m[1])}%, women ${fmt(w[1])}%: a gap of ${fmt(Math.abs(d))} pts${d < 0 ? " in women's favour" : ""}${gw && gm ? `, compared with ${fmt(Math.abs(gm[1] - gw[1]))} pts across ${incomeName(c.income).toLowerCase()} countries` : ""}.`;
    }
  }

  return (
    <article className="card grid gap-6 lg:grid-cols-[1.25fr_1fr]">
      <div className="min-w-0">
        <h3 className="text-[22px] font-bold">{ind.name}</h3>
        <p className="mt-1 text-[14px] text-ink-muted">{ind.question}</p>
        {me ? (
          <>
            <div className="mt-3 flex flex-wrap items-baseline gap-x-3">
              <strong className="font-display text-[44px] leading-none font-extrabold">{fmt(me[1])}{suffix(ind.unit)}</strong>
              <span className="text-[14px] text-ink-muted">{ind.unit === "%" ? "" : `${ind.unit} · `}{c.name}, {me[0]}</span>
            </div>
            <span className={`mt-3 inline-block rounded-full px-3 py-1 text-[13px] font-bold ${v?.lagging ? "bg-amber-tint text-amber-deep" : "bg-green-tint text-green"}`}>
              {v ? v.text : "No official income-group average for this indicator"}
              {v && grp && grp[0] !== me[0] ? ` (group figure from ${grp[0]})` : ""}
            </span>
          </>
        ) : (
          <p className="mt-3 text-[14.5px] text-ink-muted">The World Bank has no recent figure for {c.name} on this indicator. Note it in your plan and check national sources.</p>
        )}
        <div className="mt-4 grid gap-1.5">
          {list.map((l) => (
            <div key={l.name} className={`grid grid-cols-[minmax(0,10.5em)_minmax(0,1fr)_4.5em] items-center gap-3 text-[14px] ${l.strong ? "font-bold" : ""}`}>
              <span className="truncate" title={l.name}>{l.name}</span>
              <span className="h-3.5 overflow-hidden rounded bg-line">
                <span className={`block h-full rounded ${l.tone}`} style={{ width: `${l.p ? Math.max(0.5, (l.p[1] / max) * 100) : 0}%` }} />
              </span>
              <span className="text-right tabular-nums">{l.p ? `${fmt(l.p[1])}${suffix(ind.unit)}` : <span className="font-normal text-ink-muted">no data</span>}</span>
            </div>
          ))}
        </div>
        {gap && <p className="mt-4 rounded-r-sm border-l-[3px] border-amber bg-parchment px-3 py-2 text-[14px]"><b>Gender gap:</b> {gap}</p>}
      </div>
      <div className="min-w-0">
        <p className="label">Over time</p>
        <Trend lines={[
          { s: r.me, cls: "stroke-amber", dot: "fill-amber", w: 2.5 },
          ...(slice.vs ? [{ s: r.vs, cls: "stroke-green", dot: "fill-green", w: 1.8 }] : []),
          { s: r.group, cls: "stroke-ink-muted/60", dot: "fill-ink-muted", w: 1.8 },
        ]} />
        <div className="mt-1 flex flex-wrap gap-x-4 gap-y-1 text-[13px] text-ink-muted">
          <span><i className="mr-1.5 inline-block h-[3px] w-3.5 bg-amber align-middle" />{c.name}</span>
          {slice.vs && <span><i className="mr-1.5 inline-block h-[3px] w-3.5 bg-green align-middle" />{slice.vs.name}</span>}
          <span><i className="mr-1.5 inline-block h-[3px] w-3.5 bg-ink-muted/60 align-middle" />{incomeName(c.income)} avg.</span>
        </div>
      </div>
    </article>
  );
}

function Trend({ lines }: { lines: { s?: Series; cls: string; dot: string; w: number }[] }) {
  const all = lines.flatMap((l) => l.s ?? []);
  if (all.length < 2) return <p className="text-[14px] text-ink-muted">Not enough years to show a trend.</p>;
  const W = 360, H = 130, L = 34, R = 8, T = 8, B = 20;
  const xs = all.map((a) => a[0]), x0 = Math.min(...xs), x1 = Math.max(...xs);
  const top = Math.max(...all.map((a) => a[1])) || 1;
  const X = (x: number) => L + (x1 === x0 ? 0 : ((x - x0) / (x1 - x0)) * (W - L - R));
  const Y = (y: number) => H - B - (y / (top * 1.08)) * (H - T - B);
  return (
    <svg viewBox={`0 0 ${W} ${H}`} className="block h-auto w-full" role="img" aria-label="Trend over time">
      <line x1={L} x2={W - R} y1={Y(0)} y2={Y(0)} className="stroke-line" />
      <text x={L - 5} y={Y(top) + 4} textAnchor="end" className="fill-ink-muted text-[10px]">{fmt(top)}</text>
      <text x={L - 5} y={Y(0) + 4} textAnchor="end" className="fill-ink-muted text-[10px]">0</text>
      <text x={L} y={H - 4} className="fill-ink-muted text-[10px]">{x0}</text>
      <text x={W - R} y={H - 4} textAnchor="end" className="fill-ink-muted text-[10px]">{x1}</text>
      {lines.map((l, i) => l.s?.length ? (
        <g key={i}>
          <polyline fill="none" strokeWidth={l.w} strokeLinejoin="round" className={l.cls} points={l.s.map((a) => `${X(a[0])},${Y(a[1])}`).join(" ")} />
          {l.s.length < 7 && l.s.map((a) => <circle key={a[0]} cx={X(a[0])} cy={Y(a[1])} r={3} className={l.dot} />)}
        </g>
      ) : null)}
    </svg>
  );
}

function Summary({ slice, notes, back }: { slice: Slice; notes: Record<string, string>; back: () => void }) {
  const c = slice.country;
  const g = incomeName(c.income);
  const rows = useMemo(() => MODELS.flatMap((m) => m.indicators.map((ind) => {
    const r = slice.rows[ind.id], me = latest(r.me), grp = aligned(r.group, me);
    return { m, ind, me, grp, v: verdict(ind, me, grp) };
  })), [slice]);
  const lag = rows.filter((x) => x.v?.lagging).sort((a, b) => b.v!.rel - a.v!.rel);
  const [copied, setCopied] = useState<string | null>(null);

  const text = () => {
    let t = `Country diagnostic: ${c.name} (${g}, ${c.region})\n\n`;
    for (const m of MODELS) {
      t += `${m.title.toUpperCase()}\n`;
      for (const x of rows.filter((r) => r.m === m)) t += `- ${x.ind.name}: ${x.me ? `${fmt(x.me[1])}${suffix(x.ind.unit)}${x.ind.unit === "%" ? "" : ` ${x.ind.unit}`} (${x.me[0]})` : "no data"}${x.v ? ` — ${x.v.text}` : ""}\n`;
      const n = notes[`${c.iso3}:${m.key}`];
      if (n) t += `My insights: ${n}\n`;
      t += "\n";
    }
    t += `CANDIDATE BINDING CONSTRAINTS\n${lag.length ? lag.map((x) => `- ${x.ind.name} (${x.m.title})`).join("\n") : "- none flagged"}\n\nSource: World Bank WDI and Global Findex, via The True Scholars Country Diagnostic.`;
    return t;
  };
  const copy = () => navigator.clipboard?.writeText(text()).then(() => setCopied("Copied. Paste it into your report or an email."), () => setCopied("Your browser blocked copying. Select the table and copy it by hand."));

  return (
    <div>
      <h2 className="text-[30px] leading-tight font-extrabold sm:text-[38px]">Step 6 · Summary for {c.name}</h2>
      <p className="mt-2 max-w-2xl text-ink-muted">Indicators where {c.name} trails the {g.toLowerCase()} average by more than 5%, largest gap first. The figure shows how far behind it is. These are your candidate binding constraints to investigate.</p>
      <div className="mt-6 grid gap-3">
        {lag.length ? lag.map((x) => (
          <div key={x.ind.id} className="flex items-baseline gap-4 rounded-md bg-amber-tint px-5 py-4">
            <b className="font-display min-w-[3.2em] text-[28px] text-amber-deep">−{Math.round(x.v!.rel * 100)}%</b>
            <span><strong>{x.ind.name}</strong> · {x.m.title}<br /><span className="text-[13.5px] text-ink-muted">{x.v!.text}: {fmt(x.me![1])}{suffix(x.ind.unit)} vs {fmt(x.grp![1])}{suffix(x.ind.unit)}</span></span>
          </div>
        )) : <div className="rounded-md bg-green-tint px-5 py-4">{c.name} is not clearly behind its income-group average on any indicator with a clear direction. Look at the trends and gender gaps instead.</div>}
      </div>
      <div className="card mt-6 overflow-x-auto p-0">
        <table className="w-full border-collapse text-[14.5px]">
          <thead><tr className="text-left text-[13px] text-ink-muted"><th className="p-3">Indicator</th><th className="p-3">{c.name}</th><th className="p-3">{g} avg.</th><th className="p-3">Status</th></tr></thead>
          <tbody>
            {rows.map((x) => (
              <tr key={x.ind.id} className="border-t border-line align-top">
                <td className="p-3"><span className="text-[12.5px] text-ink-muted">{x.m.title}</span><br />{x.ind.name}</td>
                <td className="p-3 whitespace-nowrap tabular-nums">{x.me ? `${fmt(x.me[1])}${suffix(x.ind.unit)} (${x.me[0]})` : "no data"}</td>
                <td className="p-3 whitespace-nowrap tabular-nums">{x.grp ? `${fmt(x.grp[1])}${suffix(x.ind.unit)}` : "—"}</td>
                <td className="p-3">{x.v ? (x.v.lagging ? <b className="text-amber-deep">Lagging</b> : x.ind.d === 0 ? (x.v.diff > 0 ? "Above" : "Below") : "On track") : "—"}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <div className="mt-8 flex flex-wrap justify-between gap-3">
        <button type="button" className="btn-outline" onClick={back}><span aria-hidden="true">←</span> Back</button>
        <button type="button" className="btn-amber" onClick={copy}><Icon name="copy" size={16} /> Copy my diagnosis</button>
      </div>
      {copied && <p role="status" className="mt-3 text-right text-[14px] text-ink-muted">{copied}</p>}
    </div>
  );
}
