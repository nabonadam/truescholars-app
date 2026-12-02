/** Stata syntax the engine supports: used to tell typed commands from plain English and to colour them. */

export const STATA_COMMANDS = [
  "describe", "codebook", "summarize", "tabulate", "tab1", "tab2", "ttest", "oneway", "anova",
  "correlate", "pwcorr", "spearman", "ranksum", "kwallis", "signrank", "regress", "logit",
  "logistic", "probit", "poisson", "generate", "replace", "recode", "drop", "keep", "rename",
  "label", "mvdecode", "encode", "destring", "list", "count", "mean", "proportion", "ci", "prtest",
  "somersd", "lambda", "egen", "xtile", "sample", "set", "version", "sort", "gsort", "predict", "estat",
  "margins", "marginsplot", "lroc", "swilk", "histogram", "graph", "scatter", "twoway", "clear", "quietly",
  "svyset", "xtset", "xtreg", "mixed", "ologit", "oprobit", "mlogit", "nbreg", "ivregress", "factor", "rotate", "alpha",
  "stset", "stcox", "sts", "sktest", "pnorm", "rvfplot", "avplots", "vif", "hettest", "lookfor",
] as const;

const ABBREV = new Set([
  "d", "de", "des", "desc", "su", "sum", "summ", "ta", "tab", "tabu", "cor", "corr", "reg", "regr",
  "g", "ge", "gen", "ren", "la", "lab", "l", "li", "lis", "by", "bys", "bysort", "hist", "gr", "sc", "tw", "prop", "vers",
]);

/** Real Stata commands the engine doesn't run: still sent to it, so people get a clear explanation. */
const KNOWN_ELSEWHERE = new Set([
  "ssc", "net", "ado", "which", "use", "import", "insheet", "sysuse", "webuse", "save", "saveold", "export", "outsheet",
  "outreg2", "esttab", "putdocx", "putexcel", "asdoc", "kdensity",
  "cd", "display", "di", "local", "global", "foreach", "forvalues", "merge", "append", "reshape",
  "collapse", "svy", "help", "preserve", "restore", "melogit", "meologit", "mepoisson", "xtlogit", "xtprobit", "qreg", "tobit",
  "heckman", "zinb", "zip", "pca", "glm", "sem", "gsem", "streg", "teffects", "arima",
]);

const WORD = /^([a-z][a-z0-9]*)\b/i;

/** True when every command (after comments and line joins are removed) starts with a Stata command (or a by-prefix). */
export function looksLikeStata(input: string): boolean {
  const lines = splitCommands(input).filter((l) => !/^\*\s*Step\s+\d+\s*:/i.test(l));
  if (!lines.length) return false;
  return lines.every((l) => {
    const m = l.match(WORD);
    if (!m) return false;
    const w = m[1].toLowerCase();
    if (KNOWN_ELSEWHERE.has(w) && !/\b(the|my|me|what|how|which|please)\b/i.test(l)) return true;
    if (!(ABBREV.has(w) || (STATA_COMMANDS as readonly string[]).some((c) => c === w || (w.length >= 3 && c.startsWith(w))))) return false;
    // "describe the sample" or "list all women" are English: Stata never has stop-words after the command
    return !/\b(the|my|me|what|how|which|is|are|for|of|between|whether|please|show|plot|chart|draw|versus|against|give|can|could|do|does|run|want|and|with)\b/i.test(l.split(",")[0]);
  });
}

/** Removes a // comment outside quotes (Stata needs it at the line start or after a space). */
function stripInline(line: string): string {
  let q = false;
  for (let i = 0; i < line.length; i++) {
    if (line[i] === '"') q = !q;
    if (!q && line.startsWith("//", i) && (i === 0 || line[i - 1] === " " || line[i - 1] === "\t")) return line.slice(0, i).trimEnd();
  }
  return line.trimEnd();
}

/** Splits a do-file into commands the way Stata reads it: comment lines, /* *\/ and // comments, /// line joins,
 * and #delimit ; blocks. A full analysis's "* Step 2: ..." headings are kept, since they lay out the results.
 * Mirrors stats/engine/dofile.py. */
export function splitCommands(input: string): string[] {
  const text = input.replace(/\r\n/g, "\n").replace(/\/\*[\s\S]*?\*\//g, " ");
  const out: string[] = [];
  const push = (c: string) => {
    const t = c.replace(/\s+/g, " ").trim();
    if (t) out.push(t);
  };
  let semi = false;
  let buf = "";
  for (const raw of text.split("\n")) {
    let line = raw.trim();
    const d = line.match(/^#d(?:e|el|eli|elim|elimi|elimit)?\s+(;|cr)\s*$/i);
    if (d) {
      push(buf);
      buf = "";
      semi = d[1] === ";";
      continue;
    }
    if (!buf.trim() && line.startsWith("*")) {
      if (/^\*\s*Step\s+\d+\s*:/i.test(line)) out.push(line);
      continue;
    }
    line = line.replace(/\s*\/\/\/.*$/, " ///");
    const joined = line.endsWith("///");
    line = stripInline(joined ? line.slice(0, -3) : line);
    if (semi) {
      buf += " " + line;
      while (buf.includes(";")) {
        const i = buf.indexOf(";");
        push(buf.slice(0, i));
        buf = buf.slice(i + 1);
      }
      continue;
    }
    buf += " " + line;
    if (joined) continue;
    push(buf);
    buf = "";
  }
  push(buf);
  return out;
}
