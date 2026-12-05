"use client";

/**
 * Turns what people upload (phone photos, scans, PDFs) into page images the reader can use: upright,
 * at most 2200 px on the long side, JPEG. Done in the browser so uploads stay small and fast.
 */

const MAX_SIDE = 2200;

export type PreparedPage = { blob: Blob; label: string } | { error: string; label: string };

function toJpeg(canvas: HTMLCanvasElement): Promise<Blob> {
  return new Promise((ok, fail) => canvas.toBlob((b) => (b ? ok(b) : fail(new Error("Couldn't prepare the page"))), "image/jpeg", 0.86));
}

async function fromImage(file: File): Promise<Blob> {
  let bmp: ImageBitmap;
  try {
    bmp = await createImageBitmap(file, { imageOrientation: "from-image" });
  } catch {
    throw new Error(/hei[cf]$/i.test(file.name) ? "iPhone HEIC photos can't be read here. Share them as JPG (or set Camera › Formats › Most Compatible) and try again." : "This image couldn't be opened.");
  }
  const scale = Math.min(1, MAX_SIDE / Math.max(bmp.width, bmp.height));
  const canvas = document.createElement("canvas");
  canvas.width = Math.round(bmp.width * scale);
  canvas.height = Math.round(bmp.height * scale);
  const ctx = canvas.getContext("2d")!;
  ctx.fillStyle = "#fff";
  ctx.fillRect(0, 0, canvas.width, canvas.height);
  ctx.drawImage(bmp, 0, 0, canvas.width, canvas.height);
  bmp.close();
  return toJpeg(canvas);
}

async function* fromPdf(file: File): AsyncGenerator<PreparedPage> {
  const { getDocumentProxy } = await import("unpdf");
  const pdf = await getDocumentProxy(new Uint8Array(await file.arrayBuffer()));
  for (let i = 1; i <= pdf.numPages; i++) {
    const label = `${file.name} · page ${i}`;
    try {
      const page = await pdf.getPage(i);
      const base = page.getViewport({ scale: 1 });
      const viewport = page.getViewport({ scale: Math.min(3, MAX_SIDE / Math.max(base.width, base.height)) });
      const canvas = document.createElement("canvas");
      canvas.width = Math.round(viewport.width);
      canvas.height = Math.round(viewport.height);
      const ctx = canvas.getContext("2d")!;
      ctx.fillStyle = "#fff";
      ctx.fillRect(0, 0, canvas.width, canvas.height);
      await page.render({ canvasContext: ctx, viewport, canvas } as Parameters<typeof page.render>[0]).promise;
      yield { blob: await toJpeg(canvas), label };
    } catch {
      yield { error: "This page couldn't be turned into an image.", label };
    }
  }
}

/** Every page of every file, in order. */
export async function* preparePages(files: File[]): AsyncGenerator<PreparedPage> {
  for (const f of files) {
    if (f.type === "application/pdf" || /\.pdf$/i.test(f.name)) {
      try {
        yield* fromPdf(f);
      } catch {
        yield { error: "This PDF couldn't be opened.", label: f.name };
      }
    } else {
      try {
        yield { blob: await fromImage(f), label: f.name };
      } catch (err) {
        yield { error: err instanceof Error ? err.message : "This file couldn't be opened.", label: f.name };
      }
    }
  }
}

/** Sends one page to the server. */
export async function uploadPage(projectId: string, kind: "form" | "sheet", blob: Blob): Promise<{ error?: string; formAdded?: boolean; waiting?: number; perForm?: number; n?: number; pages?: number }> {
  try {
    const res = await fetch(`/api/data/${projectId}/pages?kind=${kind}`, { method: "POST", body: blob, headers: { "content-type": "image/jpeg" } });
    const j = await res.json().catch(() => ({ error: "Upload failed." }));
    return res.ok ? j : { error: j.error ?? "Upload failed." };
  } catch {
    return { error: "No connection. Check your internet and try again." };
  }
}

/** Natural order: "page 2" before "page 10", as phones and scanners name files. */
export const byName = (a: File, b: File) => a.name.localeCompare(b.name, undefined, { numeric: true, sensitivity: "base" });

export const imageUrl = (projectId: string, key: string) => `/api/data/${projectId}/image?key=${encodeURIComponent(key)}`;
