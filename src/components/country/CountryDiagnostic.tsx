"use client";

import { useRouter } from "next/navigation";
import { useEffect, useId, useMemo, useRef, useState, useTransition } from "react";
import { Icon, type IconName } from "@/components/Icons";
import {
  INCOME_NAMES, MODELS, REGION_ORDER, aligned, fmt, latest, suffix, verdict,
  type Indicator, type Model, type Series,
} from "@/lib/countryDiagnostic";
import type { Comparison, Slice } from "@/server/worldBank";

type Lite = { iso3: string; name: string; region: string; income: string };
const STEPS = [{ key: "c", title: "Overview" }, ...MODELS.map((m) => ({ key: m.key, title: m.title })), { key: "sum", title: "Summary" }];
const NOTES_KEY = "ts-country-notes-v1";
const ICONS: Record<string, IconName> = { fin: "wallet", net: "screen", trd: "package", tax: "receipt" };
const POPULAR = ["GHA", "NGA", "KEN", "ZAF", "EGY", "IND", "IDN", "BRA"];
const incomeName = (code: string) => INCOME_NAMES[code] ?? "Not classified";
const GRID = "pointer-events-none absolute inset-0 opacity-[0.07] [background-image:linear-gradient(#fff_1px,transparent_1px),linear-gradient(90deg,#fff_1px,transparent_1px)] [background-size:28px_28px]";

export function CountryDiagnostic({ countries, slice }: { countries: Lite[]; slice: Slice | null }) {
  const router = useRouter();
  const [pending, start] = useTransition();
  const [step, setStep] = useState("c");
  const [notes, setNotes] = useState<Record<string, string>>({});

  useEffect(() => {
    try { setNotes(JSON.parse(localStorage.getItem(NOTES_KEY) ?? "{}")); } catch { /* private mode */ }
  }, []);
  useEffect(() => setStep("c"), [slice?.country.iso3]);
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
    document.getElementById("steps")?.scrollIntoView({ behavior: "smooth" });
  };

  if (!slice) return <Landing countries={countries} go={go} pending={pending} />;

  const idx = STEPS.findIndex((s) => s.key === step);
  return (
    <div>
      <CountryHero slice={slice} countries={countries} go={go} pending={pending} />
      <div className="px-5 py-8 sm:py-10">
        <div className="mx-auto max-w-6xl">
          <nav id="steps" aria-label="Steps" className="sticky top-0 z-10 -mx-5 mb-8 scroll-mt-2 border-b border-line bg-parchment/95 px-5 backdrop-blur">
            <div className="flex gap-1 overflow-x-auto py-2">
              {STEPS.map((s, i) => (
                <button key={s.key} type="button" aria-current={step === s.key ? "step" : undefined} onClick={() => goStep(s.key)}
                  className={`flex min-h-11 shrink-0 items-center gap-2 rounded-full py-1.5 pr-4 pl-1.5 text-[14.5px] font-bold ${step === s.key ? "bg-green text-white" : "text-ink-muted hover:text-ink"}`}>
                  <span className={`grid h-7 w-7 place-items-center rounded-full text-[13px] ${step === s.key ? "bg-amber text-ink" : i < idx ? "bg-green text-white" : "border-[1.5px] border-current"}`}>
                    {i < idx ? <Icon name="check" size={14} /> : i + 1}
                  </span>
                  {s.title}
                </button>
              ))}
            </div>
          </nav>
          <div className={pending ? "opacity-60 transition-opacity" : ""} aria-busy={pending}>
            {step === "c" ? (
              <Overview slice={slice} open={goStep} />
            ) : step === "sum" ? (
              <Summary slice={slice} notes={notes} back={() => goStep("tax")} />
            ) : (
              <ModelStep model={MODELS.find((m) => m.key === step)!} n={idx + 1} slice={slice}
                note={notes[`${slice.country.iso3}:${step}`] ?? ""} setNote={(v) => saveNote(`${slice.country.iso3}:${step}`, v)}
                back={() => goStep(STEPS[idx - 1].key)} next={STEPS[idx + 1]} goNext={() => goStep(STEPS[idx + 1].key)} />
            )}
          </div>
          <Sources fetchedAt={slice.fetchedAt} />
        </div>
      </div>
    </div>
  );
}

/* ---------------- Landing: the picker is the hero ---------------- */

function Landing({ countries, go, pending }: { countries: Lite[]; go: (c: string | null, vs?: string | null) => void; pending: boolean }) {
  const count = countries.length;
  const byIso = useMemo(() => new Map(countries.map((c) => [c.iso3, c])), [countries]);
  return (
    <div>
      <section className="relative overflow-hidden bg-green-deep text-white">
        <div className={GRID} />
        <div className="pointer-events-none absolute -top-40 -right-40 h-[520px] w-[520px] rounded-full border-[60px] border-white/[0.04]" aria-hidden="true" />
        <div className="relative mx-auto grid max-w-6xl items-center gap-10 px-5 py-12 sm:py-16 lg:grid-cols-[1.05fr_1fr]">
          <div>
            <span className="inline-flex items-center gap-2 rounded-full bg-white/10 px-3 py-1 text-[12.5px] font-bold text-amber">
              <Icon name="globe" size={14} /> Country Diagnostic · Free
            </span>
            <h1 className="mt-5 text-[38px] leading-[1.04] font-extrabold sm:text-[54px]">
              Find the constraints holding a country back.
            </h1>
            <p className="mt-4 max-w-xl text-[17.5px] text-on-green-muted">
              A guided, step-by-step diagnosis of fintech access, internet, trade and tax for {count} countries. Every figure is set against
              the country&apos;s income group, its regional peers and the world, on official World Bank data.
            </p>
            <dl className="mt-8 grid max-w-lg grid-cols-3 gap-4 border-t border-white/15 pt-6">
              {[[String(count), "countries"], [String(MODELS.reduce((a, m) => a + m.indicators.length, 0)), "indicators"], ["2011+", "years of trends"]].map(([v, k]) => (
                <div key={k}><dt className="sr-only">{k}</dt><dd className="font-display text-[30px] leading-none font-extrabold text-amber">{v}</dd><span className="mt-1 block text-[13.5px] text-on-green-muted">{k}</span></div>
              ))}
            </dl>
          </div>
          <PickerPanel countries={countries} go={go} pending={pending} />
        </div>
      </section>

      <section className="border-b border-line bg-white px-5 py-5">
        <div className="mx-auto flex max-w-6xl flex-wrap items-center gap-x-3 gap-y-2">
          <span className="text-[13.5px] font-bold text-ink-muted">Popular:</span>
          {POPULAR.filter((p) => byIso.has(p)).map((p) => (
            <button key={p} type="button" onClick={() => go(p)} className="rounded-full border border-line bg-parchment px-3.5 py-1.5 text-[14px] font-medium hover:border-green hover:text-green">
              {byIso.get(p)!.name}
            </button>
          ))}
        </div>
      </section>

      <section className="px-5 py-14">
        <div className="mx-auto max-w-6xl">
          <span className="eyebrow">What you diagnose</span>
          <h2 className="mt-2 max-w-2xl text-[30px] leading-tight font-extrabold sm:text-[38px]">Four models, one picture of where a country lags</h2>
          <div className="mt-8 grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
            {MODELS.map((m) => (
              <div key={m.key} className="card flex flex-col gap-3 p-5">
                <span className="grid h-11 w-11 place-items-center rounded-[13px] bg-green text-amber"><Icon name={ICONS[m.key]} size={22} /></span>
                <h3 className="text-[20px] font-bold">{m.title}</h3>
                <p className="text-[14.5px] text-ink-muted">{m.line}</p>
                <ul className="mt-auto grid gap-1.5 border-t border-line pt-3 text-[13.5px]">
                  {m.indicators.map((i) => <li key={i.id} className="flex items-center gap-2"><span className="h-1.5 w-1.5 shrink-0 rounded-full bg-amber" />{i.name}</li>)}
                </ul>
              </div>
            ))}
          </div>
        </div>
      </section>

      <section className="bg-green-tint px-5 py-14">
        <div className="mx-auto grid max-w-6xl gap-8 lg:grid-cols-[1fr_2fr]">
          <div>
            <span className="eyebrow">How it works</span>
            <h2 className="mt-2 text-[30px] leading-tight font-extrabold">From country to constraints in minutes</h2>
          </div>
          <ol className="grid gap-4 sm:grid-cols-3">
            {[
              ["Choose a country", "Pick a region and country. Its income group sets the benchmark automatically. Add a second country to compare if you like."],
              ["Work through each model", "See every indicator against the benchmarks, how it has moved since 2011, and the gap between men and women."],
              ["Get your diagnosis", "The summary ranks where the country falls furthest behind: your candidate binding constraints, ready to copy."],
            ].map(([t, d], i) => (
              <li key={t} className="rounded-md bg-white p-5">
                <span className="grid h-9 w-9 place-items-center rounded-full bg-amber font-display font-extrabold text-ink">{i + 1}</span>
                <h3 className="mt-3 text-[18px] font-bold">{t}</h3>
                <p className="mt-1 text-[14.5px] text-ink-muted">{d}</p>
              </li>
            ))}
          </ol>
        </div>
      </section>
      <div className="px-5 pb-10"><div className="mx-auto max-w-6xl"><Sources /></div></div>
    </div>
  );
}

function PickerPanel({ countries, go, pending, current, compact }: { countries: Lite[]; go: (c: string | null, vs?: string | null) => void; pending: boolean; current?: Slice; compact?: boolean }) {
  const [region, setRegion] = useState(current?.country.region ?? "");
  const [c, setC] = useState(current?.country.iso3 ?? "");
  const [vs, setVs] = useState(current?.vs?.iso3 ?? "");
  const regions = REGION_ORDER.filter((r) => countries.some((x) => x.region === r));
  const pool = region ? countries.filter((x) => x.region === region) : countries;
  const chosen = countries.find((x) => x.iso3 === c);
  const submit = (e: React.FormEvent) => { e.preventDefault(); if (c) go(c, vs || null); };

  return (
    <form onSubmit={submit} className={`rounded-lg bg-white p-6 text-ink shadow-[0_30px_80px_-20px_rgba(0,0,0,0.45)] sm:p-7 ${compact ? "" : "lg:ml-6"}`}>
      {!compact && (
        <div className="mb-5 flex items-center gap-3">
          <span className="grid h-10 w-10 place-items-center rounded-[12px] bg-amber text-ink"><Icon name="search" size={20} /></span>
          <div><p className="font-display text-[20px] leading-tight font-bold">Start a diagnosis</p><p className="text-[13.5px] text-ink-muted">Free · no sign-up</p></div>
        </div>
      )}
      <div className="grid gap-4">
        <div>
          <label htmlFor="region" className="label">Region</label>
          <select id="region" className="field" value={region} onChange={(e) => { setRegion(e.target.value); if (chosen && e.target.value && chosen.region !== e.target.value) setC(""); }}>
            <option value="">All regions</option>
            {regions.map((r) => <option key={r} value={r}>{r}</option>)}
          </select>
        </div>
        <Combo label="Country" options={pool} value={c} onChange={(v) => { setC(v); const x = countries.find((y) => y.iso3 === v); if (x && !region) setRegion(x.region); }} placeholder="Search for a country…" groupByRegion={!region} />
        {chosen && (
          <p className="-mt-1 flex flex-wrap gap-2 text-[13px]">
            <span className="rounded-full bg-green-tint px-2.5 py-0.5 font-bold text-green">{chosen.region}</span>
            <span className="rounded-full bg-amber-tint px-2.5 py-0.5 font-bold text-amber-deep">{incomeName(chosen.income)}</span>
          </p>
        )}
        <Combo label="Compare with (optional)" options={countries.filter((x) => x.iso3 !== c)} value={vs} onChange={setVs} placeholder="Add a second country…" groupByRegion clearable />
        <button type="submit" disabled={!c || pending} className="btn-primary mt-1 w-full">
          {pending ? <><span className="h-4 w-4 animate-spin rounded-full border-2 border-white/30 border-t-white" aria-hidden="true" /> Loading {chosen?.name ?? ""}…</> : <>{compact ? "Update" : "Run diagnosis"} <span aria-hidden="true">→</span></>}
        </button>
      </div>
    </form>
  );
}

/** A searchable dropdown: type to filter, arrow keys to move, Enter to choose. */
function Combo({ label, options, value, onChange, placeholder, groupByRegion, clearable }: { label: string; options: Lite[]; value: string; onChange: (iso3: string) => void; placeholder: string; groupByRegion?: boolean; clearable?: boolean }) {
  const id = useId();
  const selected = options.find((o) => o.iso3 === value);
  const [q, setQ] = useState("");
  const [open, setOpen] = useState(false);
  const [hi, setHi] = useState(0);
  const box = useRef<HTMLDivElement>(null);
  const list = useRef<HTMLUListElement>(null);

  const norm = (s: string) => s.normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase();
  const shown = useMemo(() => {
    const n = norm(q.trim());
    const f = n ? options.filter((o) => norm(o.name).includes(n) || o.iso3.toLowerCase() === n) : options;
    return groupByRegion ? [...f].sort((a, b) => REGION_ORDER.indexOf(a.region) - REGION_ORDER.indexOf(b.region) || a.name.localeCompare(b.name)) : f;
  }, [q, options, groupByRegion]);

  useEffect(() => {
    const off = (e: MouseEvent) => { if (!box.current?.contains(e.target as Node)) setOpen(false); };
    document.addEventListener("mousedown", off);
    return () => document.removeEventListener("mousedown", off);
  }, []);
  useEffect(() => { list.current?.querySelector(`[data-i="${hi}"]`)?.scrollIntoView({ block: "nearest" }); }, [hi]);

  const pick = (o: Lite) => { onChange(o.iso3); setQ(""); setOpen(false); };
  const key = (e: React.KeyboardEvent) => {
    if (e.key === "ArrowDown") { e.preventDefault(); setOpen(true); setHi((h) => Math.min(shown.length - 1, h + 1)); }
    else if (e.key === "ArrowUp") { e.preventDefault(); setHi((h) => Math.max(0, h - 1)); }
    else if (e.key === "Enter" && open) { e.preventDefault(); if (shown[hi]) pick(shown[hi]); }
    else if (e.key === "Escape") setOpen(false);
  };

  return (
    <div ref={box} className="relative">
      <label htmlFor={id} className="label">{label}</label>
      <div className="relative">
        <span className="pointer-events-none absolute top-1/2 left-3.5 -translate-y-1/2 text-ink-muted"><Icon name="search" size={17} /></span>
        <input id={id} role="combobox" aria-expanded={open} aria-controls={`${id}-list`} aria-autocomplete="list" autoComplete="off"
          className="field pr-10 pl-10" placeholder={placeholder}
          value={open ? q : selected?.name ?? ""}
          onFocus={() => { setOpen(true); setQ(""); setHi(0); }}
          onChange={(e) => { setQ(e.target.value); setOpen(true); setHi(0); }}
          onKeyDown={key} />
        {clearable && value ? (
          <button type="button" aria-label={`Clear ${label}`} onClick={() => onChange("")} className="absolute top-1/2 right-2 grid h-8 w-8 -translate-y-1/2 place-items-center rounded-full text-ink-muted hover:bg-parchment"><Icon name="x" size={15} /></button>
        ) : (
          <span className="pointer-events-none absolute top-1/2 right-3.5 -translate-y-1/2 text-ink-muted" aria-hidden="true">▾</span>
        )}
      </div>
      {open && (
        <ul ref={list} id={`${id}-list`} role="listbox" className="absolute z-30 mt-1.5 max-h-72 w-full overflow-auto rounded-sm border border-line bg-white py-1 shadow-xl">
          {shown.length === 0 && <li className="px-4 py-3 text-[14px] text-ink-muted">No country matches “{q}”.</li>}
          {shown.map((o, i) => (
            <li key={o.iso3}>
              {groupByRegion && (i === 0 || shown[i - 1].region !== o.region) && (
                <p className="sticky top-0 bg-parchment px-4 py-1.5 text-[11.5px] font-bold tracking-wide text-ink-muted uppercase">{o.region}</p>
              )}
              <div role="option" data-i={i} aria-selected={o.iso3 === value} onMouseEnter={() => setHi(i)} onMouseDown={(e) => { e.preventDefault(); pick(o); }}
                className={`flex cursor-pointer items-center justify-between gap-3 px-4 py-2.5 text-[15px] ${i === hi ? "bg-green-tint" : ""} ${o.iso3 === value ? "font-bold text-green" : ""}`}>
                <span>{o.name}</span>
                <span className="shrink-0 text-[12px] text-ink-muted">{incomeName(o.income)}</span>
              </div>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

/* ---------------- Chosen country ---------------- */

function CountryHero({ slice, countries, go, pending }: { slice: Slice; countries: Lite[]; go: (c: string | null, vs?: string | null) => void; pending: boolean }) {
  const c = slice.country;
  return (
    <section className="relative overflow-hidden bg-green-deep text-white">
      <div className={GRID} />
      <div className="relative mx-auto grid max-w-6xl items-end gap-8 px-5 py-10 sm:py-12 lg:grid-cols-[1.3fr_1fr]">
        <div>
          <button type="button" onClick={() => go(null)} className="inline-flex items-center gap-2 rounded-full bg-white/10 px-3 py-1 text-[12.5px] font-bold text-amber hover:bg-white/15">
            <Icon name="globe" size={14} /> Country Diagnostic
          </button>
          <h1 className="mt-4 text-[44px] leading-none font-extrabold sm:text-[64px]">{c.name}</h1>
          <p className="mt-3 flex flex-wrap gap-2 text-[13.5px]">
            <span className="rounded-full bg-white/10 px-3 py-1 font-bold">{c.region}</span>
            <span className="rounded-full bg-white/10 px-3 py-1 font-bold">{c.wbRegion}</span>
            <span className="rounded-full bg-amber px-3 py-1 font-bold text-ink">{incomeName(c.income)}</span>
            {slice.vs && <span className="rounded-full border border-white/30 px-3 py-1 font-bold">Compared with {slice.vs.name}</span>}
          </p>
          <dl className="mt-7 grid max-w-xl grid-cols-2 gap-6 border-t border-white/15 pt-6 sm:grid-cols-3">
            <div><dt className="text-[13px] text-on-green-muted">GDP per person{slice.gdp.me ? ` (${slice.gdp.me[0]})` : ""}</dt><dd className="font-display text-[30px] leading-tight font-extrabold">{slice.gdp.me ? fmt(slice.gdp.me[1], true) : "—"}</dd></div>
            <div><dt className="text-[13px] text-on-green-muted">{incomeName(c.income)} average</dt><dd className="font-display text-[30px] leading-tight font-extrabold text-on-green-muted">{slice.gdp.group ? fmt(slice.gdp.group[1], true) : "—"}</dd></div>
            <div className="col-span-2 sm:col-span-1"><dt className="text-[13px] text-on-green-muted">Regional peers</dt><dd className="mt-1 text-[14px] leading-snug">{slice.peerNames.length ? `${slice.peerNames.length} countries in ${c.region}` : "None in this income group"}</dd></div>
          </dl>
        </div>
        <details className="group rounded-lg bg-white/10 p-1 open:bg-transparent open:p-0">
          <summary className="flex min-h-11 list-none items-center justify-between gap-3 rounded-md px-4 py-2 font-bold group-open:hidden [&::-webkit-details-marker]:hidden">
            <span className="flex items-center gap-2"><Icon name="search" size={17} /> Change country or compare</span><span aria-hidden="true">▾</span>
          </summary>
          <PickerPanel countries={countries} go={go} pending={pending} current={slice} compact />
        </details>
      </div>
    </section>
  );
}

function Overview({ slice, open }: { slice: Slice; open: (k: string) => void }) {
  const c = slice.country;
  const stats = MODELS.map((m) => {
    let lag = 0, ok = 0, ctx = 0, none = 0;
    for (const ind of m.indicators) {
      const r = slice.rows[ind.id], me = latest(r.me), v = verdict(ind, me, aligned(r.group, me));
      if (!me) none++; else if (v?.lagging) lag++; else if (!v || ind.d === 0) ctx++; else ok++;
    }
    return { m, lag, ok, ctx, none };
  });
  const total = stats.reduce((a, s) => a + s.lag, 0);
  return (
    <div>
      <span className="eyebrow">Step 1 · Overview</span>
      <h2 className="mt-2 text-[30px] leading-tight font-extrabold sm:text-[38px]">
        {total ? `${c.name} trails its income group on ${total} indicator${total > 1 ? "s" : ""}` : `${c.name} keeps pace with its income group`}
      </h2>
      <p className="mt-2 max-w-2xl text-ink-muted">Each model below shows how many indicators are behind the {incomeName(c.income).toLowerCase()} average by more than 5%. Indicators with no better or worse direction, such as trade openness, are there for context. Open a model to see the detail, then finish with your summary.</p>
      <div className="mt-8 grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
        {stats.map(({ m, lag, ok, ctx, none }) => {
          const n = m.indicators.length;
          return (
            <button key={m.key} type="button" onClick={() => open(m.key)} className="card group flex flex-col gap-3 p-5 text-left transition-colors hover:border-green">
              <div className="flex items-center justify-between">
                <span className="grid h-11 w-11 place-items-center rounded-[13px] bg-green text-amber"><Icon name={ICONS[m.key]} size={22} /></span>
                <span className={`rounded-full px-2.5 py-1 text-[12.5px] font-bold ${lag ? "bg-amber-tint text-amber-deep" : "bg-green-tint text-green"}`}>{lag ? `${lag} lagging` : "No lags"}</span>
              </div>
              <h3 className="text-[20px] font-bold">{m.title}</h3>
              <div className="flex h-2.5 overflow-hidden rounded-full bg-line" aria-hidden="true">
                <span className="bg-amber" style={{ width: `${(lag / n) * 100}%` }} />
                <span className="bg-green" style={{ width: `${(ok / n) * 100}%` }} />
                <span className="bg-ink-muted/30" style={{ width: `${(ctx / n) * 100}%` }} />
              </div>
              <p className="text-[13.5px] text-ink-muted">{[lag && `${lag} behind`, ok && `${ok} on par or ahead`, ctx && `${ctx} for context`, none && `${none} no data`].filter(Boolean).join(" · ")}</p>
              <span className="mt-auto inline-flex items-center gap-1 text-[14px] font-bold text-green">Open {m.title.toLowerCase()} <span aria-hidden="true" className="transition-transform group-hover:translate-x-0.5">→</span></span>
            </button>
          );
        })}
      </div>
      <div className="mt-8 flex justify-end">
        <button type="button" className="btn-primary" onClick={() => open("fin")}>Start with Fintech access <span aria-hidden="true">→</span></button>
      </div>
    </div>
  );
}

function Sources({ fetchedAt }: { fetchedAt?: string }) {
  return (
    <footer className="mt-12 grid gap-2 border-t border-line pt-6 text-[13.5px] text-ink-muted">
      <p><b className="text-ink">Sources.</b> World Bank, World Development Indicators and the Global Findex Database (survey waves 2011–2024), through the World Bank API{fetchedAt ? `, updated ${new Date(fetchedAt).toLocaleDateString("en-GB", { day: "numeric", month: "long", year: "numeric" })}` : ""}. Income groups and regions follow the World Bank; Africa is split into the UN&apos;s sub-regions.</p>
      <p><b className="text-ink">How averages work.</b> The income-group, regional and world figures are the World Bank&apos;s official aggregates. They are weighted by population, so large countries pull them strongly (India, for example, dominates the lower-middle-income figure). &ldquo;Regional peers&rdquo; is the simple average of the other countries in the same region and income group, using each one&apos;s latest value. Where a figure is missing the tool says so and does not estimate.</p>
    </footer>
  );
}

/* ---------------- Model steps and summary ---------------- */

function ModelStep({ model, n, slice, note, setNote, back, next, goNext }: { model: Model; n: number; slice: Slice; note: string; setNote: (v: string) => void; back: () => void; next: { key: string; title: string }; goNext: () => void }) {
  const g = incomeName(slice.country.income);
  return (
    <div>
      <div className="flex items-center gap-4">
        <span className="grid h-12 w-12 shrink-0 place-items-center rounded-[14px] bg-green text-amber"><Icon name={ICONS[model.key]} size={24} /></span>
        <div>
          <span className="eyebrow">Step {n}</span>
          <h2 className="text-[30px] leading-tight font-extrabold sm:text-[38px]">{model.title}</h2>
        </div>
      </div>
      <p className="mt-3 max-w-2xl text-ink-muted">{model.line} {slice.country.name} is compared with the {g.toLowerCase()} average.</p>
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
      <span className="eyebrow">Step 6</span>
      <h2 className="mt-1 text-[30px] leading-tight font-extrabold sm:text-[38px]">Summary for {c.name}</h2>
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
