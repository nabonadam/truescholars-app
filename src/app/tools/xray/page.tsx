import type { Metadata } from "next";
import Link from "next/link";
import { auth } from "@/auth";
import { Icon } from "@/components/Icons";
import { Upload } from "@/components/listen/Upload";
import { getDb } from "@/db";
import { listXrays, xrayAccess } from "@/server/xray";

export const metadata: Metadata = { title: "Paper X-ray", description: "See how a paper works: its argument, design, results and quality, drawn out and tied to the page." };
export const dynamic = "force-dynamic";

const FEATURES = [
  { icon: "layers", title: "Argument map", text: "The main claim, the points behind it and the evidence under each, with weak links flagged." },
  { icon: "flask", title: "Study design", text: "Setting, sample, data and analysis drawn step by step, with the participant numbers." },
  { icon: "chart", title: "Results, redrawn", text: "The key tables as clear charts, every number checked against the paper." },
  { icon: "shield", title: "Quality check", text: "The standard appraisal checklist for the design, each answer backed by a quote." },
] as const;

export default async function XrayHome() {
  const user = (await auth())?.user;
  const db = getDb();
  const [list, access] = user ? await Promise.all([listXrays(db, user.id), xrayAccess(db, user)]) : [[], null];
  return (
    <div>
      <div className="bg-green-deep text-white">
        <div className="mx-auto max-w-5xl px-4 py-10 sm:px-6">
          <span className="inline-flex items-center gap-2 rounded-full bg-white/10 px-3 py-1 text-[13px] font-bold"><Icon name="xray" size={14} /> Paper X-ray</span>
          <h1 className="mt-3 text-[34px] leading-[1.05] font-extrabold sm:text-[44px]">
            See how a paper
            <br />
            <span className="text-amber">actually works.</span>
          </h1>
          <p className="mt-3 max-w-2xl text-lg text-on-green-muted">Its argument, design, results and quality, drawn out so you can see them. Every box and every number links to the exact words and page it came from.</p>
          <div className="mt-6 grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
            {FEATURES.map((f) => (
              <div key={f.title} className="rounded-sm bg-white/5 p-3">
                <Icon name={f.icon} size={18} className="text-amber" />
                <div className="mt-1 font-bold">{f.title}</div>
                <div className="text-[13.5px] text-on-green-muted">{f.text}</div>
              </div>
            ))}
          </div>
        </div>
      </div>
      <section className="mx-auto grid max-w-5xl gap-8 px-4 py-10 sm:px-6 lg:grid-cols-2">
        <div>
          {!user ? (
            <div className="card p-6">
              <p>Sign in to X-ray a paper.</p>
              <Link href="/sign-in?next=/tools/xray" className="btn-primary mt-3 inline-flex">Sign in</Link>
            </div>
          ) : access && !access.ok ? (
            <div className="card p-6">
              <h2 className="text-xl font-extrabold">Paper X-ray comes with our reading tools</h2>
              <p className="mt-1 text-ink-muted">It&apos;s included with Literature Review, Literature Retrieval and the Article Reader. Your free trials have ended; your X-rays are safe.</p>
              <div className="mt-4 flex flex-wrap gap-2">
                <Link href="/tools/lit/upgrade" className="btn-amber inline-flex">Upgrade Literature Review</Link>
                <Link href="/tools/find/upgrade" className="btn-outline inline-flex">Literature Retrieval</Link>
              </div>
            </div>
          ) : (
            <>
              <h2 className="text-2xl font-extrabold">X-ray a paper</h2>
              <p className="mt-1 mb-3 text-ink-muted">About a minute per paper. Included with Literature Review, Literature Retrieval and the Article Reader.</p>
              <Upload endpoint="/api/xray/upload" to="/tools/xray" title="Drop a paper PDF here, or choose one" />
              <p className="mt-3 text-[13.5px] text-ink-muted">Already have the paper in Literature Retrieval, Literature Review or the Article Reader? Use the <b>X-ray</b> button next to it.</p>
            </>
          )}
        </div>
        <div>
          <h2 className="text-2xl font-extrabold">Your X-rays</h2>
          {list.length ? (
            <ul className="mt-3 flex flex-col gap-2">
              {list.map((x) => (
                <li key={x.id}>
                  <Link href={`/tools/xray/${x.id}`} className="card flex items-center gap-3 p-3 no-underline hover:border-green">
                    <span className="grid h-10 w-10 flex-none place-items-center rounded-full bg-green-tint text-green"><Icon name="xray" size={18} /></span>
                    <span className="min-w-0 flex-1">
                      <span className="block truncate font-bold text-ink">{x.title}</span>
                      <span className="text-[13px] text-ink-muted">
                        {x.status === "reading" ? "Reading…" : x.status === "failed" ? "Needs attention" : [x.authors, x.year, x.data?.meta.design].filter(Boolean).join(" · ")}
                      </span>
                    </span>
                  </Link>
                </li>
              ))}
            </ul>
          ) : (
            <p className="mt-3 text-ink-muted">Your X-rays will appear here.</p>
          )}
        </div>
      </section>
    </div>
  );
}
