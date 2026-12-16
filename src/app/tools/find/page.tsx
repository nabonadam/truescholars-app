import { redirect } from "next/navigation";
import Link from "next/link";
import { auth } from "@/auth";
import { Icon } from "@/components/Icons";
import { NewSearch } from "@/components/find/NewSearch";
import { UsageMeter } from "@/components/UsageMeter";
import { getDb } from "@/db";
import { ago } from "@/lib/time";
import { listProjects } from "@/server/find";
import { type Access, timeLeft, toolAccessFor, toolTrialDays } from "@/server/toolAccess";

export const metadata = { title: "Literature Retrieval", description: "Type your research question and get a folder of relevant, legally free papers, each read in full, with a breakdown of why it fits your study." };
export const dynamic = "force-dynamic";

const NEXT = "/tools/find";
const STEPS = [
  { icon: "pen", title: "Ask your question", text: "Type your research question and how many papers you need (up to 50). You check the search terms, years and inclusion criteria before anything runs." },
  { icon: "search", title: "Real databases are searched", text: "OpenAlex (250 million works) and Europe PMC, which includes PubMed. Every paper is real and has a DOI or a record you can check." },
  { icon: "book", title: "Each paper is read in full", text: "Not just the title or abstract. Free PDFs are downloaded, read cover to cover, and judged against your criteria." },
  { icon: "download", title: "You get the folder", text: "The PDFs, a spreadsheet with why each paper fits (aim, design, sample, findings, a quote with its page), and a references file for Zotero." },
] as const;

export default async function FindHome() {
  const user = (await auth())?.user;
  if (user && !user.verified) redirect("/confirm-email");
  const db = getDb();
  const access = user ? await toolAccessFor(db, "find", user) : null;
  const projects = user ? await listProjects(db, user.id) : [];
  return (
    <div>
      <section className="relative overflow-hidden bg-green-deep text-white">
        <div className="pointer-events-none absolute -top-40 -right-32 size-[460px] rounded-full bg-amber/15" aria-hidden="true" />
        <div className="relative mx-auto grid max-w-6xl items-center gap-10 px-5 py-12 lg:grid-cols-[1.1fr_1fr] lg:py-16">
          <div>
            <span className="inline-flex items-center gap-2 rounded-full bg-white/10 px-3 py-1 text-[12.5px] font-bold text-amber"><Icon name="search" size={14} /> Literature Retrieval</span>
            <h1 className="mt-4 text-[38px] leading-[1.05] font-extrabold sm:text-[50px]">
              Your research question
              <br />
              <span className="text-amber">to a folder of papers.</span>
            </h1>
            <p className="mt-4 max-w-lg text-[17px] text-on-green-muted">
              Stop spending weeks hunting for PDFs. Tell us what you are studying and how many papers you need: we search the scholarly databases, download the free copies, read every paper in full and tell you exactly why each one is relevant. Papers that aren&apos;t free online, our team retrieves for you.
            </p>
            {!user && (
              <div className="mt-7 flex flex-wrap items-center gap-3">
                <Link href={`/sign-up?next=${NEXT}`} className="btn-amber min-h-12 px-6 text-base">Start your free {toolTrialDays()}-day trial</Link>
                <Link href={`/sign-in?next=${NEXT}`} className="font-bold text-white underline decoration-amber decoration-2 underline-offset-4">I have an account</Link>
                <span className="basis-full text-[13px] text-on-green-muted">No card needed.</span>
              </div>
            )}
            {access && <AccessChip access={access} />}
            {access && access.kind !== "admin" && access.kind !== "ended" && <div className="mt-4 max-w-xs"><UsageMeter tool="find" dark /></div>}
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
                <p className="mt-2 text-ink-muted">Your searches and downloads are safe. Upgrade to find more papers.</p>
                <Link href="/tools/find/upgrade" className="btn-amber mt-5">Upgrade</Link>
              </div>
            ) : (
              <div className="min-w-0">
                <h2 className="text-2xl font-extrabold">Find papers</h2>
                <p className="mt-1 mb-4 text-ink-muted">One search per research question.</p>
                <NewSearch />
              </div>
            )}
            <div className="min-w-0">
              <h2 className="text-2xl font-extrabold">Your searches</h2>
              {projects.length ? (
                <ul className="mt-4 space-y-2">
                  {projects.map((p) => (
                    <li key={p.id}>
                      <Link href={`/tools/find/${p.id}`} className="group flex items-center gap-3 rounded-sm border border-line bg-white p-3.5 no-underline transition hover:border-green">
                        <span className="grid h-10 w-10 flex-none place-items-center rounded-[12px] bg-green-tint text-green"><Icon name="search" size={18} /></span>
                        <span className="min-w-0 flex-1">
                          <span className="block truncate font-bold text-ink">{p.title}</span>
                          <span className="block text-xs text-ink-muted">{!p.planApproved ? "Checking the plan" : p.stage === "done" ? `${p.progress.included ?? 0} of ${p.target} papers found` : p.stage === "failed" ? "Needs attention" : "Searching…"} · {ago(p.updatedAt)}</span>
                        </span>
                        <span className="text-xl text-ink-muted transition group-hover:translate-x-0.5 group-hover:text-green">›</span>
                      </Link>
                    </li>
                  ))}
                </ul>
              ) : (
                <p className="mt-4 rounded-sm border border-dashed border-line p-6 text-center text-sm text-ink-muted">Your searches will appear here.</p>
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
            <p>No invented references. Every paper comes from a scholarly database, every quote in a breakdown is checked against the PDF, and only legal open-access copies are downloaded.</p>
          </div>
          <div className="flex items-start gap-2.5 rounded-sm bg-parchment p-4 text-[14px] text-ink sm:col-span-2">
            <Icon name="spark" size={17} className="mt-0.5 flex-none" />
            <p><b>New: Research Map.</b> See any search, or any paper, as a map of themes, classics, the newest work and the gaps. <Link href="/tools/map" className="font-bold text-green">Open Research Map</Link></p>
          </div>
          <div className="flex items-start gap-2.5 rounded-sm bg-parchment p-4 text-[14px] text-ink">
            <Icon name="book" size={17} className="mt-0.5 flex-none" />
            <p><b>Writing the review too?</b> Take your folder into the <Link href="/tools/lit" className="font-bold text-green">Literature Review</Link> tool to synthesise and write it, with every citation traced to its paper.</p>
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
        <div className="flex items-center justify-between text-[12px] font-bold tracking-wide text-ink-muted uppercase"><span>Paper 7 of 20</span><span className="rounded-full bg-green px-2 py-0.5 text-white normal-case">Included</span></div>
        <div className="mt-2 font-bold leading-snug">Rainfall variability and seasonal migration among smallholders in northern Ghana</div>
        <div className="text-[13px] text-ink-muted">Owusu et al. · 2021 · Climate and Development</div>
        <p className="mt-2 text-[13.5px]"><b>Why it fits:</b> mixed-methods study of 412 farming households; links drought years to who stays and who moves.</p>
        <div className="mt-2 border-l-4 border-amber bg-parchment px-2 py-1 text-[12.5px] italic">&ldquo;Households without remittances were least able to migrate…&rdquo; <span className="not-italic text-ink-muted">(p. 9)</span></div>
      </div>
      <div className="relative z-10 -mt-3 ml-8 rounded-lg bg-[#0c1f16] p-4 font-mono text-[12.5px] text-[#d6e3da] shadow-2xl ring-1 ring-white/10 sm:ml-14">
        <div className="mb-1 font-sans text-[11.5px] font-bold text-amber">climate_migration_ghana.zip</div>
        1 Included/ &nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;20 PDFs
        <br />
        2 Possibly relevant/ &nbsp;6 PDFs
        <br />
        papers.csv · references.ris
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
