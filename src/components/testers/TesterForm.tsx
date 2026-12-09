"use client";

import { useActionState } from "react";
import { testerSignUpAction } from "@/app/actions/testers";
import { Icon } from "../Icons";

export function TesterForm({ levels, stages }: { levels: readonly string[]; stages: readonly string[] }) {
  const [state, action, pending] = useActionState(testerSignUpAction, undefined);
  if (state?.done)
    return (
      <div className="card flex flex-col items-start gap-3 border-green bg-green-tint p-6 text-green">
        <Icon name="check" size={28} />
        <h2 className="text-2xl font-extrabold">{state.again ? "We've updated your details" : "You're on the list"}</h2>
        <p className="text-[15.5px] text-ink">Thank you. We&apos;ll email you within a day or two. If you&apos;re picked, you&apos;ll get a link to start your free week. No card needed.</p>
      </div>
    );
  return (
    <form action={action} className="card flex flex-col gap-4 p-6">
      <input type="text" name="website" tabIndex={-1} autoComplete="off" aria-hidden="true" className="hidden" />
      <input type="hidden" name="tool" value="lit" />
      <div className="grid gap-4 sm:grid-cols-2">
        <div>
          <label className="label" htmlFor="name">Full name</label>
          <input id="name" name="name" required minLength={2} maxLength={120} autoComplete="name" className="field" />
        </div>
        <div>
          <label className="label" htmlFor="email">Email</label>
          <input id="email" name="email" type="email" required maxLength={200} autoComplete="email" className="field" />
        </div>
        <div>
          <label className="label" htmlFor="phone">WhatsApp number <span className="font-normal text-ink-muted">(optional)</span></label>
          <input id="phone" name="phone" type="tel" maxLength={40} autoComplete="tel" className="field" placeholder="+233 …" />
        </div>
        <div>
          <label className="label" htmlFor="institution">University or institution</label>
          <input id="institution" name="institution" maxLength={200} className="field" />
        </div>
        <div>
          <label className="label" htmlFor="level">Your level</label>
          <select id="level" name="level" required defaultValue="" className="field">
            <option value="" disabled>Choose one</option>
            {levels.map((l) => <option key={l}>{l}</option>)}
          </select>
        </div>
        <div>
          <label className="label" htmlFor="stage">Where are you in your review?</label>
          <select id="stage" name="stage" required defaultValue="" className="field">
            <option value="" disabled>Choose one</option>
            {stages.map((l) => <option key={l}>{l}</option>)}
          </select>
        </div>
      </div>
      <div>
        <label className="label" htmlFor="topic">Your research topic</label>
        <textarea id="topic" name="topic" required minLength={10} maxLength={1000} rows={3} className="field" placeholder="e.g. Climate change and rural livelihoods in northern Ghana" />
      </div>
      <div>
        <label className="label" htmlFor="heardFrom">How did you hear about us? <span className="font-normal text-ink-muted">(optional)</span></label>
        <input id="heardFrom" name="heardFrom" maxLength={200} className="field" placeholder="WhatsApp group, a friend, LinkedIn…" />
      </div>
      {state?.error && <p className="text-sm text-red-700">{state.error}</p>}
      <button className="btn-amber self-start" disabled={pending}>{pending ? "Sending…" : "Sign me up"}</button>
      <p className="flex items-start gap-2 text-[13px] text-ink-muted"><Icon name="lock" size={15} className="mt-0.5 flex-none" /> We use your details only to run the test and contact you about it.</p>
    </form>
  );
}
