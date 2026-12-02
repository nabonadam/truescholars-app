import { describe, expect, it } from "vitest";
import { looksLikeStata, splitCommands } from "@/lib/stata";

describe("telling Stata from English", () => {
  it("runs typed commands directly", () => {
    for (const s of ["summarize age income", "su income, d", "tab region urban, row chi2", "reg wellbeing age i.educ, robust", "by urban: tab sex", "gen lninc = ln(income)\nregress wellbeing lninc", "* comment\nlogistic food_insecure hhsize", "ssc install kobo2stata", "graph bar (mean) score, over(sex)", "mean income [pw=wt], over(urban)", "margins urban", "egen z = std(age)", "histogram age, normal"]) expect(looksLikeStata(s), s).toBe(true);
  });
  it("sends questions to the assistant", () => {
    for (const s of ["Describe the sample", "Is income different between urban and rural?", "regression of wellbeing on age please", "Compare the means of age", "list all the women", "graph income by region and sex", "mean income of women", "plot age against income"]) expect(looksLikeStata(s), s).toBe(false);
  });
  it("splits a do-file block into commands", () => {
    expect(splitCommands("* note\n\nsu age\n  tab sex  \n// x")).toEqual(["su age", "tab sex"]);
  });
  it("reads do-files the way Stata does", () => {
    expect(splitCommands("* Step 1: Describe\nreg y x1 /// first\n   x2, robust // note\n/* block\nsu y */\nsu y")).toEqual(["* Step 1: Describe", "reg y x1 x2, robust", "su y"]);
    expect(splitCommands('#delimit ;\ntwoway (scatter y x,\n mcolor(gs6)) (lfit y x),\n title("A b") ;\n#delimit cr\nsu y')).toEqual(['twoway (scatter y x, mcolor(gs6)) (lfit y x), title("A b")', "su y"]);
    expect(looksLikeStata("regress y x1 ///\n  x2\nrvfplot, yline(0)\nsktest r")).toBe(true);
  });
});
