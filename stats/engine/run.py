"""Running command lines on a dataset, Stata-style: one command at a time, stop at the first error."""

from __future__ import annotations

import re
import traceback

import numpy as np
import pandas as pd

from . import datacmds as dc
from . import datamore as dm
from . import inference as inf
from . import graphs as gr
from . import postest as pe
from . import survey as sv
from . import models as md
from . import statcmds as sc
from . import extra as ex
from . import methods as mt
from . import olsdiag as od
from .data import Dataset, StataError, is_numeric
from .result import Result
from .syntax import DATA_COMMANDS, parse

HANDLERS = {
    "describe": dc.describe,
    "codebook": dc.codebook,
    "list": dc.list_,
    "count": dc.count,
    "generate": dc.generate,
    "replace": dc.replace,
    "recode": dc.recode,
    "drop": lambda ds, c: dc.drop_keep(ds, c, keep=False),
    "keep": lambda ds, c: dc.drop_keep(ds, c, keep=True),
    "rename": dc.rename,
    "label": dc.label,
    "mvdecode": dc.mvdecode,
    "encode": dc.encode,
    "destring": dc.destring,
    "summarize": sc.summarize,
    "tabulate": sc.tabulate,
    "tab1": sc.tabulate,
    "tab2": sc.tabulate,
    "ttest": sc.ttest,
    "oneway": sc.oneway,
    "anova": sc.anova,
    "correlate": sc.correlate,
    "pwcorr": sc.correlate,
    "spearman": sc.correlate,
    "ranksum": sc.ranksum,
    "kwallis": sc.kwallis,
    "signrank": sc.signrank,
    "regress": sc.regress,
    "egen": dm.egen,
    "xtile": dm.xtile,
    "set": dm.set_,
    "version": dm.version_,
    "sample": dm.sample_,
    "sort": dm.sort_,
    "gsort": dm.sort_,
    "histogram": gr.histogram,
    "graph": gr.graph,
    "scatter": gr.scatter,
    "twoway": gr.twoway,
    "marginsplot": gr.marginsplot,
    "svyset": sv.svyset,
    "xtset": md.xtset,
    "xtreg": md.xtreg,
    "mixed": md.mixed,
    "ologit": md.ordered,
    "oprobit": md.ordered,
    "mlogit": md.mlogit,
    "nbreg": md.nbreg,
    "ivregress": md.ivregress,
    "factor": md.factor,
    "rotate": md.rotate,
    "alpha": md.alpha,
    "stset": md.stset,
    "stcox": md.stcox,
    "sts": md.sts,
    "predict": pe.predict,
    "estat": pe.estat,
    "sktest": od.sktest,
    "pnorm": od.pnorm,
    "rvfplot": od.rvfplot,
    "avplots": od.avplots,
    "vif": od.vif,
    "hettest": od.hettest,
    "margins": pe.margins,
    "lroc": pe.lroc,
    "swilk": pe.swilk,
    "mean": inf.mean,
    "proportion": inf.proportion,
    "ci": inf.ci,
    "prtest": inf.prtest,
    "somersd": inf.somersd,
    "lambda": inf.lambda_,
    "logit": sc.binary_or_count,
    "logistic": sc.binary_or_count,
    "probit": sc.binary_or_count,
    "poisson": sc.binary_or_count,
    "tabstat": ex.tabstat,
    "misstable": ex.misstable,
    "duplicates": ex.duplicates,
    "qreg": ex.qreg,
    "glm": ex.glm,
    "tobit": ex.tobit,
    "test": ex.test,
    "lincom": ex.lincom,
    "testparm": ex.testparm,
    "mediate": ex.mediate,
    "pca": ex.pca,
    "cluster": ex.cluster,
    "power": ex.power,
    "collapse": ex.collapse,
    "reshape": ex.reshape,
    "kdensity": ex.kdensity,
    "qnorm": ex.qnorm,
    "display": ex.display,
    "robvar": mt.robvar,
    "pcorr": mt.pcorr,
    "mcnemar": mt.mcnemar,
    "kap": mt.kap,
    "friedman": mt.friedman,
    "rmanova": mt.rmanova,
}


NO_WEIGHTS = {
    "ttest": "weights not allowed with ttest; compare weighted means with: mean y [pw=w], over(group), or regress y i.group [pw=w]",
    "ranksum": "weights not allowed with ranksum",
    "kwallis": "weights not allowed with kwallis",
    "signrank": "weights not allowed with signrank",
    "anova": "weights with anova aren't available yet; use regress y i.factor1 i.factor2 [aw=w]",
    "oneway": "weights with oneway aren't available yet; use regress y i.group [aw=w] (its F test is the one-way ANOVA)",
    "codebook": "weights not allowed with codebook",
    "describe": "weights not allowed with describe",
    **{c: f"weights with {c} aren't available yet; run it unweighted, or describe the weighted analysis in plain English" for c in ("tabstat", "qreg", "glm", "tobit", "mediate", "pca", "cluster", "collapse", "kdensity", "qnorm", "misstable", "duplicates")},
    **{c: f"weights with {c} aren't built in yet; describe the weighted model in plain English and the assistant will run it as an advanced analysis" for c in ("xtreg", "mixed", "ologit", "oprobit", "mlogit", "nbreg", "ivregress", "factor", "alpha", "stcox", "sts")},
}


def run_line(ds: Dataset, line: str) -> Result:
    """Runs one command; data commands change `ds` in place."""
    stripped = line.strip()
    if not stripped or stripped.startswith(("*", "//")):
        return Result(log="")
    first = stripped.split(None, 1)[0].lower().rstrip(",")
    if first in ("capture", "cap") and " " in stripped:
        rest = stripped.split(None, 1)[1]
        if rest.split()[0].lower() not in ("log", "clear"):
            # Stata's capture: run it, and carry on quietly if it fails (capture drop x when x may not exist)
            try:
                r = run_line(ds, rest)
            except StataError:
                return Result(log="")
            return Result(log="", changes_data=r.changes_data, summary={**(r.summary or {}), "captured": True})
    if first in ("clear", "capture", "cap", "log", "quietly", "qui") and not stripped.lower().startswith(("quietly ", "qui ")):
        return Result(log=f"({first}: not needed here, so it was skipped; your data stays loaded)")
    m = re.match(r"^nestreg\s*(?:,[^:]*)?:\s*(.*)$", stripped, re.I | re.S)
    if m:
        return mt.nestreg(ds, m.group(1))
    if first in ("quietly", "qui"):
        stripped = stripped.split(None, 1)[1] if " " in stripped else ""
        if not stripped:
            return Result(log="")
        # Stata's quietly: the command runs (estimates and new variables are kept) but prints nothing
        r = run_line(ds, stripped)
        return Result(log="", changes_data=r.changes_data, summary={**(r.summary or {}), "quietly": True})
    m = re.match(r"^ren(?:a|am|ame)?\s*\*\s*,\s*(lower|upper|proper)\s*$", stripped, re.I)
    if m:  # rename *, lower
        return dc.rename_case(ds, m.group(1).lower())
    m = re.match(r"^lookfor\s+(.+)$", stripped, re.I)
    if m:
        return dc.lookfor(ds, m.group(1))
    from . import expr as _expr

    _expr.RNG = ds.rng
    _expr.ESAMPLE = ds.last_est.get("sample") if ds.last_est else None
    cmd = parse(stripped)
    if cmd.svy:
        return sv.svy_dispatch(ds, cmd)
    if cmd.weight and cmd.name in NO_WEIGHTS:
        raise StataError(NO_WEIGHTS[cmd.name])
    handler = HANDLERS[cmd.name]
    if not cmd.by:
        return handler(ds, cmd)
    if cmd.name == "egen":
        return handler(ds, cmd)  # egen handles by() itself
    if cmd.name in DATA_COMMANDS:
        raise StataError(f"by: with {cmd.name} is not available yet; use an if condition instead")
    from .expr import resolve_var

    by = [resolve_var(v, ds.df) for v in cmd.by]
    df = ds.df
    keys = df[by].dropna().drop_duplicates().sort_values(by)
    logs, tables, notes = [], [], []
    for _, key in keys.iterrows():
        mask = np.ones(len(df), dtype=bool)
        parts = []
        for v in by:
            mask &= (df[v] == key[v]).to_numpy()
            parts.append(f"{v} = {ds.value_label(v, key[v])}")
        sub = Dataset(df[mask].reset_index(drop=True), ds.var_labels, ds.value_labels, ds.label_sets)
        cmd.by = []
        r = handler(sub, cmd)
        logs += ["-" * 78, f"-> {', '.join(parts)}", "", r.log, ""]
        for t in r.tables:
            t.title = f"{t.title} ({', '.join(parts)})"
        tables += r.tables
        notes += r.notes
    return Result(log="\n".join(logs).rstrip(), tables=tables, notes=list(dict.fromkeys(notes)))


def apply_history(base: Dataset, history: list[str]) -> Dataset:
    ds = base.copy()
    for line in history:
        run_line(ds, line)
    return ds


def run_commands(ds: Dataset, commands: list[str]) -> list[dict]:
    out = []
    failed = False
    for line in commands:
        if failed:
            out.append({"command": line, "ok": False, "skipped": True, "error": "not run (an earlier command failed)"})
            continue
        try:
            r = run_line(ds, line)
            out.append({"command": line, "ok": True, **r.as_dict()})
        except StataError as e:
            failed = True
            out.append({"command": line, "ok": False, "error": str(e)})
        except Exception as e:  # noqa: BLE001
            failed = True
            traceback.print_exc()
            out.append({"command": line, "ok": False, "error": f"something went wrong running this ({type(e).__name__}); please check the variables and try again"})
    return out
