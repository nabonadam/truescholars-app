"""Thesis-standard methods: equal-variance tests, partial correlation, paired categorical tests,
agreement, repeated measures, and hierarchical (nested) regression.

robvar y, by(g)                    Levene's test (W0) with the median (W50) and trimmed (W10) versions
pcorr y x1 x2 ...                  partial and semipartial correlations of y with each x
mcnemar var1 var2                  McNemar's test for two paired yes/no measures
kap rater1 rater2                  Cohen's kappa for agreement between two raters
friedman v1 v2 v3 ...              Friedman test for three or more repeated measures (wide data)
rmanova v1 v2 v3 ...               one-way repeated-measures ANOVA with sphericity corrections
nestreg: regress y (x1 x2) (x3)   hierarchical regression: R-squared change for each block
"""

from __future__ import annotations

import math
import re

import numpy as np
import pandas as pd
from scipy import stats as st

from . import fmt
from .data import Dataset, StataError, is_numeric
from .expr import resolve_var
from .result import Result, Table
from .statcmds import level_label, nice, sample
from .syntax import Command, expand_varlist, parse

RULE = "-" * 78


def _p(p: float) -> str:
    return "< .001" if p < 0.001 else "= " + fmt.apa_p(p)


def _numeric(ds: Dataset, vs: list[str]):
    bad = [v for v in vs if not is_numeric(ds.df[v])]
    if bad:
        raise StataError(f"{', '.join(bad)} must be numeric (use encode or destring first)")


# ───────────── robvar ─────────────


def robvar(ds: Dataset, cmd: Command) -> Result:
    y = resolve_var(cmd.args.strip(), ds.df)
    by = cmd.opt("by")
    if not isinstance(by, str):
        raise StataError("use: robvar outcome, by(group)")
    g = resolve_var(by, ds.df)
    _numeric(ds, [y])
    sub = sample(ds, cmd, [y, g])
    levels = sorted(sub[g].dropna().unique())
    groups = [sub.loc[sub[g] == lv, y].astype(float).to_numpy() for lv in levels]
    if len(groups) < 2 or any(len(x) < 2 for x in groups):
        raise StataError(f"{g} needs at least two groups with two or more observations")
    w0, w50 = st.levene(*groups, center="mean"), st.levene(*groups, center="median")
    w10 = st.levene(*groups, center="trimmed", proportiontocut=0.1)
    k, N = len(groups), sum(len(x) for x in groups)
    lines = [f"{'':12} |{'Summary of ' + (ds.label(y) or y):^37}", f"{fmt.name(g)} |        Mean   Std. dev.       Freq.", fmt.rule(13, 37)]
    for lv, x in zip(levels, groups):
        lines.append(f"{fmt.name(level_label(ds, g, lv))} |{fmt.g(x.mean(), 12)}{fmt.g(x.std(ddof=1), 12)}{len(x):>12,}")
    lines += [fmt.rule(13, 37), "",
              f"W0  = {w0.statistic:>9.4f}   df({k - 1}, {N - k})     Pr > F = {w0.pvalue:.4f}",
              f"W50 = {w50.statistic:>9.4f}   df({k - 1}, {N - k})     Pr > F = {w50.pvalue:.4f}",
              f"W10 = {w10.statistic:>9.4f}   df({k - 1}, {N - k})     Pr > F = {w10.pvalue:.4f}",
              "", "W0 is Levene's test (mean-centred). W50 (median, Brown-Forsythe) is more robust when scores are skewed."]
    ok = w0.pvalue >= 0.05
    notes = [] if ok else [f"The group variances differ (Levene's p {_p(w0.pvalue)}). Use Welch's t-test (ttest ..., unequal) for two groups or Games-Howell comparisons (oneway ..., gameshowell) for three or more."]
    note = f"Levene's test: F({k - 1}, {N - k}) = {fmt.apa_num(w0.statistic)}, p {_p(w0.pvalue)}; Brown-Forsythe (median): F = {fmt.apa_num(w50.statistic)}, p {_p(w50.pvalue)}."
    rows = [[level_label(ds, g, lv), f"{len(x):,}", fmt.apa_num(x.mean()), fmt.apa_num(x.std(ddof=1))] for lv, x in zip(levels, groups)]
    return Result(log="\n".join(lines), tables=[Table(f"Equality of variances: {nice(ds, y)} by {nice(ds, g)}", [nice(ds, g), "n", "M", "SD"], rows, note=note)], notes=notes,
                  summary={"test": "Levene's test of equal variances", "F": float(w0.statistic), "df": [k - 1, N - k], "p": float(w0.pvalue), "brown_forsythe_F": float(w50.statistic), "brown_forsythe_p": float(w50.pvalue), "equal_variances": ok})


# ───────────── pcorr ─────────────


def pcorr(ds: Dataset, cmd: Command) -> Result:
    vs = expand_varlist(cmd.args, ds.df)
    if len(vs) < 3:
        raise StataError("use: pcorr y x1 x2 ... (at least one variable to control for)")
    _numeric(ds, vs)
    sub = sample(ds, cmd, vs).astype(float)
    y, xs = vs[0], vs[1:]
    n = len(sub)
    k = len(xs)
    dfree = n - k - 1
    if dfree < 2:
        raise StataError("not enough observations")
    X = np.column_stack([np.ones(n), sub[xs].to_numpy()])
    yv = sub[y].to_numpy()
    resid_y_full = yv - X @ np.linalg.lstsq(X, yv, rcond=None)[0]
    ss_tot = ((yv - yv.mean()) ** 2).sum()
    r2_full = 1 - (resid_y_full**2).sum() / ss_tot
    lines = [f"(obs={n:,})", "", f"Partial and semipartial correlations of {y} with", "", "    Variable |  Partial   Semipartial   Partial   Semipartial   Significance", "             |   Corr.        Corr.      Corr.^2      Corr.^2          Value", RULE]
    rows, out = [], []
    for i, x in enumerate(xs):
        others = [c for c in xs if c != x]
        Z = np.column_stack([np.ones(n)] + ([sub[others].to_numpy()] if others else []))
        ry = yv - Z @ np.linalg.lstsq(Z, yv, rcond=None)[0]
        xv = sub[x].to_numpy()
        rx = xv - Z @ np.linalg.lstsq(Z, xv, rcond=None)[0]
        pr = float(np.corrcoef(ry, rx)[0, 1])
        r2_red = 1 - (ry**2).sum() / ss_tot
        sr = math.copysign(math.sqrt(max(r2_full - r2_red, 0)), pr)
        t = pr * math.sqrt(dfree / (1 - pr**2)) if abs(pr) < 1 else float("inf")
        p = float(2 * st.t.sf(abs(t), dfree))
        lines.append(f"{fmt.name(x)} |{pr:>9.4f}{sr:>13.4f}{pr**2:>11.4f}{sr**2:>13.4f}{p:>16.4f}")
        rows.append([nice(ds, x), fmt.apa_r(pr), fmt.apa_r(sr), fmt.apa_p(p)])
        out.append({"variable": x, "partial_r": pr, "semipartial_r": sr, "p": p})
    lines.append(RULE)
    note = f"N = {n:,}. Partial r: correlation with {nice(ds, y)} after removing the other variables from both. Semipartial r: unique share of {nice(ds, y)} explained. df = {dfree}."
    return Result(log="\n".join(lines), tables=[Table(f"Partial correlations with {nice(ds, y)}", ["Variable", "Partial r", "Semipartial r", "p"], rows, note=note)], summary={"test": "partial correlation", "y": y, "n": n, "df": dfree, "correlations": out})


# ───────────── McNemar ─────────────


def _binary(ds: Dataset, v: str, s: pd.Series):
    vals = sorted(s.dropna().unique())
    if len(vals) != 2:
        raise StataError(f"{v} must have exactly two values (it has {len(vals)})")
    return vals


def mcnemar(ds: Dataset, cmd: Command) -> Result:
    vs = expand_varlist(cmd.args, ds.df)
    if len(vs) != 2:
        raise StataError("use: mcnemar before after (two yes/no measures on the same people)")
    a, b = vs
    sub = sample(ds, cmd, [a, b])
    va, vb = _binary(ds, a, sub[a]), _binary(ds, b, sub[b])
    t = np.array([[((sub[a] == x) & (sub[b] == y)).sum() for y in vb] for x in va])
    n01, n10 = int(t[0, 1]), int(t[1, 0])
    disc = n01 + n10
    chi2 = (n01 - n10) ** 2 / disc if disc else 0.0
    p = float(st.chi2.sf(chi2, 1)) if disc else 1.0
    exact = float(min(1.0, 2 * st.binom.cdf(min(n01, n10), disc, 0.5))) if disc else 1.0
    la = [level_label(ds, a, x) for x in va]
    lb = [level_label(ds, b, y) for y in vb]
    lines = [f"{'':14}|{nice(ds, b)[:22]:^24}|", f"{nice(ds, a)[:13]:>13} |{lb[0][:10]:>11}{lb[1][:10]:>11}  |{'Total':>9}", "-" * 14 + "+" + "-" * 24 + "+" + "-" * 9]
    for i in range(2):
        lines.append(f"{la[i][:13]:>13} |{t[i, 0]:>11,}{t[i, 1]:>11,}  |{t[i].sum():>9,}")
    lines += ["-" * 14 + "+" + "-" * 24 + "+" + "-" * 9, f"{'Total':>13} |{t[:, 0].sum():>11,}{t[:, 1].sum():>11,}  |{t.sum():>9,}", "",
              f"McNemar's chi2(1) = {chi2:>8.2f}    Prob > chi2 = {p:.4f}", f"Exact McNemar significance probability     = {exact:.4f}"]
    pa, pb = t[1].sum() / t.sum(), t[:, 1].sum() / t.sum()
    lines.append(f"Proportion with {lb[1]}: {nice(ds, a)} {pa:.4f}   {nice(ds, b)} {pb:.4f}   difference {pb - pa:+.4f}")
    use_exact = disc < 25
    note = f"McNemar's χ²(1, N = {int(t.sum()):,}) = {fmt.apa_num(chi2)}, p {_p(p)}; exact p {_p(exact)}." + (" Fewer than 25 discordant pairs, so report the exact p-value." if use_exact else "")
    rows = [[la[i], f"{t[i, 0]:,}", f"{t[i, 1]:,}", f"{t[i].sum():,}"] for i in range(2)]
    return Result(log="\n".join(lines), tables=[Table(f"{nice(ds, a)} by {nice(ds, b)} (paired)", [nice(ds, a)] + lb + ["Total"], rows, note=note)],
                  notes=["Fewer than 25 people changed answer, so the exact McNemar p-value is the one to report."] if use_exact else [],
                  summary={"test": "McNemar", "chi2": chi2, "df": 1, "p": p, "exact_p": exact, "discordant": [n01, n10], "n": int(t.sum()), "prop_first": float(pa), "prop_second": float(pb)})


# ───────────── kappa ─────────────


def kap(ds: Dataset, cmd: Command) -> Result:
    vs = expand_varlist(cmd.args, ds.df)
    if len(vs) != 2:
        raise StataError("use: kap rater1 rater2 (one column per rater, same categories)")
    a, b = vs
    sub = sample(ds, cmd, [a, b])
    cats = sorted(set(sub[a].dropna().unique()) | set(sub[b].dropna().unique()))
    k, n = len(cats), len(sub)
    t = np.array([[((sub[a] == x) & (sub[b] == y)).sum() for y in cats] for x in cats], dtype=float)
    po = np.trace(t) / n
    pr, pc = t.sum(1) / n, t.sum(0) / n
    pe = float((pr * pc).sum())
    kappa = (po - pe) / (1 - pe) if pe < 1 else float("nan")
    # standard error under H0 (Fleiss, Cohen & Everitt 1969), as Stata reports
    se0 = math.sqrt(max(pe + pe**2 - float((pr * pc * (pr + pc)).sum()), 0) / (n * (1 - pe) ** 2)) if pe < 1 else float("nan")
    z = kappa / se0 if se0 else float("nan")
    p = float(st.norm.sf(z))
    lines = ["", "             Expected", "Agreement   Agreement     Kappa   Std. err.         Z      Prob>Z", RULE[:68],
             f"{100 * po:>8.2f}%{100 * pe:>11.2f}%{kappa:>10.4f}{se0:>11.4f}{z:>11.2f}{p:>11.4f}"]
    band = "poor" if kappa < 0 else "slight" if kappa <= .2 else "fair" if kappa <= .4 else "moderate" if kappa <= .6 else "substantial" if kappa <= .8 else "almost perfect"
    lines += ["", f"Landis and Koch (1977) would call this {band} agreement."]
    note = f"N = {n:,}. Agreement = {100 * po:.1f}% (expected by chance {100 * pe:.1f}%); Cohen's κ = {fmt.apa_r(kappa)}, z = {fmt.apa_num(z)}, p {_p(p)}."
    return Result(log="\n".join(lines), tables=[Table(f"Agreement between {nice(ds, a)} and {nice(ds, b)}", ["Agreement", "Expected", "κ", "SE", "z", "p"], [[f"{100 * po:.1f}%", f"{100 * pe:.1f}%", fmt.apa_r(kappa), fmt.apa_num(se0, 3), fmt.apa_num(z), fmt.apa_p(p)]], note=note)],
                  summary={"test": "Cohen's kappa", "n": n, "agreement": po, "expected_agreement": pe, "kappa": kappa, "z": z, "p": p, "interpretation": band})


# ───────────── repeated measures (wide data) ─────────────


def _wide(ds: Dataset, cmd: Command, need: int = 3):
    vs = expand_varlist(cmd.args, ds.df)
    if len(vs) < need:
        raise StataError(f"list {need} or more measures of the same people, one column each (wide format)")
    _numeric(ds, vs)
    sub = sample(ds, cmd, vs).astype(float)
    if len(sub) < 3:
        raise StataError("not enough complete cases")
    return vs, sub


def friedman(ds: Dataset, cmd: Command) -> Result:
    vs, sub = _wide(ds, cmd)
    res = st.friedmanchisquare(*[sub[v] for v in vs])
    n, k = len(sub), len(vs)
    ranks = sub[vs].rank(axis=1)
    W = float(res.statistic) / (n * (k - 1))  # Kendall's W
    lines = ["Friedman test for repeated measures", "", "    Measure |  Mean rank    Median", "-" * 13 + "+" + "-" * 22]
    rows = []
    for v in vs:
        lines.append(f"{fmt.name(v)} |{ranks[v].mean():>11.3f}{sub[v].median():>10.3f}")
        rows.append([nice(ds, v), fmt.apa_num(sub[v].median()), fmt.apa_num(ranks[v].mean())])
    lines += ["", f"chi2({k - 1}) = {res.statistic:>8.3f}    Prob > chi2 = {res.pvalue:.4f}", f"Kendall's W = {W:.3f}    (n = {n:,} complete cases)"]
    note = f"Friedman χ²({k - 1}, N = {n:,}) = {fmt.apa_num(float(res.statistic))}, p {_p(float(res.pvalue))}; Kendall's W = {fmt.apa_r(W)}."
    return Result(log="\n".join(lines), tables=[Table("Friedman test", ["Measure", "Mdn", "Mean rank"], rows, note=note)], summary={"test": "Friedman", "chi2": float(res.statistic), "df": k - 1, "p": float(res.pvalue), "kendalls_w": W, "n": n})


def rmanova(ds: Dataset, cmd: Command) -> Result:
    vs, sub = _wide(ds, cmd, need=2)
    Y = sub[vs].to_numpy()
    n, k = Y.shape
    grand = Y.mean()
    ss_time = n * ((Y.mean(0) - grand) ** 2).sum()
    ss_subj = k * ((Y.mean(1) - grand) ** 2).sum()
    ss_tot = ((Y - grand) ** 2).sum()
    ss_err = ss_tot - ss_time - ss_subj
    df_t, df_e = k - 1, (k - 1) * (n - 1)
    ms_t, ms_e = ss_time / df_t, ss_err / df_e
    F = ms_t / ms_e
    p = float(st.f.sf(F, df_t, df_e))
    peta = ss_time / (ss_time + ss_err)
    # sphericity: Mauchly's W and epsilon corrections
    S = np.cov(Y, rowvar=False)
    C = np.linalg.qr(np.vstack([np.ones(k), np.eye(k)[: k - 1] - np.eye(k)[1:k]]).T)[0][:, 1:]  # orthonormal contrasts
    Sc = C.T @ S @ C
    p_ = k - 1
    gg = float(np.trace(Sc) ** 2 / (p_ * np.trace(Sc @ Sc)))
    hf = float(min(1.0, (n * p_ * gg - 2) / (p_ * (n - 1 - p_ * gg))))
    if k > 2:
        W = float(np.linalg.det(Sc) / (np.trace(Sc) / p_) ** p_)
        d = 1 - (2 * p_**2 + p_ + 2) / (6 * p_ * (n - 1))
        chi = -(n - 1) * d * math.log(W) if W > 0 else float("inf")
        mdf = p_ * (p_ + 1) / 2 - 1
        mp = float(st.chi2.sf(chi, mdf))
    else:
        W, chi, mdf, mp = 1.0, 0.0, 0, 1.0
    p_gg, p_hf = float(st.f.sf(F, df_t * gg, df_e * gg)), float(st.f.sf(F, df_t * hf, df_e * hf))
    lines = ["Repeated-measures ANOVA (one within-subject factor)", f"Number of obs = {n:,} people × {k} measures", "", "    Measure |       Mean   Std. dev.", "-" * 13 + "+" + "-" * 24]
    for v in vs:
        lines.append(f"{fmt.name(v)} |{fmt.g(sub[v].mean(), 11)}{fmt.g(sub[v].std(), 12)}")
    lines += ["", "      Source |        SS        df        MS          F    Prob > F", RULE[:68],
              f"{'Measures':>12} |{fmt.g(ss_time, 11)}{df_t:>9}{fmt.g(ms_t, 11)}{F:>11.2f}{p:>11.4f}",
              f"{'Subjects':>12} |{fmt.g(ss_subj, 11)}{n - 1:>9}",
              f"{'Residual':>12} |{fmt.g(ss_err, 11)}{df_e:>9}{fmt.g(ms_e, 11)}", RULE[:68], ""]
    if k > 2:
        lines.append(f"Mauchly's test of sphericity: W = {W:.4f}, chi2({mdf:g}) = {chi:.3f}, p = {mp:.4f}")
    lines += [f"Greenhouse-Geisser epsilon = {gg:.4f}    corrected p = {p_gg:.4f}", f"Huynh-Feldt epsilon        = {hf:.4f}    corrected p = {p_hf:.4f}", f"Partial eta-squared = {peta:.3f}"]
    notes, report = [], ("none", F, df_t, df_e, p)
    if k > 2 and mp < 0.05:
        corr, eps, pc = ("Greenhouse-Geisser", gg, p_gg) if gg < 0.75 else ("Huynh-Feldt", hf, p_hf)
        report = (corr, F, df_t * eps, df_e * eps, pc)
        notes.append(f"Mauchly's test shows sphericity is violated (p {_p(mp)}), so the {corr}-corrected result is the one to report.")
    corr, Fv, d1, d2, pv = report
    note = f"F({fmt.apa_num(d1, 2 if corr != 'none' else 0)}, {fmt.apa_num(d2, 2 if corr != 'none' else 0)}) = {fmt.apa_num(Fv)}, p {_p(pv)}, partial η² = {fmt.apa_r(peta)}" + (f" ({corr} correction)." if corr != "none" else ".")
    # pairwise follow-ups: paired t-tests, Bonferroni
    comps = []
    pairs = k * (k - 1) // 2
    if k > 2:
        lines += ["", "Pairwise comparisons (paired t-tests, Bonferroni-adjusted):"]
        for i in range(k):
            for j in range(i + 1, k):
                d_ = sub[vs[j]] - sub[vs[i]]
                tt = st.ttest_rel(sub[vs[j]], sub[vs[i]])
                padj = min(1.0, float(tt.pvalue) * pairs)
                comps.append({"a": vs[j], "b": vs[i], "diff": float(d_.mean()), "p": padj})
                lines.append(f"  {vs[j]} - {vs[i]}: diff = {d_.mean():.3f}, t({n - 1}) = {tt.statistic:.2f}, adjusted p = {padj:.4f}")
    rows = [[nice(ds, v), fmt.apa_num(sub[v].mean()), fmt.apa_num(sub[v].std())] for v in vs]
    return Result(log="\n".join(lines), tables=[Table("Repeated-measures ANOVA", ["Measure", "M", "SD"], rows, note=note)], notes=notes,
                  summary={"test": "repeated-measures ANOVA", "n": n, "F": Fv, "df": [d1, d2], "p": pv, "correction": corr, "partial_eta2": peta, "checks": {"mauchly_W": W, "mauchly_p": mp, "sphericity_ok": bool(mp >= 0.05), "gg_epsilon": gg, "hf_epsilon": hf}, "comparisons": comps})


# ───────────── nestreg ─────────────


def nestreg(ds: Dataset, text: str) -> Result:
    """nestreg: regress y (block1) (block2) ...  -> each block's R-squared change on a common sample."""
    m = re.match(r"^\s*(regress|reg|regr|regre|regres|logit|logistic)\s+(\S+)\s+(.*?)\s*(?:,\s*(.*))?$", text, re.I | re.S)
    if not m:
        raise StataError("use: nestreg: regress y (x1 x2) (x3 x4)")
    est, y, rest, opts = m.group(1).lower(), m.group(2), m.group(3), m.group(4) or ""
    blocks = re.findall(r"\(([^()]*)\)", rest)
    if len(blocks) < 2 or re.sub(r"\([^()]*\)", "", rest).strip():
        raise StataError("put every block of predictors in brackets: nestreg: regress y (x1 x2) (x3 x4)")
    if est.startswith("log"):
        raise StataError("nestreg works with regress here; for logistic models compare blocks with: logit y x1 x2 x3 then test x3")
    from .run import run_line

    all_vars = []
    for b in blocks:
        for tok in b.split():
            v = re.sub(r"^(i|c|ib\d+|ib\(\w+\))\.", "", tok).split("#")[0]
            if v and v not in all_vars:
                all_vars.append(v)
    cond = " & ".join(f"!missing({v})" for v in [y] + all_vars)
    lines, rows, steps, prev_r2, prev_k = [], [], [], 0.0, 0
    outputs = []
    terms: list[str] = []
    n = None
    for i, b in enumerate(blocks, 1):
        terms += b.split()
        line = f"regress {y} {' '.join(terms)} if {cond}" + (f", {opts}" if opts else "")
        r = run_line(ds, line)
        s = r.summary
        n = s.get("n", n)
        r2 = float(s.get("r2"))
        k = int(s["df"][0])
        df_r = int(n) - k - 1
        dr2 = r2 - prev_r2
        dk = k - prev_k
        Fc = (dr2 / dk) / ((1 - r2) / df_r) if dk > 0 and r2 < 1 else float("nan")
        pc = float(st.f.sf(Fc, dk, df_r)) if dk > 0 else float("nan")
        steps.append({"block": i, "added": b.split(), "r2": r2, "r2_change": dr2, "F_change": Fc, "df": [dk, df_r], "p": pc, "adj_r2": s.get("adj_r2")})
        outputs.append(f"Block {i}: {' '.join(b.split())}\n\n{r.log}")
        rows.append([str(i), ", ".join(nice(ds, re.sub(r'^(i|c)\.', '', t)) for t in b.split()), fmt.apa_r(r2), fmt.apa_r(dr2), fmt.apa_num(Fc), f"{dk}, {df_r}", fmt.apa_p(pc)])
        prev_r2, prev_k = r2, k
        final = {"r2": r2, "adj_r2": s.get("adj_r2"), "F": s.get("F"), "df": s.get("df"), "p": s.get("p_F"), "coefs": s.get("coefs")}
    lines.append("\n\n".join(outputs))
    lines += ["", f"  Block |       F   Block df   Residual df   Pr > F      R2    Change in R2", "-" * 74]
    for s in steps:
        lines.append(f"{s['block']:>7} |{s['F_change']:>8.2f}{s['df'][0]:>11}{s['df'][1]:>14}{s['p']:>9.4f}{s['r2']:>8.4f}{s['r2_change']:>16.4f}")
    lines.append("-" * 74)
    note = f"N = {n:,} (the same cases in every block). ΔR² is the extra share of {nice(ds, y)} explained by each block; its F test asks whether that gain is more than chance."
    return Result(log="\n".join(lines), tables=[Table(f"Hierarchical regression predicting {nice(ds, y)}", ["Block", "Predictors added", "R²", "ΔR²", "F change", "df", "p"], rows, note=note)],
                  summary={"test": "hierarchical regression (nestreg)", "y": y, "n": n, "blocks": steps, "final_model": final})
