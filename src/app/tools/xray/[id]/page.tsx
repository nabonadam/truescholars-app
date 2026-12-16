import Link from "next/link";
import { notFound } from "next/navigation";
import { XrayView } from "@/components/xray/XrayView";
import { getDb } from "@/db";
import { requireUser } from "@/server/guards";
import { canUse, peekToolAccess } from "@/server/toolAccess";
import { getXray } from "@/server/xray";
import { peekAccess as peekStats } from "@/server/statsAccess";
import { briefingVoices } from "@/server/xrayExtras";

export const dynamic = "force-dynamic";
export const metadata = { title: "Paper X-ray" };

export default async function XrayPage({ params }: { params: Promise<{ id: string }> }) {
  const user = await requireUser();
  const { id } = await params;
  const db = getDb();
  const x = await getXray(db, user.id, id);
  if (!x) notFound();
  const [listen, find, stats] = await Promise.all([peekToolAccess(db, "listen", user), peekToolAccess(db, "find", user), peekStats(db, user)]);
  const statsOk = stats.access.kind === "new" || stats.access.kind !== "ended";
  const ok = (a: typeof listen) => a.access.kind === "new" || canUse(a.access as Parameters<typeof canUse>[0]);
  return (
    <div>
      <div className="bg-green-deep text-white">
        <div className="mx-auto max-w-7xl px-4 pt-5 pb-5 sm:px-6">
          <Link href="/tools/xray" className="text-sm font-bold text-on-green-muted no-underline hover:text-white">‹ Your X-rays</Link>
          <h1 className="mt-2 text-[22px] leading-tight font-extrabold sm:text-[28px]">{x.title}</h1>
          <p className="mt-1 text-sm text-on-green-muted">{[x.authors, x.year, x.pages ? `${x.pages} pages` : null].filter(Boolean).join(" · ")}</p>
        </div>
      </div>
      <section className="mx-auto max-w-7xl px-4 py-5 sm:px-6">
        <XrayView initial={x} canListen={ok(listen)} canMap={ok(find)} canRerun={statsOk} audioOn={!!briefingVoices()} admin={user.roles.includes("ADMIN")} />
      </section>
    </div>
  );
}
