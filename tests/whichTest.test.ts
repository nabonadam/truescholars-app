import { describe, expect, it } from "vitest";
import { TESTS, next } from "@/lib/whichTest";

const walk = (a: Record<string, string>) => { const r = next(a); return "test" in r ? r.test.id : `?${r.question.id}`; };

describe("which test", () => {
  it("asks the questions in order and lands on the right test", () => {
    expect(walk({})).toBe("?goal");
    expect(walk({ goal: "compare" })).toBe("?ctype");
    expect(walk({ goal: "compare", ctype: "num", groups: "2", design: "ind" })).toBe("ttest");
    expect(walk({ goal: "compare", ctype: "num", groups: "3", design: "ind" })).toBe("anova");
    expect(walk({ goal: "compare", ctype: "num", groups: "3", design: "rep" })).toBe("rmanova");
    expect(walk({ goal: "compare", ctype: "ord", groups: "3", design: "ind" })).toBe("anova-rank");
    expect(walk({ goal: "compare", ctype: "cat", catdesign: "rep" })).toBe("mcnemar");
    expect(walk({ goal: "relate", rtype: "ctrl" })).toBe("pcorr");
    expect(walk({ goal: "predict", ptype: "num", blocks: "yes" })).toBe("nestreg");
    expect(walk({ goal: "agree", rel: "raters" })).toBe("kappa");
  });
  it("rank-based answers keep the parametric test as the alternative", () => {
    const r = next({ goal: "compare", ctype: "ord", groups: "2", design: "rep" });
    expect("test" in r && r.test.command).toBe("signrank before = after");
    expect("test" in r && r.test.alternative?.command).toBe("ttest before == after");
  });
  it("every command uses a command the engine runs", async () => {
    const { knownCommand } = await import("@/server/statsAi");
    for (const t of Object.values(TESTS)) expect(knownCommand(t.command), t.command).toBe(true);
  });
});
