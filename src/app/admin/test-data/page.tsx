import type { Metadata } from "next";
import { AdminTabs } from "@/components/AdminTabs";
import { removeTestOrderAction } from "@/app/actions/testData";
import { getDb } from "@/db";
import { formatMoney } from "@/lib/money";
import { requireUser } from "@/server/guards";
import { listOrdersForReview } from "@/server/testData";

export const metadata: Metadata = { title: "Test orders" };
export const dynamic = "force-dynamic";

export default async function AdminTestData() {
  await requireUser("ADMIN");
  const rows = await listOrdersForReview(getDb());
  return (
    <section className="mx-auto flex max-w-6xl flex-col gap-6 px-4 py-10 sm:px-6">
      <div className="flex flex-col gap-2">
        <span className="eyebrow">Admin</span>
        <h1 className="text-3xl font-bold">Test orders</h1>
        <p className="text-ink-muted">Every marketplace order. Remove an order you made while testing, and its payments, fees and expert balance go with it, so they no longer count in the money figures. Real orders should stay.</p>
      </div>
      <AdminTabs active="/admin/test-data" />
      {rows.length === 0 ? (
        <div className="card text-ink-muted">No orders.</div>
      ) : (
        <ul className="flex flex-col gap-3">
          {rows.map((o) => (
            <li key={o.id} className="card flex flex-wrap items-start justify-between gap-4">
              <div className="flex flex-col gap-1">
                <b>{o.title}</b>
                <span className="text-sm text-ink-muted">Client: {o.client ?? "-"} ({o.clientEmail ?? "-"}) · Expert: {o.expert ?? "-"} ({o.expertEmail ?? "-"})</span>
                <span className="text-sm text-ink-muted">{o.status} · {o.milestones} milestone{o.milestones === 1 ? "" : "s"} · {formatMoney(o.amountMinor)} · {o.createdAt.toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric" })}</span>
              </div>
              <details className="text-sm">
                <summary className="cursor-pointer font-bold text-amber-deep">Remove as test…</summary>
                <form action={removeTestOrderAction} className="mt-2 flex items-center gap-2">
                  <input type="hidden" name="orderId" value={o.id} />
                  <button className="rounded-full bg-amber-deep px-3 py-1.5 font-bold text-white">Remove permanently</button>
                </form>
              </details>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
