import type { Metadata } from "next";
import { desc, eq, sql } from "drizzle-orm";
import { AdminTabs } from "@/components/AdminTabs";
import { ListenEndAccessButton, ListenGrantForm } from "@/components/listen/AdminForms";
import { getDb } from "@/db";
import { listenDocs, users } from "@/db/schema";
import { requireUser } from "@/server/guards";
import { azureOn, elevenOn, voices } from "@/server/listen";
import { listToolUsers, timeLeft, toolTrialDays as trialDays } from "@/server/toolAccess";

export const metadata: Metadata = { title: "Article Reader access" };
export const dynamic = "force-dynamic";

const day = (d: Date | null) => (d ? d.toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric", timeZone: "UTC" }) : "-");

export default async function AdminListen({ searchParams }: { searchParams: Promise<{ q?: string }> }) {
  await requireUser("ADMIN");
  const { q } = await searchParams;
  const db = getDb();
  const [rows, docs] = await Promise.all([
    listToolUsers(db, "listen", q),
    db
      .select({ id: listenDocs.id, title: listenDocs.title, person: users.name, email: users.email, status: listenDocs.status, error: listenDocs.error, updatedAt: listenDocs.updatedAt })
      .from(listenDocs)
      .leftJoin(users, eq(users.id, listenDocs.ownerId))
      .where(sql`not ('ADMIN'::role = any(${users.roles}))`)
      .orderBy(desc(listenDocs.updatedAt))
      .limit(100),
  ]);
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
        <h1 className="text-3xl font-bold">Article Reader access</h1>
      </div>
      <AdminTabs active="/admin/listen" />
      <div className="card p-5 text-sm">
        <h2 className="text-lg font-bold">Voices</h2>
        <p className="mt-1">Standard voices (Azure): <b className={azureOn() ? "text-green" : "text-red-700"}>{azureOn() ? "on" : "off: set AZURE_SPEECH_KEY and AZURE_SPEECH_REGION"}</b></p>
        <p>Studio voices (ElevenLabs): <b className={elevenOn() ? "text-green" : "text-red-700"}>{elevenOn() ? "on" : "off: set ELEVENLABS_API_KEY"}</b></p>
        <p className="mt-1 text-ink-muted">{voices().length} voices available{voices().length ? `: ${voices().map((v) => `${v.name} (${v.accent})`).join(", ")}` : ""}.</p>
      </div>
      <div className="card overflow-x-auto p-5">
        <h2 className="text-lg font-bold">Articles</h2>
        <p className="mt-1 text-sm text-ink-muted">{docs.length} article{docs.length === 1 ? "" : "s"} by people other than admins.</p>
        {docs.length > 0 && (
          <table className="mt-3 w-full min-w-[640px] text-sm">
            <thead className="text-left text-xs tracking-wide text-ink-muted uppercase"><tr><th className="py-2 pr-3">Person</th><th className="py-2 pr-3">Article</th><th className="py-2 pr-3">Status</th><th className="py-2">Last change</th></tr></thead>
            <tbody>
              {docs.map((d) => (
                <tr key={d.id} className="border-t border-line">
                  <td className="py-2 pr-3"><div className="font-bold">{d.person ?? "-"}</div><div className="text-xs text-ink-muted">{d.email}</div></td>
                  <td className="max-w-[340px] py-2 pr-3">{d.title}</td>
                  <td className="py-2 pr-3">{d.status}{d.error ? <div className="text-xs text-red-700">{d.error}</div> : null}</td>
                  <td className="py-2 whitespace-nowrap">{day(d.updatedAt)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </div>
      <h2 className="text-lg font-bold">Access</h2>
      <ListenGrantForm />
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
                  <td className="px-4 py-3 text-right">{s.active && <ListenEndAccessButton userId={r.userId} />}</td>
                </tr>
              );
            })}
            {!rows.length && <tr><td colSpan={5} className="px-4 py-10 text-center text-ink-muted">No one has opened the Article Reader yet.</td></tr>}
          </tbody>
        </table>
      </div>
    </section>
  );
}
