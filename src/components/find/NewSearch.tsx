"use client";

import { useActionState, useState } from "react";
import { createSearchAction, findUpgradeAction } from "@/app/actions/find";
import { Icon } from "../Icons";

export function NewSearch() {
  const [state, action, pending] = useActionState(createSearchAction, undefined);
  const [n, setN] = useState(20);
  return (
    <form action={action} className="card flex flex-col gap-4 p-6">
      <div>
        <label className="label" htmlFor="question">Your research question</label>
        <textarea id="question" name="question" required minLength={15} maxLength={1500} rows={3} className="field" placeholder="How does climate variability affect the migration decisions of smallholder farmers in northern Ghana?" />
      </div>
      <div>
        <label className="label" htmlFor="target">How many relevant papers do you need?</label>
        <div className="flex items-center gap-3">
          <input id="target" name="target" type="range" min={1} max={50} value={n} onChange={(e) => setN(Number(e.target.value))} className="flex-1 accent-green" />
          <input aria-label="Number of papers" type="number" min={1} max={50} value={n} onChange={(e) => setN(Math.max(1, Math.min(50, Number(e.target.value) || 1)))} className="field w-20 py-2 text-center" />
        </div>
        <p className="mt-1 text-[13px] text-ink-muted">Up to 50. The search stops once it has this many papers that meet your criteria.</p>
      </div>
      {state?.error && <p className="text-sm text-red-700">{state.error}</p>}
      <button className="btn-amber self-start" disabled={pending}>{pending ? "Planning the search…" : "Plan my search"}</button>
      <p className="flex items-start gap-2 text-[13px] text-ink-muted"><Icon name="lock" size={15} className="mt-0.5 flex-none" /> Next you check the search terms and criteria before anything runs.</p>
    </form>
  );
}

export function FindUpgradeButton({ requested }: { requested: boolean }) {
  const [state, action, pending] = useActionState(async () => findUpgradeAction(), undefined);
  if (requested || state?.ok)
    return (
      <div className="flex items-start gap-3 rounded-sm bg-green-tint p-4 text-green">
        <Icon name="check" size={20} className="mt-0.5 flex-none" />
        <p className="text-[15px]"><b>Request sent.</b> We&apos;ll get back to you by email, usually within a day.</p>
      </div>
    );
  return (
    <form action={action}>
      <button disabled={pending} className="btn-amber w-full sm:w-auto">{pending ? "Sending…" : "Request upgrade"}</button>
    </form>
  );
}
