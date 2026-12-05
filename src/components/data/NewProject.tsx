"use client";

import { useActionState } from "react";
import { createProjectAction, dataUpgradeAction } from "@/app/actions/data";
import { Icon } from "../Icons";

export function NewProject() {
  const [state, action, pending] = useActionState(createProjectAction, undefined);
  return (
    <form action={action} className="card flex flex-col gap-4 p-6">
      <div>
        <label className="label" htmlFor="title">Project name</label>
        <input id="title" name="title" required minLength={3} maxLength={120} className="field" placeholder="Household survey, Tamale 2026" />
      </div>
      {state?.error && <p className="text-sm text-red-700">{state.error}</p>}
      <button className="btn-amber self-start" disabled={pending}>{pending ? "Creating…" : "Create the project"}</button>
      <p className="flex items-start gap-2 text-[13px] text-ink-muted"><Icon name="lock" size={15} className="mt-0.5 flex-none" /> Your forms are private to you. Next you add photos of the blank questionnaire.</p>
    </form>
  );
}

export function DataUpgradeButton({ requested }: { requested: boolean }) {
  const [state, action, pending] = useActionState(async () => dataUpgradeAction(), undefined);
  if (requested || state?.ok) {
    return (
      <div className="flex items-start gap-3 rounded-sm bg-green-tint p-4 text-green">
        <Icon name="check" size={20} className="mt-0.5 flex-none" />
        <p className="text-[15px]"><b>Request sent.</b> We&apos;ll get back to you by email, usually within a day.</p>
      </div>
    );
  }
  return (
    <form action={action}>
      <button disabled={pending} className="btn-amber w-full sm:w-auto">{pending ? "Sending…" : "Request upgrade"}</button>
    </form>
  );
}
