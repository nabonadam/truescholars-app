import { describe, expect, it } from "vitest";
import { knownCommand, suggestionRuns } from "@/server/statsAi";

describe("suggested commands", () => {
  it("knows engine commands and Stata abbreviations", () => {
    expect(knownCommand("regress y x")).toBe(true);
    expect(knownCommand("reg y x")).toBe(true);
    expect(knownCommand("svy: tab a b")).toBe(true);
    expect(knownCommand("estat gof")).toBe(true);
    expect(knownCommand("nestreg: regress y (a) (b)")).toBe(true);
    expect(knownCommand("pcorr y x z")).toBe(true);
    expect(knownCommand("pwmean y, over(g)")).toBe(false);
  });
  it("drops suggestions that use a command the engine can't run", () => {
    expect(suggestionRuns("Adjust for age: regress wellbeing i.region age, then margins region")).toBe(true);
    expect(suggestionRuns("Normality of residuals: predict e, residuals then swilk e")).toBe(true);
    expect(suggestionRuns("Pairwise means: pwmean y, over(g)")).toBe(false);
    expect(suggestionRuns("Observational data: association is not causation.")).toBe(true);
  });
});
