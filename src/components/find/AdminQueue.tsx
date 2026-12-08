"use client";

import { useActionState, useRef, useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { findEndAccessAction, findGrantAction, markUnavailableAction } from "@/app/actions/find";

/** Upload the PDF for one requested paper, or say it can't be had. */
export function FulfilRow({ paperId, title, doi }: { paperId: string; title: string; doi: string | null }) {
  const router = useRouter();
  const file = useRef<HTMLInputElement>(null);
  const [busy, start] = useTransition();
  const [msg, setMsg] = useState<string | null>(null);
  const [note, setNote] = useState("");
  const [why, setWhy] = useState(false);
  const q = encodeURIComponent(doi ?? title);
  const upload = (f: File) =>
    start(async () => {
      setMsg(null);
      const res = await fetch(`/api/admin/find/${paperId}`, { method: "POST", body: f, headers: { "content-type": "application/pdf" } });
      const j = (await res.json().catch(() => ({}))) as { error?: string };
      if (!res.ok) return setMsg(j.error ?? "The upload failed.");
      setMsg("Uploaded and read. The client has been told.");
      router.refresh();
    });
  return (
    <div className="mt-2 flex flex-col gap-2">
      <div className="flex flex-wrap items-center gap-2 text-sm">
        <input ref={file} type="file" accept="application/pdf" className="hidden" onChange={(e) => e.target.files?.[0] && upload(e.target.files[0])} />
        <button onClick={() => file.current?.click()} disabled={busy} className="btn-primary min-h-9 px-3 text-sm">{busy ? "Uploading and reading…" : "Upload the PDF"}</button>
        <a href={`https://scholar.google.com/scholar?q=${q}`} target="_blank" rel="noreferrer" className="font-bold text-green">Google Scholar</a>
        {doi && <a href={`https://doi.org/${doi}`} target="_blank" rel="noreferrer" className="font-bold text-green">Publisher page</a>}
        <a href={`https://www.researchgate.net/search/publication?q=${encodeURIComponent(title)}`} target="_blank" rel="noreferrer" className="font-bold text-green">ResearchGate</a>
        <button onClick={() => setWhy((v) => !v)} className="text-ink-muted underline">Can&apos;t get it</button>
      </div>
      {why && (
        <div className="flex flex-wrap gap-2">
          <input value={note} onChange={(e) => setNote(e.target.value)} className="field min-w-[240px] flex-1 py-1.5 text-sm" placeholder="Reason for the client (optional), e.g. not available in any library we use" />
          <button
            disabled={busy}
            onClick={() =>
              start(async () => {
                const r = await markUnavailableAction(paperId, note);
                setMsg(r?.error ?? "Marked unavailable. The client has been told.");
                router.refresh();
              })
            }
            className="btn-outline min-h-9 px-3 text-sm"
          >
            Mark unavailable
          </button>
        </div>
      )}
      {msg && <p className="text-sm text-green">{msg}</p>}
    </div>
  );
}

export function FindGrantForm() {
  const [state, action, pending] = useActionState(findGrantAction, undefined);
  return (
    <form action={action} className="card grid gap-3 sm:grid-cols-[2fr_1fr_2fr_auto] sm:items-end">
      <div>
        <label className="label" htmlFor="fg-email">Email</label>
        <input id="fg-email" name="email" type="email" required className="field" placeholder="client@example.com" />
      </div>
      <div>
        <label className="label" htmlFor="fg-days">Days</label>
        <input id="fg-days" name="days" type="number" min={1} max={3650} required defaultValue={30} className="field" />
      </div>
      <div>
        <label className="label" htmlFor="fg-note">Note (optional)</label>
        <input id="fg-note" name="note" className="field" placeholder="Paid by MoMo, ref 1234" />
      </div>
      <button className="btn-primary" disabled={pending}>{pending ? "Saving…" : "Give access"}</button>
      {state?.error && <p className="text-sm text-red-700 sm:col-span-4">{state.error}</p>}
      {state?.ok && <p className="text-sm font-bold text-green sm:col-span-4">{state.ok}</p>}
    </form>
  );
}

export function FindEndAccessButton({ userId }: { userId: string }) {
  return (
    <form action={() => findEndAccessAction(userId)} onSubmit={(e) => { if (!confirm("End this person's access now?")) e.preventDefault(); }}>
      <button className="text-xs font-bold text-red-700 hover:underline">End access</button>
    </form>
  );
}
