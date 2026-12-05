"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { captureStateAction, undoLastPageAction } from "@/app/actions/data";
import { Icon } from "../Icons";
import { preparePages, uploadPage } from "./pages";

type State = { perForm: number; forms: number; waiting: number; nextForm: number; nextPage: number };
type Source = { kind: "owner"; projectId: string } | { kind: "link"; token: string };
type Event = { id: number; text: string; tone: "ok" | "done" | "error" };

/**
 * Photographing forms one page at a time on a phone: "Form 12 · page 2 of 3", snap, it uploads, next.
 * A finished form is read in the background, so nobody waits. Works for the owner and for a helper
 * with a capture link (who never sees any answers).
 */
export function Capture({ source, title }: { source: Source; title: string }) {
  const [state, setState] = useState<State | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [problem, setProblem] = useState<{ blob: Blob; url: string; issues: string[] } | null>(null);
  const [events, setEvents] = useState<Event[]>([]);
  const [error, setError] = useState<string | null>(null);
  const camera = useRef<HTMLInputElement>(null);
  const lastHash = useRef<number[] | null>(null);
  const seq = useRef(0);

  const log = (text: string, tone: Event["tone"]) => setEvents((e) => [{ id: ++seq.current, text, tone }, ...e].slice(0, 8));

  const load = useCallback(async () => {
    try {
      if (source.kind === "owner") setState(await captureStateAction(source.projectId));
      else {
        const res = await fetch(`/api/data/capture/${source.token}`, { cache: "no-store" });
        const j = await res.json();
        if (!res.ok) setError(j.error ?? "This link doesn't work.");
        else setState(j);
      }
    } catch {
      setError("No connection. Check your internet and try again.");
    }
  }, [source]);
  useEffect(() => {
    void load();
  }, [load]);

  async function send(blob: Blob) {
    if (!state) return;
    const form = state.nextForm;
    const page = state.nextPage;
    setBusy(`Saving form ${form}, page ${page}…`);
    setError(null);
    const r =
      source.kind === "owner"
        ? await uploadPage(source.projectId, "sheet", blob)
        : await fetch(`/api/data/capture/${source.token}`, { method: "POST", body: blob, headers: { "content-type": "image/jpeg" } })
            .then(async (res) => ({ ...(await res.json().catch(() => ({}))), ...(res.ok ? {} : { error: "Upload failed." }) }))
            .catch(() => ({ error: "No connection. Check your internet and try again." }));
    setBusy(null);
    if (r.error) {
      setError(r.error);
      return;
    }
    lastHash.current = await hash(blob);
    if (r.formAdded) {
      log(`Form ${form} recorded ✓ (reading in the background)`, "done");
      if (typeof navigator !== "undefined" && "vibrate" in navigator) navigator.vibrate?.(120);
    } else log(`Form ${form} · page ${page} saved`, "ok");
    setState((s) => (s ? (r.formAdded ? { ...s, forms: s.forms + 1, waiting: 0, nextForm: s.nextForm + 1, nextPage: 1 } : { ...s, waiting: s.waiting + 1, nextPage: s.nextPage + 1 }) : s));
  }

  async function onPhoto(files: File[]) {
    setError(null);
    for await (const pg of preparePages(files)) {
      if ("error" in pg) {
        setError(pg.error);
        return;
      }
      const issues = await check(pg.blob, lastHash.current);
      if (issues.length) {
        setProblem({ blob: pg.blob, url: URL.createObjectURL(pg.blob), issues });
        return;
      }
      await send(pg.blob);
    }
  }

  async function undo() {
    if (!state?.waiting) return;
    setBusy("Removing the last photo…");
    const r =
      source.kind === "owner"
        ? await undoLastPageAction(source.projectId)
        : await fetch(`/api/data/capture/${source.token}?undo=1`, { method: "POST" }).then((res) => res.json()).catch(() => ({ error: "No connection." }));
    setBusy(null);
    if (r?.error) setError(r.error);
    else {
      log(`Took back form ${state.nextForm}, page ${state.nextPage - 1}`, "ok");
      lastHash.current = null;
      setState((s) => (s ? { ...s, waiting: s.waiting - 1, nextPage: s.nextPage - 1 } : s));
    }
  }

  if (error && !state) return <p className="rounded-md bg-red-50 p-5 text-red-800">{error}</p>;
  if (!state) return <p className="p-6 text-center text-ink-muted">Loading…</p>;
  return (
    <div className="mx-auto flex w-full max-w-md flex-col gap-4">
      <div className="rounded-lg bg-green-deep p-5 text-white">
        <div className="text-[13px] font-bold text-on-green-muted">{title}</div>
        <div className="mt-1 text-[32px] leading-tight font-extrabold">Form {state.nextForm}</div>
        <div className="mt-1 text-lg">
          Page <b className="text-amber">{state.nextPage}</b> of {state.perForm}
        </div>
        <div className="mt-3 flex gap-1.5" aria-hidden="true">
          {Array.from({ length: state.perForm }, (_, i) => (
            <span key={i} className={`h-2 flex-1 rounded-full ${i < state.waiting ? "bg-amber" : i === state.waiting ? "bg-white" : "bg-white/20"}`} />
          ))}
        </div>
        <div className="mt-3 text-[13px] text-on-green-muted">{state.forms} form{state.forms === 1 ? "" : "s"} recorded so far</div>
      </div>

      {problem ? (
        <div className="card flex flex-col gap-3 p-4">
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img src={problem.url} alt="The photo you took" className="max-h-72 w-full rounded-sm object-contain" />
          {problem.issues.map((i) => (
            <p key={i} className="rounded-sm bg-amber-tint px-3 py-2 text-sm font-bold text-amber-deep">{i}</p>
          ))}
          <div className="grid grid-cols-2 gap-2">
            <button type="button" className="btn-amber" onClick={() => { URL.revokeObjectURL(problem.url); setProblem(null); camera.current?.click(); }}>Retake</button>
            <button type="button" className="btn-outline" onClick={async () => { const b = problem.blob; URL.revokeObjectURL(problem.url); setProblem(null); await send(b); }}>Use anyway</button>
          </div>
        </div>
      ) : (
        <button type="button" disabled={!!busy} onClick={() => camera.current?.click()} className="flex min-h-36 flex-col items-center justify-center gap-2 rounded-lg bg-amber text-ink shadow-lg transition active:scale-[0.98] disabled:opacity-60">
          <Icon name="camera" size={40} />
          <span className="text-xl font-extrabold">{busy ? busy : `Photograph page ${state.nextPage}`}</span>
          {!busy && <span className="text-sm">of form {state.nextForm}</span>}
        </button>
      )}
      <input ref={camera} type="file" accept="image/*" capture="environment" className="hidden" onChange={(e) => { const f = [...(e.target.files ?? [])]; e.target.value = ""; if (f.length) void onPhoto(f); }} />

      {error && <p className="rounded-sm bg-red-50 p-3 text-sm text-red-700">{error}</p>}

      {state.waiting > 0 && !busy && (
        <button type="button" onClick={undo} className="self-start text-sm font-bold text-ink-muted underline">Took the wrong page? Take back the last photo</button>
      )}

      {events.length > 0 && (
        <ul className="flex flex-col gap-1.5">
          {events.map((e) => (
            <li key={e.id} className={`rounded-sm px-3 py-2 text-sm ${e.tone === "done" ? "bg-green-tint font-bold text-green" : e.tone === "error" ? "bg-red-50 text-red-700" : "bg-parchment"}`}>{e.text}</li>
          ))}
        </ul>
      )}

      <details className="rounded-md bg-parchment p-4 text-sm">
        <summary className="cursor-pointer font-bold">Tips for good photos</summary>
        <ul className="mt-2 list-disc space-y-1 pl-5 text-ink-muted">
          <li>Lay the page flat on a dark table, in good light, and hold the phone straight above it.</li>
          <li>Fit the whole page in the frame, with no fingers or shadows over the answers.</li>
          <li>Keep each respondent&apos;s pages together and in order: page 1, page 2, … then the next form.</li>
          <li>If you stop, just come back to this page later: it carries on where you left off.</li>
        </ul>
      </details>
    </div>
  );
}

// ───────── photo checks, done on the phone ─────────

async function pixels(blob: Blob, size: number) {
  const bmp = await createImageBitmap(blob);
  const scale = size / Math.max(bmp.width, bmp.height);
  const w = Math.max(1, Math.round(bmp.width * scale));
  const h = Math.max(1, Math.round(bmp.height * scale));
  const c = document.createElement("canvas");
  c.width = w;
  c.height = h;
  const ctx = c.getContext("2d", { willReadFrequently: true })!;
  ctx.drawImage(bmp, 0, 0, w, h);
  bmp.close();
  const d = ctx.getImageData(0, 0, w, h).data;
  const g = new Float32Array(w * h);
  for (let i = 0; i < w * h; i++) g[i] = 0.299 * d[i * 4] + 0.587 * d[i * 4 + 1] + 0.114 * d[i * 4 + 2];
  return { g, w, h };
}

/** A tiny fingerprint, to notice the same page photographed twice. */
async function hash(blob: Blob) {
  const { g } = await pixels(blob, 16);
  const mean = g.reduce((a, b) => a + b, 0) / g.length;
  return [...g].map((x): number => (x > mean ? 1 : 0));
}

async function check(blob: Blob, last: number[] | null): Promise<string[]> {
  const issues: string[] = [];
  try {
    const { g, w, h } = await pixels(blob, 500);
    const mean = g.reduce((a, b) => a + b, 0) / g.length;
    if (mean < 80) issues.push("The photo is too dark. Move to better light or switch on more lights.");
    // sharpness: how much the brightness changes between neighbouring pixels (text edges)
    let sum = 0;
    let sq = 0;
    let n = 0;
    for (let y = 1; y < h - 1; y++)
      for (let x = 1; x < w - 1; x++) {
        const i = y * w + x;
        const lap = 4 * g[i] - g[i - 1] - g[i + 1] - g[i - w] - g[i + w];
        sum += lap;
        sq += lap * lap;
        n++;
      }
    const variance = sq / n - (sum / n) ** 2;
    if (variance < 30) issues.push("The photo looks blurry. Hold the phone still and tap the screen to focus before taking it.");
    if (last) {
      const now = await hash(blob);
      const same = now.reduce((a, b, i) => a + (b === last[i] ? 1 : 0), 0) / now.length;
      if (same > 0.96) issues.push("This looks like the same page as your last photo. Turn to the next page.");
    }
  } catch {
    /* if the check itself fails, don't stop the person */
  }
  return issues;
}
