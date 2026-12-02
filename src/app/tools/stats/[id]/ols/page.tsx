import { inArray } from "drizzle-orm";
import { notFound } from "next/navigation";
import { getDb } from "@/db";
import { statRuns } from "@/db/schema";
import { requireUser } from "@/server/guards";
import { getOls } from "@/server/olsAnalyst";
import { accessFor, canRun } from "@/server/statsAccess";
import type { CommandResult } from "@/server/stats";
import { OlsAnalyst } from "@/components/stats/OlsAnalyst";

export const metadata = { title: "OLS analyst · Statistics Assistant" };

export default async function OlsPage({ params }: { params: Promise<{ id: string }> }) {
  const user = await requireUser();
  const { id } = await params;
  const db = getDb();
  const { session, state } = await getOls(db, user.id, id).catch(() => ({ session: null, state: null }));
  if (!session) notFound();
  const access = await accessFor(db, user);
  // each stage's run: its Stata output and graphs, shown under the stage
  const ids = Object.values(state?.results ?? {}).map((r) => r!.runId);
  const runs = ids.length ? await db.select({ id: statRuns.id, results: statRuns.results }).from(statRuns).where(inArray(statRuns.id, ids)) : [];
  const outputs = Object.fromEntries(runs.map((r) => [r.id, ((r.results as CommandResult[] | null) ?? []).map((x) => ({ command: x.command, ok: x.ok, error: x.error, log: x.log, images: x.images }))]));
  return (
    <OlsAnalyst
      session={{ id: session.id, title: session.title, fileName: session.fileName, nObs: session.nObs, nVars: session.nVars }}
      variables={session.variables.map((v) => ({ name: v.name, label: v.label ?? "" }))}
      state={state}
      outputs={outputs}
      canRun={canRun(access)}
    />
  );
}
