/** Admin view of every account: what they are on (trial, paid, none) per tool, and how much they actually use it. */

import { sql } from "drizzle-orm";
import type { DB } from "@/db";

export type ToolState = { kind: "none" } | { kind: "trial"; endsAt: Date } | { kind: "ended"; endedAt: Date } | { kind: "paid"; until: Date };

export type UserActivity = {
  id: string;
  name: string | null;
  email: string;
  country: string | null;
  verified: boolean;
  roles: string[];
  joinedAt: Date;
  lastActiveAt: Date | null;
  paidMinor: number; // total confirmed plan payments, in pesewas
  payments: number;
  stats: { state: ToolState; sessions: number; runs: number };
  qual: { state: ToolState; studies: number; live: number; responses: number };
  lit: { state: ToolState; reviews: number; papers: number };
  aiRequests: number;
};

const DAY = 86_400_000;

function state(trialStartedAt: Date | null, accessUntil: Date | null, trialDays: number, now: Date): ToolState {
  if (accessUntil && accessUntil > now) return { kind: "paid", until: accessUntil };
  if (!trialStartedAt) return accessUntil ? { kind: "ended", endedAt: accessUntil } : { kind: "none" };
  const endsAt = new Date(trialStartedAt.getTime() + trialDays * DAY);
  if (endsAt > now) return { kind: "trial", endsAt };
  const endedAt = accessUntil && accessUntil > endsAt ? accessUntil : endsAt;
  return { kind: "ended", endedAt };
}

const d = (v: unknown) => (v ? new Date(v as string) : null);
const n = (v: unknown) => Number(v ?? 0);

export async function userActivity(db: DB, opts: { statsTrialDays: number; toolTrialDays: number; now?: Date }): Promise<UserActivity[]> {
  const now = opts.now ?? new Date();
  const res = await db.execute(sql`
    select u.id, u.name, u.email, u.country, u.email_verified, u.roles, u.created_at,
      sa.trial_started_at as s_trial, sa.access_until as s_until,
      qa.trial_started_at as q_trial, qa.access_until as q_until,
      la.trial_started_at as l_trial, la.access_until as l_until,
      (select count(*) from stat_sessions x where x.owner_id = u.id) as s_sessions,
      (select count(*) from stat_runs r join stat_sessions x on x.id = r.session_id where x.owner_id = u.id) as s_runs,
      (select count(*) from qual_studies x where x.owner_id = u.id) as q_studies,
      (select count(*) from qual_studies x where x.owner_id = u.id and x.status = 'LIVE') as q_live,
      (select count(*) from qual_responses r join qual_studies x on x.id = r.study_id where x.owner_id = u.id and r.status = 'SUBMITTED' and not r.flagged) as q_responses,
      (select count(*) from lit_reviews x where x.owner_id = u.id) as l_reviews,
      (select count(*) from lit_papers p join lit_reviews x on x.id = p.review_id where x.owner_id = u.id) as l_papers,
      (select count(*) from ai_usage a where a.user_id = u.id and not a.failed) as ai_requests,
      (select coalesce(sum(p.amount_minor), 0) from payment_events p where p.user_id = u.id and p.purpose = 'tool' and p.status = 'success') as paid_minor,
      (select count(*) from payment_events p where p.user_id = u.id and p.purpose = 'tool' and p.status = 'success') as payments,
      greatest(
        (select max(x.updated_at) from stat_sessions x where x.owner_id = u.id),
        (select max(r.created_at) from stat_runs r join stat_sessions x on x.id = r.session_id where x.owner_id = u.id),
        (select max(x.updated_at) from qual_studies x where x.owner_id = u.id),
        (select max(x.updated_at) from lit_reviews x where x.owner_id = u.id),
        (select max(a.created_at) from ai_usage a where a.user_id = u.id),
        (select max(p.created_at) from payment_events p where p.user_id = u.id)
      ) as last_active
    from users u
    left join stat_access sa on sa.user_id = u.id
    left join tool_access qa on qa.user_id = u.id and qa.tool = 'qual'
    left join tool_access la on la.user_id = u.id and la.tool = 'lit'
    order by u.created_at desc
  `);
  const rows = (res as unknown as { rows: Record<string, unknown>[] }).rows ?? (res as unknown as Record<string, unknown>[]);
  return rows.map((r) => ({
    id: String(r.id),
    name: (r.name as string) ?? null,
    email: String(r.email),
    country: (r.country as string) ?? null,
    verified: Boolean(r.email_verified),
    roles: Array.isArray(r.roles) ? (r.roles as string[]) : String(r.roles ?? "").replace(/[{}]/g, "").split(",").filter(Boolean),
    joinedAt: d(r.created_at)!,
    lastActiveAt: d(r.last_active),
    paidMinor: n(r.paid_minor),
    payments: n(r.payments),
    stats: { state: state(d(r.s_trial), d(r.s_until), opts.statsTrialDays, now), sessions: n(r.s_sessions), runs: n(r.s_runs) },
    qual: { state: state(d(r.q_trial), d(r.q_until), opts.toolTrialDays, now), studies: n(r.q_studies), live: n(r.q_live), responses: n(r.q_responses) },
    lit: { state: state(d(r.l_trial), d(r.l_until), opts.toolTrialDays, now), reviews: n(r.l_reviews), papers: n(r.l_papers) },
    aiRequests: n(r.ai_requests),
  }));
}

/** Did they do anything in a tool beyond opening it? */
export const usedTools = (u: UserActivity) => u.stats.runs > 0 || u.qual.studies > 0 || u.lit.reviews > 0 || u.aiRequests > 0;
