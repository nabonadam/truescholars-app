import Link from "next/link";
import { notFound } from "next/navigation";
import { CompareView, type ComparePaper } from "@/components/xray/CompareView";
import { getDb } from "@/db";
import { requireUser } from "@/server/guards";
import { surnamesOf } from "@/server/xrayExtras";
import { getCompare, papersOf, type CompareResult } from "@/server/xrayExtras";

export const dynamic = "force-dynamic";
export const metadata = { title: "Compare papers · Paper X-ray" };

/** The AI refers to the papers as P1, P2…: show their names instead. */
function named(r: CompareResult | null, papers: ComparePaper[]): CompareResult | null {
  if (!r) return r;
  const fix = (t: string) => t.replace(/\bP(\d{1,2})\b/g, (m, n) => papers[Number(n) - 1]?.short ?? m);
  return {
    ...r,
    synthesis: fix(r.synthesis),
    methods: fix(r.methods),
    gaps: r.gaps.map(fix),
    relations: r.relations.map((x) => ({ ...x, about: fix(x.about), why: fix(x.why) })),
    themes: r.themes.map((t) => ({ ...t, theme: fix(t.theme), stances: t.stances.map((st) => ({ ...st, note: fix(st.note) })) })),
  };
}

export default async function ComparePage({ params }: { params: Promise<{ id: string }> }) {
  const user = await requireUser();
  const { id } = await params;
  const db = getDb();
  const c = await getCompare(db, user.id, id);
  if (!c) notFound();
  const rows = await papersOf(db, user.id, c.xrayIds);
  const fmt = (n: number) => (Number.isInteger(n) ? String(n) : n.toFixed(1));
  const papers: ComparePaper[] = rows.map((x) => {
    const d = x.data!;
    const names = surnamesOf(d.meta.authors || x.authors || "");
    const who = names.length === 0 ? x.title.split(" ").slice(0, 3).join(" ") : names.length === 1 ? names[0] : names.length === 2 ? `${names[0]} & ${names[1]}` : `${names[0]} et al.`;
    return {
      id: x.id,
      title: d.meta.title,
      short: `${who} ${d.meta.year ?? x.year ?? ""}`.trim(),
      design: d.meta.design,
      places: d.design.places.join(", "),
      sample: d.design.stages.find((s) => s.stage === "participants")?.label ?? (d.design.flow.length ? String(d.design.flow[d.design.flow.length - 1].n) : ""),
      claim: d.argument.claim.text,
      findings: d.results.findings.map((f) => f.text),
      quality: `${fmt(d.appraisal.met)} of ${d.appraisal.total}`,
      qualityShare: d.appraisal.total ? d.appraisal.met / d.appraisal.total : 0,
    };
  });
  return (
    <div>
      <div className="bg-green-deep text-white">
        <div className="mx-auto max-w-7xl px-4 py-5 sm:px-6">
          <Link href="/tools/xray" className="text-sm font-bold text-on-green-muted no-underline hover:text-white">‹ Your X-rays</Link>
          <h1 className="mt-2 text-[24px] font-extrabold sm:text-[30px]">Comparing {papers.length} papers</h1>
          <p className="mt-1 text-sm text-on-green-muted">{papers.map((p) => p.short).join(" · ")}</p>
        </div>
      </div>
      <section className="mx-auto max-w-7xl px-4 py-6 sm:px-6">
        <CompareView id={c.id} status={c.status} error={c.error} papers={papers} result={named(c.result, papers)} />
      </section>
    </div>
  );
}
