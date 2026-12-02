"""The OLS analyst: a fixed, taught workflow for linear regression (SO 8273 phases A-H).

Every step turns the user's decisions (the spec) into Stata commands, runs them in the engine, and
builds the tables and the text from the engine's own numbers. Nothing here is written by an AI:
the tables are code, the interpretations are the course's templates filled with the model's values,
and a result is only interpreted when it passes the significance gate.

The spec (decided by the user, stage by stage):
    dv            the outcome (analysis variable name)
    vars          [{name, label, level, role, base, asContinuous, values}]  - IVs as entered
                  level: binary | nominal | ordinal | interval ; role: focal | control
    interaction   {"x": name, "z": name} or None (the moderation the question asks about)
    sampleIf      the analytic-sample condition (e.g. "hispanic<=1"), or ""
    weight        {"var": name, "kind": "pw"} or None
    alpha         .05 by default
    vifCut        10 (common) or 5 (stricter)
    remedies      {"robust": bool, "dropInfluential": bool}
    labels        {var: readable label} for tables and text
"""

from __future__ import annotations

import math
import re

import numpy as np
import pandas as pd
from scipy import stats as st

from .data import Dataset, StataError, is_numeric
from .run import run_commands

MISSING_WORDS = re.compile(
    r"refus|don.?t know|\bdk\b|inapplicable|not asked|no answer|missing|skipp|legitimate skip|\bn/?a\b|breakoff|"
    r"interview (?:break|ended)|not applicable|no post|error|incomplete|technical|restricted|suppressed|unknown",
    re.I,
)
ORDER_WORDS = re.compile(
    r"strongly|somewhat|very|extremely|not at all|slightly|moderately|agree|disagree|never|rarely|sometimes|often|always|"
    r"less|more|lower|higher|high|low|poor|fair|good|excellent|grade|school|degree|college|primary|secondary|"
    r"\d+\s*[-–]\s*\d+|under|over|least|most|liberal|conservative|democrat|republican|weak|strong",
    re.I,
)


# ───────────────────────── A. measurement ─────────────────────────


def profile(ds: Dataset, names: list[str]) -> list[dict]:
    """For each variable: its values and labels, likely missing-data codes, and a suggested level of
    measurement with the reason. The user confirms or changes every level."""
    out = []
    for v in names:
        if v not in ds.df.columns:
            raise StataError(f"variable {v} not found")
        s = ds.df[v]
        labels = ds.value_labels.get(v) or {}
        item: dict = {"name": v, "label": ds.label(v), "numeric": bool(is_numeric(s)), "nonmissing": int(s.notna().sum()), "labelSet": (ds.settings.get("label_names") or {}).get(v)}
        if not item["numeric"]:
            item.update(suggested="nominal", reason="It holds text, so it is a set of categories (it needs to be encoded as numbers first).", values=[], missingCodes=[], distinct=int(s.nunique()))
            out.append(item)
            continue
        x = s.dropna().astype(float)
        codes = sorted({float(k) for k, lab in labels.items() if isinstance(k, (int, float)) and MISSING_WORDS.search(str(lab))} | {float(c) for c in x.unique() if c < 0})
        valid = x[~x.isin(codes)]
        distinct = int(valid.nunique())
        item.update(distinct=distinct, min=float(valid.min()) if len(valid) else None, max=float(valid.max()) if len(valid) else None)
        counts = x.value_counts().sort_index()
        if len(counts) <= 15 or labels:
            item["values"] = [{"value": _num(k), "label": ds.value_label(v, k) if (labels and ds.value_label(v, k) != _txt(k)) else "", "n": int(c), "missingCode": float(k) in codes} for k, c in list(counts.items())[:40]]
        else:
            item["values"] = []
        item["missingCodes"] = [{"value": _num(c), "label": ds.value_label(v, c) if labels else "", "n": int((x == c).sum())} for c in codes]
        integer = bool(len(valid)) and bool(np.all(np.mod(valid, 1) == 0))
        lab_text = " ".join(str(labels.get(int(k), labels.get(k, ""))) for k in valid.unique()[:20]) if integer else ""
        if distinct <= 1:
            sug, why = "constant", "It has only one valid value, so it can't explain anything."
        elif distinct == 2:
            sug, why = "binary", "It has two valid values: a yes/no or two-group variable."
        elif integer and distinct <= 10 and labels:
            if ORDER_WORDS.search(lab_text):
                sug, why = "ordinal", f"{distinct} labelled categories whose labels run in an order."
            else:
                sug, why = "nominal", f"{distinct} labelled categories with no clear order."
        elif integer and distinct <= 10:
            sug, why = "ordinal", f"{distinct} whole-number values without labels: check whether they are ordered categories or counts."
        else:
            sug, why = "interval", f"{distinct} different numeric values: a measured quantity."
        item.update(suggested=sug, reason=why)
        out.append(item)
    return out


def ols_allowed(level: str, distinct: int | None) -> tuple[bool, str]:
    """Can this variable be the outcome of an OLS regression? (Phase A: 'Can OLS be used?')"""
    if level == "interval":
        return True, "An interval/ratio outcome: OLS fits."
    if level == "ordinal" and (distinct or 0) >= 5:
        return True, f"An ordinal scale with {distinct} points can be treated as continuous; say so in the methods."
    if level == "binary":
        return False, "A yes/no outcome needs a logistic regression, not OLS."
    if level == "nominal":
        return False, "Unordered categories can't be the outcome of OLS (a multinomial model is needed)."
    if level == "constant":
        return False, "The outcome has only one value."
    return False, "An ordinal outcome with few points is not suited to OLS (an ordered logit is)."


# ───────────────────────── C. preparation ─────────────────────────

NAME_OK = re.compile(r"^[A-Za-z_][A-Za-z0-9_]{0,31}$")


def _q(text: str) -> str:
    return str(text).replace('"', "'")[:80]


def prepare_commands(ds: Dataset, items: list[dict]) -> list[str]:
    """Phase C, the course's way: never overwrite the original; build a new variable, label it, and check it
    against the original with tabulate (or summarize for many values).
    item: {name, label, missing: [codes], dummy: {newName, group1: [values], group0: [values], label1, label0} | None,
           newName (for a missing-code recode)}"""
    cmds: list[str] = []
    for it in items:
        src = it["name"]
        if src not in ds.df.columns:
            raise StataError(f"variable {src} not found")
        label = _q(it.get("label") or ds.label(src) or src)
        many = int(ds.df[src].nunique()) > 12
        d = it.get("dummy")
        if d:
            new = d["newName"]
            if not NAME_OK.match(new):
                raise StataError(f"{new} is not a valid Stata name")
            g1 = [_txt(v) for v in d["group1"]]
            g0 = [_txt(v) for v in d["group0"]]
            if not g1 or not g0 or set(g1) & set(g0):
                raise StataError(f"{src}: choose which values are the group (1) and which are the reference (0), with no value in both")
            cmds += [
                f"generate {new} =.",
                f"replace {new} = 1 if " + " | ".join(f"{src}=={v}" for v in g1),
                f"replace {new} = 0 if " + " | ".join(f"{src}=={v}" for v in g0),
                f'label define {new}_lbl 0 "{_q(d.get("label0") or "Reference")}" 1 "{_q(d.get("label1") or "Group")}"',
                f"label values {new} {new}_lbl",
                f'label variable {new} "{label}"',
                f"tabulate {src} {new}" + (", missing" if not many else ""),
            ]
            continue
        codes = [_txt(c) for c in it.get("missing") or []]
        if codes:
            new = it.get("newName") or f"{src}_r"
            if not NAME_OK.match(new):
                raise StataError(f"{new} is not a valid Stata name")
            cmds.append(f"recode {src} ({' '.join(codes)}=.), gen({new})")
            lset = (ds.settings.get("label_names") or {}).get(src)
            if lset:
                cmds.append(f"label values {new} {lset}")
            cmds.append(f'label variable {new} "{label}"')
            cmds.append(f"summarize {src} {new}" if many else f"tabulate {src} {new}, missing")
    return cmds


# ───────────────────────── terms and models ─────────────────────────


def _label(spec: dict, v: str, ds: Dataset | None = None) -> str:
    lab = (spec.get("labels") or {}).get(v) or (ds.label(v) if ds is not None else "") or v
    return lab[:1].upper() + lab[1:]


def _var(spec: dict, name: str) -> dict:
    for v in spec["vars"]:
        if v["name"] == name:
            return v
    raise StataError(f"{name} is not one of the model's variables")


def is_categorical(v: dict) -> bool:
    return v["level"] == "nominal" or (v["level"] == "ordinal" and not v.get("asContinuous", True))


def term(v: dict, in_interaction: bool = False) -> str:
    """How a variable enters regress (Phase C 'continuous vs categorical treatment')."""
    if is_categorical(v):
        base = v.get("base")
        return f"ib{_txt(base)}.{v['name']}" if base is not None else f"i.{v['name']}"
    if v["level"] == "binary":
        base = v.get("base")
        if in_interaction:
            return f"ib{_txt(base)}.{v['name']}" if base not in (None, 0) else f"i.{v['name']}"
        return v["name"]
    return f"c.{v['name']}" if in_interaction else v["name"]


def rhs(spec: dict, interaction: bool) -> str:
    """The right-hand side. The interaction pair keeps its c./i. prefixes in every model, as the course
    wrote them (c.generation i.hispanic, then c.generation##i.hispanic)."""
    it = spec.get("interaction")
    pair = (it["x"], it["z"]) if it else ()
    parts = []
    if it and interaction:
        parts.append(f"{term(_var(spec, it['x']), True)}##{term(_var(spec, it['z']), True)}")
    for v in spec["vars"]:
        if v["name"] in pair:
            if not interaction:
                parts.append(term(v, True))
            continue
        parts.append(term(v))
    return " ".join(parts)


def weight_txt(spec: dict, for_regress: bool) -> str:
    w = spec.get("weight")
    if not w or not w.get("var"):
        return ""
    kind = w.get("kind", "pw")
    if for_regress:
        return f" [{kind}={w['var']}]"
    return f" [aw={w['var']}]"


def cond(spec: dict, extra: str = "") -> str:
    parts = [p for p in [spec.get("sampleIf", "").strip(), extra] if p]
    return (" if " + " & ".join(f"({p})" if ("|" in p and len(parts) > 1) else p for p in parts)) if parts else ""


def model_cmd(spec: dict, which: str, quietly: bool = False, final: bool = False) -> str:
    """bivariate | main | interaction | final"""
    dv = spec["dv"]
    if which == "bivariate":
        focal = [v for v in spec["vars"] if v.get("role") == "focal"] or spec["vars"][:1]
        body = f"{dv} {term(focal[0])}"
    else:
        body = f"{dv} {rhs(spec, interaction=which in ('interaction', 'final') and bool(spec.get('interaction')))}"
    extra = "cooksd<=1" if final and (spec.get("remedies") or {}).get("dropInfluential") else ""
    w = weight_txt(spec, True) if which != "diagnostic" else ""
    robust = ", robust" if final and (spec.get("remedies") or {}).get("robust") and "[pw=" not in w else ""
    return f"{'quietly ' if quietly else ''}regress {body}{cond(spec, extra)}{w}{robust}"


def diag_cmd(spec: dict) -> str:
    """The main-effects model the diagnostics run on: no ##, no weights (Phase G)."""
    return f"quietly regress {spec['dv']} {rhs(spec, interaction=False)}{cond(spec)}"


# ───────────────────────── running ─────────────────────────


def _run(ds: Dataset, commands: list[str]) -> list[dict]:
    res = run_commands(ds, commands)
    bad = [r for r in res if not r["ok"]]
    if bad:
        raise StataError(f"{bad[0]['command']}: {bad[0]['error']}")
    return res


def _by(res: list[dict], prefix: str) -> dict | None:
    for r in res:
        if r["command"].startswith(prefix):
            return r
    return None


def analytic_vars(spec: dict) -> list[str]:
    return [spec["dv"]] + [v["name"] for v in spec["vars"]]


def corr_ivs(spec: dict) -> list[str]:
    """Predictors a Pearson correlation means something for: interval, ordinal treated as continuous, and binary.
    Categories with no order (or entered as categories) are left out; their VIFs still cover multicollinearity."""
    return [v["name"] for v in spec["vars"] if not is_categorical(v)]


def _corr_note(spec: dict, ds: Dataset | None = None) -> str:
    left = [v["name"] for v in spec["vars"] if is_categorical(v)]
    return f" {', '.join(_label(spec, n, ds) for n in left)} {'is' if len(left) == 1 else 'are'} categorical with more than two groups and not shown." if left else ""


# ───────────────────────── D. describe ─────────────────────────


def describe_commands(spec: dict) -> list[str]:
    """Phase D on the analytic sample: the cases that enter the model (listwise), marked once."""
    cont = [v["name"] for v in spec["vars"] if not is_categorical(v) and v["level"] != "binary"]
    cats = [v["name"] for v in spec["vars"] if is_categorical(v) or v["level"] == "binary"]
    w = weight_txt(spec, False)
    cmds = [f"quietly regress {spec['dv']} {rhs(spec, interaction=False)}{cond(spec)}", "capture drop analytic", "generate analytic = e(sample)"]
    cmds.append(f"summarize {' '.join([spec['dv']] + cont)} if analytic==1, detail")
    for c in cats:
        cmds.append(f"tabulate {c} if analytic==1{w}")
    cmds.append(f"histogram {spec['dv']} if analytic==1, normal")
    return cmds


def table1(ds: Dataset, spec: dict) -> dict:
    """Table 1 (APA): Variable · N · Mean · SD · Median · Frequency (%) on the analytic sample."""
    df = ds.df[ds.df["analytic"] == 1] if "analytic" in ds.df.columns else ds.df.dropna(subset=analytic_vars(spec))
    rows, groups = [], []
    order = [{"name": spec["dv"], "level": "interval"}] + spec["vars"]
    for v in order:
        name = v["name"]
        s = df[name].astype(float)
        if is_categorical(v) or v["level"] == "binary":
            groups.append(len(rows))
            rows.append([_label(spec, name, ds), "", "", "", "", ""])
            counts = s.value_counts().sort_index()
            for val, n in counts.items():
                rows.append([f"    {ds.value_label(name, val)}", "", "", "", "", f"{int(n):,} ({100 * n / len(s):.1f})"])
        else:
            rows.append([_label(spec, name, ds), f"{len(s):,}", f"{s.mean():.2f}", f"{s.std(ddof=1):.2f}", f"{s.median():.2f}", ""])
    n = len(df)
    return {
        "title": "Table 1. Descriptive Statistics",
        "columns": ["Variable", "N", "M", "SD", "Mdn", "Frequency (%)"],
        "rows": rows,
        "note": f"Note. Analytic sample, N = {n:,} (cases with valid values on every model variable{', ' + spec['sampleIf'] if spec.get('sampleIf') else ''}). Unweighted.",
        "groups": groups,
    }


# ───────────────────────── E. bivariate screening ─────────────────────────


def screen_test(dv_level: str, v: dict, k_groups: int) -> dict:
    """The Phase E table: the DV's and the IV's levels pick the test."""
    lvl = v["level"]
    if lvl == "binary" or k_groups == 2:
        return {"test": "ttest", "why": f"{v['name']} has two groups and the outcome is interval, so a two-sample t-test compares the two means."}
    if is_categorical(v) or lvl in ("nominal", "ordinal"):
        return {"test": "anova", "why": f"{v['name']} has {k_groups} groups and the outcome is interval, so a one-way ANOVA tests whether the group means differ."}
    return {"test": "pwcorr", "why": f"{v['name']} and the outcome are both interval, so Pearson's r measures their linear relationship."}


def screen_commands(ds: Dataset, spec: dict) -> list[tuple[dict, str, dict]]:
    out = []
    dv = spec["dv"]
    w = weight_txt(spec, False)
    for v in spec["vars"]:
        k = int(ds.df.loc[ds.df.get("analytic", pd.Series(1, index=ds.df.index)) == 1, v["name"]].nunique())
        t = screen_test("interval", v, k)
        if v.get("test") in ("ttest", "anova", "pwcorr"):
            t = {**t, "test": v["test"], "why": t["why"] if v["test"] == t["test"] else f"You chose {v['test']} for {v['name']}."}
        if t["test"] == "ttest":
            c = f"ttest {dv} if analytic==1, by({v['name']})"
        elif t["test"] == "anova":
            c = f"anova {dv} {v['name']} if analytic==1"
        else:
            c = f"pwcorr {dv} {v['name']} if analytic==1, sig obs"
        mean_tab = f"tabulate {v['name']} if analytic==1{w}, summarize({dv})" if t["test"] != "pwcorr" else None
        out.append((v, c, {**t, "meanTable": mean_tab}))
    return out


def screen_results(ds: Dataset, spec: dict, plan: list[tuple[dict, str, dict]], res: list[dict]) -> dict:
    alpha = float(spec.get("alpha", 0.05))
    dv = _label(spec, spec["dv"], ds)
    rows, sentences = [], []
    for v, c, t in plan:
        r = _by(res, c)
        sm = (r or {}).get("summary") or {}
        name = _label(spec, v["name"], ds)
        if t["test"] == "ttest":
            # Stata's ttest, by() prints the equal-variance test unless asked for unequal: report that one
            stat, df_, p = sm.get("pooled_t", sm.get("t")), sm.get("pooled_df", sm.get("df")), sm.get("pooled_p", sm.get("p"))
            means = sm.get("means") or []
            groups = sm.get("groups") or []
            txt = f"t({_int(df_)}) = {_f2(stat)}"
            detail = ", ".join(f"{g}: M = {m:.2f}" for g, m in zip(groups, means))
        elif t["test"] == "anova":
            eff = (sm.get("effects") or [{}])[0]
            stat, p, dfs = eff.get("F_value"), eff.get("p_value"), eff.get("df")
            txt = f"F({_int(dfs[0]) if dfs else '?'}, {_int(dfs[1]) if dfs else '?'}) = {_f2(stat)}" if dfs else f"F = {_f2(stat)}"
            detail = ""
        else:
            pair = (sm.get("pairs") or [{}])[0]
            stat, p = pair.get("r"), pair.get("p")
            txt = f"r({_int((pair.get('n') or 0) - 2)}) = {_r(stat)}"
            detail = ""
        sig = p is not None and p <= alpha
        rows.append([name, {"ttest": "Two-sample t-test", "anova": "One-way ANOVA", "pwcorr": "Pearson's r"}[t["test"]], txt, _p(p), "Yes" if sig else "No"])
        if sig:
            sentences.append(f"{name}: the null hypothesis of no relationship with {dv.lower() if dv.isupper() is False else dv} was rejected, {txt}, p {_pfull(p)}." + (f" ({detail})" if detail else ""))
        else:
            sentences.append(f"{name}: not significant ({txt}, p {_pfull(p)}); we fail to reject the null hypothesis.")
    table = {"title": "Table S1. Bivariate Tests with " + dv, "columns": ["Independent variable", "Test", "Statistic", "p", f"Significant (α = {_alpha(alpha)})"], "rows": rows, "note": "Note. Each test uses the analytic sample.", "groups": []}
    return {"table": table, "sentences": sentences}


# ───────────────────────── F. models ─────────────────────────


def models_commands(spec: dict) -> list[str]:
    ivs = corr_ivs(spec)
    cmds = [f"pwcorr {spec['dv']} {' '.join(ivs)} if analytic==1, sig", model_cmd(spec, "bivariate"), model_cmd(spec, "main")]
    if spec.get("interaction"):
        cmds.append(model_cmd(spec, "interaction"))
    return cmds


def table2(ds: Dataset, spec: dict) -> dict:
    """Table 2: lower-triangle correlations of the DV and all IVs with stars (analytic sample)."""
    names = [spec["dv"]] + corr_ivs(spec)
    df = ds.df[ds.df["analytic"] == 1][names].astype(float) if "analytic" in ds.df.columns else ds.df[names].dropna().astype(float)
    rows = []
    for i, a in enumerate(names):
        row = [f"{i + 1}. {_label(spec, a, ds)}"]
        for j, b in enumerate(names):
            if j < i:
                pair = df[[a, b]].dropna()
                r, p = st.pearsonr(pair[a], pair[b]) if len(pair) > 2 and pair[a].std() > 0 and pair[b].std() > 0 else (float("nan"), float("nan"))
                row.append(f"{_r(r)}{_stars(p)}")
            elif j == i:
                row.append("—")
            else:
                row.append("")
        rows.append(row)
    return {"title": "Table 2. Correlations Among Model Variables", "columns": ["Variable"] + [str(i + 1) for i in range(len(names))], "rows": rows, "note": f"Note. Pearson correlations, analytic sample (N = {len(df):,}).{_corr_note(spec, ds)} *p < .05, **p < .01, ***p < .001.", "groups": []}


def coef_rows(ds: Dataset, spec: dict, summary: dict, e: dict) -> list[dict]:
    """Each estimated coefficient with its Stata name, readable label and kind, from the engine's own output."""
    from .olsdiag import _col_names

    names = _col_names(ds, e)
    out = []
    for i, (stata_name, c) in enumerate(zip(names, summary["coefs"][:-1])):
        group, lab = (e["keep"][i][0], e["keep"][i][1])
        out.append({"stata": stata_name, "group": group, "level": lab, "b": c["b"], "se": c["se"], "t": c["t"], "p": c["p"], "label": _term_label(ds, spec, stata_name)})
    return out


def _term_label(ds: Dataset, spec: dict, stata_name: str) -> str:
    parts = []
    for p in stata_name.split("#"):
        m = re.match(r"^(?:c\.)?([A-Za-z_]\w*)$", p)
        if m:
            parts.append(_label(spec, m.group(1), ds))
            continue
        m = re.match(r"^(\d+(?:\.\d+)?)[bo]?\.([A-Za-z_]\w*)$", p)
        if m:
            var, val = m.group(2), float(m.group(1))
            v = next((x for x in spec["vars"] if x["name"] == var), None)
            if v and v["level"] == "binary":
                parts.append(_label(spec, var, ds))
            else:
                parts.append(f"{_label(spec, var, ds)}: {ds.value_label(var, val)}")
            continue
        parts.append(p)
    return " × ".join(parts)


def fit(ds: Dataset, cmd: str) -> tuple[dict, dict, list[dict]]:
    res = _run(ds, [cmd])
    sm = res[0]["summary"]
    return sm, ds.last_est, res


def table3(models: list[dict], title: str, robust: bool, mode: str = "course") -> dict:
    """The instructor's format: b with stars, SE in parentheses beneath, leading zeros, no intercept row,
    N and R² at the bottom, and the Note."""
    order: list[str] = []
    labels: dict[str, str] = {}
    for m in models:
        for c in m["coefs"]:
            if c["stata"] not in order:
                order.append(c["stata"])
                labels[c["stata"]] = c["label"]
    rows = []
    for key in order:
        b_row, se_row = [labels[key]], [""]
        for m in models:
            c = next((x for x in m["coefs"] if x["stata"] == key), None)
            b_row.append(f"{_lead(c['b'])}{_stars(c['p'])}" if c else "")
            se_row.append(f"({_lead(c['se'])})" if c else "")
        rows += [b_row, se_row]
    rows.append(["N"] + [f"{m['n']:,}" for m in models])
    rows.append(["R²"] + [_r3(m["r2"]) for m in models])
    se_kind = "Robust standard errors" if robust else "Standard errors"
    cols = ["Variable"] + (["Model 1"] if len(models) == 1 else [m.get("name", f"Model {i + 1}") for i, m in enumerate(models)])
    return {"title": title, "columns": cols, "rows": rows, "note": f"Note. {se_kind} in parentheses; *p<.05, **p<.01, ***p<.001.", "groups": []}


def model_summary(ds: Dataset, spec: dict, cmd: str, name: str) -> dict:
    sm, e, res = fit(ds, cmd)
    return {"name": name, "command": cmd, "n": sm["n"], "r2": sm["r2"], "adj_r2": sm["adj_r2"], "F": sm["F"], "df": sm["df"], "p_F": sm["p_F"], "robust": bool(sm.get("robust")), "coefs": coef_rows(ds, spec, sm, e), "result": res[0]}


# ───────────────────────── G. diagnostics ─────────────────────────


def diagnose_commands(spec: dict) -> list[str]:
    ivs = corr_ivs(spec)
    q = diag_cmd(spec)
    cmds = ([f"pwcorr {' '.join(ivs)} if analytic==1, sig"] if len(ivs) >= 2 else []) + [
        q, "vif",
        q, "avplots", "capture drop cooksd", "predict cooksd, cooksd", "summarize cooksd", "list cooksd if cooksd>1 & cooksd<.",
        q, "rvfplot, yline(0)", "hettest",
        q, "capture drop residuals", "predict residuals, r", "histogram residuals, normal", "pnorm residuals", "sktest residuals",
    ]
    if spec.get("mode") != "course":
        cmds += [q, "estat ovtest"]
    return cmds


def diagnose(ds: Dataset, spec: dict, res: list[dict]) -> dict:
    """Each check's numbers and verdict against its stated cut-off, and the remedy the course prescribes."""
    alpha = float(spec.get("alpha", 0.05))
    vif_cut = float(spec.get("vifCut", 10))
    ivs = corr_ivs(spec)
    sub = ds.df[ds.df["analytic"] == 1][ivs].astype(float)
    pairs = []
    for i, a in enumerate(ivs):
        for b in ivs[i + 1 :]:
            p = sub[[a, b]].dropna()
            if len(p) > 2 and p[a].std() > 0 and p[b].std() > 0:
                pairs.append((abs(float(np.corrcoef(p[a], p[b])[0, 1])), a, b, float(np.corrcoef(p[a], p[b])[0, 1])))
    top = max(pairs) if pairs else (0.0, "", "", 0.0)
    vifs = (_by(res, "vif") or {}).get("summary", {}).get("vif", {})
    max_vif = max(vifs.values()) if vifs else float("nan")
    max_name = max(vifs, key=vifs.get) if vifs else ""
    multi_bad = top[0] > 0.8 or (max_vif == max_vif and max_vif > vif_cut)
    cd = ds.df["cooksd"].dropna()
    n_model = int(cd.count())
    over1 = int((cd > 1).sum())
    over4n = int((cd > 4 / n_model).sum()) if n_model else 0
    het = (_by(res, "hettest") or {}).get("summary", {})
    sk = ((_by(res, "sktest") or {}).get("summary", {}).get("results") or {}).get("residuals", {})
    ov = (_by(res, "estat ovtest") or {}).get("summary") if spec.get("mode") != "course" else None
    checks = [
        {
            "key": "multicollinearity",
            "title": "Multicollinearity",
            "method": "Correlation matrix of the independent variables and variance inflation factors (VIF)",
            "numbers": {"maxR": top[3], "maxRPair": [top[1], top[2]], "maxVif": max_vif, "maxVifVar": max_name, "vifCut": vif_cut},
            "problem": bool(multi_bad),
            "finding": (f"The largest correlation between independent variables is r = {_r(top[3])} ({top[1]} and {top[2]}); " if pairs else "")
            + (f"VIFs range from {min(vifs.values()):.2f} to {max_vif:.2f}" if vifs else "VIFs not available")
            + (f", all below the cut-off of {vif_cut:g}." if not multi_bad else f"; {'a VIF is above ' + format(vif_cut, 'g') if max_vif > vif_cut else 'a correlation is above .8'}."),
            "remedies": [] if not multi_bad else ["Explain it and test the correlated variables jointly", "Combine them into an index", "Drop one only with a theoretical reason (dropping causes omitted-variable bias), then re-run vif"],
        },
        {
            "key": "influence",
            "title": "Influential cases",
            "method": "Added-variable plots and Cook's distance",
            "numbers": {"maxCooksD": float(cd.max()) if len(cd) else float("nan"), "over1": over1, "over4n": over4n, "n": n_model},
            "problem": over1 > 0,
            "finding": f"The largest Cook's D is {_f3(float(cd.max()))}; {over1} case{'s' if over1 != 1 else ''} above 1" + (f" ({over4n:,} above the stricter 4/N = {4 / n_model:.4f}, a screening rule only)." if spec.get("mode") != "course" else "."),
            "remedies": ["Check whether these cases are data errors and fix them", "Re-run the final model without them (cooksd<=1) and compare"] if over1 else [],
        },
        {
            "key": "heteroskedasticity",
            "title": "Heteroskedasticity",
            "method": "Residual-versus-fitted plot and the Breusch–Pagan / Cook–Weisberg test",
            "numbers": {"chi2": het.get("chi2"), "df": het.get("df"), "p": het.get("p")},
            "problem": het.get("p") is not None and het["p"] < alpha,
            "finding": f"Breusch–Pagan χ²({_int(het.get('df'))}) = {_f2(het.get('chi2'))}, p {_pfull(het.get('p'))}: " + ("the error variance is not constant." if het.get("p") is not None and het["p"] < alpha else "no evidence against constant variance."),
            "remedies": ["Re-run the final model with robust (Huber–White) standard errors: the coefficients stay the same, the SEs and p-values are corrected"] if het.get("p") is not None and het["p"] < alpha else [],
        },
        {
            "key": "normality",
            "title": "Normality of residuals",
            "method": "Histogram with a normal curve, standardized normal probability plot (pnorm), and the skewness–kurtosis test",
            "numbers": {"chi2": sk.get("chi2"), "p": sk.get("p"), "n": sk.get("n")},
            "problem": sk.get("p") is not None and sk["p"] < alpha,
            "finding": f"sktest adjusted χ²(2) = {_f2(sk.get('chi2'))}, p {_pfull(sk.get('p'))}: "
            + ("the residuals are not normally distributed" if sk.get("p") is not None and sk["p"] < alpha else "normality is not rejected")
            + ((f"; with N = {sk.get('n'):,} this does not threaten the estimates (central limit theorem)." if (sk.get("n") or 0) >= 200 else "; with a small sample, consider transforming the outcome (e.g., the log of a right-skewed outcome) or a stricter alpha (.01).") if sk.get("p") is not None and sk["p"] < alpha else "."),
            "remedies": [] if not (sk.get("p") is not None and sk["p"] < alpha) or (sk.get("n") or 0) >= 200 else ["Transform the outcome (e.g., log of a right-skewed outcome)", "Use a stricter alpha (.01)"],
        },
    ]
    if ov:
        checks.append({
            "key": "specification",
            "title": "Functional form",
            "method": "Ramsey RESET test (estat ovtest) and the residual-versus-fitted plot",
            "numbers": {"F": ov.get("F"), "df": ov.get("df"), "p": ov.get("p")},
            "problem": ov.get("p") is not None and ov["p"] < alpha,
            "finding": f"RESET F({ov['df'][0]}, {ov['df'][1]:,}) = {_f2(ov.get('F'))}, p {_pfull(ov.get('p'))}" + (": the functional form may be wrong (look at rvfplot for a curve; consider a squared term or a missing variable)." if ov.get("p") is not None and ov["p"] < alpha else ": no sign of a wrong functional form."),
            "remedies": ["Add a squared term (c.x##c.x) for a variable whose relationship looks curved, if theory supports it"] if ov.get("p") is not None and ov["p"] < alpha else [],
            "optional": True,
        })
    return {"checks": checks, "model": diag_cmd(spec).replace("quietly ", ""), "suggested": {"robust": checks[2]["problem"], "dropInfluential": checks[1]["problem"]}}


def diagnostics_paragraph(diag: dict, remedies: dict) -> str:
    """The Phase G write-up template, filled with the checks' own numbers."""
    by = {c["key"]: c for c in diag["checks"]}
    m, inf, het, nor = by["multicollinearity"], by["influence"], by["heteroskedasticity"], by["normality"]
    mn = m["numbers"]
    s = ["Regression diagnostics were conducted on the main-effects model to check the OLS assumptions."]
    s.append(
        f"Multicollinearity was assessed with a correlation matrix and variance inflation factors; " + (f"the largest correlation between independent variables was r = {_r(mn['maxR'])} and " if mn["maxRPair"][0] else "") + f"VIFs did not exceed {mn['maxVif']:.2f}"
        + (f", below the cut-off of {mn['vifCut']:g}." if not m["problem"] else f", which exceeds the cut-off of {mn['vifCut']:g}.")
    )
    i = inf["numbers"]
    s.append(
        f"Influential cases were examined with added-variable plots and Cook's distance; the largest Cook's D was {_f3(i['maxCooksD'])}"
        + (" and no case exceeded 1." if i["over1"] == 0 else f", and {i['over1']} case{'s' if i['over1'] != 1 else ''} exceeded 1" + (", so the final model was re-estimated without them." if remedies.get("dropInfluential") else "."))
    )
    h = het["numbers"]
    s.append(
        f"The residual-versus-fitted plot and the Breusch–Pagan test {'indicated' if het['problem'] else 'did not indicate'} heteroskedasticity (χ² = {_f2(h['chi2'])}, p {_pfull(h['p'])})"
        + (", so robust standard errors were used." if het["problem"] and remedies.get("robust") else (", but robust standard errors were not used." if het["problem"] else "."))
    )
    k = nor["numbers"]
    s.append(
        f"The skewness–kurtosis test {'rejected' if nor['problem'] else 'did not reject'} normality of the residuals (χ² = {_f2(k['chi2'])}, p {_pfull(k['p'])})"
        + ((f"; given N = {k['n']:,}, this does not threaten the estimates." if (k.get("n") or 0) >= 200 else "; with a small sample, this was taken into account when reading the p-values.") if nor["problem"] else ".")
    )
    return " ".join(s)


# ───────────────────────── H. final model and reporting ─────────────────────────


def _group_names(ds: Dataset, spec: dict, var: str) -> tuple[str, str]:
    """(group coded 1, reference group) for a binary variable, from its value labels."""
    v = next((x for x in spec["vars"] if x["name"] == var), {})
    vals = sorted(ds.df[var].dropna().unique())
    base = v.get("base", vals[0] if vals else 0)
    other = next((x for x in vals if x != base), 1)
    g1, g0 = ds.value_label(var, other), ds.value_label(var, base)
    if g1 == _txt(other):
        g1 = f"those coded {_txt(other)} on {_label(spec, var, ds).lower()}"
    if g0 == _txt(base):
        g0 = f"those coded {_txt(base)}"
    return g1, g0


def interpret(ds: Dataset, spec: dict, m: dict) -> dict:
    """The course's interpretation templates, filled with the final model's numbers; non-significant terms are
    named and not interpreted; every dummy names its reference group."""
    alpha = float(spec.get("alpha", 0.05))
    dv = _label(spec, spec["dv"], ds)
    dvl = dv[0].lower() + dv[1:] if not dv[:2].isupper() else dv
    it = spec.get("interaction")
    fit_ = f"The model is {'significant' if m['p_F'] <= alpha else 'not significant'}, F({_int(m['df'][0])}, {_int(m['df'][1])}) = {_f2(m['F'])}, p {_pfull(m['p_F'])}, and explains {100 * m['r2']:.1f}% of the variance in {dvl} (R² = {_r3(m['r2'])}, N = {m['n']:,})."
    out: list[dict] = []
    coefs = m["coefs"]
    focal = {v["name"] for v in spec["vars"] if v.get("role") == "focal"}
    if it:
        focal |= {it["x"], it["z"]}

    def var_of(stata: str) -> list[str]:
        return [re.sub(r"^(?:\d+(?:\.\d+)?[bo]?|c|i)\.", "", p) for p in stata.split("#")]

    def text_for(c: dict) -> str:
        vs = var_of(c["stata"])
        b, p = c["b"], c["p"]
        stat = f"(b = {_f2(b)}, p {_pfull(p)})"
        if len(vs) == 2:  # interaction
            x, z = (it["x"], it["z"]) if it else (vs[0], vs[1])
            vx, vz = _var(spec, x), _var(spec, z)
            if vz["level"] == "binary" or is_categorical(vz):
                g1 = ds.value_label(z, float(re.match(r"^(\d+(?:\.\d+)?)", [p_ for p_ in c["stata"].split("#") if p_.endswith("." + z)][0]).group(1))) if any(p_.endswith("." + z) and p_[0].isdigit() for p_ in c["stata"].split("#")) else "the group coded 1"
                g0 = _group_names(ds, spec, z)[1] if vz["level"] == "binary" else ds.value_label(z, vz.get("base") if vz.get("base") is not None else sorted(ds.df[z].dropna().unique())[0])
                if vx["level"] == "binary" or is_categorical(vx):
                    return f"The combination of {_label(spec, x, ds).lower()} and {g1} adds {_f2(b)} units to {dvl} beyond the two separate effects {stat}."
                base_b = next((k["b"] for k in coefs if k["stata"] in (x, f"c.{x}")), None)
                slope = f" The slope of {_label(spec, x, ds).lower()} for the “{g1}” group is b({_label(spec, x, ds).lower()}) + b(interaction) = {_f2(base_b)} + ({_f2(b)}) = {_f2(base_b + b)} (a calculation from the model's coefficients)." if base_b is not None else ""
                return f"The effect of {_label(spec, x, ds).lower()} on {dvl} differs by group: for each one-unit increase in {_label(spec, x, ds).lower()}, {dvl} {'falls' if b < 0 else 'rises'} {abs(b):.2f} units more for the “{g1}” group than for the “{g0}” group (the reference group) {stat}.{slope}"
            return f"Each one-unit increase in {_label(spec, z, ds).lower()} changes the effect of {_label(spec, x, ds).lower()} on {dvl} by {_f2(b)} units {stat}."
        v = vs[0]
        spec_v = _var(spec, v)
        in_int = bool(it) and v in (it["x"], it["z"])
        caveat = ""
        if in_int:
            other = it["z"] if v == it["x"] else it["x"]
            ov = _var(spec, other)
            if ov["level"] == "binary" or is_categorical(ov):
                ref = _group_names(ds, spec, other)[1] if ov["level"] == "binary" else ds.value_label(other, ov.get("base") if ov.get("base") is not None else sorted(ds.df[other].dropna().unique())[0])
                caveat = f" In this interaction model this is the effect for the “{ref}” group only, not an overall effect."
            else:
                lo, hi = float(ds.df[other].min()), float(ds.df[other].max())
                caveat = f" In this interaction model this is the gap when {_label(spec, other, ds).lower()} is 0" + (f", a value outside the data (which run from {_txt(lo)} to {_txt(hi)}), so it is not a meaningful comparison on its own." if not lo <= 0 <= hi else ".")
        if spec_v["level"] == "binary":
            g1, g0 = _group_names(ds, spec, v)
            return f"Respondents in the “{g1}” group score {abs(b):.2f} units {'higher' if b > 0 else 'lower'} on {dvl} than those in the “{g0}” group (the reference group), holding the other variables constant {stat}.{caveat}"
        if is_categorical(spec_v):
            lv = float(re.match(r"^(\d+(?:\.\d+)?)", c["stata"]).group(1))
            base = spec_v.get("base") if spec_v.get("base") is not None else sorted(ds.df[v].dropna().unique())[0]
            return f"Compared with {ds.value_label(v, base)} (the base category), {ds.value_label(v, lv)} scores {abs(b):.2f} units {'higher' if b > 0 else 'lower'} on {dvl}, holding the other variables constant {stat}.{caveat}"
        return f"For every one-unit increase in {_label(spec, v, ds).lower()}, {dvl} {'increases' if b > 0 else 'decreases'} by {abs(b):.2f} units, holding the other variables constant {stat}.{caveat}"

    ordered = sorted(coefs, key=lambda c: (0 if len(var_of(c["stata"])) == 2 else 1 if any(x in focal for x in var_of(c["stata"])) else 2))
    for c in ordered:
        sig = c["p"] <= alpha
        out.append({"term": c["label"], "stata": c["stata"], "significant": sig, "text": text_for(c) if sig else f"{c['label']}: not significant (p {_pfull(c['p'])}); not interpreted."})
    return {"fit": fit_, "terms": out}


def lay_summary(ds: Dataset, spec: dict, m: dict) -> str:
    """Two or three plain sentences, no statistics jargon (Lab 3 Q8d), from the significant focal results only."""
    alpha = float(spec.get("alpha", 0.05))
    dv = _label(spec, spec["dv"], ds)
    dvl = dv[0].lower() + dv[1:] if not dv[:2].isupper() else dv
    it = spec.get("interaction")
    focal = [v for v in spec["vars"] if v.get("role") == "focal"]
    controls = [_label(spec, v["name"], ds).lower() for v in spec["vars"] if v.get("role") != "focal" and not (it and v["name"] in (it["x"], it["z"]))]
    sent = []
    for c in m["coefs"]:
        if c["p"] > alpha:
            continue
        parts = c["stata"].split("#")
        if it and len(parts) == 2:
            x, z = it["x"], it["z"]
            if _var(spec, z)["level"] == "binary":
                g1, g0 = _group_names(ds, spec, z)
                sent.insert(0, f"The link between {_label(spec, x, ds).lower()} and {dvl} is not the same for everyone: as {_label(spec, x, ds).lower()} goes up, {dvl} {'drops' if c['b'] < 0 else 'climbs'} faster among {g1} respondents than among {g0} respondents.")
            continue
        var = re.sub(r"^(?:\d+(?:\.\d+)?[bo]?|c|i)\.", "", parts[0])
        if var not in {v["name"] for v in focal} or (it and var in (it["x"], it["z"])):
            continue
        v = _var(spec, var)
        if v["level"] == "binary":
            g1, g0 = _group_names(ds, spec, var)
            sent.append(f"{g1[0].upper() + g1[1:]} respondents tend to have {'higher' if c['b'] > 0 else 'lower'} {dvl} than {g0} respondents.")
        elif not is_categorical(v):
            sent.append(f"People with higher {_label(spec, var, ds).lower()} tend to have {'higher' if c['b'] > 0 else 'lower'} {dvl}.")
    if not sent:
        return f"In this sample, the main factors we looked at were not clearly linked to {dvl} once other characteristics were taken into account."
    tail = f" This holds even after accounting for {', '.join(controls[:-1]) + (' and ' if len(controls) > 1 else '') + controls[-1]}." if controls else ""
    return " ".join(sent[:2]) + tail


# ───────────────────────── table images (PNG, for slides) ─────────────────────────


def table_png(table: dict, width_in: float = 7.5) -> str:
    """An APA table drawn by code: horizontal rules above and below the header and at the bottom, no vertical
    lines, title above, Note. below. Returns base64 PNG."""
    import base64
    import io

    import matplotlib

    matplotlib.use("Agg")
    import matplotlib.pyplot as plt

    cols, rows = table["columns"], table["rows"]
    n = len(rows)
    line_h = 0.27
    h = 0.55 + line_h * (n + 1) + (0.45 if table.get("note") else 0.1)
    fig = plt.figure(figsize=(width_in, h), dpi=200)
    ax = fig.add_axes([0, 0, 1, 1])
    ax.set_axis_off()
    ax.set_xlim(0, width_in)
    ax.set_ylim(h, 0)
    font = {"family": "DejaVu Serif", "size": 9}
    first_w = max(2.4, min(3.6, max(len(str(r[0])) for r in rows + [cols]) * 0.075))
    other_w = (width_in - 0.3 - first_w) / max(1, len(cols) - 1)
    xs = [0.15] + [0.15 + first_w + other_w * (i + 0.5) for i in range(len(cols) - 1)]
    title = table["title"]
    m = re.match(r"^(Table \d+\.?)\s*(.*)$", title)
    if m:
        ax.text(0.15, 0.28, m.group(1).rstrip("."), fontdict={**font, "weight": "bold"}, va="center")
        ax.text(0.15 + 0.08 * len(m.group(1)) + 0.05, 0.28, m.group(2), fontdict={**font, "style": "italic"}, va="center")
    else:
        ax.text(0.15, 0.28, title, fontdict={**font, "style": "italic"}, va="center")
    y = 0.5
    ax.plot([0.1, width_in - 0.1], [y, y], color="black", linewidth=0.9)
    y += line_h / 2
    for i, c in enumerate(cols):
        ax.text(xs[i], y + 0.02, c, fontdict={**font, **({"style": "italic"} if c in ITALIC else {})}, ha="left" if i == 0 else "center", va="center")
    y += line_h / 2
    ax.plot([0.1, width_in - 0.1], [y, y], color="black", linewidth=0.6)
    groups = set(table.get("groups") or [])
    for ri, r in enumerate(rows):
        step = line_h * (0.72 if (r and r[0] == "" and any(str(c).startswith("(") for c in r[1:])) else 1)
        y += step
        for i, c in enumerate(r):
            ax.text(xs[i], y - step / 2 + 0.02, str(c), fontdict={**font, **({"style": "italic"} if ri in groups and i == 0 else {})}, ha="left" if i == 0 else "center", va="center")
    y += 0.06
    ax.plot([0.1, width_in - 0.1], [y, y], color="black", linewidth=0.9)
    if table.get("note"):
        note = table["note"]
        if note.startswith("Note."):
            ax.text(0.15, y + 0.22, "Note.", fontdict={**font, "style": "italic", "size": 8}, va="center")
            ax.text(0.58, y + 0.22, note[5:].strip(), fontdict={**font, "size": 8}, va="center", wrap=True)
        else:
            ax.text(0.15, y + 0.22, note, fontdict={**font, "size": 8}, va="center", wrap=True)
    buf = io.BytesIO()
    fig.savefig(buf, format="png", facecolor="white")
    plt.close(fig)
    return base64.b64encode(buf.getvalue()).decode()


ITALIC = {"N", "M", "SD", "Mdn", "p", "r", "b", "SE", "t", "F"}


# ───────────────────────── formatting ─────────────────────────


def _num(x):
    f = float(x)
    return int(f) if f.is_integer() else f


def _txt(x) -> str:
    if x is None:
        return ""
    f = float(x)
    return str(int(f)) if f.is_integer() else str(f)


def _int(x) -> str:
    if x is None or (isinstance(x, float) and math.isnan(x)):
        return "?"
    return f"{int(round(float(x))):,}"


def _f2(x) -> str:
    if x is None or (isinstance(x, float) and math.isnan(x)):
        return "—"
    return f"{float(x):.2f}".replace("-", "−")


def _f3(x) -> str:
    if x is None or (isinstance(x, float) and math.isnan(x)):
        return "—"
    return f"{float(x):.3f}".replace("-", "−")


def _lead(x) -> str:
    """Leading zeros, three decimals, a real minus sign (the instructor's format)."""
    return f"{float(x):.3f}".replace("-", "−")


def _r(x) -> str:
    if x is None or (isinstance(x, float) and math.isnan(x)):
        return "—"
    t = f"{float(x):.2f}"
    if t in ("-0.00", "0.00"):
        t = "0.00"
    return t.replace("0.", ".", 1).replace("-", "−")


def _r3(x) -> str:
    return f"{float(x):.3f}".replace("0.", ".", 1)


def _p(p) -> str:
    if p is None or (isinstance(p, float) and math.isnan(p)):
        return "—"
    return "< .001" if p < 0.001 else f"{p:.3f}".lstrip("0")


def _pfull(p) -> str:
    if p is None or (isinstance(p, float) and math.isnan(p)):
        return "= —"
    return "< .001" if p < 0.001 else "= " + f"{p:.3f}".lstrip("0")


def _stars(p) -> str:
    if p is None or (isinstance(p, float) and math.isnan(p)):
        return ""
    return "***" if p < 0.001 else "**" if p < 0.01 else "*" if p < 0.05 else ""


def _alpha(a: float) -> str:
    return f"{a:.2f}".lstrip("0")
