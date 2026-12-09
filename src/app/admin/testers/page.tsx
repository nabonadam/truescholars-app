import type { Metadata } from "next";
import Link from "next/link";
import { AdminTabs } from "@/components/AdminTabs";
import { TesterActions } from "@/components/testers/TesterRow";
import { getDb } from "@/db";
import { requireUser } from "@/server/guards";
import { listTesters } from "@/server/testers";

export const metadata: Metadata = { title: "Testers" };
export const dynamic = "force-dynamic";

const day = (d: Date) => d.toLocaleDateString("en-GB", { day: "numeric", month: "short", timeZone: "UTC" });
const TONE: Record<string, string> = { new: "bg-amber-tint text-amber-deep", approved: "bg-green-tint text-green", declined: "bg-line text-ink-muted" };

export default async function AdminTesters() {
  await requireUser("ADMIN");
  const rows = await listTesters(getDb());
  const n = (s: string) => rows.filter((r) => r.s.status === s).length;
  return (
    <section className="mx-auto flex max-w-6xl flex-col gap-6 px-4 py-10 sm:px-6">
      <div className="flex flex-col gap-2">
        <span className="eyebrow">Admin</span>
        <h1 className="text-3xl font-bold">Testers</h1>
        <p className="max-w-3xl text-ink-muted">
          Sign-ups from <Link href="/testers" className="font-bold text-green">/testers</Link>. Approving gives free access for the days you choose and emails them. If they don&apos;t have an account yet, access starts the moment they create one with the same email.
        </p>
      </div>
      <AdminTabs active="/admin/testers" />
      <div className="flex flex-wrap items-center gap-3 text-sm">
        <span><b>{n("new")}</b> waiting</span>
        <span><b>{n("approved")}</b> approved</span>
        <span><b>{n("declined")}</b> declined</span>
        <a href="/api/admin/testers" className="btn-outline ml-auto min-h-9 px-3 text-sm">Download as a spreadsheet</a>
      </div>
      <div className="flex flex-col gap-3">
        {rows.map(({ s, hasAccount }) => (
          <div key={s.id} className="card flex flex-wrap items-start gap-4 p-5">
            <div className="min-w-0 flex-[999_1_420px]">
              <div className="flex flex-wrap items-center gap-2">
                <span className="text-lg font-bold">{s.name}</span>
                <span className={`rounded-full px-2.5 py-0.5 text-xs font-bold ${TONE[s.status] ?? ""}`}>{s.status === "new" ? "New" : s.status === "approved" ? (s.userId ? "Approved · access on" : "Approved · no account yet") : "Declined"}</span>
                <span className="text-xs text-ink-muted">{day(s.createdAt)}</span>
              </div>
              <div className="text-sm text-ink-muted">{s.email}{s.phone ? ` · ${s.phone}` : ""}{hasAccount ? " · has an account" : ""}</div>
              <div className="mt-2 text-sm"><b>{s.level}</b>{s.institution ? `, ${s.institution}` : ""} · {s.stage}</div>
              <p className="mt-1 text-[15px]">{s.topic}</p>
              {s.heardFrom && <p className="mt-1 text-xs text-ink-muted">Heard from: {s.heardFrom}</p>}
            </div>
            <TesterActions id={s.id} status={s.status} />
          </div>
        ))}
        {!rows.length && <div className="card p-10 text-center text-ink-muted">No sign-ups yet. Share <b>app.thetruescholars.com/testers</b>.</div>}
      </div>
    </section>
  );
}
