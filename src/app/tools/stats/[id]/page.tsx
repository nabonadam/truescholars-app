import { notFound } from "next/navigation";
import { getDb } from "@/db";
import { requireUser } from "@/server/guards";
import { getSession, listRuns } from "@/server/stats";
import { listDocs, planFor } from "@/server/statsIntake";
import { accessFor, canRun, timeLeft } from "@/server/statsAccess";
import { Workspace } from "@/components/stats/Workspace";
import { Intake } from "@/components/stats/Intake";

export const metadata = { title: "Statistics Assistant" };

export default async function StatsSession({ params }: { params: Promise<{ id: string }> }) {
  const user = await requireUser();
  const { id } = await params;
  const db = getDb();
  const session = await getSession(db, user.id, id);
  if (!session) notFound();
  const access = await accessFor(db, user);

  // New uploads first say what the data is for, how it was collected and what they want to know.
  if (session.intake?.status === "open") {
    const [docs, plan] = await Promise.all([listDocs(db, id), planFor(db, id, session.intake.planRunId)]);
    return (
      <Intake
        session={{ id: session.id, title: session.title, fileName: session.fileName, nObs: session.nObs, nVars: session.nVars }}
        variables={session.variables.map((v) => ({ name: v.name, label: v.label }))}
        intake={session.intake}
        docs={docs}
        plan={plan ? { id: plan.id, status: plan.status, commands: plan.commands, explanation: plan.explanation, mode: plan.mode } : null}
        aiEnabled={!!process.env.ANTHROPIC_API_KEY}
        canRun={canRun(access)}
      />
    );
  }

  const runs = await listRuns(db, id);
  return (
    <Workspace
      session={{ id: session.id, title: session.title, fileName: session.fileName, nObs: session.nObs, nVars: session.nVars, history: session.history, variables: session.variables }}
      runs={runs.map((r) => ({ id: r.id, input: r.input, mode: r.mode, commands: r.commands, status: r.status, explanation: r.explanation, results: r.results, interpretation: r.interpretation, createdAt: r.createdAt.toISOString() }))}
      aiEnabled={!!process.env.ANTHROPIC_API_KEY}
      access={{
        canRun: canRun(access),
        label: access.kind === "trial" ? `Trial: ${timeLeft(access.endsAt)} left` : access.kind === "ended" ? "Trial ended" : null,
        urgent: access.kind === "trial" && access.endsAt.getTime() - Date.now() < 12 * 3_600_000,
      }}
    />
  );
}
