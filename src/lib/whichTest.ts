/**
 * "Which test should I use?": a short decision tree from the study design to the test,
 * with the command our Statistics Assistant runs, a plain-English request, the effect size,
 * what to check, and the alternative when the data are skewed or the groups are small.
 */

export type Choice = { id: string; label: string; hint?: string };
export type Question = { id: string; text: string; help?: string; choices: Choice[] };
export type Test = {
  id: string;
  name: string;
  why: string;
  command: string;
  ask: string;
  effect: string;
  checks: string[];
  alternative?: { name: string; when: string; command: string };
  guide?: { title: string; href: string };
};

const BLOG = "https://thetruescholars.com";

export const TESTS: Record<string, Test> = {
  ttest: {
    id: "ttest", name: "Independent samples t-test",
    why: "Compares the average of one numeric outcome between two separate groups of people.",
    command: "ttest outcome, by(group)", ask: "Is the average outcome different between the two groups?",
    effect: "Cohen's d (about .2 small, .5 medium, .8 large)",
    checks: ["Equal spread in both groups: Levene's test runs automatically, and Welch's test is used if it fails", "Roughly normal scores, which matters most when groups have fewer than 30 people"],
    alternative: { name: "Mann-Whitney U test", when: "the outcome is ordinal, strongly skewed, or the groups are small", command: "ranksum outcome, by(group)" },
    guide: { title: "Independent samples t-test in SPSS, explained", href: `${BLOG}/independent-samples-t-test-spss/` },
  },
  paired: {
    id: "paired", name: "Paired samples t-test",
    why: "Compares two measurements of the same people, such as before and after.",
    command: "ttest before == after", ask: "Did scores change from before to after?",
    effect: "Cohen's d_z for paired data",
    checks: ["Each person has both measurements", "The differences are roughly normal, which matters most below 30 people"],
    alternative: { name: "Wilcoxon signed-rank test", when: "the differences are skewed or the scale is ordinal", command: "signrank before = after" },
  },
  anova: {
    id: "anova", name: "One-way ANOVA with Tukey comparisons",
    why: "Compares the average of one numeric outcome across three or more separate groups, then shows which groups differ.",
    command: "oneway outcome group, tabulate tukey", ask: "Does the outcome differ across the groups, and which groups differ from each other?",
    effect: "Eta squared and omega squared (.01 small, .06 medium, .14 large)",
    checks: ["Equal spread across groups: Levene's and Bartlett's tests run automatically", "Roughly normal scores within groups", "If spreads differ, use Games-Howell comparisons: oneway outcome group, gameshowell"],
    alternative: { name: "Kruskal-Wallis test with Dunn's comparisons", when: "the outcome is ordinal or strongly skewed", command: "kwallis outcome, by(group) dunn" },
    guide: { title: "Tukey's post hoc test after ANOVA, explained", href: `${BLOG}/tukey-post-hoc-test/` },
  },
  twoway: {
    id: "twoway", name: "Two-way (factorial) ANOVA",
    why: "Tests two grouping variables at once, and whether the effect of one depends on the other (the interaction).",
    command: "anova outcome factorA factorB factorA#factorB", ask: "Do factor A and factor B affect the outcome, and do they interact?",
    effect: "Partial eta squared for each effect",
    checks: ["Equal spread across the combinations of groups", "Enough people in every combination"],
  },
  rmanova: {
    id: "rmanova", name: "Repeated-measures ANOVA",
    why: "Compares three or more measurements of the same people, such as scores at three time points.",
    command: "rmanova time1 time2 time3", ask: "Did scores change across the three time points?",
    effect: "Partial eta squared",
    checks: ["Data in wide format: one column per time point", "Sphericity: Mauchly's test runs automatically, and the Greenhouse-Geisser or Huynh-Feldt correction is applied when it fails"],
    alternative: { name: "Friedman test", when: "the scores are ordinal or strongly skewed", command: "friedman time1 time2 time3" },
    guide: { title: "Repeated-measures ANOVA, explained", href: `${BLOG}/repeated-measures-anova/` },
  },
  chi2: {
    id: "chi2", name: "Chi-square test of independence",
    why: "Tests whether two categorical variables are related, such as gender and choice of programme.",
    command: "tabulate outcome group, row chi2 V", ask: "Is the outcome related to the group?",
    effect: "Cramér's V (depends on table size; about .1 small, .3 medium, .5 large for a 2×2 table)",
    checks: ["Expected counts of at least 5 in most cells: if not, Fisher's exact test is added automatically", "Each person counted once"],
  },
  mcnemar: {
    id: "mcnemar", name: "McNemar's test",
    why: "Compares a yes/no answer given twice by the same people, such as before and after training.",
    command: "mcnemar before after", ask: "Did the share answering yes change from before to after?",
    effect: "The difference in proportions, and the number of people who changed",
    checks: ["Both answers come from the same people", "Fewer than 25 changes: report the exact p-value (given automatically)"],
  },
  pearson: {
    id: "pearson", name: "Pearson correlation",
    why: "Measures how strongly two numeric variables move together in a straight line.",
    command: "pwcorr x y, sig obs", ask: "How strongly are x and y related?",
    effect: "r (.1 small, .3 medium, .5 large)",
    checks: ["A roughly straight-line relationship: look at scatter y x", "No extreme outliers driving the result"],
    alternative: { name: "Spearman correlation", when: "the relationship is curved but consistently up or down, or a variable is ordinal", command: "spearman x y" },
  },
  spearman: {
    id: "spearman", name: "Spearman rank correlation",
    why: "Measures how consistently two ordinal or skewed variables rise or fall together.",
    command: "spearman x y", ask: "Do higher values of x go with higher values of y?",
    effect: "Spearman's rho (.1 small, .3 medium, .5 large)",
    checks: ["Pairs of values from the same people"],
  },
  pcorr: {
    id: "pcorr", name: "Partial correlation",
    why: "Measures the relationship between two variables after removing the influence of others.",
    command: "pcorr y x control1 control2", ask: "How are y and x related once we control for the other variables?",
    effect: "Partial r and semipartial r",
    checks: ["Numeric variables with roughly straight-line relationships"],
  },
  regress: {
    id: "regress", name: "Multiple linear regression",
    why: "Predicts a numeric outcome from several variables at once, showing each one's effect while holding the others constant.",
    command: "regress outcome x1 x2 i.category", ask: "What predicts the outcome, controlling for the other variables?",
    effect: "R squared for the model; b and standardised beta for each predictor",
    checks: ["Constant spread, normal residuals and no strong overlap between predictors: all checked automatically", "Categories entered with i. so each level is compared with a base level"],
    guide: { title: "Hierarchical regression, explained", href: `${BLOG}/hierarchical-regression/` },
  },
  nestreg: {
    id: "nestreg", name: "Hierarchical regression",
    why: "Adds predictors in blocks to see how much each block explains beyond the earlier ones, for example controls first and your key variables second.",
    command: "nestreg: regress outcome (control1 control2) (x1 x2)", ask: "Do x1 and x2 predict the outcome beyond the controls? Report the R squared change.",
    effect: "R squared change (ΔR²) for each block, with its F test",
    checks: ["The same cases in every block (handled automatically)", "The usual regression checks on the final model"],
    guide: { title: "Hierarchical regression, explained", href: `${BLOG}/hierarchical-regression/` },
  },
  logistic: {
    id: "logistic", name: "Binary logistic regression",
    why: "Predicts a yes/no outcome, such as passed or failed, from several variables.",
    command: "logistic outcome x1 x2 i.category", ask: "What predicts whether the outcome happens? Show odds ratios.",
    effect: "Odds ratios for each predictor; pseudo R squared",
    checks: ["Outcome coded 0 and 1", "Model fit: estat gof (Hosmer-Lemeshow)", "Enough events: roughly 10 or more per predictor"],
  },
  ologit: {
    id: "ologit", name: "Ordinal logistic regression",
    why: "Predicts an ordered outcome, such as low, medium, high, from several variables.",
    command: "ologit outcome x1 x2, or", ask: "What predicts a higher category of the outcome?",
    effect: "Odds ratios",
    checks: ["The categories have a natural order"],
  },
  count: {
    id: "count", name: "Poisson or negative binomial regression",
    why: "Predicts a count, such as number of visits or children.",
    command: "nbreg count x1 x2, irr", ask: "What predicts the number of events? Show incidence-rate ratios.",
    effect: "Incidence-rate ratios",
    checks: ["Counts of 0 or more", "Negative binomial handles counts more spread out than Poisson allows"],
  },
  mlogit: {
    id: "mlogit", name: "Multinomial logistic regression",
    why: "Predicts an outcome with three or more unordered categories, such as choice of transport.",
    command: "mlogit outcome x1 x2, rrr", ask: "What predicts which category people choose?",
    effect: "Relative-risk ratios against a base category",
    checks: ["Enough people in every category"],
  },
  kappa: {
    id: "kappa", name: "Cohen's kappa",
    why: "Measures agreement between two raters or coders beyond what chance would give.",
    command: "kap rater1 rater2", ask: "How well do the two raters agree?",
    effect: "Kappa (.41 to .60 moderate, .61 to .80 substantial, above .80 almost perfect)",
    checks: ["Both raters used the same categories", "One row per item rated"],
    guide: { title: "Cohen's kappa, explained", href: `${BLOG}/cohens-kappa/` },
  },
  alpha: {
    id: "alpha", name: "Cronbach's alpha",
    why: "Checks whether the items of a scale measure the same thing consistently.",
    command: "alpha q1-q10, item", ask: "Is my 10-item scale reliable?",
    effect: "Alpha (.70 or higher is usually acceptable)",
    checks: ["Reverse-worded items recoded first", "Items on the same scale"],
  },
  describe: {
    id: "describe", name: "Descriptive statistics",
    why: "Summarises your sample: averages and spread for numeric variables, counts and percentages for categories.",
    command: "tabstat x1 x2, stats(n mean sd min max)", ask: "Describe my sample.",
    effect: "Not applicable",
    checks: ["Missing-value codes such as 99 or 999 set to missing first"],
  },
};

const Q: Record<string, Question> = {
  goal: { id: "goal", text: "What do you want to find out?", choices: [
    { id: "compare", label: "Whether groups or conditions differ", hint: "e.g. men vs women, three teaching methods, before vs after" },
    { id: "relate", label: "Whether two variables are related", hint: "e.g. income and well-being" },
    { id: "predict", label: "What predicts an outcome", hint: "several variables at once" },
    { id: "agree", label: "How reliable a measure is", hint: "agreement between raters, or a scale's consistency" },
    { id: "describe", label: "Just describe my sample", hint: "averages, counts, percentages" },
  ] },
  ctype: { id: "ctype", text: "What kind of outcome are you comparing?", help: "The variable you measure in each group.", choices: [
    { id: "num", label: "A number or score", hint: "e.g. test score, income, age" },
    { id: "ord", label: "A rating or rank, or a very skewed number", hint: "e.g. 1 to 5 agreement, hospital stays" },
    { id: "cat", label: "A category", hint: "e.g. yes/no, pass/fail, region" },
  ] },
  groups: { id: "groups", text: "How many groups or conditions?", choices: [
    { id: "2", label: "Two" }, { id: "3", label: "Three or more" }, { id: "2f", label: "Two grouping variables at once", hint: "e.g. gender and school type" },
  ] },
  design: { id: "design", text: "Are the groups different people, or the same people measured more than once?", choices: [
    { id: "ind", label: "Different people in each group" }, { id: "rep", label: "The same people measured more than once", hint: "before/after, several time points" },
  ] },
  catdesign: { id: "catdesign", text: "Are the answers from different people, or the same people asked twice?", choices: [
    { id: "ind", label: "Different people" }, { id: "rep", label: "The same people, asked twice", hint: "a yes/no answer before and after" },
  ] },
  rtype: { id: "rtype", text: "What kinds of variables are they?", choices: [
    { id: "num", label: "Both numbers or scores" }, { id: "ord", label: "Ratings, ranks or skewed numbers" }, { id: "cat", label: "Both categories" }, { id: "ctrl", label: "Numbers, controlling for other variables" },
  ] },
  ptype: { id: "ptype", text: "What kind of outcome do you want to predict?", choices: [
    { id: "num", label: "A number or score" }, { id: "bin", label: "Yes or no", hint: "e.g. passed, food insecure" }, { id: "ord", label: "Ordered categories", hint: "e.g. low / medium / high" }, { id: "count", label: "A count", hint: "e.g. number of visits" }, { id: "nom", label: "Unordered categories", hint: "e.g. choice of transport" },
  ] },
  blocks: { id: "blocks", text: "Do you want to add predictors in steps?", help: "For example controls first, then your key variables, to see what they add.", choices: [
    { id: "no", label: "No, all at once" }, { id: "yes", label: "Yes, in blocks (hierarchical)" },
  ] },
  rel: { id: "rel", text: "What are you checking?", choices: [
    { id: "raters", label: "Agreement between two raters or coders" }, { id: "scale", label: "Whether scale items hang together" },
  ] },
};

/** Next question, or the test, from the answers given so far. */
export function next(a: Record<string, string>): { question: Question } | { test: Test } {
  const ask = (id: string) => ({ question: Q[id] });
  const done = (id: string) => ({ test: TESTS[id] });
  if (!a.goal) return ask("goal");
  if (a.goal === "describe") return done("describe");
  if (a.goal === "agree") return a.rel ? done(a.rel === "raters" ? "kappa" : "alpha") : ask("rel");
  if (a.goal === "relate") {
    if (!a.rtype) return ask("rtype");
    return done({ num: "pearson", ord: "spearman", cat: "chi2", ctrl: "pcorr" }[a.rtype]!);
  }
  if (a.goal === "predict") {
    if (!a.ptype) return ask("ptype");
    if (a.ptype !== "num") return done({ bin: "logistic", ord: "ologit", count: "count", nom: "mlogit" }[a.ptype]!);
    if (!a.blocks) return ask("blocks");
    return done(a.blocks === "yes" ? "nestreg" : "regress");
  }
  // compare
  if (!a.ctype) return ask("ctype");
  if (a.ctype === "cat") {
    if (!a.catdesign) return ask("catdesign");
    return done(a.catdesign === "rep" ? "mcnemar" : "chi2");
  }
  if (!a.groups) return ask("groups");
  if (a.groups === "2f") return done("twoway");
  if (!a.design) return ask("design");
  const ord = a.ctype === "ord";
  if (a.groups === "2") return a.design === "rep" ? (ord ? swap("paired") : done("paired")) : ord ? swap("ttest") : done("ttest");
  return a.design === "rep" ? (ord ? swap("rmanova") : done("rmanova")) : ord ? swap("anova") : done("anova");
}

/** For ratings and skewed outcomes, recommend the rank-based test and keep the parametric one as the alternative. */
function swap(id: string): { test: Test } {
  const t = TESTS[id];
  const alt = t.alternative!;
  return {
    test: {
      ...t,
      id: `${id}-rank`,
      name: alt.name,
      why: `${t.why.replace(/average of one numeric outcome/, "typical value of a rating or skewed outcome")} It works on ranks, so it doesn't need normal scores.`,
      command: alt.command,
      effect: id === "ttest" ? "r = z / √N (.1 small, .3 medium, .5 large)" : id === "anova" ? "Epsilon squared" : id === "rmanova" ? "Kendall's W" : "r = z / √N",
      checks: ["Observations independent within each comparison", "Similar shapes across groups if you want to talk about medians"],
      alternative: { name: t.name, when: "your outcome is a true score that is roughly normal", command: t.command },
    },
  };
}
