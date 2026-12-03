/**
 * Custom analysts: dedicated, step-by-step workflows inside the Statistics Assistant, each for people who already
 * know which analysis they want. Each one is shown on the tool page before anyone uploads.
 */

export type Analyst = {
  slug: string;
  name: string;
  short: string; // one line for the card
  forWho: string;
  stages: { title: string; text: string }[];
  outputs: string[];
  status: "live" | "soon";
};

export const ANALYSTS: Analyst[] = [
  {
    slug: "ols",
    name: "OLS analyst",
    short: "Linear regression from research question to write-up, one approved step at a time.",
    forWho: "For students and researchers who know they want an OLS (linear) regression: a thesis, a course paper, a journal article, a client report or a policy brief.",
    stages: [
      { title: "Question and measurement", text: "Your research question, outcome and predictors. You confirm each variable's level of measurement, reference group and hypothesis. A yes/no outcome is turned away from OLS." },
      { title: "Inspect the data", text: "The codebook and raw distributions, with missing-data codes flagged before anything changes." },
      { title: "Prepare variables", text: "Missing codes, impossible values, dummies, collapsed or reversed categories, additive indexes with Cronbach's alpha, logs and new measures, always in new variables." },
      { title: "Describe", text: "Table 1 on the analytic sample, with the statistics and graph each level of measurement calls for." },
      { title: "Bivariate tests", text: "Each predictor against the outcome with the test its level calls for (t-test, ANOVA or Pearson's r), and why that test." },
      { title: "Build the models", text: "Table 2 correlations, then the bivariate, main-effects and interaction models side by side, with what the controls changed." },
      { title: "Diagnostics", text: "Multicollinearity, influential cases, heteroskedasticity and normality on the main-effects model, each with a graph and a formal test. You choose the remedies." },
      { title: "Final model and report", text: "Table 3 in publication format, the interpretation of every significant result, a diagnostics paragraph, a plain-language summary and likely reviewer questions." },
    ],
    outputs: ["Three APA tables (Word and PNG)", "Diagnostic graphs", "Results, diagnostics and methods text you can edit", "A do-file that reruns everything in Stata", "A Word report"],
    status: "live",
  },
];

export const analyst = (slug: string) => ANALYSTS.find((a) => a.slug === slug && a.status === "live") ?? null;
