"use client";

import { useActionState, useState } from "react";
import { deleteAccountAction } from "@/app/actions/account";

export function DeleteAccountForm() {
  const [state, action, pending] = useActionState(deleteAccountAction, undefined);
  const [open, setOpen] = useState(false);
  if (!open)
    return (
      <button type="button" onClick={() => setOpen(true)} className="self-start rounded-sm border border-red-300 px-4 py-2 text-sm font-bold text-red-700 hover:bg-red-50">
        Delete my account
      </button>
    );
  return (
    <form action={action} className="flex flex-col gap-3 rounded-sm border border-red-300 bg-red-50 p-4">
      <p className="text-sm text-red-900">
        This permanently deletes your account, your profile and everything you made with the tools: analyses, literature reviews, searches, questionnaires and articles. It can&apos;t be undone. Records of past marketplace orders are kept without your name, because the other person needs them.
      </p>
      <label className="label text-red-900" htmlFor="confirm-delete">Type DELETE to confirm</label>
      <input id="confirm-delete" name="confirm" autoComplete="off" className="field max-w-xs" />
      {state?.error && <p className="text-sm text-red-700">{state.error}</p>}
      <div className="flex flex-wrap gap-3">
        <button disabled={pending} className="rounded-sm bg-red-700 px-4 py-2 text-sm font-bold text-white hover:bg-red-800 disabled:opacity-60">{pending ? "Deleting…" : "Delete my account permanently"}</button>
        <button type="button" onClick={() => setOpen(false)} className="text-sm text-ink-muted">Cancel</button>
      </div>
    </form>
  );
}
