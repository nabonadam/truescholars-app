import type { Metadata } from "next";
import { AdminTabs } from "@/components/AdminTabs";
import { EndAccessButton, GrantForm } from "@/components/StatsAdminForms";
import { getDb } from "@/db";
import { requireUser } from "@/server/guards";
import { listStatsUsers, timeLeft, trialDays } from "@/server/statsAccess";
import { intakeSummary } from "@/server/statsIntake";
import { PURPOSES } from "@/lib/statsIntake";

export const metadata: Metadata = { title: "Statistics access" };
export const dynamic = "force-dynamic";

const day = (d: Date) => d.toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric", timeZone: "UTC" });

export default async function AdminStats({ searchParams }: { searchParams: Promise<{ q?: string }> }) {
  await requireUser("ADMIN");
  const { q } = await searchParams;
  const [rows, want] = await Promise.all([listStatsUsers(getDb(), q), intakeSummary(getDb())]);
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
        <h1 className="text-3xl font-bold">Statistics access</h1>
        <p className="text-ink-muted">
          Everyone gets a free {trialDays()}-day trial from the first time they open the Statistics Assistant. Give more time here, for example after someone pays you directly.
        </p>
      </div>
      <AdminTabs active="/admin/stats" />
      <div className="rounded-md border border-line bg-white p-5">
        <h2 className="text-lg font-bold">What people want to do with their data</h2>
        <p className="mt-1 text-sm text-ink-muted">From the questions asked after each upload (not the sample dataset). {want.started} started · {want.finished} approved a plan or opened the workspace.</p>
        {want.started === 0 ? (
          <p className="mt-3 text-sm text-ink-muted">No uploads since the questions were added.</p>
        ) : (
          <div className="mt-4 grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
            {([
              ["Purpose", want.purpose.map(([k, n]) => [PURPOSES[k as keyof typeof PURPOSES] ?? k, n] as const)],
              ["Data", want.source.map(([k, n]) => [k === "primary" ? "Primary (own data)" : "Secondary", n] as const)],
              ["Variables step", want.mode.map(([k, n]) => [k === "describe" ? "Described it in words" : "Chose variables", n] as const)],
              ["Still in progress, at", want.stoppedAt],
            ] as const).map(([title, list]) => (
              <div key={title}>
                <div className="text-xs font-bold tracking-wide text-ink-muted uppercase">{title}</div>
                <ul className="mt-2 space-y-1 text-sm">
                  {list.length ? list.map(([k, n]) => <li key={k} className="flex justify-between gap-3"><span>{k}</span><b>{n}</b></li>) : <li className="text-ink-muted">None</li>}
                </ul>
              </div>
            ))}
          </div>
        )}
        {want.other.length > 0 && (
          <div className="mt-4 text-sm"><span className="font-bold">&ldquo;Something else&rdquo; answers:</span> {want.other.join(" · ")}</div>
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
              <th className="px-4 py-3 text-right">Analyses</th>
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
                  <td className="px-4 py-3 text-right tabular-nums">{r.runs}</td>
                  <td className="max-w-[220px] truncate px-4 py-3 text-ink-muted">{r.note}</td>
                  <td className="px-4 py-3 text-right">{s.active && <EndAccessButton userId={r.userId} />}</td>
                </tr>
              );
            })}
            {!rows.length && (
              <tr>
                <td colSpan={6} className="px-4 py-10 text-center text-ink-muted">No one has opened the Statistics Assistant yet.</td>
              </tr>
            )}
          </tbody>
        </table>
      </div>
    </section>
  );
}
