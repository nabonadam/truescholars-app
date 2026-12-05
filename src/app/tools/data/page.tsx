import { redirect } from "next/navigation";
import Link from "next/link";
import { auth } from "@/auth";
import { Icon } from "@/components/Icons";
import { NewProject } from "@/components/data/NewProject";
import { UsageMeter } from "@/components/UsageMeter";
import { getDb } from "@/db";
import { ago } from "@/lib/time";
import { listProjects } from "@/server/paperData";
import { type Access, timeLeft, toolAccessFor, toolTrialDays } from "@/server/toolAccess";

export const metadata = { title: "Paper to Data", description: "Turn filled-in paper questionnaires into a clean, labelled dataset for Excel, Stata or SPSS, with every doubtful answer checked against the paper." };
export const dynamic = "force-dynamic";

const NEXT = "/tools/data";
const STEPS = [
  { icon: "clipboard", title: "Photograph the blank form", text: "The questionnaire becomes a codebook: every question, its variable name, answer codes, ranges and skip rules. You check and approve it." },
  { icon: "upload", title: "Add the filled-in forms", text: "Phone photos or scans, as images or PDFs. Pages are grouped into respondents in the order you add them." },
  { icon: "spark", title: "Every answer is read", text: "Ticks, circles, numbers and handwriting, each matched to the codebook and given a confidence level and its place on the paper." },
  { icon: "check", title: "You check only the doubtful ones", text: "Unclear marks, two boxes ticked, impossible values, skip-rule breaks and duplicate IDs are shown next to the paper for you to confirm." },
] as const;

export default async function DataHome() {
  const user = (await auth())?.user;
  if (user && !user.verified) redirect("/confirm-email");
  const db = getDb();
  const access = user ? await toolAccessFor(db, "data", user) : null;
  const projects = user ? await listProjects(db, user.id) : [];
  return (
    <div>
      <section className="relative overflow-hidden bg-green-deep text-white">
        <div className="pointer-events-none absolute -top-40 -right-32 size-[460px] rounded-full bg-amber/15" aria-hidden="true" />
        <div className="relative mx-auto grid max-w-6xl items-center gap-10 px-5 py-12 lg:grid-cols-[1.1fr_1fr] lg:py-16">
          <div>
            <span className="inline-flex items-center gap-2 rounded-full bg-white/10 px-3 py-1 text-[12.5px] font-bold text-amber"><Icon name="clipboard" size={14} /> Paper to Data</span>
            <h1 className="mt-4 text-[38px] leading-[1.05] font-extrabold sm:text-[50px]">
              Paper questionnaires
              <br />
              <span className="text-amber">to a clean dataset.</span>
            </h1>
            <p className="mt-4 max-w-lg text-[17px] text-on-green-muted">
              Stop typing hundreds of forms into Excel. Photograph them, and get a labelled dataset for Excel, Stata or SPSS. Every answer is traced to its spot on the paper, and you check only the ones in doubt.
            </p>
            {!user && (
              <div className="mt-7 flex flex-wrap items-center gap-3">
                <Link href={`/sign-up?next=${NEXT}`} className="btn-amber min-h-12 px-6 text-base">Start your free {toolTrialDays()}-day trial</Link>
                <Link href={`/sign-in?next=${NEXT}`} className="font-bold text-white underline decoration-amber decoration-2 underline-offset-4">I have an account</Link>
                <span className="basis-full text-[13px] text-on-green-muted">No card needed.</span>
              </div>
            )}
            {access && <AccessChip access={access} />}
            {access && access.kind !== "admin" && access.kind !== "ended" && <div className="mt-4 max-w-xs"><UsageMeter tool="data" dark /></div>}
          </div>
          <Preview />
        </div>
      </section>
      <section className="mx-auto max-w-6xl px-5 py-10">
        {user && (
          <div className="grid gap-8 lg:grid-cols-[1.2fr_1fr]">
            {access?.kind === "ended" ? (
              <div className="rounded-md border border-amber/40 bg-white p-6">
                <h2 className="text-2xl font-extrabold">Your free trial has ended</h2>
                <p className="mt-2 text-ink-muted">Your projects and downloads are safe. Upgrade to read more forms.</p>
                <Link href="/tools/data/upgrade" className="btn-amber mt-5">Upgrade</Link>
              </div>
            ) : (
              <div className="min-w-0">
                <h2 className="text-2xl font-extrabold">Start a project</h2>
                <p className="mt-1 mb-4 text-ink-muted">One project per questionnaire. You&apos;ll need the blank form and the filled-in copies.</p>
                <NewProject />
              </div>
            )}
            <div className="min-w-0">
              <h2 className="text-2xl font-extrabold">Your projects</h2>
              {projects.length ? (
                <ul className="mt-4 space-y-2">
                  {projects.map((p) => (
                    <li key={p.id}>
                      <Link href={`/tools/data/${p.id}`} className="group flex items-center gap-3 rounded-sm border border-line bg-white p-3.5 no-underline transition hover:border-green">
                        <span className="grid h-10 w-10 flex-none place-items-center rounded-[12px] bg-green-tint text-green"><Icon name="clipboard" size={18} /></span>
                        <span className="min-w-0 flex-1">
                          <span className="block truncate font-bold text-ink">{p.title}</span>
                          <span className="block text-xs text-ink-muted">{p.approved ? `${p.forms} form${p.forms === 1 ? "" : "s"}` : "Setting up the codebook"} · {ago(p.updatedAt)}</span>
                        </span>
                        <span className="text-xl text-ink-muted transition group-hover:translate-x-0.5 group-hover:text-green">›</span>
                      </Link>
                    </li>
                  ))}
                </ul>
              ) : (
                <p className="mt-4 rounded-sm border border-dashed border-line p-6 text-center text-sm text-ink-muted">Your projects will appear here.</p>
              )}
            </div>
          </div>
        )}
        <h2 className={`${user ? "mt-14" : ""} text-2xl font-extrabold`}>How it works</h2>
        <div className="mt-4 grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
          {STEPS.map((s, i) => (
            <div key={s.title} className="card p-5">
              <span className="grid h-10 w-10 place-items-center rounded-[12px] bg-green text-amber"><Icon name={s.icon} size={18} /></span>
              <h3 className="mt-3 text-lg font-bold">{i + 1}. {s.title}</h3>
              <p className="mt-1 text-sm text-ink-muted">{s.text}</p>
            </div>
          ))}
        </div>
        <div className="mt-6 grid gap-3 sm:grid-cols-2">
          <div className="flex items-start gap-2.5 rounded-sm bg-green-tint p-4 text-[14px] text-green">
            <Icon name="shield" size={17} className="mt-0.5 flex-none" />
            <p>Nothing is guessed. An answer the reader isn&apos;t sure about stays flagged until you confirm it against the paper, and an impossible value is never written into your data.</p>
          </div>
          <div className="flex items-start gap-2.5 rounded-sm bg-parchment p-4 text-[14px] text-ink">
            <Icon name="camera" size={17} className="mt-0.5 flex-none" />
            <p><b>Best results:</b> photograph each page flat, in good light, filling the frame. Turn on &ldquo;Read every form twice&rdquo; for the most important studies.</p>
          </div>
        </div>
      </section>
    </div>
  );
}

function Preview() {
  return (
    <div className="relative mx-auto w-full max-w-[470px]">
      <div className="rounded-lg bg-white p-5 text-ink shadow-2xl">
        <div className="text-[12px] font-bold tracking-wide text-ink-muted uppercase">Form 27 · Q4 Age</div>
        <div className="mt-2 rounded-sm border border-line bg-[#fbfaf6] p-3 font-[cursive] text-[22px] text-[#1b3a8a]">Age: <span className="rounded border-2 border-amber px-1">71</span> years</div>
        <p className="mt-2 text-[13.5px] text-ink-muted">The reader wasn&apos;t sure: could be 17 or 71.</p>
        <div className="mt-3 flex flex-wrap gap-2 text-[13px] font-bold">
          <span className="rounded-full bg-green px-3 py-1 text-white">✓ 71 is right</span>
          <span className="rounded-full border border-line px-3 py-1">Change</span>
        </div>
      </div>
      <div className="relative z-10 -mt-3 ml-8 rounded-lg bg-[#0c1f16] p-4 font-mono text-[12.5px] text-[#d6e3da] shadow-2xl ring-1 ring-white/10 sm:ml-14">
        <div className="mb-1 font-sans text-[11.5px] font-bold text-amber">household_survey.dta · 312 forms</div>
        form_no q1_sex q4_age q7_water
        <br />
        &nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;26 Female &nbsp;&nbsp;&nbsp;34 Borehole
        <br />
        &nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;27 Male &nbsp;&nbsp;&nbsp;&nbsp;&nbsp;71 Pipe
      </div>
    </div>
  );
}

function AccessChip({ access }: { access: Access }) {
  const [text, tone] =
    access.kind === "admin" ? ["Admin · unlimited access", "bg-white/10 text-white"] :
    access.kind === "trial" ? [`Free trial · ${timeLeft(access.endsAt)} left`, "bg-amber text-ink"] :
    access.kind === "granted" ? [`Access until ${access.endsAt.toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric", timeZone: "UTC" })}`, "bg-white/10 text-white"] :
    ["Free trial ended", "bg-white/10 text-amber"];
  return (
    <div className="mt-6">
      <span className={`inline-flex items-center gap-2 rounded-full px-3.5 py-1.5 text-sm font-bold ${tone}`}><Icon name="clock" size={15} /> {text}</span>
    </div>
  );
}
