"use client";

import { useCallback, useEffect, useMemo, useRef, useState, useTransition } from "react";
import {
  audioAction,
  deleteListenAction,
  deleteNoteAction,
  feedAction,
  fullAction,
  listenStatusAction,
  noteAction,
  positionAction,
  pronAction,
  rebuildAction,
  renameAction,
  retryAction,
  settingsAction,
  summaryAction,
} from "@/app/actions/listen";
import type { CiteMode, Doc, Kind, Voice } from "@/server/listen";
import { Icon } from "../Icons";

type Chunk = { id: string; n: number; section: number; kind: string; text: string; page: number | null; track: string };
type Note = { id: string; track: string; n: number; quote: string | null; text: string };
type Audio = { id: string; ms: number; marks: { c: number; t: number }[] };
type Track = "paper" | "summary";

const SPEEDS = [0.75, 0.9, 1, 1.1, 1.25, 1.5, 1.75, 2, 2.25, 2.5];
const OPTIONAL: { kind: Kind; label: string; hint: string }[] = [
  { kind: "front", label: "Opening", hint: "Title, authors, journal and keywords" },
  { kind: "abstract", label: "Abstract", hint: "The summary at the top" },
  { kind: "table", label: "Tables", hint: "Described in a few sentences, never cell by cell" },
  { kind: "figure", label: "Figures", hint: "Caption and what the figure shows" },
  { kind: "equation", label: "Equations", hint: "Said in words" },
  { kind: "footnote", label: "Footnotes", hint: "Read after the paragraph they belong to" },
  { kind: "backmatter", label: "Statements", hint: "Acknowledgements, funding, ethics, data availability" },
  { kind: "references", label: "Reference list", hint: "Read as written" },
];
const DEFAULT_SKIP: Kind[] = ["references"];
const CITES: { mode: CiteMode; label: string; example: string }[] = [
  { mode: "natural", label: "Natural", example: "…is constrained, as Mensah and Owusu found in 2019." },
  { mode: "full", label: "As written", example: "…is constrained (Mensah and Owusu, 2019)." },
  { mode: "short", label: "Names only", example: "…is constrained (Mensah and Owusu)." },
  { mode: "off", label: "Off", example: "…is constrained." },
];

/** Citations stay visible on screen in every mode, quietly. */
function Cited({ text }: { text: string }) {
  const out: React.ReactNode[] = [];
  let last = 0;
  for (const m of text.matchAll(/\s?⟦([cyn]):([^⟧|]{0,600})(?:\|[^⟧]{0,400})?⟧/g)) {
    out.push(text.slice(last, m.index));
    const body = m[2].trim();
    out.push(
      <span key={m.index} className="font-sans text-[0.8em] text-ink-muted">
        {m[1] === "n" ? ` [${body}]` : ` (${body})`}
      </span>,
    );
    last = (m.index ?? 0) + m[0].length;
  }
  out.push(text.slice(last));
  return <>{out}</>;
}
const plain = (t: string) => t.replace(/\s?⟦[cyn]:[^⟧]{0,1000}⟧/g, "");

const fmt = (ms: number) => {
  const s = Math.max(0, Math.round(ms / 1000));
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  return h ? `${h} h ${m} min` : `${Math.max(1, m)} min`;
};
const clock = (ms: number) => {
  const s = Math.max(0, Math.floor(ms / 1000));
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}`;
};
// spoken English runs about 900 characters a minute at normal speed
const estMs = (chars: number) => (chars / 900) * 60_000;

function sentencesOf(text: string, marks: { c: number }[]) {
  const starts = marks.length ? marks.map((m) => m.c) : [0];
  return starts.map((s, i) => text.slice(s, starts[i + 1] ?? text.length));
}

export function Player({ initial, voices }: { initial: { doc: Doc; paper: Chunk[]; summary: Chunk[]; notes: Note[] }; voices: Voice[] }) {
  const [doc, setDoc] = useState(initial.doc);
  const [paper, setPaper] = useState(initial.paper);
  const [summary, setSummary] = useState(initial.summary);
  const [notes, setNotes] = useState(initial.notes);
  const [track, setTrack] = useState<Track>(initial.doc.position.track === "summary" && initial.summary.length ? "summary" : "paper");
  const [n, setN] = useState<number>(initial.doc.position.n ?? 0);
  const [playing, setPlaying] = useState(false);
  const [loading, setLoading] = useState(false);
  const [audio, setAudio] = useState<Audio | null>(null);
  const [now, setNow] = useState(0);
  const [error, setError] = useState<string | null>(null);
  const [speed, setSpeed] = useState(initial.doc.settings.speed ?? 1);
  const [voice, setVoice] = useState(initial.doc.settings.voice && voices.some((v) => v.id === initial.doc.settings.voice) ? initial.doc.settings.voice : voices[0]?.id ?? "");
  const [skip, setSkip] = useState<Kind[]>(initial.doc.settings.skip ?? DEFAULT_SKIP);
  const [cite, setCite] = useState<CiteMode>(initial.doc.settings.cite ?? "natural");
  const [follow, setFollow] = useState(true);
  const [panel, setPanel] = useState<"sections" | "settings" | "notes" | "audio">("sections");
  const [sleepAt, setSleepAt] = useState<number | null>(null);
  const [sleepEnd, setSleepEnd] = useState<"section" | null>(null);
  // two players: one speaking, the other already holding the next paragraph, so the switch is
  // instant and needs no network (which a locked phone may not allow)
  const els = useRef<(HTMLAudioElement | null)[]>([null, null]);
  const el = useRef<HTMLAudioElement | null>(null);
  const queued = useRef<{ n: number; audio: Audio; idx: number; key: string } | null>(null);
  const resumeAt = useRef<number>(initial.doc.position.at ?? 0);
  const want = useRef<{ track: Track; n: number } | null>(null);
  const lastSave = useRef(0);

  const chunks = track === "paper" ? paper : summary;
  const playable = useCallback((c: Chunk) => track === "summary" || !skip.includes(c.kind as Kind), [track, skip]);
  const current = chunks.find((c) => c.n === n) ?? null;
  const processing = doc.status === "processing";

  // ───── keep in step with the server while anything is being made ─────
  const refresh = useCallback(async () => {
    const s = await listenStatusAction(doc.id);
    if (!s) return;
    setDoc(s.doc);
    setPaper(s.paper as Chunk[]);
    setSummary(s.summary as Chunk[]);
    setNotes(s.notes as Note[]);
  }, [doc.id]);
  const busy = processing || doc.summary === "making" || Object.values(doc.full).some((f) => f.status === "making");
  useEffect(() => {
    if (!busy) return;
    const t = setInterval(refresh, 5000);
    return () => clearInterval(t);
  }, [busy, refresh]);

  // ───── playing ─────
  const nextPlayable = useCallback((from: number, dir: 1 | -1 = 1) => {
    const list = dir === 1 ? chunks.filter((c) => c.n >= from) : [...chunks].reverse().filter((c) => c.n <= from);
    return list.find(playable) ?? null;
  }, [chunks, playable]);

  const playKey = `${track}|${voice}|${cite}|${skip.join(",")}`;
  const prefetch = useCallback(
    async (from: number) => {
      const ahead = chunks.filter((c) => c.n > from && playable(c)).slice(0, 2);
      if (ahead[1]) void audioAction(doc.id, track, ahead[1].n, voice); // made on the server, ready later
      const next = ahead[0];
      if (!next) return;
      const r = await audioAction(doc.id, track, next.n, voice);
      if ("error" in r && r.error) return;
      const a = (r as { audio: Audio }).audio;
      const idx = els.current[0] === el.current ? 1 : 0;
      const other = els.current[idx];
      if (!other) return;
      other.src = `/api/listen/${doc.id}/audio/${a.id}`;
      other.preload = "auto";
      other.load();
      queued.current = { n: next.n, audio: a, idx, key: playKey };
    },
    [chunks, playable, doc.id, track, voice, playKey],
  );

  const load = useCallback(
    async (target: number, autoplay: boolean, startMs = 0) => {
      const c = nextPlayable(target);
      if (!c) {
        if (processing) {
          // the next part is still being written: wait for it
          want.current = { track, n: target };
          setLoading(true);
          return;
        }
        setPlaying(false);
        setLoading(false);
        return;
      }
      want.current = null;
      queued.current = null;
      setN(c.n);
      setLoading(true);
      setError(null);
      const r = await audioAction(doc.id, track, c.n, voice);
      if ("error" in r && r.error) {
        setError(r.error);
        setLoading(false);
        setPlaying(false);
        return;
      }
      const a = (r as { audio: Audio }).audio;
      setAudio(a);
      const audioEl = el.current!;
      audioEl.src = `/api/listen/${doc.id}/audio/${a.id}`;
      audioEl.playbackRate = speed;
      audioEl.preservesPitch = true;
      if (startMs) audioEl.currentTime = startMs / 1000;
      setLoading(false);
      if (autoplay) {
        try {
          await audioEl.play();
          setPlaying(true);
        } catch {
          setPlaying(false);
        }
      }
      void prefetch(c.n);
    },
    [nextPlayable, processing, doc.id, track, voice, speed, prefetch],
  );

  // a part that was being waited for has arrived
  useEffect(() => {
    if (want.current && want.current.track === track && nextPlayable(want.current.n)) void load(want.current.n, true);
  }, [paper, summary, track, nextPlayable, load]);

  const play = () => {
    const a = el.current!;
    if (!audio || !a.src) return void load(n, true, resumeAt.current);
    void a.play().then(() => setPlaying(true)).catch(() => undefined);
  };
  const pause = () => {
    el.current?.pause();
    setPlaying(false);
    void positionAction(doc.id, { track, n, at: Math.round((el.current?.currentTime ?? 0) * 1000) });
  };
  const jump = (to: number) => void load(to, true);
  const step = (dir: 1 | -1) => {
    const c = dir === 1 ? nextPlayable(n + 1) : nextPlayable(n - 1, -1);
    if (c) void load(c.n, playing || true);
  };
  const seek = (secs: number) => {
    const a = el.current;
    if (!a || !audio) return;
    const t = a.currentTime + secs;
    if (t < 0) {
      const prev = nextPlayable(n - 1, -1);
      if (prev) return void load(prev.n, true);
      a.currentTime = 0;
    } else if (t > a.duration) step(1);
    else a.currentTime = t;
  };

  const onEnded = (e: React.SyntheticEvent<HTMLAudioElement>) => {
    if (e.currentTarget !== el.current) return;
    // a sleep timer set to the end of this section
    if (sleepEnd === "section" && track === "paper") {
      const nextC = nextPlayable(n + 1);
      if (!nextC || nextC.section !== current?.section) {
        setPlaying(false);
        setSleepEnd(null);
        return;
      }
    }
    const nextC = nextPlayable(n + 1);
    const q = queued.current;
    if (nextC && q && q.n === nextC.n && q.key === playKey && els.current[q.idx]) {
      // switch players straight away, inside this event, so a locked phone keeps playing
      const next = els.current[q.idx]!;
      el.current = next;
      next.playbackRate = speed;
      next.preservesPitch = true;
      void next.play().catch(() => void load(q.n, true));
      queued.current = null;
      setN(q.n);
      setAudio(q.audio);
      setNow(0);
      void prefetch(q.n);
    } else if (nextC) void load(nextC.n, true);
    else if (processing) void load(n + 1, true);
    else {
      setPlaying(false);
      void positionAction(doc.id, { track, n, at: 0 });
    }
  };

  const onTime = (e: React.SyntheticEvent<HTMLAudioElement>) => {
    const a = el.current;
    if (!a || e.currentTarget !== a) return;
    setNow(a.currentTime * 1000);
    if (sleepAt && Date.now() >= sleepAt) {
      pause();
      setSleepAt(null);
    }
    if (Date.now() - lastSave.current > 10_000) {
      lastSave.current = Date.now();
      void positionAction(doc.id, { track, n, at: Math.round(a.currentTime * 1000) });
    }
  };

  // speed and voice changes
  useEffect(() => {
    if (el.current) el.current.playbackRate = speed;
  }, [speed]);
  const changeVoice = (v: string) => {
    setVoice(v);
    void settingsAction(doc.id, { voice: v });
    setAudio(null);
    if (el.current) el.current.removeAttribute("src");
    if (playing) setTimeout(() => void load(n, true), 0);
  };
  const changeCite = async (m: CiteMode) => {
    setCite(m);
    await settingsAction(doc.id, { cite: m });
    setAudio(null);
    if (el.current) el.current.removeAttribute("src");
    if (playing) void load(n, true);
  };
  const changeSpeed = (s: number) => {
    setSpeed(s);
    void settingsAction(doc.id, { speed: s });
  };
  const toggleSkip = (k: Kind) => {
    const next = skip.includes(k) ? skip.filter((x) => x !== k) : [...skip, k];
    setSkip(next);
    void settingsAction(doc.id, { skip: next });
  };
  const switchTrack = (t: Track) => {
    el.current?.pause();
    setPlaying(false);
    setAudio(null);
    if (el.current) el.current.removeAttribute("src");
    setTrack(t);
    setN(0);
    resumeAt.current = 0;
  };

  // ───── lock screen, headphones and keyboard ─────
  useEffect(() => {
    if (!("mediaSession" in navigator)) return;
    navigator.mediaSession.metadata = new MediaMetadata({ title: doc.title, artist: doc.authors ?? "The True Scholars", album: track === "summary" ? "Key findings" : doc.sections[current?.section ?? 0]?.title ?? "Article" });
    const h: [MediaSessionAction, MediaSessionActionHandler][] = [
      ["play", () => play()],
      ["pause", () => pause()],
      ["seekbackward", () => seek(-15)],
      ["seekforward", () => seek(15)],
      ["previoustrack", () => step(-1)],
      ["nexttrack", () => step(1)],
    ];
    for (const [a, fn] of h) {
      try {
        navigator.mediaSession.setActionHandler(a, fn);
      } catch {
        /* not supported here */
      }
    }
  });
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const t = e.target as HTMLElement;
      if (t.closest("input, textarea, select, [contenteditable]")) return;
      if (e.key === " ") {
        e.preventDefault();
        if (playing) pause();
        else play();
      } else if (e.key === "ArrowLeft") seek(-15);
      else if (e.key === "ArrowRight") seek(15);
      else if (e.key === "ArrowUp") {
        e.preventDefault();
        step(-1);
      } else if (e.key === "ArrowDown") {
        e.preventDefault();
        step(1);
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  });

  // keep the paragraph being read in view
  useEffect(() => {
    if (!follow) return;
    document.getElementById(`chunk-${track}-${n}`)?.scrollIntoView({ block: "center", behavior: "smooth" });
  }, [n, track, follow]);

  const sentence = audio && current ? audio.marks.reduce((i, m, k) => (now >= m.t ? k : i), 0) : -1;
  const remainingMs = useMemo(() => {
    const rest = chunks.filter((c) => c.n > n && playable(c)).reduce((s, c) => s + c.text.length, 0);
    return (estMs(rest) + Math.max(0, (audio?.ms ?? 0) - now)) / speed;
  }, [chunks, n, playable, audio, now, speed]);
  const totalMs = useMemo(() => estMs(chunks.filter(playable).reduce((s, c) => s + c.text.length, 0)) / speed, [chunks, playable, speed]);
  const sectionOf = (c: Chunk | null) => (c && track === "paper" ? doc.sections[c.section]?.title : null);

  return (
    <div className="pb-40">
      {[0, 1].map((i) => (
        <audio
          key={i}
          ref={(node) => {
            els.current[i] = node;
            if (i === 0 && !el.current) el.current = node;
          }}
          preload="auto"
          playsInline
          onEnded={onEnded}
          onTimeUpdate={onTime}
          onPause={(e) => e.currentTarget === el.current && !e.currentTarget.ended && setPlaying(false)}
          onPlay={(e) => e.currentTarget === el.current && setPlaying(true)}
          onWaiting={(e) => e.currentTarget === el.current && setLoading(true)}
          onPlaying={(e) => e.currentTarget === el.current && setLoading(false)}
        />
      ))}
      {!voices.length && (
        <div className="mb-4 rounded-sm border border-amber/50 bg-amber-tint p-4 text-sm"><b>Voices are being switched on.</b> You can read the prepared article below; listening will be available shortly.</div>
      )}
      {processing && (
        <div className="mb-4 rounded-sm border border-amber/50 bg-amber-tint p-4 text-sm">
          {doc.error ? (
            <div className="flex flex-wrap items-center gap-3">
              <span>{doc.error}</span>
              <RetryButton id={doc.id} onDone={refresh} />
            </div>
          ) : (
            <>
              <b>Preparing the article for listening…</b> {doc.progress.total ? `Part ${Math.min(doc.progress.done ?? 0, doc.progress.total)} of ${doc.progress.total} done.` : "Reading the PDF."}{" "}
              {paper.length > 0 ? "You can start listening now: the rest is ready before you get to it." : "Listening can start in about a minute."}
              {doc.progress.total ? (
                <div className="mt-2 h-1.5 overflow-hidden rounded-full bg-white">
                  <div className="h-full bg-amber transition-all" style={{ width: `${Math.round(((doc.progress.done ?? 0) / doc.progress.total) * 100)}%` }} />
                </div>
              ) : null}
            </>
          )}
        </div>
      )}
      {doc.status === "failed" && (
        <div className="mb-4 flex flex-wrap items-center gap-3 rounded-sm border border-red-200 bg-red-50 p-4 text-sm text-red-800">
          <span>{doc.error}</span>
          <RetryButton id={doc.id} onDone={refresh} label="Try again" />
        </div>
      )}

      <div className="flex flex-wrap gap-6">
        {/* ───── side panel ───── */}
        <aside className="flex-[1_1_280px] lg:max-w-[320px]">
          <div className="sticky top-4 flex flex-col gap-3">
            <div className="grid grid-cols-2 gap-1 rounded-sm bg-parchment p-1 text-sm font-bold">
              <button onClick={() => switchTrack("paper")} className={`rounded-sm px-3 py-2 ${track === "paper" ? "bg-white shadow-sm" : "text-ink-muted"}`}>Full article</button>
              <button onClick={() => (summary.length ? switchTrack("summary") : setPanel("sections"))} className={`rounded-sm px-3 py-2 ${track === "summary" ? "bg-white shadow-sm" : "text-ink-muted"}`}>Key findings</button>
            </div>
            {track === "paper" && !summary.length && <SummaryButton doc={doc} onDone={async () => { await refresh(); }} onReady={() => switchTrack("summary")} />}
            <div className="flex gap-1 border-b border-line text-sm font-bold">
              {(["sections", "settings", "notes", "audio"] as const).map((p) => (
                <button key={p} onClick={() => setPanel(p)} className={`-mb-px border-b-2 px-2.5 py-2 capitalize ${panel === p ? "border-green text-green" : "border-transparent text-ink-muted"}`}>
                  {p === "audio" ? "Download" : p}
                  {p === "notes" && notes.length ? ` (${notes.length})` : ""}
                </button>
              ))}
            </div>
            <div className="max-h-[60vh] overflow-y-auto pr-1">
              {panel === "sections" && (
                <ol className="flex flex-col gap-0.5 text-sm">
                  {track === "summary" ? (
                    <li className="px-2 py-1.5 text-ink-muted">A five-minute spoken briefing: the question, design, main findings, conclusions and limitations.</li>
                  ) : (
                    doc.sections.map((s, i) => {
                      const first = paper.find((c) => c.section === i && playable(c));
                      const on = current?.section === i;
                      const off = s.kind === "references" && skip.includes("references");
                      return (
                        <li key={i}>
                          <button disabled={!first} onClick={() => first && jump(first.n)} className={`w-full rounded-sm px-2 py-1.5 text-left ${on ? "bg-green-tint font-bold text-green" : "hover:bg-parchment"} ${!first || off ? "text-ink-muted" : ""}`}>
                            {s.title}
                            {off ? " (skipped)" : ""}
                          </button>
                        </li>
                      );
                    })
                  )}
                </ol>
              )}
              {panel === "settings" && (
                <div className="flex flex-col gap-4 text-sm">
                  <div>
                    <label className="label" htmlFor="voice">Voice</label>
                    <select id="voice" value={voice} onChange={(e) => changeVoice(e.target.value)} className="field">
                      {(["standard", "studio"] as const).map((tier) => {
                        const list = voices.filter((v) => v.tier === tier);
                        return list.length ? (
                          <optgroup key={tier} label={tier === "standard" ? "Standard voices" : "Studio voices (count 3× toward your minutes)"}>
                            {list.map((v) => (
                              <option key={v.id} value={v.id}>{v.name} · {v.accent} {v.gender}</option>
                            ))}
                          </optgroup>
                        ) : null;
                      })}
                    </select>
                  </div>
                  <fieldset>
                    <legend className="label">Citations</legend>
                    <p className="mb-1 text-[12.5px] text-ink-muted">They always show in the text. Choose how they&apos;re read aloud.</p>
                    {CITES.map((c) => (
                      <label key={c.mode} className="flex items-start gap-2 py-1">
                        <input type="radio" name="cite" checked={cite === c.mode} onChange={() => void changeCite(c.mode)} className="mt-1 accent-green" />
                        <span>
                          <b>{c.label}</b>
                          <span className="block text-[12.5px] text-ink-muted">{c.example}</span>
                        </span>
                      </label>
                    ))}
                  </fieldset>
                  <div>
                    <span className="label">Read aloud</span>
                    <p className="mb-2 text-[12.5px] text-ink-muted">Page numbers, running headers and links are always left out.</p>
                    {OPTIONAL.map((o) => (
                      <label key={o.kind} className="flex items-start gap-2 py-1">
                        <input type="checkbox" checked={!skip.includes(o.kind)} onChange={() => toggleSkip(o.kind)} className="mt-1 accent-green" />
                        <span>
                          <b>{o.label}</b>
                          {o.hint && <span className="block text-[12.5px] text-ink-muted">{o.hint}</span>}
                        </span>
                      </label>
                    ))}
                  </div>
                  <label className="flex items-center gap-2">
                    <input type="checkbox" checked={follow} onChange={(e) => setFollow(e.target.checked)} className="accent-green" />
                    Keep the text in view as it reads
                  </label>
                  <Pronunciation doc={doc} onSaved={async () => { setAudio(null); if (el.current) el.current.removeAttribute("src"); await refresh(); }} />
                  <Manage doc={doc} />
                </div>
              )}
              {panel === "notes" && (
                <Notes
                  doc={doc}
                  notes={notes}
                  chunks={[...paper, ...summary]}
                  onJump={(t, k) => {
                    if (t !== track) switchTrack(t as Track);
                    setTimeout(() => jump(k), 0);
                  }}
                  onChange={refresh}
                />
              )}
              {panel === "audio" && <Downloads doc={doc} voice={voice} cite={cite} voices={voices} onChange={refresh} />}
            </div>
          </div>
        </aside>

        {/* ───── the text ───── */}
        <article className="min-w-0 flex-[999_1_560px]">
          {track === "summary" && <p className="mb-4 rounded-sm bg-parchment p-3 text-sm text-ink-muted">Key findings: a briefing written from the full article. Switch to <b>Full article</b> to hear the authors&apos; own words.</p>}
          {!chunks.length && !processing && <p className="text-ink-muted">Nothing to read yet.</p>}
          <div className="flex flex-col gap-3 font-serif text-[17.5px] leading-[1.75]">
            {chunks.map((c) => {
              const off = !playable(c);
              const on = c.n === n;
              const note = notes.some((x) => x.track === track && x.n === c.n);
              const label = c.kind === "front" ? "Opening" : c.kind === "backmatter" ? "Statement" : c.kind === "table" ? "Table" : c.kind === "figure" ? "Figure" : c.kind === "equation" ? "Equation" : c.kind === "abstract" ? "Abstract" : c.kind === "footnote" ? "Footnote" : null;
              if (c.kind === "heading")
                return (
                  <h2 id={`chunk-${track}-${c.n}`} key={c.id} onClick={() => jump(c.n)} className={`mt-6 cursor-pointer font-sans text-xl font-extrabold ${on ? "text-green" : ""}`}>
                    {c.text}
                  </h2>
                );
              const parts = on && audio ? sentencesOf(c.text, audio.marks) : [c.text];
              return (
                <p
                  id={`chunk-${track}-${c.n}`}
                  key={c.id}
                  onClick={() => !off && jump(c.n)}
                  className={`relative cursor-pointer rounded-sm px-3 py-1.5 transition-colors ${on ? "bg-green-tint/60" : "hover:bg-parchment"} ${off ? "cursor-default opacity-45" : ""} ${c.kind === "references" ? "font-sans text-[14px] leading-relaxed" : ""} ${label ? "border-l-4 border-amber/60 bg-parchment/60 font-sans text-[16px]" : ""}`}
                >
                  {label && <span className="mr-2 inline-block rounded-full bg-amber px-2 py-0.5 align-middle font-sans text-[11px] font-bold tracking-wide text-ink uppercase">{label}</span>}
                  {parts.map((s, i) => (
                    <span key={i} className={on && i === sentence ? "rounded bg-amber/45 box-decoration-clone" : ""}>
                      <Cited text={s} />
                    </span>
                  ))}
                  {note && <span className="ml-1 inline-block align-middle text-amber-deep" title="You have a note here"><Icon name="pen" size={14} /></span>}
                  {off && <span className="ml-2 font-sans text-[12px] text-ink-muted">(skipped)</span>}
                </p>
              );
            })}
            {processing && <p className="animate-pulse font-sans text-sm text-ink-muted">Preparing the rest of the article…</p>}
          </div>
        </article>
      </div>

      {/* ───── the player bar ───── */}
      <div className="fixed inset-x-0 bottom-0 z-30 border-t border-line bg-white/95 shadow-[0_-6px_24px_rgba(0,0,0,0.06)] backdrop-blur">
        <div className="mx-auto flex max-w-6xl flex-col gap-2 px-4 py-3 sm:px-6">
          <div className="flex items-center gap-3 text-[12.5px] text-ink-muted">
            <span className="min-w-0 flex-1 truncate">
              {track === "summary" ? "Key findings" : sectionOf(current) ?? doc.title}
              {current?.page ? ` · page ${current.page}` : ""}
            </span>
            <span className="tabular-nums">{audio ? `${clock(now / speed)} / ${clock(audio.ms / speed)}` : ""}</span>
            <span className="hidden sm:inline">· {fmt(remainingMs)} left of {fmt(totalMs)}</span>
          </div>
          <div className="h-1 overflow-hidden rounded-full bg-line">
            <div className="h-full bg-green" style={{ width: `${Math.min(100, Math.round((1 - remainingMs / Math.max(1, totalMs)) * 100))}%` }} />
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <button aria-label="Previous paragraph" onClick={() => step(-1)} className="grid h-11 w-11 place-items-center rounded-full hover:bg-parchment"><svg width="20" height="20" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><path d="M6 5h2v14H6zM20 5v14L9 12z" /></svg></button>
            <button aria-label="Back 15 seconds" onClick={() => seek(-15)} className="grid h-11 w-11 place-items-center rounded-full text-[12px] font-bold hover:bg-parchment">−15</button>
            <button aria-label={playing ? "Pause" : "Play"} onClick={() => (playing ? pause() : play())} disabled={!chunks.length || !voices.length} className="grid h-14 w-14 place-items-center rounded-full bg-green text-white shadow-md hover:bg-green-deep disabled:opacity-50">
              {loading && !playing ? (
                <span className="h-5 w-5 animate-spin rounded-full border-2 border-white/40 border-t-white" />
              ) : playing ? (
                <svg width="22" height="22" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><path d="M6 5h4v14H6zM14 5h4v14h-4z" /></svg>
              ) : (
                <svg width="22" height="22" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><path d="M7 4v16l13-8z" /></svg>
              )}
            </button>
            <button aria-label="Forward 15 seconds" onClick={() => seek(15)} className="grid h-11 w-11 place-items-center rounded-full text-[12px] font-bold hover:bg-parchment">+15</button>
            <button aria-label="Next paragraph" onClick={() => step(1)} className="grid h-11 w-11 place-items-center rounded-full hover:bg-parchment"><svg width="20" height="20" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><path d="M16 5h2v14h-2zM4 5v14l11-7z" /></svg></button>
            <label className="ml-1 flex items-center gap-1 text-sm">
              <span className="sr-only">Speed</span>
              <select value={speed} onChange={(e) => changeSpeed(Number(e.target.value))} className="field w-auto py-1.5 text-sm font-bold">
                {SPEEDS.map((s) => (
                  <option key={s} value={s}>{s}×</option>
                ))}
              </select>
            </label>
            <label className="flex items-center gap-1 text-sm">
              <span className="sr-only">Sleep timer</span>
              <select
                value={sleepEnd ? "section" : sleepAt ? "on" : ""}
                onChange={(e) => {
                  const v = e.target.value;
                  setSleepEnd(v === "section" ? "section" : null);
                  setSleepAt(v && v !== "section" && v !== "on" ? Date.now() + Number(v) * 60_000 : null);
                }}
                className="field w-auto py-1.5 text-sm"
              >
                <option value="">Sleep timer</option>
                {sleepAt && <option value="on">Stops in {Math.max(1, Math.round((sleepAt - Date.now()) / 60_000))} min</option>}
                <option value="15">15 min</option>
                <option value="30">30 min</option>
                <option value="60">1 hour</option>
                <option value="section">End of section</option>
              </select>
            </label>
            <AddNote doc={doc} track={track} n={n} quote={current ? plain(audio ? sentencesOf(current.text, audio.marks)[Math.max(0, sentence)] ?? "" : current.text.slice(0, 200)).trim() : undefined} onSaved={refresh} />
            {error && <span className="text-sm text-red-700">{error}</span>}
          </div>
        </div>
      </div>
    </div>
  );
}

function RetryButton({ id, onDone, label = "Continue" }: { id: string; onDone: () => Promise<void>; label?: string }) {
  const [busy, start] = useTransition();
  return (
    <button disabled={busy} onClick={() => start(async () => { await retryAction(id); await onDone(); })} className="btn-primary min-h-9 px-4 text-sm">
      {busy ? "Starting…" : label}
    </button>
  );
}

function SummaryButton({ doc, onDone, onReady }: { doc: Doc; onDone: () => Promise<void>; onReady: () => void }) {
  const [busy, start] = useTransition();
  const [msg, setMsg] = useState<string | null>(null);
  if (doc.status !== "ready") return null;
  return (
    <div className="rounded-sm border border-line p-3 text-sm">
      <p className="text-ink-muted">Short on time? Hear the question, design, findings and limitations in about five minutes.</p>
      <button
        disabled={busy || doc.summary === "making"}
        onClick={() =>
          start(async () => {
            setMsg(null);
            const r = await summaryAction(doc.id);
            if (r?.error) setMsg(r.error);
            await onDone();
            if (!r?.error) onReady();
          })
        }
        className="btn-outline mt-2 min-h-9 px-3 text-sm"
      >
        {busy || doc.summary === "making" ? "Writing the briefing…" : "Make the 5-minute version"}
      </button>
      {msg && <p className="mt-1 text-red-700">{msg}</p>}
    </div>
  );
}

function AddNote({ doc, track, n, quote, onSaved }: { doc: Doc; track: string; n: number; quote?: string; onSaved: () => Promise<void> }) {
  const [open, setOpen] = useState(false);
  const [text, setText] = useState("");
  const [busy, start] = useTransition();
  const [q, setQ] = useState<string | undefined>();
  return (
    <div className="relative ml-auto">
      <button
        onClick={() => {
          setQ(quote);
          setOpen((o) => !o);
        }}
        className="btn-outline min-h-10 px-3 text-sm"
      >
        <Icon name="pen" size={15} /> Note
      </button>
      {open && (
        <div className="absolute right-0 bottom-12 w-[min(92vw,380px)] rounded-sm border border-line bg-white p-3 shadow-xl">
          {q && <p className="mb-2 border-l-4 border-amber bg-parchment px-2 py-1 text-[13px] italic">{q.slice(0, 300)}</p>}
          <label className="label" htmlFor="note-text">Your note</label>
          <textarea id="note-text" autoFocus rows={3} value={text} onChange={(e) => setText(e.target.value)} className="field text-sm" placeholder="Useful for my methods chapter…" />
          <div className="mt-2 flex gap-2">
            <button
              disabled={busy || !text.trim()}
              onClick={() =>
                start(async () => {
                  await noteAction(doc.id, { track, n, quote: q, text });
                  setText("");
                  setOpen(false);
                  await onSaved();
                })
              }
              className="btn-primary min-h-9 px-3 text-sm"
            >
              {busy ? "Saving…" : "Save note"}
            </button>
            <button onClick={() => setOpen(false)} className="text-sm text-ink-muted">Cancel</button>
          </div>
        </div>
      )}
    </div>
  );
}

function Notes({ doc, notes, chunks, onJump, onChange }: { doc: Doc; notes: Note[]; chunks: Chunk[]; onJump: (track: string, n: number) => void; onChange: () => Promise<void> }) {
  const [, start] = useTransition();
  if (!notes.length) return <p className="px-1 text-sm text-ink-muted">No notes yet. While listening, press <b>Note</b> to save a thought on the sentence being read.</p>;
  return (
    <div className="flex flex-col gap-2 text-sm">
      <a href={`/api/listen/${doc.id}/download?what=notes`} className="font-bold text-green">Download notes (Markdown)</a>
      {notes.map((x) => {
        const c = chunks.find((k) => k.track === x.track && k.n === x.n);
        return (
          <div key={x.id} className="rounded-sm border border-line p-2.5">
            <button onClick={() => onJump(x.track, x.n)} className="text-left text-[12px] font-bold text-green">
              {x.track === "summary" ? "Key findings" : doc.sections[c?.section ?? 0]?.title}
              {c?.page ? ` · p. ${c.page}` : ""}
            </button>
            {x.quote && <p className="mt-1 border-l-2 border-amber pl-2 text-[12.5px] italic text-ink-muted">{x.quote.slice(0, 200)}</p>}
            <p className="mt-1">{x.text}</p>
            <button onClick={() => start(async () => { await deleteNoteAction(doc.id, x.id); await onChange(); })} className="mt-1 text-[12px] text-red-700">Delete</button>
          </div>
        );
      })}
    </div>
  );
}

function Pronunciation({ doc, onSaved }: { doc: Doc; onSaved: () => Promise<void> }) {
  const [list, setList] = useState(doc.pron);
  const [busy, start] = useTransition();
  const [msg, setMsg] = useState<string | null>(null);
  return (
    <details className="rounded-sm border border-line p-3">
      <summary className="cursor-pointer font-bold">Pronunciation ({list.length})</summary>
      <p className="mt-1 text-[12.5px] text-ink-muted">Names and terms the voice should say differently. Write how it should sound, e.g. Nkrumah → en-KROO-mah.</p>
      <div className="mt-2 flex flex-col gap-1.5">
        {list.map((p, i) => (
          <div key={i} className="flex gap-1.5">
            <input aria-label="Word" value={p.term} onChange={(e) => setList(list.map((x, k) => (k === i ? { ...x, term: e.target.value } : x)))} className="field min-w-0 flex-1 py-1 text-sm" />
            <input aria-label="Say it as" value={p.say} onChange={(e) => setList(list.map((x, k) => (k === i ? { ...x, say: e.target.value } : x)))} className="field min-w-0 flex-1 py-1 text-sm" />
            <button aria-label="Remove" onClick={() => setList(list.filter((_, k) => k !== i))} className="px-1 text-ink-muted">×</button>
          </div>
        ))}
      </div>
      <div className="mt-2 flex flex-wrap items-center gap-2">
        <button onClick={() => setList([...list, { term: "", say: "" }])} className="text-sm font-bold text-green">+ Add</button>
        <button
          disabled={busy}
          onClick={() =>
            start(async () => {
              const r = await pronAction(doc.id, list);
              if ("error" in r && r.error) return setMsg(r.error);
              setMsg("Saved. Paragraphs will be spoken again with these.");
              await onSaved();
            })
          }
          className="btn-outline min-h-8 px-3 text-sm"
        >
          {busy ? "Saving…" : "Save"}
        </button>
      </div>
      {msg && <p className="mt-1 text-[12.5px] text-green">{msg}</p>}
    </details>
  );
}

function Downloads({ doc, voice, cite, voices, onChange }: { doc: Doc; voice: string; cite: CiteMode; voices: Voice[]; onChange: () => Promise<void> }) {
  const [busy, start] = useTransition();
  const [msg, setMsg] = useState<string | null>(null);
  const [feed, setFeed] = useState<string | null>(null);
  const fkey = `${voice}~${cite}`;
  const f = doc.full[fkey];
  const v = voices.find((x) => x.id === voice);
  return (
    <div className="flex flex-col gap-4 text-sm">
      <div>
        <h3 className="font-bold">The whole article as one MP3</h3>
        <p className="text-[12.5px] text-ink-muted">In {v?.name ?? "this voice"}, with citations {cite === "off" ? "left out" : cite === "full" ? "read as written" : cite === "short" ? "as names" : "read naturally"} and what you&apos;ve chosen to read aloud. For the car, the gym or offline.</p>
        {f?.status === "ready" ? (
          <div className="mt-2 flex flex-wrap gap-2">
            <a href={`/api/listen/${doc.id}/download?what=mp3&voice=${encodeURIComponent(fkey)}`} className="btn-amber min-h-10 px-4 text-sm"><Icon name="download" size={15} /> Download MP3</a>
            <span className="self-center text-ink-muted">{fmt(f.ms ?? 0)}</span>
          </div>
        ) : f?.status === "making" ? (
          <div className="mt-2">
            <p>Making the audio… {f.total ? `${f.done ?? 0} of ${f.total} paragraphs` : ""}</p>
            <div className="mt-1 h-1.5 overflow-hidden rounded-full bg-line"><div className="h-full bg-amber" style={{ width: `${f.total ? Math.round(((f.done ?? 0) / f.total) * 100) : 5}%` }} /></div>
            <p className="mt-1 text-[12.5px] text-ink-muted">You can leave this page; we&apos;ll notify you when it&apos;s ready.</p>
          </div>
        ) : (
          <>
            {f?.status === "failed" && <p className="mt-1 text-red-700">{f.error}</p>}
            <button
              disabled={busy || doc.status !== "ready"}
              onClick={() =>
                start(async () => {
                  const r = await fullAction(doc.id, voice);
                  if (r?.error) setMsg(r.error);
                  await onChange();
                })
              }
              className="btn-outline mt-2 min-h-10 px-4 text-sm"
            >
              {doc.status !== "ready" ? "Available when the article is ready" : busy ? "Starting…" : "Make the MP3"}
            </button>
          </>
        )}
        {msg && <p className="mt-1 text-red-700">{msg}</p>}
      </div>
      <div>
        <h3 className="font-bold">Your private podcast</h3>
        <p className="text-[12.5px] text-ink-muted">Every article you make an MP3 for appears in your podcast app (Apple Podcasts, Pocket Casts, Overcast…). Add the link with &ldquo;Follow a show by URL&rdquo;. Keep it private.</p>
        {feed ? (
          <input readOnly value={feed} onFocus={(e) => e.target.select()} className="field mt-2 text-[12.5px]" />
        ) : (
          <button
            onClick={async () => {
              const t = await feedAction();
              const url = `${window.location.origin}/api/listen/feed/${t}`;
              setFeed(url);
              void navigator.clipboard?.writeText(url).catch(() => undefined);
            }}
            className="btn-outline mt-2 min-h-9 px-3 text-sm"
          >
            Show my podcast link
          </button>
        )}
        {feed && <p className="mt-1 text-[12.5px] text-green">Copied.</p>}
      </div>
      <div>
        <h3 className="font-bold">More</h3>
        <a href={`/api/listen/${doc.id}/download?what=pdf`} target="_blank" rel="noreferrer" className="font-bold text-green">Open the original PDF</a>
      </div>
    </div>
  );
}

function Manage({ doc }: { doc: Doc }) {
  const [title, setTitle] = useState(doc.title);
  const [busy, start] = useTransition();
  const [msg, setMsg] = useState<string | null>(null);
  return (
    <details className="rounded-sm border border-line p-3">
      <summary className="cursor-pointer font-bold">Article</summary>
      <label className="label mt-2" htmlFor="title">Title</label>
      <div className="flex gap-1.5">
        <input id="title" value={title} onChange={(e) => setTitle(e.target.value)} className="field min-w-0 flex-1 py-1.5 text-sm" />
        <button disabled={busy} onClick={() => start(async () => { const r = await renameAction(doc.id, title); setMsg(r?.error ?? "Saved"); })} className="btn-outline min-h-9 px-3 text-sm">Save</button>
      </div>
      {msg && <p className="mt-1 text-[12.5px] text-green">{msg}</p>}
      <button
        disabled={busy}
        onClick={() =>
          start(async () => {
            if (!confirm("Prepare this article again from the PDF? Its audio will be made again; your notes stay.")) return;
            const r = await rebuildAction(doc.id);
            if (r?.error) return setMsg(r.error);
            window.location.reload();
          })
        }
        className="mt-3 block text-sm font-bold text-green"
      >
        Prepare the article again
      </button>
      <form action={() => deleteListenAction(doc.id)} onSubmit={(e) => { if (!confirm("Delete this article, its audio and notes?")) e.preventDefault(); }}>
        <button className="mt-3 text-sm font-bold text-red-700">Delete this article</button>
      </form>
    </details>
  );
}
