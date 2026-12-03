import type { Metadata } from "next";
import { AdminTabs } from "@/components/AdminTabs";
import { LitEndAccessButton as EndAccessButton, LitGrantForm as GrantForm } from "@/components/lit/LitAdminForms";
import { getDb } from "@/db";
import { requireUser } from "@/server/guards";
import { listToolUsers, timeLeft, toolTrialDays as trialDays } from "@/server/toolAccess";
import { litActivity } from "@/server/litActivity";

export const metadata: Metadata = { title: "Literature Review access" };
export const dynamic = "force-dynamic";

const day = (d: Date) => d.toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric", timeZone: "UTC" });

export default async function AdminLit({ searchParams }: { searchParams: Promise<{ q?: string }> }) {
  await requireUser("ADMIN");
  const { q } = await searchParams;
  const rows = await listToolUsers(getDb(), "lit", q);
  const act = await litActivity(getDb());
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
        <h1 className="text-3xl font-bold">Literature Review access</h1>
        <p className="text-ink-muted">
          Everyone gets a free {trialDays()}-day trial from the first time they open the Literature Review tool. Experts working on a paid retrieval job never need a trial. </p>
      </div>
      <AdminTabs active="/admin/lit" />
      <Activity act={act} />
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

const PURPOSE: Record<string, string> = { thesis: "Thesis chapter", article: "Journal article", proposal: "Proposal", dissertation: "Dissertation", coursework: "Coursework", other: "Other" };
const ago = (d: Date) => {
  const h = Math.round((Date.now() - d.getTime()) / 3_600_000);
  return h < 1 ? "just now" : h < 24 ? `${h} h ago` : `${Math.round(h / 24)} d ago`;
};

/** What people do in the tool: how far each review got, where people stop, and what it cost in AI. Never the text of their work. */
function Activity({ act }: { act: Awaited<ReturnType<typeof litActivity>> }) {
  const max = Math.max(1, ...act.funnel.map((f) => f.n));
  return (
    <div className="rounded-md border border-line bg-white p-5">
      <h2 className="text-lg font-bold">What people do in the tool</h2>
      <p className="mt-1 text-sm text-ink-muted">
        {act.total} review{act.total === 1 ? "" : "s"} by people other than admins{act.retrieval ? ` · ${act.retrieval} asked an expert to find the papers` : ""}. Counts and stages only, never the text of their work.
      </p>
      {act.total === 0 ? (
        <p className="mt-4 text-sm text-ink-muted">No reviews yet.</p>
      ) : (
        <>
          <div className="mt-4 grid gap-1.5">
            {act.funnel.map((f) => (
              <div key={f.stage} className="grid grid-cols-[130px_1fr_40px] items-center gap-3 text-sm">
                <span>{f.stage}</span>
                <span className="h-3 rounded-full bg-parchment">
                  <span className="block h-3 rounded-full bg-green" style={{ width: `${(100 * f.n) / max}%` }} />
                </span>
                <span className="text-right tabular-nums">{f.n}</span>
              </div>
            ))}
          </div>
          {(act.purposes.length > 0 || act.disciplines.length > 0) && (
            <div className="mt-4 grid gap-3 text-sm sm:grid-cols-2">
              <p>
                <b>For:</b> {act.purposes.map(([k, n]) => `${PURPOSE[k] ?? k} (${n})`).join(" · ") || "not said"}
              </p>
              <p>
                <b>Fields:</b> {act.disciplines.map(([k, n]) => `${k} (${n})`).join(" · ") || "not said"}
              </p>
            </div>
          )}
          <div className="mt-4 overflow-x-auto">
            <table className="w-full min-w-[860px] text-sm">
              <thead className="text-left text-xs tracking-wide text-ink-muted uppercase">
                <tr>
                  <th className="py-2 pr-3">Person</th>
                  <th className="py-2 pr-3">For · field</th>
                  <th className="py-2 pr-3">Reached</th>
                  <th className="py-2 pr-3 text-right">Papers</th>
                  <th className="py-2 pr-3 text-right">Read</th>
                  <th className="py-2 pr-3 text-right">Themes</th>
                  <th className="py-2 pr-3 text-right">Sections</th>
                  <th className="py-2 pr-3 text-right">Downloads</th>
                  <th className="py-2 pr-3 text-right">AI cost</th>
                  <th className="py-2">Last active</th>
                </tr>
              </thead>
              <tbody>
                {act.rows.map((r) => (
                  <tr key={r.id} className="border-t border-line">
                    <td className="py-2 pr-3">
                      <div className="font-bold">{r.person}</div>
                      <div className="text-xs text-ink-muted">{r.email}</div>
                    </td>
                    <td className="py-2 pr-3">{[r.purpose ? (PURPOSE[r.purpose] ?? r.purpose) : null, r.discipline].filter(Boolean).join(" · ") || "-"}</td>
                    <td className="py-2 pr-3">
                      {r.stage}
                      {r.retrieval ? <span className="ml-1 text-xs text-ink-muted">(expert: {r.retrieval.toLowerCase()})</span> : null}
                    </td>
                    <td className="py-2 pr-3 text-right tabular-nums">
                      {r.papers}
                      {r.fromExpert ? <span className="text-xs text-ink-muted"> ({r.fromExpert} expert)</span> : null}
                    </td>
                    <td className="py-2 pr-3 text-right tabular-nums">
                      {r.read}
                      {r.readFailed ? <span className="text-xs text-ink-muted"> ({r.readFailed} failed)</span> : null}
                    </td>
                    <td className="py-2 pr-3 text-right tabular-nums">{r.themes || "-"}</td>
                    <td className="py-2 pr-3 text-right tabular-nums">{r.outline ? `${r.written}/${r.outline}` : "-"}</td>
                    <td className="py-2 pr-3 text-right tabular-nums" title={Object.entries(r.exports).map(([k, n]) => `${k}: ${n}`).join(", ")}>
                      {r.downloads || "-"}
                    </td>
                    <td className="py-2 pr-3 text-right tabular-nums">${r.aiCost.toFixed(2)}</td>
                    <td className="py-2 whitespace-nowrap">{ago(r.lastActive)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </>
      )}
    </div>
  );
}
