import Link from "next/link";
import { notFound } from "next/navigation";
import { Workspace } from "@/components/find/Workspace";
import { Icon } from "@/components/Icons";
import { getDb } from "@/db";
import { requireUser } from "@/server/guards";
import { getProject, listPapers } from "@/server/find";
import { mapsForProjects } from "@/server/researchMap";
import { timeLeft, toolAccessFor } from "@/server/toolAccess";

export const dynamic = "force-dynamic";
export const metadata = { title: "Literature Retrieval" };

export default async function FindSearch({ params }: { params: Promise<{ id: string }> }) {
  const user = await requireUser();
  const { id } = await params;
  const db = getDb();
  const p = await getProject(db, user.id, id);
  if (!p) notFound();
  const [papers, access, maps] = await Promise.all([listPapers(db, id), toolAccessFor(db, "find", user), mapsForProjects(db, user.id, [id])]);
  return (
    <div>
      <div className="bg-green-deep text-white">
        <div className="mx-auto max-w-5xl px-4 pt-6 pb-5 sm:px-6">
          <Link href="/tools/find" className="text-sm font-bold text-on-green-muted no-underline hover:text-white">‹ Literature Retrieval</Link>
          <h1 className="mt-2 text-[24px] leading-tight font-extrabold sm:text-[28px]">{p.title}</h1>
          {access.kind === "trial" && <p className="mt-1 text-sm text-on-green-muted">Free trial: {timeLeft(access.endsAt)} left</p>}
        </div>
      </div>
      {access.kind === "ended" && (
        <div className="border-b border-amber/40 bg-amber-tint">
          <div className="mx-auto flex max-w-5xl flex-wrap items-center gap-3 px-4 py-3 text-sm text-amber-deep sm:px-6">
            <Icon name="clock" size={16} /> Your free trial has ended. Your papers are safe to download. Upgrade to find more.
            <Link href="/tools/find/upgrade" className="font-bold text-amber-deep underline">Upgrade</Link>
          </div>
        </div>
      )}
      <section className="mx-auto max-w-5xl px-4 py-8 sm:px-6">
        <Workspace initial={p} papers={papers} mapId={maps[0]?.id} />
      </section>
    </div>
  );
}
