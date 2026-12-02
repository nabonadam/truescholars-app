import Link from "next/link";
import { notFound, redirect } from "next/navigation";
import { auth } from "@/auth";
import { getDb } from "@/db";
import { Icon } from "@/components/Icons";
import { SampleButton, UploadForm } from "@/components/stats/UploadForm";
import { UPGRADE_PATH } from "@/lib/statsCopy";
import { ANALYSTS, analyst } from "@/lib/statsAnalysts";
import { maxDatasetMb } from "@/server/stats";
import { accessFor, trialDays } from "@/server/statsAccess";

export function generateStaticParams() {
  return ANALYSTS.filter((a) => a.status === "live").map((a) => ({ slug: a.slug }));
}

export async function generateMetadata({ params }: { params: Promise<{ slug: string }> }) {
  const a = analyst((await params).slug);
  return { title: a ? `${a.name} · Statistics Assistant` : "Statistics Assistant", description: a?.short };
}

/** A custom analyst's page: what it does and what you get, before you upload anything. */
export default async function AnalystPage({ params }: { params: Promise<{ slug: string }> }) {
  const a = analyst((await params).slug);
  if (!a) notFound();
  const user = (await auth())?.user;
  if (user && !user.verified) redirect("/confirm-email");
  const access = user ? await accessFor(getDb(), user) : null;
  const next = encodeURIComponent(`/tools/stats/analysts/${a.slug}`);

  return (
    <div>
      <section className="bg-green-deep text-white">
        <div className="mx-auto max-w-6xl px-5 py-12 lg:py-14">
          <Link href="/tools/stats" className="text-sm font-bold text-on-green-muted no-underline hover:text-amber">
            ‹ Statistics Assistant
          </Link>
          <span className="mt-4 flex w-fit items-center gap-2 rounded-full bg-white/10 px-3 py-1 text-[12.5px] font-bold text-amber">
            <Icon name="chart" size={14} /> Custom analyst
          </span>
          <h1 className="mt-3 text-[36px] leading-[1.05] font-extrabold sm:text-[46px]">{a.name}</h1>
          <p className="mt-3 max-w-2xl text-[18px] text-on-green-muted">{a.short}</p>
          <p className="mt-2 max-w-2xl text-[15px] text-on-green-muted">{a.forWho}</p>
          <div className="mt-6 flex flex-wrap gap-2 text-[13px] text-on-green-muted">
            {["You approve every step", "Tables built by code, not written by AI", "Stata commands you can rerun", "Course or general conventions"].map((t) => (
              <span key={t} className="flex items-center gap-1.5 rounded-full border border-white/15 px-3 py-1">
                <Icon name="check" size={13} className="text-amber" /> {t}
              </span>
            ))}
          </div>
        </div>
      </section>

      <section className="mx-auto grid max-w-6xl gap-10 px-5 py-10 lg:grid-cols-[1.3fr_1fr]">
        <div>
          <h2 className="text-2xl font-extrabold">How it works</h2>
          <p className="mt-1 text-ink-muted">Eight stages in a fixed order, because each one builds on the one before. You see the commands before they run, and nothing moves on until you approve it.</p>
          <ol className="mt-5 space-y-3">
            {a.stages.map((s, i) => (
              <li key={s.title} className="flex gap-3 rounded-sm border border-line bg-white p-4">
                <span className="grid h-8 w-8 flex-none place-items-center rounded-full bg-green text-[13px] font-bold text-amber">{String.fromCharCode(65 + i)}</span>
                <div>
                  <div className="font-bold">{s.title}</div>
                  <div className="text-sm text-ink-muted">{s.text}</div>
                </div>
              </li>
            ))}
          </ol>
        </div>

        <div className="space-y-6">
          <div className="rounded-md bg-white p-6 ring-1 ring-line">
            <h2 className="text-xl font-extrabold">What you get</h2>
            <ul className="mt-3 space-y-2 text-[15px]">
              {a.outputs.map((o) => (
                <li key={o} className="flex gap-2">
                  <Icon name="check" size={16} className="mt-1 flex-none text-green" /> {o}
                </li>
              ))}
            </ul>
            <SampleTable />
          </div>

          <div className="rounded-md bg-white p-6 ring-1 ring-line" id="start">
            <h2 className="text-xl font-extrabold">Start with your data</h2>
            {!user ? (
              <>
                <p className="mt-2 text-sm text-ink-muted">Free for {trialDays()} days. No card needed.</p>
                <div className="mt-4 flex flex-wrap items-center gap-3">
                  <Link href={`/sign-up?next=${next}`} className="btn-amber">
                    Start your free trial
                  </Link>
                  <Link href={`/sign-in?next=${next}`} className="font-bold text-green underline">
                    I have an account
                  </Link>
                </div>
              </>
            ) : access?.kind === "ended" ? (
              <>
                <p className="mt-2 text-sm text-ink-muted">Your free trial has ended. Your sessions and downloads are still there.</p>
                <Link href={UPGRADE_PATH} className="btn-amber mt-4">
                  Upgrade
                </Link>
              </>
            ) : (
              <>
                <p className="mt-1 mb-4 text-sm text-ink-muted">
                  Stata, SPSS, Excel or CSV. Your file stays private and is never changed. No data yet? <SampleButton analyst={a.slug} label="try it on our sample survey" />
                </p>
                <UploadForm maxMb={maxDatasetMb()} analyst={a.slug} />
              </>
            )}
          </div>
        </div>
      </section>
    </div>
  );
}

/** What Table 3 looks like: the publication format the analyst produces (an illustration, not real results). */
function SampleTable() {
  const rows: [string, string, string][] = [
    ["Age", "−0.160***", "(0.019)"],
    ["Women (vs. men)", "2.118***", "(0.625)"],
    ["Education", "0.563", "(0.307)"],
  ];
  return (
    <figure className="apa mt-5 rounded-[4px] border border-line bg-white p-4 text-[12.5px] text-[#111]">
      <div className="font-bold">Table 3</div>
      <div className="mb-1 italic">Robust OLS Regression Results Predicting Warmth</div>
      <div className="grid grid-cols-[1fr_auto] border-y border-black py-0.5">
        <span>Variable</span>
        <span>Model 1</span>
      </div>
      {rows.map(([v, b, se]) => (
        <div key={v} className="grid grid-cols-[1fr_auto]">
          <span>{v}</span>
          <span className="text-center tabular-nums">
            {b}
            <br />
            {se}
          </span>
        </div>
      ))}
      <div className="grid grid-cols-[1fr_auto] border-t border-black pt-0.5">
        <span>N</span>
        <span>5,485</span>
      </div>
      <div className="grid grid-cols-[1fr_auto] border-b border-black pb-0.5">
        <span>R²</span>
        <span>.288</span>
      </div>
      <p className="mt-1 text-[11px]">
        <i>Note.</i> Robust standard errors in parentheses; *p&lt;.05, **p&lt;.01, ***p&lt;.001.
      </p>
      <figcaption className="mt-2 text-[11px] text-ink-muted">Example of the format. Your table is built from your own results.</figcaption>
    </figure>
  );
}
