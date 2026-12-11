/**
 * World Bank data for the Country Diagnostic. Pulled from the public World Bank API (no key needed):
 * the country list with regions and income groups, then each indicator for every country and every
 * aggregate (income groups, regions, world) from 2010 on. The whole set is kept in memory for a day and
 * also written to a temp file, so a restart doesn't make the next visitor wait. When the data is a day
 * old it is still served while a fresh copy loads in the background.
 *
 * For offline work set COUNTRY_DATA_FILE to a saved dataset (the same JSON this module writes).
 */

import { readFile, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  GDP_PC, MODELS, aligned, allSeriesIds, latest, peerMean, pickerRegion,
  type Country, type Series,
} from "@/lib/countryDiagnostic";

const API = "https://api.worldbank.org/v2";
const DAY = 24 * 60 * 60 * 1000;
const FIRST_YEAR = 2010;
const CACHE_FILE = join(tmpdir(), "ts-worldbank-v1.json");

export type Dataset = {
  fetchedAt: string;
  countries: Country[];
  aggregates: Record<string, string>; // code → name
  data: Record<string, Record<string, Series>>; // indicator → ISO3 or aggregate code → series
};

type WBMeta = { id: string; iso2Code: string; name: string; region: { id: string; value: string }; incomeLevel: { id: string; value: string } };
type WBRow = { country: { id: string; value: string }; countryiso3code: string; date: string; value: number | null };

async function getJson<T>(url: string): Promise<T> {
  let lastErr: unknown;
  for (let attempt = 0; attempt < 3; attempt++) {
    try {
      const res = await fetch(url, { cache: "no-store", signal: AbortSignal.timeout(90_000), headers: { Accept: "application/json" } });
      if (!res.ok) throw new Error(`World Bank API ${res.status}`);
      return (await res.json()) as T;
    } catch (e) {
      lastErr = e;
      await new Promise((r) => setTimeout(r, 1500 * (attempt + 1)));
    }
  }
  throw lastErr;
}

async function download(): Promise<Dataset> {
  const [, meta] = await getJson<[unknown, WBMeta[]]>(`${API}/country?format=json&per_page=400`);
  const iso2to3: Record<string, string> = {};
  const countries: Country[] = [];
  const aggregates: Record<string, string> = {};
  for (const m of meta) {
    iso2to3[m.iso2Code] = m.id;
    const region = m.region.value.trim(); // the API sends some names with a trailing space
    if (region === "Aggregates") aggregates[m.id] = m.name.trim();
    else countries.push({ iso3: m.id, name: m.name.trim(), wbRegion: region, wbRegionCode: m.region.id, region: pickerRegion(m.id, region), income: m.incomeLevel.id });
  }
  countries.sort((a, b) => a.name.localeCompare(b.name));

  const ids = allSeriesIds();
  const data: Dataset["data"] = {};
  const year = new Date().getFullYear();
  let next = 0;
  async function worker() {
    while (next < ids.length) {
      const { id, source } = ids[next++];
      const url = `${API}/country/all/indicator/${encodeURIComponent(id)}?format=json&per_page=20000&date=${FIRST_YEAR}:${year}&source=${source}`;
      const body = await getJson<[{ message?: unknown }, WBRow[] | null]>(url);
      const rows = body[1] ?? [];
      const out: Record<string, Series> = {};
      for (const r of rows) {
        if (r.value == null) continue;
        const code = r.countryiso3code || iso2to3[r.country.id] || r.country.id;
        (out[code] ??= []).push([Number(r.date), Math.round(r.value * 10) / 10]);
      }
      for (const s of Object.values(out)) s.sort((a, b) => a[0] - b[0]);
      data[id] = out;
    }
  }
  await Promise.all([worker(), worker(), worker(), worker()]);
  return { fetchedAt: new Date().toISOString(), countries, aggregates, data };
}

let cached: Dataset | null = null;
let loading: Promise<Dataset> | null = null;

function refresh(): Promise<Dataset> {
  loading ??= download()
    .then(async (d) => {
      cached = d;
      await writeFile(CACHE_FILE, JSON.stringify(d)).catch(() => {});
      return d;
    })
    .finally(() => { loading = null; });
  return loading;
}

/** Starts loading in the background (called when the server starts) so visitors rarely wait. */
export function warmDataset() {
  getDataset().catch((e) => console.error("Country Diagnostic: World Bank data failed to load", e));
}

/** The dataset: from memory, else the temp file, else the World Bank (first load takes a little while). */
export async function getDataset(): Promise<Dataset> {
  if (!cached) {
    const file = process.env.COUNTRY_DATA_FILE || CACHE_FILE;
    cached = await readFile(file, "utf8").then((t) => JSON.parse(t) as Dataset).catch(() => null);
    if (cached && process.env.COUNTRY_DATA_FILE) return cached;
  }
  if (!cached) return refresh();
  if (!process.env.COUNTRY_DATA_FILE && Date.now() - new Date(cached.fetchedAt).getTime() > DAY) refresh().catch(() => {});
  return cached;
}

export type Comparison = {
  me?: Series; vs?: Series; group?: Series; region?: Series; world?: Series;
  women?: Series; men?: Series; groupWomen?: Series; groupMen?: Series;
  peers: { value: number; n: number } | null;
};

export type Slice = {
  fetchedAt: string;
  country: Country;
  vs: Country | null;
  groupName: string | null;
  regionAggName: string | null;
  peerNames: string[];
  gdp: { me: [number, number] | null; group: [number, number] | null };
  rows: Record<string, Comparison>;
};

/** Everything one country's page needs: its series and every comparison, with peer averages worked out. */
export function sliceFor(d: Dataset, iso3: string, vsIso3?: string | null): Slice | null {
  const country = d.countries.find((c) => c.iso3 === iso3);
  if (!country) return null;
  const vs = vsIso3 && vsIso3 !== iso3 ? d.countries.find((c) => c.iso3 === vsIso3) ?? null : null;
  const group = d.aggregates[country.income] ? country.income : null;
  const peers = d.countries.filter((c) => c.iso3 !== iso3 && c.region === country.region && c.income === country.income);
  const reg = d.aggregates[country.wbRegionCode] ? country.wbRegionCode : null;

  const rows: Record<string, Comparison> = {};
  for (const m of MODELS)
    for (const ind of m.indicators) {
      const s = d.data[ind.id] ?? {};
      const me = s[iso3];
      rows[ind.id] = {
        me, vs: vs ? s[vs.iso3] : undefined, group: group ? s[group] : undefined, region: reg ? s[reg] : undefined, world: s.WLD,
        peers: peerMean(peers.map((p) => s[p.iso3]), latest(me)),
        ...(ind.gender
          ? { women: d.data[`${ind.id}.1`]?.[iso3], men: d.data[`${ind.id}.2`]?.[iso3], groupWomen: group ? d.data[`${ind.id}.1`]?.[group] : undefined, groupMen: group ? d.data[`${ind.id}.2`]?.[group] : undefined }
          : {}),
      };
    }
  const gdpMe = latest(d.data[GDP_PC.id]?.[iso3]);
  return {
    fetchedAt: d.fetchedAt,
    country, vs,
    groupName: group ? d.aggregates[group] : null,
    regionAggName: reg ? d.aggregates[reg] : null,
    peerNames: peers.map((p) => p.name),
    gdp: { me: gdpMe, group: group ? aligned(d.data[GDP_PC.id]?.[group], gdpMe) : null },
    rows,
  };
}
