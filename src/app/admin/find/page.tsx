import type { Metadata } from "next";
import Link from "next/link";
import { desc, eq, sql } from "drizzle-orm";
import { AdminTabs } from "@/components/AdminTabs";
import { FindEndAccessButton, FindGrantForm, FulfilRow } from "@/components/find/AdminQueue";
import { getDb } from "@/db";
import { findProjects, users } from "@/db/schema";
import { retrievalQueue } from "@/server/find";
import { requireUser } from "@/server/guards";
import { listToolUsers, timeLeft, toolTrialDays as trialDays } from "@/server/toolAccess";

export const metadata: Metadata = { title: "Papers to retrieve" };
export const dynamic = "force-dynamic";

const day = (d: Date | null) => (d ? d.toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric", timeZone: "UTC" }) : "-");

export default async function AdminFind({ searchParams }: { searchParams: Promise<{ q?: string }> }) {
  await requireUser("ADMIN");
  const { q } = await searchParams;
  const db = getDb();
  const [open, all, rows, searches] = await Promise.all([
    retrievalQueue(db, "open"),
    retrievalQueue(db, "all"),
    listToolUsers(db, "find", q),
    db
      .select({ id: findProjects.id, title: findProjects.title, person: users.name, email: users.email, target: findProjects.target, stage: findProjects.stage, progress: findProjects.progress, updatedAt: findProjects.updatedAt })
      .from(findProjects)
      .leftJoin(users, eq(users.id, findProjects.ownerId))
      .where(sql`not ('ADMIN'::role = any(${users.roles}))`)
      .orderBy(desc(findProjects.updatedAt))
      .limit(100),
  ]);
  // the queue, grouped by search so it is clear who each paper is for
  const groups = new Map<string, { project: string; question: string; client: string | null; email: string; items: typeof open }>();
  for (const r of open) {
    const g = groups.get(r.projectId) ?? { project: r.project, question: r.question, client: r.client, email: r.email, items: [] };
    g.items.push(r);
    groups.set(r.projectId, g);
  }
  const done = all.filter((r) => r.manual !== "requested").slice(0, 30);
  const now = new Date();
  const status = (r: (typeof rows)[number]) => {
    const trialEnd = new Date(r.trialStartedAt.getTime() + trialDays() * 86_400_000);
    if (r.accessUntil && r.accessUntil > now && r.accessUntil > trialEnd) return { text: `Access · ${timeLeft(r.accessUntil, now)} left`, tone: "bg-green-tint text-green", active: true };
    if (trialEnd > now) return { text: `Trial · ${timeLeft(trialEnd, now)} left`, tone: "bg-amber-tint text-amber-deep", active: true };
    return { text: "Ended", tone: "bg-line text-ink-muted", active: false };
  };
  return (
    <section className="mx-auto flex max-w-6xl flex-col gap-6 px-4 py-10 sm:px-6">
      <div className="flex flex-col gap-2">
        <span className="eyebrow">Admin</span>
        <h1 className="text-3xl font-bold">Papers to retrieve</h1>
        <p className="max-w-3xl text-ink-muted">Relevant papers from Literature Retrieval searches that have no free copy online. Upload the PDF and it is read, added to the client&apos;s folder and the client is told. For paid retrieval by an expert, use the <Link href="/admin/retrieval" className="font-bold text-green">Literature retrieval</Link> tab.</p>
      </div>
      <AdminTabs active="/admin/find" />
      <div className="card p-5">
        <h2 className="text-lg font-bold">Waiting ({open.length})</h2>
        {!open.length && <p className="mt-2 text-sm text-ink-muted">Nothing waiting.</p>}
        <div className="mt-3 flex flex-col gap-5">
          {[...groups.entries()].map(([pid, g]) => (
            <div key={pid} className="rounded-sm border border-line">
              <div className="border-b border-line bg-parchment px-4 py-3">
                <div className="font-bold">{g.project}</div>
                <div className="text-sm text-ink-muted">For <b className="text-ink">{g.client ?? "(no name)"}</b> · {g.email} · {g.items.length} paper{g.items.length === 1 ? "" : "s"}</div>
              </div>
              <ul className="divide-y divide-line">
                {g.items.map((r) => (
                  <li key={r.paperId} className="px-4 py-3">
                    <div className="font-bold leading-snug">{r.title}</div>
                    <div className="text-[13px] text-ink-muted">{((r.authors as string[]) ?? []).slice(0, 3).join(", ")}{(r.authors as string[]).length > 3 ? " et al." : ""} · {r.year ?? "n.d."}{r.venue ? ` · ${r.venue}` : ""}{r.doi ? ` · DOI ${r.doi}` : ""} · requested {day(r.requestedAt)}</div>
                    {r.reason && <div className="mt-1 text-[13px]">Why it was kept: {r.reason}</div>}
                    <FulfilRow paperId={r.paperId} title={r.title} doi={r.doi} />
                  </li>
                ))}
              </ul>
            </div>
          ))}
        </div>
      </div>
      {done.length > 0 && (
        <details className="card p-5">
          <summary className="cursor-pointer font-bold">Recently handled ({done.length})</summary>
          <ul className="mt-3 divide-y divide-line text-sm">
            {done.map((r) => (
              <li key={r.paperId} className="flex flex-wrap items-center gap-2 py-2">
                <span className={`rounded-full px-2 py-0.5 text-xs font-bold ${r.manual === "fulfilled" ? "bg-green-tint text-green" : "bg-line text-ink-muted"}`}>{r.manual === "fulfilled" ? "Uploaded" : "Unavailable"}</span>
                <span className="min-w-0 flex-1 truncate">{r.title}</span>
                <span className="text-ink-muted">for {r.client ?? r.email}</span>
                {r.manual === "fulfilled" && <a href={`/api/admin/find/${r.paperId}`} target="_blank" rel="noreferrer" className="font-bold text-green">PDF</a>}
              </li>
            ))}
          </ul>
        </details>
      )}
      <div className="card overflow-x-auto p-5">
        <h2 className="text-lg font-bold">Searches</h2>
        <p className="mt-1 text-sm text-ink-muted">{searches.length} search{searches.length === 1 ? "" : "es"} by people other than admins.</p>
        {searches.length > 0 && (
          <table className="mt-3 w-full min-w-[640px] text-sm">
            <thead className="text-left text-xs tracking-wide text-ink-muted uppercase"><tr><th className="py-2 pr-3">Person</th><th className="py-2 pr-3">Question</th><th className="py-2 pr-3">Stage</th><th className="py-2 pr-3 text-right">Included</th><th className="py-2">Last change</th></tr></thead>
            <tbody>
              {searches.map((s) => {
                const g = (s.progress ?? {}) as { included?: number };
                return (
                  <tr key={s.id} className="border-t border-line">
                    <td className="py-2 pr-3"><div className="font-bold">{s.person ?? "-"}</div><div className="text-xs text-ink-muted">{s.email}</div></td>
                    <td className="max-w-[340px] py-2 pr-3">{s.title}</td>
                    <td className="py-2 pr-3">{s.stage}</td>
                    <td className="py-2 pr-3 text-right tabular-nums">{g.included ?? 0} / {s.target}</td>
                    <td className="py-2 whitespace-nowrap">{day(s.updatedAt)}</td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        )}
      </div>
      <h2 className="text-lg font-bold">Access</h2>
      <FindGrantForm />
      <div className="flex flex-wrap items-center justify-between gap-3">
        <p className="text-sm text-ink-muted">{rows.length} {rows.length === 1 ? "person has" : "people have"} tried it</p>
        <form className="flex gap-2">
          <input name="q" defaultValue={q} placeholder="Search name or email" className="field py-2" />
          <button className="btn-outline min-h-10 px-4 text-sm">Search</button>
        </form>
      </div>
      <div className="overflow-x-auto rounded-md border border-line bg-white">
        <table className="w-full min-w-[640px] text-sm">
          <thead className="bg-parchment text-left text-xs tracking-wide text-ink-muted uppercase"><tr><th className="px-4 py-3">Person</th><th className="px-4 py-3">Started</th><th className="px-4 py-3">Status</th><th className="px-4 py-3">Note</th><th className="px-4 py-3" /></tr></thead>
          <tbody>
            {rows.map((r) => {
              const s = status(r);
              return (
                <tr key={r.userId} className="border-t border-line">
                  <td className="px-4 py-3"><div className="font-bold">{r.name}</div><div className="text-xs text-ink-muted">{r.email}</div></td>
                  <td className="px-4 py-3 whitespace-nowrap">{day(r.trialStartedAt)}</td>
                  <td className="px-4 py-3">
                    <span className={`rounded-full px-2.5 py-0.5 text-xs font-bold whitespace-nowrap ${s.tone}`}>{s.text}</span>
                    {r.upgradeRequestedAt && <span className="ml-1.5 rounded-full bg-amber px-2.5 py-0.5 text-xs font-bold whitespace-nowrap text-ink">Wants to upgrade</span>}
                  </td>
                  <td className="max-w-[220px] truncate px-4 py-3 text-ink-muted">{r.note}</td>
                  <td className="px-4 py-3 text-right">{s.active && <FindEndAccessButton userId={r.userId} />}</td>
                </tr>
              );
            })}
            {!rows.length && <tr><td colSpan={5} className="px-4 py-10 text-center text-ink-muted">No one has opened Literature Retrieval yet.</td></tr>}
          </tbody>
        </table>
      </div>
    </section>
  );
}
