import type { Metadata } from "next";
import Link from "next/link";
import { Icon } from "@/components/Icons";
import { MapFromSearch, NewMap } from "@/components/map/NewMap";
import { getDb } from "@/db";
import { listProjects } from "@/server/find";
import { auth } from "@/auth";
import { listMaps } from "@/server/researchMap";
import { canUse, toolAccessFor } from "@/server/toolAccess";

export const metadata: Metadata = { title: "Research Map", description: "See the literature around your papers as a map: themes, classics, the newest work, bridges and gaps." };
export const dynamic = "force-dynamic";

const FEATURES = [
  { icon: "spark", title: "Themes, named", text: "Papers grouped by how they cite each other, each theme named and summarised." },
  { icon: "book", title: "Foundations and frontier", text: "The classics the field rests on, and the newest papers building on it." },
  { icon: "search", title: "Bridges and gaps", text: "Papers that connect themes, and directions where the literature is thin." },
  { icon: "check", title: "Your review on the map", text: "From a Literature Retrieval search, see what you have and what you're missing, and add it in a click." },
] as const;

export default async function MapHome() {
  const user = (await auth())?.user;
  const db = getDb();
  const [maps, searches, access] = user ? await Promise.all([listMaps(db, user.id), listProjects(db, user.id), toolAccessFor(db, "find", user)]) : [[], [], null];
  const ready = searches.filter((s) => s.stage === "done" || (s.progress.included ?? 0) > 0);
  const mapped = new Map(maps.filter((x) => x.projectId).map((x) => [x.projectId!, x.id]));
  return (
    <div>
      <div className="bg-green-deep text-white">
        <div className="mx-auto max-w-5xl px-4 py-10 sm:px-6">
          <span className="inline-flex items-center gap-2 rounded-full bg-white/10 px-3 py-1 text-[13px] font-bold"><Icon name="spark" size={14} /> Research Map</span>
          <h1 className="mt-3 text-[34px] leading-[1.05] font-extrabold sm:text-[44px]">
            See the literature
            <br />
            <span className="text-amber">as a map.</span>
          </h1>
          <p className="mt-3 max-w-2xl text-lg text-on-green-muted">Start from one paper, a few, or a whole Literature Retrieval search. See the themes, the classics, the newest work, the papers that bridge debates and the gaps worth writing about.</p>
          <div className="mt-6 grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
            {FEATURES.map((f) => (
              <div key={f.title} className="rounded-sm bg-white/5 p-3">
                <Icon name={f.icon} size={18} className="text-amber" />
                <div className="mt-1 font-bold">{f.title}</div>
                <div className="text-[13.5px] text-on-green-muted">{f.text}</div>
              </div>
            ))}
          </div>
        </div>
      </div>
      <section className="mx-auto grid max-w-5xl gap-8 px-4 py-10 sm:px-6 lg:grid-cols-2">
        <div className="flex flex-col gap-6">
          {!user ? (
            <div className="card p-6">
              <p>Sign in to make a map.</p>
              <Link href="/sign-in?next=/tools/map" className="btn-primary mt-3 inline-flex">Sign in</Link>
            </div>
          ) : access && !canUse(access) ? (
            <div className="card p-6">
              <h2 className="text-xl font-extrabold">Research Maps come with Literature Retrieval</h2>
              <p className="mt-1 text-ink-muted">Your free trial has ended. Your maps are safe.</p>
              <Link href="/tools/find/upgrade" className="btn-amber mt-4 inline-flex">Upgrade</Link>
            </div>
          ) : (
            <>
              <div>
                <h2 className="text-2xl font-extrabold">Start from papers</h2>
                <p className="mt-1 mb-3 text-ink-muted">Paste DOIs, links or titles.</p>
                <NewMap />
              </div>
              {ready.length > 0 && (
                <div>
                  <h2 className="text-xl font-extrabold">Or map one of your searches</h2>
                  <ul className="mt-3 flex flex-col gap-2">
                    {ready.map((s) => (
                      <li key={s.id} className="card flex flex-wrap items-center gap-3 p-3">
                        <div className="min-w-0 flex-1">
                          <div className="truncate font-bold">{s.title}</div>
                          <div className="text-[13px] text-ink-muted">{s.progress.included ?? 0} papers included</div>
                        </div>
                        <MapFromSearch projectId={s.id} has={mapped.get(s.id)} />
                      </li>
                    ))}
                  </ul>
                </div>
              )}
            </>
          )}
        </div>
        <div>
          <h2 className="text-2xl font-extrabold">Your maps</h2>
          {maps.length ? (
            <ul className="mt-3 flex flex-col gap-2">
              {maps.map((x) => (
                <li key={x.id}>
                  <Link href={`/tools/map/${x.id}`} className="card flex items-center gap-3 p-3 no-underline hover:border-green">
                    <span className="grid h-10 w-10 flex-none place-items-center rounded-full bg-green-tint text-green"><Icon name="spark" size={18} /></span>
                    <span className="min-w-0 flex-1">
                      <span className="block truncate font-bold text-ink">{x.title}</span>
                      <span className="text-[13px] text-ink-muted">{x.status === "building" ? "Building…" : x.status === "failed" ? "Needs attention" : `${x.graph?.nodes.length ?? 0} papers · ${x.graph?.clusters.length ?? 0} themes`}</span>
                    </span>
                  </Link>
                </li>
              ))}
            </ul>
          ) : (
            <p className="mt-3 text-ink-muted">Your maps will appear here.</p>
          )}
        </div>
      </section>
    </div>
  );
}
