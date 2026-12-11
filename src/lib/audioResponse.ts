/** Serves audio with Range support: Safari and iPhones won't play (or seek) audio without it. */
export function audioResponse(req: Request, bytes: Uint8Array, opts: { type?: string; filename?: string; inline?: boolean } = {}) {
  const size = bytes.byteLength;
  const headers: Record<string, string> = {
    "content-type": opts.type ?? "audio/mpeg",
    "accept-ranges": "bytes",
    "cache-control": "private, max-age=3600",
  };
  if (opts.filename) headers["content-disposition"] = `${opts.inline === false ? "attachment" : "inline"}; filename="${opts.filename.replace(/["\\\r\n]/g, "")}"`;
  const m = (req.headers.get("range") ?? "").match(/bytes=(\d*)-(\d*)/);
  if (m && (m[1] || m[2])) {
    let start = m[1] ? Number(m[1]) : Math.max(0, size - Number(m[2]));
    let end = m[1] && m[2] ? Number(m[2]) : size - 1;
    if (start >= size) return new Response(null, { status: 416, headers: { "content-range": `bytes */${size}` } });
    end = Math.min(end, size - 1);
    start = Math.max(0, start);
    return new Response(bytes.slice(start, end + 1) as BodyInit, { status: 206, headers: { ...headers, "content-range": `bytes ${start}-${end}/${size}`, "content-length": String(end - start + 1) } });
  }
  return new Response(bytes as BodyInit, { headers: { ...headers, "content-length": String(size) } });
}
