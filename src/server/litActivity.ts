/**
 * What people do in the Literature Review tool, for the admin: how far each review has got and where people
 * stop. Counts, stages and the categories people chose (purpose, discipline); never the text of their work.
 */

import { and, eq, inArray, sql } from "drizzle-orm";
import type { DB } from "@/db";
import { aiUsage, litAnalyses, litPapers, litReviews, users } from "@/db/schema";
import type { Brief } from "./lit";
import type { WriteState } from "./litAnalysis";

export const LIT_STAGES = ["Set up", "Papers added", "Papers read", "Synthesis", "Outline", "Writing", "Downloaded"] as const;
export type LitStage = (typeof LIT_STAGES)[number];

export async function litActivity(db: DB) {
  const reviews = await db
    .select({
      id: litReviews.id,
      ownerId: litReviews.ownerId,
      name: users.name,
      email: users.email,
      roles: users.roles,
      brief: litReviews.brief,
      status: litReviews.status,
      exports: litReviews.exports,
      lastExportAt: litReviews.lastExportAt,
      createdAt: litReviews.createdAt,
      updatedAt: litReviews.updatedAt,
    })
    .from(litReviews)
    .innerJoin(users, eq(users.id, litReviews.ownerId));
  // admins' own test reviews don't count
  const real = reviews.filter((r) => !r.roles.includes("ADMIN"));
  if (!real.length) return { rows: [], funnel: LIT_STAGES.map((s) => ({ stage: s, n: 0 })), purposes: [], disciplines: [], retrieval: 0, total: 0 };
  const ids = real.map((r) => r.id);
  const papers = await db
    .select({
      reviewId: litPapers.reviewId,
      n: sql<number>`count(*) filter (where ${litPapers.status} = 'ACCEPTED')::int`,
      expert: sql<number>`count(*) filter (where ${litPapers.source} = 'EXPERT')::int`,
      pdfs: sql<number>`count(*) filter (where ${litPapers.fileKey} is not null and ${litPapers.status} = 'ACCEPTED')::int`,
      read: sql<number>`count(*) filter (where ${litPapers.cardStatus} = 'done')::int`,
      failed: sql<number>`count(*) filter (where ${litPapers.cardStatus} = 'failed')::int`,
    })
    .from(litPapers)
    .where(inArray(litPapers.reviewId, ids))
    .groupBy(litPapers.reviewId);
  const states = await db.select({ reviewId: litAnalyses.reviewId, state: litAnalyses.state }).from(litAnalyses).where(inArray(litAnalyses.reviewId, ids));
  const owners = [...new Set(real.map((r) => r.ownerId))];
  const cost = await db
    .select({ userId: aiUsage.userId, micros: sql<number>`sum(${aiUsage.costMicros})::float` })
    .from(aiUsage)
    .where(and(eq(aiUsage.tool, "lit"), inArray(aiUsage.userId, owners)))
    .groupBy(aiUsage.userId);
  const P = new Map(papers.map((p) => [p.reviewId, p]));
  const S = new Map(states.map((s) => [s.reviewId, (s.state ?? {}) as WriteState]));
  const C = new Map(cost.map((c) => [c.userId, c.micros / 1e6]));

  const rows = real
    .map((r) => {
      const p = P.get(r.id) ?? { n: 0, expert: 0, pdfs: 0, read: 0, failed: 0 };
      const st = S.get(r.id) ?? {};
      const written = Object.values(st.sections ?? {}).filter((x) => x?.length).length;
      const outline = st.outline?.length ?? 0;
      const downloads = Object.values((r.exports ?? {}) as Record<string, number>).reduce((a, b) => a + b, 0);
      const stage: LitStage = downloads ? "Downloaded" : written ? "Writing" : outline ? "Outline" : st.synthesis ? "Synthesis" : p.read ? "Papers read" : p.n ? "Papers added" : "Set up";
      const brief = (r.brief ?? {}) as Brief;
      return {
        id: r.id,
        person: r.name || r.email,
        email: r.email,
        purpose: brief.purpose || null,
        discipline: brief.discipline?.trim() || null,
        retrieval: r.status !== "DRAFT" && r.status !== "ANALYSIS" ? r.status : null,
        papers: p.n,
        fromExpert: p.expert,
        pdfs: p.pdfs,
        read: p.read,
        readFailed: p.failed,
        synthesis: !!st.synthesis,
        themes: st.synthesis?.themes?.length ?? 0,
        outline,
        written,
        downloads,
        exports: (r.exports ?? {}) as Record<string, number>,
        stage,
        createdAt: r.createdAt,
        lastActive: [r.updatedAt, r.lastExportAt].filter(Boolean).sort((a, b) => b!.getTime() - a!.getTime())[0]!,
        aiCost: C.get(r.ownerId) ?? 0,
      };
    })
    .sort((a, b) => b.lastActive.getTime() - a.lastActive.getTime());
  const at = (s: LitStage) => LIT_STAGES.indexOf(s);
  const count = (pick: (r: (typeof rows)[number]) => string | null) => {
    const m = new Map<string, number>();
    for (const r of rows) {
      const k = pick(r);
      if (k) m.set(k, (m.get(k) ?? 0) + 1);
    }
    return [...m.entries()].sort((a, b) => b[1] - a[1]);
  };
  return {
    rows,
    total: rows.length,
    funnel: LIT_STAGES.map((s) => ({ stage: s, n: rows.filter((r) => at(r.stage) >= at(s)).length })),
    purposes: count((r) => r.purpose),
    disciplines: count((r) => (r.discipline ? r.discipline.toLowerCase().replace(/^\w/, (c) => c.toUpperCase()) : null)).slice(0, 12),
    retrieval: rows.filter((r) => r.retrieval).length,
  };
}

/** Counts one download of a review by its owner (by format). */
export async function recordLitExport(db: DB, reviewId: string, format: string) {
  const f = format.replace(/[^a-z0-9-]/gi, "").slice(0, 20) || "file";
  await db
    .update(litReviews)
    .set({ exports: sql`jsonb_set(${litReviews.exports}, ${`{${f}}`}::text[], to_jsonb(coalesce((${litReviews.exports} ->> ${f})::int, 0) + 1))`, lastExportAt: new Date() })
    .where(eq(litReviews.id, reviewId));
}
