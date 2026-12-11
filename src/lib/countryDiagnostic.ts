/**
 * Country Diagnostic: the models, indicators and regions, and the pure maths behind the comparisons.
 * Data comes from the World Bank (World Development Indicators and the Global Findex database); see
 * src/server/worldBank.ts. Everything here works on plain series of [year, value] pairs.
 */

export type Series = [number, number][];

/** d: 1 = higher is better, -1 = lower is better, 0 = no better or worse (we only say above/below). */
export type Indicator = { id: string; source: 2 | 28; name: string; unit: string; d: 1 | -1 | 0; gender?: boolean; question: string };
export type Model = { key: string; title: string; line: string; indicators: Indicator[] };

export const MODELS: Model[] = [
  {
    key: "fin",
    title: "Fintech access",
    line: "Can people reach and use digital financial services?",
    indicators: [
      { id: "account.t.d", source: 28, name: "Account ownership", unit: "%", d: 1, gender: true, question: "What share of adults (15+) have an account at a bank, other financial institution or mobile money provider? Is that below the income-group average?" },
      { id: "mobileaccount.t.d", source: 28, name: "Mobile money account", unit: "%", d: 1, gender: true, question: "What share of adults have a mobile money account? Is the gap between men and women wider than in the income group?" },
      { id: "g20.made", source: 28, name: "Made a digital payment", unit: "%", d: 1, gender: true, question: "What share of adults made a digital payment in the past year? Is usage keeping pace with ownership?" },
      { id: "fin2.t.d", source: 28, name: "Owns a debit card", unit: "%", d: 1, question: "What share of adults own a debit card?" },
      { id: "save.any.t.d", source: 28, name: "Saved any money", unit: "%", d: 0, question: "What share of adults saved any money in the past year, formally or informally?" },
      { id: "borrow.any.t.d", source: 28, name: "Borrowed any money", unit: "%", d: 0, question: "What share of adults borrowed any money in the past year, from any source?" },
    ],
  },
  {
    key: "net",
    title: "Internet & infrastructure",
    line: "Is the connectivity and power in place for digital services to work?",
    indicators: [
      { id: "IT.NET.USER.ZS", source: 2, name: "Internet users", unit: "%", d: 1, question: "What share of the population uses the internet? Is it below the income-group average?" },
      { id: "IT.CEL.SETS.P2", source: 2, name: "Mobile subscriptions", unit: "per 100 people", d: 1, question: "How many mobile cellular subscriptions are there per 100 people? Over 100 means many people hold more than one SIM." },
      { id: "IT.NET.BBND.P2", source: 2, name: "Fixed broadband", unit: "per 100 people", d: 1, question: "How many fixed broadband subscriptions are there per 100 people?" },
      { id: "EG.ELC.ACCS.ZS", source: 2, name: "Access to electricity", unit: "%", d: 1, question: "What share of the population has access to electricity? Without it, phones and payment agents can't stay powered." },
    ],
  },
  {
    key: "trd",
    title: "Trade",
    line: "How open is the economy, and how much money flows in from abroad?",
    indicators: [
      { id: "NE.TRD.GNFS.ZS", source: 2, name: "Trade openness", unit: "% of GDP", d: 0, question: "How large are exports plus imports relative to GDP?" },
      { id: "NE.EXP.GNFS.ZS", source: 2, name: "Exports", unit: "% of GDP", d: 1, question: "How large are exports of goods and services relative to GDP?" },
      { id: "TM.TAX.MRCH.WM.AR.ZS", source: 2, name: "Average applied tariff", unit: "%", d: -1, question: "What is the trade-weighted average tariff on imports? Higher tariffs make imported goods, including phones and equipment, more expensive." },
      { id: "BX.TRF.PWKR.DT.GD.ZS", source: 2, name: "Remittances received", unit: "% of GDP", d: 0, question: "How large are personal remittances relative to GDP? Large inflows create demand for cheap cross-border digital payments." },
    ],
  },
  {
    key: "tax",
    title: "Tax",
    line: "How much revenue does the state raise, and from where?",
    indicators: [
      { id: "GC.TAX.TOTL.GD.ZS", source: 2, name: "Tax revenue", unit: "% of GDP", d: 1, question: "How much tax does the government collect relative to GDP? Is it below the income-group average?" },
      { id: "GC.TAX.YPKG.RV.ZS", source: 2, name: "Taxes on income & profits", unit: "% of revenue", d: 0, question: "What share of revenue comes from taxes on income, profits and capital gains?" },
      { id: "GC.TAX.GSRV.RV.ZS", source: 2, name: "Taxes on goods & services", unit: "% of revenue", d: 0, question: "What share of revenue comes from taxes on goods and services, which include VAT, excise and mobile money levies?" },
      { id: "GC.TAX.INTT.RV.ZS", source: 2, name: "Taxes on trade", unit: "% of revenue", d: 0, question: "What share of revenue comes from customs and other taxes on international trade?" },
    ],
  },
];

export const GDP_PC = { id: "NY.GDP.PCAP.CD", source: 2 as const };

/** Every series the tool reads: each indicator, its women/men splits, and GDP per person. */
export function allSeriesIds(): { id: string; source: 2 | 28 }[] {
  const out: { id: string; source: 2 | 28 }[] = [GDP_PC];
  for (const m of MODELS)
    for (const i of m.indicators) {
      out.push({ id: i.id, source: i.source });
      if (i.gender) out.push({ id: `${i.id}.1`, source: i.source }, { id: `${i.id}.2`, source: i.source });
    }
  return out;
}

export const INCOME_NAMES: Record<string, string> = {
  LIC: "Low income",
  LMC: "Lower middle income",
  UMC: "Upper middle income",
  HIC: "High income",
};

/** Africa split into the UN's sub-regions; everywhere else uses the World Bank's regions. */
const AFRICA: Record<string, string[]> = {
  "West Africa": ["BEN", "BFA", "CPV", "CIV", "GMB", "GHA", "GIN", "GNB", "LBR", "MLI", "MRT", "NER", "NGA", "SEN", "SLE", "TGO"],
  "Central Africa": ["AGO", "CMR", "CAF", "TCD", "COG", "COD", "GNQ", "GAB", "STP"],
  "East Africa": ["BDI", "COM", "DJI", "ERI", "ETH", "KEN", "MDG", "MWI", "MUS", "MOZ", "RWA", "SYC", "SOM", "SSD", "TZA", "UGA", "ZMB", "ZWE"],
  "Southern Africa": ["BWA", "SWZ", "LSO", "NAM", "ZAF"],
  "North Africa": ["DZA", "EGY", "LBY", "MAR", "SDN", "TUN"],
};
const AFRICA_OF: Record<string, string> = Object.fromEntries(Object.entries(AFRICA).flatMap(([r, cs]) => cs.map((c) => [c, r])));

/** Order of the region picker. */
export const REGION_ORDER = [
  ...Object.keys(AFRICA),
  "Middle East, Afghanistan & Pakistan",
  "South Asia",
  "East Asia & Pacific",
  "Europe & Central Asia",
  "Latin America & Caribbean",
  "North America",
];

/** The picker region for a country, from its ISO3 code and World Bank region name. */
export function pickerRegion(iso3: string, wbRegion: string): string {
  if (AFRICA_OF[iso3]) return AFRICA_OF[iso3];
  if (/^Middle East/.test(wbRegion)) return "Middle East, Afghanistan & Pakistan";
  return wbRegion;
}

export type Country = { iso3: string; name: string; region: string; wbRegion: string; wbRegionCode: string; income: string };

// ---- maths on series ----

export const latest = (s: Series | undefined): [number, number] | null => (s && s.length ? s[s.length - 1] : null);

/** The value for a year, or the closest earlier year at most `slack` years before. */
export function at(s: Series | undefined, year: number, slack = 1): [number, number] | null {
  if (!s) return null;
  let best: [number, number] | null = null;
  for (const p of s) if (p[0] <= year) best = p;
  return best && year - best[0] <= slack ? best : null;
}

/** A comparison figure lined up with the country's year where possible, otherwise its latest. */
export function aligned(group: Series | undefined, me: [number, number] | null): [number, number] | null {
  if (!group?.length) return null;
  return (me && at(group, me[0])) || latest(group);
}

/** Simple mean of the peers' latest values, keeping only those within 3 years of the country's. */
export function peerMean(peers: (Series | undefined)[], me: [number, number] | null): { value: number; n: number } | null {
  const vals: number[] = [];
  for (const s of peers) {
    const p = latest(s);
    if (p && (!me || Math.abs(p[0] - me[0]) <= 3)) vals.push(p[1]);
  }
  return vals.length ? { value: vals.reduce((a, b) => a + b, 0) / vals.length, n: vals.length } : null;
}

export type Verdict = { diff: number; rel: number; lagging: boolean; text: string };

/** How the country compares with its income-group average. Lagging = worse by more than 5%. */
export function verdict(ind: Pick<Indicator, "d" | "unit">, me: [number, number] | null, group: [number, number] | null): Verdict | null {
  if (!me || !group) return null;
  const diff = me[1] - group[1];
  const rel = group[1] ? Math.abs(diff) / Math.abs(group[1]) : 0;
  const above = diff > 0;
  const lagging = ind.d !== 0 && (ind.d > 0 ? !above : above) && rel > 0.05;
  const pts = ind.unit.includes("%") ? " pts" : "";
  const text = Math.abs(diff) < 0.05 ? "Level with the income-group average" : `${above ? "Above" : "Below"} the income-group average by ${fmt(Math.abs(diff))}${pts}`;
  return { diff, rel, lagging, text };
}

export function fmt(v: number | null | undefined, money = false): string {
  if (v == null || Number.isNaN(v)) return "—";
  if (money) return "$" + Math.round(v).toLocaleString("en-US");
  const a = Math.abs(v);
  return a >= 100 ? v.toFixed(0) : v.toFixed(1);
}
export const suffix = (unit: string) => (unit === "%" ? "%" : "");
