import { redirect } from "next/navigation";
import Link from "next/link";
import { auth } from "@/auth";
import { Icon } from "@/components/Icons";
import { Upload } from "@/components/listen/Upload";
import { UsageMeter } from "@/components/UsageMeter";
import { getDb } from "@/db";
import { ago } from "@/lib/time";
import { libraryStats, listDocs, voices } from "@/server/listen";
import { type Access, timeLeft, toolAccessFor, toolTrialDays } from "@/server/toolAccess";

export const metadata = { title: "Article Reader", description: "Listen to academic articles, read properly: citations read naturally with their years, tables and figures described, equations said in words, every section a tap away." };
export const dynamic = "force-dynamic";

const NEXT = "/tools/listen";
const STEPS = [
  { icon: "upload", title: "Bring an article", text: "Upload a PDF, or press Listen on any paper in Literature Retrieval or Literature Review." },
  { icon: "spark", title: "It's prepared for listening", text: "Citations are read naturally (\"as Mensah and Owusu found in 2019\"), and page numbers, headers and links are left out. Tables and figures are described, equations said in words, statistics read naturally. The authors' words stay as written." },
  { icon: "headphones", title: "Listen your way", text: "Jump to Methods or Results, follow the highlighted sentence, change speed and voice, or hear the five-minute key findings." },
  { icon: "download", title: "Take it anywhere", text: "Notes pinned to sentences, the whole paper as an MP3, and a private podcast feed for your phone." },
] as const;

export default async function ListenHome() {
  const user = (await auth())?.user;
  if (user && !user.verified) redirect("/confirm-email");
  const db = getDb();
  const access = user ? await toolAccessFor(db, "listen", user) : null;
  const docs = user ? await listDocs(db, user.id) : [];
  const stats = await libraryStats(db, docs.map((d) => d.id));
  const voiceCount = voices().length;
  return (
    <div>
      <section className="relative overflow-hidden bg-green-deep text-white">
        <div className="pointer-events-none absolute -top-40 -right-32 size-[460px] rounded-full bg-amber/15" aria-hidden="true" />
        <div className="relative mx-auto grid max-w-6xl items-center gap-10 px-5 py-12 lg:grid-cols-[1.1fr_1fr] lg:py-16">
          <div>
            <span className="inline-flex items-center gap-2 rounded-full bg-white/10 px-3 py-1 text-[12.5px] font-bold text-amber"><Icon name="headphones" size={14} /> Article Reader</span>
            <h1 className="mt-4 text-[38px] leading-[1.05] font-extrabold sm:text-[50px]">
              Listen to articles,
              <br />
              <span className="text-amber">read properly.</span>
            </h1>
            <p className="mt-4 max-w-lg text-[17px] text-on-green-muted">
              Hear academic articles while you commute, cook or walk, without &ldquo;Smith et al., 2019, page 14&rdquo; read out every few seconds. Tables and figures are described, equations said in words, and every section is a tap away.
            </p>
            {!user && (
              <div className="mt-7 flex flex-wrap items-center gap-3">
                <Link href={`/sign-up?next=${NEXT}`} className="btn-amber min-h-12 px-6 text-base">Start your free {toolTrialDays()}-day trial</Link>
                <Link href={`/sign-in?next=${NEXT}`} className="font-bold text-white underline decoration-amber decoration-2 underline-offset-4">I have an account</Link>
                <span className="basis-full text-[13px] text-on-green-muted">No card needed.</span>
              </div>
            )}
            {access && <AccessChip access={access} />}
            {access && access.kind !== "admin" && access.kind !== "ended" && <div className="mt-4 max-w-xs"><UsageMeter tool="listen" dark /></div>}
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
                <p className="mt-2 text-ink-muted">Your articles, audio and notes are safe. Upgrade to keep listening.</p>
                <Link href="/tools/listen/upgrade" className="btn-amber mt-5">Upgrade</Link>
              </div>
            ) : (
              <div className="min-w-0">
                <h2 className="text-2xl font-extrabold">Add an article</h2>
                <p className="mt-1 mb-4 text-ink-muted">Listening starts in about a minute; the rest is prepared as you go.</p>
                {!voiceCount && <p className="mb-3 rounded-sm bg-amber-tint p-3 text-sm text-amber-deep">Voices are being switched on: you can add articles now and listen shortly.</p>}
                <Upload />
              </div>
            )}
            <div className="min-w-0">
              <h2 className="text-2xl font-extrabold">Your library</h2>
              {docs.length ? (
                <ul className="mt-4 space-y-2">
                  {docs.map((p) => (
                    <li key={p.id}>
                      <Link href={`/tools/listen/${p.id}`} className="group flex items-center gap-3 rounded-sm border border-line bg-white p-3.5 no-underline transition hover:border-green">
                        <span className="grid h-10 w-10 flex-none place-items-center rounded-[12px] bg-green-tint text-green"><Icon name="headphones" size={18} /></span>
                        <span className="min-w-0 flex-1">
                          <span className="block truncate font-bold text-ink">{p.title}</span>
                          <span className="block text-xs text-ink-muted">{p.status === "processing" ? "Preparing…" : p.status === "failed" ? "Needs attention" : `${[p.authors, p.year].filter(Boolean).join(", ") || "Ready"}${stats.get(p.id)?.chunks && p.position.n ? ` · ${Math.min(100, Math.round(((p.position.n ?? 0) / (stats.get(p.id)!.chunks)) * 100))}% listened` : ""}`} · {ago(p.updatedAt)}</span>
                        </span>
                        <span className="text-xl text-ink-muted transition group-hover:translate-x-0.5 group-hover:text-green">›</span>
                      </Link>
                    </li>
                  ))}
                </ul>
              ) : (
                <p className="mt-4 rounded-sm border border-dashed border-line p-6 text-center text-sm text-ink-muted">Your articles will appear here.</p>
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
            <p>Faithful to the paper. The full article is the authors&apos; own words, only made speakable; every part is checked against the PDF so nothing is invented. The key-findings briefing is clearly marked as a summary.</p>
          </div>
          <div className="flex items-start gap-2.5 rounded-sm bg-parchment p-4 text-[14px] text-ink">
            <Icon name="search" size={17} className="mt-0.5 flex-none" />
            <p><b>Need papers first?</b> <Link href="/tools/find" className="font-bold text-green">Literature Retrieval</Link> finds them for your research question; press Listen on any of them.</p>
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
        <div className="text-[12px] font-bold tracking-wide text-ink-muted uppercase">Methods · page 6</div>
        <p className="mt-2 font-serif text-[15.5px] leading-relaxed">
          We interviewed 42 farming households in the Upper East Region. <span className="rounded bg-amber/45">Households were sampled across three districts, with a response rate of 87 percent.</span> Interviews lasted about an hour.
        </p>
        <div className="mt-3 border-l-4 border-amber/60 bg-parchment/70 px-3 py-2 text-[13.5px]"><span className="mr-1.5 rounded-full bg-amber px-1.5 py-0.5 text-[10px] font-bold uppercase">Table</span>Table 2 shows that households with remittances were twice as likely to move…</div>
      </div>
      <div className="relative z-10 -mt-3 ml-8 flex items-center gap-3 rounded-full bg-[#0c1f16] px-4 py-3 text-[#d6e3da] shadow-2xl ring-1 ring-white/10 sm:ml-14">
        <span className="grid h-10 w-10 place-items-center rounded-full bg-amber text-ink"><svg width="16" height="16" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><path d="M6 5h4v14H6zM14 5h4v14h-4z" /></svg></span>
        <span className="text-[13px]"><b className="text-white">1.25×</b> · Ezinne, Nigerian English · 38 min left</span>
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
