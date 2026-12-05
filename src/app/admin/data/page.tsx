import type { Metadata } from "next";
import { AdminTabs } from "@/components/AdminTabs";
import { DataEndAccessButton as EndAccessButton, DataGrantForm as GrantForm } from "@/components/data/DataAdminForms";
import { getDb } from "@/db";
import { requireUser } from "@/server/guards";
import { listToolUsers, timeLeft, toolTrialDays as trialDays } from "@/server/toolAccess";
import { p2dProjects, p2dSheets, users } from "@/db/schema";
import { eq, sql } from "drizzle-orm";

export const metadata: Metadata = { title: "Paper to Data access" };
export const dynamic = "force-dynamic";

const day = (d: Date) => d.toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric", timeZone: "UTC" });

export default async function AdminData({ searchParams }: { searchParams: Promise<{ q?: string }> }) {
  await requireUser("ADMIN");
  const { q } = await searchParams;
  const rows = await listToolUsers(getDb(), "data", q);
  // what people do: projects, whether the codebook was approved, forms added and read (never their answers)
  const act = await getDb()
    .select({
      id: p2dProjects.id,
      title: p2dProjects.title,
      person: users.name,
      email: users.email,
      approved: p2dProjects.codebookApproved,
      vars: sql<number>`jsonb_array_length(${p2dProjects.codebook})::int`,
      forms: sql<number>`(select count(*) from p2d_sheets s where s.project_id = ${p2dProjects.id})::int`,
      read: sql<number>`(select count(*) from p2d_sheets s where s.project_id = ${p2dProjects.id} and s.status = 'done')::int`,
      updatedAt: p2dProjects.updatedAt,
    })
    .from(p2dProjects)
    .leftJoin(users, eq(users.id, p2dProjects.ownerId))
    .where(sql`not ('ADMIN'::role = any(${users.roles}))`)
    .orderBy(sql`${p2dProjects.updatedAt} desc`)
    .limit(100);
  void p2dSheets;
  const now = new Date();
  const status = (r: (typeof rows)[number]) => {
    const trialEnd = new Date(r.trialStartedAt.getTime() + trialDays() * 86_400_000);
    if (r.accessUntil && r.accessUntil > now && r.accessUntil > trialEnd) return { text: `Access · ${timeLeft(r.accessUntil, now)} left`, tone: "bg-green-tint text-green", active: true };
    if (trialEnd > now) return { text: `Trial · ${timeLeft(trialEnd, now)} left`, tone: "bg-amber-tint text-amber-deep", active: true };
    return { text: "Ended", tone: "bg-line text-ink-muted", active: false };
  };
  const active = rows.filter((r) => status(r).active).length;
  const wanting = rows.filter((r) => r.upgradeRequestedAt).length;
  return (
    <section className="mx-auto flex max-w-6xl flex-col gap-6 px-4 py-10 sm:px-6">
      <div className="flex flex-col gap-2">
        <span className="eyebrow">Admin</span>
        <h1 className="text-3xl font-bold">Paper to Data access</h1>
        <p className="text-ink-muted">
          Everyone gets a free {trialDays()}-day trial from the first time they open Paper to Data.</p>
      </div>
      <AdminTabs active="/admin/data" />
      <div className="card overflow-x-auto p-5">
        <h2 className="text-lg font-bold">What people do in the tool</h2>
        <p className="mt-1 text-sm text-ink-muted">{act.length} project{act.length === 1 ? "" : "s"} by people other than admins. Counts only, never their answers.</p>
        {act.length > 0 && (
          <table className="mt-3 w-full min-w-[640px] text-sm">
            <thead className="text-left text-xs tracking-wide text-ink-muted uppercase"><tr><th className="py-2 pr-3">Person</th><th className="py-2 pr-3">Project</th><th className="py-2 pr-3">Codebook</th><th className="py-2 pr-3 text-right">Forms</th><th className="py-2 pr-3 text-right">Read</th><th className="py-2">Last change</th></tr></thead>
            <tbody>
              {act.map((a) => (
                <tr key={a.id} className="border-t border-line">
                  <td className="py-2 pr-3"><div className="font-bold">{a.person ?? "-"}</div><div className="text-xs text-ink-muted">{a.email}</div></td>
                  <td className="py-2 pr-3">{a.title}</td>
                  <td className="py-2 pr-3">{a.approved ? `Approved · ${a.vars} questions` : a.vars ? `Draft · ${a.vars} questions` : "Not built"}</td>
                  <td className="py-2 pr-3 text-right tabular-nums">{a.forms}</td>
                  <td className="py-2 pr-3 text-right tabular-nums">{a.read}</td>
                  <td className="py-2 whitespace-nowrap">{day(a.updatedAt)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </div>
      <GrantForm />
      <div className="flex flex-wrap items-center justify-between gap-3">
        <p className="text-sm text-ink-muted">{rows.length} {rows.length === 1 ? "person has" : "people have"} tried it · {active} active now{wanting ? ` · ${wanting} waiting for an upgrade` : ""}</p>
        <form className="flex gap-2">
          <input name="q" defaultValue={q} placeholder="Search name or email" className="field py-2" />
          <button className="btn-outline min-h-10 px-4 text-sm">Search</button>
        </form>
      </div>
      <div className="overflow-x-auto rounded-md border border-line bg-white">
        <table className="w-full min-w-[720px] text-sm">
          <thead className="bg-parchment text-left text-xs tracking-wide text-ink-muted uppercase">
            <tr>
              <th className="px-4 py-3">Person</th>
              <th className="px-4 py-3">Started</th>
              <th className="px-4 py-3">Status</th>
              <th className="px-4 py-3 text-right">Reviews</th>
              <th className="px-4 py-3">Note</th>
              <th className="px-4 py-3" />
            </tr>
          </thead>
          <tbody>
            {rows.map((r) => {
              const s = status(r);
              return (
                <tr key={r.userId} className="border-t border-line">
                  <td className="px-4 py-3">
                    <div className="font-bold">{r.name}</div>
                    <div className="text-xs text-ink-muted">{r.email}</div>
                  </td>
                  <td className="px-4 py-3 whitespace-nowrap">{day(r.trialStartedAt)}</td>
                  <td className="px-4 py-3">
                    <span className={`rounded-full px-2.5 py-0.5 text-xs font-bold whitespace-nowrap ${s.tone}`}>{s.text}</span>
                    {r.upgradeRequestedAt && <span className="ml-1.5 rounded-full bg-amber px-2.5 py-0.5 text-xs font-bold whitespace-nowrap text-ink">Wants to upgrade</span>}
                  </td>
                  <td className="px-4 py-3 text-right tabular-nums">{r.items}</td>
                  <td className="max-w-[220px] truncate px-4 py-3 text-ink-muted">{r.note}</td>
                  <td className="px-4 py-3 text-right">{s.active && <EndAccessButton userId={r.userId} />}</td>
                </tr>
              );
            })}
            {!rows.length && (
              <tr>
                <td colSpan={6} className="px-4 py-10 text-center text-ink-muted">No one has opened the Literature Review tool yet.</td>
              </tr>
            )}
          </tbody>
        </table>
      </div>
    </section>
  );
}

