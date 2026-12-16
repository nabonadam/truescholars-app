import Link from "next/link";
import { notFound } from "next/navigation";
import { MapView } from "@/components/map/MapView";
import { getDb } from "@/db";
import { requireUser } from "@/server/guards";
import { getMap, refreshStatuses } from "@/server/researchMap";
import { canUse, peekToolAccess } from "@/server/toolAccess";

export const dynamic = "force-dynamic";
export const metadata = { title: "Research Map" };

export default async function MapPage({ params }: { params: Promise<{ id: string }> }) {
  const user = await requireUser();
  const { id } = await params;
  const db = getDb();
  const m = await getMap(db, user.id, id);
  if (!m) notFound();
  if (m.status === "ready") m.graph = await refreshStatuses(db, m);
  const listen = await peekToolAccess(db, "listen", user);
  return (
    <div>
      <div className="bg-green-deep text-white">
        <div className="mx-auto max-w-7xl px-4 pt-5 pb-4 sm:px-6">
          <div className="flex flex-wrap gap-4 text-sm font-bold">
            <Link href="/tools/map" className="text-on-green-muted no-underline hover:text-white">‹ Your maps</Link>
            {m.projectId && <Link href={`/tools/find/${m.projectId}`} className="text-on-green-muted no-underline hover:text-white">Open the search</Link>}
          </div>
          <h1 className="mt-2 text-[22px] leading-tight font-extrabold sm:text-[26px]">{m.title}</h1>
        </div>
      </div>
      <section className="mx-auto max-w-7xl px-4 py-5 sm:px-6">
        <MapView initial={m} canListen={listen.access.kind === "new" || canUse(listen.access)} />
      </section>
    </div>
  );
}
