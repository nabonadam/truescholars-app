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


SAFE_EXPR = re.compile(r"^[A-Za-z0-9_ .+\-*/()<>=!&|~^]*$")
FUNCS = {"ln", "log", "log10", "sqrt", "abs", "exp", "round", "floor", "ceil", "missing", "min", "max", "int"}


def _rules_from_groups(groups: list[dict]) -> str:
    out = []
    for g in groups:
        vals = " ".join(_txt(v) for v in g["values"])
        lab = f' "{_q(g["label"])}"' if g.get("label") else ""
        out.append(f"({vals}={_txt(g['to'])}{lab})")
    return " ".join(out)


def _check_name(new: str, ds: Dataset, made: set[str]):
    if not NAME_OK.match(new or ""):
        raise StataError(f"{new or '(empty)'} is not a valid Stata name (letters, digits and _, starting with a letter)")
    if new in ds.df.columns or new in made:
        raise StataError(f"variable {new} already exists: choose another name")
    made.add(new)


def _check_expr(expr: str, ds: Dataset, made: set[str]):
    if not expr.strip() or not SAFE_EXPR.match(expr):
        raise StataError("use only variable names, numbers, + - * / ( ) and comparisons in the expression")
    for w in re.findall(r"[A-Za-z_][A-Za-z0-9_]*", expr):
        if w not in ds.df.columns and w not in made and w.lower() not in FUNCS:
            raise StataError(f"variable {w} not found")


def prepare_commands(ds: Dataset, items: list[dict], warnings: list[str] | None = None) -> list[str]:
    """Phase C, the course's way: never overwrite the original; build a new variable, label it, and check it
    against the original (tabulate old new, or summarize for many values).

    Each item has a kind:
      missing   {name, missing: [codes], newName}                       recode name (codes=.), gen(new)
      range     {name, min, max, newName}                               impossible values to missing
      dummy     {name, dummy: {newName, group1, group0, label1, label0}} 1 = group, 0 = reference, others missing
      recode    {name, groups: [{values, to, label}], rest: keep|missing, newName}   collapse or reorder categories
      reverse   {name, newName}                                         reverse the scale (min..max flipped)
      index     {items: [{name, reverse}], newName}                     additive index (casewise), with Cronbach's alpha
      log       {name, newName}                                         natural log (shifted when the minimum is 0 or less)
      rescale   {name, op: "/"|"*", factor, newName}                    change units
      compute   {expression, newName}                                   difference or combination of variables
      construct {rules: [{value, condition, label}], newName}           a categorical variable built from conditions
    """
    cmds: list[str] = []
    made: set[str] = set()
    renamed: dict[str, str] = {}  # an item recoded for missing codes earlier in this batch: later steps use the clean copy

    def src_of(name: str) -> str:
        name = renamed.get(name, name)
        if name not in ds.df.columns and name not in made:
            raise StataError(f"variable {name} not found")
        return name

    def many(name: str) -> bool:
        return name not in ds.df.columns or int(ds.df[name].nunique()) > 12

    order = {"missing": 0, "range": 0, "dummy": 1, "recode": 1, "reverse": 1, "log": 1, "rescale": 1, "compute": 2, "construct": 2, "index": 3}
    items = sorted(items, key=lambda it: order.get(_kind(it), 1))
    for it in items:
        kind = _kind(it)
        new = (it.get("dummy") or {}).get("newName") if kind == "dummy" else it.get("newName")
        label = _q(it.get("label") or "")
        if kind in ("missing", "range", "dummy", "recode", "reverse", "log", "rescale"):
            src = src_of(it["name"])
            if kind not in ("log", "reverse"):
                label = label or _q(ds.label(it["name"]) or it["name"])
        if kind == "missing":
            codes = [_txt(c) for c in it.get("missing") or []]
            if not codes:
                continue
            new = new or f"{it['name'][:29]}_r"
            _check_name(new, ds, made)
            cmds.append(f"recode {src} ({' '.join(codes)}=.), gen({new})")
            lset = (ds.settings.get("label_names") or {}).get(src)
            if lset:
                cmds.append(f"label values {new} {lset}")
            cmds.append(f'label variable {new} "{label}"')
            cmds.append(f"summarize {src} {new}" if many(src) else f"tabulate {src} {new}, missing")
            renamed[it["name"]] = new
        elif kind == "range":
            lo, hi = it.get("min"), it.get("max")
            if lo is None and hi is None:
                raise StataError(f"{it['name']}: give the lowest and/or highest possible value")
            _check_name(new, ds, made)
            cond_ = " | ".join(([f"{src}<{_txt(lo)}"] if lo is not None else []) + ([f"({src}>{_txt(hi)} & {src}<.)"] if hi is not None else []))
            cmds += [f"generate {new} = {src}", f"replace {new} = . if {cond_}", f'label variable {new} "{label}"', f"summarize {src} {new}"]
        elif kind == "dummy":
            d = it["dummy"]
            _check_name(new, ds, made)
            g1 = [_txt(v) for v in d["group1"]]
            g0 = [_txt(v) for v in d["group0"]]
            if not g1 or not g0 or set(g1) & set(g0):
                raise StataError(f"{it['name']}: choose which values are the group (1) and which are the reference (0), with no value in both")
            cmds += [
                f"generate {new} =.",
                f"replace {new} = 1 if " + " | ".join(f"{src}=={v}" for v in g1),
                f"replace {new} = 0 if " + " | ".join(f"{src}=={v}" for v in g0),
                f'label define {new}_lbl 0 "{_q(d.get("label0") or "Reference")}" 1 "{_q(d.get("label1") or "Group")}"',
                f"label values {new} {new}_lbl",
                f'label variable {new} "{label}"',
                f"tabulate {src} {new}" + (", missing" if not many(src) else ""),
            ]
        elif kind == "recode":
            groups = [g for g in it.get("groups") or [] if g.get("values")]
            if not groups:
                raise StataError(f"{it['name']}: put at least one value into a new category")
            seen: set[str] = set()
            for g in groups:
                for v in g["values"]:
                    if _txt(v) in seen:
                        raise StataError(f"{it['name']}: value {_txt(v)} is in two new categories")
                    seen.add(_txt(v))
            _check_name(new, ds, made)
            rest = " (else=.)" if it.get("rest", "missing") == "missing" else ""
            cmds += [f"recode {src} {_rules_from_groups(groups)}{rest}, gen({new})", f'label variable {new} "{label}"', f"tabulate {src} {new}, missing"]
        elif kind == "reverse":
            x = ds.df[src].dropna() if src in ds.df.columns else None
            if x is None or not len(x) or not np.all(np.mod(x, 1) == 0) or x.nunique() > 15:
                raise StataError(f"{it['name']}: reversing works on a scale of whole numbers (at most 15 points)")
            lo, hi = int(x.min()), int(x.max())
            labels = ds.value_labels.get(src) or {}
            rules = " ".join(f"({v}={lo + hi - v}" + (f' "{_q(labels[v])}"' if v in labels else "") + ")" for v in range(lo, hi + 1))
            _check_name(new, ds, made)
            cmds += [f"recode {src} {rules}, gen({new})", f'label variable {new} "{label or _q(ds.label(it["name"]) or ds.label(src) or it["name"]) + " (reversed)"}"', f"tabulate {src} {new}, missing"]
        elif kind == "index":
            parts = it.get("items") or []
            if len(parts) < 2:
                raise StataError("an additive index needs at least two items")
            _check_name(new, ds, made)
            names = []
            for p in parts:
                src = src_of(p["name"])
                if p.get("reverse"):
                    x = ds.df[src].dropna() if src in ds.df.columns else None
                    if x is None or not len(x) or not np.all(np.mod(x, 1) == 0) or x.nunique() > 15:
                        raise StataError(f"{p['name']}: only whole-number items (at most 15 points) can be reversed here")
                    lo, hi = int(x.min()), int(x.max())
                    rn = f"{p['name'][:29]}_rv"
                    _check_name(rn, ds, made)
                    cmds.append(f"recode {src} " + " ".join(f"({v}={lo + hi - v})" for v in range(lo, hi + 1)) + f", gen({rn})")
                    names.append(rn)
                else:
                    names.append(src)
            ranges = [(float(ds.df[n].min()), float(ds.df[n].max())) for n in names if n in ds.df.columns]
            cmds.append(f"alpha {' '.join(names)}")
            cmds += [f"generate {new} = {' + '.join(names)}", f'label variable {new} "{label or "Additive index"}"']
            span = sum(hi - lo for lo, hi in ranges) if ranges else 99
            cmds.append(f"tabulate {new}" if span <= 11 else f"summarize {new}, detail")
            if len(set(ranges)) > 1 and warnings is not None:
                warnings.append(f"{new}: the items have different ranges, so some count more than others in the index. The course recodes every item to the same range (often 0/1) first.")
        elif kind == "log":
            x = ds.df[src].dropna() if src in ds.df.columns else None
            _check_name(new, ds, made)
            shift = 0.0
            if x is not None and len(x) and float(x.min()) <= 0:
                shift = 1 - float(x.min())
            expr = f"ln({src})" if shift == 0 else f"ln({src} + {_txt(shift)})"
            cmds += [f"generate {new} = {expr}", f'label variable {new} "{label or "Log of " + _q(ds.label(it["name"]) or ds.label(src) or it["name"])}"', f"summarize {src} {new}, detail"]
        elif kind == "rescale":
            op = it.get("op", "/")
            f = float(it.get("factor") or 0)
            if op not in ("/", "*") or f == 0:
                raise StataError(f"{it['name']}: give a non-zero number to multiply or divide by")
            _check_name(new, ds, made)
            cmds += [f"generate {new} = {src}{op}{_txt(f)}", f'label variable {new} "{label}"', f"summarize {src} {new}"]
        elif kind == "compute":
            expr = str(it.get("expression") or "")
            _check_expr(expr, ds, made)
            _check_name(new, ds, made)
            cmds += [f"generate {new} = {expr}", f'label variable {new} "{label or _q(expr)}"', f"summarize {new}, detail"]
        elif kind == "construct":
            rules = [r for r in it.get("rules") or [] if str(r.get("condition", "")).strip()]
            if len(rules) < 2:
                raise StataError("a constructed variable needs at least two categories, each with a condition")
            _check_name(new, ds, made)
            cmds.append(f"generate {new} =.")
            for r in rules:
                _check_expr(str(r["condition"]), ds, made)
                cmds.append(f"replace {new} = {_txt(r['value'])} if {r['condition']}")
            cmds.append(f"label define {new}_lbl " + " ".join(f'{_txt(r["value"])} "{_q(r.get("label") or _txt(r["value"]))}"' for r in rules))
            cmds += [f"label values {new} {new}_lbl", f'label variable {new} "{label}"', f"tabulate {new}, missing"]
        else:
            raise StataError(f"unknown preparation: {kind}")
    return cmds


def _kind(it: dict) -> str:
    if it.get("kind"):
        return it["kind"]
    return "dummy" if it.get("dummy") else "missing"


# ───────────────────────── terms and models ─────────────────────────


def _label(spec: dict, v: str, ds: Dataset | None = None) -> str:
    lab = (spec.get("labels") or {}).get(v) or (ds.label(v) if ds is not None else "") or v
    return lab[:1].upper() + lab[1:]


def _lc(text: str) -> str:
    """Lower-case a label for use mid-sentence, but leave acronyms and names (GSS, Hispanic income) alone."""
    if not text or (len(text) > 1 and text[1].isupper()):
        return text
    return text[0].lower() + text[1:]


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


def rhs(spec: dict, interaction: bool, final: bool = False) -> str:
    """The right-hand side. The interaction pair keeps its c./i. prefixes in every model, as the course
    wrote them (c.generation i.hispanic, then c.generation##i.hispanic). In the final model a squared term
    the user chose after the RESET test enters as c.x##c.x."""
    it = spec.get("interaction")
    pair = (it["x"], it["z"]) if it else ()
    squares = set((spec.get("remedies") or {}).get("squares") or []) if final else set()
    parts = []
    if it and interaction:
        parts.append(f"{term(_var(spec, it['x']), True)}##{term(_var(spec, it['z']), True)}")
    for v in spec["vars"]:
        if v["name"] in pair:
            if not interaction:
                parts.append(term(v, True))
            continue
        if v["name"] in squares and not is_categorical(v) and v["level"] != "binary":
            parts.append(f"c.{v['name']}##c.{v['name']}")
            continue
        parts.append(term(v))
    return " ".join(parts)


def final_dv(spec: dict) -> str:
    """The outcome of the final model: its log when the user chose that remedy."""
    return log_name(spec["dv"]) if (spec.get("remedies") or {}).get("logDv") else spec["dv"]


def log_name(dv: str) -> str:
    return f"ln_{dv[:29]}"


def dv_is_log(spec: dict) -> bool:
    return bool((spec.get("remedies") or {}).get("logDv") or spec.get("dvLog"))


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


def model_cmd(spec: dict, which: str, quietly: bool = False, final: bool = False, all_cases: bool = False) -> str:
    """bivariate | main | interaction | final (with the remedies; all_cases ignores the Cook's D exclusion)"""
    dv = final_dv(spec) if final else spec["dv"]
    if which == "bivariate":
        focal = [v for v in spec["vars"] if v.get("role") == "focal"] or spec["vars"][:1]
        body = f"{dv} {term(focal[0])}"
    else:
        body = f"{dv} {rhs(spec, interaction=which in ('interaction', 'final') and bool(spec.get('interaction')), final=final)}"
    extra = "cooksd<=1" if final and not all_cases and (spec.get("remedies") or {}).get("dropInfluential") else ""
    w = weight_txt(spec, True)
    robust = ", robust" if final and (spec.get("remedies") or {}).get("robust") and "[pw=" not in w else ""
    return f"{'quietly ' if quietly else ''}regress {body}{cond(spec, extra)}{w}{robust}"


def diag_cmd(spec: dict) -> str:
    """The main-effects model the diagnostics run on: no ##, no weights (Phase G)."""
    return f"quietly regress {spec['dv']} {rhs(spec, interaction=False)}{cond(spec)}"


def final_commands(ds: Dataset, spec: dict) -> list[str]:
    """Phase H: the remedies' data steps (the log of the outcome), the final model, and any joint test."""
    rem = spec.get("remedies") or {}
    cmds: list[str] = []
    if rem.get("logDv"):
        dv = spec["dv"]
        x = ds.df[dv].dropna() if dv in ds.df.columns else pd.Series(dtype=float)
        if len(x) and float(x.min()) <= 0:
            raise StataError(f"{dv} has zero or negative values, so its log is not defined for every case; transform it in stage C instead (the analyst shifts it there)")
        name = log_name(dv)
        cmds += _drop(ds, name) + [f"generate {name} = ln({dv})", f'label variable {name} "Log of {_q(_label(spec, dv, ds))}"']
    cmds.append(model_cmd(spec, "final", final=True))
    jt = [n for n in rem.get("jointTest") or [] if any(v["name"] == n for v in spec["vars"])]
    if len(jt) >= 2:
        cmds.append("testparm " + " ".join(term(_var(spec, n)) if is_categorical(_var(spec, n)) else n for n in jt))
    return cmds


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


def course(spec: dict) -> bool:
    return spec.get("mode") == "course"


def A(spec: dict) -> str:
    """The analytic-sample condition for descriptions and tests. General mode marks the model's own cases once
    (generate analytic = e(sample)); course mode uses only taught syntax: the sample condition itself."""
    return cond(spec) if course(spec) else " if analytic==1"


def sample_mask(ds: Dataset, spec: dict) -> pd.Series:
    from .expr import condition

    if not course(spec) and "analytic" in ds.df.columns:
        return ds.df["analytic"] == 1
    return condition(spec.get("sampleIf") or None, ds.df)


def _drop(ds: Dataset, name: str) -> list[str]:
    """Re-running a stage: drop the variable it made last time (only when it exists, so no capture is needed)."""
    return [f"drop {name}"] if name in ds.df.columns else []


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


def describe_commands(ds: Dataset, spec: dict) -> list[str]:
    """Phase D on the analytic sample, with the statistics and graph each level of measurement calls for:
    summarize, detail and a histogram for interval variables; tabulate and a bar chart for categories."""
    cont = [v["name"] for v in spec["vars"] if not is_categorical(v) and v["level"] != "binary"]
    cats = [v["name"] for v in spec["vars"] if is_categorical(v) or v["level"] == "binary"]
    w = weight_txt(spec, False)
    a = A(spec)
    cmds: list[str] = []
    if not course(spec):
        cmds += [f"quietly regress {spec['dv']} {rhs(spec, interaction=False)}{cond(spec)}"] + _drop(ds, "analytic") + ["generate analytic = e(sample)"]
    cmds.append(f"summarize {' '.join([spec['dv']] + cont)}{a}, detail")
    for c in cats:
        cmds.append(f"tabulate {c}{a}{w}")
    cmds.append(f"histogram {spec['dv']}{a}, normal")
    for c in cont:
        cmds.append(f"histogram {c}{a}, percent")
    for c in cats:
        cmds.append(f"graph bar{a}, over({c})")
    return cmds


def table1(ds: Dataset, spec: dict) -> dict:
    """Table 1 (APA): Variable · N · Mean · SD · Median · Frequency (%) on the analytic sample."""
    mask = sample_mask(ds, spec)
    df = ds.df[mask]
    rows, groups = [], []
    order = [{"name": spec["dv"], "level": "interval"}] + spec["vars"]
    for v in order:
        name = v["name"]
        s = df[name].astype(float).dropna()
        if is_categorical(v) or v["level"] == "binary":
            groups.append(len(rows))
            rows.append([_label(spec, name, ds), f"{len(s):,}" if course(spec) else "", "", "", "", ""])
            counts = s.value_counts().sort_index()
            for val, n in counts.items():
                rows.append([f"    {ds.value_label(name, val)}", "", "", "", "", f"{int(n):,} ({100 * n / len(s):.1f})"])
        else:
            rows.append([_label(spec, name, ds), f"{len(s):,}", f"{s.mean():.2f}", f"{s.std(ddof=1):.2f}", f"{s.median():.2f}", ""])
    if course(spec):
        note = f"Note. {'Cases where ' + spec['sampleIf'] if spec.get('sampleIf') else 'All cases'}; N differs by variable (missing values). The regression uses only cases with valid values on every model variable."
    else:
        note = f"Note. Analytic sample, N = {len(df):,} (cases with valid values on every model variable{', ' + spec['sampleIf'] if spec.get('sampleIf') else ''}). Unweighted."
    return {"title": "Table 1. Descriptive Statistics", "columns": ["Variable", "N", "M", "SD", "Mdn", "Frequency (%)"], "rows": rows, "note": note, "groups": groups}


def skew_check(ds: Dataset, spec: dict) -> dict:
    """The outcome's shape, for the log remedy: right-skewed and all positive."""
    x = ds.df.loc[sample_mask(ds, spec), spec["dv"]].astype(float).dropna()
    if len(x) < 3:
        return {}
    sk = float(st.skew(x, bias=True))
    return {"skewness": sk, "min": float(x.min()), "rightSkewed": sk > 1, "positive": float(x.min()) > 0}


# ───────────────────────── E. bivariate screening ─────────────────────────


def screen_test(dv_level: str, v: dict, k_groups: int) -> dict:
    """The Phase E table: the DV's and the IV's levels pick the test."""
    lvl = v["level"]
    if lvl == "binary" or k_groups == 2:
        return {"test": "ttest", "why": f"{v['name']} has two groups and the outcome is interval, so a two-sample t-test compares the two means."}
    if is_categorical(v) or lvl in ("nominal", "ordinal"):
        return {"test": "anova", "why": f"{v['name']} has {k_groups} groups and the outcome is interval, so a one-way ANOVA tests whether the group means differ" + (" (it is entered as continuous in the regression)." if lvl == "ordinal" and not is_categorical(v) else ".")}
    return {"test": "pwcorr", "why": f"{v['name']} and the outcome are both interval, so Pearson's r measures their linear relationship."}


def screen_commands(ds: Dataset, spec: dict) -> list[tuple[dict, str, dict]]:
    out = []
    dv = spec["dv"]
    w = weight_txt(spec, False)
    a = A(spec)
    mask = sample_mask(ds, spec)
    for v in spec["vars"]:
        k = int(ds.df.loc[mask, v["name"]].nunique())
        t = screen_test("interval", v, k)
        if v.get("test") in ("ttest", "anova", "pwcorr"):
            t = {**t, "test": v["test"], "why": t["why"] if v["test"] == t["test"] else f"You chose {v['test']} for {v['name']}."}
        if t["test"] == "ttest":
            c = f"ttest {dv}{a}, by({v['name']})"
        elif t["test"] == "anova":
            c = f"anova {dv} {v['name']}{a}"
        else:
            c = f"pwcorr {dv} {v['name']}{a}, sig obs"
        mean_tab = f"tabulate {v['name']}{a}{w}, summarize({dv})" if t["test"] != "pwcorr" else None
        inner = a.replace(" if ", " if ", 1)
        graph = f"graph box {dv}{a}, over({v['name']})" if t["test"] != "pwcorr" else f"twoway (scatter {dv} {v['name']}{inner}) (lfit {dv} {v['name']}{inner})"
        out.append((v, c, {**t, "meanTable": mean_tab, "graph": graph}))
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
            sentences.append(f"{name}: the null hypothesis of no relationship with {_lc(dv)} was rejected, {txt}, p {_pfull(p)}." + (f" ({detail})" if detail else ""))
        else:
            sentences.append(f"{name}: not significant ({txt}, p {_pfull(p)}); we fail to reject the null hypothesis.")
    table = {"title": "Table S1. Bivariate Tests with " + dv, "columns": ["Independent variable", "Test", "Statistic", "p", f"Significant (α = {_alpha(alpha)})"], "rows": rows, "note": "Note. Each test uses the analytic sample.", "groups": []}
    return {"table": table, "sentences": sentences}


# ───────────────────────── F. models ─────────────────────────


def control_terms(spec: dict) -> list[str]:
    it = spec.get("interaction") or {}
    return [term(v) for v in spec["vars"] if v.get("role") != "focal" and v["name"] not in (it.get("x"), it.get("z"))]


def models_commands(spec: dict) -> list[str]:
    """Phase F: the correlation matrix, then the models in steps; on request, standardized coefficients and a
    formal nested F test of the controls (the course describes the R² change; the F test only when asked)."""
    ivs = corr_ivs(spec)
    opts = spec.get("options") or {}
    cmds = [f"pwcorr {spec['dv']} {' '.join(ivs)}{A(spec)}, sig", model_cmd(spec, "bivariate"), model_cmd(spec, "main")]
    if opts.get("nestedF") and control_terms(spec):
        cmds.append("testparm " + " ".join(control_terms(spec)))
    if opts.get("beta") and not spec.get("weight"):
        cmds.append(model_cmd(spec, "main") + (" beta" if "," in model_cmd(spec, "main") else ", beta"))
    if spec.get("interaction"):
        cmds.append(model_cmd(spec, "interaction"))
    return cmds


def models_payload(ds: Dataset, spec: dict, cmds: list[str], res: list[dict]) -> dict:
    t2 = table2(ds, spec)
    fits = [(c, n) for c, n in [(model_cmd(spec, "bivariate"), "Bivariate"), (model_cmd(spec, "main"), "Main effects")] + ([(model_cmd(spec, "interaction"), "Interaction")] if spec.get("interaction") else [])]
    models = []
    for c, n in fits:
        m = model_summary(ds, spec, c, n)
        m.pop("result", None)
        models.append(m)
    t3 = table3(models, "Table S2. OLS Regression Models Predicting " + _label(spec, spec["dv"], ds), robust=False)
    r2 = [m["r2"] for m in models]
    steps = [f"The focal predictor alone explains {100 * r2[0]:.1f}% of the variance (R² = {_r3(r2[0])})", f"adding the other predictors raises R² to {_r3(r2[1])}"]
    if len(r2) > 2:
        steps.append(f"adding the interaction {'raises' if r2[2] > r2[1] else 'leaves'} it {'to ' + _r3(r2[2]) if r2[2] > r2[1] else 'at ' + _r3(r2[1])}")
    sentences = ["; ".join(steps) + "."]
    f0 = next((c for c in models[0]["coefs"]), None)
    f1 = next((c for c in models[1]["coefs"] if f0 and c["stata"].split(".")[-1] == f0["stata"].split(".")[-1]), None)
    if f0 and f1:
        alpha = float(spec.get("alpha", 0.05))
        change = (f1["b"] - f0["b"]) / f0["b"] if f0["b"] else 0
        if f0["p"] <= alpha and f1["p"] > alpha:
            sentences.append(f"{f0['label']} is significant on its own (b = {_f2(f0['b'])}, p {_pfull(f0['p'])}) but not once the other predictors are controlled (b = {_f2(f1['b'])}, p {_pfull(f1['p'])}): the bivariate relationship was at least partly spurious.")
        elif f0["p"] <= alpha and f1["p"] <= alpha:
            sentences.append(f"{f0['label']} stays significant with the controls (b changes from {_f2(f0['b'])} to {_f2(f1['b'])}, {abs(100 * change):.0f}% {'smaller' if abs(f1['b']) < abs(f0['b']) else 'larger'}).")
        elif f0["p"] > alpha and f1["p"] <= alpha:
            sentences.append(f"{f0['label']} is not significant on its own (p {_pfull(f0['p'])}) but is once the other predictors are controlled (b = {_f2(f1['b'])}, p {_pfull(f1['p'])}): another variable was masking it.")
    out = {"table2": t2, "table2Png": table_png(t2, 9 if len(spec["vars"]) > 5 else 7.5), "models": models, "comparison": t3, "comparisonPng": table_png(t3), "sentences": sentences}
    nested = _by(res, "testparm")
    if nested:
        sm = nested["summary"]
        out["nested"] = sm
        sentences.append(f"The controls as a block improve the model: F({_int(sm['df1'])}, {_int(sm['df2'])}) = {_f2(sm['F'])}, p {_pfull(sm['p'])}." if sm["p"] <= float(spec.get("alpha", 0.05)) else f"The controls as a block do not significantly improve the model: F({_int(sm['df1'])}, {_int(sm['df2'])}) = {_f2(sm['F'])}, p {_pfull(sm['p'])}.")
    beta = next((r for r in res if r["command"].endswith("beta")), None)
    if beta and (beta.get("summary") or {}).get("betas"):
        e_terms = [c for c in models[1]["coefs"]]
        rows = [[c["label"], _f3(b)] for c, b in zip(e_terms, beta["summary"]["betas"])]
        rows.sort(key=lambda r: -abs(float(r[1].replace("−", "-"))))
        tb = {"title": "Table S3. Standardized Coefficients (Main-Effects Model)", "columns": ["Variable", "Beta"], "rows": rows, "note": "Note. Standardized coefficients compare the relative strength of predictors measured in different units; ordered from strongest to weakest.", "groups": []}
        out["betaTable"] = tb
        sentences.append(f"Measured by standardized coefficients, the strongest predictor is {_lc(rows[0][0])} (beta = {rows[0][1]}).")
    return out


def table2(ds: Dataset, spec: dict) -> dict:
    """Table 2: lower-triangle correlations of the DV and all IVs with stars (analytic sample)."""
    names = [spec["dv"]] + corr_ivs(spec)
    df = ds.df.loc[sample_mask(ds, spec), names].astype(float)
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
    return {"title": "Table 2. Correlations Among Model Variables", "columns": ["Variable"] + [str(i + 1) for i in range(len(names))], "rows": rows, "note": (f"Note. Pearson correlations, pairwise deletion as in pwcorr ({'cases where ' + spec['sampleIf'] if spec.get('sampleIf') else 'all cases'})." if course(spec) else f"Note. Pearson correlations, analytic sample (N = {len(df):,}).") + f"{_corr_note(spec, ds)} *p < .05, **p < .01, ***p < .001.", "groups": []}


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
    ps = stata_name.split("#")
    if len(ps) == 2 and ps[0] == ps[1] and ps[0].startswith("c."):
        return f"{_label(spec, ps[0][2:], ds)} (squared)"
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


def diagnose_commands(ds: Dataset, spec: dict) -> list[str]:
    """Phase G, the course's order: each check starts with quietly regress of the main-effects model."""
    ivs = corr_ivs(spec)
    q = diag_cmd(spec)
    cmds = ([f"pwcorr {' '.join(ivs)}{A(spec)}, sig"] if len(ivs) >= 2 else []) + [
        q, "vif",
        q, "avplots", *_drop(ds, "cooksd"), "predict cooksd, cooksd", "summarize cooksd", "list cooksd if cooksd>1 & cooksd<.",
        q, "rvfplot, yline(0)", "hettest",
        q, *_drop(ds, "residuals"), "predict residuals, r", "histogram residuals, normal", "pnorm residuals", "sktest residuals",
    ]
    if not course(spec):
        cmds += [q, "estat ovtest"]
    return cmds


def diagnose(ds: Dataset, spec: dict, res: list[dict]) -> dict:
    """Each check's numbers and verdict against its stated cut-off, and the remedy the course prescribes."""
    alpha = float(spec.get("alpha", 0.05))
    vif_cut = float(spec.get("vifCut", 10))
    ivs = corr_ivs(spec)
    sub = ds.df.loc[sample_mask(ds, spec), ivs].astype(float)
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
    shape = skew_check(ds, spec)
    small = (sk.get("n") or 0) < 200
    can_log = bool(shape.get("positive")) and not spec.get("dvLog")
    options = {
        "logDv": can_log and (shape.get("rightSkewed") or (checks[3]["problem"] and small)),
        "alpha01": checks[3]["problem"] and small,
        "squares": [v["name"] for v in spec["vars"] if not is_categorical(v) and v["level"] != "binary" and v["name"] not in ((spec.get("interaction") or {}).get("x"), (spec.get("interaction") or {}).get("z"))] if ov and ov.get("p") is not None and ov["p"] < alpha else [],
        "jointTest": [top[1], top[2]] if multi_bad and top[1] else [],
    }
    suggested = {"robust": checks[2]["problem"], "dropInfluential": checks[1]["problem"], "logDv": bool(options["logDv"] and checks[3]["problem"] and small), "alpha01": False, "squares": [], "jointTest": options["jointTest"]}
    return {"checks": checks, "model": diag_cmd(spec).replace("quietly ", ""), "suggested": suggested, "options": options, "shape": shape}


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
        + (", so robust standard errors were used." if het["problem"] and remedies.get("robust") else (", but robust standard errors were not used." if het["problem"] else ("; robust standard errors were used as a precaution." if remedies.get("robust") else ".")))
    )
    k = nor["numbers"]
    extra = []
    if remedies.get("logDv"):
        extra.append("the outcome was log-transformed to reduce its right skew")
    if remedies.get("alpha01"):
        extra.append("a stricter significance level (α = .01) was used")
    if remedies.get("squares"):
        extra.append("a squared term was added for " + ", ".join(remedies["squares"]) + " after the RESET test suggested a curved relationship")
    if remedies.get("jointTest"):
        extra.append("the correlated predictors were also tested jointly")
    s.append(
        f"The skewness–kurtosis test {'rejected' if nor['problem'] else 'did not reject'} normality of the residuals (χ² = {_f2(k['chi2'])}, p {_pfull(k['p'])})"
        + ((f"; given N = {k['n']:,}, this does not threaten the estimates." if (k.get("n") or 0) >= 200 else "; with a small sample, this was taken into account.") if nor["problem"] else ".")
    )
    if extra:
        s.append("In the final model, " + "; ".join(extra) + ".")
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
        g1 = f"those coded {_txt(other)} on {_lc(_label(spec, var, ds))}"
    if g0 == _txt(base):
        g0 = f"those coded {_txt(base)}"
    return g1, g0


def interpret(ds: Dataset, spec: dict, m: dict) -> dict:
    """The course's interpretation templates, filled with the final model's numbers; non-significant terms are
    named and not interpreted; every dummy names its reference group. With a logged outcome, effects are read as
    percentage changes, labelled as a calculation from b."""
    alpha = final_alpha(spec)
    dv = _label(spec, spec["dv"], ds)
    dvl = dv[0].lower() + dv[1:] if not dv[:2].isupper() else dv
    logged = dv_is_log(spec)
    it = spec.get("interaction")
    fit_ = f"The model is {'significant' if m['p_F'] <= alpha else 'not significant'}, F({_int(m['df'][0])}, {_int(m['df'][1])}) = {_f2(m['F'])}, p {_pfull(m['p_F'])}, and explains {100 * m['r2']:.1f}% of the variance in {'the log of ' if logged else ''}{dvl} (R² = {_r3(m['r2'])}, N = {m['n']:,})."

    def pct(b: float) -> str:
        return f"about {abs(100 * (math.exp(b) - 1)):.1f}% {'higher' if b > 0 else 'lower'}"

    calc = " (100 × (e^b − 1), a calculation from b)"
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
        if len(vs) == 2 and vs[0] == vs[1]:  # squared term
            base_b = next((k["b"] for k in coefs if k["stata"] in (vs[0], f"c.{vs[0]}")), None)
            xv = ds.df[vs[0]].dropna()
            lo, hi = float(xv.min()), float(xv.max())
            tp = -base_b / (2 * b) if base_b is not None and b else None
            inside = tp is not None and lo < tp < hi
            if tp is None:
                shape = ""
            elif inside:
                shape = f" The effect changes direction at {_lc(_label(spec, vs[0], ds))} = {_f2(tp)} (−b / (2 × b of the squared term), a calculation from the coefficients), inside the data's range ({_txt(lo)} to {_txt(hi)})."
            else:
                shape = f" Within the data ({_txt(lo)} to {_txt(hi)}) the effect does not change direction; it {'grows' if b > 0 else 'shrinks'} as {_lc(_label(spec, vs[0], ds))} rises."
            return f"The relationship between {_lc(_label(spec, vs[0], ds))} and {dvl} is curved: the squared term is significant {stat}.{shape}"
        if len(vs) == 2:  # interaction
            x, z = (it["x"], it["z"]) if it else (vs[0], vs[1])
            vx, vz = _var(spec, x), _var(spec, z)
            if vz["level"] == "binary" or is_categorical(vz):
                g1 = ds.value_label(z, float(re.match(r"^(\d+(?:\.\d+)?)", [p_ for p_ in c["stata"].split("#") if p_.endswith("." + z)][0]).group(1))) if any(p_.endswith("." + z) and p_[0].isdigit() for p_ in c["stata"].split("#")) else "the group coded 1"
                g0 = _group_names(ds, spec, z)[1] if vz["level"] == "binary" else ds.value_label(z, vz.get("base") if vz.get("base") is not None else sorted(ds.df[z].dropna().unique())[0])
                if vx["level"] == "binary" or is_categorical(vx):
                    return f"The combination of {_lc(_label(spec, x, ds))} and {g1} adds {_f2(b)} units to {dvl} beyond the two separate effects {stat}."
                base_b = next((k["b"] for k in coefs if k["stata"] in (x, f"c.{x}")), None)
                slope = f" The slope of {_lc(_label(spec, x, ds))} for the “{g1}” group is b({_lc(_label(spec, x, ds))}) + b(interaction) = {_f2(base_b)} + ({_f2(b)}) = {_f2(base_b + b)} (a calculation from the model's coefficients)." if base_b is not None else ""
                if logged:
                    return f"The effect of {_lc(_label(spec, x, ds))} on {dvl} differs by group: its slope is {_f2(b)} log units {'lower' if b < 0 else 'higher'} for the “{g1}” group than for the “{g0}” group (the reference group) {stat}, so each one-unit increase in {_lc(_label(spec, x, ds))} changes {dvl} by {pct(b)} more for “{g1}”{calc}.{slope}"
                return f"The effect of {_lc(_label(spec, x, ds))} on {dvl} differs by group: for each one-unit increase in {_lc(_label(spec, x, ds))}, {dvl} {'falls' if b < 0 else 'rises'} {abs(b):.2f} units more for the “{g1}” group than for the “{g0}” group (the reference group) {stat}.{slope}"
            return f"Each one-unit increase in {_lc(_label(spec, z, ds))} changes the effect of {_lc(_label(spec, x, ds))} on {dvl} by {_f2(b)} units {stat}."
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
                caveat = f" In this interaction model this is the effect when {_lc(_label(spec, other, ds))} is 0" + (f", a value outside the data (which run from {_txt(lo)} to {_txt(hi)}), so it is not a meaningful comparison on its own." if not lo <= 0 <= hi else ".")
        if any(var_of(k["stata"]) == [v, v] for k in coefs):
            caveat += f" With the squared term in the model, this is the slope at {_lc(_label(spec, v, ds))} = 0; read it together with the squared term."
        if logged and spec_v["level"] == "binary":
            g1, g0 = _group_names(ds, spec, v)
            return f"Respondents in the “{g1}” group score {pct(b)} on {dvl} than those in the “{g0}” group (the reference group){calc}, holding the other variables constant {stat}.{caveat}"
        if logged and is_categorical(spec_v):
            lv = float(re.match(r"^(\d+(?:\.\d+)?)", c["stata"]).group(1))
            base = spec_v.get("base") if spec_v.get("base") is not None else sorted(ds.df[v].dropna().unique())[0]
            return f"Compared with {ds.value_label(v, base)} (the base category), {ds.value_label(v, lv)} scores {pct(b)} on {dvl}{calc}, holding the other variables constant {stat}.{caveat}"
        if spec_v.get("logged"):
            xl = re.sub(r"^(?:the )?log of ", "", _lc(_label(spec, v, ds)), flags=re.I)
            if logged:
                return f"A 1% increase in {xl} is associated with about a {abs(b):.2f}% {'increase' if b > 0 else 'decrease'} in {dvl} (with both logged, b is an elasticity), holding the other variables constant {stat}.{caveat}"
            return f"A 1% increase in {xl} is associated with a {abs(b) / 100:.3f}-unit {'increase' if b > 0 else 'decrease'} in {dvl} (b / 100, a calculation from b; {xl} is on the log scale), holding the other variables constant {stat}.{caveat}"
        if logged:
            return f"For every one-unit increase in {_lc(_label(spec, v, ds))}, {dvl} is {pct(b)}{calc}, holding the other variables constant {stat}.{caveat}"
        if spec_v["level"] == "binary":
            g1, g0 = _group_names(ds, spec, v)
            return f"Respondents in the “{g1}” group score {abs(b):.2f} units {'higher' if b > 0 else 'lower'} on {dvl} than those in the “{g0}” group (the reference group), holding the other variables constant {stat}.{caveat}"
        if is_categorical(spec_v):
            lv = float(re.match(r"^(\d+(?:\.\d+)?)", c["stata"]).group(1))
            base = spec_v.get("base") if spec_v.get("base") is not None else sorted(ds.df[v].dropna().unique())[0]
            return f"Compared with {ds.value_label(v, base)} (the base category), {ds.value_label(v, lv)} scores {abs(b):.2f} units {'higher' if b > 0 else 'lower'} on {dvl}, holding the other variables constant {stat}.{caveat}"
        return f"For every one-unit increase in {_lc(_label(spec, v, ds))}, {dvl} {'increases' if b > 0 else 'decreases'} by {abs(b):.2f} units, holding the other variables constant {stat}.{caveat}"

    ordered = sorted(coefs, key=lambda c: (0 if len(var_of(c["stata"])) == 2 else 1 if any(x in focal for x in var_of(c["stata"])) else 2))
    for c in ordered:
        sig = c["p"] <= alpha
        out.append({"term": c["label"], "stata": c["stata"], "significant": sig, "text": text_for(c) if sig else f"{c['label']}: not significant (p {_pfull(c['p'])}); not interpreted."})
    return {"fit": fit_, "terms": out}


def final_alpha(spec: dict) -> float:
    return 0.01 if (spec.get("remedies") or {}).get("alpha01") else float(spec.get("alpha", 0.05))


def lay_summary(ds: Dataset, spec: dict, m: dict) -> str:
    """Two or three plain sentences, no statistics jargon (Lab 3 Q8d), from the significant focal results only."""
    alpha = final_alpha(spec)
    dv = _label(spec, spec["dv"], ds)
    dvl = dv[0].lower() + dv[1:] if not dv[:2].isupper() else dv
    it = spec.get("interaction")
    focal = [v for v in spec["vars"] if v.get("role") == "focal"]
    controls = [_lc(_label(spec, v["name"], ds)) for v in spec["vars"] if v.get("role") != "focal" and not (it and v["name"] in (it["x"], it["z"]))]
    sent = []
    for c in m["coefs"]:
        if c["p"] > alpha:
            continue
        parts = c["stata"].split("#")
        if it and len(parts) == 2:
            x, z = it["x"], it["z"]
            if _var(spec, z)["level"] == "binary":
                g1, g0 = _group_names(ds, spec, z)
                sent.insert(0, f"The link between {_lc(_label(spec, x, ds))} and {dvl} is not the same for everyone: as {_lc(_label(spec, x, ds))} goes up, {dvl} {'drops' if c['b'] < 0 else 'climbs'} faster among {g1} respondents than among {g0} respondents.")
            continue
        if len(parts) == 2:
            continue
        var = re.sub(r"^(?:\d+(?:\.\d+)?[bo]?|c|i)\.", "", parts[0])
        if var not in {v["name"] for v in focal} or (it and var in (it["x"], it["z"])):
            continue
        v = _var(spec, var)
        if v["level"] == "binary":
            g1, g0 = _group_names(ds, spec, var)
            sent.append(f"{g1[0].upper() + g1[1:]} respondents tend to have {'higher' if c['b'] > 0 else 'lower'} {dvl} than {g0} respondents.")
        elif not is_categorical(v):
            xl = re.sub(r"^(?:the )?log of ", "", _lc(_label(spec, var, ds)), flags=re.I)
            sent.append(f"People with higher {xl} tend to have {'higher' if c['b'] > 0 else 'lower'} {dvl}.")
    if not sent:
        return f"In this sample, the main factors we looked at were not clearly linked to {dvl} once other characteristics were taken into account."
    tail = f" This holds even after accounting for {', '.join(controls[:-1]) + (' and ' if len(controls) > 1 else '') + controls[-1]}." if controls else ""
    return " ".join(sent[:2]) + tail


def final_payload(ds: Dataset, spec: dict, cmds: list[str], res: list[dict]) -> dict:
    """Phase H: Table 3 in the instructor's format, the interpretations, and what each remedy changed."""
    rem = spec.get("remedies") or {}
    cmd = model_cmd(spec, "final", final=True)
    m = model_summary(ds, spec, cmd, "Model 1")
    m.pop("result", None)
    rob = bool(rem.get("robust")) or "[pw=" in cmd
    title = f"Table 3. {'Robust ' if rob else ''}OLS Regression Results Predicting {'the Log of ' if dv_is_log(spec) else ''}{_label(spec, spec['dv'], ds)}"
    t3 = table3([m], title, robust=rob)
    alpha = final_alpha(spec)
    if alpha != 0.05:
        t3["note"] = t3["note"].rstrip(".") + f". Results are interpreted at α = {_alpha(alpha)}."
    out: dict = {"model": m, "table3": t3, "table3Png": table_png(t3), "interpretation": interpret(ds, spec, m), "lay": lay_summary(ds, spec, m)}
    if spec.get("diagnostics"):
        out["diagnosticsText"] = diagnostics_paragraph(spec["diagnostics"], rem)
    if rem.get("dropInfluential"):
        # the course's rule: re-run without the influential cases and compare; report both if results change
        full = model_summary(ds, spec, model_cmd(spec, "final", final=True, all_cases=True), "All cases")
        full.pop("result", None)
        m2 = {**m, "name": "Cook's D ≤ 1"}
        ts = table3([full, m2], "Table S4. Final Model With and Without the Influential Cases", robust=rob)
        changed = []
        for c in m["coefs"]:
            f = next((x for x in full["coefs"] if x["stata"] == c["stata"]), None)
            if f and (f["p"] <= alpha) != (c["p"] <= alpha):
                changed.append(c["label"])
        out["sensitivity"] = {
            "table": ts,
            "changed": changed,
            "sentence": (f"Removing the {full['n'] - m['n']:,} influential case{'s' if full['n'] - m['n'] != 1 else ''} changes which results are significant ({', '.join(changed)}), so both models are reported."
                         if changed else f"Removing the {full['n'] - m['n']:,} influential case{'s' if full['n'] - m['n'] != 1 else ''} does not change which results are significant."),
        }
    jt = _by(res, "testparm")
    if jt:
        sm = jt["summary"]
        names = jt["command"].split()[1:]
        joined = ", ".join(_lc(_label(spec, n.split(".")[-1], ds)) for n in names)
        out["joint"] = {**sm, "sentence": f"Tested jointly, {joined} {'are' if sm['p'] <= alpha else 'are not'} significant, F({_int(sm['df1'])}, {_int(sm['df2'])}) = {_f2(sm['F'])}, p {_pfull(sm['p'])}."}
    out["defense"] = defense(ds, spec, m, out)
    return out


def defense(ds: Dataset, spec: dict, m: dict, fin: dict) -> list[dict]:
    """Questions a reviewer or audience is likely to ask, with answers drawn from this analysis (behaviour rule 12)."""
    rem = spec.get("remedies") or {}
    diag = spec.get("diagnostics") or {}
    by = {c["key"]: c for c in diag.get("checks") or []}
    alpha = final_alpha(spec)
    dv = _lc(_label(spec, spec["dv"], ds))
    qa = []
    if rem.get("robust"):
        h = by.get("heteroskedasticity")
        if h and h["problem"]:
            a = f"The Breusch–Pagan test found heteroskedasticity ({h['finding'].split(':')[0]}). Robust (Huber–White) standard errors correct the standard errors and p-values without changing the coefficients."
        elif h:
            a = f"As a precaution: the Breusch–Pagan test did not find heteroskedasticity ({h['finding'].split(':')[0]}), and robust standard errors stay valid either way. The coefficients are unchanged."
        else:
            a = "To protect the standard errors against unequal error variance; the coefficients are unchanged."
        qa.append({"q": "Why robust standard errors?", "a": a})
    if spec.get("interaction"):
        qa.append({"q": "Why were the diagnostics run without the interaction?", "a": "An interaction term is built from its two base terms, so it is correlated with them by construction and inflates the VIFs. The assumptions were checked on the main-effects model; the reported model adds the interaction and the remedies."})
    if "normality" in by and by["normality"]["problem"]:
        n = by["normality"]["numbers"].get("n") or m["n"]
        qa.append({"q": "The residuals are not normal. Is that a problem?", "a": f"With N = {n:,}, the central limit theorem makes the estimates and their tests reliable; normality matters mainly in small samples." if n >= 200 else "In a small sample it can make p-values less exact; " + ("the outcome was log-transformed." if rem.get("logDv") else "a stricter α was used." if rem.get("alpha01") else "results near the cut-off should be read with care.")})
    sig = [c for c in m["coefs"] if c["p"] <= alpha]
    if sig:
        top = max(sig, key=lambda c: abs(c["t"]))
        qa.append({"q": "Which predictor matters most?", "a": f"Coefficients in different units can't be compared directly. By the size of its t statistic, {_lc(top['label'])} is the most precisely estimated effect (t = {_f2(top['t'])}); standardized coefficients (stage F option) compare strength directly."})
    qa.append({"q": f"Is an R² of {_r3(m['r2'])} good?", "a": f"The model explains {100 * m['r2']:.1f}% of the variance in {dv}. In survey research on attitudes and behaviour, values of .10–.30 are common; R² describes fit, not whether the effects are real (that is what the significance tests are for)."})
    qa.append({"q": "Do these results show causation?", "a": "No. With cross-sectional data the results show associations, holding the other variables constant. Omitted variables or reverse causation can't be ruled out; say “is associated with”, not “causes”."})
    qa.append({"q": "Who do the results apply to?", "a": f"The {m['n']:,} cases with valid values on every model variable" + (f", restricted to {spec['sampleIf']}" if spec.get("sampleIf") else "") + ", at the time the data were collected" + (", weighted to the population." if spec.get("weight") else "; unweighted, so they describe the sample rather than a population.")})
    refs = [v for v in spec["vars"] if v["level"] == "binary" or is_categorical(v)]
    if refs:
        qa.append({"q": "Why these reference groups?", "a": "Each was chosen in stage A as the comparison the research question asks for: " + "; ".join(f"{_lc(_label(spec, v['name'], ds))}: {ds.value_label(v['name'], v.get('base') if v.get('base') is not None else 0)}" for v in refs) + "."})
    return qa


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
