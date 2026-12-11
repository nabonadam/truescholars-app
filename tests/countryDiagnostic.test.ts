import { describe, expect, it } from "vitest";
import { aligned, allSeriesIds, at, latest, peerMean, pickerRegion, verdict, type Series } from "@/lib/countryDiagnostic";
import { sliceFor, type Dataset } from "@/server/worldBank";

const s = (...p: [number, number][]): Series => p;

describe("country diagnostic maths", () => {
  it("lines the group figure up with the country's year, else takes the group's latest", () => {
    const group = s([2017, 60], [2021, 62.1], [2024, 70.4]);
    expect(aligned(group, [2024, 81.2])).toEqual([2024, 70.4]);
    expect(aligned(group, [2022, 50])).toEqual([2021, 62.1]); // one year of slack
    expect(aligned(group, [2019, 50])).toEqual([2024, 70.4]); // no match nearby → latest
    expect(at(group, 2016)).toBeNull();
    expect(latest(undefined)).toBeNull();
  });

  it("averages peers' latest values, skipping stale ones", () => {
    const peers = [s([2024, 50]), s([2024, 70]), s([2014, 10]), undefined];
    expect(peerMean(peers, [2024, 1])).toEqual({ value: 60, n: 2 });
    expect(peerMean([], [2024, 1])).toBeNull();
  });

  it("flags lagging only when worse by more than 5% in the right direction", () => {
    expect(verdict({ d: 1, unit: "%" }, [2024, 14.8], [2024, 35.2])).toMatchObject({ lagging: true, text: "Below the income-group average by 20.4 pts" });
    expect(verdict({ d: 1, unit: "%" }, [2024, 81.2], [2024, 70.4])?.lagging).toBe(false);
    expect(verdict({ d: -1, unit: "%" }, [2022, 12.5], [2022, 9])?.lagging).toBe(true); // tariffs: higher is worse
    expect(verdict({ d: 0, unit: "% of GDP" }, [2024, 2], [2024, 6])?.lagging).toBe(false); // neutral
    expect(verdict({ d: 1, unit: "%" }, [2024, 34], [2024, 35])?.lagging).toBe(false); // within 5%
    expect(verdict({ d: 1, unit: "%" }, null, [2024, 35])).toBeNull();
  });

  it("puts African countries in UN sub-regions and keeps World Bank regions elsewhere", () => {
    expect(pickerRegion("GHA", "Sub-Saharan Africa")).toBe("West Africa");
    expect(pickerRegion("EGY", "Middle East, North Africa, Afghanistan & Pakistan")).toBe("North Africa");
    expect(pickerRegion("JOR", "Middle East, North Africa, Afghanistan & Pakistan")).toBe("Middle East, Afghanistan & Pakistan");
    expect(pickerRegion("BRA", "Latin America & Caribbean")).toBe("Latin America & Caribbean");
  });

  it("asks for each gender split of the gendered indicators", () => {
    const ids = allSeriesIds().map((x) => x.id);
    expect(ids).toContain("account.t.d.1");
    expect(ids).toContain("account.t.d.2");
    expect(new Set(ids).size).toBe(ids.length);
  });
});

describe("sliceFor", () => {
  const d: Dataset = {
    fetchedAt: "2026-12-11T00:00:00Z",
    aggregates: { LMC: "Lower middle income", SSF: "Sub-Saharan Africa", WLD: "World" },
    countries: [
      { iso3: "GHA", name: "Ghana", region: "West Africa", wbRegion: "Sub-Saharan Africa", wbRegionCode: "SSF", income: "LMC" },
      { iso3: "SEN", name: "Senegal", region: "West Africa", wbRegion: "Sub-Saharan Africa", wbRegionCode: "SSF", income: "LMC" },
      { iso3: "NGA", name: "Nigeria", region: "West Africa", wbRegion: "Sub-Saharan Africa", wbRegionCode: "SSF", income: "LMC" },
      { iso3: "MLI", name: "Mali", region: "West Africa", wbRegion: "Sub-Saharan Africa", wbRegionCode: "SSF", income: "LIC" },
      { iso3: "KEN", name: "Kenya", region: "East Africa", wbRegion: "Sub-Saharan Africa", wbRegionCode: "SSF", income: "LMC" },
    ],
    data: {
      "account.t.d": { GHA: s([2024, 81.2]), SEN: s([2024, 76.5]), NGA: s([2024, 63.3]), MLI: s([2024, 54.7]), KEN: s([2024, 90]), LMC: s([2024, 70.4]), WLD: s([2024, 78.7]) },
      "account.t.d.1": { GHA: s([2024, 78.3]) },
      "account.t.d.2": { GHA: s([2024, 84.4]) },
    },
  };

  it("compares with the income group, region, world and same-region same-income peers only", () => {
    const sl = sliceFor(d, "GHA", "SEN")!;
    expect(sl.vs?.name).toBe("Senegal");
    expect(sl.peerNames).toEqual(["Senegal", "Nigeria"]); // not Mali (other income), not Kenya (other region)
    const r = sl.rows["account.t.d"];
    expect(r.peers).toEqual({ value: (76.5 + 63.3) / 2, n: 2 });
    expect(r.group).toEqual([[2024, 70.4]]);
    expect(r.world).toEqual([[2024, 78.7]]);
    expect(r.women).toEqual([[2024, 78.3]]);
    expect(sl.rows["IT.NET.USER.ZS"].me).toBeUndefined();
  });

  it("returns null for an unknown country and ignores comparing a country with itself", () => {
    expect(sliceFor(d, "XXX")).toBeNull();
    expect(sliceFor(d, "GHA", "GHA")!.vs).toBeNull();
  });
});
