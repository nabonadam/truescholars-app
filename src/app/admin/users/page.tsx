import type { Metadata } from "next";
import { deleteUserAction } from "@/app/actions/usersAdmin";
import Link from "next/link";
import { AdminTabs } from "@/components/AdminTabs";
import { getDb } from "@/db";
import { formatMoney } from "@/lib/money";
import { requireUser } from "@/server/guards";
import { trialDays } from "@/server/statsAccess";
import { toolTrialDays } from "@/server/toolAccess";
import { type ToolState, type UserActivity, usedTools, userActivity } from "@/server/userActivity";

export const metadata: Metadata = { title: "Users and activity" };
export const dynamic = "force-dynamic";

const DAY = 86_400_000;
const day = (d: Date) => d.toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric", timeZone: "UTC" });
function ago(d: Date | null, now: Date) {
  if (!d) return "Never";
  const m = Math.round((now.getTime() - d.getTime()) / 60_000);
  if (m < 60) return `${Math.max(1, m)} min ago`;
  if (m < 48 * 60) return `${Math.round(m / 60)} h ago`;
  return `${Math.round(m / 1440)} days ago`;
}

const FILTERS = {
  all: { label: "Everyone", test: () => true },
  paying: { label: "Paying", test: (u: UserActivity) => u.payments > 0 },
  active: { label: "Active this week", test: (u: UserActivity, now: Date) => !!u.lastActiveAt && now.getTime() - u.lastActiveAt.getTime() < 7 * DAY },
  trial: { label: "On a trial now", test: (u: UserActivity) => [u.stats, u.qual, u.lit].some((t) => t.state.kind === "trial") },
  idle: { label: "Signed up, never used", test: (u: UserActivity) => !usedTools(u) },
  unverified: { label: "Email not verified", test: (u: UserActivity) => !u.verified },
} as const;
type FilterKey = keyof typeof FILTERS;

export default async function AdminUsers({ searchParams }: { searchParams: Promise<{ f?: string; q?: string }> }) {
  await requireUser("ADMIN");
  const { f, q } = await searchParams;
  const key: FilterKey = f && f in FILTERS ? (f as FilterKey) : "all";
  const now = new Date();
  const all = await userActivity(getDb(), { statsTrialDays: trialDays(), toolTrialDays: toolTrialDays(), now });
  const search = (q ?? "").trim().toLowerCase();
  const rows = all.filter((u) => FILTERS[key].test(u, now) && (!search || `${u.name ?? ""} ${u.email}`.toLowerCase().includes(search)));

  const signups = all.length;
  const used = all.filter(usedTools).length;
  const week = all.filter((u) => FILTERS.active.test(u, now)).length;
  const paying = all.filter((u) => u.payments > 0).length;
  const revenue = all.reduce((s, u) => s + u.paidMinor, 0);
  const new7 = all.filter((u) => now.getTime() - u.joinedAt.getTime() < 7 * DAY).length;

  return (
    <section className="mx-auto flex max-w-7xl flex-col gap-6 px-4 py-10 sm:px-6">
      <div className="flex flex-col gap-2">
        <span className="eyebrow">Admin</span>
        <h1 className="text-3xl font-bold">Users and activity</h1>
        <p className="max-w-3xl text-ink-muted">Everyone who has signed up: what they are on in each tool, how much they have actually done, and when they were last active. Counts only, never the content of their work.</p>
      </div>
      <AdminTabs active="/admin/users" />

      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-5">
        <Kpi label="Sign-ups" value={signups} note={`${new7} in the last 7 days`} />
        <Kpi label="Used a tool" value={used} note={signups ? `${Math.round((used / signups) * 100)}% of sign-ups` : "-"} />
        <Kpi label="Active this week" value={week} note="Did something in a tool" />
        <Kpi label="Paying" value={paying} note={signups ? `${((paying / signups) * 100).toFixed(1)}% of sign-ups` : "-"} />
        <Kpi label="Plan payments" value={formatMoney(revenue)} note="All time, confirmed" />
      </div>

      <div className="flex flex-wrap items-center gap-2">
        {(Object.keys(FILTERS) as FilterKey[]).map((k) => {
          const c = all.filter((u) => FILTERS[k].test(u, now)).length;
          return (
            <Link key={k} href={`/admin/users?f=${k}${q ? `&q=${encodeURIComponent(q)}` : ""}`} className={`rounded-full px-3 py-1.5 text-sm font-bold no-underline ${key === k ? "bg-green text-white" : "bg-white text-ink hover:bg-green-tint"}`}>
              {FILTERS[k].label} <span className="opacity-70">{c}</span>
            </Link>
          );
        })}
        <form className="ml-auto flex gap-2" action="/admin/users">
          <input type="hidden" name="f" value={key} />
          <input name="q" defaultValue={q} placeholder="Search name or email" className="field w-56 py-2 text-sm" />
          <button className="btn-primary px-4 text-sm">Search</button>
        </form>
      </div>

      <div className="overflow-x-auto rounded-md border border-line bg-white">
        <table className="w-full min-w-[1080px] text-sm">
          <thead className="bg-parchment text-left text-xs tracking-wide text-ink-muted uppercase">
            <tr>
              <th className="px-4 py-3">Person</th>
              <th className="px-4 py-3">Statistics</th>
              <th className="px-4 py-3">Qualitative</th>
              <th className="px-4 py-3">Literature</th>
              <th className="px-4 py-3 text-right">AI requests</th>
              <th className="px-4 py-3 text-right">Paid</th>
              <th className="px-4 py-3">Last active</th>
            </tr>
          </thead>
          <tbody>
            {rows.map((u) => (
              <tr key={u.id} className="border-t border-line align-top">
                <td className="px-4 py-3">
                  <div className="font-bold">{u.name ?? "No name"}</div>
                  <div className="text-xs text-ink-muted">{u.email}</div>
                  <div className="mt-1 flex flex-wrap gap-1 text-[11px]">
                    <span className="text-ink-muted">Joined {day(u.joinedAt)}{u.country ? ` · ${u.country}` : ""}</span>
                    {!u.verified && <span className="rounded-full bg-amber-tint px-2 font-bold text-amber-deep">Unverified</span>}
                    {u.roles.includes("EXPERT") && <span className="rounded-full bg-green-tint px-2 font-bold text-green">Expert</span>}
                    {u.roles.includes("ADMIN") && <span className="rounded-full bg-line px-2 font-bold">Admin</span>}
                  </div>
                  {!u.roles.includes("ADMIN") && (
                    <details className="mt-1 text-[11px]">
                      <summary className="cursor-pointer text-ink-muted hover:text-amber-deep">Delete account…</summary>
                      <form action={deleteUserAction} className="mt-1 flex items-center gap-2">
                        <input type="hidden" name="userId" value={u.id} />
                        <button className="rounded-full bg-amber-deep px-3 py-1 font-bold text-white">Delete permanently</button>
                        <span className="text-ink-muted">Removes the account and its work.</span>
                      </form>
                    </details>
                  )}
                </td>
                <td className="px-4 py-3"><State s={u.stats.state} now={now} /><Use parts={[[u.stats.sessions, "session"], [u.stats.runs, "analysis", "analyses"]]} /></td>
                <td className="px-4 py-3"><State s={u.qual.state} now={now} /><Use parts={[[u.qual.studies, "study", "studies"], [u.qual.live, "live"], [u.qual.responses, "response"]]} /></td>
                <td className="px-4 py-3"><State s={u.lit.state} now={now} /><Use parts={[[u.lit.reviews, "review"], [u.lit.papers, "paper"]]} /></td>
                <td className="px-4 py-3 text-right tabular-nums">{u.aiRequests || "-"}</td>
                <td className="px-4 py-3 text-right tabular-nums">{u.payments ? <><b>{formatMoney(u.paidMinor)}</b><div className="text-[11px] text-ink-muted">{u.payments} payment{u.payments === 1 ? "" : "s"}</div></> : "-"}</td>
                <td className="px-4 py-3 text-xs">{ago(u.lastActiveAt, now)}</td>
              </tr>
            ))}
            {!rows.length && (
              <tr><td colSpan={7} className="px-4 py-10 text-center text-ink-muted">Nobody matches this view.</td></tr>
            )}
          </tbody>
        </table>
      </div>
      <p className="text-xs text-ink-muted">"Last active" is the latest analysis, study, review, AI request or payment. Opening a page without doing anything isn&apos;t counted.</p>
    </section>
  );
}

function State({ s, now }: { s: ToolState; now: Date }) {
  const left = (d: Date) => {
    const h = Math.round((d.getTime() - now.getTime()) / 3_600_000);
    return h < 48 ? `${Math.max(1, h)} h left` : `${Math.round(h / 24)} days left`;
  };
  const [text, tone] =
    s.kind === "paid" ? [`Access · ${left(s.until)}`, "bg-green-tint text-green"] :
    s.kind === "trial" ? [`Trial · ${left(s.endsAt)}`, "bg-amber-tint text-amber-deep"] :
    s.kind === "ended" ? ["Ended", "bg-line text-ink-muted"] :
    ["Not opened", "text-ink-muted"];
  return <span className={`inline-block rounded-full px-2 py-0.5 text-[11px] font-bold ${tone}`}>{text}</span>;
}

function Use({ parts }: { parts: [number, string, string?][] }) {
  const shown = parts.filter(([c]) => c > 0).map(([c, one, many]) => `${c} ${c === 1 ? one : many ?? `${one}s`}`);
  return <div className="mt-1 text-xs text-ink-muted">{shown.length ? shown.join(" · ") : "Nothing yet"}</div>;
}

function Kpi({ label, value, note }: { label: string; value: string | number; note: string }) {
  return (
    <div className="card p-5">
      <span className="text-[12.5px] font-bold text-ink-muted">{label}</span>
      <p className="mt-1 text-2xl font-extrabold">{value}</p>
      <p className="text-[12.5px] text-ink-muted">{note}</p>
    </div>
  );
}
